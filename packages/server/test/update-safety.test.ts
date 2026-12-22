import { childEnvironment } from "../src/child-environment.ts";
import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { applySqliteMigrations, SQLITE_MIGRATIONS } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";
import type { ReleaseUpdateState } from "@kemiri/protocol";
import { updateSelection } from "../../../scripts/aiki.ts";
import { probeDeepHealth, probeLoopbackHttp } from "../../../scripts/installed-supervisor.ts";
import { candidateCommand, runCandidateSelfTest } from "../src/candidate-self-test.ts";
import { ToolCallDrain } from "../src/drain.ts";
import { ReleaseUpdates } from "../src/release-updates.ts";
import { runSelfTest } from "../src/self-test.ts";
import { classifyStoreFailure, forgetSessionOpenFailures, openSessionStorage, setSessionUpgradeObserver, type SessionUpgradeEvent, vetoUpgradeExpiry } from "../src/session-schema.ts";
import { SelfUpdate, writeSelfUpdate } from "../src/self-update.ts";
import { setSqlite354SimulationForTests } from "../src/sqlite-readonly.ts";
import { fingerprintStoreFile, sameFingerprint } from "../src/store-fingerprint.ts";
import { HealthCounters, systemicFailures } from "../src/update-health.ts";
import { LedgerWriter, readLedger } from "../src/update-ledger.ts";
import { readFailedVersions, recordFailedVersion } from "../src/update-failures.ts";
import { assessLedger, removeAttemptMarkers, restoreStores } from "../src/update-restore.ts";
import { createSetup } from "./support.ts";

const folders: string[] = [];
afterEach(() => {
	setSqlite354SimulationForTests({ strictReadOnlyShm: false, rejectExistingVacuumTarget: false, disableCantOpenFallback: false });
	setSessionUpgradeObserver(undefined);
	for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});
const scratch = (prefix = "kemiri-safety-unit-") => { const folder = mkdtempSync(join(tmpdir(), prefix)); folders.push(folder); return folder; };

async function legacyStore(path: string): Promise<void> {
	mkdirSync(join(path, ".."), { recursive: true });
	const adapter = await openNodeSqliteDatabase(path);
	await applySqliteMigrations(adapter, SQLITE_MIGRATIONS.slice(0, 2));
	await adapter.close();
	const db = new DatabaseSync(path);
	try { db.prepare("INSERT INTO tasks VALUES (1, 1, ?, 'terminal', 0, 0, '{}')").run(JSON.stringify("kept")); } finally { db.close(); }
}
const version = (path: string) => { const db = new DatabaseSync(path, { readOnly: true }); try { return db.prepare("SELECT version FROM durable_schema").get()?.version; } finally { db.close(); } };

// ---------------------------------------------------------------- self-test (before the switch)

test("self-test passes, clones real stores without touching them, and removes its scratch directory", async () => {
	const data = scratch();
	const store = join(data, "projects/alpha/session.sqlite");
	await legacyStore(store);
	// A live writer keeps committed pages in the WAL, as a running release would.
	const writer = new DatabaseSync(store);
	writer.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; UPDATE tasks SET kind = '\"newer\"'");
	try {
		const before = readdirSync(join(data, "projects/alpha")).sort();
		const report = await runSelfTest({ dataDir: data });
		expect(report.ok).toBe(true);
		expect(report.checks.map(check => check.name)).toEqual(["closed-wal-store", "schema-migration", "vacuum-into", "bun-sqlite-read", "worker-wasm", "real-store-clone-1"]);
		expect(report.checks.every(check => check.ok && !check.skipped)).toBe(true);
		// The live store is exactly as it was: still schema 2, no rollback copy, no new files; the scratch directory is gone.
		expect(version(store)).toBe(2);
		expect(readdirSync(join(data, "projects/alpha")).sort()).toEqual(before);
		expect(readdirSync(data).filter(name => name.startsWith(".self-test-"))).toEqual([]);
	} finally { writer.close(); }
});

test("self-test reproduces the pilot.9 failure: macOS 27's SQLite 3.54 without the read-only fallback fails before anything stops", async () => {
	setSqlite354SimulationForTests({ strictReadOnlyShm: true, rejectExistingVacuumTarget: true, disableCantOpenFallback: true });
	const report = await runSelfTest({});
	expect(report.ok).toBe(false);
	setSqlite354SimulationForTests({ strictReadOnlyShm: false, rejectExistingVacuumTarget: false, disableCantOpenFallback: false });
	expect((await runSelfTest({ simulate: "pilot9" })).checks[0]).toMatchObject({ ok: false, code: "SQLITE_CANTOPEN" });
	expect(report.ok).toBe(false);
	expect(report.checks[0]).toMatchObject({ name: "closed-wal-store", ok: false, code: "SQLITE_CANTOPEN" });
});

