import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readdir, realpath, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { createRegistry, defineExtension, Harness, type ConversationId } from "@earendil-works/pi-durable";
import { applySqliteMigrations, SQLITE_MIGRATIONS } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";
import { openNodeSqliteReadOnly } from "../src/sqlite-readonly.ts";
import { ensureSessionSchema, failedSessionOpens, lowDiskError, openSessionStorage } from "../src/session-schema.ts";
import { LowDiskSpaceError } from "../src/errors.ts";
import { openStorageReadOnly } from "../src/request-backfill.ts";
import { createSetup } from "./support.ts";
import { ownerControl } from "./device-auth-test-support.ts";
import { writeSelfUpdate } from "../src/self-update.ts";
import { EMPTY_ATTENTION } from "../src/sidebar-attention.ts";
import { probeServerHealth } from "../../../scripts/installed-supervisor.ts";

async function legacy(path: string, kind = "example"): Promise<void> {
	const adapter = await openNodeSqliteDatabase(path);
	await applySqliteMigrations(adapter, SQLITE_MIGRATIONS.slice(0, 2));
	await adapter.close();
	const db = new DatabaseSync(path);
	try {
		db.prepare("INSERT INTO tasks VALUES (1, 1, ?, 'terminal', 0, 0, '{}')").run(JSON.stringify(kind));
	} finally { db.close(); }
}

function snapshot(path: string) {
	const db = openNodeSqliteReadOnly(path);
	try {
		return { version: db.prepare("SELECT version FROM durable_schema").get()?.version, kind: db.prepare("SELECT kind FROM tasks").get()?.kind };
	} finally { db.close(); }
}

async function copies(path: string): Promise<string[]> {
	return (await readdir(dirname(path))).filter(name => name.includes(".schema-2-") && name.endsWith(".backup")).map(name => join(dirname(path), name));
}

async function fixture(run: (path: string) => Promise<void>) {
	const root = await mkdtemp(join(await realpath(tmpdir()), "session-schema-"));
	try { await run(join(root, "session.sqlite")); } finally { await rm(root, { recursive: true, force: true }); }
}

test("schema 2 is backed up before migration, including committed WAL data; reopening does not copy again", () => fixture(async path => {
	await legacy(path);
	const writer = new DatabaseSync(path);
	writer.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE tasks SET kind='\"new committed value\"'");
	try {
		await ensureSessionSchema(path);
		const backups = await copies(path);
		expect(backups).toHaveLength(1);
		expect(snapshot(backups[0]!)).toEqual({ version: 2, kind: '"new committed value"' });
		expect(snapshot(path)).toEqual({ version: 3, kind: "new committed value" });
		const storage = await openSessionStorage(path);
		await storage.close(BACKGROUND_CONTEXT);
		expect(await copies(path)).toEqual(backups);
	} finally { writer.close(); }
}));

test("insufficient free space leaves schema 2 unchanged with no partial backup", () => fixture(async path => {
	await legacy(path);
	await expect(ensureSessionSchema(path, () => 0)).rejects.toThrow("Not enough free disk space");
	expect(snapshot(path)).toEqual({ version: 2, kind: '"example"' });
	expect(await copies(path)).toEqual([]);
	// Freeing space must be enough, and nothing may blame the release: no veto marker, no defect.
	expect(await readdir(dirname(path))).not.toContain(`${path.split("/").at(-1)}.upgrade-error`);
	expect(failedSessionOpens().filter(failure => failure.path === path)).toEqual([{ path, code: "low_disk_space", defect: false }]);
	await ensureSessionSchema(path);
	expect(snapshot(path).version).toBe(3);
}));

test("a full disk explains a SQLite failure that would otherwise blame the release", () => fixture(async path => {
	await legacy(path);
	const cantOpen = Object.assign(new Error("unable to open database file"), { code: "SQLITE_CANTOPEN" });
	expect(lowDiskError(path, cantOpen, () => 0)).toBeInstanceOf(LowDiskSpaceError);
	expect(lowDiskError(path, cantOpen, () => 2 ** 40)).toBe(cantOpen);
	expect(lowDiskError(path, Object.assign(new Error("database or disk is full"), { errcode: 13 }), () => 2 ** 40)).toBeInstanceOf(LowDiskSpaceError);
	const other = new Error("synthetic");
	expect(lowDiskError(path, other, () => 0)).toBe(other);
}));

