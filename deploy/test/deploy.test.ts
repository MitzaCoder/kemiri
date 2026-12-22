/**
 * The deploy's scripts, against temporary directories and a stand-in backend (deploy/test/fake-backend.ts). Nothing here
 * touches a real service, a real port or ~/.local/share/aiki-deploy: `systemctl`, `journalctl` and `ssh` are
 * stubs on PATH, HOME is a temporary directory, and `bun install` is stubbed out.
 */
import "./clean-env.ts";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DRAIN_FEATURES, type FakeBackend, type FakeRelease, startFakeBackend } from "./fake-backend.ts";

const BUN = process.execPath;
const DEPLOY_DIR = join(import.meta.dir, "..");
const HEALTH_CHECK = join(DEPLOY_DIR, "health-check.ts");
const BACKEND = join(DEPLOY_DIR, "backend.sh");
const DEPLOY = join(DEPLOY_DIR, "deploy.sh");
const VAPID_KEY = join(DEPLOY_DIR, "vapid-key.sh");
const VM_ONLY_TARGETS = JSON.stringify({
	targets: [{ name: "vm", label: "VM", ssh: "user@vm.example.test", tailnet: "vm.example.test", unit: "user" }],
});
const SAFE_CGROUP = "0::/user.slice/user-1000.slice/session-3.scope";

const backends: FakeBackend[] = [];
const machines: Machine[] = [];
const temporaryDirectories: string[] = [];

