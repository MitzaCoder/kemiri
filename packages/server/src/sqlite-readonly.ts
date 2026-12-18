import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const SQLITE_CANTOPEN = 14;
const DEFAULT_BUSY_TIMEOUT_MS = 5_000;

let strictReadOnlyShmSimulation = false;
let rejectExistingVacuumTargetSimulation = false;
let disableCantOpenFallbackSimulation = false;

/** Test hook to reproduce macOS 27's system SQLite 3.54 behaviours on any host. */
export function setSqlite354SimulationForTests(options: { strictReadOnlyShm?: boolean; rejectExistingVacuumTarget?: boolean; disableCantOpenFallback?: boolean }): void {
	// `disableCantOpenFallback` reproduces pilot.9, which lacked the fallback below: its read-only opens failed outright.
	if (options.disableCantOpenFallback !== undefined) disableCantOpenFallbackSimulation = options.disableCantOpenFallback;
	if (options.strictReadOnlyShm !== undefined) strictReadOnlyShmSimulation = options.strictReadOnlyShm;
	if (options.rejectExistingVacuumTarget !== undefined) rejectExistingVacuumTargetSimulation = options.rejectExistingVacuumTarget;
}

export function isSqliteCantOpen(error: unknown): boolean {
	if (!error || typeof error !== "object") return false;
	const sqlite = error as { code?: unknown; errcode?: unknown; errno?: unknown };
	if (typeof sqlite.errcode === "number" && (sqlite.errcode & 0xff) === SQLITE_CANTOPEN) return true;
	if (typeof sqlite.errno === "number" && (sqlite.errno & 0xff) === SQLITE_CANTOPEN) return true;
	if (typeof sqlite.code === "string" && (sqlite.code === "SQLITE_CANTOPEN" || sqlite.code.startsWith("SQLITE_CANTOPEN_"))) return true;
	return false;
}

export function sqliteFileUri(path: string, query: string): string {
	const encoded = path.replaceAll("%", "%25").replaceAll("?", "%3F").replaceAll("#", "%23");
	return `file:${encoded}?${query}`;
}

function isExistingFile(path: string): boolean {
	try { return statSync(path, { throwIfNoEntry: false })?.isFile() === true; }
	catch { return false; }
}

/** SQLite file format header bytes 18-19 are (2, 2) for WAL mode. Used only by test simulation. */
function isWalWithoutShm(path: string): boolean {
	if (existsSync(`${path}-shm`)) return false;
	let fd: number | undefined;
	try {
		fd = openSync(path, "r");
		const header = Buffer.alloc(20);
		return readSync(fd, header, 0, 20, 0) === 20 && header[18] === 2 && header[19] === 2;
	} catch {
		return false;
	} finally {
		if (fd !== undefined) try { closeSync(fd); } catch { /* ignore */ }
	}
}

// Older system libraries silently ignore readonly_shm=1. Inject before either binding creates sidecars.
function simulateClosedWalFailure(path: string): void {
	if (strictReadOnlyShmSimulation && path !== ":memory:" && isWalWithoutShm(path)) {
		throw Object.assign(new Error("unable to open database file"), { code: "SQLITE_CANTOPEN", errno: SQLITE_CANTOPEN });
	}
}

function syncPath(path: string): void {
	const fd = openSync(path, "r");
	try { fsyncSync(fd); } finally { closeSync(fd); }
}

/**
 * Open an existing SQLite database for reading using `node:sqlite`.
 * Tries a true read-only connection first and probes page 1 so SQLite attaches WAL shared memory immediately.
 * If a cleanly closed WAL store has no `-shm` sidecar and SQLite rejects the read-only open with SQLITE_CANTOPEN
 * (as on macOS 27's system SQLite 3.54), falls back to a non-creating read-write open with `PRAGMA query_only = ON`
 * (omitted only when `allowVacuumInto` is set, since SQLite refuses `VACUUM INTO` under `query_only`).
 */