for (const kind of ["bad\u0000kind", "bad\ud800kind"]) test(`invalid indexed string ${JSON.stringify(kind)} is reported and preserved in schema 2`, () => fixture(async path => {
	await legacy(path, kind);
	await expect(ensureSessionSchema(path)).rejects.toThrow("tasks.kind: 1 row(s), e.g. IDs 1");
	expect(snapshot(path)).toEqual({ version: 2, kind: JSON.stringify(kind) });
	await expect(ensureSessionSchema(path)).rejects.toThrow("No conversion made");
	expect(await copies(path)).toEqual([]);
}));

test("pilot.8 can stop a checking candidate without converting stores; only confirmed startup runs maintenance", async () => {
	const setup = await createSetup({ terminals: false });
	const { root, dataDir, server: { manager: { store } } } = setup;
	await setup.server.stop();
	const other = join(root, "other");
	await mkdir(other);
	const closed = await store.add(setup.projectDir);
	const archived = await store.add(other);
	await store.update(archived.id, { archived: true });
	const paths = [store.sessionPath(closed.id), store.sessionPath(archived.id)];
	for (const path of paths) await legacy(path);
	// One missing summary triggers attention migration, the other only needs background maintenance.
	await Bun.write(join(store.projectDir(archived.id), "attention.json"), JSON.stringify({ ...EMPTY_ATTENTION, requestAttentionCounts: true }));
	const toVersion = "v0.1.0-pilot.9";
	const state = { schemaVersion: 1, enabled: true, disabledReason: null, attempt: "test", phase: "checking",
		fromVersion: "v0.1.0-pilot.8", toVersion, notesUrl: "", agents: 0, message: "" } as const;
	const recovery = join(root, "self-update-recovery.json");
	await Bun.write(recovery, JSON.stringify({ state }));
	await Bun.write(join(root, ".aiki-install.json"), JSON.stringify({ root, data: dataDir, config: setup.configDir, version: toVersion }));
	await Bun.write(join(root, ".aiki-managed"), "aiki-installer-v1");
	await Bun.write(join(root, "supervisor.pid"), String(process.pid));
	writeSelfUpdate(root, state);
	for (const confirm of [false, true]) {
		const child = Bun.spawn([process.execPath, "-e", `
			import { startServer } from './server.ts';
			const server = await startServer({ dataDir: process.env.KEMIRI_DATA_DIR, port: 0, terminals: false,
				modelCatalogDrift: false, updates: { transport: async () => new Response(null, {status: 503}) } });
			await server.requestLogBackfill;
			await server.stop();
		`], { cwd: join(import.meta.dir, "../src"), stdout: "ignore", stderr: "inherit", timeout: 12_000,
			env: { HOME: root, PATH: process.env.PATH, KEMIRI_INSTALL_DIR: root, KEMIRI_INSTALLED_VERSION: toVersion,
				KEMIRI_UPDATE_SUPERVISED: "1", KEMIRI_DATA_DIR: dataDir } });
		try {
			const deadline = Date.now() + 10_000;
			while (!await probeServerHealth(dataDir, { expectedVersion: toVersion, timeoutMs: 500 })) {
				if (child.exitCode !== null || Date.now() > deadline) throw new Error("No candidate health response");
				await Bun.sleep(25);
			}
			expect(paths.map(path => snapshot(path).version)).toEqual([2, 2]);
			const health = await ownerControl(setup, ["health-check", JSON.stringify({ type: "server.status", id: "probe" })]);
			const { loopbackOrigin } = await health.json() as { loopbackOrigin: string };
			expect((await fetch(`${loopbackOrigin}/ws`, { signal: AbortSignal.timeout(2000) })).status).toBe(503);
			const page = await ownerControl(setup, ["health-check", JSON.stringify({ type: "conversation.page", id: "page", projectId: closed.id, limit: 1 })]);
			expect(page.ok).toBe(false);
			if (confirm) {
				writeSelfUpdate(root, { ...state, phase: "succeeded" });
				// An interrupted supervisor can still revert the selection while its journal exists.
				await Bun.sleep(300);
				expect(paths.map(path => snapshot(path).version)).toEqual([2, 2]);
				await rm(recovery);
				expect(await child.exited).toBe(0);
			}
		} finally {
			if (child.exitCode === null) child.kill();
			await child.exited;
		}
		for (const path of paths) {
			expect(snapshot(path).version).toBe(confirm ? 3 : 2);
			expect(await copies(path)).toHaveLength(confirm ? 1 : 0);
		}
	}
}, 30_000);

