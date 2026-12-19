/** One executable for standalone use and the shared installed lifecycle CLI. */
import { installedCliRequested, runInstalledCli } from "../../../scripts/aiki.ts";
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";
import { registerLazyBedrockProvider } from "@earendil-works/pi-ai/lazy-bedrock-provider";
import { packagedResources } from "./packaged-resources.ts";
import { formatDataDirLog, resolveConfigDir, resolveDataDirWithSource } from "./data-dir.ts";
import { loadServerEnv, resolvedServerConfig } from "./server-env.ts";
import { OFFICIAL_AGENT_MCP_COMMAND } from "./official-agents/mcp-bridge-command.ts";
import { runServerEntry } from "./main.ts";
import { join } from "node:path";
import { STORAGE_MEASURE_CHILD } from "./storage-summary.ts";
import { MANAGED_APP_CHILD } from "./managed-app-process.ts";

registerBunOAuthFlows();
registerLazyBedrockProvider();

export async function runBinaryEntry(
	args = process.argv.slice(2),
	options: { execPath?: string } = {},
): Promise<void> {
	if (args[0] === "--admin-helper") return (await import("./admin-helper.ts")).adminHelper(args[1]);
	if (args[0] === STORAGE_MEASURE_CHILD) return (await import("./storage-measure.ts")).runStorageMeasurement();
	if (args[0] === MANAGED_APP_CHILD) return (await import("./managed-app-child.ts")).runManagedAppChild(args);
	if (args[0] === OFFICIAL_AGENT_MCP_COMMAND) return runServerEntry(undefined, args);
	if (args[0] === "--kemiri-version") { console.log(`Kemiri ${packagedResources.release?.name ?? "development"}\nBun ${Bun.version}`); return; }
	if (installedCliRequested(args)) return runInstalledCli(args);
	const execPath = options.execPath ?? process.execPath;
	const [command = "start", ...rest] = args;
	const tailnetPair = command === "pair" && rest.includes("--tailscale");
	const loaded = loadServerEnv(undefined, { readOnly: command === "tailscale" || tailnetPair, execPath });
	if (command === "version" || command === "--version") {
		console.log(`Kemiri ${packagedResources.release?.name ?? "development"}\nBun ${Bun.version}`);
		return;
	}
	// Downstream owner commands do not have the executable path to rediscover a custom installation.
	const dataDirInfo = resolveDataDirWithSource(loaded, { execPath });
	const settings = {
		...loaded, KEMIRI_WEB_DIR: loaded.KEMIRI_WEB_DIR || "embedded",
		KEMIRI_CONFIG_DIR: resolveConfigDir(loaded, { execPath }),
		...(dataDirInfo.source === "install-record" ? { KEMIRI_DATA_DIR: dataDirInfo.path } : {}),
	};
	if (command === "status" || command === "health-check") {
		if (loaded.KEMIRI_CHILD_PROCESS === "1" && !loaded.KEMIRI_ENV_FILE?.trim() && !loaded.KEMIRI_DATA_DIR?.trim()) {
			throw new Error("Owner CLI from an agent requires explicit KEMIRI_ENV_FILE or KEMIRI_DATA_DIR");
		}
		const config = resolvedServerConfig(settings, { execPath });
		for (const type of ["hello", "server.status"]) {
			const response = await fetch("http://localhost/", {
				unix: join(config.dataDir, "auth.sock"), method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ args: ["health-check", JSON.stringify({ type, id: "binary-health", protocolVersion: 1 })] }),
				signal: AbortSignal.timeout(5000),
			});
			const result = await response.json() as { answer?: { type?: string }; loopbackOrigin?: string };
			if (!response.ok || result.answer?.type !== type) throw new Error(`Backend health check failed (${type})`);
			if (type === "server.status") console.log(command === "status" ? `Running at ${result.loopbackOrigin}` : JSON.stringify(result));
		}
	} else if (command === "auth") await runServerEntry(settings, ["auth", ...rest]);
	else if (command === "tailscale" || tailnetPair) await runServerEntry(settings, [command, ...rest]);
	else if (command === "pair") await runServerEntry(settings, ["auth", "pair", "--local", ...rest]);
	else if (command === "start" || command === "--print-config") {
		if (command === "start") console.log(`${formatDataDirLog(dataDirInfo)}\nKemiri config: ${settings.KEMIRI_CONFIG_DIR}`);
		await runServerEntry(settings, command === "start" ? rest : args);
	} else throw new Error("Usage: kemiri start|status|health-check|version|pair|auth|tailscale [arguments]\nInstaller lifecycle commands are provided by the installed launcher.");
}

if (import.meta.main) {
	try { await runBinaryEntry(); }
	catch (error) { console.error(`kemiri: ${error instanceof Error ? error.message : error}`); process.exitCode = 1; }
}
