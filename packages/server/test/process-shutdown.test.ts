import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createSetup } from "./support.ts";

function pidAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

test("stop closes the HTTP listener first and finishes within the shutdown deadline even when cleanup hangs", async () => {
	const logs: string[] = [];
	const setup = await createSetup({ auth: { controlSocket: true }, log: (message) => logs.push(message) });
	cleanups.push(() => setup.cleanup());

	// Confirm the HTTP listener and owner control socket are live before shutdown.
	const before = await fetch(`${setup.server.url}/auth/status`, { signal: AbortSignal.timeout(2000) });
	expect(before.status).toBe(200);
	expect(existsSync(join(setup.dataDir, "auth.sock"))).toBe(true);

	// Simulate a stuck task/project close that never resolves.
	const originalCloseAll = setup.server.manager.closeAll.bind(setup.server.manager);
	setup.server.manager.closeAll = () => new Promise<void>(() => {});

	const started = performance.now();
	const stopPromise = (setup.server.stop as (options?: { timeoutMs?: number }) => Promise<void>)({ timeoutMs: 400 });

	// The HTTP listener must stop answering immediately, before the shutdown deadline.
	await Bun.sleep(50);
	let httpStillReachable = false;
	try {
		await fetch(`${setup.server.url}/auth/status`, { signal: AbortSignal.timeout(300) });
		httpStillReachable = true;
	} catch {
		httpStillReachable = false;
	}
	expect(httpStillReachable).toBe(false);

	// Bounded shutdown must finish instead of hanging forever.
	const finished = await Promise.race([
		stopPromise.then(() => "stopped" as const),
		Bun.sleep(2000).then(() => "hung" as const),
	]);
	const elapsedMs = performance.now() - started;
	expect(finished).toBe("stopped");
	expect(elapsedMs).toBeLessThan(2000);
	expect(existsSync(join(setup.dataDir, "auth.sock"))).toBe(false);

	// Restore so cleanup closes anything remaining safely.
	setup.server.manager.closeAll = originalCloseAll;
	await originalCloseAll();
}, 15_000);

