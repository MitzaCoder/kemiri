import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSelfUpdate, writeSelfUpdate } from "../packages/server/src/self-update.ts";
import type { SelfUpdateState } from "../packages/protocol/src/server-status.ts";
import { looksLikeKemiriProcess } from "./installed-supervisor.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanups.splice(0)) await close(); });
async function until(predicate: () => boolean | Promise<boolean>) {
	for (let i = 0; i < 150; i++) { if (await predicate()) return; await Bun.sleep(50); }
	throw new Error("Timed out waiting for the isolated supervisor");
}
async function fixture(broken: boolean) {
	const home = await mkdtemp(join(tmpdir(), "aiki-supervisor-test-"));
	if (!broken) await symlink(home, join(home, "alias"));
	const root = join(home, broken ? "" : "alias", "install"); const data = join(root, "data");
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
	const previous = "v0.1.0-pilot.1";
	await mkdir(join(root, "releases", previous));
	await writeFile(join(root, "releases", previous, ".ready"), previous);
	await symlink(`releases/${previous}`, join(root, "previous"));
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
	return { root, child, originalPid, baseline, target, previous };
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
	expect(await readFile(join(setup.root, "current/.ready"), "utf8")).toBe(installed.version);
	expect(await readFile(join(setup.root, "previous/.ready"), "utf8")).toBe(broken ? setup.previous : setup.baseline);
	if (broken) {
		setup.child.kill("SIGTERM"); await setup.child.exited;
		await writeFile(join(setup.root, ".aiki-managed"), "aiki-installer-v1\n");
		await mkdir(join(setup.root, "config"));
		await writeFile(join(setup.root, "config/server.env"), "");
		const rollback = Bun.spawnSync([process.execPath, join(import.meta.dir, "aiki.ts"), "rollback"], {
			env: { HOME: setup.root, PATH: process.env.PATH, KEMIRI_INSTALL_DIR: setup.root },
		});
		expect(rollback.exitCode, rollback.stderr.toString()).toBe(0);
		expect(await readFile(join(setup.root, "current/.ready"), "utf8")).toBe(setup.previous);
	}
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

// Use the same entrypoint and argv as the installed Bun launcher. Merely mentioning root in bun -e is not identity.
async function spawnInstalledStart(home: string, root: string, source: string, server = false) {
	await mkdir(join(root, "current/scripts"), { recursive: true });
	const script = join(root, "current/scripts/aiki.ts");
	await writeFile(script, source);
	return Bun.spawn([process.execPath, script, "start"], {
		env: { HOME: home, PATH: process.env.PATH, KEMIRI_INSTALL_DIR: root, ...(server ? { KEMIRI_UPDATE_CHILD: "1" } : {}) },
		stdin: "ignore", stdout: "ignore", stderr: "pipe",
	});
}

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
	const wedged = await spawnInstalledStart(home, root, "await new Promise(() => {});");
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
	if (brokenCandidate) expect(existsSync(join(root, "previous"))).toBe(false);
	expect(second.exitCode).toBe(null);
}, 20_000);

async function createMinimalInstall(prefix: string, serverDelayMs = 0) {
	const home = await mkdtemp(join(tmpdir(), prefix));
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
let server: ReturnType<typeof Bun.serve> | undefined;
process.on("SIGTERM", () => {
	server?.stop(true);
	rmSync(root + "/server.pid", { force: true });
	rmSync(root + "/data/auth.sock", { force: true });
	process.exit(0);
});
if (${serverDelayMs} > 0) await Bun.sleep(${serverDelayMs});
rmSync(root + "/data/auth.sock", { force: true });
server = Bun.serve({
	unix: root + "/data/auth.sock",
	fetch: () => Response.json({ answer: { type: "server.status", status: { updates: { installedVersion: ${JSON.stringify(version)} } } } }),
});
`);
	const launcher = join(home, "kemiri");
	await writeFile(launcher, `#!/bin/sh\nexec '${process.execPath}' "$KEMIRI_INSTALL_DIR/current/entry.ts"\n`, { mode: 0o755 });
	await symlink(`releases/${version}`, join(root, "current"));
	const installation = { root, data, config, launcher, version, channel: "pilot" as const };
	await writeFile(join(root, ".aiki-install.json"), JSON.stringify(installation));
	return { home, root, data, config, launcher, version, installation };
}

