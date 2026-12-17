import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveConfigDir, resolveDataDir } from "../src/data-dir.ts";
import { loadServerEnv, resolvedServerConfig } from "../src/server-env.ts";

const roots: string[] = [];
afterEach(async () => {
	for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function makeHome() {
	const home = await mkdtemp(join(tmpdir(), "kemiri-install-record-"));
	roots.push(home);
	return home;
}

test("resolves data and config folders from a legacy .aiki-install.json before falling back to defaults", async () => {
	const home = await makeHome();
	const installRoot = join(home, ".local", "share", "aiki");
	const recordedData = join(installRoot, "data");
	const recordedConfig = join(home, ".config", "aiki");
	await mkdir(recordedData, { recursive: true });
	await mkdir(recordedConfig, { recursive: true });
	await writeFile(join(installRoot, ".aiki-managed"), "aiki-installer-v1\n");
	await writeFile(
		join(installRoot, ".aiki-install.json"),
		JSON.stringify({
			root: installRoot,
			data: recordedData,
			config: recordedConfig,
			launcher: join(home, ".local", "bin", "kemiri"),
			version: "v0.1.0-pilot.8",
		}),
	);
	await writeFile(join(recordedConfig, "server.env"), "KEMIRI_PORT=19432\n");

	// Started by hand without KEMIRI_DATA_DIR or KEMIRI_INSTALL_DIR.
	const env = { HOME: home };
	expect(resolveDataDir(env)).toBe(recordedData);
	expect(resolveConfigDir(env)).toBe(recordedConfig);
	const loaded = loadServerEnv(env, { readOnly: true });
	expect(loaded.KEMIRI_PORT).toBe("19432");
	expect(resolvedServerConfig(loaded).dataDir).toBe(recordedData);
	expect(existsSync(join(home, ".local", "share", "kemiri"))).toBe(false);
});

test("resolves data folder from canonical kemiri/.aiki-install.json instead of polluting the install root", async () => {
	const home = await makeHome();
	const installRoot = join(home, ".local", "share", "kemiri");
	const recordedData = join(installRoot, "data");
	const recordedConfig = join(home, ".config", "kemiri");
	await mkdir(recordedData, { recursive: true });
	await mkdir(recordedConfig, { recursive: true });
	await writeFile(join(installRoot, ".aiki-managed"), "aiki-installer-v1\n");
	await writeFile(
		join(installRoot, ".aiki-install.json"),
		JSON.stringify({
			root: installRoot,
			data: recordedData,
			config: recordedConfig,
			launcher: join(home, ".local", "bin", "kemiri"),
			version: "v0.1.0-pilot.8",
		}),
	);

	expect(resolveDataDir({ HOME: home })).toBe(recordedData);
	expect(resolveConfigDir({ HOME: home })).toBe(recordedConfig);
	// Explicit KEMIRI_DATA_DIR still wins over the install record.
	expect(resolveDataDir({ HOME: home, KEMIRI_DATA_DIR: join(home, "override-data") })).toBe(join(home, "override-data"));
});

test("legacy install record still wins even if an accidental empty kemiri folder exists", async () => {
	const home = await makeHome();
	const legacyRoot = join(home, ".local", "share", "aiki");
	const recordedData = join(legacyRoot, "data");
	const recordedConfig = join(home, ".config", "aiki");
	await mkdir(recordedData, { recursive: true });
	await mkdir(recordedConfig, { recursive: true });
	await mkdir(join(home, ".local", "share", "kemiri"), { recursive: true });
	await writeFile(join(legacyRoot, ".aiki-managed"), "aiki-installer-v1\n");
	await writeFile(
		join(legacyRoot, ".aiki-install.json"),
		JSON.stringify({
			root: legacyRoot,
			data: recordedData,
			config: recordedConfig,
			launcher: join(home, ".local", "bin", "kemiri"),
			version: "v0.1.0-pilot.8",
		}),
	);

	expect(resolveDataDir({ HOME: home })).toBe(recordedData);
});

test("binary entry started by hand without KEMIRI_DATA_DIR uses the install record and logs the data folder", async () => {
	const home = await makeHome();
	const installRoot = join(home, ".local", "share", "aiki");
	const recordedData = join(installRoot, "data");
	const recordedConfig = join(home, ".config", "aiki");
	await mkdir(recordedData, { recursive: true });
	await mkdir(recordedConfig, { recursive: true });
	await writeFile(join(installRoot, ".aiki-managed"), "aiki-installer-v1\n");
	await writeFile(
		join(installRoot, ".aiki-install.json"),
		JSON.stringify({
			root: installRoot,
			data: recordedData,
			config: recordedConfig,
			launcher: join(home, ".local", "bin", "kemiri"),
			version: "v0.1.0-pilot.8",
		}),
	);

	const binaryMain = resolve(import.meta.dir, "../src/binary-main.ts");
	const child = Bun.spawn([process.execPath, binaryMain, "--print-config"], {
		env: { HOME: home, PATH: process.env.PATH, USER: process.env.USER ?? "test" },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	const [code, out, err] = await Promise.all([
		child.exited,
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
	]);
	expect(err).toBe("");
	expect(code).toBe(0);
	const printed = JSON.parse(out) as { dataDir: string; configDir: string };
	expect(printed.dataDir).toBe(recordedData);
	expect(printed.configDir).toBe(recordedConfig);
	expect(existsSync(join(home, ".local", "share", "kemiri"))).toBe(false);
});

test("direct auth, pair and tailscale commands use the custom binary's owner socket", async () => {
	const home = await makeHome();
	const root = join(home, "custom");
	const data = join(root, "state");
	const config = join(root, "settings");
	await mkdir(data, { recursive: true });
	await writeFile(join(root, ".aiki-install.json"), JSON.stringify({ root, data, config }));
	const received: string[][] = [];
	const socket = Bun.serve({ unix: join(data, "auth.sock"), async fetch(request) {
		received.push((await request.json() as { args: string[] }).args);
		return Response.json({ url: "https://example.test/pair", code: "fixture", mapping: "absent" });
	} });
	try {
		const entry = resolve(import.meta.dir, "../src/binary-main.ts");
		const execPath = join(root, "releases/v0.1.0/kemiri");
		for (const args of [["auth", "status"], ["pair"], ["tailscale", "disable"], ["pair", "--tailscale"]]) {
			const child = Bun.spawn([process.execPath, "-e", `
				import { runBinaryEntry } from ${JSON.stringify(entry)};
				await runBinaryEntry(${JSON.stringify(args)}, { execPath: ${JSON.stringify(execPath)} });
			`], { env: { HOME: home, PATH: process.env.PATH }, stdout: "ignore", stderr: "pipe" });
			const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
			expect(code, stderr).toBe(0);
		}
		expect(received).toEqual([["status"], ["pair", "--local"], ["tailscale", "disable"], ["pair", "--tailscale"]]);
	} finally { await socket.stop(true); }
});

test("child agent processes do not auto-discover the host install record", async () => {
	const home = await makeHome();
	const installRoot = join(home, ".local", "share", "aiki");
	const recordedData = join(installRoot, "data");
	await mkdir(recordedData, { recursive: true });
	await writeFile(
		join(installRoot, ".aiki-install.json"),
		JSON.stringify({
			root: installRoot,
			data: recordedData,
			config: join(home, ".config", "aiki"),
			launcher: join(home, ".local", "bin", "kemiri"),
			version: "v0.1.0-pilot.8",
		}),
	);

	expect(resolveDataDir({ HOME: home, KEMIRI_CHILD_PROCESS: "1" })).not.toBe(recordedData);
});

test("discovers custom --dir install record from binary execPath and rejects ambiguous kemiri+aiki installs", async () => {
	const home = await makeHome();
	const customRoot = join(home, "custom-install");
	const customData = join(customRoot, "data");
	const customConfig = join(customRoot, "config");
	const releaseBin = join(customRoot, "releases", "v0.1.0-pilot.8", "kemiri");
	await mkdir(join(customRoot, "releases", "v0.1.0-pilot.8"), { recursive: true });
	await mkdir(customData, { recursive: true });
	await mkdir(customConfig, { recursive: true });
	await writeFile(releaseBin, "synthetic-binary");
	await writeFile(
		join(customRoot, ".aiki-install.json"),
		JSON.stringify({
			root: customRoot,
			data: customData,
			config: customConfig,
			launcher: join(home, ".local", "bin", "kemiri"),
			version: "v0.1.0-pilot.8",
		}),
	);

	expect(resolveDataDir({ HOME: home }, { execPath: releaseBin })).toBe(customData);
	expect(resolveConfigDir({ HOME: home }, { execPath: releaseBin })).toBe(customConfig);

	// Ambiguous kemiri + aiki default install records fail closed instead of silently picking one.
	for (const name of ["kemiri", "aiki"]) {
		const root = join(home, ".local", "share", name);
		await mkdir(join(root, "data"), { recursive: true });
		await writeFile(
			join(root, ".aiki-install.json"),
			JSON.stringify({
				root,
				data: join(root, "data"),
				config: join(home, ".config", name),
				launcher: join(home, ".local", "bin", "kemiri"),
				version: "v0.1.0-pilot.8",
			}),
		);
	}
	expect(() => resolveDataDir({ HOME: home })).toThrow("Both kemiri and aiki default installations exist");
});

test("binary start without KEMIRI_DATA_DIR logs the recorded data folder and stops cleanly on SIGTERM", async () => {
	const home = await makeHome();
	const installRoot = join(home, ".local", "share", "aiki");
	const recordedData = join(installRoot, "data");
	const recordedConfig = join(home, ".config", "aiki");
	const agentDir = join(home, "agent");
	const claudeDir = join(home, "claude");
	for (const dir of [recordedData, recordedConfig, agentDir, claudeDir]) await mkdir(dir, { recursive: true });
	await writeFile(join(installRoot, ".aiki-managed"), "aiki-installer-v1\n");
	await writeFile(
		join(installRoot, ".aiki-install.json"),
		JSON.stringify({
			root: installRoot,
			data: recordedData,
			config: recordedConfig,
			launcher: join(home, ".local", "bin", "kemiri"),
			version: "v0.1.0-pilot.8",
		}),
	);
	await writeFile(
		join(recordedConfig, "server.env"),
		`KEMIRI_PORT=0\nKEMIRI_AGENT_DIR=${agentDir}\nKEMIRI_CLAUDE_DIR=${claudeDir}\n`,
	);

	const binaryMain = resolve(import.meta.dir, "../src/binary-main.ts");
	const child = Bun.spawn([process.execPath, binaryMain, "start"], {
		env: { HOME: home, PATH: process.env.PATH, USER: process.env.USER ?? "test", TMPDIR: tmpdir() },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	let out = "";
	const errPromise = new Response(child.stderr).text();
	const ready = Promise.withResolvers<void>();
	const reader = (async () => {
		for await (const chunk of child.stdout) {
			out += new TextDecoder().decode(chunk);
			if (out.includes("Kemiri listening on ")) ready.resolve();
		}
	})();
	try {
		await Promise.race([
			ready.promise,
			Bun.sleep(10_000).then(() => { throw new Error(`Server did not start. Output: ${out}`); }),
		]);
		expect(out).toContain(`Kemiri data: ${recordedData}`);
		expect(out).toContain(".aiki-install.json");
		expect(existsSync(join(home, ".local", "share", "kemiri"))).toBe(false);
	} finally {
		child.kill("SIGTERM");
	}
	const code = await Promise.race([
		child.exited,
		Bun.sleep(5_000).then(() => { child.kill("SIGKILL"); return -1; }),
	]);
	await reader;
	const err = await errPromise;
	expect(err).toBe("");
	expect(code).toBe(0);
	expect(out).toContain("SIGTERM, closing");
}, 15_000);
