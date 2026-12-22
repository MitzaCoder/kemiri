import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serviceSteps } from "./aiki.ts";

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const cli = resolve(import.meta.dir, "aiki.ts");
async function setup() {
	const home = await mkdtemp(join(tmpdir(), "aiki-cli-")); roots.push(home);
	const root = join(home, "Aiki's files");
	const config = join(root, "config");
	const launcher = join(home, ".local/bin/kemiri");
	await mkdir(root, { recursive: true });
	await mkdir(join(home, "bin"));
	await writeFile(join(root, ".aiki-managed"), "aiki-installer-v1\n");
	async function run(...args: string[]) {
		const child = Bun.spawn([process.execPath, cli, ...args], {
			env: { HOME: home, PATH: `${join(home, "bin")}:${process.env.PATH}`, KEMIRI_INSTALL_DIR: root, KEMIRI_UPDATE_CHILD: "1", KEMIRI_NO_BROWSER: "1", KEMIRI_DATA_DIR: join(home, "foreign-data"), KEMIRI_CONFIG_DIR: join(home, "foreign-config"), KEMIRI_ENV_FILE: join(home, "foreign.env") },
			stdout: "pipe", stderr: "pipe",
		});
		const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
		return { code, out, err };
	}
	async function release(version: string) {
		const path = join(root, "releases", version);
		await mkdir(join(path, "packages/server/src"), { recursive: true });
		await writeFile(join(path, ".ready"), version);
		await writeFile(join(path, "packages/server/src/main.ts"), `export async function runServerEntry(settings) { await Bun.write(settings.KEMIRI_DATA_DIR + '/observed.json', JSON.stringify({data:settings.KEMIRI_DATA_DIR, config:settings.KEMIRI_CONFIG_DIR, host:settings.KEMIRI_HOST})); await Bun.write(settings.KEMIRI_DATA_DIR + '/settings-check.json', JSON.stringify({privateSetting:settings.KEMIRI_FUTURE_SETTING, nativeSetting:process.env.KEMIRI_FUTURE_SETTING ?? null})); }`);
		return run("activate", root, config, version, launcher);
	}
	return { root, home, config, launcher, run, release };
}

test("doctor explains the cleanup limit when Git lacks verbatim patch IDs", async () => {
	const fixture = await setup();
	await fixture.release("v0.1.0");
	const git = join(fixture.home, "bin/git");
	await writeFile(git, `#!/bin/sh
case "$*" in
	--version) echo 'git version 2.34.1' ;;
	'patch-id --verbatim') exit 129 ;;
	*) exit 1 ;;
esac
`, { mode: 0o755 });
	const result = await fixture.run("doctor");
	expect(result.code).toBe(0);
	expect(result.out).toContain("git version 2.34.1");
	expect(result.out).toContain("Comparing rewritten changes needs Git 2.38 or newer");
});

test("activation is idempotent; update/rollback retain one previous code release", async () => {
	const fixture = await setup();
	expect((await fixture.release("v0.1.0")).code).toBe(0);
	expect((await fixture.release("v0.1.0")).code).toBe(0);
	expect(existsSync(join(fixture.root, "previous"))).toBe(false);
	expect((await fixture.release("v0.2.0")).code).toBe(0);
	expect((await fixture.run("version")).out).toContain("v0.2.0");
	expect((await fixture.run("rollback")).code).toBe(0);
	expect((await fixture.run("version")).out).toContain("v0.1.0");
	expect((await fixture.release("v0.3.0")).code).toBe(0);
	expect(existsSync(join(fixture.root, "releases/v0.2.0"))).toBe(false);
});

const SCHEMA_2_COPY = "session.sqlite.schema-2-2026-12-01T10-20-30.000Z-00000000-0000-4000-8000-000000000000.backup";
function store(path: string, schema: number, deadline?: "waiting" | "terminal") {
	const db = new DatabaseSync(path);
	try {
		db.exec(`CREATE TABLE durable_schema (singleton INTEGER, version INTEGER); INSERT INTO durable_schema VALUES (1, ${schema});
			CREATE TABLE tasks (kind TEXT, status TEXT);`);
		if (deadline) db.prepare("INSERT INTO tasks VALUES ('pi.codemode.deadline', ?)").run(deadline);
	} finally { db.close(); }
}
async function installed(from: string, to: string) {
	const fixture = await setup();
	await fixture.release(from);
	await fixture.release(to);
	const project = async (id: string) => {
		const folder = join(fixture.root, "data/projects", id);
		await mkdir(folder, { recursive: true });
		await writeFile(join(folder, "project.json"), JSON.stringify({ name: `${id} notes` }));
		return folder;
	};
	return { ...fixture, project };
}

