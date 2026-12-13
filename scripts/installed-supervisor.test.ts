import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSelfUpdate, writeSelfUpdate } from "../packages/server/src/self-update.ts";
import type { SelfUpdateState } from "../packages/protocol/src/server-status.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanups.splice(0)) await close(); });
async function until(predicate: () => boolean | Promise<boolean>) {
	for (let i = 0; i < 150; i++) { if (await predicate()) return; await Bun.sleep(50); }
	throw new Error("Timed out waiting for the isolated supervisor");
}
async function fixture(broken: boolean) {
	const home = await mkdtemp(join(tmpdir(), "aiki-supervisor-test-"));
	const root = join(home, "install"); const data = join(root, "data");
	await mkdir(data, { recursive: true });
	const baseline = "v0.1.0-pilot.2", target = "v0.1.0-pilot.3";
	for (const version of [baseline, target]) {
		const path = join(root, "releases", version); await mkdir(path, { recursive: true });
		await writeFile(join(path, ".ready"), version);
		await writeFile(join(path, "entry.ts"), broken && version === target ? "process.exit(42)" : `
import {writeFileSync,rmSync} from 'node:fs';
const root=process.env.KEMIRI_INSTALL_DIR!;
writeFileSync(root+'/server.pid',String(process.pid));
const server=Bun.serve({unix:root+'/data/auth.sock',fetch:()=>Response.json({answer:{type:'server.status',status:{updates:{installedVersion:${JSON.stringify(version)}}}}})});
process.on('SIGTERM',()=>{server.stop(true);rmSync(root+'/server.pid',{force:true});rmSync(root+'/data/auth.sock',{force:true});process.exit(0)});
`);
	}
	const launcher = join(home, "aiki");
	await writeFile(launcher, `#!/bin/sh\nexec '${process.execPath}' "$KEMIRI_INSTALL_DIR/current/entry.ts"\n`, { mode: 0o755 });
	await symlink(`releases/${baseline}`, join(root, "current"));
	const installation = { root, data, config: join(root, "config"), launcher, version: baseline, channel: "pilot" };
	await writeFile(join(root, ".aiki-install.json"), JSON.stringify(installation));
	const child = Bun.spawn([process.execPath, "-e", `import {superviseInstallation} from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))}; await superviseInstallation(${JSON.stringify(installation)}, {});`], {
		env: { HOME: home, PATH: process.env.PATH }, stdin: "ignore", stdout: "pipe", stderr: "pipe",
	});
	cleanups.push(async () => { child.kill("SIGTERM"); await child.exited; await rm(home, { recursive: true, force: true }); });
	await until(() => Bun.file(join(root, "server.pid")).exists());
	const originalPid = await readFile(join(root, "server.pid"), "utf8");
	const state: SelfUpdateState = { schemaVersion: 1, enabled: true, disabledReason: null, phase: "restarting", attempt: "synthetic-attempt", fromVersion: baseline, toVersion: target, notesUrl: "https://example.test/notes", agents: 0, message: "Updating…" };
	writeSelfUpdate(root, state);
	return { root, child, originalPid, baseline, target };
}
for (const broken of [false, true]) test(`foreground supervisor ${broken ? "rolls back a dead-on-start release" : "keeps its PID through a healthy switch"}`, async () => {
	const setup = await fixture(broken);
	await until(() => ["succeeded", "rolled_back", "failed"].includes(readSelfUpdate(setup.root)?.phase ?? ""));
	const outcome = readSelfUpdate(setup.root)!;
	expect(outcome.phase).toBe(broken ? "rolled_back" : "succeeded");
	expect(setup.child.exitCode).toBe(null);
	expect(await readFile(join(setup.root, "server.pid"), "utf8")).not.toBe(setup.originalPid);
	const installed = JSON.parse(await readFile(join(setup.root, ".aiki-install.json"), "utf8"));
	expect(installed.version).toBe(broken ? setup.baseline : setup.target);
	expect(installed.channel).toBe("pilot");
}, 15_000);

