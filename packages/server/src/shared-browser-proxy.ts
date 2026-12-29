/**
 * A filtering DevTools proxy on loopback, one per agent tab. The pinned agent-browser CLI needs a DevTools endpoint it
 * can reach over TCP and `--pin-tab` does not isolate tabs, so the CLI is pointed here instead of at Chromium:
 *
 * - it sees one page, its own tab, in `/json/list` and `Target.getTargets`, and may attach to nothing else;
 * - it cannot open or close tabs or contexts, read cookies or storage, intercept requests, change downloads, or use
 *   `Browser.*` and the other domains listed in `DENIED`;
 * - the path carries a random token, so another program that finds the port still needs it.
 *
 * Site rules are not enforced here. The host does that on its own session with the Fetch domain, which this proxy
 * never lets a client touch. This is least privilege for the tools Kemiri offers, not a wall against a same-user
 * program that talks to Chromium directly; see "The same-computer-user limit" in docs/DESIGN.md.
 */
import { pageVirtualKey } from "./shared-browser-native.ts";
import { randomBytes } from "node:crypto";

const DENIED_DOMAINS = new Set([
	"Browser", "Storage", "Fetch", "Security", "SystemInfo", "IO", "Tracing", "Profiler", "HeapProfiler", "Memory", "ServiceWorker",
	"CacheStorage", "IndexedDB", "DOMStorage", "Extensions", "BackgroundService", "Audits", "Log", "Inspector", "PerformanceTimeline", "WebAuthn",
	"Cast", "Media", "DeviceAccess", "FedCm", "Preload", "Autofill", "PWA", "Debugger", "DOMDebugger", "EventBreakpoints", "Overlay", "HeadlessExperimental",
]);
const ALLOWED_BROWSER_METHODS = new Set(["Browser.getVersion"]);
const DENIED_METHODS = new Set([
	"Emulation.setAutomationOverride", "Network.setUserAgentOverride", "Network.setExtraHTTPHeaders",
	"Network.getCookies", "Network.getAllCookies", "Network.setCookie", "Network.setCookies", "Network.deleteCookies", "Network.clearBrowserCookies",
	"Network.getResponseBody", "Network.getResponseBodyForInterception", "Network.getRequestPostData", "Network.setRequestInterception",
	"Network.takeResponseBodyForInterceptionAsStream", "Network.loadNetworkResource", "Network.replayXHR", "Network.searchInResponseBody",
	"Page.setDownloadBehavior", "Page.setInterceptFileChooserDialog", "Page.addScriptToEvaluateOnNewDocument", "Page.removeScriptToEvaluateOnNewDocument",
	"Page.setBypassCSP", "Page.close", "Page.crash", "Page.stopLoading_", "Page.generateTestReport", "Page.setWebLifecycleState",
	"Emulation.setDeviceMetricsOverride", "Emulation.clearDeviceMetricsOverride", "Emulation.setFocusEmulationEnabled",
	"Emulation.setUserAgentOverride", "Emulation.setGeolocationOverride", "Emulation.setTimezoneOverride", "Emulation.setLocaleOverride",
	"Target.createTarget", "Target.closeTarget", "Target.createBrowserContext", "Target.disposeBrowserContext", "Target.getBrowserContexts",
	"Target.sendMessageToTarget", "Target.exposeDevToolsProtocol", "Target.autoAttachRelated", "Target.setRemoteLocations",
]);

export type CdpFrame = { id?: number; method?: string; params?: Record<string, any>; result?: any; error?: any; sessionId?: string };

/** What a page reports about itself and its traffic. While the owner holds the tab none of it reaches the agent's CLI. */
export function isCaptureEvent(method: string): boolean {
	return method.startsWith("Network.") || method.startsWith("Log.") || method.startsWith("Fetch.") || method.startsWith("Page.screencast") ||
		method === "Runtime.consoleAPICalled" || method === "Runtime.exceptionThrown" || method === "Runtime.bindingCalled" ||
		method === "Page.javascriptDialogOpening" || method === "Page.javascriptDialogClosed" || method === "Page.fileChooserOpened";
}

/** The reason a client call is refused, or undefined when it may pass. `browserLevel`: the call has no session. */
export function deniedCall(method: string, browserLevel: boolean, params: Record<string, any> | undefined, ownTarget: string | undefined): string | undefined {
	const domain = method.slice(0, method.indexOf("."));
	if (domain === "Browser" && !ALLOWED_BROWSER_METHODS.has(method)) return "The browser itself is not available to agents";
	if (DENIED_DOMAINS.has(domain) && domain !== "Browser") return `${domain} is not available to agents`;
	if (DENIED_METHODS.has(method)) return `${method} is not available to agents`;
	if (domain === "Target") {
		if (method === "Target.setAutoAttach" && browserLevel) return "Auto-attaching to every tab is not available";
		if ((method === "Target.attachToTarget" || method === "Target.activateTarget" || method === "Target.getTargetInfo") && params?.targetId !== undefined && params.targetId !== ownTarget)
			return "That tab belongs to someone else";
	}
	return undefined;
}