/** What `kemiri service install` leaves behind, without calling a service manager. */
async function installService(fixture: { home: string; root: string }) {
	const definition = join(fixture.home, "aiki-local.service");
	await writeFile(definition, "synthetic service definition\n");
	await writeFile(join(fixture.root, ".service-path"), definition);
	return definition;
}

test("going back to pilot.8 prints commands which put each converted project's older copy back", async () => {
	const fixture = await installed("v0.1.0-pilot.8", "v0.1.0-pilot.11");
	const converted = await fixture.project("converted");
	store(join(converted, "session.sqlite"), 3);
	store(join(converted, SCHEMA_2_COPY), 2);
	const untouched = await fixture.project("untouched");
	store(join(untouched, "session.sqlite"), 2);
	const added = await fixture.project("added");
	store(join(added, "session.sqlite"), 3);
	const { code, out } = await fixture.run("rollback");
	expect(code).toBe(0);
	expect(out).toContain("Do not start Kemiri yet. v0.1.0-pilot.8 cannot open 1 project");
	expect(out).toContain('cannot open "added notes": there is no older copy');
	expect(out).not.toContain("untouched notes");
	expect(out).toContain("kemiri service install");
	const command = out.split("\n").find(line => line.startsWith("cd "))!;
	expect(await Bun.spawn(["sh", "-c", command]).exited).toBe(0);
	const schema = (path: string) => {
		const db = new DatabaseSync(path, { readOnly: true });
		try { return db.prepare("SELECT version FROM durable_schema").get()?.version; } finally { db.close(); }
	};
	expect(schema(join(converted, "session.sqlite"))).toBe(2);
	const kept = (await readdir(converted)).find(name => name.startsWith("newer-"))!;
	expect(schema(join(converted, kept, "session.sqlite"))).toBe(3);
});

test("going back to pilot.8 when nothing was converted asks for no restore", async () => {
	const fixture = await installed("v0.1.0-pilot.8", "v0.1.0-pilot.11");
	store(join(await fixture.project("untouched"), "session.sqlite"), 2);
	const { out } = await fixture.run("rollback");
	expect(out).toContain("None of your projects was converted");
	expect(out).toContain("Start Kemiri:");
	expect(out).not.toContain("cd ");
});

test("going back to pilot.10 keeps the converted data and names only the unfinished script limit", async () => {
	const fixture = await installed("v0.1.0-pilot.10", "v0.1.0-pilot.11");
	const finished = await fixture.project("finished");
	store(join(finished, "session.sqlite"), 3, "terminal");
	store(join(finished, SCHEMA_2_COPY), 2);
	store(join(await fixture.project("waiting"), "session.sqlite"), 3, "waiting");
	const { code, out, err } = await fixture.run("rollback");
	expect({ code, err }).toEqual({ code: 0, err: "" });
	expect(out).toContain("v0.1.0-pilot.10 reads your projects as they are. Do not put back any older copy.");
	expect(out).toContain('in "waiting notes", a script with a time limit');
	expect(out).not.toContain("finished notes");
	expect(out).not.toContain("cd ");
});

test("an older supervisor still running gets stop, rollback and start steps at once", async () => {
	const fixture = await installed("v0.1.0-pilot.10", "v0.1.0-pilot.11");
	await installService(fixture);
	await writeFile(join(fixture.root, "supervisor.pid"), String(process.pid));
	const started = performance.now();
	const { code, err } = await fixture.run("rollback");
	expect(performance.now() - started).toBeLessThan(10_000);
	expect(code).toBe(1);
	expect(err).toContain("has not been fully restarted since the update");
	expect(err).toContain("Nothing was changed");
	expect(err).toContain("systemctl --user stop aiki-local.service");
	expect(err).toContain("kemiri rollback");
	expect(err).toContain("systemctl --user start aiki-local.service");
	expect(existsSync(join(fixture.root, "rollback-request.json"))).toBe(false);
	expect((await fixture.run("version")).out).toContain("v0.1.0-pilot.11");
});