test("startup converts closed and archived project stores without opening their Harnesses", async () => {
	const setup = await createSetup({ terminals: false });
	const other = join(setup.root, "other");
	await mkdir(other);
	const closed = await setup.server.manager.store.add(setup.projectDir);
	const archived = await setup.server.manager.store.add(other);
	await setup.server.manager.store.update(archived.id, { archived: true });
	const paths = [closed, archived].map(project => setup.server.manager.store.sessionPath(project.id));
	for (const path of paths) await legacy(path);
	const server = await setup.restart();
	for (let attempt = 0; attempt < 150 && paths.some(path => snapshot(path).version !== 3); attempt++) await Bun.sleep(20);
	for (const path of paths) {
		expect(snapshot(path).version).toBe(3);
		expect(snapshot((await copies(path))[0]!).version).toBe(2);
	}
	expect((await server.manager.list()).filter(project => project.state === "open")).toHaveLength(0);
});

test("read-only access to a schema 2 store first takes a rollback copy and converts it", () => fixture(async path => {
	await legacy(path);
	const storage = await openStorageReadOnly(path);
	try { expect(await storage.scanConversations({ order: "ascending" }, 1, undefined, BACKGROUND_CONTEXT)).toMatchObject({ items: [] }); }
	finally { await storage.close(BACKGROUND_CONTEXT); }
	expect(snapshot(path).version).toBe(3);
	expect(snapshot((await copies(path))[0]!).version).toBe(2);
}));

const pi18Fixture = new URL("./fixtures/pi-1.8-session.sql", import.meta.url);
const preUpgradeBackup = (path: string) => `${path}.pre-pi-1.11.0.backup`;

async function pi18Store(path: string): Promise<void> {
	const sql = await Bun.file(pi18Fixture).text();
	const db = new DatabaseSync(path);
	try { db.exec(sql); } finally { db.close(); }
}

function recordFormats(path: string) {
	const db = openNodeSqliteReadOnly(path);
	try {
		return {
			schema: db.prepare("SELECT version FROM durable_schema").get()?.version,
			liveVersions: db.prepare("SELECT DISTINCT version FROM document_revisions WHERE document_id IN (SELECT id FROM documents WHERE kind = 'pi.live') ORDER BY version").all().map(row => row.version),
			tool: db.prepare("SELECT status, json_extract(record, '$.version') AS version FROM tasks WHERE kind = 'pi.tool'").get(),
		};
	} finally { db.close(); }
}

test("back up an existing schema 3 store once, including WAL; refuse it when space is too low", () => fixture(async path => {
	await pi18Store(path);
	const writer = new DatabaseSync(path);
	try {
		writer.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE copy_check (value TEXT); INSERT INTO copy_check VALUES ('committed before upgrade');");
		await expect(ensureSessionSchema(path, () => 0)).rejects.toThrow("Not enough free disk space");
		expect(await readdir(dirname(path))).not.toContain(preUpgradeBackup(path).split("/").at(-1));
		await ensureSessionSchema(path);
		const backup = preUpgradeBackup(path);
		const original = openNodeSqliteReadOnly(backup);
		try {
			expect(original.prepare("SELECT value FROM copy_check").get()?.value).toBe("committed before upgrade");
			expect(original.prepare("SELECT name FROM sqlite_master WHERE name='kemiri_session_upgrades'").get()).toBeUndefined();
		} finally { original.close(); }
		expect((await stat(backup)).mode & 0o777).toBe(0o600);
		await ensureSessionSchema(path, () => { throw new Error("must not copy again"); });
	} finally { writer.close(); }
}));

test("a pi 1.10 marker and earlier backup do not prevent a fresh rollback copy", () => fixture(async path => {
	await pi18Store(path);
	const previous = `${path}.pre-pi-1.10.0.backup`;
	await copyFile(path, previous);
	const db = new DatabaseSync(path);
	try {
		db.exec(`CREATE TABLE kemiri_session_upgrades (pi_release TEXT PRIMARY KEY NOT NULL);
			INSERT INTO kemiri_session_upgrades VALUES ('1.10.0')`);
	} finally { db.close(); }
	await ensureSessionSchema(path);
	for (const [file, releases] of [[previous, []], [preUpgradeBackup(path), ["1.10.0"]], [path, ["1.10.0", "1.11.0"]]] as const) {
		const copy = openNodeSqliteReadOnly(file);
		try {
			if (releases.length === 0) expect(copy.prepare("SELECT name FROM sqlite_master WHERE name='kemiri_session_upgrades'").get()).toBeUndefined();
			else expect(copy.prepare("SELECT pi_release FROM kemiri_session_upgrades ORDER BY pi_release").all().map(row => row.pi_release)).toEqual([...releases]);
		} finally { copy.close(); }
	}
}));

