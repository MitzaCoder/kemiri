import { OFFICIAL_AGENT_MCP_COMMAND, runOfficialAgentMcpCommand } from "./official-agents/mcp-bridge-command.ts";
import { DEFAULT_SHUTDOWN_TIMEOUT_MS, formatDataDirLog, resolveDataDirWithSource, resolveHostname, resolvePort, resolveShutdownTimeoutMs } from "./data-dir.ts";
import { ALLOWED_ORIGINS_ENV } from "./origins.ts";
import { loadServerEnv, resolvedServerConfig } from "./server-env.ts";
import { configureServerSettings, serverSettings } from "./server-settings.ts";

export function registerShutdownHandlers(
	server: { stop(options?: { timeoutMs?: number; throwOnTimeout?: boolean }): Promise<void> },
	options: {
		timeoutMs?: number;
		exit?: (code: number) => void;
		log?: (message: string) => void;
		error?: (message: string, cause?: unknown) => void;
	} = {},
): () => void {
	const timeoutMs = options.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
	const exit = options.exit ?? ((code: number) => process.exit(code));
	const log = options.log ?? ((message: string) => console.log(message));
	const reportError = options.error ?? ((message: string, cause?: unknown) => console.error(message, cause));
	let stopping = false;
	async function stop(signal: string): Promise<void> {
		if (stopping) return;
		stopping = true;
		log(`Kemiri: ${signal}, closing`);
		// Hard exit backstop so SIGTERM/SIGINT always terminates the process even if cleanup hangs.
		const hardTimer = setTimeout(() => {
			reportError(`Kemiri: shutdown exceeded ${timeoutMs}ms deadline, forcing exit`);
			exit(1);
		}, timeoutMs + 1000);
		try {
			await server.stop({ timeoutMs, throwOnTimeout: true });
			clearTimeout(hardTimer);
			exit(0);
		} catch (error) {
			clearTimeout(hardTimer);
			reportError("Kemiri: shutdown failed", error);
			exit(1);
		}
	}
	const onSigint = () => void stop("SIGINT");
	const onSigterm = () => void stop("SIGTERM");
	process.on("SIGINT", onSigint);
	process.on("SIGTERM", onSigterm);
	return () => {
		process.off("SIGINT", onSigint);
		process.off("SIGTERM", onSigterm);
	};
}

export async function runServerEntry(
	settings: Readonly<Record<string, string | undefined>> | undefined = undefined,
	args: readonly string[] = process.argv.slice(2),
): Promise<void> {
	if (args[0] === OFFICIAL_AGENT_MCP_COMMAND) return runOfficialAgentMcpCommand(serverSettings);
	if (args[0] === "tailscale" || (args[0] === "pair" && args.includes("--tailscale"))) {
		const { runTailscaleCli, runTailnetPairCli } = await import("./tailscale-cli.ts");
		const run = args[0] === "tailscale" ? runTailscaleCli : runTailnetPairCli;
		return run(args.slice(1), settings ?? loadServerEnv(undefined, { readOnly: true }));
	}
	configureServerSettings(settings ?? loadServerEnv());
	if (args.includes("--print-config")) {
		console.log(JSON.stringify(resolvedServerConfig(), null, 2));
		return;
	}
	if (args[0] === "auth") {
		// The owner CLI reads the same private env file, so it reaches the same data directory and socket.
		const { runAuthCli } = await import("./device-auth-cli.ts");
		await runAuthCli(args.slice(1));
	} else {
		const dataDirInfo = resolveDataDirWithSource();
		const shutdownTimeoutMs = resolveShutdownTimeoutMs();
		console.log(formatDataDirLog(dataDirInfo));
		// Import only after the private env file: persistent identities are registered at module initialization.
		const { startServer } = await import("./server.ts");
		const server = await startServer({
			dataDir: dataDirInfo.path,
			hostname: resolveHostname(),
			port: resolvePort(),
			shutdownTimeoutMs,
			...(serverSettings.KEMIRI_WEB_DIR ? { webDir: serverSettings.KEMIRI_WEB_DIR } : {}),
		});

		registerShutdownHandlers(server, { timeoutMs: shutdownTimeoutMs });

		const origins =
			server.allowedOrigins.length === 0
				? `none from a browser (${ALLOWED_ORIGINS_ENV} unset); native clients still need device auth when required`
				: server.allowedOrigins.join(", ");
		console.log(`Kemiri listening on ${server.url} (data: ${server.dataDir}; browser origins: ${origins})`);
	}

}

if (import.meta.main) await runServerEntry();
