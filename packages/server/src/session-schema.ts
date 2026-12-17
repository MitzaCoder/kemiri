import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, rmSync, statfsSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { applySqliteMigrations, SqliteStorage, type SqliteDatabase, type SqliteExecutor } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";

import { DAY, fileIdentity, owned, requireSafe } from "./storage-cleanup-files.ts";
import { lstat } from "node:fs/promises";

const VERSION_QUERY = "SELECT version FROM durable_schema WHERE singleton = 1";
const PI_RECORD_UPGRADE = "1.10.0";
const UPGRADE_TABLE = "kemiri_session_upgrades";
const FIND_TABLE = "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?";
const FIND_UPGRADE = `SELECT 1 FROM ${UPGRADE_TABLE} WHERE pi_release = ?`;
export const SESSION_UPGRADE_SPACE_WARNING = "Session store upgrade paused: not enough free disk space";

/** One database for the rollback copy, another for migration's journal and rewritten pages, plus overhead. */
export function sessionUpgradeBytes(databaseBytes: number): number {
	return 2 * databaseBytes + 128 * 2 ** 20;
}

function hasCurrentRecordFormat(path: string): boolean {
	if (!existsSync(path)) return false;
	const db = new DatabaseSync(path, { readOnly: true });
	try {
		return Boolean(db.prepare(FIND_TABLE).get(UPGRADE_TABLE) && db.prepare(FIND_UPGRADE).get(PI_RECORD_UPGRADE));
	} finally { db.close(); }
}

function syncPath(path: string): void {
	const fd = openSync(path, "r");
	try { fsyncSync(fd); } finally { closeSync(fd); }
}

/** VACUUM reads the committed snapshot while the upgrade connection holds the write lock. Publish only a complete,
 * durable copy before allowing data writes. A killed copy cannot occupy the rollback name. */
function copySession(path: string, backup: string): void {
	const partial = `${backup}.${randomUUID()}.partial`;
	closeSync(openSync(partial, "wx", 0o600));
	try {
		const source = new DatabaseSync(path, { readOnly: true });
		try { source.prepare("VACUUM INTO ?").run(partial); } finally { source.close(); }
		syncPath(partial);
		renameSync(partial, backup);
		syncPath(dirname(path));
	} finally { rmSync(partial, { force: true }); }
}

async function checkCopySpace(tx: SqliteExecutor, path: string, freeBytes: (path: string) => number): Promise<void> {
	const pages = (await tx.get<{ page_count: number }>("PRAGMA page_count"))!.page_count;
	const pageSize = (await tx.get<{ page_size: number }>("PRAGMA page_size"))!.page_size;
	const needed = sessionUpgradeBytes(pages * pageSize);
	const free = freeBytes(path);
	if (free < needed) throw new Error(`${SESSION_UPGRADE_SPACE_WARNING}. Need ${needed} bytes free, have ${free}. No upgrade made.`);
}

/** Match pi 1.8's migration predicate, including its conservative refusal of escaped surrogate code units. */
async function invalidIndexedStrings(tx: SqliteExecutor): Promise<string[]> {
	const invalid = (column: string) => `(replace(${column}, '\\\\', '') GLOB '*\\ud[89a-f]*' OR replace(${column}, '\\\\', '') GLOB '*\\u0000*')`;
	const problems: string[] = [];
	for (const [table, column] of [["tasks", "kind"], ["submissions", "request_id"], ["documents", "kind"], ["documents", "key_value"]] as const) {
		const where = invalid(column);
		const count = (await tx.get<{ count: number }>(`SELECT count(*) AS count FROM ${table} WHERE ${where}`))!.count;
		if (count) {
			const rows = await tx.all<{ id: number }>(`SELECT id FROM ${table} WHERE ${where} LIMIT 5`);
			problems.push(`${table}.${column}: ${count} row(s), e.g. IDs ${rows.map(row => row.id).join(", ")}`);
		}
	}
	return problems;
}

