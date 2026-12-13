import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createSetup } from "./support.ts";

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
	await reader;
	const err = await errPromise;
	expect(out + err).toContain("SIGTERM, closing");
	expect(existsSync(join(dataDir, "auth.sock"))).toBe(false);
}, 15_000);
