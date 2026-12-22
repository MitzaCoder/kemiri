import { childEnvironment } from "../src/child-environment.ts";
/**
 * The update safety net, end to end: a real supervisor process switches between fake releases whose servers answer
 * `server.health` like the real one, and these tests break the new release before and after the switch.
 */
import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applySqliteMigrations, SQLITE_MIGRATIONS } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";
import type { SelfUpdateState } from "../../protocol/src/server-status.ts";
import { returnedMessage } from "../../../scripts/installed-supervisor.ts";
import { readSelfUpdate, writeSelfUpdate } from "../src/self-update.ts";
import { readFailedVersions } from "../src/update-failures.ts";

const repo = join(import.meta.dir, "../../..");
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });
async function until(predicate: () => boolean | Promise<boolean>, message = "Timed out waiting for the isolated supervisor", tries = 300) {
	for (let i = 0; i < tries; i++) { if (await predicate()) return; await Bun.sleep(50); }
	throw new Error(message);
}
async function freePort(): Promise<string> {
	const server = Bun.serve({ port: 0, fetch: () => new Response("") });
	const port = String(server.port);
	await server.stop(true);
	return port;
}
async function legacyStore(path: string): Promise<void> {
	await mkdir(join(path, ".."), { recursive: true });
	const adapter = await openNodeSqliteDatabase(path);
	await applySqliteMigrations(adapter, SQLITE_MIGRATIONS.slice(0, 2));
	await adapter.close();
	const db = new DatabaseSync(path);
	try { db.prepare("INSERT INTO tasks VALUES (1, 1, ?, 'terminal', 0, 0, '{}')").run(JSON.stringify("kept")); } finally { db.close(); }
}
function schema(path: string): number | undefined {
	const db = new DatabaseSync(path, { readOnly: true });
	try { return db.prepare("SELECT version FROM durable_schema WHERE singleton = 1").get()?.version as number | undefined; } finally { db.close(); }
}
function taskCount(path: string): number {
	const db = new DatabaseSync(path, { readOnly: true });
	try { return (db.prepare("SELECT count(*) AS n FROM tasks").get() as { n: number }).n; } finally { db.close(); }
}