test("self-test with the macOS 27 simulation and the fix in place passes", async () => {
	setSqlite354SimulationForTests({ strictReadOnlyShm: true, rejectExistingVacuumTarget: true });
	expect((await runSelfTest({})).ok).toBe(true);
});

test("self-test skips a real store that is already damaged instead of blaming the release", async () => {
	const data = scratch();
	mkdirSync(join(data, "projects/broken"), { recursive: true });
	writeFileSync(join(data, "projects/broken/session.sqlite"), "this is not a database, and is long enough to look like a page".repeat(100));
	for (const maxCloneBytes of [undefined, 0]) {
		const report = await runSelfTest({ dataDir: data, maxCloneBytes });
		expect(report.checks.filter(check => !check.ok)).toEqual([]);
		expect(report.ok).toBe(true);
		expect(report.checks.find(check => check.name === "real-store-clone-1")).toMatchObject({ ok: true, skipped: true, detail: expect.stringContaining("already damaged") });
	}
});

test("self-test with no real stores yet still passes and says so", async () => {
	const report = await runSelfTest({ dataDir: scratch() });
	expect(report.ok).toBe(true);
	expect(report.checks.at(-1)).toMatchObject({ name: "real-store-clone", skipped: true });
});

// A staged release is run as its own program: a standalone binary, or its scripts with the Bun it was staged with.
function stagedRelease(root: string, name: string, program: string): string {
	const release = join(root, "releases", name);
	mkdirSync(release, { recursive: true });
	writeFileSync(join(release, "kemiri"), `#!/bin/sh\n${program}\n`);
	chmodSync(join(release, "kemiri"), 0o755);
	return release;
}
test("the candidate runner reports pass, fail, skip for releases without self-test, and a release that cannot run", async () => {
	const root = scratch();
	const ok = JSON.stringify({ kemiriSelfTest: 1, ok: true, sqliteVersion: "3.54.0", runtime: "x", platform: "y", checks: [{ name: "closed-wal-store", ok: true, detail: "", ms: 1 }] });
	const bad = JSON.stringify({ kemiriSelfTest: 1, ok: false, sqliteVersion: "3.54.0", runtime: "x", platform: "y", checks: [{ name: "closed-wal-store", ok: false, code: "SQLITE_CANTOPEN", detail: "unable to open database file", ms: 1 }] });
	const run = (program: string, name: string) => runCandidateSelfTest({ root, release: stagedRelease(root, name, program), dataDir: join(root, "data"), env: { PATH: childEnvironment().PATH }, timeoutMs: 3000 });
	expect(await run(`echo '${ok}'`, "v1")).toMatchObject({ status: "passed" });
	expect(await run(`echo '${ok}'; exit 1`, "incomplete")).toMatchObject({ status: "failed" });
	expect(await run("echo truncated", "empty")).toMatchObject({ status: "failed" });
	expect(await run(`echo '${bad}'; exit 1`, "v2")).toMatchObject({ status: "failed", code: "SQLITE_CANTOPEN" });
	// Releases before self-test print their usage and succeed.
	expect(await run("echo 'Usage: kemiri start|open'", "v3")).toMatchObject({ status: "skipped" });
	expect(await run("echo 'dyld: Library not loaded' >&2; exit 1", "v4")).toMatchObject({ status: "failed", code: "not_runnable" });
	expect(await run("kill -9 $$", "v5")).toMatchObject({ status: "failed", code: "crashed" });
	expect(await run("exec sleep 30", "v6")).toMatchObject({ status: "inconclusive", code: "timeout" });
	expect((await runCandidateSelfTest({ root, release: join(root, "releases/missing"), dataDir: root })).code).toBe("not_runnable");
});

