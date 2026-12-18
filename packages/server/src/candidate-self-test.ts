import { accessSync, constants, existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { childEnvironment } from "./child-environment.ts";
import type { SelfTestReport } from "./self-test.ts";

export type CandidateSelfTestResult = {
	/** `failed`: the candidate is defective here, so the release is set aside. `inconclusive`: say so and stop, set nothing aside.
	 * `skipped`: the candidate predates self-test, so nothing was learned. */
	status: "passed" | "failed" | "inconclusive" | "skipped";
	code: string;
	summary: string;
	report?: SelfTestReport;
};

function executable(path: string): boolean {
	try { accessSync(path, constants.X_OK); return true; } catch { return false; }
}

/** How to start a staged release's CLI: its standalone binary, or its scripts with the pinned Bun it was staged with. */
export function candidateCommand(root: string, release: string): string[] | undefined {
	for (const name of ["kemiri", "aiki"]) if (executable(join(release, name))) return [join(release, name)];
	const script = join(release, "scripts/aiki.ts");
	if (!existsSync(script)) return undefined;
	const pinned = /export const BUN_VERSION = "([^"]+)"/.exec(readFileSync(script, "utf8"))?.[1];
	const runtimes = join(root, "runtime");
	const names = existsSync(runtimes) ? readdirSync(runtimes).filter(name => name.startsWith("bun-")) : [];
	const chosen = pinned && names.includes(`bun-${pinned}`) ? `bun-${pinned}` : names.sort().at(-1);
	const bun = chosen ? join(runtimes, chosen, "bin/bun") : undefined;
	return bun && executable(bun) ? [bun, script] : undefined;
}

function parseReport(text: string): SelfTestReport | undefined {
	for (const line of text.split("\n").reverse()) {
		if (!line.startsWith("{")) continue;
		try {
			const value = JSON.parse(line) as SelfTestReport;
			if (value.kemiriSelfTest === 1 && Array.isArray(value.checks)) return value;
		} catch { /* Not the report line. */ }
	}
	return undefined;
}

/**
 * Run the staged candidate's own `self-test` while the old release keeps serving. The candidate must reach its checks
 * on its own SQLite, its own OS libraries and clones of the real stores. Nothing is stopped and no live file is written.
 */
export async function runCandidateSelfTest(options: {
	root: string;
	release: string;
	dataDir: string;
	env?: Record<string, string | undefined>;
	timeoutMs?: number;
}): Promise<CandidateSelfTestResult> {
	const command = candidateCommand(options.root, options.release);
	if (!command) return { status: "failed", code: "not_runnable", summary: "The staged release has no program Kemiri can run." };
	let child: ReturnType<typeof Bun.spawn>;
	try {
		child = Bun.spawn([...command, "self-test", "--data", options.dataDir], {
			env: { ...childEnvironment(), ...options.env, KEMIRI_INSTALL_DIR: options.root }, stdin: "ignore", stdout: "pipe", stderr: "pipe",
		});
	} catch (error) {
		return { status: "failed", code: "not_runnable", summary: `The staged release could not start: ${error instanceof Error ? error.message : String(error)}`.slice(0, 400) };
	}
	let timedOut = false;
	const timer = setTimeout(() => { timedOut = true; try { child.kill("SIGKILL"); } catch { /* Already exited. */ } }, options.timeoutMs ?? 120_000);
	try {
		const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout as ReadableStream).text(), new Response(child.stderr as ReadableStream).text()]);
		if (timedOut) return { status: "inconclusive", code: "timeout", summary: "The release's self-test did not finish in time. Nothing was changed; try again later." };
		const report = parseReport(stdout);
		if (report) {
			if (code === 0 && report.ok === true && report.checks.length && report.checks.every(check => check.ok === true)) return { status: "passed", code: "ok", summary: "The staged release passed its self-test.", report };
			const failing = report.checks.find(check => !check.ok);
			return { status: "failed", code: failing?.code ?? "self_test_failed", summary: `The staged release failed its self-test (${failing?.name ?? "unknown check"}): ${failing?.detail ?? "no detail"}`.slice(0, 500), report };
		}
		// Releases before self-test print their usage and exit 0; a release that cannot even run exits non-zero without a report.
		if (code === 0 && /^Usage: (kemiri|aiki) start\|/m.test(stdout)) return { status: "skipped", code: "unsupported", summary: "The staged release has no self-test." };
		const signalled = (child as { signalCode?: string | null }).signalCode;
		return { status: "failed", code: signalled ? "crashed" : "not_runnable", summary: `The staged release could not run its self-test (${signalled ?? `exit ${code}`}): ${stderr.trim().split("\n").at(-1) ?? ""}`.slice(0, 500) };
	} finally { clearTimeout(timer); }
}
