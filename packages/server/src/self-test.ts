import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node";
import { createPackagedPhotonImages } from "./binary-images.ts";
import { packagedResources } from "./packaged-resources.ts";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { applySqliteMigrations, SQLITE_MIGRATIONS } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";
import { constants, chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Database } from "bun:sqlite";
import { isDiskFull, LowDiskSpaceError } from "./errors.ts";
import { classifyStoreFailure, forgetSessionOpenFailures, openSessionStorage } from "./session-schema.ts";
import { openBunSqliteReadOnly, openNodeSqliteReadOnly, setSqlite354SimulationForTests, vacuumCopySqlite } from "./sqlite-readonly.ts";

export type SelfTestCheck = {
	name: string;
	/** `ok: true` with `skipped` means the check could not give an answer here (no stores, no space), which never fails a release. */
	ok: boolean;
	skipped?: boolean;
	code?: string;
	detail: string;
	ms: number;
};
export type SelfTestReport = {
	kemiriSelfTest: 1;
	ok: boolean;
	sqliteVersion: string;
	runtime: string;
	platform: string;
	checks: SelfTestCheck[];
};
export type SelfTestOptions = {
	/** The live data directory. Its stores are only read: each is cloned into a scratch directory first. */
	dataDir?: string;
	/** Where scratch copies go. Must be on the data directory's filesystem for a copy-on-write clone. */
	scratchParent?: string;
	maxClonedStores?: number;
	/** Largest store cloned with copy-on-write. */
	maxCloneBytes?: number;
	/** Largest store copied byte by byte when the filesystem cannot clone. */
	maxCopyBytes?: number;
	/** `pilot9`: rehearse the pilot.9 failure (`KEMIRI_SELF_TEST_SIMULATE`, read by the CLI). */
	simulate?: string;
};

const MB = 2 ** 20;

function errorCode(error: unknown): string {
	if (error && typeof error === "object") {
		const value = error as { code?: unknown; errcode?: unknown; message?: unknown };
		if (typeof value.code === "string" && value.code !== "ERR_SQLITE_ERROR") return value.code;
		if (typeof value.message === "string" && /unable to open database file/i.test(value.message)) return "SQLITE_CANTOPEN";
		if (typeof value.errcode === "number") return `SQLITE_${value.errcode}`;
	}
	return "error";
}
const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 400);

async function timed(checks: SelfTestCheck[], name: string, run: () => Promise<string | { skipped: string }> | string | { skipped: string }): Promise<boolean> {
	const started = performance.now();
	try {
		const result = await run();
		const ms = Math.round(performance.now() - started);
		if (typeof result === "string") checks.push({ name, ok: true, detail: result, ms });
		else checks.push({ name, ok: true, skipped: true, detail: result.skipped, ms });
		return true;
	} catch (error) {
		// Too little disk space says nothing about the release.
		if (error instanceof LowDiskSpaceError || isDiskFull(error)) {
			checks.push({ name, ok: true, skipped: true, detail: "Not enough free disk space for this check", ms: Math.round(performance.now() - started) });
			return true;
		}
		checks.push({ name, ok: false, code: errorCode(error), detail: describe(error), ms: Math.round(performance.now() - started) });
		return false;
	}
}

function schemaVersion(path: string): number | undefined {
	const db = openNodeSqliteReadOnly(path);
	try { return (db.prepare("SELECT version FROM durable_schema WHERE singleton = 1").get() as { version?: number } | undefined)?.version; }
	finally { db.close(); }
}
function quickCheck(path: string): void {
	const db = openNodeSqliteReadOnly(path);
	try {
		const row = db.prepare("PRAGMA quick_check").get() as { quick_check?: string } | undefined;
		if (row?.quick_check !== "ok") throw new Error(`quick_check reported ${row?.quick_check ?? "nothing"}`);
	} finally { db.close(); }
}

/** A pilot.8-style store: schema 2 with a row, cleanly closed in WAL mode so no `-wal` or `-shm` file remains. */
async function createClosedWalStore(path: string): Promise<void> {
	const adapter = await openNodeSqliteDatabase(path);
	await applySqliteMigrations(adapter, SQLITE_MIGRATIONS.slice(0, 2));
	await adapter.close();
	const db = new DatabaseSync(path);
	try {
		db.exec("PRAGMA journal_mode = WAL");
		db.prepare("INSERT INTO tasks VALUES (1, 1, ?, 'terminal', 0, 0, '{}')").run(JSON.stringify("self-test"));
		db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
	} finally { db.close(); }
	for (const side of ["-wal", "-shm"]) rmSync(path + side, { force: true });
}

/** Copy-on-write where the filesystem supports it (APFS clonefile, btrfs/XFS reflink). Throws where it does not. */
function cloneFile(source: string, destination: string): void {
	copyFileSync(source, destination, constants.COPYFILE_FICLONE_FORCE);
	chmodSync(destination, 0o600);
}
function signature(path: string): string {
	const info = statSync(path, { throwIfNoEntry: false });
	return info ? `${info.size}:${info.mtimeMs}` : "none";
}

