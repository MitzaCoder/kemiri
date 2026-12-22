import { afterAll, expect, test } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { AgentExecutionEnv } from "../src/agent-execution-env.ts";
import { builtinSkillsDirectory } from "../src/builtin-skills.ts";
import { childEnvironment } from "../src/child-environment.ts";

// A space in the path, as in macOS's "Application Support", and nothing on PATH that could be Bun.
const root = mkdtempSync(join(tmpdir(), "skill commands-"));
const skills = builtinSkillsDirectory(join(root, "config"));
const path = join(root, "path"), project = join(root, "project");
mkdirSync(path);
mkdirSync(project);
symlinkSync(Bun.which("sh")!, join(path, "sh"));
writeFileSync(join(project, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
writeFileSync(join(project, "preload.ts"), 'console.log("PROJECT_PRELOAD_RAN")\n');
afterAll(() => rmSync(root, { recursive: true, force: true }));

const search = `'${join(skills, "internet-search/kemiri-web-search")}'`;
const reader = `'${join(skills, "url-to-markdown/kemiri-read-url")}'`;

test("every command the two skills show is one the server supplies", () => {
	for (const skill of ["internet-search", "url-to-markdown"]) {
		const text = readFileSync(join(skills, skill, "SKILL.md"), "utf8");
		expect(text).not.toMatch(/\bbun (?:scripts|\.\.)\//);
		const commands = [...text.matchAll(/(?:^|`)(\.{1,2}\/[\w./-]*kemiri-[\w-]+)/gm)].map(match => match[1]!);
		expect(commands.length).toBeGreaterThan(0);
		for (const command of commands) {
			const file = resolve(skills, skill, command);
			expect(existsSync(file), command).toBeTrue();
			expect(statSync(file).mode & 0o777).toBe(0o700);
			expect(dirname(file).startsWith(skills)).toBeTrue();
		}
	}
});

test("both commands run in an agent shell without Bun, and leave nothing behind in it", async () => {
	let output = "";
	const result = await new AgentExecutionEnv({ cwd: project }).exec([
		"command -v bun || echo NO_BUN_ON_PATH",
		`${search} --help`,
		`${reader} --help`,
		`${search} 'no key is set, so nothing is sent'`,
		'echo "AGENT_BUN_BE_BUN=${BUN_BE_BUN-unset}"',
	].join("\n"), {
		inheritEnv: false,
		env: { PATH: path, HOME: join(root, "home") },
		onOutput: text => { output += text; },
	}, BACKGROUND_CONTEXT);
	expect(result.ok).toBeTrue();
	for (const expected of ["NO_BUN_ON_PATH", "Usage: kemiri-web-search", "Usage: kemiri-read-url", "No Brave Search API key is set", "AGENT_BUN_BE_BUN=unset"]) {
		expect(output).toContain(expected);
	}
	expect(output).not.toContain("PROJECT_PRELOAD_RAN");
});

test("an outside agent's own shell, with its private home, runs them by path", () => {
	const run = Bun.spawnSync(["/bin/sh", "-c", `${search} --help && ${reader} --help`], {
		cwd: project, env: { PATH: path, HOME: join(root, "profile"), LANG: "C.UTF-8", TMPDIR: root },
	});
	expect(run.exitCode, run.stderr.toString()).toBe(0);
	expect(run.stdout.toString()).toContain("Usage: kemiri-read-url");
});

test("the read command a search result prints is the one that exists", async () => {
	const { formatLeads } = await import(join(skills, "internet-search/scripts/results.ts"));
	const { parseArgs } = await import(join(skills, "internet-search/scripts/search.ts"));
	const shown: string = formatLeads({ web: { results: [{ title: "Synthetic", url: "https://example.org/" }] } }, parseArgs(["q"]), new Date());
	const printed = /Read: (.*) 'https:\/\/example\.org\/'/.exec(shown)?.[1];
	expect(printed).toBe(reader);
});

test("programs a skill starts do not inherit the switch that made Kemiri act as Bun", () => {
	expect(childEnvironment({ BUN_BE_BUN: "1", PATH: "/usr/bin" })).not.toHaveProperty("BUN_BE_BUN");
});