test("supervisor detects a SIGKILLed server and respawns it with backoff", async () => {
	const home = await mkdtemp(join(tmpdir(), "aiki-supervisor-respawn-"));
	const root = join(home, "install");
	const data = join(root, "data");
	await mkdir(data, { recursive: true });
	const version = "v0.1.0-pilot.8";
	const releaseDir = join(root, "releases", version);
	await mkdir(releaseDir, { recursive: true });
	await writeFile(join(releaseDir, ".ready"), version);
	await writeFile(join(releaseDir, "entry.ts"), `
import { writeFileSync, rmSync, appendFileSync } from "node:fs";
const root = process.env.KEMIRI_INSTALL_DIR!;
writeFileSync(root + "/server.pid", String(process.pid));
appendFileSync(root + "/starts.log", Date.now() + " " + process.pid + "\\n");
rmSync(root + "/data/auth.sock", { force: true });
const server = Bun.serve({
	unix: root + "/data/auth.sock",
	fetch: () => Response.json({ answer: { type: "server.status", status: { updates: { installedVersion: ${JSON.stringify(version)} } } } }),
});
process.on("SIGTERM", () => {
	server.stop(true);
	rmSync(root + "/server.pid", { force: true });
	rmSync(root + "/data/auth.sock", { force: true });
	process.exit(0);
});
`);
	const launcher = join(home, "kemiri");
	await writeFile(launcher, `#!/bin/sh\nexec '${process.execPath}' "$KEMIRI_INSTALL_DIR/current/entry.ts"\n`, { mode: 0o755 });
	await symlink(`releases/${version}`, join(root, "current"));
	const installation = { root, data, config: join(root, "config"), launcher, version, channel: "pilot" };
	await writeFile(join(root, ".aiki-install.json"), JSON.stringify(installation));

	const supervisor = Bun.spawn([
		process.execPath, "-e",
		`import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))}; await superviseInstallation(${JSON.stringify(installation)}, {}, { pollIntervalMs: 50, initialBackoffMs: 100, maxBackoffMs: 400, healthIntervalMs: 200, healthGraceMs: 400 });`,
	], {
		env: { HOME: home, PATH: process.env.PATH },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	cleanups.push(async () => {
		if (supervisor.exitCode === null && supervisor.signalCode === null) {
			supervisor.kill("SIGTERM");
			await supervisor.exited;
		}
		await rm(home, { recursive: true, force: true });
	});

	await until(() => Bun.file(join(root, "server.pid")).exists());
	const firstPid = Number((await readFile(join(root, "server.pid"), "utf8")).trim());
	process.kill(firstPid, "SIGKILL");

	await until(async () => {
		if (!(await Bun.file(join(root, "server.pid")).exists())) return false;
		const currentPid = Number((await readFile(join(root, "server.pid"), "utf8")).trim());
		if (!currentPid || currentPid === firstPid) return false;
		try {
			const res = await fetch("http://localhost/", {
				unix: join(data, "auth.sock"),
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ args: ["health-check", JSON.stringify({ type: "server.status", id: "respawn-check" })] }),
				signal: AbortSignal.timeout(500),
			});
			return res.ok;
		} catch { return false; }
	});
	expect(supervisor.exitCode).toBe(null);
}, 15_000);