test("start steps name the user service only while it is installed", async () => {
	const fixture = await setup();
	await fixture.release("v0.1.0");
	await fixture.release("v0.2.0");
	const definition = await installService(fixture);
	// Stopped or running, an installed service is started by the service manager.
	const linux = serviceSteps(fixture.root, "linux");
	expect(linux.stop.join("\n")).toContain("systemctl --user stop aiki-local.service");
	expect(linux.start.join("\n")).toContain("systemctl --user start aiki-local.service");
	const mac = serviceSteps(fixture.root, "darwin");
	expect(mac.stop.join("\n")).toContain("launchctl bootout gui/$(id -u)/io.github.mitzacoder.aiki.local");
	expect(mac.start.join("\n")).toContain("launchctl bootstrap gui/$(id -u)");
	expect(mac.start.join("\n")).toContain("aiki-local.service'");
	// `kemiri service remove` deletes both the definition and the record; a hand-deleted definition counts too.
	await rm(definition);
	for (const platform of ["linux", "darwin"]) {
		const steps = serviceSteps(fixture.root, platform);
		const printed = [...steps.stop, ...steps.start].join("\n");
		expect(printed).not.toMatch(/systemctl|launchctl/);
		expect(steps.start.join("\n")).toContain("kemiri start");
		expect(steps.start.join("\n")).toContain("kemiri service install");
	}
	await rm(join(fixture.root, ".service-path"));
	const { code, out } = await fixture.run("rollback");
	expect(code).toBe(0);
	expect(out).toContain("Start Kemiri:");
	expect(out).toContain("kemiri service install");
	expect(out).not.toMatch(/systemctl|launchctl/);
});

test("status during a paused update names the recovery page and only the choices offered", async () => {
	const fixture = await setup();
	await fixture.release("v0.1.0");
	const paused = (options: string[]) => writeFile(join(fixture.root, "self-update-recovery-mode.json"),
		JSON.stringify({ fromVersion: "v0.1.0", toVersion: "v0.2.0", options }));
	await writeFile(join(fixture.root, "supervisor.pid"), String(process.pid));
	await paused(["restore_backups", "continue_with_new", "keep_data"]);
	const waiting = await fixture.run("status");
	expect(waiting.code).toBe(1);
	expect(waiting.out).toContain("The update to v0.2.0 failed and is paused.");
	expect(waiting.out).toContain("recovery page on this computer: http://127.0.0.1:7317");
	expect(waiting.out).toContain("kemiri rollback --keep-data");
	expect(waiting.out).toContain("kemiri rollback --restore-backups");
	expect(waiting.out).not.toMatch(/kemiri start|continue/);

	await paused([]);
	const inspection = await fixture.run("status");
	expect(inspection.out).toContain("ask for help");
	expect(inspection.out).not.toMatch(/kemiri rollback|kemiri start/);

	// Stopped during the pause: no page is served, and the choice only takes effect once Kemiri starts.
	await rm(join(fixture.root, "supervisor.pid"));
	await paused(["restore_backups", "keep_data"]);
	const stopped = await fixture.run("status");
	expect(stopped.out).not.toContain("recovery page");
	expect(stopped.out.indexOf("kemiri rollback")).toBeLessThan(stopped.out.indexOf("kemiri start"));
});

test("installed start ignores inherited backend data/config/env-file paths", async () => {
	const fixture = await setup(); await fixture.release("v0.1.0");
	await writeFile(join(fixture.config, "server.env"), "KEMIRI_FUTURE_SETTING=synthetic-private\nKEMIRI_PORT=18475\n");
	const started = await fixture.run("start");
	expect(started.err).toBe(""); expect(started.code).toBe(0);
	expect(JSON.parse(await readFile(join(fixture.root, "data/observed.json"), "utf8"))).toEqual({ data: join(fixture.root, "data"), config: fixture.config, host: "127.0.0.1" });
	expect(JSON.parse(await readFile(join(fixture.root, "data/settings-check.json"), "utf8"))).toEqual({ privateSetting: "synthetic-private", nativeSetting: null });
	expect((await fixture.run("open")).out).toContain("http://127.0.0.1:18475");
	expect(existsSync(join(fixture.home, "foreign-data"))).toBe(false);
	expect(existsSync(join(fixture.root, "server.pid"))).toBe(false);
});

test("running process blocks activation and rollback without changing selected code", async () => {
	const fixture = await setup(); await fixture.release("v0.1.0");
	await writeFile(join(fixture.root, "server.pid"), String(process.pid));
	expect((await fixture.release("v0.2.0")).err).toContain("Kemiri is running");
	expect((await fixture.run("rollback")).code).toBe(1);
	expect((await fixture.run("version")).out).toContain("v0.1.0");
});