test("the installed CLI's self-test command runs the real checks and exits non-zero under the pilot.9 simulation", async () => {
	const home = scratch();
	const root = join(home, "install");
	const data = join(root, "data");
	mkdirSync(join(root, "config"), { recursive: true });
	mkdirSync(data, { recursive: true });
	writeFileSync(join(root, ".aiki-managed"), "aiki-installer-v1\n");
	writeFileSync(join(root, "config/server.env"), "");
	writeFileSync(join(root, ".aiki-install.json"), JSON.stringify({ root, data, config: join(root, "config"), launcher: join(home, "kemiri"), version: "v0.1.0-pilot.8", channel: "pilot" }));
	const store = join(data, "projects/alpha/session.sqlite");
	await legacyStore(store);
	// Stage the candidate the way a bun release is laid out: its scripts and the Bun it pins.
	const release = join(root, "releases/v0.1.0-pilot.10");
	mkdirSync(join(release, "scripts"), { recursive: true });
	writeFileSync(join(release, "scripts/aiki.ts"), `export const BUN_VERSION = "9.9.9";\nimport { runInstalledCli } from ${JSON.stringify(join(import.meta.dir, "../../../scripts/aiki.ts"))};\nawait runInstalledCli(process.argv.slice(2));\n`);
	mkdirSync(join(root, "runtime/bun-9.9.9/bin"), { recursive: true });
	symlinkSync(process.execPath, join(root, "runtime/bun-9.9.9/bin/bun"));
	expect(candidateCommand(root, release)).toEqual([join(root, "runtime/bun-9.9.9/bin/bun"), join(release, "scripts/aiki.ts")]);
	const env = { HOME: home, PATH: childEnvironment().PATH };
	const passed = await runCandidateSelfTest({ root, release, dataDir: data, env });
	expect(passed).toMatchObject({ status: "passed" });
	expect(passed.report?.checks.some(check => check.name === "real-store-clone-1" && check.ok)).toBe(true);
	expect(version(store)).toBe(2);
	const failed = await runCandidateSelfTest({ root, release, dataDir: data, env: { ...env, KEMIRI_SELF_TEST_SIMULATE: "pilot9" } });
	expect(failed).toMatchObject({ status: "failed", code: "SQLITE_CANTOPEN" });
	expect(failed.summary).toContain("closed-wal-store");
	expect(version(store)).toBe(2);
});

// ---------------------------------------------------------------- the running release refuses a failing candidate

const updates: ReleaseUpdateState = { schemaVersion: 1, enabled: true, installedVersion: "v0.1.0-pilot.8", channel: "pilot", available: { version: "v0.1.0-pilot.10", notesUrl: "https://example.test/notes" }, dismissedVersion: null };
async function settle(predicate: () => boolean) { for (let i = 0; i < 200 && !predicate(); i++) await Bun.sleep(5); expect(predicate()).toBe(true); }
function updater(selfTest: ConstructorParameters<typeof SelfUpdate>[0]["selfTest"]) {
	const root = scratch();
	const drain = new ToolCallDrain({ log: () => {} });
	const recorded: [string, unknown][] = [];
	const service = new SelfUpdate({ root, disabledReason: null, updates: () => updates, drain, stage: async () => {}, selfTest,
		recordFailure: async (tag, failure) => { recorded.push([tag, failure]); }, onChange: () => {}, log: () => {} });
	folders.push(root);
	const stop = () => { service.stop(); drain.end(); };
	return { service, drain, recorded, root, stop };
}
const start = { action: "start" as const, version: "v0.1.0-pilot.10" };

test("a candidate that fails its self-test never stops the running release, holds no tool call and is set aside", async () => {
	const { service, drain, recorded, stop } = updater(async () => ({ status: "failed", code: "SQLITE_CANTOPEN", summary: "failed its self-test (closed-wal-store)" }));
	try {
		await service.request(start, "owner");
		await settle(() => service.state.phase === "failed");
		expect(service.state.message).toContain("stayed on v0.1.0-pilot.8");
		expect(service.state.message).toContain("will not offer v0.1.0-pilot.10 again");
		expect(recorded).toEqual([["v0.1.0-pilot.10", { phase: "self_test", code: "SQLITE_CANTOPEN", summary: "failed its self-test (closed-wal-store)" }]]);
		// Never reached the drain hold or the restart.
		let held = false;
		void drain.hold(BACKGROUND_CONTEXT).then(() => { held = true; });
		await Bun.sleep(20);
		expect(held).toBe(true);
	} finally { stop(); }
});

test("an inconclusive self-test fails the update without setting the release aside; a pass or skip continues to waiting", async () => {
	for (const [status, expected] of [["inconclusive", "failed"], ["passed", "waiting"], ["skipped", "waiting"]] as const) {
		const { service, recorded, stop } = updater(async () => ({ status, code: status, summary: "x" }));
		try {
			await service.request(start, "owner");
			await settle(() => service.state.phase === expected || service.state.phase === "restarting");
			expect(recorded).toEqual([]);
			if (expected === "failed") expect(service.state.message).toContain("Update failed before restart");
		} finally { stop(); }
	}
});

