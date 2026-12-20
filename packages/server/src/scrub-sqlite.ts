import { Database } from "bun:sqlite";
import { existsSync, lstatSync, unlinkSync } from "node:fs";

/** Never create, follow a link to, or compact a database still in use. Set locking_mode before the first WAL read. */
export function exclusiveDatabase(path: string): Database {
	const stat = lstatSync(path);
	if (!stat.isFile() || stat.nlink !== 1) throw new Error("Unsafe store");
	const db = new Database(path, { readwrite: true, strict: true });
	try {
		db.exec("PRAGMA locking_mode=EXCLUSIVE; PRAGMA temp_store=MEMORY; PRAGMA secure_delete=ON; BEGIN EXCLUSIVE; COMMIT");
		checkIntegrity(db);
		return db;
	} catch (error) { db.close(); throw error; }
}

export function checkIntegrity(db: Database) {
	const rows = db.query("PRAGMA integrity_check").values();
	if (rows.length !== 1 || rows[0]?.[0] !== "ok" || db.query("PRAGMA foreign_key_check").get()) throw new Error("Invalid store");
}

export function compactDatabase(db: Database) {
	// secure_delete covers newly released cells. VACUUM also discards pages freed before the deletion.
	db.exec("VACUUM");
	checkIntegrity(db);
	if (db.query("PRAGMA wal_checkpoint(TRUNCATE)").values()[0]?.[0] !== 0) throw new Error("Busy WAL");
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