test("an unavailable user service session leaves no unit and does not block uninstall", async () => {
	if (process.platform !== "linux") return;
	const fixture = await setup(); await fixture.release("v0.1.0");
	// A fixture command only: never contact the host's service manager.
	await writeFile(join(fixture.home, "bin/systemctl"), "#!/bin/sh\nprintf '%s %s %s\\n' \"${KEMIRI_DATA_DIR-unset}\" \"${KEMIRI_ENV_FILE-unset}\" \"${KEMIRI_CHILD_PROCESS-unset}\" > \"$HOME/command-environment.txt\"\necho 'synthetic unavailable user session' >&2\nexit 1\n", { mode: 0o755 });
	expect((await fixture.run("service", "install")).code).toBe(1);
	expect((await readFile(join(fixture.home, "command-environment.txt"), "utf8")).trim()).toBe("unset unset 1");
	expect(existsSync(join(fixture.home, ".config/systemd/user/aiki-local.service"))).toBe(false);
	expect(existsSync(join(fixture.root, ".service-path"))).toBe(false);
	expect((await fixture.run("uninstall", fixture.root, "0")).code).toBe(0);
});

test("uninstall preserves data/config, then reinstall and purge remove only installation state", async () => {
	const fixture = await setup(); await fixture.release("v0.1.0");
	await mkdir(join(fixture.root, "data")); await mkdir(fixture.config, { recursive: true });
	await writeFile(join(fixture.root, "data/keep"), "synthetic conversation");
	await writeFile(join(fixture.config, "keep"), "synthetic configuration");
	await writeFile(join(fixture.home, "repository"), "keep repository");
	expect((await fixture.run("uninstall", fixture.root, "0")).code).toBe(0);
	expect(existsSync(fixture.launcher)).toBe(false);
	expect(existsSync(join(fixture.root, "data/keep"))).toBe(true);
	expect(existsSync(join(fixture.config, "keep"))).toBe(true);
	expect((await fixture.release("v0.2.0")).code).toBe(0);
	expect((await fixture.run("uninstall", fixture.root, "1")).code).toBe(0);
	expect(existsSync(join(fixture.root, "data"))).toBe(false);
	expect(existsSync(fixture.config)).toBe(false);
	expect(existsSync(join(fixture.home, "repository"))).toBe(true);
});


test("activation installs only kemiri, retains a recorded launcher and refuses collisions before swapping", async () => {
	const fixture = await setup(); expect((await fixture.release("v0.1.0")).code).toBe(0);
	const canonical = join(fixture.home, ".local/bin/kemiri");
	expect(await readFile(canonical, "utf8")).toContain(`# Aiki launcher: ${fixture.root}`);
	const custom = join(fixture.home, "bin/custom-launcher");
	await writeFile(custom, await readFile(fixture.launcher));
	expect(existsSync(join(fixture.home, ".local/bin/aiki"))).toBe(false);
	const metadataFile = join(fixture.root, ".aiki-install.json");
	const recorded = JSON.parse(await readFile(metadataFile, "utf8")); recorded.launcher = custom;
	await writeFile(metadataFile, JSON.stringify(recorded));
	const servicePath = join(fixture.home, ".config/systemd/user/aiki-local.service");
	await writeFile(join(fixture.root, ".service-path"), servicePath);
	expect((await fixture.release("v0.2.0")).code).toBe(0);
	expect(JSON.parse(await readFile(metadataFile, "utf8")).launcher).toBe(custom);
	expect(await readFile(join(fixture.root, ".service-path"), "utf8")).toBe(servicePath);
	await writeFile(canonical, "unrelated command");
	expect((await fixture.release("v0.3.0")).err).toContain("refusing to overwrite");
	expect(JSON.parse(await readFile(metadataFile, "utf8")).version).toBe("v0.2.0");
	expect(await readFile(canonical, "utf8")).toBe("unrelated command");
});

test("update removes only its owned old command and rewrites recorded service launcher", async () => {
 const f=await setup(); await f.release("v0.1.0");
 const legacy=join(f.home,".local/bin/aiki"), metadataFile=join(f.root,".aiki-install.json");
 await symlink(f.launcher,legacy);
 const recorded=JSON.parse(await readFile(metadataFile,"utf8")); recorded.launcher=legacy;
 await writeFile(metadataFile,JSON.stringify(recorded));
 const unit=join(f.home,"owned.service"); await writeFile(unit,`ExecStart=${legacy} start\n`); await writeFile(join(f.root,".service-path"),unit);
 expect((await f.release("v0.2.0")).code).toBe(0);
 expect(existsSync(legacy)).toBe(false); expect(existsSync(f.launcher)).toBe(true);
 expect(JSON.parse(await readFile(metadataFile,"utf8")).launcher).toBe(f.launcher);
 expect(await readFile(unit,"utf8")).toBe(`ExecStart=${f.launcher} start\n`);
 await writeFile(legacy,"unrelated command");
 expect((await f.release("v0.3.0")).code).toBe(0);
 expect(await readFile(legacy,"utf8")).toBe("unrelated command");
});
