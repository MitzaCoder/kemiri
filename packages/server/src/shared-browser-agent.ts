/**
 * Runs the pinned agent-browser CLI for one agent's tab. The CLI is attached to the tab through a private filtering
 * proxy (`--cdp`), so it sees only that tab. The environment is a short list: no Kemiri settings, no provider tokens, and
 * none of the worker launcher's variables (its allowed-domains list is refused together with `--cdp`).
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childEnvironment } from "./child-environment.ts";
import type { BrowserHost, Tab } from "./shared-browser-host.ts";
import { TabProxy } from "./shared-browser-proxy.ts";

export type CliResult = { ok: boolean; text: string; code: number | null; timedOut: boolean };

const MAX_CAPTURE_BYTES = 512 * 1024;

export class AgentBrowserRunner {
	readonly directory: string;
	readonly #proxies = new Map<number, { proxy: TabProxy; generation: number; session: string }>();

	constructor(readonly options: {
		dataDir: string;
		host: BrowserHost;
		command: () => Promise<string | null>;
		log: (message: string) => void;
		/** Observes every DevTools call an agent's CLI makes (tests). */
		onCall?: (method: string, refused: string | undefined) => void;
	}) {
		// Unix sockets need a short path, so the CLI's folders live in the temp directory, owned by this user alone.
		const uid = process.getuid?.() ?? 0;
		this.directory = join(tmpdir(), `ksb-${uid}-${createHash("sha256").update(options.dataDir).digest("hex").slice(0, 8)}`);
	}

	#prepared = false;
	/** The CLI's private folders, made on first use so a backend that never uses the browser leaves nothing behind. */
	#prepare(): void {
		if (this.#prepared) return;
		for (const name of ["", "home", "s", "tmp", "shots"]) mkdirSync(join(this.directory, name), { recursive: true, mode: 0o700 });
		this.#prepared = true;
	}

	#proxy(tab: Tab): { proxy: TabProxy; session: string } {
		const host = this.options.host;
		let entry = this.#proxies.get(tab.tabId);
		if (!entry) {
			const proxy = TabProxy.start({
				upstreamPort: () => host.port, browserVersion: () => host.version ?? "",
				tab: () => { const current = host.tab(tab.tabId); return { targetId: current ? host.targetOf(current) : undefined, url: current?.url ?? "", title: current?.title ?? "" }; },
				capture: params => host.agentScreenshot(tab, params),
				locked: () => !!(tab.control || tab.signIn),
				...(this.options.onCall ? { onCall: this.options.onCall } : {}), log: this.options.log,
			});
			entry = { proxy, generation: host.generation, session: `sb${tab.tabId}x${randomBytes(3).toString("hex")}` };
			this.#proxies.set(tab.tabId, entry);
		}
		return entry;
	}

	/** Only PATH and LANG come from the backend, read through the scrubbed child environment, so no installation setting can reach the CLI. */
	#env(): Record<string, string> {
		const inherited = childEnvironment();
		return {
			PATH: inherited.PATH ?? "/usr/bin:/bin", HOME: join(this.directory, "home"), TMPDIR: join(this.directory, "tmp"),
			AGENT_BROWSER_SOCKET_DIR: join(this.directory, "s"), AGENT_BROWSER_NO_VERSION_CHECK: "1", LANG: inherited.LANG ?? "C.UTF-8",
		};
	}

	/** A file path for a screenshot of this tab, in a folder `artifact_save` accepts (the temp directory). */
	screenshotPath(tab: Tab): string { const signal = tab.abort.signal;
		this.#prepare(); return join(this.directory, "shots", `tab${tab.tabId}-${Date.now()}.png`); }

	async #runCli(binary: string, args: string[], timeoutMs: number, signal: AbortSignal): Promise<CliResult> {
		const child = Bun.spawn([binary, ...args], { env: this.#env(), stdout: "pipe", stderr: "pipe", stdin: "ignore" });
		let timedOut = false;
		const stop = () => { try { child.kill("SIGKILL"); } catch { /* Gone. */ } };
		const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
		signal.addEventListener("abort", stop, { once: true });
		const read = async (stream: ReadableStream<Uint8Array>) => {
			const parts: Uint8Array[] = []; let total = 0;
			for await (const chunk of stream) { if (total < MAX_CAPTURE_BYTES) { parts.push(chunk); total += chunk.length; } }
			return Buffer.concat(parts).toString("utf8");
		};
		try {
			const [stdout, stderr, code] = await Promise.all([read(child.stdout), read(child.stderr), child.exited]);
			if (signal.reason === "takeover") return { ok: false, code, timedOut: false, text: "The owner took over this tab while the call ran, so it was cancelled. Look at the page again when it comes back." };
			const aborted = signal.aborted;
			const ok = code === 0 && !timedOut && !aborted;
			return { ok, code, timedOut, text: ok ? stdout.trim() : (stderr.trim() || stdout.trim() || (timedOut ? "The browser command timed out." : aborted ? "Stopped by the owner." : `The browser command failed (${code}).`)) };
		} finally { clearTimeout(timer); signal.removeEventListener("abort", stop); }
	}

	/** Run one CLI command on the agent's tab. `args` is the command and its operands, with options before `--`. */
	async run(tab: Tab, args: string[], options: { timeoutMs?: number } = {}): Promise<CliResult> {
		const signal = tab.abort.signal;
		this.#prepare();
		const binary = await this.options.command();
		if (!binary) return { ok: false, text: "The agent-browser tool is not installed on this backend.", code: null, timedOut: false };
		if (tab.control || tab.signIn || signal.aborted) return { ok: false, code: null, timedOut: false, text: "The owner interrupted this browser call." };
		const entry = this.#proxy(tab);
		const state = this.#proxies.get(tab.tabId)!;
		// After a Chromium restart the CLI's daemon holds a dead connection; end that session so this call starts a fresh one.
		if (state.generation !== this.options.host.generation) {
			state.generation = this.options.host.generation;
			await this.#runCli(binary, ["--session", entry.session, "close"], 10_000, new AbortController().signal).catch(() => undefined);
		}
		if (signal.aborted) return { ok: false, code: null, timedOut: false, text: "The owner interrupted this browser call." };
		return this.#runCli(binary, [
			"--session", entry.session, "--cdp", entry.proxy.url, "--cdp-headers", JSON.stringify(entry.proxy.headers),
			"--max-output", "40000", "--idle-timeout", "30m", ...args,
		], options.timeoutMs ?? 45_000, tab.abort.signal);
	}

	/** Stop the tab's proxy and end its CLI session. */
	async closeTab(tabId: number): Promise<void> {
		const entry = this.#proxies.get(tabId);
		if (!entry) return;
		this.#proxies.delete(tabId);
		entry.proxy.stop();
		const binary = await this.options.command().catch(() => null);
		if (binary) await this.#runCli(binary, ["--session", entry.session, "close"], 10_000, new AbortController().signal).catch(() => undefined);
	}

	async stopAll(): Promise<void> {
		await Promise.all([...this.#proxies.keys()].map(tabId => this.closeTab(tabId)));
	}
}