test("an interrupted switch restores both release links from the journal", async () => {
	const { home, root, installation, version } = await createMinimalInstall("kemiri-interrupted-");
	const previous = join(root, "releases/v0.1.0-pilot.7");
	const selected = join(root, "releases", version);
	const candidate = join(root, "releases/v0.1.0-pilot.9");
	await mkdir(previous);
	await writeFile(join(previous, ".ready"), "v0.1.0-pilot.7");
	await mkdir(candidate);
	await writeFile(join(candidate, ".ready"), "v0.1.0-pilot.9");
	await rm(join(root, "current"));
	await symlink(candidate, join(root, "current"));
	await symlink(selected, join(root, "previous"));
	const state: SelfUpdateState = { schemaVersion: 1, enabled: true, disabledReason: null, phase: "checking",
		attempt: "interrupted", fromVersion: version, toVersion: "v0.1.0-pilot.9", notesUrl: "", agents: 0, message: "" };
	await writeFile(join(root, "self-update-recovery.json"), JSON.stringify({ installation, previous, selected, candidate, state }));
	const supervisor = await spawnInstalledStart(home, root, `
		import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))};
		await superviseInstallation(${JSON.stringify(installation)}, {});
	`);
	cleanups.push(async () => {
		supervisor.kill("SIGTERM"); await supervisor.exited;
		await rm(home, { recursive: true, force: true });
	});
	await until(() => readSelfUpdate(root)?.phase === "rolled_back");
	expect(await readFile(join(root, "current/.ready"), "utf8")).toBe(version);
	expect(await readFile(join(root, "previous/.ready"), "utf8")).toBe("v0.1.0-pilot.7");
}, 15_000);

test("macOS process inspection requests the full command without logging it", async () => {
	const { home, root, installation } = await createMinimalInstall("kemiri-ps-");
	cleanups.push(() => rm(home, { recursive: true, force: true }));
	await writeFile(join(home, "ps"), `#!/bin/sh\necho "$*" > "$HOME/args"\necho 'other-command private-argument'\n`, { mode: 0o755 });
	await writeFile(join(root, "supervisor.pid"), String(process.pid));
	const attempt = Bun.spawnSync([process.execPath, "-e", `
		import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))};
		Object.defineProperty(process, "platform", { value: "darwin" });
		try { await superviseInstallation(${JSON.stringify(installation)}, {}, { existingSupervisorGraceMs: 0 }); }
		catch (error) { console.error(error.message); }
	`], { env: { HOME: home, PATH: `${home}:${process.env.PATH}` }, timeout: 5000 });
	expect(await readFile(join(home, "args"), "utf8")).toContain("-ww");
	expect(attempt.stderr.toString()).toContain("does not look like Kemiri");
	expect(attempt.stderr.toString()).not.toContain("private-argument");
});