test("a new update is refused while the last one is still watched or waits for a decision", async () => {
	const { service, root, stop } = updater(async () => ({ status: "passed", code: "ok", summary: "" }));
	try {
		writeFileSync(join(root, "self-update-recovery.json"), "{}");
		await expect(service.request(start, "owner")).rejects.toThrow("still being watched");
		rmSync(join(root, "self-update-recovery.json"));
		writeFileSync(join(root, "self-update-recovery-mode.json"), "{}");
		await expect(service.request(start, "owner")).rejects.toThrow("waiting for a decision");
	} finally { stop(); }
});

// ---------------------------------------------------------------- failedVersions quarantine

const asFetch = (handler: () => Promise<Response>) => handler as unknown as typeof fetch;
const release = (tag: string) => ({ version: tag, notesUrl: `https://github.com/MitzaCoder/kemiri/releases/tag/${tag}` });
test("a failed tag is never offered again, survives restarts, and a newer tag is offered normally", async () => {
	const file = join(scratch(), "release-updates.json");
	let now = 1_000_000;
	const service = await ReleaseUpdates.create({ file, installedVersion: "v0.1.0-pilot.8", channel: "pilot", now: () => now,
		transport: asFetch(async () => Response.json([{ tag_name: "v0.1.0-pilot.9", name: "v0.1.0-pilot.9", prerelease: true, draft: false, html_url: release("v0.1.0-pilot.9").notesUrl, assets: [] }])) });
	await service.check();
	expect(service.state.available?.version).toBe("v0.1.0-pilot.9");
	expect(service.state.failedVersions).toBeUndefined();
	await service.recordFailure("v0.1.0-pilot.9", { phase: "self_test", code: "SQLITE_CANTOPEN", summary: "Session store failed to open" });
	expect(service.state.available).toBeNull();
	expect(service.state.failedVersions?.["v0.1.0-pilot.9"]).toMatchObject({ phase: "self_test", code: "SQLITE_CANTOPEN" });
	// A second failure for the same tag keeps the first record.
	await service.recordFailure("v0.1.0-pilot.9", { phase: "probation", code: "other", summary: "later" });
	expect(service.state.failedVersions?.["v0.1.0-pilot.9"]?.code).toBe("SQLITE_CANTOPEN");
	await service.stop();
	// A restart reads it back, and the next release ships.
	const restarted = await ReleaseUpdates.create({ file, installedVersion: "v0.1.0-pilot.8", channel: "pilot", now: () => now,
		transport: asFetch(async () => Response.json(["v0.1.0-pilot.10", "v0.1.0-pilot.9"].map(tag => ({ tag_name: tag, name: tag, prerelease: true, draft: false, html_url: release(tag).notesUrl, assets: [] })))) });
	expect(restarted.state.failedVersions?.["v0.1.0-pilot.9"]).toBeDefined();
	now += 25 * 60 * 60_000;
	await restarted.check();
	expect(restarted.state.available?.version).toBe("v0.1.0-pilot.10");
	await restarted.stop();
});

test("a damaged quarantine entry is dropped without disabling update notices", async () => {
	const file = join(scratch(), "release-updates.json");
	writeFileSync(file, JSON.stringify({ enabled: null, dismissedVersion: null, nextCheckAt: 0, etag: null, stable: null, pilot: null,
		failedVersions: { "v0.1.0-pilot.9": { failedAt: "2026-12-17T18:12:04Z", phase: "self_test", code: "SQLITE_CANTOPEN", summary: "ok" }, "not a tag": { nope: 1 }, "v0.1.0-pilot.7": "bad" } }));
	const service = await ReleaseUpdates.create({ file, installedVersion: "v0.1.0-pilot.8", channel: "pilot" });
	expect(service.state.enabled).toBe(true);
	expect(Object.keys(service.state.failedVersions ?? {})).toEqual(["v0.1.0-pilot.9"]);
	await service.stop();
});