test("supervisor detects an unresponsive server and restarts it", async () => {
	const home = await mkdtemp(join(tmpdir(), "aiki-supervisor-hung-"));
	const root = join(home, "install");
	const data = join(root, "data");
	await mkdir(data, { recursive: true });
	const version = "v0.1.0-pilot.8";
	const releaseDir = join(root, "releases", version);
	await mkdir(releaseDir, { recursive: true });
	await writeFile(join(releaseDir, ".ready"), version);
	await writeFile(join(releaseDir, "entry.ts"), `
import { existsSync, writeFileSync, rmSync } from "node:fs";
const root = process.env.KEMIRI_INSTALL_DIR!;
writeFileSync(root + "/server.pid", String(process.pid));
const server = Bun.serve({
	unix: root + "/data/auth.sock",
	async fetch() {
		if (existsSync(root + "/hang")) {
			await new Promise(() => {});
		}
		return Response.json({ answer: { type: "server.status", status: { updates: { installedVersion: ${JSON.stringify(version)} } } } });
	},
});
process.on("SIGTERM", () => {
	if (existsSync(root + "/hang")) {
		rmSync(root + "/hang", { force: true });
	}
	server.stop(true);
	rmSync(root + "/server.pid", { force: true });
	rmSync(root + "/data/auth.sock", { force: true });
	process.exit(0);
});
`);
	const launcher = join(home, "kemiri");
	await writeFile(launcher, `#!/bin/sh\nexec '${process.execPath}' "$KEMIRI_INSTALL_DIR/current/entry.ts"\n`, { mode: 0o755 });
	await symlink(`releases/${version}`, join(root, "current"));
	const installation = { root, data, config: join(root, "config"), launcher, version, channel: "pilot" };
	await writeFile(join(root, ".aiki-install.json"), JSON.stringify(installation));

	const supervisor = Bun.spawn([
		process.execPath, "-e",
		`import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))}; await superviseInstallation(${JSON.stringify(installation)}, {}, { pollIntervalMs: 50, initialBackoffMs: 100, maxBackoffMs: 400, healthIntervalMs: 150, healthGraceMs: 200, healthTimeoutMs: 150, unresponsiveFailures: 2 });`,
	], {
		env: { HOME: home, PATH: process.env.PATH },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	cleanups.push(async () => {
		if (supervisor.exitCode === null && supervisor.signalCode === null) {
			supervisor.kill("SIGTERM");
			await supervisor.exited;
		}
		await rm(home, { recursive: true, force: true });
	});

	await until(() => Bun.file(join(root, "server.pid")).exists());
	const firstPid = Number((await readFile(join(root, "server.pid"), "utf8")).trim());
	// Trigger hang on the first server instance.
	await writeFile(join(root, "hang"), "1");

	await until(async () => {
		if (!(await Bun.file(join(root, "server.pid")).exists())) return false;
		const currentPid = Number((await readFile(join(root, "server.pid"), "utf8")).trim());
		if (!currentPid || currentPid === firstPid) return false;
		try {
			const res = await fetch("http://localhost/", {
				unix: join(data, "auth.sock"),
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ args: ["health-check", JSON.stringify({ type: "server.status", id: "recovered-check" })] }),
				signal: AbortSignal.timeout(500),
			});
			return res.ok;
		} catch { return false; }
	});
	expect(supervisor.exitCode).toBe(null);
}, 15_000);