/** A server entry that behaves like an installed release for the supervisor, steered by files the tests write. */
function entry(version: string): string {
	return `
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
const root = process.env.KEMIRI_INSTALL_DIR!;
const version = ${JSON.stringify(version)};
const read = (name: string) => { try { return JSON.parse(readFileSync(root + "/" + name, "utf8")); } catch { return undefined; } };
const scenario = read("scenario.json")?.[version] ?? {};
writeFileSync(root + "/server.pid", String(process.pid));
appendFileSync(root + "/starts.log", version + " " + process.pid + " protocol=" + (process.env.KEMIRI_SUPERVISOR_PROTOCOL ?? "none") + "\\n");
const stop = () => { rmSync(root + "/server.pid", { force: true }); rmSync(root + "/data/auth.sock", { force: true }); };
if (scenario.exitAtStart !== undefined) { stop(); process.exit(scenario.exitAtStart); }
let failures: unknown[] = [];
if (scenario.pilot9) {
	const { setSqlite354SimulationForTests } = await import(${JSON.stringify(join(repo, "packages/server/src/sqlite-readonly.ts"))});
	const { ensureSessionSchema, failedSessionOpens } = await import(${JSON.stringify(join(repo, "packages/server/src/session-schema.ts"))});
	setSqlite354SimulationForTests({ strictReadOnlyShm: true, disableCantOpenFallback: true });
	try { await ensureSessionSchema(scenario.pilot9); } catch { failures = failedSessionOpens(); }
}
if (scenario.migrate) {
	const { LedgerWriter } = await import(${JSON.stringify(join(repo, "packages/server/src/update-ledger.ts"))});
	const { setSessionUpgradeObserver, openSessionStorage, vetoUpgradeExpiry } = await import(${JSON.stringify(join(repo, "packages/server/src/session-schema.ts"))});
	const { BACKGROUND_CONTEXT } = await import("@earendil-works/chord/context");
	const state = read("self-update.json");
	const ledger = new LedgerWriter(root, state.attempt, state.toVersion);
	setSessionUpgradeObserver((event: unknown) => ledger.record(event as never));
	for (const path of scenario.migrate) { const storage = await openSessionStorage(path); await storage.close(BACKGROUND_CONTEXT); }
	for (const path of scenario.veto ?? []) vetoUpgradeExpiry(path, Object.assign(new Error("unable to open database file"), { code: "SQLITE_CANTOPEN" }));
	for (const path of scenario.writeAfter ?? []) { const db = new DatabaseSync(path); db.prepare("INSERT INTO tasks VALUES (2, 1, '\\"typed by the owner\\"', 'terminal', 0, 0, '{}')").run(); db.close(); }
}
const answer = async (request: Request) => {
	const body = await request.json() as { args: string[] };
	const message = JSON.parse(body.args[1]!);
	if (message.type === "server.status") return Response.json({ answer: { type: "server.status", status: { updates: { installedVersion: version }, busy: read("busy.json") ?? { conversations: 0, workers: 0, toolCalls: 0 } } } });
	if (message.type === "server.health" && !scenario.legacy) {
		const live = read("health-" + version + ".json") ?? {};
		if (live.hang) await new Promise(() => {});
		return Response.json({ backendId: "b", answer: { type: "server.health", id: message.id, health: { protocol: 1, installedVersion: version, startedAt: "", stage: live.stage ?? "open",
			storeOpenFailures: live.storeOpenFailures ?? failures, requests: live.requests ?? { total: 0, internalErrors: 0 },
			...(message.deep ? { deep: { projects: 1, paged: 1, failures: live.pageFailures ?? [] } } : {}) } } });
	}
	return Response.json({ error: { code: "invalid_command" } }, { status: 400 });
};
rmSync(root + "/data/auth.sock", { force: true });
const socket = Bun.serve({ unix: root + "/data/auth.sock", fetch: answer });
const http = scenario.legacy ? undefined : Bun.serve({ hostname: "127.0.0.1", port: Number(process.env.KEMIRI_PORT), fetch: request => new URL(request.url).pathname === "/aiki-local.json" ? Response.json({ local: true }) : new Response("shell", { status: scenario.shellStatus ?? 200 }) });
if (scenario.dieAfterMs !== undefined) setTimeout(() => { stop(); process.exit(1); }, scenario.dieAfterMs);
process.on("SIGTERM", () => { socket.stop(true); http?.stop(true); stop(); process.exit(0); });
`;
}