/**
 * Clone a store that a live server may be writing. The clone is only trusted if neither the store nor its WAL changed
 * while it was copied; otherwise a read-transaction snapshot (`VACUUM INTO`) gives a consistent copy instead.
 */
function cloneLiveStore(source: string, destination: string, options: Required<Pick<SelfTestOptions, "maxCloneBytes" | "maxCopyBytes">>): { method: string } | { skipped: string } {
	const size = statSync(source).size + (statSync(source + "-wal", { throwIfNoEntry: false })?.size ?? 0);
	if (size <= options.maxCloneBytes) {
		for (let attempt = 0; attempt < 3; attempt++) {
			const before = [signature(source), signature(source + "-wal")].join("|");
			try {
				rmSync(destination, { force: true }); rmSync(destination + "-wal", { force: true });
				cloneFile(source, destination);
				if (existsSync(source + "-wal")) cloneFile(source + "-wal", destination + "-wal");
			} catch { break; }
			if ([signature(source), signature(source + "-wal")].join("|") === before) return { method: "copy-on-write clone" };
		}
		rmSync(destination, { force: true }); rmSync(destination + "-wal", { force: true });
	}
	if (size > options.maxCopyBytes) return { skipped: `${Math.round(size / MB)} MiB is too large to copy where this filesystem cannot clone it` };
	vacuumCopySqlite(source, destination, { engine: "node" });
	return { method: "snapshot copy" };
}

/** The data a self-test may need: its project stores, newest first. */
function realStores(dataDir: string): string[] {
	const projects = join(dataDir, "projects");
	if (!existsSync(projects)) return [];
	const found: { path: string; at: number }[] = [];
	for (const entry of readdirSync(projects, { withFileTypes: true })) {
		const path = join(projects, entry.name, "session.sqlite");
		if (entry.isDirectory() && statSync(path, { throwIfNoEntry: false })?.isFile()) found.push({ path, at: Math.max(statSync(path).mtimeMs, statSync(path + "-wal", { throwIfNoEntry: false })?.mtimeMs ?? 0) });
	}
	return found.sort((a, b) => b.at - a.at).map(entry => entry.path);
}

/**
 * What a release must manage on this computer before it replaces the running one. The candidate binary runs this
 * against synthetic stores and against scratch clones of real ones, so a SQLite or OS incompatibility is found while
 * the old release still serves. It never writes to the data directory except for its own scratch directory, removed at the end.
 */
