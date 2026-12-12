import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, openSync, renameSync, rmSync, statfsSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { applySqliteMigrations, SqliteStorage, type SqliteDatabase, type SqliteExecutor } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";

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
	if (!existsSync(path) || hasCurrentRecordFormat(path)) return;
	const database = await openNodeSqliteDatabase(path);
	try { await prepareSession(database, path, freeBytes); } finally { await database.close(); }
}

/** The write lock covers both snapshot publication and the format marker. No other opener can write in between. */
async function prepareSession(database: SqliteDatabase, path: string, freeBytes: (path: string) => number): Promise<void> {
	await database.transaction(async tx => {
		if (await tx.get(FIND_TABLE, UPGRADE_TABLE) && await tx.get(FIND_UPGRADE, PI_RECORD_UPGRADE)) return;
		const version = await tx.get(FIND_TABLE, "durable_schema") ? (await tx.get<{ version: number }>(VERSION_QUERY))?.version : undefined;
		if (version !== undefined && version < 3) {
			await checkCopySpace(tx, path, freeBytes);
			const backup = `${path}.schema-${version}-${new Date().toISOString().replaceAll(":", "-")}-${randomUUID()}.backup`;
			copySession(path, backup);
			const invalid = await invalidIndexedStrings(tx);
			if (invalid.length) throw new Error(`Session store upgrade paused: indexed strings contain a lone surrogate or NUL (${invalid.join("; ")}). No conversion made. Copy: ${backup}`);
		} else if (version === 3) {
			await checkCopySpace(tx, path, freeBytes);
			// If publication survived an interrupted marker commit, refresh the snapshot in case old code wrote since then.
			copySession(path, `${path}.pre-pi-${PI_RECORD_UPGRADE}.backup`);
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
	});
}

export async function openSessionDatabase(path: string): Promise<SqliteDatabase> {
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

export async function openSessionStorage(path: string): Promise<SqliteStorage> {
	return SqliteStorage.open(await openSessionDatabase(path));
}