test("the supervisor records a failed release in release-updates.json without losing its other settings, and creates the file when missing", () => {
	const folder = scratch();
	const file = join(folder, "release-updates.json");
	expect(recordFailedVersion(file, "v0.1.0-pilot.9", { phase: "checking", code: "crashed", summary: "stopped" }, Date.parse("2026-12-17T18:12:04Z"))).toBe(true);
	expect(readFailedVersions(file)["v0.1.0-pilot.9"]).toMatchObject({ failedAt: "2026-12-17T18:12:04.000Z", code: "crashed" });
	writeFileSync(file, JSON.stringify({ enabled: false, dismissedVersion: "v0.1.0-pilot.9", nextCheckAt: 5, etag: "e", stable: null, pilot: null }));
	expect(recordFailedVersion(file, "v0.1.0-pilot.10", { phase: "probation", code: "internal_errors", summary: "x" })).toBe(true);
	const saved = JSON.parse(require("node:fs").readFileSync(file, "utf8"));
	expect(saved).toMatchObject({ enabled: false, dismissedVersion: "v0.1.0-pilot.9", nextCheckAt: 5, etag: "e" });
	expect(Object.keys(saved.failedVersions)).toEqual(["v0.1.0-pilot.10"]);
	// An unreadable file is left alone: the service already fails closed on it.
	writeFileSync(file, "{ broken");
	expect(recordFailedVersion(file, "v0.1.0-pilot.11", { phase: "checking", code: "x", summary: "y" })).toBe(false);
});

test("kemiri update skips a failed release unless it is named with --version and --force", async () => {
	const failed = { "v0.1.0-pilot.9": { failedAt: "2026-12-17T18:12:04Z", phase: "self_test" as const, code: "SQLITE_CANTOPEN", summary: "store failed" } };
	const channel = async () => Response.json([{ tag_name: "v0.1.0-pilot.9", name: "v0.1.0-pilot.9", draft: false, prerelease: true, assets: [] }]);
	const installation = { version: "v0.1.0-pilot.8", channel: "pilot" as const };
	await expect(updateSelection([], installation, channel as unknown as typeof fetch, failed)).rejects.toThrow("failed on this computer");
	await expect(updateSelection(["--version", "v0.1.0-pilot.9"], installation, channel as unknown as typeof fetch, failed)).rejects.toThrow("--force");
	expect(await updateSelection(["--version", "v0.1.0-pilot.9", "--force"], installation, channel as unknown as typeof fetch, failed)).toEqual({ version: "v0.1.0-pilot.9", channel: "pilot" });
	expect(await updateSelection(["--version", "v0.1.0-pilot.10"], installation, channel as unknown as typeof fetch, failed)).toEqual({ version: "v0.1.0-pilot.10", channel: "pilot" });
});

// ---------------------------------------------------------------- ledger and lossless restore

function record(): { events: SessionUpgradeEvent[] } {
	const events: SessionUpgradeEvent[] = [];
	setSessionUpgradeObserver(event => events.push(event));
	return { events };
}
test("an upgrade is recorded with a fingerprint; housekeeping never counts as a write and a real write does", async () => {
	const folder = scratch();
	const store = join(folder, "p/session.sqlite");
	await legacyStore(store);
	const { events } = record();
	const storage = await openSessionStorage(store);
	await storage.close(BACKGROUND_CONTEXT);
	expect(events).toHaveLength(1);
	const migrated = events[0]!;
	if (migrated.kind !== "migrated") throw new Error("expected a migration");
	expect(migrated).toMatchObject({ path: store, fromSchema: 2 });
	expect(migrated.baseline).not.toBeNull();
	// Opening again and marking the copy healthy touch only Kemiri's own tables.
	const again = await openSessionStorage(store);
	await again.close(BACKGROUND_CONTEXT);
	expect(sameFingerprint(migrated.baseline!, fingerprintStoreFile(store))).toBe(true);
	const db = new DatabaseSync(store);
	db.prepare("INSERT INTO tasks VALUES (2, 1, ?, 'terminal', 0, 0, '{}')").run("new work");
	db.close();
	expect(sameFingerprint(migrated.baseline!, fingerprintStoreFile(store))).toBe(false);
	// An in-place change (a task changing state) counts too.
	const other = join(folder, "q/session.sqlite");
	await legacyStore(other);
	const mutate = record();
	await (await openSessionStorage(other)).close(BACKGROUND_CONTEXT);
	const baseline = (mutate.events[0] as Extract<SessionUpgradeEvent, { kind: "migrated" }>).baseline!;
	const change = new DatabaseSync(other);
	change.exec(`UPDATE tasks SET kind = '"edit"' WHERE id = 1`);
	expect(sameFingerprint(baseline, fingerprintStoreFile(other))).toBe(false);
	change.exec("UPDATE tasks SET status = 'pending', record = '{\"progress\":1}' WHERE id = 1");
	change.close();
	expect(sameFingerprint(baseline, fingerprintStoreFile(other))).toBe(false);
});

