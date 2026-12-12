import { join } from "node:path";
import { AntigravityInstaller } from "../antigravity-install.ts";
import { childEnvironment } from "../child-environment.ts";
import { writeJsonFile } from "../fs-json.ts";
import { serverSettings } from "../server-settings.ts";
import { loginAntigravity } from "./antigravity-login.ts";
import { officialAgentEnvironment } from "./auth.ts";
import { OfficialAgentAuthError } from "./auth-error.ts";
import type { OfficialAgentDefinition } from "./definition.ts";

export const ANTIGRAVITY_PROVIDER = "antigravity";

// Google Developer API Standard USD/1M rates. Gemini 4 uses implicit caching, not separately billed cache writes.
// The High choices select thinking effort, not a different API model. Do not map multi-model orchestrators.
function gemini4Rates(modelId: string, at: number) {
	switch (modelId) {
		case "gemini-4-neon":
		case "gemini-4-neon-high":
			// https://ai.google.dev/gemini-api/docs/pricing#gemini-4-neon
			return { input: 3, output: 15, cacheRead: 0.15, cacheWrite: 0 };
		case "gemini-4-hydrogen":
		case "gemini-4-hydrogen-high":
			// https://ai.google.dev/gemini-api/docs/pricing#gemini-4-hydrogen
			return { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 0 };
		case "gemini-4-argon":
		case "gemini-4-argon-high":
		case "gemini-4-carbon":
		case "gemini-4-carbon-high":
			// https://ai.google.dev/gemini-api/docs/pricing#gemini-4-argon
			// https://ai.google.dev/gemini-api/docs/pricing#gemini-4-carbon
			return at < Date.UTC(2026, 11, 1)
				? { input: 2, output: 10, cacheRead: 0.10, cacheWrite: 0 }
				: { input: 4, output: 20, cacheRead: 0.20, cacheWrite: 0 };
	}
}

export function antigravityDefinition(dataDir: string, command = serverSettings.KEMIRI_ANTIGRAVITY_COMMAND?.trim(), installer = new AntigravityInstaller({ dataDir })): OfficialAgentDefinition {
	const executable = () => command ? Bun.which(command, { PATH: childEnvironment().PATH ?? "" }) : null;
	return {
		id: ANTIGRAVITY_PROVIDER,
		name: "Google Antigravity (official agent)",
		vendor: "Google",
		transport: "acp",
		pinnedVersion: installer.pin.version,
		subscriptionWarning: "",
		models: [
			{ id: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
			{ id: "gemini-4-neon", name: "Gemini 4 Neon" },
			{ id: "gemini-4-argon", name: "Gemini 4 Argon" },
			{ id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
			{ id: "gemini-4-carbon", name: "Gemini 4 Carbon" },
			{ id: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
			{ id: "gemini-pro-orchestrator-argon", name: "Orchestrator (Argon)" },
			{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
			{ id: "claude-opus-5-5", name: "Claude Opus 5.5" },
			{ id: "gemini-3.7-flash", name: "Gemini 3.7 Flash" },
			{ id: "gemini-3.6-flash", name: "Gemini 3.6 Flash" },
			{ id: "gemini-3.1-pro", name: "Gemini 3.1 Pro" },
		],
		modelRates: gemini4Rates,
		separateThoughtTokens: true,
		apiKeyName: "Gemini API key",
		apiKeyMethod: "gemini-api-key",
		subscriptionMethod: "oauth-personal",
		subscriptionName: "Google AI subscription",
		signInRequired: "Antigravity needs a login. Sign in again under Settings → Accounts and API keys, or set a Gemini API key.",
		loginSubscription(binary, profile, scratch, interaction) {
			return loginAntigravity(binary, [...this.launchArgs(profile), "--login"], scratch,
				{ ...officialAgentEnvironment(profile, scratch), ...this.environment(profile, { mode: "subscription" }) }, interaction);
		},
		async install(onInstalling) {
			if (!command) {
				if (await installer.installedVersion() === null) onInstalling?.(`Installing Antigravity ${installer.pin.version}…`);
				try { return await installer.ensure(); }
				catch (error) {
					if (error instanceof OfficialAgentAuthError) throw error;
					throw new OfficialAgentAuthError("Antigravity could not install. Check that the backend's data directory is writable and has space.");
				}
			}
			const binary = executable();
			if (!binary) throw new OfficialAgentAuthError("The backend's KEMIRI_ANTIGRAVITY_COMMAND override is not executable.");
			return binary;
		},
		installedVersion() {
			if (!command) return installer.installedVersion();
			// Catalog reads must not launch an override (which may be an arbitrary admin-supplied program).
			return Promise.resolve(null);
		},
		launchArgs: profile => ["acp", "--gemini-dir", profile, "--app-data-dir", "antigravity-acp", "--sandbox"],
		async prepareProfile(profile, login) {
			await writeJsonFile(join(profile, "antigravity-acp", "settings.json"), {
				auth: { type: login.mode === "api-key" ? "gemini-api-key" : "oauth-personal" },
				// Native Auto mode can grant out-of-workspace reads and some sandbox bypasses.
				agentMode: "",
				// Let the native sandbox decide which terminal operations remain inside its scope.
				// Its documented fallback when the sandbox is unavailable is request-review.
				toolPermission: "proceed-in-sandbox",
			});
		},
		environment(profile, login) {
			return {
				GEMINI_HOME: profile,
				AGY_ACP_FORCE_FILE_STORAGE: "1",
				AGY_CLI_DISABLE_AUTO_UPDATE: "1",
				...(login.mode === "api-key" ? { GEMINI_API_KEY: login.key } : {}),
			};
		},
	};
}