export function openNodeSqliteReadOnly(
	path: string,
	options: { timeout?: number; allowVacuumInto?: boolean } = {},
): DatabaseSync {
	const timeout = options.timeout ?? DEFAULT_BUSY_TIMEOUT_MS;
	let attempt: DatabaseSync | undefined;
	try {
		simulateClosedWalFailure(path);
		attempt = new DatabaseSync(path, { readOnly: true, timeout });
		attempt.prepare("PRAGMA schema_version").get();
		return attempt;
	} catch (error) {
		try { attempt?.close(); } catch { /* Preserve the original open error. */ }
		if (disableCantOpenFallbackSimulation || !isSqliteCantOpen(error) || path === ":memory:" || !isExistingFile(path)) throw error;
	}
	const fallback = new DatabaseSync(sqliteFileUri(path, "mode=rw"), { timeout });
	try {
		if (!options.allowVacuumInto) fallback.exec("PRAGMA query_only = ON");
		fallback.prepare("PRAGMA schema_version").get();
		return fallback;
	} catch (error) {
		try { fallback.close(); } catch { /* Preserve the fallback error. */ }
		throw error;
	}
}

/**
 * Open an existing SQLite database for reading using `bun:sqlite`.
 * Mirrors `openNodeSqliteReadOnly`: genuine read-only first, then non-creating read-write with `PRAGMA query_only = ON`
 * only when SQLITE_CANTOPEN hits an existing file (cleanly closed WAL store without `-shm` on macOS 27).
 */
export function openBunSqliteReadOnly(
	path: string,
	options: { strict?: boolean; timeout?: number; allowVacuumInto?: boolean } = {},
): Database {
	const timeout = options.timeout ?? DEFAULT_BUSY_TIMEOUT_MS;
	const strict = options.strict ?? false;
	let attempt: Database | undefined;
	try {
		simulateClosedWalFailure(path);
		attempt = new Database(path, { readonly: true, strict });
		attempt.exec(`PRAGMA busy_timeout = ${timeout}`);
		attempt.query("PRAGMA schema_version").get();
		return attempt;
	} catch (error) {
		try { attempt?.close(); } catch { /* Preserve the original open error. */ }
		if (disableCantOpenFallbackSimulation || !isSqliteCantOpen(error) || path === ":memory:" || !isExistingFile(path)) throw error;
	}
	const fallback = new Database(path, { readwrite: true, create: false, strict });
	try {
		fallback.exec(`PRAGMA busy_timeout = ${timeout}`);
		if (!options.allowVacuumInto) fallback.exec("PRAGMA query_only = ON");
		fallback.query("PRAGMA schema_version").get();
		return fallback;
	} catch (error) {
		try { fallback.close(); } catch { /* Preserve the fallback error. */ }
		throw error;
	}
}

/**
 * Snapshot a SQLite database into `destinationPath` via `VACUUM INTO` inside a private 0700 staging directory on the
 * same filesystem. Letting `VACUUM INTO` create a non-existent target file avoids macOS 27's rejection of pre-existing
 * empty files while preserving 0600 permissions before atomic publication.
 */
export function vacuumCopySqlite(
	sourcePath: string,
	destinationPath: string,
	options: { engine?: "node" | "bun"; timeout?: number; mode?: number } = {},
): void {
	const mode = options.mode ?? 0o600;
	const stage = `${destinationPath}.${randomUUID()}.partial`;
	mkdirSync(stage, { mode: 0o700 });
	const partial = join(stage, "copy.sqlite");
	try {
		if (rejectExistingVacuumTargetSimulation && existsSync(partial)) {
			throw new Error("output file already exists");
		}
		if (options.engine === "bun") {
			const source = openBunSqliteReadOnly(sourcePath, { strict: true, timeout: options.timeout, allowVacuumInto: true });
			try { source.query("VACUUM INTO ?").run(partial); } finally { source.close(); }
		} else {
			const source = openNodeSqliteReadOnly(sourcePath, { timeout: options.timeout, allowVacuumInto: true });
			try { source.prepare("VACUUM INTO ?").run(partial); } finally { source.close(); }
		}
		chmodSync(partial, mode);
		syncPath(partial);
		renameSync(partial, destinationPath);
		syncPath(dirname(destinationPath));
	} finally {
		rmSync(stage, { recursive: true, force: true });
	}
}