test("new stores and their subsequent opens do not need a rollback copy", () => fixture(async path => {
	await ensureSessionSchema(path);
	expect(await readdir(dirname(path))).toEqual([]);
	for (let open = 0; open < 2; open++) {
		const storage = await openSessionStorage(path);
		await storage.close(BACKGROUND_CONTEXT);
	}
	expect(await Bun.file(preUpgradeBackup(path)).exists()).toBe(false);
}));

test("startup also backs up existing schema 3 stores for closed and archived projects", async () => {
	const setup = await createSetup({ terminals: false });
	const other = join(setup.root, "other");
	await mkdir(other);
	const closed = await setup.server.manager.store.add(setup.projectDir);
	const archived = await setup.server.manager.store.add(other);
	await setup.server.manager.store.update(archived.id, { archived: true });
	const paths = [closed, archived].map(project => setup.server.manager.store.sessionPath(project.id));
	for (const path of paths) await pi18Store(path);
	const server = await setup.restart();
	for (let attempt = 0; attempt < 150 && !(await Promise.all(paths.map(path => Bun.file(preUpgradeBackup(path)).exists()))).every(Boolean); attempt++) await Bun.sleep(20);
	for (const path of paths) expect(recordFormats(preUpgradeBackup(path))).toEqual({ schema: 3, liveVersions: [3], tool: { status: "running", version: 4 } });
	expect((await server.manager.list()).filter(project => project.state === "open")).toHaveLength(0);
});

test("resume the active tool and both retry checkpoints from a copied pi 1.8 store", () => fixture(async path => {
	await pi18Store(path);
	const context = BACKGROUND_CONTEXT;
	const storage = await openSessionStorage(path);
	const backup = preUpgradeBackup(path);
	const oldFormats = { schema: 3, liveVersions: [3], tool: { status: "running", version: 4 } };
	expect(recordFormats(backup)).toEqual(oldFormats);
	const registry = createRegistry();
	let executions = 0;
	registry.install(defineExtension({ name: "upgrade-fixture", tools: [{
		name: "hold", description: "Synthetic active tool", parameters: { type: "object" }, replay: "safe",
		execute: async () => { executions++; return { output: [{ type: "text", text: "Recovered tool output" }] }; },
	}] }));
	const faux = fauxProvider();
	faux.setResponses(Array.from({ length: 3 }, () => fauxAssistantMessage("Recovered provider answer")));
	const models = createModels();
	models.setProvider(faux.provider);
	const retryAt = 1700000120000;
	let now = retryAt - 1;
	const harness = await Harness.open(storage, { models, registry, now: () => now }, context);
	try {
		const generation = await harness.root(context);
		const compaction = (await harness.conversation(7 as ConversationId, context))!;
		const tool = (await harness.conversation(13 as ConversationId, context))!;
		const generationWatch = await generation.watch(context);
		const compactionWatch = await compaction.watch(context);
		try {
			expect(generationWatch.value.docs["pi.live"]).toMatchObject({ generation: { retry: { from: retryAt, at: retryAt } } });
			expect(compactionWatch.value.docs["pi.live"]).toMatchObject({ compactions: [{ retry: { from: retryAt, at: retryAt } }] });
			now = retryAt + 1;
			await Promise.all([generation, compaction, tool].map(conversation => conversation.waitForIdle(context)));
		} finally {
			await Promise.all([generationWatch.stop(), compactionWatch.stop()]);
		}
		expect(JSON.stringify((await generation.entries({}, 30, undefined, context)).items)).toContain("Recovered provider answer");
		expect((await compaction.entries({}, 30, undefined, context)).items.some(entry => entry.kind === "pi.compaction" && JSON.stringify(entry).includes("Recovered provider answer"))).toBe(true);
		expect(JSON.stringify((await tool.entries({}, 30, undefined, context)).items)).toContain("Recovered tool output");
		expect(executions).toBe(1);
		expect(faux.state.callCount).toBe(3);
	} finally { await harness.close(context); }
	expect(recordFormats(path)).toMatchObject({ schema: 3, liveVersions: expect.arrayContaining([4]), tool: { status: "terminal", version: 5 } });
	const restored = join(dirname(path), "restored.sqlite");
	await copyFile(backup, restored);
	expect(recordFormats(restored)).toEqual(oldFormats);
}));