test("a failed ledger write aborts the upgrade before SQLite commits", async () => {
	const path = join(scratch(), "session.sqlite");
	await legacyStore(path);
	setSessionUpgradeObserver(() => { throw new Error("ledger unavailable"); });
	await expect(openSessionStorage(path)).rejects.toThrow("ledger unavailable");
	expect(version(path)).toBe(2);
});

test("restoring puts the schema 2 copy back, moves the upgraded files aside, keeps the copy and refuses unverifiable copies without changing anything", async () => {
	const data = scratch();
	const store = join(data, "projects/alpha/session.sqlite");
	await legacyStore(store);
	const root = scratch();
	const { events } = record();
	await (await openSessionStorage(store)).close(BACKGROUND_CONTEXT);
	const writer = new LedgerWriter(root, "attempt-9", "v0.1.0-pilot.10");
	for (const event of events) writer.record(event);
	const ledger = readLedger(root)!;
	expect(ledger.stores).toHaveLength(1);
	const assessment = assessLedger(ledger);
	expect(assessment).toMatchObject({ writesSinceUpgrade: 0, unverified: 0, lossless: true });
	// A damaged copy is detected before any store moves.
	const copy = ledger.stores[0]!.backup;
	const intact = Bun.file(copy);
	const bytes = new Uint8Array(await intact.arrayBuffer());
	const otherCopy = join(data, "other.sqlite");
	await legacyStore(otherCopy);
	const otherDb = new DatabaseSync(otherCopy);
	otherDb.exec("DELETE FROM tasks"); otherDb.close();
	writeFileSync(copy, new Uint8Array(await Bun.file(otherCopy).arrayBuffer()));
	expect(() => restoreStores(ledger.stores, data, join(data, "update-quarantine/x"))).toThrow("Rollback copy changed");
	writeFileSync(copy, "not a database");
	expect(() => restoreStores(ledger.stores, data, join(data, "update-quarantine/x"))).toThrow();
	expect(version(store)).toBe(3);
	expect(readdirSync(join(data, "projects/alpha")).some(name => name.includes(".restoring-"))).toBe(false);
	writeFileSync(copy, bytes);
	const restored = restoreStores(ledger.stores, data, join(data, "update-quarantine/x"));
	expect(restored).toEqual([store]);
	expect(version(store)).toBe(2);
	expect(readdirSync(join(data, "update-quarantine/x")).length).toBe(1);
	expect(existsSync(copy)).toBe(true);
	// The restored store can be upgraded again by the next release.
	await (await openSessionStorage(store)).close(BACKGROUND_CONTEXT);
	expect(version(store)).toBe(3);
});

test("a ledger that cannot prove nothing was written asks instead of restoring", async () => {
	const data = scratch();
	const store = join(data, "projects/alpha/session.sqlite");
	await legacyStore(store);
	const { events } = record();
	await (await openSessionStorage(store)).close(BACKGROUND_CONTEXT);
	const migrated = events[0] as Extract<SessionUpgradeEvent, { kind: "migrated" }>;
	const ledgerFor = (change: Partial<typeof migrated>) => ({ schemaVersion: 1 as const, attempt: "a", toVersion: "v", markers: [], failedOpens: [], stores: [{ ...migrated, migratedAt: "", ...change }] });
	expect(assessLedger(ledgerFor({ baseline: null }))).toMatchObject({ lossless: false, unverified: 1 });
	expect(assessLedger(ledgerFor({ path: join(data, "missing.sqlite") }))).toMatchObject({ lossless: false, unverified: 1 });
	expect(assessLedger(ledgerFor({}), () => { throw new Error("cannot read"); })).toMatchObject({ lossless: false, unverified: 1 });
	expect(assessLedger(ledgerFor({ baseline: { ...migrated.baseline!, "tasks.count": 99 } }))).toMatchObject({ lossless: false, writesSinceUpgrade: 1 });
	expect(assessLedger(undefined)).toMatchObject({ lossless: true });
});

test("attempt markers are removed only when they are exactly Kemiri's marker", () => {
	const folder = scratch();
	const ours = join(folder, "a/session.sqlite");
	const foreign = join(folder, "b/session.sqlite");
	mkdirSync(join(folder, "a")); mkdirSync(join(folder, "b"));
	writeFileSync(`${ours}.upgrade-error`, "Keep rollback copies.\n");
	writeFileSync(`${foreign}.upgrade-error`, "something else");
	const ledger = { schemaVersion: 1 as const, attempt: "a", toVersion: "v", stores: [], failedOpens: [], markers: [ours, foreign] };
	expect(removeAttemptMarkers(ledger)).toEqual([`${ours}.upgrade-error`]);
	expect(existsSync(`${foreign}.upgrade-error`)).toBe(true);
});