test("kemiri status explains and kemiri start recovers when a supervisor is alive but its server is gone", async () => {
	const home = await mkdtemp(join(tmpdir(), "aiki-supervisor-wedged-"));
	const root = join(home, "install");
	const data = join(root, "data");
	const config = join(root, "config");
	await mkdir(data, { recursive: true });
	await mkdir(config, { recursive: true });
	const version = "v0.1.0-pilot.8";
	const releaseDir = join(root, "releases", version);
	await mkdir(releaseDir, { recursive: true });
	await writeFile(join(releaseDir, ".ready"), version);
	await writeFile(join(releaseDir, "entry.ts"), `
import { writeFileSync, rmSync } from "node:fs";
const root = process.env.KEMIRI_INSTALL_DIR!;
writeFileSync(root + "/server.pid", String(process.pid));
const server = Bun.serve({
	unix: root + "/data/auth.sock",
	fetch: () => Response.json({ answer: { type: "server.status", status: { updates: { installedVersion: ${JSON.stringify(version)} } } } }),
});
process.on("SIGTERM", () => {
	server.stop(true);
	rmSync(root + "/server.pid", { force: true });
	rmSync(root + "/data/auth.sock", { force: true });
	process.exit(0);
});
`);
	const launcher = join(home, "kemiri");
	await writeFile(launcher, `#!/bin/sh\nexec '${process.execPath}' "$KEMIRI_INSTALL_DIR/current/entry.ts"\n`, { mode: 0o755 });
	await symlink(`releases/${version}`, join(root, "current"));
	await writeFile(join(root, ".aiki-managed"), "aiki-installer-v1\n");
	await writeFile(join(config, "server.env"), "# synthetic test settings\n");
	const installation = { root, data, config, launcher, version, channel: "pilot" };
	await writeFile(join(root, ".aiki-install.json"), JSON.stringify(installation));

	// Start a fake wedged supervisor (simulating an old supervisor whose child died) with NO running server.
	const wedged = Bun.spawn([process.execPath, "-e", `/* kemiri wedged supervisor ${root} */ await new Promise(() => {});`], {
		env: { HOME: home, PATH: process.env.PATH },
		stdin: "ignore",
		stdout: "ignore",
		stderr: "ignore",
	});
	cleanups.push(async () => {
		if (wedged.exitCode === null && wedged.signalCode === null) {
			try { wedged.kill("SIGKILL"); } catch {}
			await wedged.exited;
		}
		await rm(home, { recursive: true, force: true });
	});
	await writeFile(join(root, "supervisor.pid"), String(wedged.pid));

	// 1. kemiri status must explain that the supervisor is running while the server is gone.
	const statusProc = Bun.spawn([process.execPath, join(import.meta.dir, "aiki.ts"), "status"], {
		env: { HOME: home, PATH: process.env.PATH, KEMIRI_INSTALL_DIR: root, KEMIRI_PORT: "19991" },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	const [statusCode, statusOut] = await Promise.all([statusProc.exited, new Response(statusProc.stdout).text()]);
	expect(statusCode).toBe(1);
	expect(statusOut.toLowerCase()).toContain("supervisor");

	// 2. Starting a new supervisor must detect the wedged supervisor, replace it, and launch a healthy server.
	const recovered = Bun.spawn([
		process.execPath, "-e",
		`import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))}; await superviseInstallation(${JSON.stringify(installation)}, {}, { pollIntervalMs: 50, initialBackoffMs: 100, existingSupervisorGraceMs: 200 });`,
	], {
		env: { HOME: home, PATH: process.env.PATH },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	cleanups.push(async () => {
		if (recovered.exitCode === null && recovered.signalCode === null) {
			recovered.kill("SIGTERM");
			await recovered.exited;
		}
	});

	await until(async () => {
		try {
			const res = await fetch("http://localhost/", {
				unix: join(data, "auth.sock"),
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ args: ["health-check", JSON.stringify({ type: "server.status", id: "wedged-recovered" })] }),
				signal: AbortSignal.timeout(500),
			});
			return res.ok;
		} catch { return false; }
	});
	expect(recovered.exitCode).toBe(null);
	// Old wedged supervisor must have been terminated.
	expect(wedged.exitCode !== null || wedged.signalCode !== null).toBe(true);
}, 15_000);

test("supervisor backs off across repeated crashes and refuses duplicate start while healthy", async () => {
	const home = await mkdtemp(join(tmpdir(), "aiki-supervisor-backoff-"));
	const root = join(home, "install");
	const data = join(root, "data");
	await mkdir(data, { recursive: true });
	const version = "v0.1.0-pilot.8";
	const releaseDir = join(root, "releases", version);
	await mkdir(releaseDir, { recursive: true });
	await writeFile(join(releaseDir, ".ready"), version);
	await writeFile(join(releaseDir, "entry.ts"), `
import { existsSync, readFileSync, writeFileSync, rmSync, appendFileSync } from "node:fs";
const root = process.env.KEMIRI_INSTALL_DIR!;
const countPath = root + "/count";
const count = existsSync(countPath) ? Number(readFileSync(countPath, "utf8")) + 1 : 1;
writeFileSync(countPath, String(count));
appendFileSync(root + "/starts.log", Date.now() + "\\n");
if (count <= 2) process.exit(1);
writeFileSync(root + "/server.pid", String(process.pid));
rmSync(root + "/data/auth.sock", { force: true });
const server = Bun.serve({
	unix: root + "/data/auth.sock",
	fetch: () => Response.json({ answer: { type: "server.status", status: { updates: { installedVersion: ${JSON.stringify(version)} } } } }),
});
process.on("SIGTERM", () => {
	server.stop(true);
	rmSync(root + "/server.pid", { force: true });
	rmSync(root + "/data/auth.sock", { force: true });
	process.exit(0);
});
`);
	const launcher = join(home, "kemiri");
	await writeFile(launcher, `#!/bin/sh\nexec '${process.execPath}' "$KEMIRI_INSTALL_DIR/current/entry.ts"\n`, { mode: 0o755 });
	await symlink(`releases/${version}`, join(root, "current"));
	const installation = { root, data, config: join(root, "config"), launcher, version, channel: "pilot" };
	await writeFile(join(root, ".aiki-install.json"), JSON.stringify(installation));

	const supervisor = Bun.spawn([
		process.execPath, "-e",
		`import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))}; await superviseInstallation(${JSON.stringify(installation)}, {}, { pollIntervalMs: 30, initialBackoffMs: 120, maxBackoffMs: 600 });`,
	], {
		env: { HOME: home, PATH: process.env.PATH },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	cleanups.push(async () => {
		if (supervisor.exitCode === null && supervisor.signalCode === null) {
			supervisor.kill("SIGTERM");
			await supervisor.exited;
		}
		await rm(home, { recursive: true, force: true });
	});

	await until(async () => {
		try {
			const res = await fetch("http://localhost/", {
				unix: join(data, "auth.sock"),
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ args: ["health-check", JSON.stringify({ type: "server.status", id: "backoff-check" })] }),
				signal: AbortSignal.timeout(500),
			});
			return res.ok;
		} catch { return false; }
	});

	const timestamps = (await readFile(join(root, "starts.log"), "utf8")).trim().split("\n").map(Number);
	expect(timestamps.length).toBe(3);
	const firstGap = timestamps[1]! - timestamps[0]!;
	const secondGap = timestamps[2]! - timestamps[1]!;
	expect(firstGap).toBeGreaterThanOrEqual(100);
	expect(secondGap).toBeGreaterThanOrEqual(firstGap + 50);

	// A second supervisor start must refuse while the first supervisor and server are healthy.
	const duplicate = Bun.spawn([
		process.execPath, "-e",
		`import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))}; await superviseInstallation(${JSON.stringify(installation)}, {}, { existingSupervisorGraceMs: 200 });`,
	], {
		env: { HOME: home, PATH: process.env.PATH },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	const [dupCode, dupErr] = await Promise.all([duplicate.exited, new Response(duplicate.stderr).text()]);
	expect(dupCode).not.toBe(0);
	expect(dupErr).toContain("Kemiri's supervisor is already running");
	expect(supervisor.exitCode).toBe(null);
}, 15_000);

for (const brokenCandidate of [false, true]) test(`shutdown during self-update health check exits cleanly and ${brokenCandidate ? "rolls back a broken" : "completes a healthy"} candidate on next start`, async () => {
	const home = await mkdtemp(join(tmpdir(), "aiki-supervisor-shutdown-update-"));
	const root = join(home, "install");
	const data = join(root, "data");
	await mkdir(data, { recursive: true });
	const baseline = "v0.1.0-pilot.2";
	const target = "v0.1.0-pilot.3";

	const baselineDir = join(root, "releases", baseline);
	await mkdir(baselineDir, { recursive: true });
	await writeFile(join(baselineDir, ".ready"), baseline);
	await writeFile(join(baselineDir, "entry.ts"), `
import { appendFileSync, rmSync, writeFileSync } from "node:fs";
const root = process.env.KEMIRI_INSTALL_DIR!;
writeFileSync(root + "/server.pid", String(process.pid));
appendFileSync(root + "/starts.log", "baseline " + process.pid + "\\n");
rmSync(root + "/data/auth.sock", { force: true });
const server = Bun.serve({
	unix: root + "/data/auth.sock",
	fetch: () => Response.json({ answer: { type: "server.status", status: { updates: { installedVersion: ${JSON.stringify(baseline)} } } } }),
});
process.on("SIGTERM", () => {
	server.stop(true);
	rmSync(root + "/server.pid", { force: true });
	rmSync(root + "/data/auth.sock", { force: true });
	process.exit(0);
});
`);

	const targetDir = join(root, "releases", target);
	await mkdir(targetDir, { recursive: true });
	await writeFile(join(targetDir, ".ready"), target);
	await writeFile(join(targetDir, "entry.ts"), `
import { appendFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
const root = process.env.KEMIRI_INSTALL_DIR!;
writeFileSync(root + "/server.pid", String(process.pid));
appendFileSync(root + "/starts.log", "target " + process.pid + "\\n");
if (existsSync(root + "/hold-candidate")) {
	process.on("SIGTERM", () => {
		rmSync(root + "/server.pid", { force: true });
		process.exit(0);
	});
	await new Promise(() => {});
}
if (${JSON.stringify(brokenCandidate)}) {
	rmSync(root + "/server.pid", { force: true });
	process.exit(42);
}
rmSync(root + "/data/auth.sock", { force: true });
const server = Bun.serve({
	unix: root + "/data/auth.sock",
	fetch: () => Response.json({ answer: { type: "server.status", status: { updates: { installedVersion: ${JSON.stringify(target)} } } } }),
});
process.on("SIGTERM", () => {
	server.stop(true);
	rmSync(root + "/server.pid", { force: true });
	rmSync(root + "/data/auth.sock", { force: true });
	process.exit(0);
});
`);

	const launcher = join(home, "kemiri");
	await writeFile(launcher, `#!/bin/sh\nexec '${process.execPath}' "$KEMIRI_INSTALL_DIR/current/entry.ts"\n`, { mode: 0o755 });
	await symlink(`releases/${baseline}`, join(root, "current"));
	const installation = { root, data, config: join(root, "config"), launcher, version: baseline, channel: "pilot" };
	await writeFile(join(root, ".aiki-install.json"), JSON.stringify(installation));
	await writeFile(join(root, "hold-candidate"), "1");

	const spawnSupervisor = (inst: typeof installation) => Bun.spawn([
		process.execPath, "-e",
		`import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))}; await superviseInstallation(${JSON.stringify(inst)}, {}, { pollIntervalMs: 50, healthCheckTimeoutMs: 5_000 });`,
	], {
		env: { HOME: home, PATH: process.env.PATH },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});

	const first = spawnSupervisor(installation);
	let second: ReturnType<typeof spawnSupervisor> | undefined;
	cleanups.push(async () => {
		for (const proc of [first, second]) {
			if (proc && proc.exitCode === null && proc.signalCode === null) {
				proc.kill("SIGTERM");
				await proc.exited;
			}
		}
		await rm(home, { recursive: true, force: true });
	});

	await until(() => Bun.file(join(root, "starts.log")).exists());
	const state: SelfUpdateState = {
		schemaVersion: 1, enabled: true, disabledReason: null, phase: "restarting",
		attempt: "shutdown-interrupt-attempt", fromVersion: baseline, toVersion: target,
		notesUrl: "https://example.test/notes", agents: 0, message: "Updating…",
	};
	writeSelfUpdate(root, state);

	// Wait until the candidate has started and the supervisor is probing its health.
	await until(async () => {
		if (readSelfUpdate(root)?.phase !== "checking") return false;
		const lines = (await readFile(join(root, "starts.log"), "utf8")).trim().split("\n");
		return lines.length >= 2 && lines[1]!.startsWith("target ");
	});

	// Shut down the supervisor mid-update.
	first.kill("SIGTERM");
	await first.exited;

	// Must NOT roll back, start another server during shutdown, write phase "failed", or delete recovery journal.
	const startsAfterShutdown = (await readFile(join(root, "starts.log"), "utf8")).trim().split("\n");
	expect(startsAfterShutdown).toHaveLength(2);
	expect(readSelfUpdate(root)?.phase).not.toBe("failed");
	expect(await Bun.file(join(root, "self-update-recovery.json")).exists()).toBe(true);
	expect(await Bun.file(join(root, "server.pid")).exists()).toBe(false);

	// Release the candidate startup gate and restart the supervisor using the persisted installation metadata.
	await rm(join(root, "hold-candidate"), { force: true });
	const currentInstall = JSON.parse(await readFile(join(root, ".aiki-install.json"), "utf8")) as typeof installation;
	second = spawnSupervisor(currentInstall);

	await until(() => ["succeeded", "rolled_back", "failed"].includes(readSelfUpdate(root)?.phase ?? ""));
	const outcome = readSelfUpdate(root)!;
	expect(outcome.phase).toBe(brokenCandidate ? "rolled_back" : "succeeded");
	expect(await Bun.file(join(root, "self-update-recovery.json")).exists()).toBe(false);
	const installed = JSON.parse(await readFile(join(root, ".aiki-install.json"), "utf8")) as typeof installation;
	expect(installed.version).toBe(brokenCandidate ? baseline : target);
	expect(second.exitCode).toBe(null);
}, 20_000);