test("only a committed copy with a successful Harness open and fourteen healthy days can expire", () => fixture(async path => {
 const { recordSessionUpgradeHealthy, verifyUpgradeCopy, vetoUpgradeExpiry } = await import("../src/session-schema.ts");
 const day = 86_400_000;
 await legacy(path);
 await ensureSessionSchema(path);
 const [backup] = await copies(path);
 await expect(verifyUpgradeCopy(path, backup!, Date.now() + 20 * day)).rejects.toThrow();
 // Opening raw storage (e.g. closed-project board maintenance or attention migration) must not start the clock.
 const storage = await openSessionStorage(path);
 await storage.close(BACKGROUND_CONTEXT);
 await expect(verifyUpgradeCopy(path, backup!, Date.now() + 20 * day)).rejects.toThrow();
 await recordSessionUpgradeHealthy(path);
 await expect(verifyUpgradeCopy(path, backup!, Date.now() + 13 * day)).rejects.toThrow();
 await verifyUpgradeCopy(path, backup!, Date.now() + 14 * day);
 const manual = `${path}.manual.backup`;
 await copyFile(backup!, manual);
 await expect(verifyUpgradeCopy(path, manual, Date.now() + 20 * day)).rejects.toThrow();
 vetoUpgradeExpiry(path);
 await expect(verifyUpgradeCopy(path, backup!, Date.now() + 20 * day)).rejects.toThrow();
}));

test("a verified Harness reopen restarts fourteen healthy days after a transient failure", () => fixture(async path => {
	const { recordSessionUpgradeHealthy, verifyUpgradeCopy, vetoUpgradeExpiry } = await import("../src/session-schema.ts");
	const day = 86_400_000;
	const start = Date.now();
	await legacy(path);
	await expect(ensureSessionSchema(path, () => 0)).rejects.toThrow("Not enough free disk space");
	await ensureSessionSchema(path);
	const [backup] = await copies(path);
	await recordSessionUpgradeHealthy(path, start);
	await verifyUpgradeCopy(path, backup!, start + 14 * day);
	vetoUpgradeExpiry(path);
	await recordSessionUpgradeHealthy(path, start + 15 * day);
	await expect(verifyUpgradeCopy(path, backup!, start + 28 * day)).rejects.toThrow();
	await verifyUpgradeCopy(path, backup!, start + 29 * day);
}));

test("a failed backup timestamp keeps the copy but does not break Harness open", async () => {
	const setup = await createSetup({ terminals: false });
	const { manager } = setup.server;
	const project = await manager.store.add(setup.projectDir);
	const path = manager.store.sessionPath(project.id);
	await pi18Store(path);
	await ensureSessionSchema(path);
	const db = new DatabaseSync(path);
	try { db.exec("CREATE TRIGGER refuse_stamp BEFORE UPDATE ON kemiri_upgrade_copies BEGIN SELECT RAISE(FAIL, 'test stamp failure'); END"); }
	finally { db.close(); }
	await manager.open(project.id);
	expect(await Bun.file(`${path}.upgrade-error`).exists()).toBe(true);
	expect(await Bun.file(preUpgradeBackup(path)).exists()).toBe(true);
});

test.each([false, true])("closed-project maintenance never starts upgrade copy expiry; confirmation needs an actual project Harness open (linked data: %j)", async linkedDataDir => {
	const { StorageCleanup } = await import("../src/storage-cleanup.ts");
	const day = 86_400_000;
	let now = Date.now();
	const setup = await createSetup({ terminals: false, linkedDataDir, now: () => now });
	try {
		const { manager } = setup.server;
		expect(manager.store.dataDir).toBe(await realpath(setup.dataDir));
		const project = await manager.store.add(setup.projectDir);
		const path = manager.store.sessionPath(project.id);
		await pi18Store(path);
		// Startup maintenance backs up the closed store but never opens Harness, so the copy must stay.
		await manager.maintainClosedBoards();
		const backup = preUpgradeBackup(path);
		const manual = path + ".manual.backup";
		await copyFile(backup, manual);
		await symlink(backup, path + ".linked.backup");
		now += 15 * day;
		const cleanup = new StorageCleanup({ manager, log: () => {}, signal: AbortSignal.timeout(10_000), now: () => now });
		expect((await cleanup.review(project.id)).entries).toBeEmpty();
		// Opening the project runs Harness.open and starts the 14-day clock.
		await manager.open(project.id);
		now += 13 * day;
		expect((await cleanup.review(project.id)).entries).toBeEmpty();
		now += 2 * day;
		const review = await cleanup.review(project.id);
		expect(review.entries.map(entry => entry.path)).toEqual([backup]);
		expect(await Bun.file(backup).exists()).toBe(true);
		const id = review.entries[0]!.id;
		expect(await cleanup.apply({ reviewId: review.reviewId, itemIds: [id] })).toMatchObject({ removed: [id], refused: [] });
		expect(await Bun.file(backup).exists()).toBe(false);
		expect(await Bun.file(manual).exists()).toBe(true);
		expect(recordFormats(path).schema).toBe(3);
	} finally { await setup.cleanup(); }
});