test("start replaces a verified orphan server after its supervisor dies", async () => {
	const { home, root, config } = await createMinimalInstall("kemiri-orphan-");
	await writeFile(join(root, ".aiki-managed"), "aiki-installer-v1\n");
	await writeFile(join(config, "server.env"), "");
	const dead = Bun.spawn([process.execPath, "-e", "process.exit(0)"]);
	await dead.exited;
	await writeFile(join(root, "supervisor.pid"), String(dead.pid));
	const orphan = await spawnInstalledStart(home, root, await readFile(join(root, "current/entry.ts"), "utf8"), true);
	const http = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ local: true }) });
	const cli = (command: string) => Bun.spawn([process.execPath, join(import.meta.dir, "aiki.ts"), command], {
		env: { HOME: home, PATH: process.env.PATH, KEMIRI_INSTALL_DIR: root, KEMIRI_PORT: String(http.port) },
		stdout: "pipe", stderr: "pipe",
	});
	let recovered: ReturnType<typeof cli> | undefined;
	cleanups.push(async () => {
		await http.stop(true);
		for (const proc of [orphan, recovered]) {
			if (proc && proc.exitCode === null && proc.signalCode === null) { proc.kill("SIGTERM"); await proc.exited; }
		}
		await rm(home, { recursive: true, force: true });
	});
	await until(() => existsSync(join(root, "data/auth.sock")));
	const status = cli("status");
	const statusText = await new Response(status.stdout).text();
	await status.exited;
	recovered = cli("start");
	await until(async () => {
		if (recovered?.exitCode !== null) return true;
		const serverPid = Number(await readFile(join(root, "server.pid"), "utf8").catch(() => ""));
		return serverPid > 0 && serverPid !== orphan.pid;
	});
	expect(recovered.exitCode).toBe(null);
	expect(await orphan.exited).toBe(0);
	expect(statusText).toMatch(/supervisor.*not running/i);
	expect(status.exitCode).toBe(1);
}, 15_000);

test("a server recovering after three missed probes is not restarted", async () => {
	const { home, root, installation } = await createMinimalInstall("kemiri-swapping-");
	await writeFile(join(root, "current/entry.ts"), `
		import { appendFileSync, rmSync, writeFileSync } from "node:fs";
		const root = process.env.KEMIRI_INSTALL_DIR!;
		appendFileSync(root + "/starts", "x");
		let probes = 0;
		const server = Bun.serve({ unix: root + "/data/auth.sock", fetch() {
			writeFileSync(root + "/probes", String(++probes));
			return Response.json({ answer: { type: probes === 1 || probes > 4 ? "server.status" : "error" } });
		} });
		process.on("SIGTERM", () => { server.stop(true); rmSync(root + "/data/auth.sock", { force: true }); process.exit(0); });
	`);
	const supervisor = await spawnInstalledStart(home, root, `
		import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))};
		await superviseInstallation(${JSON.stringify(installation)}, {}, { pollIntervalMs: 10, healthIntervalMs: 50, initialBackoffMs: 20 });
	`);
	cleanups.push(async () => {
		supervisor.kill("SIGTERM"); await supervisor.exited;
		await rm(home, { recursive: true, force: true });
	});
	await until(async () => existsSync(join(root, "probes")) &&
		(Number(await readFile(join(root, "probes"), "utf8")) >= 5 || (await readFile(join(root, "starts"), "utf8")).length > 1));
	expect(await readFile(join(root, "starts"), "utf8")).toBe("x");
}, 15_000);

