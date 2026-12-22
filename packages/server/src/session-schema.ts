import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync, statfsSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { applySqliteMigrations, SqliteStorage, type SqliteDatabase, type SqliteExecutor } from "@earendil-works/pi-durable/storage/sqlite";
import { NodeSqliteDatabase, openNodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";

import { isDiskFull, LOW_DISK_SPACE, LowDiskSpaceError } from "./errors.ts";
import { DAY, fileIdentity, owned, requireSafe } from "./storage-cleanup-files.ts";
import { lstat } from "node:fs/promises";
import { openNodeSqliteReadOnly, vacuumCopySqlite } from "./sqlite-readonly.ts";
import { VETO_MARKER } from "./session-markers.ts";
import { fingerprintUpgrade, type StoreFingerprint } from "./store-fingerprint.ts";

const VERSION_QUERY = "SELECT version FROM durable_schema WHERE singleton = 1";
const PI_RECORD_UPGRADE = "1.11.0";
const UPGRADE_TABLE = "kemiri_session_upgrades";
const FIND_TABLE = "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?";
const FIND_UPGRADE = `SELECT 1 FROM ${UPGRADE_TABLE} WHERE pi_release = ?`;

/** One database for the rollback copy, another for migration's journal and rewritten pages, plus overhead. */
export function sessionUpgradeBytes(databaseBytes: number): number {
	return 2 * databaseBytes + 128 * 2 ** 20;
}

/** Read-only `SqliteDatabase` over `openNodeSqliteReadOnly`: skips WAL truncation on close and uses `BEGIN`. */
export function openReadOnlySessionDatabase(path: string, timeout?: number): NodeSqliteDatabase {
	return new NodeSqliteDatabase(openNodeSqliteReadOnly(path, { timeout }), "read-only");
}

function hasCurrentRecordFormat(path: string): boolean {
	if (!existsSync(path)) return false;
	const db = openNodeSqliteReadOnly(path);
	try {
		return Boolean(db.prepare(FIND_TABLE).get(UPGRADE_TABLE) && db.prepare(FIND_UPGRADE).get(PI_RECORD_UPGRADE));
	} finally { db.close(); }
}

/** What an installed update's ledger needs to know about store changes made while a new release is being checked. */
export type SessionUpgradeEvent =
	| { kind: "migrated"; path: string; backup: string; fromSchema: number | null; baseline: StoreFingerprint | null }
	| { kind: "open-failed"; path: string; marker: boolean; code: string; defect: boolean };
let upgradeObserver: ((event: SessionUpgradeEvent) => void) | undefined;
/** One observer at a time. The server installs it only while the installed supervisor is checking a new release. */
export function setSessionUpgradeObserver(observer: ((event: SessionUpgradeEvent) => void) | undefined): void { upgradeObserver = observer; }
export function observingSessionUpgrades(): boolean { return upgradeObserver !== undefined; }
function notifyUpgrade(event: SessionUpgradeEvent): void {
	try { upgradeObserver?.(event); } catch { /* Reporting an open failure must not mask its original error. */ }
}
export type StoreFailure = { path: string; code: string; /** True for a SQLite failure a release could cause, as opposed to damage, a full disk or a busy file. */ defect: boolean };
/** SQLite results that say the file or disk is the problem, not the release: busy, locked, corrupt, full, not a database. */
const ENVIRONMENTAL_SQLITE: Record<string, true> = { SQLITE_BUSY: true, SQLITE_LOCKED: true, SQLITE_CORRUPT: true, SQLITE_FULL: true, SQLITE_NOTADB: true };
const ENVIRONMENTAL_CODES = new Set([5, 6, 11, 13, 26]);
const SQLITE_NAMES: Record<number, string> = { 1: "SQLITE_ERROR", 5: "SQLITE_BUSY", 6: "SQLITE_LOCKED", 8: "SQLITE_READONLY", 10: "SQLITE_IOERR", 11: "SQLITE_CORRUPT", 13: "SQLITE_FULL", 14: "SQLITE_CANTOPEN", 26: "SQLITE_NOTADB" };
/** Name a failed store open. Only SQLite failures of a kind a new release can cause may fail that release. */
export function classifyStoreFailure(error: unknown): { code: string; defect: boolean } {
	if (error instanceof LowDiskSpaceError) return { code: LOW_DISK_SPACE, defect: false };
	const value = (error && typeof error === "object" ? error : {}) as { code?: unknown; errcode?: unknown; message?: unknown };
	const named = typeof value.code === "string" && value.code.startsWith("SQLITE_") ? value.code : undefined;
	if (named !== undefined) return { code: named, defect: ENVIRONMENTAL_SQLITE[named.split("_").slice(0, 2).join("_")] !== true };
	if (typeof value.errcode === "number") {
		const primary = value.errcode & 0xff;
		return { code: SQLITE_NAMES[primary] ?? `SQLITE_${primary}`, defect: !ENVIRONMENTAL_CODES.has(primary) };
	}
	if (typeof value.message === "string" && /unable to open database file/i.test(value.message)) return { code: "SQLITE_CANTOPEN", defect: true };
	return { code: "other", defect: false };
}
/** A board storage worker thread upgraded or failed a store: it has its own copy of this module, so it reports the event here. */
export function adoptWorkerUpgradeEvent(event: SessionUpgradeEvent): void {
	if (event.kind === "open-failed" && event.defect) observedDefects.set(event.path, { code: event.code, defect: true });
	if (event.kind === "open-failed") failedOpens.set(event.path, { code: event.code, defect: event.defect });
	upgradeObserver?.(event);
}
/** Stores whose open failed in this process. A defect among them fails a release being checked. */
export function failedSessionOpens(): StoreFailure[] { return [...new Map([...failedOpens, ...observedDefects])].map(([path, failure]) => ({ path, ...failure })); }
/** Self-test opens scratch copies; their failures belong in its report, not in this process's health. */
export function forgetSessionOpenFailures(directory: string): void {
	for (const path of observedDefects.keys()) if (path.startsWith(directory + "/")) observedDefects.delete(path);
	for (const path of [...failedOpens.keys()]) if (path.startsWith(directory + "/")) failedOpens.delete(path);
}

/** VACUUM reads the committed snapshot while the upgrade connection holds the write lock. Publish only a complete,
 * durable copy before allowing data writes. A killed copy cannot occupy the rollback name. */
function copySession(path: string, backup: string): void {
	vacuumCopySqlite(path, backup, { engine: "node", mode: 0o600 });
}

async function checkCopySpace(tx: SqliteExecutor, path: string, freeBytes: (path: string) => number): Promise<void> {
	const pages = (await tx.get<{ page_count: number }>("PRAGMA page_count"))!.page_count;
	const pageSize = (await tx.get<{ page_size: number }>("PRAGMA page_size"))!.page_size;
	const needed = sessionUpgradeBytes(pages * pageSize);
	const free = freeBytes(path);
	if (free < needed) throw new LowDiskSpaceError({ neededBytes: needed, freeBytes: free });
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

/**
 * A full disk can also break a store open before the space check runs, with SQLite codes a faulty release could cause.
 * Answer with the shortage when it explains the failure, else with the error itself.
 */
export function lowDiskError(path: string, error: unknown, freeBytes = availableBytes): unknown {
	if (error instanceof LowDiskSpaceError) return error;
	const sqlite = classifyStoreFailure(error).code.startsWith("SQLITE_");
	if (!sqlite && !isDiskFull(error)) return error;
	try {
		let upgraded = false;
		try { upgraded = hasCurrentRecordFormat(path); } catch { /* Unreadable: count it as still to upgrade. */ }
		const size = [path, `${path}-wal`].reduce((sum, file) => sum + (statSync(file, { throwIfNoEntry: false })?.size ?? 0), 0);
		const needed = sessionUpgradeBytes(upgraded ? 0 : size);
		const free = freeBytes(dirname(path));
		// An upgraded store needs little to open, so only a disk that is all but full explains its failure.
		if (isDiskFull(error) || free < (upgraded ? 2 ** 20 : needed)) return new LowDiskSpaceError({ neededBytes: needed, freeBytes: free });
	} catch { /* The space cannot be read. Keep the original error. */ }
	return error;
}

/** A missing store on the read-back path must stay missing. Writable opens initialize it under the same lock. */
export async function ensureSessionSchema(path: string, freeBytes = availableBytes): Promise<void> {
	try {
		if (!existsSync(path) || hasCurrentRecordFormat(path)) return;
		const database = await openNodeSqliteDatabase(path);
		try { await prepareSession(database, path, freeBytes); } finally { await database.close(); }
	} catch (error) {
		const cause = lowDiskError(path, error, freeBytes);
		vetoUpgradeExpiry(path, cause);
		throw cause;
	}
}

/** The write lock covers both snapshot publication and the format marker. No other opener can write in between. */
async function prepareSession(database: SqliteDatabase, path: string, freeBytes: (path: string) => number): Promise<void> {
	await database.transaction(async tx => {
		if (await tx.get(FIND_TABLE, UPGRADE_TABLE) && await tx.get(FIND_UPGRADE, PI_RECORD_UPGRADE)) return undefined;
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
			// Record before COMMIT while no other writer can race the baseline. Ledger failure aborts the transaction.
			if (upgradeObserver) {
				const baseline = await fingerprintUpgrade(tx);
				upgradeObserver({ kind: "migrated", path, backup, fromSchema: version ?? null, baseline });
			}
		}
	});
}

async function preparedDatabase(path: string): Promise<SqliteDatabase> {
	const database = await openNodeSqliteDatabase(path);
	try {
		const prepared = Boolean(await database.get(FIND_TABLE, UPGRADE_TABLE) && await database.get(FIND_UPGRADE, PI_RECORD_UPGRADE));
		if (!prepared) await prepareSession(database, path, availableBytes);
		return database;
	} catch (error) {
		await database.close();
		throw error;
	}
}

/** Failed opens may not have a writable database. Only a healthy Harness open can lift the veto. */
export { VETO_MARKER };
const observedDefects = new Map<string, { code: string; defect: boolean }>();
const failedOpens = new Map<string, { code: string; defect: boolean }>();
export function vetoUpgradeExpiry(path: string, error?: unknown) {
	// Too little space changed nothing and says nothing about the store or the release: no marker, never a defect.
	if (error instanceof LowDiskSpaceError) {
		failedOpens.set(path, classifyStoreFailure(error));
		notifyUpgrade({ kind: "open-failed", path, marker: false, ...classifyStoreFailure(error) });
		return;
	}
	failedOpens.set(path, error === undefined ? { code: "unknown", defect: false } : classifyStoreFailure(error));
	let marker = false;
	try {
		if (existsSync(path)) { writeFileSync(`${path}.upgrade-error`, VETO_MARKER, { flag: "wx", mode: 0o600 }); marker = true; }
	} catch { /* Never replace an existing veto or mask the original open error. */ }
	const failure = failedOpens.get(path)!;
	if (marker && failure.code === "other") failure.defect = true;
	if (failure.defect) observedDefects.set(path, failure);
	notifyUpgrade({ kind: "open-failed", path, marker, code: failure.code, defect: failure.defect });
}

export async function openSessionDatabase(path: string): Promise<SqliteDatabase> {
	try { return await preparedDatabase(path); }
	catch (error) {
		const cause = lowDiskError(path, error);
		vetoUpgradeExpiry(path, cause);
		throw cause;
	}
}

export async function openSessionStorage(path: string): Promise<SqliteStorage> {
	const database = await openSessionDatabase(path);
	try {
		return await SqliteStorage.open(database);
	} catch (error) {
		const cause = lowDiskError(path, error);
		vetoUpgradeExpiry(path, cause);
		await database.close().catch(() => undefined);
		throw cause;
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
		const db = new DatabaseSync(path, { timeout: 5_000 });
		try {
			if (db.prepare(FIND_TABLE).get("kemiri_upgrade_copies") &&
				(restart || db.prepare("SELECT 1 FROM kemiri_upgrade_copies WHERE opened IS NULL").get())) {
				db.prepare("UPDATE kemiri_upgrade_copies SET opened = ? WHERE opened IS NULL OR ?").run(now, Number(restart));
			}
		} finally { db.close(); }
		if (veto) unlinkSync(marker);
		failedOpens.delete(path);
	} catch (error) {
		vetoUpgradeExpiry(path, error);
		throw error;
	}
}

/** Never run migrations or initialize missing stores while reviewing cleanup. */
export async function verifyUpgradeCopy(path: string, backup: string, now: number) {
	requireSafe(!failedOpens.has(path), "A store open failed.");
	requireSafe(backup === `${path}.pre-pi-1.10.0.backup` || backup === `${path}.pre-pi-${PI_RECORD_UPGRADE}.backup` ||
		/^\.schema-\d+-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-[a-f0-9-]{36}\.backup$/.test(backup.slice(path.length)), "Unrecognized upgrade copy.");
	const store = await owned(path);
	const copy = await owned(backup);
	requireSafe(store.isFile() && copy.isFile() && dirname(path) === dirname(backup) && backup.startsWith(path + ".") && backup.endsWith(".backup"), "Unknown rollback copy.");
	for (const file of [`${path}.upgrade-error`, `${backup}-wal`, `${backup}-shm`, `${backup}-journal`]) {
		const absent = await lstat(file).then(() => false, error => error.code === "ENOENT");
		requireSafe(absent, "Store open failed or rollback copy is in use.");
	}
	const db = openReadOnlySessionDatabase(path);
	try {
		requireSafe(await db.get(FIND_TABLE, "kemiri_upgrade_copies") && await db.get(FIND_UPGRADE, PI_RECORD_UPGRADE) &&
			(await db.get<{ version: number }>(VERSION_QUERY))?.version === 3, "No verified upgrade receipt.");
		const receipt = await db.get<{ identity: string; store: string; opened: number | null }>("SELECT * FROM kemiri_upgrade_copies WHERE name = ?", basename(backup));
		requireSafe(receipt && receipt.identity === fileIdentity(copy) && receipt.store === `${store.dev}:${store.ino}` &&
			receipt.opened && receipt.opened <= now - 14 * DAY, "No matching copy with fourteen healthy days.");
	} finally { await db.close(); }
}