export async function runSelfTest(options: SelfTestOptions = {}): Promise<SelfTestReport> {
	if (options.simulate === "pilot9") {
		// Rehearsal: macOS 27's SQLite 3.54 together with pilot.9's missing fallback.
		setSqlite354SimulationForTests({ strictReadOnlyShm: true, rejectExistingVacuumTarget: true, disableCantOpenFallback: true });
	}
	const checks: SelfTestCheck[] = [];
	const maxClonedStores = options.maxClonedStores ?? 3;
	const limits = { maxCloneBytes: options.maxCloneBytes ?? 256 * MB, maxCopyBytes: options.maxCopyBytes ?? 64 * MB };
	const sqlite = new DatabaseSync(":memory:");
	const sqliteVersion = (sqlite.prepare("SELECT sqlite_version() AS version").get() as { version: string }).version;
	sqlite.close();

	const scratchParent = options.scratchParent ?? options.dataDir ?? tmpdir();
	mkdirSync(scratchParent, { recursive: true });
	const scratch = mkdtempSync(join(scratchParent, ".self-test-"));
	chmodSync(scratch, 0o700);
	try {
		const synthetic = join(scratch, "synthetic.sqlite");
		const created = await timed(checks, "closed-wal-store", async () => {
			await createClosedWalStore(synthetic);
			if (existsSync(synthetic + "-wal") || existsSync(synthetic + "-shm")) throw new Error("A cleanly closed WAL store still has sidecar files");
			quickCheck(synthetic);
			if (schemaVersion(synthetic) !== 2) throw new Error("The synthetic store is not schema 2");
			return "A closed WAL store without sidecars opens read-only";
		});
		if (created) {
			await timed(checks, "schema-migration", async () => {
				const storage = await openSessionStorage(synthetic);
				await storage.close(BACKGROUND_CONTEXT);
				if (schemaVersion(synthetic) !== 3) throw new Error("The synthetic store did not migrate to schema 3");
				quickCheck(synthetic);
				return "Production store open migrates schema 2 to 3";
			});
			await timed(checks, "vacuum-into", async () => {
				const backups = readdirSync(scratch).filter(name => name.startsWith("synthetic.sqlite.schema-2-") && name.endsWith(".backup"));
				if (checks.some(check => check.name === "schema-migration" && check.skipped)) return { skipped: "The store was not migrated" };
				if (backups.length !== 1) throw new Error(`Expected one rollback copy, found ${backups.length}`);
				if (schemaVersion(join(scratch, backups[0]!)) !== 2) throw new Error("The rollback copy is not schema 2");
				const again = join(scratch, "again.sqlite");
				vacuumCopySqlite(synthetic, again, { engine: "node" });
				quickCheck(again);
				const bunCopy = join(scratch, "again-bun.sqlite");
				vacuumCopySqlite(synthetic, bunCopy, { engine: "bun" });
				return "VACUUM INTO writes a complete rollback copy to a path that does not exist yet";
			});
			await timed(checks, "bun-sqlite-read", () => {
				const db = openBunSqliteReadOnly(synthetic, { strict: true });
				try {
					db.query("SELECT count(*) AS count FROM tasks").get();
				} finally { db.close(); }
				return "bun:sqlite opens the same store";
			});
		}

		await timed(checks, "worker-wasm", async () => {
			const { createCodemodeSandbox } = await import("./codemode.ts");
			const sandbox = createCodemodeSandbox();
			try {
				const result = await sandbox.execute("return 6 * 7");
				if (!result.ok || result.value !== 42) throw new Error("QuickJS worker check failed");
			} finally { await sandbox.close(); }
			const processor = packagedResources.photonWorker ? createPackagedPhotonImages() : await createNodePhotonImages({ idleMs: 1 });
			// Force a decode and resize of a synthetic 2x2 black PNG.
			const pixels = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAC0lEQVR4nGNgQAYAAA4AAamRc7EAAAAASUVORK5CYII=", "base64");
			const image = await processor.prepare(pixels, "image/png", { maxWidth: 1, maxHeight: 1, maxBytes: 4096 });
			if (image?.resized?.to.width !== 1) throw new Error("Photon resize check failed");
			return "QuickJS runs a script and Photon resizes an image";
		});

		if (options.dataDir) {
			const stores = realStores(options.dataDir).slice(0, maxClonedStores);
			if (stores.length === 0) checks.push({ name: "real-store-clone", ok: true, skipped: true, detail: "No project store to clone yet", ms: 0 });
			let index = 0;
			for (const source of stores) {
				const name = `real-store-clone-${++index}`;
				await timed(checks, name, async () => {
					const folder = join(scratch, `clone-${index}`);
					mkdirSync(folder, { mode: 0o700 });
					const clone = join(folder, "session.sqlite");
					// Without reflinks, VACUUM reads the source before quick_check can inspect a clone.
					// Only explicit SQLite corruption here is evidence of pre-existing damage.
					let cloned: ReturnType<typeof cloneLiveStore>;
					try { cloned = cloneLiveStore(source, clone, limits); }
					catch (error) {
						const { code } = classifyStoreFailure(error);
						if (/^SQLITE_(NOTADB|CORRUPT)(_|$)/.test(code)) return { skipped: "A real store is already damaged; it was not used to judge the release" };
						throw error;
					}
					if ("skipped" in cloned) return cloned;
					try {
						// A store that is already damaged says nothing about the release: the running one cannot open it either.
						try { quickCheck(clone); } catch (error) {
							if (!classifyStoreFailure(error).defect) return { skipped: "A real store is already damaged; it was not used to judge the release" };
							throw error;
						}
						const storage = await openSessionStorage(clone);
						await storage.close(BACKGROUND_CONTEXT);
					} catch (error) {
						// The scratch space shares the data disk. Too little room to upgrade a copy says nothing about the release.
						if (error instanceof LowDiskSpaceError) return { skipped: "Not enough free disk space to upgrade a scratch copy" };
						throw error;
					}
					quickCheck(clone);
					return `A ${cloned.method} of a real store opens, upgrades if needed and passes quick_check`;
				});
			}
			const authFile = join(options.dataDir, "auth.sqlite");
			if (existsSync(authFile)) {
				await timed(checks, "auth-store-clone", () => {
					const clone = join(scratch, "auth.sqlite");
					const cloned = cloneLiveStore(authFile, clone, limits);
					if ("skipped" in cloned) return cloned;
					const db = new Database(clone);
					try {
						const row = db.query("PRAGMA quick_check").get() as { quick_check?: string } | null;
						if (row?.quick_check !== "ok") throw new Error(`quick_check reported ${row?.quick_check ?? "nothing"}`);
					} finally { db.close(); }
					return `A ${cloned.method} of the sign-in store opens`;
				});
			}
		}
	} finally {
		forgetSessionOpenFailures(scratch);
		rmSync(scratch, { recursive: true, force: true });
	}
	return {
		kemiriSelfTest: 1, ok: checks.every(check => check.ok), sqliteVersion,
		runtime: process.versions.bun ? `bun ${process.versions.bun}` : "unknown", platform: `${process.platform}/${process.arch}`, checks,
	};
}
