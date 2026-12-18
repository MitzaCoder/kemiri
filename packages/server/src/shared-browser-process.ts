/**
 * The shared browser's Chromium: one process per backend with one lasting profile folder under the backend's data
 * directory. It is started detached, so a backend restart or deploy leaves it running, and found again through the
 * profile's `DevToolsActivePort` file. A planned stop uses `Browser.close`, which lets Chromium write its cookies.
 *
 * Kemiri's own launcher: this module sets the flags itself and never inherits `AGENT_BROWSER_ALLOWED_DOMAINS` or any
 * other worker-browser setting. The pinned CLI refuses an allowed-domains list together with `--cdp`.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { childEnvironment } from "./child-environment.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { CdpConnection } from "./shared-browser-cdp.ts";
import { runUserScopeCommand } from "./managed-app-process.ts";
import { scopeCommand, UserScopeProbe, userScopeEnvironment } from "./user-scopes.ts";

export type ChromiumHandle = { port: number; wsUrl: string; version: string; pid: number | undefined; adopted: boolean };
type ChromiumRecord = { pid: number | undefined; port: number; startedAt: string };

export const CHROMIUM_FLAGS = [
	"--headless=new",
	"--no-first-run",
	"--no-default-browser-check",
	"--disable-background-networking",
	"--disable-features=Translate,MediaRouter,OptimizationHints",
	"--password-store=basic",
	// A page cannot find the machine's addresses through WebRTC.
	"--webrtc-ip-handling-policy=disable_non_proxied_udp",
	"--window-size=1280,800",
] as const;

export async function chromiumVersionOf(port: number): Promise<{ webSocketDebuggerUrl: string; browser: string } | undefined> {
	try {
		const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2_000) });
		if (!response.ok) return undefined;
		const body = await response.json() as { webSocketDebuggerUrl?: string; Browser?: string };
		return typeof body.webSocketDebuggerUrl === "string" ? { webSocketDebuggerUrl: body.webSocketDebuggerUrl, browser: String(body.Browser ?? "") } : undefined;
	} catch { return undefined; }
}

function readEndpoint(profile: string): { port: number } | undefined {
	try {
		const [port] = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n");
		const number = Number(port);
		return Number.isInteger(number) && number > 0 && number < 65536 ? { port: number } : undefined;
	} catch { return undefined; }
}

export class ChromiumProcess {
	readonly profile: string;
	readonly #recordPath: string;
	readonly #scope: UserScopeProbe;
	#ensuring: Promise<ChromiumHandle> | undefined;
	/** The Chromium this object last started or adopted, so a planned stop still finds it after its profile folder is gone. */
	#known: ChromiumHandle | undefined;

	constructor(readonly options: {
		directory: string;
		executable: () => string | null;
		log: (message: string) => void;
		/** Test seam: how the process is started. */
		start?: (command: string[], env: Record<string, string | undefined>) => number | undefined;
		scopeName?: string;
	}) {
		this.profile = join(options.directory, "profile");
		this.#recordPath = join(options.directory, "chromium.json");
		this.#scope = new UserScopeProbe(userScopeEnvironment, runUserScopeCommand, reason => options.log(`shared browser: no user scope (${reason}); Chromium will not survive a backend service restart`));
	}

	/** Chromium is running now with this profile; its handle, or undefined. Never starts anything. */
	async adopt(): Promise<ChromiumHandle | undefined> {
		const endpoint = readEndpoint(this.profile);
		if (!endpoint) return undefined;
		const version = await chromiumVersionOf(endpoint.port);
		if (!version) return undefined;
		const record = await readJsonFile(this.#recordPath).catch(() => undefined) as ChromiumRecord | undefined;
		return this.#known = { port: endpoint.port, wsUrl: version.webSocketDebuggerUrl, version: version.browser, pid: record?.port === endpoint.port ? record.pid : undefined, adopted: true };
	}

	/** Adopt a running Chromium or start one. Concurrent callers share one start. `restore` reopens the last session's tabs. */
	ensure(restore = true): Promise<ChromiumHandle> {
		if (!this.#ensuring) this.#ensuring = this.#ensure(restore).finally(() => { this.#ensuring = undefined; });
		return this.#ensuring;
	}

	async #ensure(restore: boolean): Promise<ChromiumHandle> {
		const existing = await this.adopt();
		if (existing) return existing;
		const executable = this.options.executable();
		if (!executable) throw new Error("No Chromium or Chrome was found. Install one or set KEMIRI_BROWSER_EXECUTABLE.");
		await mkdir(this.profile, { recursive: true, mode: 0o700 });
		await rm(join(this.profile, "DevToolsActivePort"), { force: true });
		const args = [`--user-data-dir=${this.profile}`, "--remote-debugging-port=0", ...CHROMIUM_FLAGS,
			...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), ...(restore ? ["--restore-last-session"] : []), "about:blank"];
		const pid = await this.#launch([executable, ...args]);
		for (let attempt = 0; attempt < 150; attempt++) {
			const endpoint = readEndpoint(this.profile);
			const version = endpoint ? await chromiumVersionOf(endpoint.port) : undefined;
			if (endpoint && version) {
				await writeJsonFile(this.#recordPath, { pid, port: endpoint.port, startedAt: new Date().toISOString() } satisfies ChromiumRecord, 0o600);
				return this.#known = { port: endpoint.port, wsUrl: version.webSocketDebuggerUrl, version: version.browser, pid, adopted: false };
			}
			await Bun.sleep(100);
		}
		throw new Error("Chromium did not start");
	}

	async #launch(command: string[]): Promise<number | undefined> {
		const env = userScopeEnvironment();
		if (this.options.start) return this.options.start(command, env);
		const scope = await this.#scope.binary();
		const full = scope ? scopeCommand(scope, command, { unit: this.options.scopeName, description: "Kemiri shared browser" }) : command;
		const child = spawn(full[0]!, full.slice(1), { detached: true, stdio: "ignore", env: { ...childEnvironment(), ...(scope ? env : {}) } });
		child.on("error", error => this.options.log(`shared browser: could not start Chromium: ${error.message}`));
		child.unref();
		return child.pid;
	}

	/** Planned stop: `Browser.close` writes the cookie store, then wait for Chromium to be gone. */
	async close(connection?: CdpConnection): Promise<void> {
		const handle = (await this.adopt()) ?? this.#known;
		if (!handle) return;
		let own = connection;
		try {
			own ??= await CdpConnection.connect(handle.wsUrl, 3_000);
			await own.send("Browser.close", {}, undefined, 5_000).catch(() => undefined);
		} catch { /* Fall through to the signal below. */ }
		if (!connection) own?.close();
		for (let attempt = 0; attempt < 100; attempt++) {
			if (!(await chromiumVersionOf(handle.port))) { this.#known = undefined; await rm(this.#recordPath, { force: true }); return; }
			await Bun.sleep(100);
		}
		if (handle.pid !== undefined && this.#ownsPid(handle.pid)) { try { process.kill(handle.pid, "SIGTERM"); } catch { /* Already gone. */ } }
		this.#known = undefined;
		await rm(this.#recordPath, { force: true });
	}

	/** The pid is a Chromium started with this profile (so a recycled pid is never signalled). */
	#ownsPid(pid: number): boolean {
		try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(`--user-data-dir=${this.profile}`); } catch { return false; }
	}
}
