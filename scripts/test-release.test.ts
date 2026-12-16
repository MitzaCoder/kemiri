import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { failedTestFiles } from "./test-release.ts";

test("an incomplete run or unattributed failure cannot turn green on retry", () => {
	const partial = "fixture.test.ts:\n(fail) example\n";
	expect(failedTestFiles(partial)).toEqual([]);
	expect(failedTestFiles(`${partial}\n1 tests failed:\n(fail) example\n\n 1 fail\n 1 snapshots, 3 expect() calls\nRan 1 test across 1 file. [10ms]\n`)).toEqual(["fixture.test.ts"]);
	expect(failedTestFiles(`${partial}\n 2 fail\nRan 2 tests across 1 file. [10ms]\n`)).toEqual([]);
});

test.each([false, true])("release gate retries a file once in a fresh home (persistent: %s)", (persistent) => {
	const cwd = mkdtempSync("/tmp/test-release-fixture-");
	try {
		writeFileSync(join(cwd, "fixture.test.ts"), `
			import { test, expect } from "bun:test";
			import { appendFileSync, existsSync } from "node:fs";
			const retry = existsSync("homes");
			appendFileSync("homes", process.env.HOME + "\\n");
			test("one", () => expect(retry).toBe(true));
			test("two", () => expect(retry && !${persistent}).toBe(true));
		`);
		const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "test-release.ts")], { cwd });
		expect(result.stderr.toString()).toContain("Unstable tests (retried alone):\nfixture.test.ts");
		expect(result.exitCode).toBe(persistent ? 1 : 0);
		const paths = readFileSync(join(cwd, "homes"), "utf8").trim().split("\n");
		expect(paths).toHaveLength(2);
		expect(paths[0]).not.toBe(paths[1]);
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});