function availableBytes(path: string): number {
	const fs = statfsSync(path);
	return fs.bavail * fs.bsize;
}

/** A missing store on the read-back path must stay missing. Writable opens initialize it under the same lock. */
export async function ensureSessionSchema(path: string, freeBytes = availableBytes): Promise<void> {
	try {
		if (!existsSync(path) || hasCurrentRecordFormat(path)) return;
		const database = await openNodeSqliteDatabase(path);
		try { await prepareSession(database, path, freeBytes); } finally { await database.close(); }
	} catch (error) { vetoUpgradeExpiry(path); throw error; }
}

/** The write lock covers both snapshot publication and the format marker. No other opener can write in between. */
async function prepareSession(database: SqliteDatabase, path: string, freeBytes: (path: string) => number): Promise<void> {
	await database.transaction(async tx => {
		if (await tx.get(FIND_TABLE, UPGRADE_TABLE) && await tx.get(FIND_UPGRADE, PI_RECORD_UPGRADE)) return;
		const version = await tx.get(FIND_TABLE, "durable_schema") ? (await tx.get<{ version: number }>(VERSION_QUERY))?.version : undefined;
		let backup: string | undefined;
		if (version !== undefined && version < 3) {
			await checkCopySpace(tx, path, freeBytes);
			const invalid = await invalidIndexedStrings(tx);
			if (invalid.length) throw new Error(`Session store upgrade paused: indexed strings contain a lone surrogate or NUL (${invalid.join("; ")}). No conversion made.`);
			backup = `${path}.schema-${version}-${new Date().toISOString().replaceAll(":", "-")}-${randomUUID()}.backup`;
			copySession(path, backup);
		} else if (version === 3) {
			await checkCopySpace(tx, path, freeBytes);
			// If publication survived an interrupted marker commit, refresh the snapshot in case old code wrote since then.
			backup = `${path}.pre-pi-${PI_RECORD_UPGRADE}.backup`;
			copySession(path, backup);
		}
		if (version === undefined || version < 3) {
			// Join the outer write transaction instead of taking a second lock during creation or SQL migration.
			const locked: SqliteDatabase = {
				exec: tx.exec.bind(tx), run: tx.run.bind(tx), runCounted: tx.runCounted.bind(tx),
				get: tx.get.bind(tx), all: tx.all.bind(tx),
				transaction: callback => callback(tx), close: async () => {},
			};
			await applySqliteMigrations(locked);
		}
		await tx.exec(`CREATE TABLE IF NOT EXISTS ${UPGRADE_TABLE} (pi_release TEXT PRIMARY KEY NOT NULL)`);
		await tx.run(`INSERT INTO ${UPGRADE_TABLE} (pi_release) VALUES (?)`, PI_RECORD_UPGRADE);
		// Only a committed migration can authorize expiry. Names and mtimes alone do not prove
		// ownership, successful conversion or how long the converted store has been healthy.
		if (backup) {
			await tx.exec("CREATE TABLE IF NOT EXISTS kemiri_upgrade_copies (name TEXT PRIMARY KEY, identity TEXT NOT NULL, store TEXT NOT NULL, opened INTEGER)");
			const store = statSync(path);
			await tx.run("INSERT OR REPLACE INTO kemiri_upgrade_copies VALUES (?, ?, ?, NULL)",
				basename(backup), fileIdentity(statSync(backup)), `${store.dev}:${store.ino}`);
		}
	});
}

async function preparedDatabase(path: string): Promise<SqliteDatabase> {
	const prepared = hasCurrentRecordFormat(path);
	const database = await openNodeSqliteDatabase(path);
	try {
		if (!prepared) await prepareSession(database, path, availableBytes);
		return database;
	} catch (error) {
		await database.close();
		throw error;
	}
}