test("SIGTERM stops a server process with a hung close within the bounded deadline", async () => {
	const root = await mkdtemp(join(tmpdir(), "kemiri-sigterm-test-"));
	cleanups.push(() => rm(root, { recursive: true, force: true }));
	const dataDir = join(root, "data");
	const configDir = join(root, "config");
	const agentDir = join(root, "agent");
	const claudeDir = join(root, "claude");
	for (const dir of [dataDir, configDir, agentDir, claudeDir]) await mkdir(dir, { recursive: true });

	const mainPath = resolve(import.meta.dir, "../src/main.ts");
	const serverPath = resolve(import.meta.dir, "../src/server.ts");
	const script = `
		import { startServer } from ${JSON.stringify(serverPath)};
		import { registerShutdownHandlers } from ${JSON.stringify(mainPath)};
		const server = await startServer({
			dataDir: ${JSON.stringify(dataDir)},
			configDir: ${JSON.stringify(configDir)},
			agentDir: ${JSON.stringify(agentDir)},
			claudeDir: ${JSON.stringify(claudeDir)},
			hostname: "127.0.0.1",
			port: 0,
			requestLog: false,
			auth: { mode: "off", controlSocket: true },
		});
		server.manager.closeAll = () => new Promise(() => {});
		registerShutdownHandlers(server, { timeoutMs: 400 });
		console.log("READY " + server.url);
	`;

	const child = Bun.spawn([process.execPath, "-e", script], {
		env: {
			PATH: process.env.PATH,
			HOME: root,
			USER: process.env.USER ?? "test",
			TMPDIR: tmpdir(),
		},
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	cleanups.push(async () => {
		if (child.exitCode === null && child.signalCode === null) {
			try { child.kill("SIGKILL"); } catch { /* already gone */ }
			await child.exited;
		}
	});

	let out = "";
	const errPromise = new Response(child.stderr).text();
	const ready = Promise.withResolvers<string>();
	const reader = (async () => {
		for await (const chunk of child.stdout) {
			out += new TextDecoder().decode(chunk);
			const match = out.match(/READY (http:\/\/\S+)/);
			if (match) ready.resolve(match[1]!);
		}
	})();
	const url = await Promise.race([
		ready.promise,
		Bun.sleep(10_000).then(() => { throw new Error(`Child server never became ready. Output: ${out}`); }),
	]);

	expect((await fetch(`${url}/auth/status`, { signal: AbortSignal.timeout(2000) })).status).toBe(200);

	child.kill("SIGTERM");

	// Listener must drop immediately, before the 400ms grace deadline finishes.
	await Bun.sleep(100);
	let reachableAfterSigterm = false;
	try {
		await fetch(`${url}/auth/status`, { signal: AbortSignal.timeout(300) });
		reachableAfterSigterm = true;
	} catch {
		reachableAfterSigterm = false;
	}
	expect(reachableAfterSigterm).toBe(false);

	// Process must exit on its own within 3s without needing SIGKILL.
	const outcome = await Promise.race([
		child.exited.then((code) => ({ exited: true as const, code })),
		Bun.sleep(3000).then(() => ({ exited: false as const, code: null })),
	]);
	expect(outcome.exited).toBe(true);
	expect(outcome.code).not.toBe(0);
	await reader;
	const err = await errPromise;
	expect(out + err).toContain("SIGTERM, closing");
	expect(existsSync(join(dataDir, "auth.sock"))).toBe(false);
}, 15_000);

test("hung early teardown phase does not skip terminals, MCP servers, memory, or request log close", async () => {
	const terminalPidFile = join(tmpdir(), `kemiri-term-shutdown-${crypto.randomUUID()}.pid`);
	const setup = await createSetup({
		auth: { controlSocket: true },
		terminals: {
			multiplexer: "none",
			command: [process.execPath, "-e", `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(terminalPidFile)}, String(process.pid)); await new Promise(() => {});`],
		},
	});
	const mcpSpawnFile = join(setup.root, "mcp-spawns.log");
	let terminalPid = 0;
	let mcpPid = 0;
	cleanups.push(async () => {
		if (terminalPid > 0 && pidAlive(terminalPid)) {
			try { process.kill(terminalPid, "SIGKILL"); } catch { /* already gone */ }
		}
		if (mcpPid > 0 && pidAlive(mcpPid)) {
			try { process.kill(-mcpPid, "SIGKILL"); } catch { /* already gone */ }
			try { process.kill(mcpPid, "SIGKILL"); } catch { /* already gone */ }
		}
		await rm(terminalPidFile, { force: true });
		await setup.cleanup();
	});

	// Attach a live terminal PTY child process.
	await setup.server.terminals!.open({ cols: 80, rows: 24 }, {
		output: () => undefined,
		resync: () => undefined,
		closed: () => undefined,
	});
	for (let i = 0; i < 60 && !existsSync(terminalPidFile); i++) await Bun.sleep(50);
	terminalPid = Number((await readFile(terminalPidFile, "utf8")).trim());
	expect(pidAlive(terminalPid)).toBe(true);

	// Connect a live stdio MCP server child process.
	const mcp = setup.server.manager.mcp!;
	await mcp.add({
		serverId: "shutdownstdio",
		name: "Shutdown stdio",
		command: { command: process.execPath, args: [join(import.meta.dir, "fixtures/mcp-stdio.ts")], cwd: setup.projectDir },
		env: { SPAWN_FILE: mcpSpawnFile },
		confirmed: true,
	});
	expect((await mcp.refresh("shutdownstdio")).status).toBe("connected");
	mcpPid = Number((await readFile(mcpSpawnFile, "utf8")).trim().split("\n")[0]);
	expect(pidAlive(mcpPid)).toBe(true);

	// Spy on memory.close and requestLog.close, and hang notifications.flush (an early phase).
	let memoryClosed = false;
	let requestLogClosed = false;
	const origMemoryClose = setup.server.memory.close.bind(setup.server.memory);
	setup.server.memory.close = async () => {
		memoryClosed = true;
		await origMemoryClose();
	};
	const origRequestLogClose = setup.server.requestLog!.close.bind(setup.server.requestLog);
	setup.server.requestLog!.close = async () => {
		requestLogClosed = true;
		await origRequestLogClose();
	};
	setup.server.notifications.flush = () => new Promise<void>(() => {});

	const started = performance.now();
	await setup.server.stop({ timeoutMs: 600 });
	expect(performance.now() - started).toBeLessThan(2_500);

	// Every later resource-releasing phase must still have run within the shutdown deadline.
	expect(pidAlive(terminalPid)).toBe(false);
	expect(pidAlive(mcpPid)).toBe(false);
	expect(memoryClosed).toBe(true);
	expect(requestLogClosed).toBe(true);
	expect(existsSync(join(setup.dataDir, "auth.sock"))).toBe(false);
}, 15_000);

test("hung manager.closeAll does not skip terminals, MCP servers, or request log close", async () => {
	const terminalPidFile = join(tmpdir(), `kemiri-term-closeall-${crypto.randomUUID()}.pid`);
	const setup = await createSetup({
		auth: { controlSocket: true },
		terminals: {
			multiplexer: "none",
			command: [process.execPath, "-e", `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(terminalPidFile)}, String(process.pid)); await new Promise(() => {});`],
		},
	});
	const mcpSpawnFile = join(setup.root, "mcp-spawns-closeall.log");
	let terminalPid = 0;
	let mcpPid = 0;
	const originalCloseAll = setup.server.manager.closeAll.bind(setup.server.manager);
	cleanups.push(async () => {
		setup.server.manager.closeAll = originalCloseAll;
		await originalCloseAll();
		if (terminalPid > 0 && pidAlive(terminalPid)) {
			try { process.kill(terminalPid, "SIGKILL"); } catch { /* already gone */ }
		}
		if (mcpPid > 0 && pidAlive(mcpPid)) {
			try { process.kill(-mcpPid, "SIGKILL"); } catch { /* already gone */ }
			try { process.kill(mcpPid, "SIGKILL"); } catch { /* already gone */ }
		}
		await rm(terminalPidFile, { force: true });
		await setup.cleanup();
	});

	await setup.server.terminals!.open({ cols: 80, rows: 24 }, {
		output: () => undefined,
		resync: () => undefined,
		closed: () => undefined,
	});
	for (let i = 0; i < 60 && !existsSync(terminalPidFile); i++) await Bun.sleep(50);
	terminalPid = Number((await readFile(terminalPidFile, "utf8")).trim());
	expect(pidAlive(terminalPid)).toBe(true);

	const mcp = setup.server.manager.mcp!;
	await mcp.add({
		serverId: "shutdowncloseall",
		name: "Shutdown stdio closeAll",
		command: { command: process.execPath, args: [join(import.meta.dir, "fixtures/mcp-stdio.ts")], cwd: setup.projectDir },
		env: { SPAWN_FILE: mcpSpawnFile },
		confirmed: true,
	});
	expect((await mcp.refresh("shutdowncloseall")).status).toBe("connected");
	mcpPid = Number((await readFile(mcpSpawnFile, "utf8")).trim().split("\n")[0]);
	expect(pidAlive(mcpPid)).toBe(true);

	let requestLogClosed = false;
	const origRequestLogClose = setup.server.requestLog!.close.bind(setup.server.requestLog);
	setup.server.requestLog!.close = async () => {
		requestLogClosed = true;
		await origRequestLogClose();
	};
	setup.server.manager.closeAll = () => new Promise<void>(() => {});

	const started = performance.now();
	await setup.server.stop({ timeoutMs: 600 });
	expect(performance.now() - started).toBeLessThan(2_500);

	expect(pidAlive(terminalPid)).toBe(false);
	expect(pidAlive(mcpPid)).toBe(false);
	expect(requestLogClosed).toBe(true);
	expect(existsSync(join(setup.dataDir, "auth.sock"))).toBe(false);
}, 15_000);

test("SIGTERM exits 0 when server shutdown completes cleanly within the deadline", async () => {
	const root = await mkdtemp(join(tmpdir(), "kemiri-sigterm-clean-"));
	cleanups.push(() => rm(root, { recursive: true, force: true }));
	const dataDir = join(root, "data");
	const configDir = join(root, "config");
	const agentDir = join(root, "agent");
	const claudeDir = join(root, "claude");
	for (const dir of [dataDir, configDir, agentDir, claudeDir]) await mkdir(dir, { recursive: true });

	const mainPath = resolve(import.meta.dir, "../src/main.ts");
	const serverPath = resolve(import.meta.dir, "../src/server.ts");
	const script = `
		import { startServer } from ${JSON.stringify(serverPath)};
		import { registerShutdownHandlers } from ${JSON.stringify(mainPath)};
		const server = await startServer({
			dataDir: ${JSON.stringify(dataDir)},
			configDir: ${JSON.stringify(configDir)},
			agentDir: ${JSON.stringify(agentDir)},
			claudeDir: ${JSON.stringify(claudeDir)},
			hostname: "127.0.0.1",
			port: 0,
			requestLog: false,
			auth: { mode: "off", controlSocket: true },
		});
		registerShutdownHandlers(server, { timeoutMs: 3_000 });
		console.log("READY " + server.url);
	`;

	const child = Bun.spawn([process.execPath, "-e", script], {
		env: { PATH: process.env.PATH, HOME: root, USER: process.env.USER ?? "test", TMPDIR: tmpdir() },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	cleanups.push(async () => {
		if (child.exitCode === null && child.signalCode === null) {
			try { child.kill("SIGKILL"); } catch { /* already gone */ }
			await child.exited;
		}
	});

	let out = "";
	const ready = Promise.withResolvers<string>();
	const reader = (async () => {
		for await (const chunk of child.stdout) {
			out += new TextDecoder().decode(chunk);
			const match = out.match(/READY (http:\/\/\S+)/);
			if (match) ready.resolve(match[1]!);
		}
	})();
	await Promise.race([
		ready.promise,
		Bun.sleep(10_000).then(() => { throw new Error(`Child server never became ready. Output: ${out}`); }),
	]);

	child.kill("SIGTERM");
	const outcome = await Promise.race([
		child.exited.then((code) => ({ exited: true as const, code })),
		Bun.sleep(5_000).then(() => ({ exited: false as const, code: null })),
	]);
	expect(outcome.exited).toBe(true);
	expect(outcome.code).toBe(0);
	await reader;
	expect(existsSync(join(dataDir, "auth.sock"))).toBe(false);
}, 15_000);

test("hung apps.stop does not skip terminals, MCP servers, or request log close", async () => {
	const terminalPidFile = join(tmpdir(), `kemiri-term-apps-${crypto.randomUUID()}.pid`);
	const setup = await createSetup({
		auth: { controlSocket: true },
		terminals: {
			multiplexer: "none",
			command: [process.execPath, "-e", `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(terminalPidFile)}, String(process.pid)); await new Promise(() => {});`],
		},
	});
	const mcpSpawnFile = join(setup.root, "mcp-spawns-apps.log");
	let terminalPid = 0;
	let mcpPid = 0;
	cleanups.push(async () => {
		if (terminalPid > 0 && pidAlive(terminalPid)) {
			try { process.kill(terminalPid, "SIGKILL"); } catch { /* already gone */ }
		}
		if (mcpPid > 0 && pidAlive(mcpPid)) {
			try { process.kill(-mcpPid, "SIGKILL"); } catch { /* already gone */ }
			try { process.kill(mcpPid, "SIGKILL"); } catch { /* already gone */ }
		}
		await rm(terminalPidFile, { force: true });
		await setup.cleanup();
	});

	await setup.server.terminals!.open({ cols: 80, rows: 24 }, {
		output: () => undefined,
		resync: () => undefined,
		closed: () => undefined,
	});
	for (let i = 0; i < 60 && !existsSync(terminalPidFile); i++) await Bun.sleep(50);
	terminalPid = Number((await readFile(terminalPidFile, "utf8")).trim());
	expect(pidAlive(terminalPid)).toBe(true);

	const mcp = setup.server.manager.mcp!;
	await mcp.add({
		serverId: "shutdownapps",
		name: "Shutdown apps",
		command: { command: process.execPath, args: [join(import.meta.dir, "fixtures/mcp-stdio.ts")], cwd: setup.projectDir },
		env: { SPAWN_FILE: mcpSpawnFile },
		confirmed: true,
	});
	expect((await mcp.refresh("shutdownapps")).status).toBe("connected");
	mcpPid = Number((await readFile(mcpSpawnFile, "utf8")).trim().split("\n")[0]);
	expect(pidAlive(mcpPid)).toBe(true);

	let requestLogClosed = false;
	const origRequestLogClose = setup.server.requestLog!.close.bind(setup.server.requestLog);
	setup.server.requestLog!.close = async () => {
		requestLogClosed = true;
		await origRequestLogClose();
	};
	// Simulate an AgentApps start poll hanging past the shutdown deadline.
	setup.server.manager.apps!.stop = () => new Promise<void>(() => {});

	const started = performance.now();
	await setup.server.stop({ timeoutMs: 600 });
	expect(performance.now() - started).toBeLessThan(2_500);

	expect(pidAlive(terminalPid)).toBe(false);
	expect(pidAlive(mcpPid)).toBe(false);
	expect(requestLogClosed).toBe(true);
	expect(existsSync(join(setup.dataDir, "auth.sock"))).toBe(false);
}, 15_000);
