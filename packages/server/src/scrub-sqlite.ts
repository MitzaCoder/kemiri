import { Database } from "bun:sqlite";
import { chmodSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, renameSync, rmSync, statfsSync, statSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";

/** Beside a database until its compact copy has replaced it. Holds only retained data, and is removed when found. */
export const scrubStage = (path: string) => `${path}.scrub.partial`;

/** Room a rewrite must leave besides the copy itself, so it does not fill the disk under the running server. */
const FREE_SPACE_MARGIN = 64 * 2 ** 20;

export class LowDiskSpace extends Error {
	constructor(readonly neededBytes: number) { super(`Not enough free disk space: ${neededBytes} bytes needed`); }
}

/** Never create, follow a link to, or rewrite a database still in use. Set locking_mode before the first WAL read. */
export function exclusiveDatabase(path: string): Database {
	const stat = lstatSync(path);
	if (!stat.isFile() || stat.nlink !== 1) throw new Error("Unsafe store");
	const db = new Database(path, { readwrite: true, strict: true });
	try {
		db.exec("PRAGMA busy_timeout=1000; PRAGMA locking_mode=EXCLUSIVE; PRAGMA secure_delete=ON; BEGIN EXCLUSIVE; COMMIT");
		return db;
	} catch (error) { db.close(); throw error; }
}

export function checkIntegrity(db: Database) {
	const rows = db.query("PRAGMA integrity_check").values();
	if (rows.length !== 1 || rows[0]?.[0] !== "ok" || db.query("PRAGMA foreign_key_check").get()) throw new Error("Invalid store");
}

function syncPath(path: string) {
	const fd = openSync(path, "r");
	try { fsyncSync(fd); } finally { closeSync(fd); }
}

function pragma(db: Database, name: string) {
	return Number(db.query(`PRAGMA ${name}`).values()[0]?.[0]);
}

export type FreeBytes = (path: string) => number;
const availableBytes: FreeBytes = path => {
	const disk = statfsSync(dirname(path));
	return disk.bavail * disk.bsize;
};

/** A compact copy holds the pages in use, not the free ones. */
export function requireSpaceForCopy(db: Database, path: string, freeBytes = availableBytes) {
	const needed = (pragma(db, "page_count") - pragma(db, "freelist_count")) * pragma(db, "page_size") + FREE_SPACE_MARGIN;
	if (freeBytes(path) < needed) throw new LowDiskSpace(needed);
}

/**
 * Rewrite a database this connection holds exclusively, leaving no freed page, old cell or log frame behind: write a
 * compact copy to disk (never to memory), check it once and rename it over the original. Interrupted at any point, the
 * original or the checked copy is in place. The connection keeps the old file and must only be closed afterwards.
 */
export function replaceWithCompactCopy(db: Database, path: string, freeBytes?: FreeBytes) {
	// Checkpoints and drops the write-ahead log, which must never outlive the file it belongs to.
	if (db.query("PRAGMA journal_mode=DELETE").values()[0]?.[0] !== "delete") throw new Error("Busy WAL");
	requireSpaceForCopy(db, path, freeBytes);
	const stage = scrubStage(path), copy = join(stage, "copy.sqlite");
	rmSync(stage, { recursive: true, force: true });
	mkdirSync(stage, { mode: 0o700 });
	try {
		db.query("VACUUM INTO ?").run(copy);
		const built = new Database(copy, { readwrite: true, strict: true });
		try { checkIntegrity(built); } finally { built.close(); }
		publishCopy(copy, path);
	} finally { rmSync(stage, { recursive: true, force: true }); }
}

/** Rename a checked copy over a database nothing is connected to, or only the exclusive connection that made it. */
export function publishCopy(copy: string, path: string) {
	chmodSync(copy, statSync(path).mode & 0o777);
	syncPath(copy);
	for (const suffix of ["-wal", "-shm", "-journal"]) rmSync(path + suffix, { force: true });
	renameSync(copy, path);
	syncPath(dirname(path));
}

export function removeSqliteCopy(path: string) {
	for (const suffix of ["", "-wal", "-shm", "-journal"]) {
		const file = path + suffix;
		if (existsSync(file)) {
			if (!lstatSync(file).isFile()) throw new Error("Unsafe copy");
			unlinkSync(file);
		}
	}
}