type Scenario = Record<string, unknown>;
async function install(options: { scenario?: Record<string, Scenario>; withPrevious?: boolean; channel?: boolean; probationMs?: number; extraSupervisorOptions?: string } = {}) {
	const home = await mkdtemp(join(tmpdir(), "kemiri-safety-"));
	const root = join(home, "install");
	const data = join(root, "data");
	await mkdir(data, { recursive: true });
	const baseline = "v0.1.0-pilot.8", target = "v0.1.0-pilot.10", older = "v0.1.0-pilot.7";
	for (const version of [older, baseline, target]) {
		const dir = join(root, "releases", version);
		await mkdir(dir, { recursive: true });
		await writeFile(join(dir, ".ready"), version);
		await writeFile(join(dir, "entry.ts"), entry(version));
	}
	if (options.withPrevious !== false) await symlink(`releases/${older}`, join(root, "previous"));
	await symlink(`releases/${baseline}`, join(root, "current"));
	const launcher = join(home, "kemiri");
	await writeFile(launcher, `#!/bin/sh
export KEMIRI_INSTALL_DIR='${root}'
if [ "\${KEMIRI_UPDATE_CHILD-}" = 1 ]; then exec '${process.execPath}' "$KEMIRI_INSTALL_DIR/current/entry.ts"; fi
echo "reloaded $$ $1" >> "$KEMIRI_INSTALL_DIR/reload.log"
exec sleep 60
`, { mode: 0o755 });
	const port = await freePort();
	const installation = { root, data, config: join(root, "config"), launcher, version: baseline, ...(options.channel === false ? {} : { channel: "pilot" }) };
	await writeFile(join(root, ".aiki-install.json"), JSON.stringify(installation));
	await writeFile(join(root, "scenario.json"), JSON.stringify(options.scenario ?? {}));
	const supervisor = Bun.spawn([process.execPath, "-e",
		`import { superviseInstallation } from ${JSON.stringify(join(repo, "scripts/installed-supervisor.ts"))};
		 await superviseInstallation(${JSON.stringify(installation)}, { KEMIRI_PORT: ${JSON.stringify(port)} }, { pollIntervalMs: 30, initialBackoffMs: 50, maxBackoffMs: 100, healthIntervalMs: 200, healthGraceMs: 400, stopTimeoutMs: 3000, healthCheckTimeoutMs: 8000, deepCheckTimeoutMs: 8000, healthTimeoutMs: 400, probationMs: ${options.probationMs ?? 1200}, probationIntervalMs: 100, reloadCheckIntervalMs: 100, existingSupervisorGraceMs: 200 ${options.extraSupervisorOptions ?? ""} });`,
	], { env: { HOME: home, PATH: childEnvironment().PATH }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
	cleanups.push(async () => {
		if (supervisor.exitCode === null && supervisor.signalCode === null) { supervisor.kill("SIGTERM"); await supervisor.exited; }
		for (const proc of extras) if (proc.exitCode === null && proc.signalCode === null) { proc.kill("SIGKILL"); await proc.exited; }
		try { process.kill(Number(await readFile(join(root, "server.pid"), "utf8")), "SIGKILL"); } catch { /* Already stopped. */ }
		await rm(home, { recursive: true, force: true });
	});
	const extras: ReturnType<typeof Bun.spawn>[] = [];
	await until(() => existsSync(join(root, "server.pid")) && existsSync(join(data, "auth.sock")));
	const state = (phase: SelfUpdateState["phase"] = "restarting"): SelfUpdateState => ({ schemaVersion: 1, enabled: true, disabledReason: null, phase, attempt: "attempt-1", fromVersion: baseline, toVersion: target, notesUrl: "", agents: 0, message: "" });
	const requestUpdate = () => writeSelfUpdate(root, state());
	const settings = (name: string, value: unknown) => writeFile(join(root, name), JSON.stringify(value));
	const phase = () => readSelfUpdate(root)?.phase;
	const starts = async () => (await readFile(join(root, "starts.log"), "utf8")).trim().split("\n");
	const link = async (name: string) => (await readFile(join(root, name, ".ready"), "utf8")).trim();
	const failures = () => readFailedVersions(join(data, "release-updates.json"));
	const respawn = (script: string) => { const proc = Bun.spawn([process.execPath, "-e", script], { env: { HOME: home, PATH: childEnvironment().PATH }, stdin: "ignore", stdout: "pipe", stderr: "pipe" }); extras.push(proc); return proc; };
	return { home, root, data, baseline, target, older, port, supervisor, installation, state, requestUpdate, settings, phase, starts, link, failures, respawn, extras };
}

test("pilot.9 failure after the switch: a store the new release cannot open returns to the last good release and quarantines it", async () => {
	const setup = await install();
	// The candidate starts and answers, but its stores fail with the same code macOS 27 gave pilot.9.
	const path = join(setup.data, "projects/legacy/session.sqlite");
	await legacyStore(path);
	const db = new DatabaseSync(path);
	db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_checkpoint(TRUNCATE)");
	db.close();
	await setup.settings("scenario.json", { [setup.target]: { pilot9: path } });
	setup.requestUpdate();
	await until(() => setup.phase() === "rolled_back");
	expect(await setup.link("current")).toBe(setup.baseline);
	expect(await setup.link("previous")).toBe(setup.older);
	expect(existsSync(join(setup.root, "self-update-recovery.json"))).toBe(false);
	// The card reads plainly; the failure code stays in the set-aside record checked below.
	expect(readSelfUpdate(setup.root)!.message).toBe(returnedMessage.nothingLost({ fromVersion: setup.baseline, toVersion: setup.target }));
	expect(setup.failures()[setup.target]).toMatchObject({ phase: "checking", code: "SQLITE_CANTOPEN" });
	const started = await setup.starts();
	expect(started.at(-1)).toContain(setup.baseline);
	expect(started.some(line => line.includes(setup.target))).toBe(true);
	expect(setup.supervisor.exitCode).toBe(null);
	// The failed tag is on disk for the update service to read, so it is never offered again.
	expect(JSON.parse(await readFile(join(setup.data, "release-updates.json"), "utf8")).failedVersions[setup.target].code).toBe("SQLITE_CANTOPEN");
}, 20_000);

test("a broken loopback web shell fails startup before admission", async () => {
	const setup = await install();
	await setup.settings("scenario.json", { [setup.target]: { shellStatus: 500 } });
	setup.requestUpdate();
	await until(() => setup.phase() === "rolled_back");
	expect(setup.failures()[setup.target]).toMatchObject({ phase: "checking", code: "http_unreachable" });
}, 20_000);

test("a candidate that cannot load a real project's conversation fails the deep check", async () => {
	const setup = await install();
	await setup.settings("health-v0.1.0-pilot.10.json", { pageFailures: [{ projectId: "p", code: "internal", message: "unable to open database file", defect: true }] });
	setup.requestUpdate();
	await until(() => setup.phase() === "rolled_back");
	expect(setup.failures()[setup.target]?.code).toBe("page_failed");
}, 20_000);

test("too little disk space for the new release returns without setting it aside", async () => {
	const setup = await install();
	await setup.settings("health-v0.1.0-pilot.10.json", { pageFailures: [{ projectId: "p", code: "low_disk_space", message: "Not enough free disk space", defect: false,
		shortage: { neededBytes: 728_400_000, freeBytes: 199_600_000 } }] });
	setup.requestUpdate();
	await until(() => setup.phase() === "rolled_back");
	expect(await setup.link("current")).toBe(setup.baseline);
	expect(readSelfUpdate(setup.root)!.message).toBe("Not enough free disk space to update to v0.1.0-pilot.10: a project needs 729 MB free, and the disk has 199 MB free. Kemiri stayed on v0.1.0-pilot.8 and nothing was changed. Free some space, then update again.");
	expect(setup.failures()).toEqual({});
}, 20_000);

test("rollback needs Kemiri stopped when the running supervisor leaves no marker", async () => {
	const setup = await install();
	await writeFile(join(setup.root, ".aiki-managed"), "aiki-installer-v1");
	await mkdir(setup.installation.config);
	await writeFile(join(setup.installation.config, "server.env"), "", { mode: 0o600 });
	const marker = join(setup.root, "rollback-supervisor.pid");
	expect(await readFile(marker, "utf8")).toBe(String(setup.supervisor.pid));
	// A pilot.10 supervisor is running but writes no marker.
	await rm(marker);
	const cli = Bun.spawn([process.execPath, join(repo, "scripts/aiki.ts"), "rollback"], {
		env: { PATH: childEnvironment().PATH, HOME: setup.home, KEMIRI_INSTALL_DIR: setup.root }, stdout: "pipe", stderr: "pipe",
	});
	expect(await cli.exited).toBe(1);
	expect(await new Response(cli.stderr).text()).toContain("cannot go back while it runs");
	expect(await setup.link("current")).toBe(setup.baseline);
	expect(existsSync(join(setup.root, "rollback-request.json"))).toBe(false);
}, 20_000);

test("a healthy release is watched, then kept, advances previous, and reloads the supervisor in place", async () => {
	const setup = await install();
	setup.requestUpdate();
	await until(() => readSelfUpdate(setup.root)?.probationEndsAt !== undefined, "no probation was published");
	const watching = readSelfUpdate(setup.root)!;
	expect(watching.phase).toBe("succeeded");
	expect(await setup.link("current")).toBe(setup.target);
	// While watched, the journal stays and previous still names the release before the update.
	expect(existsSync(join(setup.root, "self-update-recovery.json"))).toBe(true);
	expect(await setup.link("previous")).toBe(setup.older);
	await until(() => readSelfUpdate(setup.root)?.probationEndsAt === undefined && existsSync(join(setup.root, "reload.log")), "the release was never kept and reloaded");
	expect(await setup.link("previous")).toBe(setup.baseline);
	expect(existsSync(join(setup.root, "self-update-recovery.json"))).toBe(false);
	expect(existsSync(join(setup.root, "releases", setup.older))).toBe(false);
	// POSIX exec keeps the PID the service manager supervises.
	expect((await readFile(join(setup.root, "reload.log"), "utf8")).trim()).toBe(`reloaded ${setup.supervisor.pid} start`);
	expect(setup.failures()).toEqual({});
	expect((await setup.starts()).every(line => line.includes("protocol=2"))).toBe(true);
}, 20_000);

test("probation: a burst of internal errors returns to the previous release and quarantines the new one", async () => {
	const setup = await install({ probationMs: 5_000 });
	setup.requestUpdate();
	await until(() => readSelfUpdate(setup.root)?.probationEndsAt !== undefined);
	await setup.settings("health-v0.1.0-pilot.10.json", { requests: { total: 9, internalErrors: 6 } });
	await until(() => setup.phase() === "rolled_back");
	expect(await setup.link("current")).toBe(setup.baseline);
	expect(await setup.link("previous")).toBe(setup.older);
	expect(setup.failures()[setup.target]).toMatchObject({ phase: "probation", code: "internal_errors" });
	expect(existsSync(join(setup.root, "reload.log"))).toBe(false);
}, 20_000);

test("probation: an unresponsive release (three missed health reads) is returned from", async () => {
	const setup = await install({ probationMs: 6_000 });
	setup.requestUpdate();
	await until(() => readSelfUpdate(setup.root)?.probationEndsAt !== undefined);
	await setup.settings("health-v0.1.0-pilot.10.json", { hang: true });
	await until(() => setup.phase() === "rolled_back");
	expect(setup.failures()[setup.target]).toMatchObject({ phase: "probation", code: "unresponsive" });
}, 20_000);

test("probation: a release that exits twice is returned from", async () => {
	const setup = await install({ probationMs: 6_000, scenario: { "v0.1.0-pilot.10": { dieAfterMs: 1500 } } });
	setup.requestUpdate();
	await until(() => readSelfUpdate(setup.root)?.probationEndsAt !== undefined);
	await until(() => setup.phase() === "rolled_back");
	expect(setup.failures()[setup.target]).toMatchObject({ phase: "probation", code: "crash_loop" });
	expect(await setup.link("current")).toBe(setup.baseline);
}, 25_000);

test("a candidate that dies at startup is returned from before probation and quarantined", async () => {
	const setup = await install({ scenario: { "v0.1.0-pilot.10": { exitAtStart: 42 } } });
	setup.requestUpdate();
	await until(() => setup.phase() === "rolled_back");
	expect(setup.failures()[setup.target]).toMatchObject({ phase: "checking", code: "crashed" });
	expect(readSelfUpdate(setup.root)?.probationEndsAt).toBeUndefined();
}, 20_000);

test("zero writes since the upgrade: the converted store is moved aside, the pre-upgrade copy is restored and markers are cleaned", async () => {
	const setup = await install({ probationMs: 5_000 });
	const store = join(setup.data, "projects/alpha/session.sqlite");
	const second = join(setup.data, "projects/beta/session.sqlite");
	await legacyStore(store);
	await mkdir(join(setup.data, "projects/beta"), { recursive: true });
	await writeFile(second, "");
	await setup.settings("scenario.json", { "v0.1.0-pilot.10": { migrate: [store], veto: [second] } });
	await setup.settings("health-v0.1.0-pilot.10.json", { storeOpenFailures: [{ path: second, code: "SQLITE_CANTOPEN", defect: true }] });
	setup.requestUpdate();
	await until(() => setup.phase() === "rolled_back");
	expect(readSelfUpdate(setup.root)!.message).toBe(returnedMessage.nothingLost({ fromVersion: setup.baseline, toVersion: setup.target }));
	// The store the candidate upgraded is schema 2 again, with its data, and the old release is running on it.
	expect(schema(store)).toBe(2);
	expect(taskCount(store)).toBe(1);
	const quarantine = join(setup.data, "update-quarantine", "attempt-1");
	const moved = readdirSync(quarantine, { recursive: true }).map(String);
	expect(moved.some(name => name.endsWith("session.sqlite"))).toBe(true);
	// The rollback copy stays in place, and the marker this attempt created is gone.
	expect(readdirSync(join(setup.data, "projects/alpha")).some(name => name.includes(".schema-2-") && name.endsWith(".backup"))).toBe(true);
	expect(existsSync(`${second}.upgrade-error`)).toBe(false);
	expect(existsSync(join(setup.root, "self-update-ledger.json"))).toBe(false);
	expect((await setup.starts()).at(-1)).toContain(setup.baseline);
	const report = JSON.parse(await readFile(join(setup.data, "update-reports", "attempt-1.json"), "utf8"));
	expect(report).toMatchObject({ action: "restored_backups", failure: { code: "SQLITE_CANTOPEN" } });
}, 25_000);

async function pausedAfterWrites(probation: boolean) {
	const setup = await install({ probationMs: 5_000 });
	const store = join(setup.data, "projects/alpha/session.sqlite");
	await legacyStore(store);
	await setup.settings("scenario.json", { "v0.1.0-pilot.10": { migrate: [store], writeAfter: [store] } });
	if (!probation) await setup.settings("health-v0.1.0-pilot.10.json", { storeOpenFailures: [{ path: store, code: "SQLITE_READONLY", defect: true }] });
	setup.requestUpdate();
	if (probation) {
		await until(() => readSelfUpdate(setup.root)?.probationEndsAt !== undefined);
		await setup.settings("health-v0.1.0-pilot.10.json", { requests: { total: 10, internalErrors: 10 } });
	}
	await until(() => existsSync(join(setup.root, "self-update-recovery-mode.json")));
	return { setup, store };
}
for (const probation of [false, true]) test(`work written since the upgrade ${probation ? "during probation" : "while checking"}: pauses, starts no server and never discards it`, async () => {
	const { setup, store } = await pausedAfterWrites(probation);
	const startsBefore = (await setup.starts()).length;
	await until(() => setup.phase() === "failed");
	const mode = JSON.parse(await readFile(join(setup.root, "self-update-recovery-mode.json"), "utf8"));
	expect(mode).toMatchObject({ state: "awaiting_decision", toVersion: setup.target, fromVersion: setup.baseline, options: ["restore_backups", "continue_with_new", "keep_data"] });
	expect(mode.stores[0]).toMatchObject({ verdict: "written", fromSchema: 2 });
	expect(readSelfUpdate(setup.root)!.message).toContain("Nothing was deleted");
	// No server runs, the converted store is untouched, and the failed tag is already set aside.
	expect(await setup.starts()).toHaveLength(startsBefore);
	expect(existsSync(join(setup.data, "auth.sock"))).toBe(false);
	expect(schema(store)).toBe(3);
	expect(taskCount(store)).toBe(2);
	expect(setup.failures()[setup.target]).toBeDefined();
	// A supervisor restart must not start a server against those stores either.
	setup.supervisor.kill("SIGTERM"); await setup.supervisor.exited;
	const again = setup.respawn(`import { superviseInstallation } from ${JSON.stringify(join(repo, "scripts/installed-supervisor.ts"))};
		await superviseInstallation(${JSON.stringify(setup.installation)}, { KEMIRI_PORT: ${JSON.stringify(setup.port)} }, { pollIntervalMs: 30, stopTimeoutMs: 2000 });`);
	await Bun.sleep(800);
	expect(again.exitCode).toBe(null);
	expect(await setup.starts()).toHaveLength(startsBefore);
	expect(schema(store)).toBe(3);
	// The owner chooses to restore: the pre-upgrade copy returns and the later work is kept aside.
	await writeFile(join(setup.root, "self-update-decision.json"), JSON.stringify({ attempt: "attempt-1", choice: "restore_backups" }));
	await until(() => setup.phase() === "rolled_back");
	// The card says where the later work went, and does not call the data safe.
	const card = readSelfUpdate(setup.root)!.message;
	expect(card).toContain("no longer shows in Kemiri");
	expect(card.endsWith(`set aside in this folder: ${join(setup.data, "update-quarantine", "attempt-1")}`)).toBe(true);
	expect(card).not.toContain("data is safe");
	expect(schema(store)).toBe(2);
	expect(taskCount(store)).toBe(1);
	expect(existsSync(join(setup.root, "self-update-recovery-mode.json"))).toBe(false);
	const kept = readdirSync(join(setup.data, "update-quarantine", "attempt-1"), { recursive: true }).map(String);
	expect(kept.some(name => name.endsWith("session.sqlite"))).toBe(true);
	await until(async () => (await setup.starts()).at(-1)!.includes(setup.baseline));
	expect(await setup.link("current")).toBe(setup.baseline);
}, 30_000);

test("work written since the upgrade: the owner can stay on the new release instead", async () => {
	const { setup, store } = await pausedAfterWrites(false);
	await until(() => setup.phase() === "failed");
	await writeFile(join(setup.root, "self-update-decision.json"), JSON.stringify({ attempt: "attempt-1", choice: "continue_with_new" }));
	await until(() => setup.phase() === "succeeded");
	expect(schema(store)).toBe(3);
	expect(taskCount(store)).toBe(2);
	expect(await setup.link("current")).toBe(setup.target);
	expect(await setup.link("previous")).toBe(setup.baseline);
	await until(async () => (await setup.starts()).at(-1)!.includes(setup.target));
	expect(existsSync(join(setup.root, "self-update-recovery-mode.json"))).toBe(false);
}, 25_000);

test("a decision for another attempt is ignored", async () => {
	const { setup, store } = await pausedAfterWrites(false);
	await until(() => setup.phase() === "failed");
	await writeFile(join(setup.root, "self-update-decision.json"), JSON.stringify({ attempt: "someone-else", choice: "restore_backups" }));
	await Bun.sleep(500);
	expect(existsSync(join(setup.root, "self-update-recovery-mode.json"))).toBe(true);
	expect(schema(store)).toBe(3);
}, 25_000);

test("an older install layout (no previous release, no channel, no failure record) updates to a release without server.health as before", async () => {
	const setup = await install({ withPrevious: false, channel: false, scenario: { "v0.1.0-pilot.10": { legacy: true } } });
	setup.requestUpdate();
	await until(() => setup.phase() === "succeeded");
	expect(readSelfUpdate(setup.root)?.probationEndsAt).toBeUndefined();
	await until(() => !existsSync(join(setup.root, "self-update-recovery.json")));
	expect(await setup.link("current")).toBe(setup.target);
	expect(await setup.link("previous")).toBe(setup.baseline);
	expect(existsSync(join(setup.root, "reload.log"))).toBe(false);
	expect(setup.failures()).toEqual({});
}, 20_000);

test("an older install layout whose candidate fails to start returns with no previous release to restore", async () => {
	const setup = await install({ withPrevious: false, channel: false, scenario: { "v0.1.0-pilot.10": { exitAtStart: 3 } } });
	setup.requestUpdate();
	await until(() => setup.phase() === "rolled_back");
	expect(await setup.link("current")).toBe(setup.baseline);
	expect(existsSync(join(setup.root, "previous"))).toBe(false);
	expect(setup.failures()[setup.target]?.code).toBe("crashed");
}, 20_000);

test("keep-data returns to the old release without replacing a store that has new work", async () => {
	const { setup, store } = await pausedAfterWrites(true);
	await until(() => setup.phase() === "failed");
	const url = `http://127.0.0.1:${setup.port}/`;
	await until(async () => { try { return (await (await fetch(url)).text()).includes("--keep-data"); } catch { return false; } });
	expect((await fetch(url, { method: "POST" })).status).toBe(404);
	await setup.settings("self-update-decision.json", { attempt: "attempt-1", choice: "keep_data" });
	await until(() => setup.phase() === "rolled_back");
	expect(readSelfUpdate(setup.root)!.message).toBe(returnedMessage.keptData({ fromVersion: setup.baseline, toVersion: setup.target }));
	expect(await setup.link("current")).toBe(setup.baseline);
	expect(schema(store)).toBe(3);
	expect(taskCount(store)).toBe(2);
}, 25_000);

test("manual rollback stops a live child and quarantines the departing release before restart", async () => {
	const setup = await install();
	await writeFile(join(setup.root, ".aiki-managed"), "aiki-installer-v1");
	await mkdir(setup.installation.config);
	await writeFile(join(setup.installation.config, "server.env"), "", { mode: 0o600 });
	const cli = Bun.spawn([process.execPath, join(repo, "scripts/aiki.ts"), "rollback"], {
		env: { PATH: childEnvironment().PATH, HOME: setup.home, KEMIRI_INSTALL_DIR: setup.root }, stdout: "pipe", stderr: "pipe",
	});
	expect({code: await cli.exited, stderr: await new Response(cli.stderr).text()}).toEqual({code: 0, stderr: ""});
	await until(async () => (await setup.starts()).at(-1)!.includes(setup.older));
	expect(setup.failures()[setup.baseline]?.code).toBe("manual");
	expect(await setup.link("current")).toBe(setup.older);
}, 25_000);
