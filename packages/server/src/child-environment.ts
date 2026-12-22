import type { CredentialStore } from "@earendil-works/pi-ai";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { privateSetting } from "./environment-aliases.ts";
/**
 * Environment for every host command (agent tools, terminals and the backend's own command-line helpers).
 * No installation setting is a child setting. The sole AIKI_* allowlisted value is a marker we create, not copy:
 * a nested entry point skips automatic server.env discovery, but still accepts an explicitly supplied env file.
 * HOME/PATH/XDG, locale, SSH/provider/tooling variables and worker-selected HARNESS_ANDROID_DEVICE stay intact.
 */
export function childEnvironment(
	env: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
	const child: Record<string, string> = {};
	for (const [name, value] of Object.entries(env)) {
		if (value !== undefined && !privateSetting(name)) child[name] = value;
	}
	// A skill command sets this to make a compiled Kemiri act as Bun. What that skill starts must not inherit it.
	delete child.BUN_BE_BUN;
	child.AIKI_CHILD_PROCESS = "1";
	child.KEMIRI_CHILD_PROCESS = "1";
	return child;
}

export const BRAVE_CREDENTIAL = "brave-search";

/** Resolve for each agent command or private HOME worker launch, never for terminals or host helpers. */
export async function isolatedSearchEnvironment(host = childEnvironment(), credentials?: CredentialStore): Promise<Record<string, string>> {
	const stored = await credentials?.read(BRAVE_CREDENTIAL);
	if (stored?.type === "api_key" && stored.key) return { BRAVE_SEARCH_API_KEY: stored.key };
	const inherited = host.BRAVE_SEARCH_API_KEY?.trim() || host.BRAVE_API_KEY?.trim();
	if (inherited) return { BRAVE_SEARCH_API_KEY: inherited };
	for (const root of [host.XDG_CONFIG_HOME, host.HOME && join(host.HOME, ".config")]) {
		if (!root || !isAbsolute(root)) continue;
		const key = (await readFile(join(root, "brave-search", "api-key"), "utf8").catch(() => "")).trim();
		if (key && !/[\0\r\n]/.test(key)) return { BRAVE_SEARCH_API_KEY: key };
	}
	return {};
}
