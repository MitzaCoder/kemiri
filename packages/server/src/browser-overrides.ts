import type { WorkerBrowser, WorkerBrowserAvailability } from "./worker-browser.ts";

/** Recognize explicit shell settings and invocations, not arbitrary mentions in arguments.
 * This is advice, not a shell interpreter: no expansion, script reads or process scans. */
export function browserOverrides(command: string, browser: WorkerBrowser, available?: WorkerBrowserAvailability): string[] {
	const binary = typeof available === "object" ? available.binary : undefined;
	const settings = new Map<string, [string, string | undefined]>([
		["AGENT_BROWSER_ALLOWED_DOMAINS", ["allowed domains", browser.allowedDomains]],
		["AGENT_BROWSER_SESSION", ["session", browser.session]],
		["AGENT_BROWSER_SOCKET_DIR", ["socket directory", browser.socket]],
		["AGENT_BROWSER_EXECUTABLE_PATH", ["browser executable", typeof available === "object" ? available.chromium : undefined]],
		["AGENT_BROWSER_NO_VERSION_CHECK", ["version check", "1"]],
		["AGENT_BROWSER_PROFILE", ["profile", ""]],
		["BROWSER_PROOF_DIR", ["proof folder", browser.proof]],
	]);
	const flags = new Map<string, string>([
		["--allowed-domains", "AGENT_BROWSER_ALLOWED_DOMAINS"], ["--session", "AGENT_BROWSER_SESSION"],
		["--profile", "AGENT_BROWSER_PROFILE"], ["--executable-path", "AGENT_BROWSER_EXECUTABLE_PATH"],
	]);
	const changed = new Set<string>();
	function check(key: string, value: string) {
		const setting = settings.get(key);
		if (setting && value !== setting[1] && value !== `$${key}` && value !== `\${${key}}`) changed.add(setting[0]);
	}
	const aliases = new Map<string, string>();
	function inspect(words: string[]) {
		let index = 0;
		for (; index < words.length; index++) {
			const word = words[index]!;
			if (["env", "export", "exec", "command"].includes(word)) continue;
			if (word === "timeout") { index++; continue; }
			const assignment = /^(\w+)=(.*)$/s.exec(word);
			if (!assignment) break;
			check(assignment[1]!, assignment[2]!);
			aliases.set(`$${assignment[1]}`, assignment[2]!);
		}
		const name = words[index];
		if (!name) return;
		const executable = aliases.get(name) ?? name;
		if (executable !== "ab" && executable !== browser.launcher) {
			if (executable !== binary && !/(^|\/)agent-browser$/.test(executable)) return;
			changed.add("launcher");
		}
		for (index++; index < words.length; index++) {
			const word = words[index]!;
			if (word === "--") break;
			const [flag, value] = word.split(/=(.*)/s);
			if (flag === "--session-name") changed.add("saved session");
			const key = flags.get(flag!);
			if (key) check(key, value ?? words[++index] ?? "");
			if (flag === "--auto-connect" || flag === "--cdp") changed.add("browser connection");
		}
	}
	// Ignore here-documents used as data. Keep shell scripts and the manual launcher recipe.
	const shell = command.replace(/<<-?\s*['"]?(\w+)['"]?[^\n]*\n([\s\S]*?)^\t*\1$/gm,
		(_match, _delimiter, body: string) => /^(?:#!.*sh|\s*exec\s)/m.test(body) ? `\n${body}` : "\n");
	let words: string[] = [];
	for (const [token] of shell.replace(/\\\n/g, "").matchAll(/#[^\n]*|[;|&\n()]|(?:'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^\s'"\\;|&()])+/g)) {
		if (token.startsWith("#")) continue;
		if (/^[;|&\n()]$/.test(token)) { inspect(words); words = []; }
		else words.push(token.replace(/['"]/g, ""));
	}
	inspect(words);
	return [...changed];
}
