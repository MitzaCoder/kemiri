import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { availableParallelism } from "node:os";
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

async function runTests(...args: string[]) {
	const root = mkdtempSync("/tmp/release-tests-");
	function directory(name: string) {
		const path = join(root, name);
		mkdirSync(path);
		return path;
	}
	try {
		const child = Bun.spawn([process.execPath, "test", "--timeout=15000", ...args], {
			env: {
				PATH: process.env.PATH,
				USER: process.env.USER,
				// Release CI installs a pinned headless shell outside PATH.
				CHROMIUM_BIN: process.env.CHROMIUM_BIN,
				CHROMIUM_NO_SANDBOX: process.env.CHROMIUM_NO_SANDBOX,
				HOME: directory("home"),
				TMPDIR: "/tmp",
				XDG_CONFIG_HOME: directory("config"),
				XDG_DATA_HOME: directory("data"),
				XDG_CACHE_HOME: directory("cache"),
				XDG_STATE_HOME: directory("state"),
				TEST_VITE_CACHE_ROOT: directory("vite"),
			},
			stdout: "inherit", stderr: "pipe",
		});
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
