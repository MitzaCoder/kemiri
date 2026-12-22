import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { applySqliteMigrations, SQLITE_MIGRATIONS } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";
import { readAllowedBackendOrigins } from "../src/device-auth.ts";
import { openStorageReadOnly } from "../src/request-backfill.ts";
import { RequestLogStore } from "../src/request-log-store.ts";
import { ensureSessionSchema, openSessionStorage, recordSessionUpgradeHealthy, verifyUpgradeCopy } from "../src/session-schema.ts";
import {
	openBunSqliteReadOnly,
	openNodeSqliteReadOnly,
	setSqlite354SimulationForTests,
	sqliteFileUri,
	vacuumCopySqlite,
} from "../src/sqlite-readonly.ts";
import { readForgottenWorkspaceRecords } from "../src/worker-workspace-history.ts";
import { rollbackWarnings } from "../../../scripts/aiki.ts";

const roots: string[] = [];

afterEach(() => {
	setSqlite354SimulationForTests({ strictReadOnlyShm: false, rejectExistingVacuumTarget: false });
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeDir(prefix = "sqlite-readonly-"): string {
	const root = mkdtempSync(join(realpathSync(tmpdir()), prefix));
	roots.push(root);
	return root;
}

function createCleanlyClosedWalDb(path: string): void {
	const db = new DatabaseSync(path);
	try {
		db.exec("PRAGMA journal_mode = WAL; CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT); INSERT INTO items VALUES (1, 'ok'); PRAGMA wal_checkpoint(TRUNCATE);");
	} finally { db.close(); }
	expect(existsSync(`${path}-wal`)).toBe(false);
	expect(existsSync(`${path}-shm`)).toBe(false);
}

async function createCleanlyClosedSchema2Session(path: string): Promise<void> {
	const adapter = await openNodeSqliteDatabase(path);
	await applySqliteMigrations(adapter, SQLITE_MIGRATIONS.slice(0, 2));
	await adapter.close();
	const db = new DatabaseSync(path);
	try {
		db.exec("PRAGMA journal_mode = WAL;");
		db.prepare("INSERT INTO tasks VALUES (1, 1, '\"example\"', 'terminal', 0, 0, '{}')").run();
		db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
	} finally { db.close(); }
	expect(existsSync(`${path}-wal`)).toBe(false);
	expect(existsSync(`${path}-shm`)).toBe(false);
}

test("SQLite readonly_shm=1 reproduces macOS 27 SQLITE_CANTOPEN (14) on cleanly closed WAL DBs without sidecars", () => {
	const dir = makeDir();
	const path = join(dir, "wal.sqlite");
	createCleanlyClosedWalDb(path);

	// Without the fix, opening a cleanly closed WAL database with readonly_shm=1 fails with SQLITE_CANTOPEN (14).
	const raw = new DatabaseSync(sqliteFileUri(path, "mode=ro&readonly_shm=1"), { readOnly: true });
	try {
		expect(() => raw.prepare("SELECT label FROM items").get()).toThrow("unable to open database file");
	} finally { raw.close(); }
});

test("openNodeSqliteReadOnly and openBunSqliteReadOnly survive SQLITE_CANTOPEN, stay query-only, and never create missing files", () => {
	const dir = makeDir();
	const path = join(dir, "weird ?#%.sqlite");
	createCleanlyClosedWalDb(path);
	const before = statSync(path);

	setSqlite354SimulationForTests({ strictReadOnlyShm: true });

	const nodeDb = openNodeSqliteReadOnly(path);
	try {
		expect(nodeDb.prepare("SELECT label FROM items").get()).toEqual({ label: "ok" });
		expect(() => nodeDb.exec("INSERT INTO items VALUES (2, 'no')")).toThrow(/readonly/i);
	} finally { nodeDb.close(); }
	expect(existsSync(`${path}-wal`)).toBe(false);
	expect(existsSync(`${path}-shm`)).toBe(false);
	expect(statSync(path).size).toBe(before.size);
	expect(statSync(path).mtimeMs).toBe(before.mtimeMs);

	const bunDb = openBunSqliteReadOnly(path, { strict: true });
	try {
		expect(bunDb.query<{ label: string }, []>("SELECT label FROM items").get()).toEqual({ label: "ok" });
		expect(() => bunDb.exec("INSERT INTO items VALUES (2, 'no')")).toThrow(/readonly/i);
	} finally { bunDb.close(); }
	expect(existsSync(`${path}-wal`)).toBe(false);
	expect(existsSync(`${path}-shm`)).toBe(false);

	// Missing files must fail without creating an empty database file.
	const missing = join(dir, "missing.sqlite");
	expect(() => openNodeSqliteReadOnly(missing)).toThrow();
	expect(() => openBunSqliteReadOnly(missing)).toThrow();
	expect(existsSync(missing)).toBe(false);

	// Non-SQLite corrupt files fail with NOTADB instead of falling back.
	const corrupt = join(dir, "corrupt.sqlite");
	writeFileSync(corrupt, "not a sqlite database");
	expect(() => openNodeSqliteReadOnly(corrupt)).toThrow();
	expect(() => openBunSqliteReadOnly(corrupt)).toThrow();
});

test("live WAL writer with uncommitted and uncheckpointed frames stays unblocked and uncheckpointed during read-only opens", () => {
	const dir = makeDir();
	const path = join(dir, "live.sqlite");
	createCleanlyClosedWalDb(path);
	setSqlite354SimulationForTests({ strictReadOnlyShm: true, rejectExistingVacuumTarget: true });

	const writer = new DatabaseSync(path);
	try {
		writer.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
		writer.exec("INSERT INTO items VALUES (2, 'committed-wal')");
		const walSizeBefore = statSync(`${path}-wal`).size;
		expect(walSizeBefore).toBeGreaterThan(0);

		writer.exec("BEGIN IMMEDIATE");
		writer.exec("INSERT INTO items VALUES (3, 'uncommitted')");

		// Because the live writer holds -shm, both read-only opens succeed directly without disturbing the WAL.
		const nodeReader = openNodeSqliteReadOnly(path);
		try {
			expect(nodeReader.prepare("SELECT label FROM items ORDER BY id").all()).toEqual([{ label: "ok" }, { label: "committed-wal" }]);
		} finally { nodeReader.close(); }

		const bunReader = openBunSqliteReadOnly(path, { strict: true });
		try {
			expect(bunReader.query<{ label: string }, []>("SELECT label FROM items ORDER BY id").all()).toEqual([{ label: "ok" }, { label: "committed-wal" }]);
		} finally { bunReader.close(); }

		// Snapshot via VACUUM INTO also reads only committed WAL rows while the writer holds BEGIN IMMEDIATE.
		const snapshotPath = join(dir, "live.backup");
		vacuumCopySqlite(path, snapshotPath, { engine: "node", mode: 0o600 });
		const snapshot = openNodeSqliteReadOnly(snapshotPath);
		try {
			expect(snapshot.prepare("SELECT label FROM items ORDER BY id").all()).toEqual([{ label: "ok" }, { label: "committed-wal" }]);
		} finally { snapshot.close(); }

		expect(statSync(`${path}-wal`).size).toBeGreaterThanOrEqual(walSizeBefore);
		writer.exec("COMMIT");
		expect(writer.prepare("SELECT count(*) AS count FROM items").get()).toEqual({ count: 3 });
	} finally { writer.close(); }
});

test("session upgrade, pre-existing upgrade-error recovery, backfill, history, and rollback checks all pass under macOS 27 simulation", async () => {
	const dir = makeDir();
	const dataDir = join(dir, "data");
	const projectDir = join(dataDir, "projects", "demo");
	mkdirSync(projectDir, { recursive: true });
	const sessionPath = join(projectDir, "session.sqlite");
	await createCleanlyClosedSchema2Session(sessionPath);

	// Simulate pilot.9 leaving behind a session.sqlite.upgrade-error veto marker while the store stays intact at schema 2.
	const markerPath = `${sessionPath}.upgrade-error`;
	writeFileSync(markerPath, "Keep rollback copies.\n", { mode: 0o600 });

	setSqlite354SimulationForTests({ strictReadOnlyShm: true, rejectExistingVacuumTarget: true });

	// 1. Pre-upgrade rollbackWarnings reads cleanly closed schema-2 WAL store without false "(could not verify)".
	expect(rollbackWarnings(dataDir)).toEqual([]);

	// 2. ensureSessionSchema succeeds under strict readonly_shm + non-existing VACUUM target, creates private backup and migrates.
	await ensureSessionSchema(sessionPath);
	const backups = readdirSync(dirname(sessionPath)).filter(name => name.includes(".schema-2-") && name.endsWith(".backup"));
	expect(backups).toHaveLength(1);
	const backupPath = join(dirname(sessionPath), backups[0]!);
	expect(statSync(backupPath).mode & 0o777).toBe(0o600);
	expect(existsSync(markerPath)).toBe(true); // Marker stays until a healthy Harness open clears it.

	// 3. Reopening the upgraded store works cleanly and a healthy Harness open clears the pilot.9 marker and starts a fresh 14-day clock.
	const storage = await openSessionStorage(sessionPath);
	await storage.close(BACKGROUND_CONTEXT);
	expect(existsSync(`${sessionPath}-shm`)).toBe(false);

	const healthyAt = Date.now();
	await recordSessionUpgradeHealthy(sessionPath, healthyAt);
	expect(existsSync(markerPath)).toBe(false);
	expect(existsSync(backupPath)).toBe(true);

	// 4. verifyUpgradeCopy succeeds on the cleanly closed WAL store after 14 healthy days.
	const DAY = 86_400_000;
	await expect(verifyUpgradeCopy(sessionPath, backupPath, healthyAt + 13 * DAY)).rejects.toThrow();
	await verifyUpgradeCopy(sessionPath, backupPath, healthyAt + 14 * DAY);

	// 5. Read-only backfill reader and forgotten workspace history reader work on cleanly closed WAL store.
	const roStorage = await openStorageReadOnly(sessionPath);
	try {
		expect(await roStorage.scanConversations({ order: "ascending" }, 10, undefined, BACKGROUND_CONTEXT)).toMatchObject({ items: [] });
	} finally { await roStorage.close(BACKGROUND_CONTEXT); }

	expect(await readForgottenWorkspaceRecords(sessionPath, "kemiri.workers", 1, new Map([["w1", join(dir, "w1")]]), AbortSignal.timeout(5_000))).toEqual([]);

	// 6. Post-upgrade rollbackWarnings reports schema 3 cleanly (not "could not verify").
	expect(rollbackWarnings(dataDir)).toEqual([`${JSON.stringify(sessionPath)} (schema 3)`]);
});

test("RequestLogStore readonly open, copyLegacy, and DeviceAuth readAllowedBackendOrigins work on cleanly closed WAL stores under simulation", () => {
	const dir = makeDir();
	const legacyPath = join(dir, "request-log.sqlite");
	const currentPath = join(dir, "request-log-v3.sqlite");
	const store = RequestLogStore.open(legacyPath, { now: 1_000 });
	store.close();
	expect(existsSync(`${legacyPath}-wal`)).toBe(false);
	expect(existsSync(`${legacyPath}-shm`)).toBe(false);

	setSqlite354SimulationForTests({ strictReadOnlyShm: true, rejectExistingVacuumTarget: true });

	// copyLegacy via VACUUM INTO + readonly open on cleanly closed WAL store
	expect(RequestLogStore.copyLegacy(legacyPath, currentPath)).toBe(true);
	const migrated = RequestLogStore.open(currentPath, { now: 1_000 });
	migrated.close();
	expect(existsSync(`${currentPath}-shm`)).toBe(false);
	const ro = RequestLogStore.open(currentPath, { readonly: true });
	try {
		expect(ro.liveSince()).toBe(1_000);
	} finally { ro.close(); }

	// auth.sqlite even if switched to WAL mode and cleanly closed
	const authDir = join(dir, "auth");
	mkdirSync(authDir, { recursive: true });
	const authFile = join(authDir, "auth.sqlite");
	const authDb = new Database(authFile, { create: true });
	try {
		authDb.exec("PRAGMA journal_mode = WAL; CREATE TABLE auth (id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL);");
		authDb.query("INSERT INTO auth (id, state) VALUES (1, ?)").run(JSON.stringify({ hosts: ["https://example.test"] }));
		authDb.exec("PRAGMA wal_checkpoint(TRUNCATE);");
	} finally { authDb.close(); }
	expect(existsSync(`${authFile}-shm`)).toBe(false);
	expect(readAllowedBackendOrigins(authDir, {})).toEqual(["https://example.test"]);
});