type Socket = { send(data: string): void; close(code?: number, reason?: string): void };
type ConnectionState = { upstream: WebSocket; queue: string[]; sessions: Set<string>; tracked: Map<number, "targets" | "attach">; client: Socket; page: boolean };

export type TabProxyOptions = {
		/** Chromium's DevTools port. */
		upstreamPort: () => number | undefined;
		browserVersion: () => string;
		/** The owner holds the tab: every call is refused and nothing a page does is passed on. */
		locked?: () => boolean;
		capture?: (params: object) => Promise<unknown>;
		/** The tab this proxy shows. */
		tab: () => { targetId: string | undefined; url: string; title: string };
		/** Called for every method a client sent (allowed or not), for diagnostics and tests. */
		onCall?: (method: string, refused: string | undefined) => void;
		log: (message: string) => void;
	};

export class TabProxy {
	readonly token = randomBytes(16).toString("hex");
	readonly #server: ReturnType<typeof Bun.serve>;
	readonly #connections = new Set<ConnectionState>();

	constructor(readonly options: TabProxyOptions) {
		this.#server = Bun.serve<ConnectionState>({
			hostname: "127.0.0.1", port: 0,
			fetch: (request, server) => this.#fetch(request, server),
			websocket: {
				open: ws => this.#open(ws),
				message: (ws, message) => this.#fromClient(ws.data, typeof message === "string" ? message : new TextDecoder().decode(message)),
				close: ws => this.#closed(ws.data),
			},
		});
	}

	static start(options: TabProxyOptions): TabProxy { return new TabProxy(options); }

	get port(): number { return this.#server.port!; }
	/** What `--cdp` takes. */
	get url(): string { return `http://127.0.0.1:${this.port}`; }

	stop(): void {
		for (const connection of [...this.#connections]) { try { connection.upstream.close(); } catch { /* Gone. */ } try { connection.client.close(1001, "stopped"); } catch { /* Gone. */ } }
		this.#connections.clear();
		void this.#server.stop(true);
	}

	/** The header the CLI sends with discovery requests (`--cdp-headers`); the DevTools address it learns carries the token too. */
	get headers(): Record<string, string> { return { "x-kemiri-browser": this.token }; }

	#fetch(request: Request, server: Bun.Server<ConnectionState>): Response | undefined {
		const url = new URL(request.url);
		const prefix = `/${this.token}`;
		const viaPath = url.pathname === prefix || url.pathname.startsWith(`${prefix}/`);
		// The CLI keeps only the host and port of `--cdp`, so discovery is at the root and is guarded by a header.
		if (!viaPath && request.headers.get("x-kemiri-browser") !== this.token) return new Response("not found", { status: 404 });
		const path = viaPath ? url.pathname.slice(prefix.length) || "/" : url.pathname;
		const own = this.options.tab();
		const base = `127.0.0.1:${this.port}/${this.token}`;
		const pageEntry = () => own.targetId === undefined ? [] : [{
			id: own.targetId, type: "page", title: own.title, url: own.url, description: "",
			webSocketDebuggerUrl: `ws://${base}/devtools/page/${own.targetId}`,
		}];
		if (path === "/json/version") {
			return Response.json({ Browser: this.options.browserVersion(), "Protocol-Version": "1.3", "User-Agent": "", "V8-Version": "", "WebKit-Version": "", webSocketDebuggerUrl: `ws://${base}/devtools/browser/kemiri` });
		}
		if (path === "/json" || path === "/json/list") return Response.json(pageEntry());
		if (path === "/json/protocol" || path.startsWith("/json/new") || path.startsWith("/json/close") || path.startsWith("/json/activate")) return new Response("not available", { status: 403 });
		const isBrowser = viaPath && path === "/devtools/browser/kemiri";
		const isPage = viaPath && path.startsWith("/devtools/page/") && path.slice("/devtools/page/".length) === own.targetId;
		if (isBrowser || isPage) {
			const port = this.options.upstreamPort();
			if (port === undefined || own.targetId === undefined) return new Response("the browser is not running", { status: 503 });
			return server.upgrade(request, { data: { page: isPage, sessions: new Set<string>(), tracked: new Map(), queue: [] } as unknown as ConnectionState }) ? undefined : new Response("upgrade failed", { status: 400 });
		}
		return new Response("not found", { status: 404 });
	}

	async #open(ws: Bun.ServerWebSocket<ConnectionState>): Promise<void> {
		const state = ws.data;
		state.client = ws;
		const own = this.options.tab();
		const port = this.options.upstreamPort();
		if (port === undefined || own.targetId === undefined) { ws.close(1013, "browser not running"); return; }
		this.#connections.add(state);
		// A page endpoint is one session already; a browser endpoint starts with none.
		const upstreamUrl = state.page ? `ws://127.0.0.1:${port}/devtools/page/${own.targetId}` : await this.#browserUrl(port);
		if (!upstreamUrl) { ws.close(1013, "browser not running"); return; }
		const upstream = new WebSocket(upstreamUrl);
		state.upstream = upstream;
		upstream.onopen = () => { for (const text of state.queue.splice(0)) upstream.send(text); };
		upstream.onmessage = message => this.#fromUpstream(state, String(message.data));
		upstream.onclose = () => { this.#connections.delete(state); try { ws.close(1001, "browser closed"); } catch { /* Gone. */ } };
		upstream.onerror = () => { try { ws.close(1011, "browser error"); } catch { /* Gone. */ } };
	}

	async #browserUrl(port: number): Promise<string | undefined> {
		try { return ((await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) })).json()) as { webSocketDebuggerUrl?: string }).webSocketDebuggerUrl; } catch { return undefined; }
	}

	#closed(state: ConnectionState): void {
		this.#connections.delete(state);
		try { state.upstream?.close(); } catch { /* Gone. */ }
	}

	#reply(state: ConnectionState, frame: CdpFrame): void { try { state.client.send(JSON.stringify(frame)); } catch { /* Client gone. */ } }

	#fromClient(state: ConnectionState, text: string): void {
		let message: CdpFrame;
		try { message = JSON.parse(text); } catch { return; }
		if (typeof message.method !== "string" || typeof message.id !== "number") return;
		const own = this.options.tab().targetId;
		const browserLevel = !state.page && message.sessionId === undefined;
		let refused = this.options.locked?.() ? "The owner is driving this tab" : deniedCall(message.method, browserLevel, message.params, own);
		if (!refused && message.sessionId !== undefined && !state.page && !state.sessions.has(message.sessionId)) refused = "Unknown session";
		this.options.onCall?.(message.method, refused);
		if (refused) { this.#reply(state, { id: message.id, ...(message.sessionId ? { sessionId: message.sessionId } : {}), error: { code: -32601, message: `Kemiri: ${refused}` } }); return; }
		if (message.method === "Input.dispatchKeyEvent" && message.params) {
			const params = message.params;
			if (!pageVirtualKey(params.key ?? "", params.modifiers ?? 0, params.windowsVirtualKeyCode ?? 0)) {
				params.windowsVirtualKeyCode = params.nativeVirtualKeyCode = 0;
			}
		}
		if (message.method === "Page.captureScreenshot" && this.options.capture) {
			const { id, sessionId } = message;
			void this.options.capture(message.params ?? {}).then(
				result => this.#reply(state, { id, sessionId, result }),
				() => this.#reply(state, { id, sessionId, error: { code: -32000, message: "Screenshot unavailable" } }),
			);
			return;
		}
		if (message.method === "Target.getTargets") state.tracked.set(message.id, "targets");
		else if (message.method === "Target.attachToTarget") state.tracked.set(message.id, "attach");
		const out = JSON.stringify(message);
		if (state.upstream?.readyState === WebSocket.OPEN) state.upstream.send(out); else state.queue.push(out);
	}

	#fromUpstream(state: ConnectionState, text: string): void {
		let message: CdpFrame;
		try { message = JSON.parse(text); } catch { return; }
		const own = this.options.tab().targetId;
		if (message.id === undefined && this.options.locked?.() && isCaptureEvent(message.method ?? "")) return;
		if (message.id !== undefined) {
			const kind = state.tracked.get(message.id);
			state.tracked.delete(message.id);
			if (kind === "targets" && message.result?.targetInfos) message.result.targetInfos = message.result.targetInfos.filter((info: { targetId: string }) => info.targetId === own);
			else if (kind === "attach" && typeof message.result?.sessionId === "string") state.sessions.add(message.result.sessionId);
			state.client.send(JSON.stringify(message));
			return;
		}
		const method = message.method ?? "";
		if (method === "Target.attachedToTarget") {
			const info = message.params?.targetInfo as { targetId: string } | undefined;
			const parentAllowed = message.sessionId !== undefined && (state.page || state.sessions.has(message.sessionId));
			// Our own tab at browser level, or a frame or worker of it reached through an allowed session.
			if (info?.targetId !== own && !parentAllowed) return;
			if (typeof message.params?.sessionId === "string") state.sessions.add(message.params.sessionId);
		} else if (method.startsWith("Target.target")) {
			const id = (message.params?.targetInfo?.targetId ?? message.params?.targetId) as string | undefined;
			if (message.sessionId === undefined && id !== own) return;
		} else if (message.sessionId === undefined && !state.page) {
			return; // Browser-level events other than Target.* describe other tabs and downloads.
		} else if (message.sessionId !== undefined && !state.page && !state.sessions.has(message.sessionId)) {
			return;
		}
		state.client.send(JSON.stringify(message));
	}
}
