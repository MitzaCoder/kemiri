import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { childEnvironment } from "../packages/server/src/child-environment.ts";
import { join } from "node:path";

// Bun buffers parallel output by file. Its JUnit report omits import errors, so use
// the uncoloured stderr blocks and require every failure in the final tally to match.
export function failedTestFiles(log: string): string[] {
	const files = new Set<string>();
	let current: string | undefined;
	let failures = 0;
	for (const line of log.split("\n")) {
		// Some Bun modes repeat failed test names just before the totals.
		if (/^\d+ tests? failed:$/.test(line)) break;
		const header = /^([\w./-]+[._](?:test|spec)\.[cm]?[jt]sx?):$/.exec(line);
		if (header) current = header[1];
		if (line.startsWith("(fail) ") || line === "# Unhandled error between tests") {
			if (!current || current.startsWith("/") || current.includes("..")) return [];
			files.add(current);
			failures++;
		}
	}
	const summary = /\n +(\d+) fail\n(?: +\d+ errors?\n)?(?: +(?:\d+ snapshots?, )?\d+ expect\(\) calls?\n)?Ran \d+ tests? across \d+ files?\. \[.*\]\s*$/.exec(log);
	return Number(summary?.[1]) === failures ? [...files] : [];
}

// A killed runner cannot execute finally. Ignore unmarked folders and any run
// whose supervisor or Bun test process might still be alive (including PID reuse).
export function removeInterruptedRuns(temp: string) {
	for (const name of readdirSync(temp)) {
		if (!/^kr-[a-zA-Z0-9]{6}$/.test(name)) continue;
		const root = join(temp, name);
		try {
			const info = lstatSync(root);
			if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077)) continue;
			const marker = join(root, "kemiri-release-pids.json");
			if (!lstatSync(marker).isFile()) continue;
			const pids = JSON.parse(readFileSync(marker, "utf8"));
			if (!Array.isArray(pids) || pids.length !== 2 || !pids.every(pid => {
				if (!Number.isSafeInteger(pid) || pid <= 0) return false;
				try { process.kill(pid, 0); return false; }
				catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH"; }
			})) continue;
			rmSync(root, { recursive: true, force: true });
		} catch { /* Missing, unreadable or concurrently removed. */ }
	}
}

async function runTests(...args: string[]) {
	const host = childEnvironment();
	const root = mkdtempSync("/tmp/kr-");
	function directory(name: string) {
		const path = join(root, name);
		mkdirSync(path);
		return path;
	}
	try {
		const child = Bun.spawn([process.execPath, "test", "--timeout=15000", ...args], {
			env: {
				PATH: host.PATH,
				USER: host.USER,
				// Release CI installs a pinned headless shell outside PATH.
				CHROMIUM_BIN: host.CHROMIUM_BIN,
				CHROMIUM_NO_SANDBOX: host.CHROMIUM_NO_SANDBOX,
				HOME: directory("home"),
				TMPDIR: directory("t"),
				XDG_CONFIG_HOME: directory("config"),
				XDG_DATA_HOME: directory("data"),
				XDG_CACHE_HOME: directory("cache"),
				XDG_STATE_HOME: directory("state"),
				TEST_VITE_CACHE_ROOT: directory("vite"),
			},
			stdout: "inherit", stderr: "pipe",
		});
		writeFileSync(join(root, "kemiri-release-pids.json"), JSON.stringify([process.pid, child.pid]));
		const chunks: Uint8Array[] = [];
		for await (const chunk of child.stderr) {
			process.stderr.write(chunk);
			chunks.push(chunk);
		}
		return { code: await child.exited, log: Buffer.concat(chunks).toString() };
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

async function main() {
	process.umask(0o022);
	removeInterruptedRuns("/tmp");
	const workers = Math.min(12, availableParallelism());
	const result = await runTests(`--parallel=${workers}`);
	if (result.code === 0) return 0;
	const files = failedTestFiles(result.log);
	if (result.code !== 1 || !files.length) {
		console.error("Incomplete or unrecognized test failure. Cannot safely retry.");
		return 1;
	}
	const failed = [];
	for (const file of files) {
		console.error(`Retrying alone: ${file}`);
		if ((await runTests(`./${file}`)).code !== 0) failed.push(file);
	}
	console.error("Unstable tests (retried alone):\n" + files.join("\n"));
	if (failed.length) console.error("Still failing alone:\n" + failed.join("\n"));
	return failed.length ? 1 : 0;
}

if (import.meta.main) process.exitCode = await main();