test("failed store opens are classified: only SQLite failures a release can cause count as defects", () => {
	expect(classifyStoreFailure(Object.assign(new Error("unable to open database file"), { code: "ERR_SQLITE_ERROR", errcode: 14 }))).toEqual({ code: "SQLITE_CANTOPEN", defect: true });
	expect(classifyStoreFailure(Object.assign(new Error("x"), { code: "SQLITE_CANTOPEN_NOTEMPDIR" })).defect).toBe(true);
	expect(classifyStoreFailure(Object.assign(new Error("attempt to write a readonly database"), { errcode: 8 }))).toEqual({ code: "SQLITE_READONLY", defect: true });
	expect(classifyStoreFailure(Object.assign(new Error("malformed"), { errcode: 11 })).defect).toBe(false);
	expect(classifyStoreFailure(Object.assign(new Error("full"), { errcode: 13 })).defect).toBe(false);
	expect(classifyStoreFailure(Object.assign(new Error("x"), { code: "SQLITE_CORRUPT_VTAB" })).defect).toBe(false);
	expect(classifyStoreFailure(new Error("The project folder is missing"))).toEqual({ code: "other", defect: false });
	expect(classifyStoreFailure(new Error("unable to open database file"))).toEqual({ code: "SQLITE_CANTOPEN", defect: true });
});

test("request counters age out after a minute and the systemic rule matches the probation rule", () => {
	let now = 0;
	const counters = new HealthCounters(() => now);
	for (let i = 0; i < 4; i++) { counters.request(); counters.internalError(); }
	expect(systemicFailures(counters.recent())).toBe(false);
	counters.request(); counters.internalError();
	expect(systemicFailures(counters.recent())).toBe(true);
	now += 61_000;
	expect(counters.recent()).toEqual({ total: 0, internalErrors: 0 });
	for (let i = 0; i < 6; i++) counters.request();
	for (let i = 0; i < 3; i++) counters.internalError();
	expect(systemicFailures(counters.recent())).toBe(false);
	counters.internalError();
	expect(counters.recent()).toEqual({ total: 6, internalErrors: 4 });
	expect(systemicFailures(counters.recent())).toBe(true);
	expect(systemicFailures({ total: 6, internalErrors: 4 })).toBe(true);
	expect(systemicFailures({ total: 3, internalErrors: 3 })).toBe(false);
});

// ---------------------------------------------------------------- the real server under a checking supervisor