/** Failed opens may not have a writable database. Only a healthy Harness open can lift the veto. */
const VETO_MARKER = "Keep rollback copies.\n";
const failedOpens = new Set<string>();
export function vetoUpgradeExpiry(path: string) {
	failedOpens.add(path);
	try {
		if (existsSync(path)) writeFileSync(`${path}.upgrade-error`, VETO_MARKER, { flag: "wx", mode: 0o600 });
	} catch { /* Never replace an existing veto or mask the original open error. */ }
}

export async function openSessionDatabase(path: string): Promise<SqliteDatabase> {
	try { return await preparedDatabase(path); }
	catch (error) { vetoUpgradeExpiry(path); throw error; }
}

export async function openSessionStorage(path: string): Promise<SqliteStorage> {
	const database = await openSessionDatabase(path);
	try {
		return await SqliteStorage.open(database);
	} catch (error) {
		vetoUpgradeExpiry(path);
		await database.close().catch(() => undefined);
		throw error;
	}
}

/** Only a healthy Harness open starts the clock. After a failure, commit a fresh fourteen-day
 * interval before removing the veto so an interrupted retry can only keep a copy longer. */
export async function recordSessionUpgradeHealthy(path: string, now = Date.now()): Promise<void> {
	try {
		if (!existsSync(path)) return;
		const marker = `${path}.upgrade-error`;
		const veto = lstatSync(marker, { throwIfNoEntry: false });
		if (veto && (!veto.isFile() || veto.size !== VETO_MARKER.length || readFileSync(marker, "utf8") !== VETO_MARKER)) return;
		const restart = veto !== undefined || failedOpens.has(path);
		const db = new DatabaseSync(path);
		try {
			if (db.prepare(FIND_TABLE).get("kemiri_upgrade_copies") &&
				(restart || db.prepare("SELECT 1 FROM kemiri_upgrade_copies WHERE opened IS NULL").get())) {
				db.prepare("UPDATE kemiri_upgrade_copies SET opened = ? WHERE opened IS NULL OR ?").run(now, Number(restart));
			}
		} finally { db.close(); }
		if (veto) unlinkSync(marker);
		failedOpens.delete(path);
	} catch (error) {
		vetoUpgradeExpiry(path);
		throw error;
	}
}

/** Never run migrations or initialize missing stores while reviewing cleanup. */
export async function verifyUpgradeCopy(path: string, backup: string, now: number) {
	requireSafe(!failedOpens.has(path), "A store open failed.");
	requireSafe(backup === `${path}.pre-pi-${PI_RECORD_UPGRADE}.backup` ||
		/^\.schema-\d+-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-[a-f0-9-]{36}\.backup$/.test(backup.slice(path.length)), "Unrecognized upgrade copy.");
	const store = await owned(path);
	const copy = await owned(backup);
	requireSafe(store.isFile() && copy.isFile() && dirname(path) === dirname(backup) && backup.startsWith(path + ".") && backup.endsWith(".backup"), "Unknown rollback copy.");
	for (const file of [`${path}.upgrade-error`, `${backup}-wal`, `${backup}-shm`, `${backup}-journal`]) {
		const absent = await lstat(file).then(() => false, error => error.code === "ENOENT");
		requireSafe(absent, "Store open failed or rollback copy is in use.");
	}
	const db = await openNodeSqliteDatabase(path, { mode: "read-only" });
	try {
		requireSafe(await db.get(FIND_TABLE, "kemiri_upgrade_copies") && await db.get(FIND_UPGRADE, PI_RECORD_UPGRADE) &&
			(await db.get<{ version: number }>(VERSION_QUERY))?.version === 3, "No verified upgrade receipt.");
		const receipt = await db.get<{ identity: string; store: string; opened: number | null }>("SELECT * FROM kemiri_upgrade_copies WHERE name = ?", basename(backup));
		requireSafe(receipt && receipt.identity === fileIdentity(copy) && receipt.store === `${store.dev}:${store.ino}` &&
			receipt.opened && receipt.opened <= now - 14 * DAY, "No matching copy with fourteen healthy days.");
	} finally { await db.close(); }
}
