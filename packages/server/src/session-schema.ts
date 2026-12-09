import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, openSync, renameSync, rmSync, statfsSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { applySqliteMigrations, SqliteStorage, type SqliteDatabase, type SqliteExecutor } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";

const VERSION_QUERY = "SELECT version FROM durable_schema WHERE singleton = 1";
export const SESSION_UPGRADE_SPACE_WARNING = "Session store upgrade paused: not enough free disk space";

/** One database for the rollback copy, another for migration's journal and rewritten pages, plus overhead. */
export function sessionUpgradeBytes(databaseBytes: number): number {
	return 2 * databaseBytes + 128 * 2 ** 20;
}

function schemaVersion(path: string): number | undefined {
	if (!existsSync(path)) return;
	const db = new DatabaseSync(path, { readOnly: true });
	try {
		if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'durable_schema'").get()) return;
		return (db.prepare(VERSION_QUERY).get() as { version: number } | undefined)?.version;
	} finally { db.close(); }
}

function syncPath(path: string): void {
	const fd = openSync(path, "r");
	try { fsyncSync(fd); } finally { closeSync(fd); }
}

/** VACUUM reads the committed snapshot while the migration connection holds the write lock. Publish only a complete,
 * durable copy, before allowing any schema write. An interrupted copy has a .partial suffix, never a rollback name. */
function copySession(path: string, version: number): string {
	const backup = `${path}.schema-${version}-${new Date().toISOString().replaceAll(":", "-")}-${randomUUID()}.backup`;
	const partial = `${backup}.partial`;
	closeSync(openSync(partial, "wx", 0o600));
	try {
		const source = new DatabaseSync(path, { readOnly: true });
		try { source.prepare("VACUUM INTO ?").run(partial); } finally { source.close(); }
		syncPath(partial);
		renameSync(partial, backup);
		syncPath(dirname(path));
		return backup;
	} finally { rmSync(partial, { force: true }); }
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

/** Every production writable storage open calls this guard. The SQLite write lock covers the copy, preflight and
 * upstream migration together, even when a read-back and a board worker reach the same legacy store concurrently. */
export async function ensureSessionSchema(path: string, freeBytes = availableBytes): Promise<void> {
	const version = schemaVersion(path);
	if (version === undefined || version >= 3) return;
	const database = await openNodeSqliteDatabase(path);
	try {
		await database.transaction(async tx => {
			const current = (await tx.get<{ version: number }>(VERSION_QUERY))!.version;
			if (current >= 3) return;
			const pages = (await tx.get<{ page_count: number }>("PRAGMA page_count"))!.page_count;
			const pageSize = (await tx.get<{ page_size: number }>("PRAGMA page_size"))!.page_size;
			const needed = sessionUpgradeBytes(pages * pageSize);
			const free = freeBytes(path);
			if (free < needed) throw new Error(`${SESSION_UPGRADE_SPACE_WARNING}. Need ${needed} bytes free, have ${free}. No conversion made.`);
			const backup = copySession(path, current);
			const invalid = await invalidIndexedStrings(tx);
			if (invalid.length) throw new Error(`Session store upgrade paused: indexed strings contain a lone surrogate or NUL (${invalid.join("; ")}). No conversion made. Copy: ${backup}`);
			// The upstream migration's transaction joins this outer write transaction instead of taking a second lock.
			const locked: SqliteDatabase = {
				exec: tx.exec.bind(tx), run: tx.run.bind(tx), runCounted: tx.runCounted.bind(tx),
				get: tx.get.bind(tx), all: tx.all.bind(tx),
				transaction: callback => callback(tx), close: async () => {},
			};
			await applySqliteMigrations(locked);
		});
	} finally { await database.close(); }
}

export async function openSessionDatabase(path: string): Promise<SqliteDatabase> {
	await ensureSessionSchema(path);
	return openNodeSqliteDatabase(path);
}

export async function openSessionStorage(path: string): Promise<SqliteStorage> {
	return SqliteStorage.open(await openSessionDatabase(path));
}