test("with a supervisor that checks releases the server opens stores, answers server.health and pages conversations before it admits clients", async () => {
	const setup = await createSetup({ terminals: false });
	const { root, dataDir, server: { manager: { store } } } = setup;
	await setup.server.stop();
	const project = await store.add(setup.projectDir);
	const path = store.sessionPath(project.id);
	await legacyStore(path);
	const toVersion = "v0.1.0-pilot.10";
	const state = { schemaVersion: 1, enabled: true, disabledReason: null, attempt: "attempt-server", phase: "checking",
		fromVersion: "v0.1.0-pilot.8", toVersion, notesUrl: "", agents: 0, message: "" } as const;
	await Bun.write(join(root, "self-update-recovery.json"), JSON.stringify({ state }));
	await Bun.write(join(root, ".aiki-install.json"), JSON.stringify({ root, data: dataDir, config: setup.configDir, version: toVersion }));
	await Bun.write(join(root, ".aiki-managed"), "aiki-installer-v1");
	await Bun.write(join(root, "supervisor.pid"), String(process.pid));
	writeSelfUpdate(root, state);
	await Bun.write(join(root, "web/index.html"), "ready");
	const run = (protocol: "2" | undefined) => Bun.spawn([process.execPath, "-e", `
		import { startServer } from './server.ts';
		const server = await startServer({ dataDir: process.env.KEMIRI_DATA_DIR, webDir: process.env.KEMIRI_INSTALL_DIR + "/web", port: 0, terminals: false,
			modelCatalogDrift: false, updates: { transport: async () => new Response(null, {status: 503}) } });
		await server.requestLogBackfill;
		while (!(await Bun.file(process.env.KEMIRI_INSTALL_DIR + "/stop-child").exists())) await Bun.sleep(25);
		await server.stop();
	`], { cwd: join(import.meta.dir, "../src"), stdout: "ignore", stderr: "inherit", timeout: 20_000,
		env: { HOME: root, PATH: childEnvironment().PATH, KEMIRI_INSTALL_DIR: root, KEMIRI_INSTALLED_VERSION: toVersion, KEMIRI_UPDATE_SUPERVISED: "1", KEMIRI_DATA_DIR: dataDir,
			...(protocol ? { KEMIRI_SUPERVISOR_PROTOCOL: protocol } : {}) } });
	// New supervisor: the stores are opened and upgraded now, so a failure shows while it can still go back.
	const child = run("2");
	try {
		const deadline = Date.now() + 15_000;
		let health = await probeDeepHealth(dataDir, { timeoutMs: 500 });
		while (!(health.kind === "health" && health.health.stage === "ready")) {
			if (child.exitCode !== null || Date.now() > deadline) throw new Error(`server never became ready: ${JSON.stringify(health)}`);
			await Bun.sleep(25);
			health = await probeDeepHealth(dataDir, { timeoutMs: 500 });
		}
		expect(health.kind === "health" && health.health.installedVersion).toBe(toVersion);
		expect(version(path)).toBe(3);
		const deep = await probeDeepHealth(dataDir, { deep: true, timeoutMs: 10_000 });
		expect(deep.kind === "health" && deep.health.deep).toMatchObject({ projects: 1, paged: 1, failures: [] });
		expect(deep.kind === "health" && deep.health.storeOpenFailures).toEqual([]);
		const ledger = readLedger(root)!;
		expect(ledger).toMatchObject({ attempt: "attempt-server", toVersion });
		expect(ledger.stores.map(entry => entry.path)).toEqual([path]);
		// Opening this previously empty project created durable root and board records. Never drop them silently.
		expect(assessLedger(ledger)).toMatchObject({ writesSinceUpgrade: 1, lossless: false });
		// Clients still wait: the supervisor has not confirmed.
		const owner = await fetch("http://localhost/", { unix: join(dataDir, "auth.sock"), method: "POST", headers: { "content-type": "application/json" },
			body: JSON.stringify({ args: ["health-check", JSON.stringify({ type: "server.status", id: "origin" })] }) });
		// A probe must never reuse a connection the server is about to drop for being idle.
		expect(owner.headers.get("connection")).toBe("close");
		const answer = await owner.json() as { loopbackOrigin: string };
		expect(await probeLoopbackHttp(new URL(answer.loopbackOrigin).port)).toBe(true);
		expect((await fetch(`${answer.loopbackOrigin}/ws`, { signal: AbortSignal.timeout(2000) })).status).toBe(503);
		writeSelfUpdate(root, { ...state, phase: "succeeded" });
		const open = Date.now() + 10_000;
		while ((await fetch(`${answer.loopbackOrigin}/aiki-local.json`, { signal: AbortSignal.timeout(2000) })).status === 503) {
			if (Date.now() > open) throw new Error("clients were never admitted");
			await Bun.sleep(50);
		}
		const finished = await probeDeepHealth(dataDir, { timeoutMs: 1000 });
		expect(finished.kind === "health" && finished.health.stage).toBe("open");
		writeFileSync(join(root, "stop-child"), "");
	} finally {
		if (child.exitCode === null) child.kill();
		await child.exited;
	}
}, 25_000);

test("update reports discard private journal text and unrecognized error codes; allowing a tag persists", async () => {
	const { updateReport } = await import("../src/update-report.ts");
	const root = mkdtempSync(join(tmpdir(), "report-"));
	try {
		const file = join(root, "release-updates.json");
		const service = await ReleaseUpdates.create({ file });
		const tag = "v0.1.0-pilot.12";
		await service.recordFailure(tag, { phase: "checking", code: "secret", summary: "private" });
		await Bun.write(join(root, "self-update.json"), JSON.stringify({ schemaVersion: 1, enabled: true, disabledReason: null, phase: "rolled_back", attempt: "private", fromVersion: "private", toVersion: tag, notesUrl: "private", message: "private", agents: 0 }));
		const report = updateReport(root, root, "private");
		expect(report).toContain("rolled_back");
		expect(report).toContain(tag);
		expect(report).not.toMatch(/private|secret/);
		await service.set({ allowVersion: tag });
		expect((await ReleaseUpdates.create({ file })).state.failedVersions).toBeUndefined();
	} finally { rmSync(root, { recursive: true, force: true }); }
});