afterEach(async () => {
	try {
		for (const backend of backends.splice(0)) backend.stop();
		for (const machine of machines.splice(0)) expect(existsSync(join(machine.dir, "network-attempted"))).toBe(false);
	} finally {
		await Promise.all(temporaryDirectories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
	}
});

function temporaryDirectory(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	temporaryDirectories.push(dir);
	return dir;
}

function startBackend(overrides: Parameters<typeof startFakeBackend>[0] = {}): FakeBackend {
	const backend = startFakeBackend(overrides);
	backends.push(backend);
	return backend;
}

type Run = { code: number; stdout: string; stderr: string };

/** Asynchronous on purpose: the stand-in backend runs in this process, so blocking here would stop it answering. */
async function run(cmd: string[], env: Record<string, string | undefined> = {}): Promise<Run> {
	const child = Bun.spawn({ cmd, env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" });
	const [code, stdout, stderr] = await Promise.all([
		child.exited,
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
	]);
	return { code, stdout, stderr };
}

async function healthCheck(backend: FakeBackend, args: string[] = []): Promise<Run> {
	return run([BUN, "run", HEALTH_CHECK, backend.url, ...args]);
}

/** A path in a fresh temporary directory, for the recorded open projects. */
function temporaryFile(name: string): string {
	return join(temporaryDirectory("aiki-deploy-projects."), name);
}

const COMMIT = "0f1e2d3c4b5a69788796a5b4c3d2e1f009182736";
const OTHER_COMMIT = "1231234890abcdef1231234890abcdef12312348";

function release(commit: string, name = "20261030T120000Z-0f1e2d3"): FakeRelease {
	return { name, commit, description: "feat(deploy): a release", deployedAt: "2026-10-30T12:00:00.000Z" };
}

function readJson<T>(path: string): T {
	return JSON.parse(readFileSync(path, "utf8")) as T;
}

describe("health-check", () => {
	test("health and pre-restart drain accept an arbitrary previous server name", async () => {
		const backend = startBackend({ serverName: "previous-installation", features: DRAIN_FEATURES });
		const health = await healthCheck(backend);
		expect(health.code).toBe(0);
		const drain = await healthCheck(backend, ["--wait-idle", "--idle-timeout-ms=500"]);
		expect(drain.code).toBe(0);
		expect(backend.requests.some((request) => request.type === "server.drain")).toBe(true);
	});
	test("answers the hello of a server without a status", async () => {
		const backend = startBackend({ features: ["projects", "conversation"] });
		const result = await healthCheck(backend);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("answers: aiki 0.1.0");
	});

	test("deep-checks the running commit and pages every open project", async () => {
		const backend = startBackend({
			release: release(COMMIT),
			projects: [
				{ id: "open-project", state: "open" },
				{ id: "closed-project", state: "closed" },
			],
		});
		const result = await healthCheck(backend, ["--deep", `--expect-commit=${COMMIT}`]);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("release 20261030T120000Z-0f1e2d3");
		expect(result.stdout).toContain("1 open project(s) paged");
		const paged = backend.requests.filter((request) => request.type === "conversation.page");
		expect(paged.map((request) => request.fields.projectId)).toEqual(["open-project"]);
	});

	test("accepts a project that is busy erasing deleted data", async () => {
		const backend = startBackend({ release: release(COMMIT), projects: [{ id: "open-project", state: "open" }], busyPageFor: ["open-project"] });
		const result = await healthCheck(backend, ["--deep", `--expect-commit=${COMMIT}`]);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("open-project is being cleaned up");
	});

	test("fails when the server runs another commit", async () => {
		const backend = startBackend({ release: release(OTHER_COMMIT) });
		const result = await healthCheck(backend, ["--deep", `--expect-commit=${COMMIT}`, "--timeout-ms=1000"]);
		expect(result.code).toBe(1);
		expect(result.stderr).toContain("expected 0f1e2d3c4b5a");
	});

	test("fails when the server reports no release", async () => {
		const backend = startBackend({ release: null });
		const result = await healthCheck(backend, ["--deep", `--expect-commit=${COMMIT}`, "--timeout-ms=1000"]);
		expect(result.code).toBe(1);
		expect(result.stderr).toContain("reports no release");
	});

	test("skips the release check on a server without the feature, and still pages projects", async () => {
		const backend = startBackend({
			features: ["projects", "conversation"],
			deployRoot: null,
			projects: [{ id: "open-project", state: "open" }],
		});
		const result = await healthCheck(backend, ["--deep", `--expect-commit=${COMMIT}`]);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("no server-status feature");
		expect(result.stdout).toContain("1 open project(s) paged");
		expect(backend.requests.some((request) => request.type === "server.status")).toBe(false);
	});

	test("treats a listed but unanswered status as a missing feature", async () => {
		const backend = startBackend({ answerStatus: false, busy: { conversations: 1, workers: 0 } });
		const deep = await healthCheck(backend, ["--deep", `--expect-commit=${COMMIT}`]);
		expect(deep.code).toBe(0);
		expect(deep.stdout).toContain("no working server-status feature");
		const idle = await healthCheck(backend, ["--wait-idle"]);
		expect(idle.code).toBe(0);
		expect(idle.stdout).toContain("lists but does not answer server-status");
	});

	test("records the projects open before a restart and pages those afterwards", async () => {
		const backend = startBackend({
			release: release(COMMIT),
			projects: [
				{ id: "open-project", state: "open" },
				{ id: "closed-project", state: "closed" },
			],
			failPageFor: ["closed-project"],
		});
		const file = temporaryFile("open-projects");

		const recorded = await healthCheck(backend, [`--record-open-projects=${file}`]);
		expect(recorded.code).toBe(0);
		expect(recorded.stdout).toContain("1 project(s) open before the restart");
		expect(readFileSync(file, "utf8")).toBe("open-project\n");

		// Projects open lazily: after a restart the list reports none open, and only the recorded one is paged.
		backend.state.projects = [
			{ id: "open-project", state: "closed" },
			{ id: "closed-project", state: "closed" },
		];
		const deep = await healthCheck(backend, ["--deep", `--open-projects=${file}`, `--expect-commit=${COMMIT}`]);
		expect(deep.code).toBe(0);
		expect(deep.stdout).toContain("paged the 1 project(s) that were open before the restart");
		expect(
			backend.requests
				.filter((request) => request.type === "conversation.page")
				.map((request) => request.fields.projectId),
		).toEqual(["open-project"]);
	});

	test("fails when a project that was open before the restart does not page", async () => {
		const backend = startBackend({
			release: release(COMMIT),
			projects: [{ id: "open-project", state: "open" }],
			failPageFor: ["open-project"],
		});
		const file = temporaryFile("open-projects");
		writeFileSync(file, "open-project\n");

		const deep = await healthCheck(backend, ["--deep", `--open-projects=${file}`, "--timeout-ms=1000"]);
		expect(deep.code).toBe(1);
		expect(deep.stderr).toContain("open-project cannot be paged");
	});

	test("records nothing when the server does not answer, and checks nothing then", async () => {
		const backend = startBackend();
		const url = backend.url;
		backend.stop();
		backends.length = 0;
		const file = temporaryFile("open-projects");

		const recorded = await run([BUN, "run", HEALTH_CHECK, url, `--record-open-projects=${file}`]);
		expect(recorded.code).toBe(0);
		expect(recorded.stdout).toContain("checking none after it");
		expect(readFileSync(file, "utf8")).toBe("");
	});

	test("says so when no project was open before the restart", async () => {
		const backend = startBackend({ release: release(COMMIT) });
		const file = temporaryFile("open-projects");
		writeFileSync(file, "");

		const deep = await healthCheck(backend, ["--deep", `--open-projects=${file}`]);
		expect(deep.code).toBe(0);
		expect(deep.stdout).toContain("no project was open before the restart");
	});

	test("fails when a project's transcript cannot be paged", async () => {
		const backend = startBackend({
			release: release(COMMIT),
			projects: [{ id: "broken", state: "open" }],
			failPageFor: ["broken"],
		});
		const result = await healthCheck(backend, ["--deep", "--timeout-ms=1000"]);
		expect(result.code).toBe(1);
		expect(result.stderr).toContain("broken cannot be paged");
	});

	test("waits for busy work to finish before saying it is idle", async () => {
		const backend = startBackend({
			release: release(COMMIT),
			busy: { conversations: 1, workers: 0 },
			busyFor: 1,
		});
		const result = await healthCheck(backend, ["--wait-idle", "--idle-timeout-ms=5000", "--idle-poll-ms=50"]);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("is idle: nothing is running");
		expect(result.stderr).toContain("is not idle (1 conversation(s) and 0 worker(s) running)");
		expect(backend.requests.filter((request) => request.type === "server.status").length).toBeGreaterThanOrEqual(2);
	});

	test("gives up at the timeout and says it restarts anyway", async () => {
		const backend = startBackend({ release: release(COMMIT), busy: { conversations: 0, workers: 2 } });
		const result = await healthCheck(backend, ["--wait-idle", "--idle-timeout-ms=200", "--idle-poll-ms=50"]);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("still busy after 0s (0 conversation(s) and 2 worker(s) running); restarting anyway");
	});

	test("does not wait for a server that is down", async () => {
		const backend = startBackend();
		const url = backend.url;
		backend.stop();
		backends.length = 0;
		const result = await run([BUN, "run", HEALTH_CHECK, url, "--wait-idle", "--idle-timeout-ms=1000"]);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("does not answer");
		expect(result.stdout).toContain("not waiting for it to be idle");
	});

	test("does not wait for a server without the feature", async () => {
		const backend = startBackend({ features: ["projects"], busy: { conversations: 1, workers: 0 } });
		const result = await healthCheck(backend, ["--wait-idle"]);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("has no server-status feature");
		expect(backend.requests.map((request) => request.type)).toEqual(["hello"]);
	});

	test("drains a server that can, and waits only for its executing tool calls", async () => {
		// Conversations and workers keep running; only the two executing tool calls matter, and they finish.
		const backend = startBackend({
			features: DRAIN_FEATURES,
			busy: { conversations: 1, workers: 3 },
			toolCalls: 2,
			toolCallsFor: 2,
		});
		const result = await healthCheck(backend, ["--wait-idle", "--idle-timeout-ms=5000", "--idle-poll-ms=50"]);
		expect(result.code).toBe(0);
		expect(result.stderr).toContain("is draining (2 tool call(s) executing, new ones held)");
		expect(result.stdout).toContain("is drained: no tool call is executing and new ones wait, safe to restart");
		// Every poll asks for the drain again, which keeps it going; nothing asks whether the server is idle.
		const types = backend.requests.map((request) => request.type);
		expect(types.filter((type) => type === "server.drain").length).toBe(3);
		expect(types).not.toContain("server.status");
	});

	test("restarts anyway when tool calls keep executing past the timeout", async () => {
		const backend = startBackend({ features: DRAIN_FEATURES, toolCalls: 1 });
		const result = await healthCheck(backend, ["--wait-idle", "--idle-timeout-ms=200", "--idle-poll-ms=50"]);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("still busy after 0s (1 tool call(s) executing, new ones held); restarting anyway");
	});

	test("waits for idle on a server that lists drain but does not answer it", async () => {
		const backend = startBackend({
			features: DRAIN_FEATURES,
			answerDrain: false,
			busy: { conversations: 1, workers: 0 },
			busyFor: 1,
		});
		const result = await healthCheck(backend, ["--wait-idle", "--idle-timeout-ms=5000", "--idle-poll-ms=50"]);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("is idle: nothing is running, safe to restart");
		// Asked once, then never again.
		expect(backend.requests.filter((request) => request.type === "server.drain").length).toBe(1);
	});

	test("rejects an option it does not know", async () => {
		const backend = startBackend();
		const result = await healthCheck(backend, ["--nonsense"]);
		expect(result.code).not.toBe(0);
		expect(result.stderr).toContain("unknown option --nonsense");
	});
});

/** A temporary machine: HOME, the deploy root under it and the stubs backend.sh calls. */
type Machine = {
	dir: string;
	home: string;
	root: string;
	bin: string;
	restartsFile: string;
	eventsFile: string;
	cgroupFile: string;
};

function writeScript(path: string, body: string): void {
	writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
	chmodSync(path, 0o755);
}

/** User-mode backend.sh checks this exact private path before downloading the optional terminal binary. */
function installTerminalStub(home: string): void {
	const bin = join(home, ".local", "bin");
	mkdirSync(bin, { recursive: true });
	writeScript(join(bin, "zellij"), 'printf "zellij %s\\n" "$DEPLOY_ZELLIJ_VERSION"');
}

function makeMachine(): Machine {
	const dir = temporaryDirectory("aiki-deploy-test.");
	const home = join(dir, "home");
	const root = join(home, ".local", "share", "aiki-deploy");
	const bin = join(dir, "bin");
	mkdirSync(bin, { recursive: true });

	// `restart` is the moment a real deploy would take the server down; a user unit's restart is marked " user".
	writeScript(
		join(bin, "systemctl"),
		[
			'scope=""',
			'if [[ ${1:-} == --user ]]; then scope=" user"; shift; fi',
			"case ${1:-} in",
			'show) if [[ $* == *--property=User* ]]; then printf "%s\\n" "${STUB_SERVICE_USER:-$(id -un)}"; fi ;;',
			'restart) printf "restart%s\\n" "$scope" >> "$STUB_RESTARTS"; if [[ -n ${STUB_EVENTS:-} ]]; then printf "restart\\n" >> "$STUB_EVENTS"; fi ;;',
			"esac",
			"exit 0",
		].join("\n"),
	);
	writeScript(join(bin, "journalctl"), "exit 0");
	// No downloader in these deploy-control tests may reach the network, including optional zellij provisioning.
	writeScript(join(bin, "curl"), `touch ${JSON.stringify(join(dir, "network-attempted"))}; exit 99`);
	installTerminalStub(home);
	// Dependency installation is exercised elsewhere.
	const bun = join(bin, "bun");
	writeScript(bun, `if [[ \${1:-} == install ]]; then exit 0; fi\nexec ${BUN} "$@"`);

	const restartsFile = join(dir, "restarts");
	writeFileSync(restartsFile, "");
	const eventsFile = join(dir, "events");
	writeFileSync(eventsFile, "");
	const cgroupFile = join(dir, "cgroup");
	writeFileSync(cgroupFile, `${SAFE_CGROUP}\n`);

	const machine = { dir, home, root, bin, restartsFile, eventsFile, cgroupFile };
	machines.push(machine);
	return machine;
}

function backendEnvironment(machine: Machine, port: number): Record<string, string> {
	return {
		HOME: machine.home,
		PATH: `${machine.bin}:${process.env.PATH ?? ""}`,
		BUN: join(machine.bin, "bun"),
		KEMIRI_PORT: String(port),
		DEPLOY_ZELLIJ_VERSION: "test",
		DEPLOY_IDLE_POLL_SECONDS: "1",
		DEPLOY_IDLE_TIMEOUT_SECONDS: "5",
		DEPLOY_HEALTH_TIMEOUT_MS: "1500",
		DEPLOY_CGROUP_FILE: machine.cgroupFile,
		STUB_RESTARTS: machine.restartsFile,
		STUB_EVENTS: machine.eventsFile,
	};
}

function port(backend: FakeBackend): number {
	return Number(new URL(backend.url).port);
}

function prepareIncoming(machine: Machine, name: string): void {
	const incoming = join(machine.root, "incoming", name);
	mkdirSync(incoming, { recursive: true });
	writeFileSync(join(incoming, "package.json"), '{ "name": "release", "private": true }\n');
}

async function deployBackend(
	machine: Machine,
	backend: FakeBackend,
	name: string,
	commit: string,
	subject: string,
): Promise<Run> {
	prepareIncoming(machine, name);
	return run(["bash", BACKEND, "system", "release", name, commit, subject], backendEnvironment(machine, port(backend)));
}

describe("backend.sh", () => {
	function authMode(machine: Machine, mode: string) {
		const data = join(machine.dir, "data");
		mkdirSync(data, { recursive: true });
		const db = new Database(join(data, "auth.sqlite"), { create: true });
		db.exec("CREATE TABLE auth (id INTEGER PRIMARY KEY, state TEXT)");
		db.query("INSERT INTO auth VALUES(1, ?)").run(JSON.stringify({ mode }));
		db.close();
		return data;
	}

	test("required mode refuses manual rollback to pre-auth releases before switching or restarting", async () => {
		const machine = makeMachine();
		const backend = startBackend({ deployRoot: machine.root });
		const current = "20261101T120000Z-current", target = "20261001T120000Z-old";
		for (const name of [current, target]) {
			const dir = join(machine.root, "releases", name);
			mkdirSync(dir, { recursive: true });
			writeFileSync(join(dir, "RELEASE.json"), JSON.stringify(release(COMMIT, name)));
		}
		const linked = Bun.spawnSync(["ln", "-s", `releases/${current}`, join(machine.root, "current")]);
		expect(linked.exitCode).toBe(0);
		const env = { ...backendEnvironment(machine, port(backend)), KEMIRI_DATA_DIR: authMode(machine, "required") };
		const refused = await run(["bash", BACKEND, "system", "rollback"], env);
		expect(refused.code).toBe(1);
		expect(refused.stdout).toContain("required device sign-in: refusing release");
		expect(readFileSync(join(machine.root, "current/RELEASE.json"), "utf8")).toContain(current);
		expect(readFileSync(machine.restartsFile, "utf8")).toBe("");
		expect(readJson<{ state: string; message: string }>(join(machine.root, "deploy-status.json"))).toMatchObject({ state: "failed", message: expect.stringContaining("rollback") });
		writeFileSync(join(machine.root, "releases", target, "RELEASE.json"), JSON.stringify({ ...release(COMMIT, target), supportsDeviceAuth: true }));
		const accepted = await run(["bash", BACKEND, "system", "rollback", target], env);
		expect(accepted.code).toBe(0);
		expect(readFileSync(machine.restartsFile, "utf8").trim().split("\n")).toHaveLength(1);
	});

	test("required mode refuses automatic pre-auth rollback after a failed new release", async () => {
		const machine = makeMachine();
		const backend = startBackend({ deployRoot: machine.root });
		const previous = "20261001T120000Z-old", next = "20261101T120000Z-new";
		mkdirSync(join(machine.root, "releases", previous), { recursive: true });
		writeFileSync(join(machine.root, "releases", previous, "RELEASE.json"), JSON.stringify(release(COMMIT, previous)));
		expect(Bun.spawnSync(["ln", "-s", `releases/${previous}`, join(machine.root, "current")]).exitCode).toBe(0);
		prepareIncoming(machine, next);
		const source = join(machine.root, "incoming", next, "packages/server/src");
		mkdirSync(source, { recursive: true });
		writeFileSync(join(source, "device-auth.ts"), "// Synthetic auth implementation marker\n");
		writeFileSync(join(source, "server.ts"), "const auth = new DeviceAuth(dataDir);\n");
		// The new process reports the wrong commit. Only that process may be restarted, never the old one.
		backend.state.release = release(OTHER_COMMIT);
		backend.state.deployRoot = null;
		const result = await run(["bash", BACKEND, "system", "release", next, COMMIT, "test"], {
			...backendEnvironment(machine, port(backend)), KEMIRI_DATA_DIR: authMode(machine, "required"),
		});
		expect(result.code).toBe(1);
		expect(result.stdout).toContain(`REFUSING release ${previous}`);
		expect(readFileSync(machine.restartsFile, "utf8").trim().split("\n")).toHaveLength(1);
		expect(readJson<{ supportsDeviceAuth: boolean }>(join(machine.root, "current/RELEASE.json")).supportsDeviceAuth).toBe(true);
		expect(readJson<{ state: string; message: string }>(join(machine.root, "deploy-status.json"))).toMatchObject({ state: "failed", message: expect.stringContaining("rollback to") });
	});

	test("runs guard, drain, record and deep checks as a different system service user without changing socket permissions", async () => {
		const machine = makeMachine();
		const backend = startBackend({ deployRoot: machine.root, projects: [{ id: "open-project", state: "open" }] });
		const sudoLog = join(machine.dir, "sudo.log");
		writeScript(join(machine.bin, "sudo"), [
			'printf "%s\\n" "$*" >> "$STUB_SUDO_LOG"',
			'[[ $1 == -n && $2 == -H && $3 == -u && $4 == check-owner && $5 == -- ]] || exit 90',
			'shift 5; exec "$@"',
		].join("\n"));
		prepareIncoming(machine, "new");
		const result = await run(["bash", BACKEND, "system", "release", "new", COMMIT, "test"], {
			...backendEnvironment(machine, port(backend)), STUB_SERVICE_USER: "check-owner", STUB_SUDO_LOG: sudoLog,
		});
		expect(result.code).toBe(0);
		const invocations = readFileSync(sudoLog, "utf8");
		for (const option of ["--check-release=", "--wait-idle", "--record-open-projects=-", "--deep"]) expect(invocations).toContain(option);
		expect(readFileSync(join(machine.root, ".open-projects"), "utf8")).toBe("open-project\n");
	});

	test("preserves an explicitly configured root and service, including its cgroup safety guard", async () => {
		const machine = makeMachine();
		machine.root = join(machine.dir, "previous-installation");
		prepareIncoming(machine, "renamed");
		const backend = startBackend({ deployRoot: machine.root });
		const env = { ...backendEnvironment(machine, port(backend)), DEPLOY_BACKEND_ROOT: machine.root, DEPLOY_BACKEND_SERVICE: "previous-worker.service" };
		const result = await run(["bash", BACKEND, "system", "release", "renamed", COMMIT, "feat: renamed"], env);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("restarting previous-worker.service");
		expect(readJson<{ commit: string }>(join(machine.root, "current/RELEASE.json")).commit).toBe(COMMIT);
		writeFileSync(machine.cgroupFile, "0::/system.slice/previous-worker.service\n");
		const guarded = await run(["bash", BACKEND, "system", "release", "guarded", COMMIT, "feat: guard"], env);
		expect(guarded.code).toBe(2);
		expect(guarded.stdout).toContain("REFUSING");
	});
	test.each([false, true])("writes RELEASE.json, waits for idle, then records an ok deploy (bad date format: %s)", async (badDateFormat) => {
		const machine = makeMachine();
		if (badDateFormat) {
			// Reproduce a different date implementation ignoring the requested millisecond width. Request ordering
			// must not compare these shell timestamps with Date.now(), nor depend on clock precision or adjustments.
			const date = Bun.which("date")!;
			writeScript(join(machine.bin, "date"), `if [[ $1 == +%s%3N ]]; then printf '999999999999999999\\n'; else exec ${JSON.stringify(date)} "$@"; fi`);
		}
		// The stand-in backend reports the release `current` points at, like a real one reading its own RELEASE.json.
		const backend = startBackend({ deployRoot: machine.root, eventsFile: machine.eventsFile, busyFor: 1, busy: { conversations: 1, workers: 0 } });
		backend.state.projects = [{ id: "open-project", state: "open" }];

		const name = "20261030T120000Z-0f1e2d3";
		const subject = 'feat(deploy): restart only when idle and check "conversations"';
		const result = await deployBackend(machine, backend, name, COMMIT, subject);

		expect(result.stderr).toBe("");
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("is not idle");
		expect(result.stdout).toContain("is idle: nothing is running, safe to restart");
		expect(result.stdout).toContain("healthy:");

		const written = readJson<FakeRelease>(join(machine.root, "releases", name, "RELEASE.json"));
		expect(written).toMatchObject({ name, commit: COMMIT, description: subject });
		expect(Number.isNaN(Date.parse(written.deployedAt))).toBe(false);

		expect(readFileSync(join(machine.root, "current", "RELEASE.json"), "utf8")).toContain(name);
		const status = readJson<{ state: string; commit: string; description: string; message: string | null }>(
			join(machine.root, "deploy-status.json"),
		);
		expect(status).toMatchObject({ state: "ok", commit: COMMIT, description: subject, message: null });

		// The restart happens once, after at least one "busy" answer and one "idle" answer, and the deep check follows it.
		expect(readFileSync(machine.restartsFile, "utf8").trim().split("\n")).toHaveLength(1);
		const events = readFileSync(machine.eventsFile, "utf8").trim().split("\n");
		const restart = events.indexOf("restart");
		expect(restart).toBeGreaterThanOrEqual(0);
		expect(events.lastIndexOf("restart")).toBe(restart);
		expect(events.slice(0, restart).filter((type) => type === "server.status").length).toBeGreaterThanOrEqual(2);
		expect(events.slice(restart + 1)).toContain("projects.list");
		expect(events.slice(restart + 1)).toContain("conversation.page");
	});

	test("drains the backend and restarts once no tool call executes, with conversations still running", async () => {
		const machine = makeMachine();
		const backend = startBackend({
			deployRoot: machine.root,
			eventsFile: machine.eventsFile,
			features: DRAIN_FEATURES,
			busy: { conversations: 2, workers: 4 },
			toolCalls: 1,
			toolCallsFor: 1,
		});

		const result = await deployBackend(machine, backend, "20261030T150000Z-0f1e2d3", COMMIT, "feat: drain");

		expect(result.code).toBe(0);
		expect(result.stdout).toContain("idle: " + backend.url + " is drained");
		expect(readFileSync(machine.restartsFile, "utf8").trim().split("\n")).toHaveLength(1);
		const events = readFileSync(machine.eventsFile, "utf8").trim().split("\n");
		const restart = events.indexOf("restart");
		expect(restart).toBeGreaterThanOrEqual(0);
		expect(events.filter((type) => type === "server.drain")).toHaveLength(2);
		expect(events.lastIndexOf("server.drain")).toBeLessThan(restart);
	});

	test("checks the conversations that were open before the restart", async () => {
		const machine = makeMachine();
		// One open project, and a list that reports everything closed after the first answer: after the restart nothing
		// is open yet, exactly like a real backend, so the deep check must page what was recorded before it.
		const backend = startBackend({
			deployRoot: machine.root,
			projects: [{ id: "open-project", state: "open" }],
			openFor: 1,
		});

		const result = await deployBackend(machine, backend, "20261030Laptop0000Z-0f1e2d3", COMMIT, "feat: lazy projects");

		expect(result.code).toBe(0);
		expect(result.stdout).toContain("open before restart:");
		expect(result.stdout).toContain("1 project(s) open before the restart");
		expect(result.stdout).toContain("paged the 1 project(s) that were open before the restart");
		expect(readFileSync(join(machine.root, ".open-projects"), "utf8")).toBe("open-project\n");
		expect(
			backend.requests
				.filter((request) => request.type === "conversation.page")
				.map((request) => request.fields.projectId),
		).toEqual(["open-project"]);
	});

	test("rolls back when the new release does not run its commit", async () => {
		const machine = makeMachine();
		const backend = startBackend({ deployRoot: machine.root, busyFor: null });

		const first = "20261030T120000Z-0f1e2d3";
		const firstResult = await deployBackend(machine, backend, first, COMMIT, "feat: first");
		expect(firstResult.code).toBe(0);

		// From here the server keeps answering for the first release, whatever `current` says: the deploy must notice.
		const lies = join(machine.dir, "running.json");
		writeFileSync(lies, JSON.stringify(release(COMMIT, "20261030T110000Z-0f1e2d3")));
		backend.state.releaseFromFile = lies;

		const second = "20261030T130000Z-1231234";
		const secondResult = await deployBackend(machine, backend, second, OTHER_COMMIT, "fix: second");
		expect(secondResult.code).toBe(1);
		expect(secondResult.stdout).toContain(`rolling back to ${first}`);
		expect(secondResult.stdout).toContain(`rolled back to ${first}`);

		const status = readJson<{ state: string; commit: string; message: string }>(
			join(machine.root, "deploy-status.json"),
		);
		expect(status.state).toBe("rolled_back");
		expect(status.commit).toBe(OTHER_COMMIT);
		expect(status.message).toContain(second);

		// The new release stays for inspection; `current` points at the one that works.
		expect(existsSync(join(machine.root, "releases", second, "RELEASE.json"))).toBe(true);
		expect(readFileSync(join(machine.root, "current", "RELEASE.json"), "utf8")).toContain(first);
	});

	test("refuses to run from inside the server's own cgroup", async () => {
		const machine = makeMachine();
		writeFileSync(
			machine.cgroupFile,
			"0::/user.slice/user-1000.slice/user@1000.service/app.slice/aiki.service\n",
		);
		const backend = startBackend({ deployRoot: machine.root });

		const result = await deployBackend(machine, backend, "20261030T120000Z-0f1e2d3", COMMIT, "feat: refused");

		expect(result.code).toBe(2);
		expect(result.stdout).toContain("REFUSING to deploy from inside the aiki server's cgroup");
		expect(result.stdout).toContain("Move the main bookmark instead");
		expect(existsSync(join(machine.root, "releases"))).toBe(false);
		expect(backend.requests.length).toBe(0);
	});
	/** Start a release whose output is read for one chunk and then dropped, like an ssh connection that breaks. */
	async function releaseWithDroppedOutput(survive: boolean): Promise<{ code: number; machine: Machine }> {
		const machine = makeMachine();
		// Busy for a while, so the script still has output to write after the connection is gone.
		const backend = startBackend({ deployRoot: machine.root, busyFor: 3, busy: { conversations: 1, workers: 0 } });
		prepareIncoming(machine, "20261030T160000Z-0f1e2d3");
		const child = Bun.spawn({
			cmd: ["bash", BACKEND, "system", "release", "20261030T160000Z-0f1e2d3", COMMIT, "feat: dropped"],
			env: { ...process.env, ...backendEnvironment(machine, port(backend)), ...(survive ? { DEPLOY_SURVIVE_DISCONNECT: "1" } : {}) },
			stdout: "pipe",
			stderr: "pipe",
		});
		const reader = child.stdout.getReader();
		await reader.read();
		await reader.cancel();
		const code = await child.exited;
		return { code, machine };
	}

	test("with DEPLOY_SURVIVE_DISCONNECT a dropped connection cannot stop it before the health check", async () => {
		const { code, machine } = await releaseWithDroppedOutput(true);
		expect(code).toBe(0);
		expect(readJson<{ state: string; commit: string }>(join(machine.root, "deploy-status.json"))).toMatchObject({ state: "ok", commit: COMMIT });
		expect(readFileSync(join(machine.root, "last-deploy.log"), "utf8")).toContain("healthy:");
		expect(readFileSync(machine.restartsFile, "utf8").trim().split("\n")).toHaveLength(1);
	});

	test("without it the same drop kills the script after current moved, which is why the laptop gets the option", async () => {
		const { code, machine } = await releaseWithDroppedOutput(false);
		expect(code).not.toBe(0);
		expect(existsSync(join(machine.root, "deploy-status.json"))).toBe(false);
		expect(existsSync(join(machine.root, "current"))).toBe(true);
	});

	test("a second run waits out one that is still going", async () => {
		const machine = makeMachine();
		const backend = startBackend({ deployRoot: machine.root });
		mkdirSync(machine.root, { recursive: true });
		const holder = Bun.spawn(["flock", join(machine.root, ".backend.lock"), "sleep", "20"]);
		await Bun.sleep(300);
		try {
			prepareIncoming(machine, "20261030T170000Z-0f1e2d3");
			const result = await run(["bash", BACKEND, "system", "release", "20261030T170000Z-0f1e2d3", COMMIT, "feat: second"], {
				...backendEnvironment(machine, port(backend)),
				DEPLOY_SURVIVE_DISCONNECT: "1",
			});
			expect(result.code).toBe(75);
			expect(result.stdout).toContain("another backend.sh is still running here");
			expect(existsSync(join(machine.root, "current"))).toBe(false);
		} finally {
			holder.kill();
		}
	});
});

describe("deploy.sh", () => {
	/** A throwaway repository with this deploy/ in it, so `git archive` has a commit to materialise. */
	async function makeRepository(): Promise<{ dir: string; sha: string }> {
		const dir = temporaryDirectory("aiki-deploy-repo.");
		cpSync(DEPLOY_DIR, join(dir, "deploy"), { recursive: true, filter: (source) => source !== join(DEPLOY_DIR, "local") });
		writeFileSync(join(dir, "package.json"), '{ "name": "aiki", "private": true }\n');
		const git = async (...args: string[]): Promise<void> => {
			const result = await run(["git", "-C", dir, ...args]);
			expect(result.code).toBe(0);
		};
		await git("init", "--quiet");
		await git("add", ".");
		await git("-c", "user.name=Deploy Test", "-c", "user.email=deploy@example.test", "commit", "--quiet", "-m", "feat: a commit");
		const sha = (await run(["git", "-C", dir, "rev-parse", "HEAD"])).stdout.trim();
		return { dir, sha };
	}

	/** ssh for the VM: run the command locally, with a HOME of its own so its files are easy to find. */
	function addSshStub(machine: Machine): string {
		const vmHome = join(machine.dir, "vm-home");
		installTerminalStub(vmHome);
		writeScript(join(machine.bin, "ssh"), 'printf "%s\\n" "$2" >> "$STUB_SSH_LOG"\nexec env HOME="$STUB_VM_HOME" bash -c "$2"');
		const log = join(machine.dir, "ssh.log");
		writeFileSync(log, "");
		return log;
	}

	function deployEnvironment(machine: Machine, sshLog: string): Record<string, string> {
		// The VM alone, as before there was a list: the real list also names the laptop, which these tests do not fake.
		const targetsFile = join(machine.dir, "vm-only-targets.json");
		writeFileSync(targetsFile, VM_ONLY_TARGETS);
		return {
			DEPLOY_TARGETS_FILE: targetsFile,
			HOME: machine.home,
			PATH: `${machine.bin}:${process.env.PATH ?? ""}`,
			BUN: join(machine.bin, "bun"),
			XDG_STATE_HOME: join(machine.dir, "state"),
			DEPLOY_HOST_ROOT: join(machine.dir, "host-root"),
			DEPLOY_APP_ROOT: join(machine.dir, "no-app-root"),
			DEPLOY_TAILNET_HOST: "",
			DEPLOY_CGROUP_FILE: machine.cgroupFile,
			STUB_RESTARTS: machine.restartsFile,
			STUB_SSH_LOG: sshLog,
			STUB_VM_HOME: join(machine.dir, "vm-home"),
		};
	}

	test("records a failed build on every backend target and publishes nothing", async () => {
		const machine = makeMachine();
		mkdirSync(join(machine.dir, "host-root"), { recursive: true });
		const sshLog = addSshStub(machine);
		// Every check but the tests passes on the empty tree; the tests are the ones that fail.
		writeScript(join(machine.bin, "bun"), `if [[ \${2:-} == test:release ]]; then echo "boom" >&2; exit 7; fi\nexec ${BUN} "$@"`);
		const { dir, sha } = await makeRepository();

		const result = await run(["bash", join(dir, "deploy", "deploy.sh"), sha], deployEnvironment(machine, sshLog));

		expect(result.code).toBe(1);
		expect(result.stdout).toContain("tests failed on");
		expect(result.stdout).toContain("host backend: " + join(machine.dir, "host-root", "deploy-status.json") + ": failed");
		expect(result.stdout).toContain("VM backend: recorded the failed attempt on user@vm.example.test");

		const hostStatus = readJson<{ state: string; commit: string; message: string }>(
			join(machine.dir, "host-root", "deploy-status.json"),
		);
		expect(hostStatus.state).toBe("failed");
		expect(hostStatus.commit).toBe(sha);
		expect(hostStatus.message).toContain("tests failed");

		const vmStatus = readJson<{ state: string; commit: string; message: string }>(
			join(machine.dir, "vm-home", ".local", "share", "aiki-deploy", "deploy-status.json"),
		);
		expect(vmStatus).toMatchObject({ state: "failed", commit: sha });
		expect(readFileSync(sshLog, "utf8")).toContain("deploy-status.json");

		// Nothing was published, and neither the app nor the unit knows about the big hammer.
		expect(existsSync(join(machine.dir, "host-root", "releases"))).toBe(false);
		expect(existsSync(join(machine.dir, "no-app-root"))).toBe(false);
	});

	/** A second commit on top of the repository's first, touching `paths` and apps/web, which the web check enters. */
	async function commitChanges(dir: string, paths: string[]): Promise<string> {
		for (const path of [...paths, "apps/web/package.json"]) {
			mkdirSync(join(dir, path, ".."), { recursive: true });
			writeFileSync(join(dir, path), `changed ${path}\n`);
		}
		const git = (...args: string[]) => run(["git", "-C", dir, ...args]);
		expect((await git("add", ".")).code).toBe(0);
		const commit = await git("-c", "user.name=Deploy Test", "-c", "user.email=deploy@example.test", "commit", "--quiet", "-m", "feat: a change");
		expect(commit.code).toBe(0);
		return (await git("rev-parse", "HEAD")).stdout.trim();
	}

	/** A deploy root whose current release runs <commit>; null leaves RELEASE.json out, like a release older than it. */
	function seedRunning(root: string, commit: string | null): void {
		const name = "20261101T000000Z-running";
		mkdirSync(join(root, "releases", name), { recursive: true });
		if (commit !== null) writeFileSync(join(root, "releases", name, "RELEASE.json"), JSON.stringify(release(commit, name)));
		const result = Bun.spawnSync(["ln", "-sfn", `releases/${name}`, join(root, "current")]);
		expect(result.exitCode).toBe(0);
	}

	// The web check includes the build. A second build is a regression.
	const passing = [
		"case ${1:-} in",
		"install) exit 0 ;;",
		"run) case ${2:-} in test:release | typecheck | check) exit 0 ;; build) exit 9 ;; esac ;;",
		"esac",
		`exec ${BUN} "$@"`,
	].join("\n");

	/**
	 * Everything for a deploy that gets past the checks: the checks stubbed to pass, a VM home with its own Bun, and both
	 * backends answering on the stand-in's port.
	 */
	function fullDeployEnvironment(machine: Machine, sshLog: string, backend: FakeBackend): Record<string, string> {
		writeScript(join(machine.bin, "bun"), passing);
		const vmBin = join(machine.dir, "vm-home", ".local", "bin");
		mkdirSync(vmBin, { recursive: true });
		writeScript(join(vmBin, "bun"), passing);
		return {
			...deployEnvironment(machine, sshLog),
			DEPLOY_HOST_ROOT: machine.root,
			DEPLOY_PORT: String(port(backend)),
			DEPLOY_BUN_VERSION: Bun.version,
			DEPLOY_ZELLIJ_VERSION: "test",
			DEPLOY_IDLE_POLL_SECONDS: "1",
			DEPLOY_IDLE_TIMEOUT_SECONDS: "5",
			DEPLOY_HEALTH_TIMEOUT_MS: "3000",
		};
	}

	function vmRoot(machine: Machine): string {
		return join(machine.dir, "vm-home", ".local", "share", "aiki-deploy");
	}

	function restarts(machine: Machine): string[] {
		return readFileSync(machine.restartsFile, "utf8").trim().split("\n").filter((line) => line.length > 0);
	}

	test("watcher promotes only the checked candidate and serves its single web build", async () => {
		const machine = makeMachine();
		const { dir, sha: base } = await makeRepository();
		const git = (...args: string[]) => {
			const result = Bun.spawnSync(["git", "-C", dir, ...args]);
			expect(result.exitCode).toBe(0);
			return result.stdout.toString().trim();
		};
		const live = "refs/heads/live";
		const candidate = "refs/kemiri/candidate";
		const approve = "refs/kemiri/approve";
		git("update-ref", live, base);
		const build = "apps/android/scripts/build.sh";
		mkdirSync(join(dir, "apps/android/scripts"), { recursive: true });
		writeFileSync(join(dir, "apps/android/scripts/sdk-env.sh"), 'ANDROID_HOME="$HOME/sdk"');
		writeFileSync(join(dir, build), `echo android >> "$HOME/checks"
			out=apps/android/app/build/outputs/apk/privateOptimized
			mkdir -p "$out"
			echo signed > "$out/app-privateOptimized.apk"`);
		const signer = "a".repeat(64);
		writeScript(join(machine.bin, "apksigner"), `
			echo "Verified using v2 scheme (APK Signature Scheme v2): \${V2:-true}"
			echo "Number of signers: 1"
			echo "V2 Signer: certificate SHA-256 digest: ${signer}"
			echo "V2 Signer: certificate SHA-1 digest: ${"0".repeat(40)}"
			echo "V2 Signer: public key SHA-256 digest: ${"b".repeat(64)}"`);
		writeScript(join(machine.bin, "aapt"), `echo "package: name='test.app' versionCode='42' versionName='1.2'"`);
		writeScript(join(machine.bin, "adb"), `
			echo "$*" >> "$HOME/adb.log"
			shift 4
			case "$*" in
				"shell pm path test.app") echo package:/fake/base.apk ;;
				pull*) touch "$3" ;;
				"install -r "*) grep -q signed "$3" ;;
				"shell cmd package compile -m speed-profile -f test.app") exit 0 ;;
				"shell dumpsys package test.app") echo lastUpdateTime=now ;;
				*) exit 1 ;;
			esac`);
		const first = await commitChanges(dir, ["apps/web/src/app.ts"]);
		const second = await commitChanges(dir, ["apps/web/src/view.ts"]);
		const third = await commitChanges(dir, ["apps/web/test/fixtures/artifact-review.json"]);
		const fourth = await commitChanges(dir, ["apps/web/new-input"]);
		const web = join(machine.dir, "web");
		mkdirSync(web);
		seedRunning(machine.root, base);
		seedRunning(vmRoot(machine), base);
		const env = fullDeployEnvironment(machine, addSshStub(machine), startBackend({ release: release(base) }));
		writeScript(join(machine.bin, "loginctl"), "echo yes");
		writeScript(join(machine.bin, "bun"), [
			'case "$*" in',
			'scripts/check-public.ts | apps/android/scripts/generate-protocol.ts*) exit 0 ;;',
			'"run test:release") echo suite >> "$HOME/checks"; [[ ! -f $HOME/fail ]]; exit ;;',
			'"run check") echo web >> "$HOME/checks"; mkdir -p build/_app; touch build/_app/app.js build/200.html; exit ;;',
			'esac', passing,
		].join("\n"));
		const state = join(machine.dir, "state/aiki-deploy");
		mkdirSync(join(state, "verified"), { recursive: true });
		writeFileSync(join(state, "verified", first), "forged");
		writeFileSync(join(machine.home, "fail"), "");
		const phone = join(state, "phone");
		const install = (extra = {}) => run(["bash", join(dir, "deploy/phone-install.sh"), "-P", "test-port", "-s", "fake"], {
			...env, DEPLOY_REF: live, PHONE_SIGNER_SHA256: signer, ...extra,
		});
		const submitApproved = (sha: string) => {
			const request = `create ${candidate} ${sha}\ncreate ${approve} ${sha}\n`;
			const result = Bun.spawnSync(["git", "-C", dir, "update-ref", "--no-deref", "--stdin"], { stdin: Buffer.from(request) });
			expect(result.exitCode).toBe(0);
		};
		submitApproved(first);
		let log = "";
		const child = Bun.spawn(["timeout", "40", "bash", join(dir, "deploy/watch.sh")], {
			env: { ...process.env, ...env, USER: "test", DEPLOY_REF: live, DEPLOY_APP_ROOT: web, DEPLOY_POLL_SECONDS: "0.1" },
			stdout: "pipe", stderr: "inherit",
		});
		const output = (async () => { for await (const chunk of child.stdout) log += Buffer.from(chunk).toString(); })();
		const wait = async (text: string) => {
			const until = Date.now() + 10000;
			while (!log.includes(text)) {
				if (Date.now() > until || child.exitCode !== null) throw new Error(`Missing ${text}: ${log}`);
				await Bun.sleep(20);
			}
		};
		try {
			await wait(`candidate ${first} FAILED`);
			expect(readJson<RecordedStatus>(join(machine.root, "deploy-status.json"))).toMatchObject({ state: "failed", commit: first });
			expect(git("for-each-ref", "refs/kemiri")).toBe("");
			expect(git("rev-parse", live)).toBe(base);
			expect(existsSync(join(web, "current"))).toBe(false);
			await rm(join(machine.home, "fail"));
			git("update-ref", candidate, second);
			await wait(`READY ${second}`);
			expect(existsSync(join(phone, second))).toBe(false);
			for (const digit of "12345") mkdirSync(join(phone, digit.repeat(40)));
			expect((await install()).stderr).toContain("No retained phone APK matches main");
			expect(git("rev-parse", live)).toBe(base);
			const started = performance.now();
			git("update-ref", approve, second);
			await wait("app: deployed");
			console.log(`Simulated approval to verified web: ${Math.round(performance.now() - started)} ms`);
			expect(existsSync(join(web, "current/200.html"))).toBe(true);
			await wait(`candidate ${second} deployed`);
			expect(git("rev-parse", live)).toBe(second);
			expect(readdirSync(phone).filter(name => name !== "latest")).toHaveLength(5);
			expect(readFileSync(join(phone, "latest"), "utf8").trim()).toBe(second);
			const docs = await commitChanges(dir, ["docs/change.md"]);
			git("update-ref", candidate, third);
			await wait(`READY ${third}`);
			git("update-ref", "-d", candidate, third);
			expect(git("rev-parse", live)).toBe(second);
			submitApproved(fourth);
			await wait(`candidate ${fourth} deployed`);
			expect(readFileSync(join(phone, "latest"), "utf8").trim()).toBe(fourth);
			expect(readFileSync(join(phone, fourth, "committed-at"), "utf8").trim()).toBe(git("show", "-s", "--format=%ct", fourth));
			git("update-ref", candidate, docs);
			await wait(`READY ${docs}`);
			expect(log).toContain(`Android inputs unchanged since ${fourth}`);
			expect(readFileSync(join(machine.home, "checks"), "utf8").trim().split("\n")).toEqual([
				"suite", "suite", "web", "android", "suite", "web", "android", "suite", "web", "android", "suite", "web",
			]);
			expect(existsSync(join(phone, third))).toBe(false);
			git("update-ref", approve, docs);
			await wait(`candidate ${docs} deployed`);
			expect(readFileSync(join(phone, docs, "build"), "utf8").trim()).toBe(`${fourth} ${signer} test.app 42 1.2`);
			expect(statSync(join(phone, docs, "app.apk")).ino).toBe(statSync(join(phone, fourth, "app.apk")).ino);
			// An unchanged build keeps the time of the commit it was built from, and the newest promotion is what is offered.
			expect(readFileSync(join(phone, docs, "committed-at"), "utf8").trim()).toBe(git("show", "-s", "--format=%ct", fourth));
			expect(readFileSync(join(phone, "latest"), "utf8").trim()).toBe(docs);
			expect((await install({ PHONE_SIGNER_SHA256: "b".repeat(64) })).code).not.toBe(0);
			expect((await install({ V2: "false" })).code).not.toBe(0);
			expect(existsSync(join(machine.home, "adb.log"))).toBe(false);
			const installed = await install();
			expect(installed.code, installed.stderr).toBe(0);
			expect(installed.stdout).toContain("lastUpdateTime=now");
			expect(readFileSync(join(machine.home, "adb.log"), "utf8")).toContain("-P test-port -s fake install -r");
			const stale = await commitChanges(dir, ["docs/stale.md"]);
			git("update-ref", candidate, stale);
			await wait(`READY ${stale}`);
			git("update-ref", live, third);
			await wait(`candidate ${stale} FAILED`);
			await wait(`deploy of ${third.slice(0, 12)} finished ok`);
			expect(git("rev-parse", live)).toBe(third);
		} finally {
			child.kill();
			await Promise.all([child.exited, output]);
		}
	}, 45_000);

	type RecordedStatus = { state: string; commit: string; message: string | null; backendUnchanged?: boolean };

	test.each([false, true])("journal writer failure preserves deployment exit code (checks fail: %s)", async (checksFail) => {
		const machine = makeMachine(); const sshLog = addSshStub(machine);
		const { dir, sha: running } = await makeRepository();
		const sha = await commitChanges(dir, ["README.md"]);
		seedRunning(machine.root, running); seedRunning(vmRoot(machine), running);
		const backend = startBackend({ release: release(running) });
		const environment = fullDeployEnvironment(machine, sshLog, backend);
		// Both the observer executable and its output are unusable; neither is on the deploy's critical path.
		writeFileSync(join(dir, "deploy/deploy-journal.ts"), 'throw new Error("synthetic journal failure");');
		const state = join(machine.dir, "state/aiki-deploy"); mkdirSync(state, { recursive: true });
		mkdirSync(join(state, "deploy-journal.json"));
		if (checksFail) writeScript(join(machine.bin, "bun"), `if [[ \${2:-} == test:release ]]; then exit 7; fi\nexec ${BUN} "$@"`);
		const checkTmpDir = join(machine.dir, "tmp");
		mkdirSync(checkTmpDir);
		const result = await run(["bash", join(dir, "deploy/deploy.sh"), sha], { ...environment, TMPDIR: checkTmpDir });
		expect(readdirSync(checkTmpDir)).toEqual([]);
		expect(result.code).toBe(checksFail ? 1 : 0);
		expect(result.stdout).toContain(checksFail ? "tests failed on" : "deployed");
		expect(restarts(machine)).toEqual([]);
	}, 30_000);

	test("installs private server env files outside releases and preserves a remote service/root", async () => {
		const machine = makeMachine(); const sshLog = addSshStub(machine);
		const { dir, sha: running } = await makeRepository();
		const sha = await commitChanges(dir, ["README.md"]);
		const privateDir = join(machine.dir, "private"); mkdirSync(privateDir);
		const source = "KEMIRI_HOST=0.0.0.0\nKEMIRI_PORT=8123\nKEMIRI_STATE_NAMESPACE=previous\n";
		for (const name of ["host", "vm"]) writeFileSync(join(privateDir, `server-${name}.env`), source);
		const unit = join(privateDir, "previous.service"); writeFileSync(unit, "[Service]\nExecStart=/example/server\n");
		const remoteRoot = join(machine.dir, "vm-home", "previous-installation");
		seedRunning(machine.root, running); seedRunning(remoteRoot, running);
		const backend = startBackend({ release: release(sha) });
		const env = { ...fullDeployEnvironment(machine, sshLog, backend), DEPLOY_CONFIG_DIR: privateDir,
			DEPLOY_REMOTE_ROOT: remoteRoot, DEPLOY_REMOTE_SERVICE: "previous-worker.service", DEPLOY_USER_UNIT_FILE: unit,
			DEPLOY_HOST_ENV_DEST: join(machine.home, ".config/aiki/server.env"), DEPLOY_VM_ENV_DEST: join(machine.dir, "vm-home/.config/aiki/server.env") };
		const result = await run(["bash", join(dir, "deploy/deploy.sh"), sha], env);
		expect(result.code).toBe(0);
		for (const home of [machine.home, join(machine.dir, "vm-home")]) {
			const destination = join(home, ".config/aiki/server.env");
			expect(readFileSync(destination, "utf8")).toBe(source);
			expect(statSync(destination).mode & 0o777).toBe(0o600);
		}
		expect(readFileSync(join(machine.dir, "vm-home/.config/systemd/user/previous-worker.service"), "utf8")).toBe(readFileSync(unit, "utf8"));
		expect(existsSync(join(remoteRoot, "current/deploy/local/server-vm.env"))).toBe(false);
		expect(restarts(machine).length).toBe(2);
	});

	test("leaves a backend running when only the app, docs and deploy tooling changed, and restarts one it cannot compare", async () => {
		const machine = makeMachine();
		const sshLog = addSshStub(machine);
		const { dir, sha: running } = await makeRepository();
		const sha = await commitChanges(dir, [
			"apps/web/src/page.ts",
			"apps/android/app.kt",
			"docs/notes.md",
			"README.md",
			"deploy/test/more.test.ts",
			"deploy/new-tool.sh",
		]);
		// The host runs the first commit; the VM runs a release without RELEASE.json, so its commit is unknown.
		seedRunning(machine.root, running);
		seedRunning(vmRoot(machine), null);
		const backend = startBackend({ deployRoot: vmRoot(machine) });

		const result = await run(["bash", join(dir, "deploy", "deploy.sh"), sha], fullDeployEnvironment(machine, sshLog, backend));

		expect(result.stderr).not.toContain("ERROR");
		expect(result.code).toBe(0);
		expect(result.stdout).toContain(`host backend: nothing it runs changed since ${running.slice(0, 12)}`);
		expect(result.stdout).toMatch(/unchanged, not restarted: http:\/\/127.0.0.1:\d+ answers/);
		expect(result.stdout).toContain("VM backend: its running commit is unknown");
		expect(result.stdout).toContain("VM backend: deployed");

		// Only the VM restarted; the host kept its release but has this deploy's tooling and an ok record that says why.
		expect(restarts(machine)).toEqual([expect.stringMatching(/ user$/)]);
		expect(readFileSync(join(machine.root, "current", "RELEASE.json"), "utf8")).toContain(running);
		expect(existsSync(join(machine.root, "incoming", sha.slice(0, 7)))).toBe(false);
		expect(existsSync(join(machine.root, "tools", "backend.sh"))).toBe(true);
		const host = readJson<RecordedStatus>(join(machine.root, "deploy-status.json"));
		expect(host).toMatchObject({ state: "ok", commit: sha, message: null, backendUnchanged: true });
		const vm = readJson<RecordedStatus>(join(vmRoot(machine), "deploy-status.json"));
		expect(vm).toMatchObject({ state: "ok", commit: sha });
		expect(vm.backendUnchanged).toBeUndefined();
	}, 30_000);

	test("deploy-only landing preserves the current backends and published web release", async () => {
		const machine = makeMachine();
		const sshLog = addSshStub(machine);
		const { dir } = await makeRepository();
		const running = await commitChanges(dir, []);
		const sha = await commitChanges(dir, ["deploy/tool.sh"]);
		seedRunning(machine.root, running);
		seedRunning(vmRoot(machine), running);
		const webRoot = join(machine.dir, "web");
		const webRelease = `releases/20261101T000000Z-${running.slice(0, 7)}`;
		mkdirSync(join(webRoot, webRelease, "_app"), { recursive: true });
		writeFileSync(join(webRoot, webRelease, "_app", "asset.js"), "");
		writeFileSync(join(webRoot, webRelease, "200.html"), "");
		expect(Bun.spawnSync(["ln", "-s", webRelease, join(webRoot, "current")]).exitCode).toBe(0);
		const backend = startBackend({ release: release(running) });

		const result = await run(["bash", join(dir, "deploy/deploy.sh"), sha], {
			...fullDeployEnvironment(machine, sshLog, backend), DEPLOY_APP_ROOT: webRoot,
		});
		expect(result.stdout).toContain("app: deploy tooling and documentation only; keeping");
		expect(result.code).toBe(0);
		expect(readdirSync(join(webRoot, "releases"))).toEqual([webRelease.split("/")[1]!]);
		expect(restarts(machine)).toEqual([]);
		for (const root of [machine.root, vmRoot(machine)]) {
			expect(readJson<RecordedStatus>(join(root, "deploy-status.json"))).toMatchObject({ commit: sha, backendUnchanged: true });
		}
	}, 30_000);

	test("restarts an unchanged VM that just received the VAPID key, which it reads at start", async () => {
		const machine = makeMachine();
		const sshLog = addSshStub(machine);
		const { dir, sha: running } = await makeRepository();
		const sha = await commitChanges(dir, ["docs/notes.md"]);
		seedRunning(machine.root, running);
		seedRunning(vmRoot(machine), running);
		const keyFile = join(machine.home, ".local", "share", "aiki", "notifications", "vapid.json");
		mkdirSync(join(keyFile, ".."), { recursive: true });
		writeFileSync(keyFile, '{"version":1,"publicKey":"p","privateKey":"k"}\n', { mode: 0o600 });
		// The VM restarts, so the stand-in has to report its new release.
		const backend = startBackend({ deployRoot: vmRoot(machine) });

		const result = await run(["bash", join(dir, "deploy", "deploy.sh"), sha], fullDeployEnvironment(machine, sshLog, backend));

		expect(result.code).toBe(0);
		expect(result.stdout).toContain("host backend: nothing it runs changed");
		expect(result.stdout).toContain("VM backend: its notification key or server environment changed");
		expect(restarts(machine)).toEqual([expect.stringMatching(/ user$/)]);
		expect(readJson<RecordedStatus>(join(machine.root, "deploy-status.json")).backendUnchanged).toBe(true);
	}, 30_000);

	test("restarts a backend whose unit changed, and one running a commit the repository does not have", async () => {
		const machine = makeMachine();
		const sshLog = addSshStub(machine);
		const { dir, sha: running } = await makeRepository();
		const sha = await commitChanges(dir, ["README.md", "deploy/systemd/aiki.service"]);
		seedRunning(machine.root, OTHER_COMMIT);
		seedRunning(vmRoot(machine), running);
		// The host deploys first, so by the VM's deep check the host's current is the new commit too.
		const backend = startBackend({ deployRoot: machine.root });

		const result = await run(["bash", join(dir, "deploy", "deploy.sh"), sha], fullDeployEnvironment(machine, sshLog, backend));

		expect(result.code).toBe(0);
		expect(result.stdout).toContain(`host backend: cannot compare its running ${OTHER_COMMIT.slice(0, 12)}`);
		expect(result.stdout).toContain(`VM backend: deploy/systemd/aiki.service changed since its running ${running.slice(0, 12)}`);
		expect(restarts(machine).length).toBe(2);
		for (const root of [machine.root, vmRoot(machine)]) {
			const status = readJson<RecordedStatus>(join(root, "deploy-status.json"));
			expect(status).toMatchObject({ state: "ok", commit: sha });
			expect(status.backendUnchanged).toBeUndefined();
		}
	}, 30_000);

	test("refuses to run from inside the server's own cgroup", async () => {
		const machine = makeMachine();
		writeFileSync(
			machine.cgroupFile,
			"0::/user.slice/user-1000.slice/user@1000.service/app.slice/aiki.service\n",
		);
		const sshLog = addSshStub(machine);
		const { dir, sha } = await makeRepository();

		const result = await run(["bash", join(dir, "deploy", "deploy.sh"), sha], deployEnvironment(machine, sshLog));

		expect(result.code).toBe(2);
		expect(result.stdout).toContain("REFUSING to deploy from inside the aiki server's cgroup");
		expect(result.stdout).toContain("Move the main bookmark instead");
		expect(existsSync(join(machine.dir, "host-root", "deploy-status.json"))).toBe(false);
		expect(readFileSync(sshLog, "utf8")).toBe("");
	});
	describe("an intermittent target (the Laptop)", () => {
		const Laptop_SSH = "user@laptop.example.test";

		function laptopHome(machine: Machine): string {
			return join(machine.dir, "laptop-home");
		}
		function laptopRoot(machine: Machine): string {
			return join(laptopHome(machine), ".local", "share", "aiki-deploy");
		}
		function pendingFile(machine: Machine): string {
			return join(machine.dir, "state", "aiki-deploy", "pending", "laptop.json");
		}

		/**
		 * ssh for both remote targets: options and the target are parsed like ssh does, a target named in the "down" file
		 * does not answer (255, like a laptop asleep), anything else runs locally with that target's HOME. `STUB_DROP_AFTER`
		 * models a connection that breaks during backend.sh's release: the command still runs to its end (it runs detached
		 * there), then the connection reports failure and the target stays down.
		 */
		function addTargetsSshStub(machine: Machine): string {
			installTerminalStub(join(machine.dir, "vm-home"));
			installTerminalStub(laptopHome(machine));
			writeScript(
				join(machine.bin, "ssh"),
				[
					'opts=""',
					"while [[ ${1:-} == -* ]]; do",
					'  case $1 in -o|-i) opts="$opts $1 $2"; shift 2 ;; *) shift ;; esac',
					"done",
					'target=$1; command=$2',
					'printf "%s\\t%s\\t%s\\n" "$target" "$opts" "$command" >> "$STUB_SSH_LOG"',
					// Neither target may complete its first SSH call before the other starts.
					'if [[ -n ${STUB_REQUIRE_OVERLAP:-} ]]; then',
					'  for i in {1..100}; do if [[ $(cut -f1 "$STUB_SSH_LOG" | sort -u | wc -l) -ge 2 ]]; then break; fi; sleep .05; done',
					'  if [[ $i == 100 ]]; then echo "serial probes" >&2; exit 255; fi',
					'fi',
					'if grep -qx "$target" "$STUB_SSH_DOWN"; then exit 255; fi',
					'home=$STUB_VM_HOME; if [[ $target == "user@laptop.example.test" ]]; then home=$STUB_Laptop_HOME; fi',
					// The laptop's login shell is fish: its commands go through a stand-in that parses them as fish does.
					`login=(bash -c); if [[ $target == "user@laptop.example.test" ]]; then login=(${JSON.stringify(BUN)} ${JSON.stringify(join(import.meta.dir, "fish-login.ts"))}); fi`,
					'if [[ -n ${STUB_DROP_AFTER:-} && $command == *" release "* && $target == "$STUB_DROP_AFTER" ]]; then',
					'  env HOME="$home" "${login[@]}" "$command" >/dev/null 2>&1; echo "$target" >> "$STUB_SSH_DOWN"; exit 255',
					"fi",
					'exec env HOME="$home" "${login[@]}" "$command"',
				].join("\n"),
			);
			const log = join(machine.dir, "ssh.log");
			writeFileSync(log, "");
			writeFileSync(join(machine.dir, "ssh-down"), "");
			return log;
		}

		function setDown(machine: Machine, ...targets: string[]): void {
			writeFileSync(join(machine.dir, "ssh-down"), targets.map((target) => `${target}\n`).join(""));
		}

		/** The remote Bun the Laptop's target names: an absolute path, as on the laptop. */
		function laptopBun(machine: Machine): string {
			const bin = join(laptopHome(machine), "bin");
			mkdirSync(bin, { recursive: true });
			const bun = join(bin, "bun");
			writeScript(bun, passing);
			return bun;
		}

		function targetsEnvironment(machine: Machine, sshLog: string, backend: FakeBackend | null, withVm: boolean): Record<string, string> {
			const targets = [
				...(withVm ? [{ name: "vm", label: "VM", ssh: "user@vm.example.test", tailnet: "", unit: "user" }] : []),
				{
					name: "laptop",
					label: "Laptop",
					ssh: Laptop_SSH,
					tailnet: "",
					unit: "system",
					bun: laptopBun(machine),
					identity: "/keys/laptop-g2",
					optional: true,
					shell: "fish",
				},
			];
			const file = join(machine.dir, "targets.json");
			writeFileSync(file, JSON.stringify({ targets }));
			return {
				...fullDeployEnvironment(machine, sshLog, backend ?? startBackend({ deployRoot: laptopRoot(machine) })),
				DEPLOY_TARGETS_FILE: file,
				DEPLOY_PROBE_TIMEOUT_SECONDS: "1",
				STUB_SSH_DOWN: join(machine.dir, "ssh-down"),
				STUB_Laptop_HOME: laptopHome(machine),
			};
		}

		/** The web check enters apps/web, which the bare test repository lacks. */
		async function repositoryWithWeb(): Promise<{ dir: string; sha: string }> {
			const { dir } = await makeRepository();
			return { dir, sha: await commitChanges(dir, []) };
		}

		const remoteCommands = (sshLog: string, target: string): string[] =>
			readFileSync(sshLog, "utf8")
				.split("\n")
				.filter((line) => line.startsWith(`${target}\t`))
				.map((line) => line.split("\t")[2] ?? "");

		test("skips a laptop that does not answer, leaves it pending, and still deploys the others", async () => {
			const machine = makeMachine();
			const sshLog = addTargetsSshStub(machine);
			const { dir, sha } = await repositoryWithWeb();
			// The host runs this very commit (hello only); the VM has none yet, so it deploys for real.
			seedRunning(machine.root, sha);
			const backend = startBackend({ deployRoot: vmRoot(machine) });
			const environment = { ...targetsEnvironment(machine, sshLog, backend, true), STUB_REQUIRE_OVERLAP: "1" };
			setDown(machine, Laptop_SSH);

			const result = await run(["bash", join(dir, "deploy", "deploy.sh"), sha], environment);

			expect(result.stderr).not.toContain("ERROR");
			expect(result.code).toBe(0);
			expect(result.stderr).not.toContain("serial probes");
			expect(result.stdout).toContain("VM backend: deployed");
			expect(result.stdout).toContain("Laptop backend: SKIPPED, it did not answer ssh within 1s");
			expect(result.stdout).toContain("skipped, pending catch-up: laptop");
			expect(result.stdout).toContain("to every target that answered");
			expect(result.stdout).not.toContain("FAILED");
			// Only the probe was tried on the laptop, with the key and without ever asking a question.
			const attempts = readFileSync(sshLog, "utf8").split("\n").filter((line) => line.startsWith(`${Laptop_SSH}\t`));
			expect(attempts).toHaveLength(1);
			expect(attempts[0]).toContain("-i /keys/laptop-g2 -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=1");
			expect(attempts[0]!.endsWith("\ttrue")).toBe(true);
			expect(existsSync(laptopRoot(machine))).toBe(false);
			// The record the watcher's catch-up reads.
			expect(readJson<{ name: string; commit: string; reason: string }>(pendingFile(machine))).toMatchObject({ name: "laptop", commit: sha });
			expect(readJson<RecordedStatus>(join(vmRoot(machine), "deploy-status.json"))).toMatchObject({ state: "ok", commit: sha });
		}, 30_000);

		test("deploys a laptop that answers like any backend: its own Bun, a system unit, bash under a fish login, no unit file", async () => {
			const machine = makeMachine();
			const sshLog = addTargetsSshStub(machine);
			const { dir, sha } = await repositoryWithWeb();
			const environment = targetsEnvironment(machine, sshLog, null, false);
			mkdirSync(join(machine.dir, "state", "aiki-deploy", "pending"), { recursive: true });
			writeFileSync(pendingFile(machine), "{}\n");

			const result = await run(["bash", join(dir, "deploy", "deploy.sh"), "--only=laptop", sha], environment);

			expect(result.stderr).not.toContain("ERROR");
			expect(result.code).toBe(0);
			expect(result.stdout).toContain("only: laptop (no app, no host backend)");
			expect(result.stdout).toContain("Laptop backend: deployed");
			// A partial deploy leaves the host alone, and a system unit is restarted without --user.
			expect(restarts(machine)).toEqual([expect.not.stringMatching(/ user$/)]);
			expect(restarts(machine)).toHaveLength(1);
			expect(existsSync(join(machine.root, "deploy-status.json"))).toBe(false);
			const root = laptopRoot(machine);
			expect(readFileSync(join(root, "current", "RELEASE.json"), "utf8")).toContain(sha);
			expect(readJson<RecordedStatus>(join(root, "deploy-status.json"))).toMatchObject({ state: "ok", commit: sha });
			expect(existsSync(join(root, "tools", "backend.sh"))).toBe(true);
			expect(existsSync(join(root, "tools", "aiki.service"))).toBe(false);
			expect(existsSync(pendingFile(machine))).toBe(false);
			// Every command went through bash (the laptop's login shell is fish), and backend.sh got the laptop's Bun and
			// the instruction to outlive a dropped connection.
			const commands = remoteCommands(sshLog, Laptop_SSH).filter((command) => command !== "true");
			expect(commands.length).toBeGreaterThan(4);
			for (const command of commands) expect(command).toStartWith("bash -c '");
			const release = commands.find((command) => command.includes("backend.sh system release"));
			expect(release).toContain(`BUN=${join(laptopHome(machine), "bin", "bun")} DEPLOY_SURVIVE_DISCONNECT=1 KEMIRI_PORT=`);
			expect(existsSync(join(root, "last-deploy.log"))).toBe(true);
		}, 30_000);

		test("launchd sets PATH before Bash and only signals the owned KeepAlive process", async () => {
			const fish = Bun.which("fish");
			const login = fish ? `${fish} --no-config` : Bun.which("bash");
			const machine = makeMachine();
			const sshLog = addTargetsSshStub(machine);
			const { dir, sha } = await repositoryWithWeb();
			const root = join(laptopHome(machine), "private");
			const backend = startBackend({ deployRoot: root, features: DRAIN_FEATURES });
			const env = targetsEnvironment(machine, sshLog, backend, false);
			const label = "org.example.backend";
			const pid = join(machine.dir, "pid");
			const source = join(machine.dir, "fixture.env");
			const destination = join(laptopHome(machine), "settings.env");
			writeFileSync(source, "KEMIRI_STATE_NAMESPACE=fixture\n");
			writeFileSync(pid, "90000000\n");
			writeFileSync(env.DEPLOY_TARGETS_FILE!, JSON.stringify([{
				name: "laptop", ssh: Laptop_SSH, unit: "launchd", shell: fish ? "fish" : "bash", optional: true,
				bun: laptopBun(machine), port: String(port(backend)),
			}]));
			Object.assign(env, {
				DEPLOY_LAPTOP_PATH: env.PATH, DEPLOY_LAPTOP_ROOT: root, DEPLOY_LAPTOP_SERVICE: label,
				DEPLOY_LAPTOP_ENV_FILE: source, DEPLOY_LAPTOP_ENV_DEST: destination,
				DEPLOY_HEALTH_TIMEOUT_MS: "800", STUB_PID: pid,
			});
			writeScript(join(machine.bin, "ssh"), [
				'while [[ $1 == -* ]]; do shift 2; done',
				'printf "%s\\n" "$2" >> "$STUB_SSH_LOG"',
				'[[ ! -s $STUB_SSH_DOWN ]] || exit 255',
				'if [[ $2 == *"tar -x -C "*"/incoming/"* && -n ${STUB_INTERRUPT_UPLOAD:-} ]]; then',
				'  mkdir -p "$DEPLOY_LAPTOP_ROOT/incoming/partial"; echo offline > "$STUB_SSH_DOWN"; exit 255',
				'fi',
				`exec env HOME="$STUB_Laptop_HOME" PATH=/bin ${login} -c "$2"`,
			].join("\n"));
			writeScript(join(machine.bin, "launchctl"), [
				`[[ $* == 'print system/${label}' ]] || exit 1`,
				'printf "\\tenvironment = {\\n\\t\\tPRIVATE => synthetic-marker\\n\\t}\\n\\tchild = {\\n\\t\\tpid = 90000999\\n\\t}\\n"',
				'if [[ -s $STUB_PID ]]; then printf "\\tpid = %s\\n" "$(<"$STUB_PID")"; fi',
			].join("\n"));
			writeScript(join(machine.bin, "ps"), 'echo "${STUB_OWNER:-$EUID}"');
			writeScript(join(machine.bin, "kill"), [
				// The temporary Perl process has exited but Bash must still hold the lock.
				'if flock -n "$DEPLOY_LAPTOP_ROOT/.backend.lock" true; then exit 1; fi',
				'[[ $1 == -TERM && $2 == "$(<"$STUB_PID")" ]] || exit 1',
				'echo "$2" >> "$STUB_RESTARTS"; echo "$(( $2 + 1 ))" > "$STUB_PID"',
			].join("\n"));
			const publish = (commit: string) => run(["bash", join(dir, "deploy/deploy.sh"), "--only=laptop", commit], env);
			const rollback = (...args: string[]) => run(["bash", join(dir, "deploy/rollback.sh"), "--target=laptop", ...args], env);
			env.STUB_INTERRUPT_UPLOAD = "1";
			expect((await publish(sha)).code).toBe(0);
			expect(existsSync(join(root, "current"))).toBe(false);
			expect(existsSync(join(root, "incoming/partial"))).toBe(true);
			expect(existsSync(pendingFile(machine))).toBe(true);
			delete env.STUB_INTERRUPT_UPLOAD;
			setDown(machine);
			const first = await run(["bash", join(dir, "deploy/deploy.sh"), "--catch-up", sha], env);
			expect(existsSync(join(root, "incoming/partial"))).toBe(false);
			expect(existsSync(pendingFile(machine))).toBe(false);
			expect(first.stdout + first.stderr).not.toContain("synthetic-marker");
			expect(first.code).toBe(0);
			expect(backend.requests.some(({ type }) => type === "server.drain")).toBe(false);
			expect(restarts(machine)).toEqual([]);
			expect(existsSync(join(root, "tools/aiki.service"))).toBe(false);
			expect(statSync(destination).mode & 0o777).toBe(0o600);
			expect(readFileSync(sshLog, "utf8")).toContain(`/usr/bin/env PATH=${env.PATH} bash -c`);
			const status = await rollback("--status");
			expect(status.code).toBe(0);
			expect(status.stdout).toContain(`system/${label}: 90000000`);
			expect(status.stdout).not.toContain("synthetic-marker");
			// The fake listener still answers while the job is in KeepAlive backoff.
			writeFileSync(pid, "");
			const stopped = await rollback("--status");
			expect(stopped.stdout).toContain(`system/${label}: not running`);
			expect(stopped.code).not.toBe(0);
			writeFileSync(pid, "90000000\n");
			const previous = readJson<FakeRelease>(join(root, "current/RELEASE.json"));
			const second = await commitChanges(dir, ["packages/server/src/change.ts"]);
			backend.state.releaseFromFile = join(machine.dir, "running.json");
			writeFileSync(backend.state.releaseFromFile, JSON.stringify(previous));
			expect((await publish(second)).code).not.toBe(0);
			expect(backend.requests.some(({ type }) => type === "server.drain")).toBe(true);
			expect(readJson<RecordedStatus>(join(root, "deploy-status.json"))).toMatchObject({ state: "rolled_back", commit: second });
			expect((await rollback(previous.name)).code).toBe(0);
			env.STUB_OWNER = "0";
			expect((await rollback(previous.name)).code).not.toBe(0);
			expect(restarts(machine)).toEqual(["90000000", "90000001", "90000002"]);
		}, 30_000);

		test("a laptop that answers and then fails its health check is a failure, not a skip", async () => {
			const machine = makeMachine();
			const sshLog = addTargetsSshStub(machine);
			const { dir, sha } = await repositoryWithWeb();
			// Nothing answers on the port: the release cannot pass its health check, and the probe still works.
			const dead = startBackend({ deployRoot: laptopRoot(machine) });
			const environment = targetsEnvironment(machine, sshLog, dead, false);
			dead.stop();

			const result = await run(["bash", join(dir, "deploy", "deploy.sh"), "--only=laptop", sha], environment);

			expect(result.code).toBe(1);
			expect(result.stdout).toContain("FAILED: Laptop backend: did not end up healthy");
			expect(result.stdout).not.toContain("SKIPPED");
			expect(readJson<RecordedStatus>(join(laptopRoot(machine), "deploy-status.json")).state).toBe("failed");
			expect(existsSync(pendingFile(machine))).toBe(false);
		}, 30_000);

		test("a laptop that drops mid-publish is pending, and backend.sh there still finishes the release", async () => {
			const machine = makeMachine();
			const sshLog = addTargetsSshStub(machine);
			const { dir, sha } = await repositoryWithWeb();
			const environment = { ...targetsEnvironment(machine, sshLog, null, false), STUB_DROP_AFTER: Laptop_SSH };

			const result = await run(["bash", join(dir, "deploy", "deploy.sh"), "--only=laptop", sha], environment);

			expect(result.code).toBe(0);
			expect(result.stdout).toContain("Laptop backend: SKIPPED, it went away while publishing");
			expect(result.stdout).not.toContain("FAILED");
			expect(readJson<{ commit: string }>(pendingFile(machine)).commit).toBe(sha);
			// No broken release: the remote script ran to its health check and recorded the result itself.
			expect(readJson<RecordedStatus>(join(laptopRoot(machine), "deploy-status.json"))).toMatchObject({ state: "ok", commit: sha });
		}, 30_000);

		describe("catch-up", () => {
			/** A laptop that runs <running>, with a pending file for the current main. */
			function laptopBehind(machine: Machine, running: string): void {
				seedRunning(laptopRoot(machine), running);
				mkdirSync(join(machine.dir, "state", "aiki-deploy", "pending"), { recursive: true });
				writeFileSync(pendingFile(machine), JSON.stringify({ name: "laptop", commit: running, since: "2026-11-08T00:00:00.000Z" }));
			}

			async function twoCommits(): Promise<{ dir: string; before: string; sha: string }> {
				const { dir, sha: before } = await repositoryWithWeb();
				const sha = await commitChanges(dir, ["packages/server/src/more.ts"]);
				return { dir, before, sha };
			}

			test("does nothing, and says nothing, when no target is pending", async () => {
				const machine = makeMachine();
				const sshLog = addTargetsSshStub(machine);
				const { dir, sha } = await repositoryWithWeb();
				const environment = targetsEnvironment(machine, sshLog, null, true);

				const result = await run(["bash", join(dir, "deploy", "deploy.sh"), "--catch-up", sha], environment);

				expect(result.code).toBe(0);
				expect(result.stdout).toBe("");
				expect(readFileSync(sshLog, "utf8")).toBe("");
			});

			test("stays pending, silently, while the laptop is still away", async () => {
				const machine = makeMachine();
				const sshLog = addTargetsSshStub(machine);
				const { dir, before, sha } = await twoCommits();
				laptopBehind(machine, before);
				const environment = targetsEnvironment(machine, sshLog, null, true);
				setDown(machine, Laptop_SSH);

				const result = await run(["bash", join(dir, "deploy", "deploy.sh"), "--catch-up", sha], environment);

				expect(result.code).toBe(0);
				expect(result.stdout).toBe("");
				expect(existsSync(pendingFile(machine))).toBe(true);
				expect(remoteCommands(sshLog, Laptop_SSH)).toEqual(["true"]);
				expect(restarts(machine)).toEqual([]);
			});

			test.each(["--only=portable", "--catch-up"])("first deploy of an optional user unit via %s", async (selection) => {
				const machine = makeMachine();
				const sshLog = addTargetsSshStub(machine);
				const { dir, sha } = await repositoryWithWeb();
				const remoteHome = laptopHome(machine);
				const remoteRoot = laptopRoot(machine);
				const environment = targetsEnvironment(machine, sshLog, null, false);
				writeFileSync(environment.DEPLOY_TARGETS_FILE!, JSON.stringify({ targets: [{
					name: "portable", label: "Portable", ssh: Laptop_SSH, unit: "user", shell: "fish",
					optional: true, bun: "/unavailable/profile/bin/bun",
				}] }));
				const unit = join(machine.dir, "portable.service");
				writeFileSync(unit, "[Service]\nExecStart=%h/.local/bin/bun run start\n");
				const source = join(machine.dir, "portable.env");
				writeFileSync(source, "KEMIRI_HOST=0.0.0.0\nKEMIRI_VAPID_KEY_FILE=~/private/vapid.json\n");
				const key = join(machine.dir, "host-vapid.json");
				writeFileSync(key, "synthetic key\n");
				const config = join(remoteHome, "private", "server.env");
				const pending = join(machine.dir, "state/aiki-deploy/pending/portable.json");
				if (selection === "--catch-up") {
					mkdirSync(join(pending, ".."), { recursive: true });
					writeFileSync(pending, "{}\n");
				}
				// Provision the first pinned Bun without a real download or network access.
				writeScript(join(machine.bin, "curl"), "exit 0");
				writeScript(join(machine.bin, "unzip"), `cp "${environment.BUN}" "$4/bun"`);
				const pinnedBun = join(remoteHome, ".local/bin/bun");
				expect(existsSync(pinnedBun)).toBe(false);
				const result = await run(["bash", join(dir, "deploy/deploy.sh"), selection, sha], {
					...environment, KEMIRI_VAPID_KEY_FILE: key, DEPLOY_PORTABLE_ROOT: remoteRoot,
					DEPLOY_PORTABLE_SERVICE: "portable.service", DEPLOY_PORTABLE_USER_UNIT_FILE: unit,
					DEPLOY_PORTABLE_ENV_FILE: source, DEPLOY_PORTABLE_ENV_DEST: config,
				});
				expect(result.stdout).toContain("Portable backend: deployed");
				expect(result.code).toBe(0);
				expect(readFileSync(join(remoteHome, ".config/systemd/user/portable.service"), "utf8")).toBe(readFileSync(unit, "utf8"));
				expect(readFileSync(config, "utf8")).toBe(readFileSync(source, "utf8"));
				expect(readFileSync(join(remoteHome, "private/vapid.json"), "utf8")).toBe("synthetic key\n");
				expect(existsSync(pinnedBun)).toBe(true);
				expect(existsSync(pending)).toBe(false);
				expect(restarts(machine)).toHaveLength(1);
			}, 30_000);

			test("deploys the current main to a laptop that is behind, and to nothing else, without re-running the checks", async () => {
				const machine = makeMachine();
				const sshLog = addTargetsSshStub(machine);
				const { dir, before, sha } = await twoCommits();
				laptopBehind(machine, before);
				const environment = targetsEnvironment(machine, sshLog, null, true);
				// The last full deploy already ran the checks on this commit: a failing `bun run test:release` proves they are not run again.
				writeScript(join(machine.bin, "bun"), `if [[ \${2:-} == test:release ]]; then echo "re-ran the tests" >&2; exit 7; fi\nexec ${BUN} "$@"`);
				mkdirSync(join(machine.dir, "state", "aiki-deploy", "verified"), { recursive: true });
				writeFileSync(join(machine.dir, "state", "aiki-deploy", "verified", sha), "");
				// The laptop's own tooling is where it left it by an earlier deploy, so it can note the pending deploy.
				mkdirSync(join(laptopRoot(machine), "tools"), { recursive: true });
				cpSync(join(DEPLOY_DIR, "deploy-status.ts"), join(laptopRoot(machine), "tools", "deploy-status.ts"));
				writeFileSync(join(laptopRoot(machine), "deploy-status.json"), JSON.stringify({ state: "ok", commit: before, description: "feat: earlier", message: null, at: "2026-11-08T00:00:00.000Z" }));

				const result = await run(["bash", join(dir, "deploy", "deploy.sh"), "--catch-up", sha], environment);

				expect(result.stderr).not.toContain("re-ran the tests");
				expect(result.code).toBe(0);
				expect(result.stdout).toContain(`Laptop backend: answers again and runs ${before.slice(0, 12)}; catching up to ${sha.slice(0, 12)}`);
				expect(result.stdout).toContain("checks: already passed on this host");
				expect(result.stdout).toContain("Laptop backend: deployed");
				expect(readFileSync(join(laptopRoot(machine), "current", "RELEASE.json"), "utf8")).toContain(sha);
				expect(existsSync(pendingFile(machine))).toBe(false);
				// One restart (the laptop's); not the host, not the VM, not the app.
				expect(restarts(machine)).toHaveLength(1);
				expect(existsSync(join(vmRoot(machine), "releases"))).toBe(false);
				expect(existsSync(join(machine.root, "releases"))).toBe(false);
				expect(readFileSync(sshLog, "utf8")).not.toContain("user@vm.example.test");
				// The app was told why the laptop was behind while the deploy ran: that note is replaced by the real record.
				expect(readFileSync(sshLog, "utf8")).toContain("deploy-status.ts pending");
				expect(readJson<RecordedStatus & { pending?: unknown }>(join(laptopRoot(machine), "deploy-status.json"))).toMatchObject({ state: "ok", commit: sha });
				expect(readJson<{ pending?: unknown }>(join(laptopRoot(machine), "deploy-status.json")).pending).toBeUndefined();
			}, 30_000);

			test("runs the checks once when this host has no marker for the commit, and still skips the app", async () => {
				const machine = makeMachine();
				const sshLog = addTargetsSshStub(machine);
				const { dir, before, sha } = await twoCommits();
				laptopBehind(machine, before);
				const environment = targetsEnvironment(machine, sshLog, null, true);

				const result = await run(["bash", join(dir, "deploy", "deploy.sh"), "--catch-up", sha], environment);

				expect(result.code).toBe(0);
				expect(result.stdout).toContain("checking: bun run test:release");
				expect(result.stdout).toContain("checks passed");
				expect(result.stdout).not.toContain("app:");
				expect(existsSync(join(machine.dir, "state", "aiki-deploy", "verified", sha))).toBe(true);
			}, 30_000);

			test("leaves a laptop alone that already runs main, and one where main already failed", async () => {
				const machine = makeMachine();
				const sshLog = addTargetsSshStub(machine);
				const { dir, before, sha } = await twoCommits();
				const environment = targetsEnvironment(machine, sshLog, null, true);

				// Already on main (the deploy finished there by itself after a drop).
				laptopBehind(machine, sha);
				const upToDate = await run(["bash", join(dir, "deploy", "deploy.sh"), "--catch-up", sha], environment);
				expect(upToDate.code).toBe(0);
				expect(upToDate.stdout).toContain("already has");
				expect(existsSync(pendingFile(machine))).toBe(false);
				expect(restarts(machine)).toEqual([]);

				// Behind, but its record says this commit already rolled back there: do not try it again every two minutes.
				laptopBehind(machine, before);
				writeFileSync(join(laptopRoot(machine), "deploy-status.json"), JSON.stringify({ state: "rolled_back", commit: sha, description: "", message: "x", at: "2026-11-08T00:00:00.000Z" }));
				const failedBefore = await run(["bash", join(dir, "deploy", "deploy.sh"), "--catch-up", sha], environment);
				expect(failedBefore.code).toBe(0);
				expect(failedBefore.stdout).toContain("already rolled_back there");
				expect(existsSync(pendingFile(machine))).toBe(false);
				expect(restarts(machine)).toEqual([]);
			}, 30_000);

			test("gives way to a deploy that holds the lock", async () => {
				const machine = makeMachine();
				const sshLog = addTargetsSshStub(machine);
				const { dir, before, sha } = await twoCommits();
				laptopBehind(machine, before);
				const environment = targetsEnvironment(machine, sshLog, null, true);
				mkdirSync(join(machine.dir, "state", "aiki-deploy"), { recursive: true });
				const lock = join(machine.dir, "state", "aiki-deploy", "deploy.lock");
				const holder = Bun.spawn(["flock", lock, "sleep", "20"]);
				await Bun.sleep(300);
				try {
					const result = await run(["bash", join(dir, "deploy", "deploy.sh"), "--catch-up", sha], environment);
					expect(result.code).toBe(75);
					expect(result.stdout).toBe("");
					expect(existsSync(pendingFile(machine))).toBe(true);
				} finally {
					holder.kill();
				}
			}, 30_000);
		});

		test("deploy-status.ts adds a pending note to the record, and to nothing when there is none", async () => {
			const machine = makeMachine();
			const out = join(machine.dir, "status.json");
			const writer = (...args: string[]) => run([BUN, "run", join(DEPLOY_DIR, "deploy-status.ts"), ...args]);

			const none = await writer("pending", COMMIT, "feat: new", "back online", `--out=${out}`);
			expect(none.code).toBe(0);
			expect(existsSync(out)).toBe(false);

			expect((await writer("ok", OTHER_COMMIT, "feat: old", `--out=${out}`)).code).toBe(0);
			expect((await writer("pending", COMMIT, "feat: new", "back online, deploying feat: new", `--out=${out}`)).code).toBe(0);
			const status = readJson<{ state: string; commit: string; pending: { commit: string; message: string; since: string } }>(out);
			expect(status).toMatchObject({ state: "ok", commit: OTHER_COMMIT });
			expect(status.pending).toMatchObject({ commit: COMMIT, message: "back online, deploying feat: new" });
			expect(Number.isNaN(Date.parse(status.pending.since))).toBe(false);

			// The next real record replaces the file, so the note ends with it.
			expect((await writer("ok", COMMIT, "feat: new", `--out=${out}`)).code).toBe(0);
			expect(readJson<{ pending?: unknown }>(out).pending).toBeUndefined();
			expect((await writer("pending", COMMIT, "x", "y", "--out=-")).code).not.toBe(0);
		});
	});

	test("the real target list keeps the VM's behaviour: with the laptop turned off, the VM deploys as before", async () => {
		const machine = makeMachine();
		const sshLog = addSshStub(machine);
		const { dir, sha: running } = await makeRepository();
		const sha = await commitChanges(dir, ["docs/notes.md"]);
		seedRunning(machine.root, running);
		seedRunning(vmRoot(machine), running);
		const backend = startBackend({ deployRoot: vmRoot(machine) });
		// The public examples stand in for an operator's untracked list; never read this checkout's private config.
		mkdirSync(join(dir, "deploy", "local"), { recursive: true });
		cpSync(join(DEPLOY_DIR, "targets.example.json"), join(dir, "deploy", "local", "targets.json"));
		const { DEPLOY_TARGETS_FILE: _, ...environment } = fullDeployEnvironment(machine, sshLog, backend);

		const result = await run(["bash", join(dir, "deploy", "deploy.sh"), sha], { ...environment, DEPLOY_LAPTOP_ENABLED: "0" });

		expect(result.code).toBe(0);
		expect(result.stdout).toMatch(/VM backend: nothing it runs changed since/);
		expect(result.stdout).toContain("deployed");
		expect(readFileSync(sshLog, "utf8")).toContain("mkdir -p $HOME/.local/share/aiki-deploy/tools");
		// The VM's commands are sent unchanged: no bash wrapper and no extra environment.
		expect(readFileSync(sshLog, "utf8")).not.toContain("bash -c '");
		expect(readFileSync(sshLog, "utf8")).not.toContain("DEPLOY_SURVIVE_DISCONNECT");
		expect(readJson<RecordedStatus>(join(vmRoot(machine), "deploy-status.json"))).toMatchObject({ state: "ok", commit: sha, backendUnchanged: true });
	}, 30_000);

});

describe("vapid-key.sh", () => {
	/** The key file a backend writes: mode 0600, two base64url parts. */
	const keyJson = (name: string): string =>
		`${JSON.stringify({ version: 1, publicKey: `${name}-public`, privateKey: `${name}-private` }, null, "\t")}\n`;

	/** A host with its key file and a VM home the ssh stub runs commands in. */
	function shareMachine(key: string | null, vmKey: string | null): {
		machine: Machine;
		vmKeyFile: string;
		sshLog: string;
	} {
		const machine = makeMachine();
		const keyFile = join(machine.home, ".local", "share", "aiki", "notifications", "vapid.json");
		const vmKeyFile = join(machine.dir, "vm-home", ".local", "share", "aiki", "notifications", "vapid.json");
		if (key !== null) {
			mkdirSync(join(keyFile, ".."), { recursive: true, mode: 0o700 });
			writeFileSync(keyFile, key, { mode: 0o600 });
		}
		if (vmKey !== null) {
			mkdirSync(join(vmKeyFile, ".."), { recursive: true, mode: 0o700 });
			writeFileSync(vmKeyFile, vmKey, { mode: 0o600 });
		}
		mkdirSync(join(machine.dir, "vm-home"), { recursive: true });
		// ssh for the VM: run the command locally, with a HOME of its own, and keep a log of what was asked.
		writeScript(join(machine.bin, "ssh"), 'printf "%s\n" "$2" >> "$STUB_SSH_LOG"' + "\n" + 'exec env HOME="$STUB_VM_HOME" bash -c "$2"');
		const sshLog = join(machine.dir, "vapid-ssh.log");
		writeFileSync(sshLog, "");
		return { machine, vmKeyFile, sshLog };
	}

	function runShare(machine: Machine, sshLog: string): Promise<Run> {
		return run(["bash", VAPID_KEY, "user@vm.example.test"], {
			HOME: machine.home,
			PATH: `${machine.bin}:${process.env.PATH ?? ""}`,
			STUB_SSH_LOG: sshLog,
			STUB_VM_HOME: join(machine.dir, "vm-home"),
		});
	}

	test("copies the host key to a VM that has none, privately, and leaves an identical one alone", async () => {
		const hostKey = keyJson("host");
		const { machine, vmKeyFile, sshLog } = shareMachine(hostKey, null);
		const first = await runShare(machine, sshLog);
		expect(first.code).toBe(0);
		expect(first.stdout).toContain("copied the key to user@vm.example.test");
		expect(readFileSync(vmKeyFile, "utf8")).toBe(hostKey);
		expect(statSync(vmKeyFile).mode & 0o777).toBe(0o600);

		const again = await runShare(machine, sshLog);
		expect(again.code).toBe(0);
		expect(again.stdout).toContain("already has this key");
		expect(readFileSync(vmKeyFile, "utf8")).toBe(hostKey);
	});

	test("replaces a VM key that differs from the host's", async () => {
		const hostKey = keyJson("host");
		const { machine, vmKeyFile, sshLog } = shareMachine(hostKey, keyJson("vm"));
		const result = await runShare(machine, sshLog);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("replaced the key on user@vm.example.test");
		expect(result.stdout).toContain("must subscribe again");
		expect(readFileSync(vmKeyFile, "utf8")).toBe(hostKey);
		expect(statSync(vmKeyFile).mode & 0o777).toBe(0o600);
	});

	test("says so and touches nothing when the host has no key yet", async () => {
		const vmKey = keyJson("vm");
		const { machine, vmKeyFile, sshLog } = shareMachine(null, vmKey);
		const result = await runShare(machine, sshLog);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("creates one at its next start");
		expect(readFileSync(vmKeyFile, "utf8")).toBe(vmKey);
		expect(readFileSync(sshLog, "utf8")).toBe("");
	});
});


describe("watch.sh catch-up", () => {
	/** A repository holding this deploy/ with a deploy.sh that only logs how it was called and exits with `code`. */
	async function watchedRepository(code: number): Promise<{ dir: string; log: string; sha: string }> {
		const dir = temporaryDirectory("demo-watch-repo.");
		cpSync(DEPLOY_DIR, join(dir, "deploy"), { recursive: true, filter: (source) => source !== join(DEPLOY_DIR, "local") });
		const log = join(dir, "calls.log");
		writeFileSync(log, "");
		writeScript(join(dir, "deploy", "deploy.sh"), `printf '%s\\n' "$*" >> "${log}"\nexit ${code}`);
		const git = (...args: string[]) => run(["git", "-C", dir, ...args]);
		await git("init", "--quiet");
		await git("add", ".");
		await git("-c", "user.name=Deploy Test", "-c", "user.email=deploy@example.test", "commit", "--quiet", "-m", "feat: a commit");
		const sha = (await git("rev-parse", "HEAD")).stdout.trim();
		return { dir, log, sha };
	}

	/** Run the watcher for a few seconds with a short catch-up interval, then stop it. */
	async function watchFor(dir: string, state: string, seconds: number, catchUpSeconds = "1"): Promise<string> {
		const child = Bun.spawn({
			cmd: ["bash", join(dir, "deploy", "watch.sh")],
			env: { ...process.env, XDG_STATE_HOME: state, DEPLOY_REF: "HEAD", DEPLOY_POLL_SECONDS: "1", DEPLOY_CATCHUP_SECONDS: catchUpSeconds },
			stdout: "pipe",
			stderr: "pipe",
		});
		try {
			await Bun.sleep(seconds * 1000);
		} finally {
			child.kill();
			await child.exited;
		}
		return new Response(child.stdout).text();
	}

	function pend(state: string): void {
		const pending = join(state, "aiki-deploy", "pending");
		mkdirSync(pending, { recursive: true });
		writeFileSync(join(pending, "laptop.json"), "{}\n");
	}

	test("publishes a new commit before probing pending targets when catch-up is due", async () => {
		const { dir, log, sha } = await watchedRepository(0);
		const state = temporaryDirectory("demo-watch-state.");
		pend(state);
		writeFileSync(join(state, "aiki-deploy", "last-seen-main"), "previous\n");
		await watchFor(dir, state, 2.5, "0");
		expect(readFileSync(log, "utf8").trim().split("\n").slice(0, 2)).toEqual([sha, `--catch-up ${sha}`]);
	}, 15_000);

	test("does not run a catch-up while nothing is pending", async () => {
		const { dir, log } = await watchedRepository(0);
		const state = temporaryDirectory("demo-watch-state.");
		await watchFor(dir, state, 3.5);
		expect(readFileSync(log, "utf8")).toBe("");
	}, 15_000);

	test("runs a catch-up for the current main while a laptop is pending, every round", async () => {
		const { dir, log, sha } = await watchedRepository(0);
		const state = temporaryDirectory("demo-watch-state.");
		pend(state);
		await watchFor(dir, state, 3.5);
		const calls = readFileSync(log, "utf8").trim().split("\n");
		expect(calls.length).toBeGreaterThanOrEqual(2);
		for (const call of calls) expect(call).toBe(`--catch-up ${sha}`);
	}, 15_000);

	test("does not repeat a catch-up that failed for this commit", async () => {
		const { dir, log, sha } = await watchedRepository(1);
		const state = temporaryDirectory("demo-watch-state.");
		pend(state);
		const output = await watchFor(dir, state, 3.5);
		expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([`--catch-up ${sha}`]);
		expect(output).toContain(`catch-up of ${sha.slice(0, 12)} FAILED (exit 1)`);
	}, 15_000);

	test("treats a deploy that holds the lock (75) as not yet, and tries again", async () => {
		const { dir, log } = await watchedRepository(75);
		const state = temporaryDirectory("demo-watch-state.");
		pend(state);
		const output = await watchFor(dir, state, 3.5);
		expect(readFileSync(log, "utf8").trim().split("\n").length).toBeGreaterThanOrEqual(2);
		expect(output).not.toContain("FAILED");
	}, 15_000);
});