test("supervisor takeover never kills an unrelated Bun process whose PID is in supervisor.pid", async () => {
	const { home, root, installation } = await createMinimalInstall("aiki-supervisor-foreign-bun-");
	const unrelated = Bun.spawn([process.execPath, "-e", "/* synthetic-private-argument */ await new Promise(() => {});"], {
		env: { HOME: home, PATH: process.env.PATH },
		stdin: "ignore",
		stdout: "ignore",
		stderr: "ignore",
	});
	cleanups.push(async () => {
		if (unrelated.exitCode === null && unrelated.signalCode === null) {
			try { unrelated.kill("SIGKILL"); } catch {}
			await unrelated.exited;
		}
		await rm(home, { recursive: true, force: true });
	});
	await writeFile(join(root, "supervisor.pid"), String(unrelated.pid));

	const attempt = Bun.spawn([
		process.execPath, "-e",
		`import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))}; await superviseInstallation(${JSON.stringify(installation)}, {}, { existingSupervisorGraceMs: 200 });`,
	], {
		env: { HOME: home, PATH: process.env.PATH },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	cleanups.push(async () => {
		if (attempt.exitCode === null && attempt.signalCode === null) {
			attempt.kill("SIGTERM");
			await attempt.exited;
		}
	});
	const [code, stderr] = await Promise.all([attempt.exited, new Response(attempt.stderr).text()]);
	expect(code).not.toBe(0);
	expect(stderr).toContain("does not look like Kemiri");
	expect(stderr).not.toContain("synthetic-private-argument");
	expect(unrelated.exitCode).toBe(null);
	expect(unrelated.signalCode).toBe(null);
}, 15_000);

test("supervisor takeover never kills an unrelated Bun process whose PID is in server.pid", async () => {
	const { home, root, installation } = await createMinimalInstall("aiki-supervisor-foreign-server-");
	const wedged = await spawnInstalledStart(home, root, "await new Promise(() => {});");
	const unrelated = Bun.spawn([process.execPath, "-e", "/* synthetic-private-argument */ await new Promise(() => {});"], {
		env: { HOME: home, PATH: process.env.PATH },
		stdin: "ignore",
		stdout: "ignore",
		stderr: "ignore",
	});
	cleanups.push(async () => {
		for (const proc of [wedged, unrelated]) {
			if (proc.exitCode === null && proc.signalCode === null) {
				try { proc.kill("SIGKILL"); } catch {}
				await proc.exited;
			}
		}
		await rm(home, { recursive: true, force: true });
	});
	await writeFile(join(root, "supervisor.pid"), String(wedged.pid));
	await writeFile(join(root, "server.pid"), String(unrelated.pid));

	const attempt = Bun.spawn([
		process.execPath, "-e",
		`import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))}; await superviseInstallation(${JSON.stringify(installation)}, {}, { existingSupervisorGraceMs: 200 });`,
	], {
		env: { HOME: home, PATH: process.env.PATH },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	cleanups.push(async () => {
		if (attempt.exitCode === null && attempt.signalCode === null) {
			attempt.kill("SIGTERM");
			await attempt.exited;
		}
	});
	const [code, stderr] = await Promise.all([attempt.exited, new Response(attempt.stderr).text()]);
	expect(code).not.toBe(0);
	expect(stderr).toMatch(/server\.pid|Another server is running/);
	expect(stderr).not.toContain("synthetic-private-argument");
	expect(unrelated.exitCode).toBe(null);
	expect(unrelated.signalCode).toBe(null);
}, 15_000);

test("default supervisor grace window does not kill a healthy slow-starting supervisor", async () => {
	const { home, root, data, installation } = await createMinimalInstall("aiki-supervisor-slow-start-", 3_600);
	const first = await spawnInstalledStart(home, root, `import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))}; await superviseInstallation(${JSON.stringify(installation)}, {}, { pollIntervalMs: 50 });`);
	cleanups.push(async () => {
		if (first.exitCode === null && first.signalCode === null) {
			first.kill("SIGTERM");
			await first.exited;
		}
		await rm(home, { recursive: true, force: true });
	});
	await until(() => Bun.file(join(root, "supervisor.pid")).exists());
	await until(() => Bun.file(join(root, "server.pid")).exists());
	const firstServerPid = (await readFile(join(root, "server.pid"), "utf8")).trim();

	// Launch a second supervisor with default existingSupervisorGraceMs while the first is still starting (> 3 s).
	const second = Bun.spawn([
		process.execPath, "-e",
		`import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))}; await superviseInstallation(${JSON.stringify(installation)}, {});`,
	], {
		env: { HOME: home, PATH: process.env.PATH },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	cleanups.push(async () => {
		if (second.exitCode === null && second.signalCode === null) {
			second.kill("SIGTERM");
			await second.exited;
		}
	});
	const [secondCode, secondErr] = await Promise.all([second.exited, new Response(second.stderr).text()]);
	expect(secondCode).not.toBe(0);
	expect(secondErr).toContain("Kemiri's supervisor is already running");
	expect(first.exitCode).toBe(null);
	expect(first.signalCode).toBe(null);
	expect((await readFile(join(root, "server.pid"), "utf8")).trim()).toBe(firstServerPid);
	expect(existsSync(join(data, "auth.sock"))).toBe(true);
}, 20_000);

test("supervisor takeover refuses to kill a healthy supervisor mid self-update", async () => {
	const home = await mkdtemp(join(tmpdir(), "aiki-supervisor-mid-update-"));
	const root = join(home, "install");
	const data = join(root, "data");
	await mkdir(data, { recursive: true });
	const baseline = "v0.1.0-pilot.2";
	const target = "v0.1.0-pilot.3";
	for (const version of [baseline, target]) {
		const dir = join(root, "releases", version);
		await mkdir(dir, { recursive: true });
		await writeFile(join(dir, ".ready"), version);
		await writeFile(join(dir, "entry.ts"), `
import { existsSync, rmSync, writeFileSync } from "node:fs";
const root = process.env.KEMIRI_INSTALL_DIR!;
writeFileSync(root + "/server.pid", String(process.pid));
let server: ReturnType<typeof Bun.serve> | undefined;
process.on("SIGTERM", () => {
	server?.stop(true);
	rmSync(root + "/server.pid", { force: true });
	rmSync(root + "/data/auth.sock", { force: true });
	process.exit(0);
});
while (${JSON.stringify(version === target)} && existsSync(root + "/hold-candidate")) await Bun.sleep(50);
rmSync(root + "/data/auth.sock", { force: true });
server = Bun.serve({
	unix: root + "/data/auth.sock",
	fetch: () => Response.json({ answer: { type: "server.status", status: { updates: { installedVersion: ${JSON.stringify(version)} } } } }),
});
`);
	}
	const launcher = join(home, "kemiri");
	await writeFile(launcher, `#!/bin/sh\nexec '${process.execPath}' "$KEMIRI_INSTALL_DIR/current/entry.ts"\n`, { mode: 0o755 });
	await symlink(`releases/${baseline}`, join(root, "current"));
	const installation = { root, data, config: join(root, "config"), launcher, version: baseline, channel: "pilot" as const };
	await writeFile(join(root, ".aiki-install.json"), JSON.stringify(installation));
	await writeFile(join(root, "hold-candidate"), "1");

	const first = await spawnInstalledStart(home, root, `import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))}; await superviseInstallation(${JSON.stringify(installation)}, {}, { pollIntervalMs: 50, healthCheckTimeoutMs: 10_000 });`);
	cleanups.push(async () => {
		if (first.exitCode === null && first.signalCode === null) {
			first.kill("SIGTERM");
			await first.exited;
		}
		await rm(home, { recursive: true, force: true });
	});
	await until(() => Bun.file(join(root, "server.pid")).exists());
	writeSelfUpdate(root, {
		schemaVersion: 1, enabled: true, disabledReason: null, phase: "restarting",
		attempt: "mid-update-attempt", fromVersion: baseline, toVersion: target,
		notesUrl: "https://example.test/notes", agents: 0, message: "Updating…",
	});
	await until(() => readSelfUpdate(root)?.phase === "checking");

	const second = Bun.spawn([
		process.execPath, "-e",
		`import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))}; await superviseInstallation(${JSON.stringify(installation)}, {}, { existingSupervisorGraceMs: 200 });`,
	], {
		env: { HOME: home, PATH: process.env.PATH },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	cleanups.push(async () => {
		if (second.exitCode === null && second.signalCode === null) {
			second.kill("SIGTERM");
			await second.exited;
		}
	});
	const [secondCode, secondErr] = await Promise.all([second.exited, new Response(second.stderr).text()]);
	expect(secondCode).not.toBe(0);
	expect(secondErr).toContain("Kemiri's supervisor is already running");
	expect(first.exitCode).toBe(null);
	expect(first.signalCode).toBe(null);

	await rm(join(root, "hold-candidate"), { force: true });
	await until(() => readSelfUpdate(root)?.phase === "succeeded");
	expect(first.exitCode).toBe(null);
}, 20_000);

test("takeover never kills a newly respawned service-manager supervisor's slow-starting server child", async () => {
	const { home, root, data, installation } = await createMinimalInstall("aiki-supervisor-respawn-race-", 2_400);
	// Fake wedged supervisor whose SIGTERM handler simulates systemd/launchd immediately respawning a new supervisor
	// whose server takes 2.4s to come up (longer than the old 2s takeover wait).
	const respawnedSupBody = `
import { writeFileSync, rmSync } from "node:fs";
const root = ${JSON.stringify(root)};
writeFileSync(root + "/supervisor.pid", String(process.pid));
const child = Bun.spawn([${JSON.stringify(installation.launcher)}, "start"], {
	env: { HOME: ${JSON.stringify(home)}, PATH: process.env.PATH, KEMIRI_INSTALL_DIR: root, KEMIRI_UPDATE_CHILD: "1" },
	stdin: "ignore", stdout: "ignore", stderr: "ignore",
});
process.on("SIGTERM", () => {
	try { child.kill("SIGTERM"); } catch {}
	rmSync(root + "/supervisor.pid", { force: true });
	process.exit(0);
});
await new Promise(() => {});
`;
	const directRespawnScript = `
import { writeFileSync } from "node:fs";
const root = ${JSON.stringify(root)};
process.on("SIGTERM", () => {
	const nextSup = Bun.spawn([process.execPath, "-e", ${JSON.stringify(respawnedSupBody)}], {
		env: { HOME: ${JSON.stringify(home)}, PATH: process.env.PATH },
		stdin: "ignore", stdout: "ignore", stderr: "ignore",
	});
	writeFileSync(root + "/respawned-supervisor.pid", String(nextSup.pid));
	writeFileSync(root + "/supervisor.pid", String(nextSup.pid));
	process.exit(0);
});
/* kemiri wedged supervisor ${root} */
await new Promise(() => {});
`;
	const wedged = await spawnInstalledStart(home, root, directRespawnScript);
	cleanups.push(async () => {
		if (wedged.exitCode === null && wedged.signalCode === null) {
			try { wedged.kill("SIGKILL"); } catch {}
			await wedged.exited;
		}
		if (await Bun.file(join(root, "respawned-supervisor.pid")).exists()) {
			const pid = Number((await readFile(join(root, "respawned-supervisor.pid"), "utf8")).trim());
			if (Number.isSafeInteger(pid) && pid > 0) {
				try { process.kill(pid, "SIGTERM"); } catch {}
				await Bun.sleep(200);
				try { process.kill(pid, "SIGKILL"); } catch {}
			}
		}
		if (await Bun.file(join(root, "server.pid")).exists()) {
			const pid = Number((await readFile(join(root, "server.pid"), "utf8")).trim());
			if (Number.isSafeInteger(pid) && pid > 0) {
				try { process.kill(pid, "SIGKILL"); } catch {}
			}
		}
		await rm(home, { recursive: true, force: true });
	});
	await writeFile(join(root, "supervisor.pid"), String(wedged.pid));

	const takeover = Bun.spawn([
		process.execPath, "-e",
		`import { superviseInstallation } from ${JSON.stringify(join(import.meta.dir, "installed-supervisor.ts"))}; await superviseInstallation(${JSON.stringify(installation)}, {}, { existingSupervisorGraceMs: 200 });`,
	], {
		env: { HOME: home, PATH: process.env.PATH },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	cleanups.push(async () => {
		if (takeover.exitCode === null && takeover.signalCode === null) {
			takeover.kill("SIGTERM");
			await takeover.exited;
		}
	});

	// Wait for the respawned supervisor to spawn its server child, then wait for takeover to finish.
	await until(() => Bun.file(join(root, "server.pid")).exists());
	const respawnedServerPid = Number((await readFile(join(root, "server.pid"), "utf8")).trim());
	await takeover.exited;

	// The respawned supervisor's server child MUST survive takeover and become healthy!
	await until(async () => {
		try {
			const res = await fetch("http://localhost/", {
				unix: join(data, "auth.sock"),
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ args: ["health-check", JSON.stringify({ type: "server.status", id: "respawn-survived" })] }),
				signal: AbortSignal.timeout(500),
			});
			return res.ok;
		} catch { return false; }
	});
	expect(Number((await readFile(join(root, "server.pid"), "utf8")).trim())).toBe(respawnedServerPid);
}, 20_000);

test("looksLikeKemiriProcess matches only this installation's Kemiri processes and rejects bare bun or foreign paths", () => {
	const installation = {
		root: "/tmp/synthetic-install",
		data: "/tmp/synthetic-install/data",
		config: "/tmp/synthetic-install/config",
		launcher: "/tmp/synthetic-home/.local/bin/kemiri",
		version: "v0.1.0-pilot.8",
	};

	// Positive cases for this installation.
	expect(looksLikeKemiriProcess({ argv: ["/tmp/synthetic-install/current/kemiri", "start"] }, installation)).toBe(true);
	expect(looksLikeKemiriProcess({ argv: ["/tmp/synthetic-install/runtime/bun-1.4.4/bin/bun", "/tmp/synthetic-install/current/scripts/aiki.ts", "start"] }, installation)).toBe(true);
	expect(looksLikeKemiriProcess({ argv: ["/bin/sh", "/tmp/synthetic-home/.local/bin/kemiri", "start"] }, installation)).toBe(true);
	expect(looksLikeKemiriProcess({ argv: [process.execPath, "/tmp/synthetic-install/current/scripts/aiki.ts", "start"] }, installation)).toBe(true);
	expect(looksLikeKemiriProcess("/tmp/synthetic-install/releases/v0.1.0/kemiri start", installation)).toBe(true);
	expect(looksLikeKemiriProcess("/tmp/with spaces/current/kemiri start", { ...installation, root: "/tmp/with spaces" })).toBe(true);

	for (const argv of [
		[installation.root + "/tools/bin/zellij", "start"],
		[installation.root + "/current/kemiri", "auth", "status"],
		["bun", "-e", `/* ${installation.root} */ await Bun.sleep(200)`],
		["bun", "other.ts", installation.root + "/current/scripts/aiki.ts", "start"],
		["sh", "-c", `${installation.launcher} start`],
		["bun", "scripts/aiki.ts", "start"],
	]) {
		expect(looksLikeKemiriProcess({ argv, env: { KEMIRI_INSTALL_DIR: installation.root } }, installation)).toBe(false);
		expect(looksLikeKemiriProcess(argv.join(" "), installation)).toBe(false);
	}

	const server = { argv: [installation.root + "/current/kemiri", "start"], env: { KEMIRI_INSTALL_DIR: installation.root, KEMIRI_UPDATE_CHILD: "1" } };
	expect(looksLikeKemiriProcess(server, installation, "server")).toBe(true);
	expect(looksLikeKemiriProcess(server, installation, "supervisor")).toBe(false);
	expect(looksLikeKemiriProcess({ ...server, env: { KEMIRI_INSTALL_DIR: installation.root } }, installation, "server")).toBe(false);

	// Negative cases: unrelated Bun processes, sibling prefixes, other installations, or non-runtime tools.
	expect(looksLikeKemiriProcess({ argv: ["bun", "run", "dev"] }, installation)).toBe(false);
	expect(looksLikeKemiriProcess({ argv: [process.execPath, "-e", "await new Promise(() => {})"] }, installation)).toBe(false);
	expect(looksLikeKemiriProcess({ argv: ["/tmp/synthetic-install-other/current/kemiri", "start"] }, installation)).toBe(false);
	expect(looksLikeKemiriProcess({ argv: [process.execPath, "/tmp/synthetic-install-other/current/scripts/aiki.ts", "start"] }, installation)).toBe(false);
	expect(looksLikeKemiriProcess({ argv: ["tail", "-f", "/tmp/synthetic-install/service.log"] }, installation)).toBe(false);
	expect(looksLikeKemiriProcess({ argv: ["grep", "kemiri", "notes.txt"] }, installation)).toBe(false);
	expect(looksLikeKemiriProcess({ argv: ["bun", "scripts/aiki.ts", "start"], env: { KEMIRI_INSTALL_DIR: "/tmp/other-install" } }, installation)).toBe(false);
	expect(looksLikeKemiriProcess(undefined, installation)).toBe(false);
});
