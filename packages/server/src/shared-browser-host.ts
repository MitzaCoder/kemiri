/**
 * The browser host: the backend's one Chromium, its tabs, and who may see or touch what.
 *
 * - One tab per agent (a task's worker, or a coordinator or thread). The host gives tabs its own numbers, so they
 *   survive a Chromium restart; Chromium's target ids and port change every time.
 * - Every agent tab keeps its own DevTools session with focus emulation on, because a tab that is not in front draws
 *   nothing, and with the Fetch domain on, which is where site rules are enforced for the tab.
 * - The CLI an agent's tools run never talks to Chromium directly: it talks to a filtering proxy (shared-browser-proxy.ts)
 *   that shows it only its own tab.
 */
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BROWSER_FRAME, encodeBrowserPicture, type BrowserLayoutRequest, type BrowserSharpRequest, BROWSER_FILE_BYTES, type BrowserAsk, type BrowserDownload, type BrowserDriver, type BrowserInputEvent, type BrowserStandIn, type BrowserStep, type BrowserTab } from "@kemiri/protocol";
import type { BrowserContextRequest, BrowserNavigateRequest, BrowserPageEvent, BrowserWatchStateEvent } from "@kemiri/protocol";
import { TaskPage, webAddress } from "./shared-browser-page.ts";
import { ServerError } from "./errors.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { existsSync } from "node:fs";
import { writeFileAtomicSync } from "./fs-json.ts";
import { PrivateSignIn, rememberScript } from "./shared-browser-sign-in.ts";
import { SignInVault, exactOrigin, type Credentials, type SignInChange } from "./shared-browser-vault.ts";
import { CdpConnection, type CdpEvent } from "./shared-browser-cdp.ts";
import { base64Bytes, cookieBelongsToSite, cookieHost, InputQueue, inputCalls, NATIVE_APPLY, NATIVE_OWNER_FLAG, type NativeReport, pageScript, safeFileName } from "./shared-browser-native.ts";
import { ChromiumProcess, type ChromiumHandle } from "./shared-browser-process.ts";
import { BrowserBlocks, type BrowserBlock } from "./shared-browser-blocks.ts";
import { BrowserSites, siteHost } from "./shared-browser-sites.ts";
import { fitXvfbWindow } from "./shared-browser-x11.ts";
import { TabViewer } from "./shared-browser-viewer.ts";

// A native permission bubble is outside the screencast. Leave notifications at
// Chromium's default; these permissions would otherwise wait on an invisible UI.
const PROMPT_PERMISSIONS = [
	"geolocation", "camera", "microphone", "midi", "clipboard-read", "local-fonts", "idle-detection", "window-management",
	"display-capture", "speaker-selection", "storage-access", "top-level-storage-access", "local-network-access", "local-network",
	"loopback-network", "keyboard-lock", "pointer-lock", "captured-surface-control", "automatic-fullscreen", "vr", "ar",
];

const MAX_STEPS = 8;
const IDLE_AFTER_MS = 3_000;

export type AgentIdentity = {
	/** One tab per key: the task id when the agent has a task, otherwise its conversation. */
	key: string;
	projectId: string;
	taskId?: string;
	label: string;
	conversationId: number;
	threadId: string;
	kind: "worker" | "thread" | "coordinator";
};

export type SiteDecision = "once" | "always" | "never" | "none";

type StoredTab = {
	tabId: number; key: string; projectId: string; taskId?: string; label: string; conversationId: number; threadId: string; kind: AgentIdentity["kind"];
	url: string; title: string; createdAt: string; updatedAt: string; allowed: string[]; privateNavigation?: boolean; stopped: boolean; refused?: boolean; targetId?: string;
};

type ChildPage = { targetId: string; sessionId: string; mainFrameId?: string; url: string; page: TaskPage; opener: number; kind: "tab" | "window" };

export type Tab = {
	root: TaskPage;
	children: Map<string, ChildPage>;
	frames: Map<string, { page: TaskPage; scriptId?: string }>;
	publishPage?: (event: BrowserPageEvent) => void;
	focusQuery?: number;
	tabId: number; key: string; projectId: string; taskId?: string; label: string; conversationId: number; threadId: string; kind: AgentIdentity["kind"];
	url: string; title: string; createdAt: string; updatedAt: string;
	viewport?: { width: number; height: number };
	steps: BrowserStep[]; driver: BrowserDriver; stopped: boolean; refused?: boolean; ask?: BrowserAsk;
	targetId?: string; sessionId?: string; mainFrameId?: string;
	/** Sites the owner allowed this time for this tab. Kept with the tab so a reopened tab does not ask again. */
	allowed: Set<string>;
	captureQueue?: Promise<void>;
	viewers: Set<{ viewer: TabViewer; restart: () => void; ended: (reason: "closed" | "restarted" | "disabled") => void }>;
	calls: number;
	callQueue?: Promise<void>;
	needsSnapshot?: boolean;
	block?: BrowserBlock;
	verificationFrameSeen?: boolean;
	deniedNavigation?: string;
	idleTimer?: ReturnType<typeof setTimeout>;
	abort: AbortController;
	pendingAsks: Map<string, Promise<boolean>>;
	/** How long calls on this tab have waited for the owner to allow a site, in all. */
	ownerAskedMs?: number;
	blockedNotes: Set<string>;
	/** Who holds the tab, when a person does. While set, `driver` is `owner`. */
	control?: { holder: string; label: string; since: string; conversationId: number; threadId: string };
	/** A held client that lost its socket keeps the tab this long (a reconnect takes it back), then it is handed back. */
	controlLost?: ReturnType<typeof setTimeout>;
	/** The connection that holds it now, so a socket that closes late does not release a tab its client already took back on a new one. */
	controlConnection?: object;
	changingControl?: boolean;
	/** Agent calls waiting for the tab to be handed back, and who to wake. */
	held: Map<() => void, number>;
	/** When the last owner span began and ended, for the note a held call gets. */
	lastSpan?: { from: string; to: string };
	standIn?: BrowserStandIn;
	/** What the host needs to answer the stand-in: the page's session and execution context, or the paused request. */
	pending: { contextId?: number; standInId?: number; sessionId?: string; auth?: { requestId: string; sessionId: string }; file?: { backendNodeId: number; sessionId: string } };
	downloads: Map<string, { download: BrowserDownload; path?: string }>;
	/** A window the page opened while the owner holds the tab. The picture and the input follow it until it closes. */
	popup?: ChildPage;
	input?: InputQueue;
	ownerScriptId?: string;
	/** Files the owner handed to a file chooser; removed on hand back. */
	uploadDir?: string;
	privateNavigation?: boolean;
	signIn?: PrivateSignIn;
	rememberBinding?: string;
	rememberScriptId?: string;
	remember?: { origin: string; token: string; credentials: Credentials };
};

/** Never persist a path, query, fragment or title from a private navigation, even after hand-back. */
const originOnly = (url: string): string => {
	try { const origin = new URL(url).origin; if (origin !== "null") return origin + "/"; } catch { /* Not a web page. */ }
	return "about:blank";
};
const popupHost = (url: string): string => { try { return new URL(url).hostname; } catch { return ""; } };

/** Hosts a page must not reach from a public page: the machine itself and its networks. */
export function isPrivateHost(host: string): boolean {
	if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
	if (host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) return host.includes(":");
	const parts = host.split(".").map(Number);
	if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
	const [a, b] = parts as [number, number, number, number];
	return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

export class BrowserHost {
	readonly tabs = new Map<number, Tab>();
	readonly #process: ChromiumProcess;
	readonly #path: string;
	#nextTabId = 1;
	#nextPageId = 1;
	#generation = 0;
	#cdp: CdpConnection | undefined;
	#handle: ChromiumHandle | undefined;
	startError?: string;
	#connecting: Promise<CdpConnection> | undefined;
	#sessions = new Map<string, Tab>();
	#changeTimer: ReturnType<typeof setTimeout> | undefined;
	#saveTimer: ReturnType<typeof setTimeout> | undefined;
	#wanted = false;
	#retry = 0;
	#retryTimer: ReturnType<typeof setTimeout> | undefined;
	#unsubscribe: (() => void)[] = [];
	/** Page.windowOpen supplies the destination before Target.targetCreated supplies the opener. */
	readonly #windowUrls = new WeakMap<Tab, string>();
	readonly #binding = `__kn${randomBytes(6).toString("hex")}`;
	readonly #ownerScript = `${pageScript(this.#binding)} globalThis[Symbol.for(${JSON.stringify(NATIVE_OWNER_FLAG)})] = true;`;
	#standInSeq = 1;

	readonly vault: SignInVault;
	readonly blocks = new BrowserBlocks((tab, block, signal) => {
		if (tab.steps.at(-1)?.state === "now") this.endStep(tab, block.step);
		else this.step(tab, block.step);
		this.options.notifyBlock?.(tab, block, signal);
	}, () => this.#scheduleSave(), () => this.options.timeZone());
	constructor(readonly options: {
		configDir?: string;
		directory: string;
		process: ChromiumProcess;
		sites: BrowserSites;
		log: (message: string) => void;
		now?: () => string;
		timeZone: () => string;
		/** Something changed that a client should hear about; coalesced. */
		changed: () => void;
		disconnectAgent?: (tabId: number) => void;
		notifyHandBack?: (tab: Tab, conversationId: number, threadId: string) => void;
		notifyBlock?: (tab: Tab, block: BrowserBlock, signal: AbortSignal) => void;
		notifySignIn?: (tab: Tab, attempt: PrivateSignIn, signal: AbortSignal) => void;
		askSite: (tab: Tab, host: string, url: string) => Promise<SiteDecision>;
		/** Reconnect delays in ms; tests shorten them. */
		retryDelays?: number[];
	}) {
		this.vault = new SignInVault(options.directory, options.configDir ?? join(options.directory, ".."));
		this.#process = options.process;
		this.#path = join(options.directory, "tabs.json");
	}

	#now(): string { return (this.options.now ?? (() => new Date().toISOString()))(); }
	get connected(): boolean { return this.#cdp !== undefined && !this.#cdp.closed; }
	get headed() { return this.#handle?.headed; }
	get graphics() { return this.#handle?.graphics; }
	get version(): string | undefined { return this.#handle?.version; }
	get port(): number | undefined { return this.#handle?.port; }
	get pid(): number | undefined { return this.#handle?.pid; }
	get connection(): CdpConnection | undefined { return this.#cdp; }
	/** Counts connections to Chromium, so a CLI session made for an earlier one can be ended. */
	get generation(): number { return this.#generation; }

	// --- persistence ---------------------------------------------------------------------------------------------

	async load(): Promise<void> {
		// Files an earlier run kept for an owner who is gone (uploads, downloads) are not kept across a restart.
		await rm(join(this.options.directory, "transfer"), { recursive: true, force: true }).catch(() => undefined);
		const stored = await readJsonFile(this.#path).catch(() => undefined) as { nextTabId?: number; tabs?: StoredTab[] } | undefined;
		this.#nextTabId = Math.max(1, Number(stored?.nextTabId) || 1);
		for (const row of Array.isArray(stored?.tabs) ? stored.tabs : []) {
			if (!Number.isInteger(row.tabId) || typeof row.key !== "string" || typeof row.projectId !== "string") continue;
			// Do not reattach to a page that could still contain a credential after an abrupt restart.
			if (existsSync(join(this.options.directory, `private-${row.tabId}`))) continue;
			this.tabs.set(row.tabId, this.#makeTab({ ...row, label: row.label ?? "Agent", conversationId: row.conversationId ?? 0, threadId: row.threadId ?? "main", kind: row.kind ?? "thread" }, row));
			this.#nextTabId = Math.max(this.#nextTabId, row.tabId + 1);
		}
	}

	#makeTab(identity: AgentIdentity & { tabId?: number }, stored?: Partial<StoredTab>): Tab {
		const now = this.#now();
		return {
			tabId: stored?.tabId ?? identity.tabId ?? this.#nextTabId++, key: identity.key, projectId: identity.projectId,
			...(identity.taskId === undefined ? {} : { taskId: identity.taskId }), label: identity.label, conversationId: identity.conversationId, threadId: identity.threadId, kind: identity.kind,
			url: stored?.url ?? "about:blank", title: stored?.title ?? "", createdAt: stored?.createdAt ?? now, updatedAt: stored?.updatedAt ?? now,
			steps: [], driver: stored?.stopped ? "stopped" : "idle", stopped: stored?.stopped ?? false, refused: stored?.refused,
			privateNavigation: stored?.privateNavigation, allowed: new Set(stored?.allowed ?? []), ...(stored?.targetId ? { targetId: stored.targetId } : {}),
			viewers: new Set(), calls: 0, abort: new AbortController(), pendingAsks: new Map(), blockedNotes: new Set(),
			root: new TaskPage(this.#nextPageId++), children: new Map(), frames: new Map(),
			held: new Map(), pending: {}, downloads: new Map(),
		};
	}

	#scheduleSave(): void {
		if (this.#saveTimer) return;
		this.#saveTimer = setTimeout(() => { this.#saveTimer = undefined; void this.save(); }, 500);
	}

	async save(): Promise<void> {
		const tabs: StoredTab[] = [...this.tabs.values()].map(tab => ({
			tabId: tab.tabId, key: tab.key, projectId: tab.projectId, ...(tab.taskId === undefined ? {} : { taskId: tab.taskId }), label: tab.label,
			conversationId: tab.conversationId, threadId: tab.threadId, kind: tab.kind, url: tab.privateNavigation || tab.refused ? originOnly(tab.url) : tab.url, title: tab.privateNavigation || tab.refused ? "" : tab.title, createdAt: tab.createdAt, updatedAt: tab.updatedAt,
			allowed: [...tab.allowed], privateNavigation: tab.privateNavigation, stopped: tab.stopped, refused: tab.refused, ...(tab.targetId ? { targetId: tab.targetId } : {}),
		}));
		await writeJsonFile(this.#path, { version: 1, nextTabId: this.#nextTabId, tabs }, 0o600).catch(error => this.options.log(`shared browser: could not save tabs: ${error}`));
	}

	#changed(): void {
		if (this.#changeTimer) return;
		this.#changeTimer = setTimeout(() => { this.#changeTimer = undefined; this.options.changed(); }, 120);
	}

	// --- connection ----------------------------------------------------------------------------------------------

	/** Start (or adopt) Chromium, connect, and attach every known tab. Concurrent callers share one attempt. */
	connect(): Promise<CdpConnection> {
		if (this.#restarting) return this.#restarting;
		this.#wanted = true;
		if (this.#connecting) return this.#connecting;
		if (this.#cdp && !this.#cdp.closed) return Promise.resolve(this.#cdp);
		this.#connecting = this.#connect().finally(() => { this.#connecting = undefined; });
		return this.#connecting;
	}

	/** Attach to a Chromium that is already running, without starting one (backend start-up). */
	async adoptRunning(): Promise<boolean> {
		if (this.connected) return true;
		if (!(await this.#process.adopt())) return false;
		this.#wanted = true;
		await this.connect().catch(error => this.options.log(`shared browser: could not attach: ${error}`));
		return this.connected;
	}

	async #connect(): Promise<CdpConnection> {
		const handle = await this.#process.ensure().catch(error => {
			this.startError = error instanceof Error ? error.message : "Chromium did not start.";
			this.options.changed();
			throw error;
		});
		this.startError = undefined;
		this.#handle = handle;
		const cdp = await CdpConnection.connect(handle.wsUrl);
		this.#cdp = cdp;
		this.#generation++;
		this.#unsubscribe.push(cdp.on(event => this.#event(cdp, event)), cdp.onClose(() => this.#lost(cdp)));
		await cdp.send("Target.setDiscoverTargets", { discover: true });
		// Hold new pages before their first request. The opener's session tells us the intended URL.
		await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
			filter: [{ type: "page" }, { exclude: true }] });
		await cdp.send("Browser.setDownloadBehavior", { behavior: "deny" }).catch(() => undefined);
		if (handle.headed) {
			// Each CDP version recognizes a different subset of the web permission names.
			await Promise.all(PROMPT_PERMISSIONS.map(name => cdp.send("Browser.setPermission", {
				permission: { name }, setting: "denied",
			}).catch(() => undefined)));
		}
		await this.#reconcile(cdp);
		this.#retry = 0;
		this.options.log(`shared browser: ${handle.adopted ? "adopted" : "started"} ${handle.version} on port ${handle.port}`);
		this.options.changed();
		return cdp;
	}

	/**
	 * Match the tabs we remember to the pages Chromium has now. A tab whose target is still there (the backend restarted,
	 * Chromium did not) is attached as it is. Only reopen previously authorized web addresses after interception is ready.
	 * Never turn a restart into a retry of a stopped or refused page.
	 */
	async #reconcile(cdp: CdpConnection): Promise<void> {
		const { targetInfos } = await cdp.send<{ targetInfos: { targetId: string; type: string; url: string; title: string }[] }>("Target.getTargets");
		const pages = targetInfos.filter(target => target.type === "page");
		const claimed = new Set<string>();
		for (const tab of this.tabs.values()) {
			tab.sessionId = undefined; delete tab.mainFrameId;
			const existing = tab.targetId ? pages.find(page => page.targetId === tab.targetId) : undefined;
			if (existing) claimed.add(existing.targetId); else delete tab.targetId;
		}
		for (const tab of this.tabs.values()) {
			try {
				const reopen = !tab.targetId;
				const lastUrl = tab.url;
				if (reopen) tab.targetId = (await this.#createBlank(cdp)).targetId;
				claimed.add(tab.targetId!);
				await this.#attach(cdp, tab);
				if (reopen && !tab.stopped && !tab.refused && /^https?:\/\//i.test(lastUrl)) {
					const host = siteHost(lastUrl);
					if (!host) continue;
					const rule = this.options.sites.ruleFor(host).rule;
					if (rule === "always" || (rule === "ask" && tab.allowed.has(host))) await this.#reload(cdp, tab, lastUrl);
				}
			} catch (error) { this.options.log(`shared browser: could not reopen tab ${tab.tabId}: ${error}`); }
		}
		// Chromium keeps one page alive in headless mode; leave a blank one when we have no tab of our own.
		const keepBlank = this.tabs.size === 0 ? pages.find(page => page.url === "about:blank" || page.url === "") : undefined;
		for (const page of pages) if (!claimed.has(page.targetId) && page.targetId !== keepBlank?.targetId) void cdp.send("Target.closeTarget", { targetId: page.targetId }).catch(() => undefined);
	}

	/** Open a tab at the address it had before Chromium restarted, and give the page a moment to load. */
	async #reload(cdp: CdpConnection, tab: Tab, url: string): Promise<void> {
		await cdp.send("Page.navigate", { url }, tab.sessionId, 10_000).catch(() => undefined);
		for (let attempt = 0; attempt < 50; attempt++) {
			const state = await cdp.send<{ result?: { value?: string } }>("Runtime.evaluate", { expression: "document.readyState", returnByValue: true }, tab.sessionId, 2_000).catch(() => undefined);
			if (state?.result?.value === "complete") return;
			await Bun.sleep(100);
		}
	}

	#lost(cdp: CdpConnection): void {
		if (this.#cdp !== cdp) return;
		this.#cdp = undefined; this.#handle = undefined;
		for (const off of this.#unsubscribe.splice(0)) off();
		this.#sessions.clear();
		for (const tab of this.tabs.values()) {
			tab.sessionId = undefined;
			// What the page was waiting on went with it; the owner keeps the tab and gets the page again once it is reopened.
			tab.children.clear(); tab.frames.clear(); tab.popup = undefined; tab.standIn = undefined; tab.pending = {}; tab.ownerScriptId = undefined;
			for (const entry of [...tab.viewers]) { tab.viewers.delete(entry); entry.viewer.close(); entry.ended("restarted"); }
		}
		this.options.log("shared browser: Chromium connection closed");
		this.options.changed();
		if (!this.#wanted) return;
		const delays = this.options.retryDelays ?? [1_000, 2_000, 5_000, 15_000, 30_000];
		const delay = delays[Math.min(this.#retry++, delays.length - 1)]!;
		clearTimeout(this.#retryTimer);
		this.#retryTimer = setTimeout(() => { void this.connect().catch(error => { this.options.log(`shared browser: reconnect failed: ${error}`); if (!this.#cdp) this.#lost(cdp); }); }, delay);
	}

	#restarting?: Promise<CdpConnection>;

	async restartIfRunning(): Promise<void> {
		if (!this.#wanted) return;
		this.#restarting = (async () => {
			await this.#connecting?.catch(() => undefined);
			await this.disconnect(true, true);
			this.#wanted = true;
			return this.#connect();
		})();
		try { await this.#restarting; } finally { this.#restarting = undefined; }
	}

	/** Planned stop: leave Chromium running when `closeBrowser` is false (a backend shutdown), close it cleanly when true. */
	async disconnect(closeBrowser: boolean, restarting = false): Promise<void> {
		this.#wanted = false;
		this.startError = undefined;
		clearTimeout(this.#retryTimer);
		const cdp = this.#cdp;
		for (const tab of this.tabs.values()) {
			tab.signIn?.cancel(); tab.remember = undefined;
			clearTimeout(tab.controlLost); tab.input?.close(); tab.input = undefined;
			tab.abort.abort(); tab.abort = new AbortController();
			for (const wake of [...tab.held.keys()]) wake();
			for (const entry of [...tab.viewers]) { tab.viewers.delete(entry); entry.viewer.close(); entry.ended(closeBrowser && !restarting ? "disabled" : "restarted"); }
			if (tab.control && !tab.changingControl) await this.handBack(tab.tabId, undefined, "closed");
			else await this.#cleanTransfers(tab);
			tab.control = undefined; tab.controlConnection = undefined; tab.publishPage = undefined; tab.driver = this.#restingDriver(tab);
		}
		if (closeBrowser) await this.#process.close(cdp);
		cdp?.close();
		this.#cdp = undefined;
		clearTimeout(this.#changeTimer); clearTimeout(this.#saveTimer);
		this.#changeTimer = this.#saveTimer = undefined;
		await this.save();
	}

	// --- tabs ----------------------------------------------------------------------------------------------------

	// Auto-attach can arrive before the reply to createTarget. Only resume a
	// blank target we requested, never an arbitrary page without an opener.
	readonly #creating = new Set<Promise<string>>();
	readonly #blanks = new Set<string>();
	async #createBlank(cdp: CdpConnection) {
		const pending = cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" }).then(({ targetId }) => targetId);
		this.#creating.add(pending);
		try {
			const targetId = await pending;
			this.#blanks.add(targetId);
			return { targetId };
		} finally { this.#creating.delete(pending); }
	}

	async #checkBlank(cdp: CdpConnection, targetId: string, sessionId: string) {
		await Promise.allSettled(this.#creating);
		if (!this.#blanks.delete(targetId)) return this.#closeAgentWindow(cdp, targetId, sessionId);
		await cdp.send("Runtime.runIfWaitingForDebugger", {}, sessionId);
		await cdp.send("Target.detachFromTarget", { sessionId });
	}

	async #attach(cdp: CdpConnection, tab: Tab): Promise<void> {
		const targetId = tab.targetId!;
		const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
		tab.sessionId = sessionId;
		tab.root = new TaskPage(this.#nextPageId++);
		this.#sessions.set(sessionId, tab);
		const send = (method: string, params: object = {}) => cdp.send(method, params, sessionId);
		await send("Page.enable");
		await send("Page.bringToFront");
		// A restored profile can remember smaller bounds. Measure the actual page after
		// sizing the window: browser chrome varies by platform and Chromium version.
		const { width, height } = this.#process.dimensions;
		const { windowId, bounds } = await cdp.send<{ windowId: number; bounds: { width: number; height: number } }>("Browser.getWindowForTarget", { targetId });
		if (bounds.width !== width || bounds.height !== height) {
			await cdp.send("Browser.setWindowBounds", { windowId, bounds: { left: 0, top: 0, width, height } });
			if (this.#handle?.displayDir) await fitXvfbWindow(this.#handle.displayDir, width, height);
		}
		// X11 and the renderer process the resize asynchronously.
		for (let attempt = 0; ; attempt++) {
			const { cssVisualViewport: page } = await cdp.send<{ cssVisualViewport: { clientWidth: number; clientHeight: number } }>("Page.getLayoutMetrics", {}, sessionId);
			if (page.clientWidth === width || attempt === 20) {
				this.#pageSize = { width, height: Math.round(page.clientHeight) };
				break;
			}
			await Bun.sleep(20);
		}
		await send("Emulation.setFocusEmulationEnabled", { enabled: true });
		if (tab.viewport || !this.headed) await send("Emulation.setDeviceMetricsOverride", this.#metrics(tab.viewport));
		await send("Page.setInterceptFileChooserDialog", { enabled: true }).catch(() => undefined);
		await send("Network.enable");
		await this.#watchFrames(cdp, sessionId);
		// handleAuthRequests: a site's sign-in prompt comes to the host, which answers it (the owner) or cancels it (an agent).
		await send("Fetch.enable", { patterns: [{ urlPattern: "*" }], handleAuthRequests: true });
		const tree = await send("Page.getFrameTree").catch(() => undefined) as { frameTree?: { frame?: { id: string; url: string } } } | undefined;
		if (tree?.frameTree?.frame) { tab.mainFrameId = tree.frameTree.frame.id; if (tree.frameTree.frame.url) tab.url = tree.frameTree.frame.url; }
		tab.root.commit(tab.url);
		this.#history(tab, tab.root, sessionId);
		// A tab the owner holds when Chromium comes back is still the owner's.
		if (tab.control) { await this.#enterOwnerMode(cdp, tab).catch(() => undefined); this.#privatePage(tab); }
	}

	readonly #opening = new Map<string, Promise<Tab>>();

	/** The tab for this agent, created and attached on first use. Two calls at once for one agent get the same tab. */
	tabFor(agent: AgentIdentity): Promise<Tab> {
		const key = `${agent.projectId}\u0000${agent.key}`;
		let opening = this.#opening.get(key);
		if (!opening) {
			opening = this.#tabFor(agent).finally(() => this.#opening.delete(key));
			this.#opening.set(key, opening);
		}
		return opening;
	}

	async #tabFor(agent: AgentIdentity): Promise<Tab> {
		const cdp = await this.connect();
		let tab = [...this.tabs.values()].find(candidate => candidate.key === agent.key && candidate.projectId === agent.projectId);
		if (!tab) {
			tab = this.#makeTab(agent);
			this.tabs.set(tab.tabId, tab);
		} else {
			tab.label = agent.label; tab.conversationId = agent.conversationId; tab.threadId = agent.threadId;
		}
		if (!tab.sessionId || !(await this.#targetExists(cdp, tab))) {
			if (!tab.targetId || !(await this.#targetExists(cdp, tab))) {
				const created = await this.#createBlank(cdp);
				tab.targetId = created.targetId;
			}
			await this.#attach(cdp, tab);
		}
		this.#scheduleSave();
		this.#changed();
		return tab;
	}

	async #targetExists(cdp: CdpConnection, tab: Tab): Promise<boolean> {
		if (!tab.targetId) return false;
		try { await cdp.send("Target.getTargetInfo", { targetId: tab.targetId }); return true; } catch { return false; }
	}

	tab(tabId: number): Tab | undefined { return this.tabs.get(tabId); }

	list(connection?: object): BrowserTab[] {
		return [...this.tabs.values()].map(tab => this.view(tab, connection)).sort((a, b) => a.tabId - b.tabId);
	}

	view(tab: Tab, connection?: object): BrowserTab {
		const privateView = !!tab.control && !!connection && connection === tab.controlConnection;
		const page = tab.popup?.page ?? tab.root;
		const block = tab.block;
		const obstacle: BrowserTab["obstacle"] = page.blockedHost ? { host: page.blockedHost, kind: "never" } :
			!tab.popup && block ? { host: block.host, kind: block.verification ? "verification" : block.step.includes("HTTP 429") ? "rateLimit" : "refused" } : undefined;
		let host = "";
		try { host = new URL(tab.url).hostname; } catch { /* A blank page has no host. */ }
		return {
			tabId: tab.tabId, projectId: tab.projectId, ...(tab.taskId === undefined ? {} : { taskId: tab.taskId }), label: tab.label,
			...(tab.signIn ? { signIn: tab.signIn.prompt } : tab.remember && !tab.control ? { signIn: { origin: tab.remember.origin, token: tab.remember.token, phase: "remember" as const } } : {}),
			stopped: tab.stopped, rootPageId: tab.root.state.pageId, obstacle,
			page: { ...page.state }, children: [...tab.children.values()].map(({ page, kind }) => ({ pageId: page.state.pageId, origin: page.state.origin, kind })),
			url: tab.privateNavigation || tab.signIn ? originOnly(tab.url) : tab.url, host, title: tab.privateNavigation || tab.signIn ? "" : tab.title, driver: tab.signIn ? (tab.signIn.prompt.phase === "private" ? "host" : "waiting") : tab.driver, steps: tab.steps, ...(tab.ask ? { ask: tab.ask } : {}),
			loaded: tab.sessionId !== undefined, createdAt: tab.createdAt, updatedAt: tab.updatedAt,
			...(tab.control ? { control: { holder: tab.control.holder, label: tab.control.label, since: tab.control.since } } : {}), ...(tab.held.size > 0 ? { held: true } : {}), ...(privateView && tab.standIn ? { standIn: tab.standIn } : {}),
			...(privateView && tab.downloads.size > 0 ? { downloads: [...tab.downloads.values()].map(entry => entry.download) } : {}),
			...(tab.popup ? { popup: { host: popupHost(tab.popup.url), title: "" } } : {}),
		};
	}

	async closeTab(tabId: number): Promise<boolean> {
		const tab = this.tabs.get(tabId);
		if (!tab) return false;
		tab.signIn?.cancel(); tab.remember = undefined;
		tab.abort.abort();
		clearTimeout(tab.idleTimer); clearTimeout(tab.controlLost);
		tab.input?.close(); tab.input = undefined;
		for (const wake of [...tab.held.keys()]) wake();
		for (const entry of [...tab.viewers]) { tab.viewers.delete(entry); entry.viewer.close(); entry.ended("closed"); }
		await this.#cleanTransfers(tab);
		await this.#closeChildren(tab);
		this.tabs.delete(tabId);
		if (tab.sessionId) this.#sessions.delete(tab.sessionId);
		if (tab.targetId && this.#cdp && !this.#cdp.closed) await this.#cdp.send("Target.closeTarget", { targetId: tab.targetId }).catch(() => undefined);
		await this.save();
		this.options.changed();
		return true;
	}

	/** Close every tab of a project the predicate says is no longer wanted (its task closed, its worker forgotten). */
	async closeTabsWhere(projectId: string, unwanted: (tab: Tab) => boolean): Promise<number> {
		let closed = 0;
		for (const tab of [...this.tabs.values()]) if (tab.projectId === projectId && unwanted(tab) && await this.closeTab(tab.tabId)) closed++;
		return closed;
	}

	// --- what an agent is doing ----------------------------------------------------------------------------------

	/** The owner stops the agent on a tab, or lets it carry on. */
	stop(tabId: number, resume = false): Tab | undefined {
		const tab = this.tabs.get(tabId);
		if (!tab) return undefined;
		tab.stopped = !resume;
		if (!resume) tab.signIn?.cancel();
		if (tab.stopped) {
			tab.abort.abort();
			tab.abort = new AbortController();
			tab.ask = undefined;
			tab.driver = tab.control ? "owner" : "stopped";
			this.step(tab, "The owner stopped the agent", "done");
		} else {
			tab.driver = this.#restingDriver(tab);
			this.step(tab, "The owner let the agent carry on", "done");
		}
		this.#scheduleSave();
		this.#changed();
		return tab;
	}

	/** An agent call on the tab starts: the agent is driving until the last call ends and a few seconds pass. */
	beginCall(tab: Tab): void {
		tab.calls++;
		clearTimeout(tab.idleTimer);
		if (!tab.stopped && !tab.control && tab.driver !== "waiting") { tab.driver = "agent"; this.#changed(); }
	}

	/** Who drives when nobody is asking and nobody waits: the owner if one holds the tab, else by what the agent is doing. */
	#restingDriver(tab: Tab): BrowserDriver {
		return tab.control ? "owner" : tab.stopped ? "stopped" : tab.calls > 0 ? "agent" : "idle";
	}

	endCall(tab: Tab): void {
		tab.calls = Math.max(0, tab.calls - 1);
		if (tab.calls > 0) return;
		clearTimeout(tab.idleTimer);
		tab.idleTimer = setTimeout(() => {
			if (tab.calls === 0 && !tab.stopped && !tab.control && tab.driver !== "waiting") { tab.driver = "idle"; this.#changed(); }
		}, IDLE_AFTER_MS);
	}

	/** The step that was in progress is done, optionally with other words (for a step that failed). */
	endStep(tab: Tab, text?: string): void {
		const current = [...tab.steps].reverse().find(step => step.state !== "done");
		if (!current) return;
		current.state = "done";
		if (text !== undefined) current.text = text.replace(/\s+/g, " ").trim().slice(0, 120);
		tab.updatedAt = this.#now();
		this.#changed();
	}

	/** Add a step in plain words. The previous step that was still in progress is done. */
	step(tab: Tab, text: string, state: BrowserStep["state"] = "done"): void {
		for (const step of tab.steps) if (step.state !== "done") step.state = "done";
		tab.steps.push({ text: text.replace(/\s+/g, " ").trim().slice(0, 120), state, at: this.#now() });
		if (tab.steps.length > MAX_STEPS) tab.steps.splice(0, tab.steps.length - MAX_STEPS);
		tab.updatedAt = this.#now();
		this.#changed();
	}

	// --- site rules ----------------------------------------------------------------------------------------------

	/**
	 * May this tab open `url`? Never refuses. Always allows. Ask first asks the owner once per site and tab; the
	 * answer "always" or "never" is saved as the site's rule.
	 */
	async authorize(tab: Tab, url: string): Promise<{ ok: true } | { ok: false; reason: string }> {
		let parsed: URL;
		try { parsed = new URL(url); } catch { return { ok: false, reason: "That is not a web address." }; }
		if (parsed.protocol === "about:" && parsed.href === "about:blank") return { ok: true };
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { ok: false, reason: `Only http and https pages can be opened (not ${parsed.protocol}).` };
		const host = siteHost(url)!;
		const cooldown = this.blocks.cooldown(host);
		if (cooldown) return { ok: false, reason: cooldown };
		const { rule } = this.options.sites.ruleFor(host);
		if (rule === "never") {
			tab.root.blockedHost = host;
			this.#changed();
			return { ok: false, reason: `The owner does not allow agents on ${host}.` };
		}
		if (rule === "always" || tab.allowed.has(host)) return { ok: true };
		let pending = tab.pendingAsks.get(host);
		if (!pending) {
			pending = (async () => {
				if (!tab.control) tab.driver = "waiting";
				this.step(tab, `Waiting for you to allow ${host}`, "waiting");
				this.#changed();
				try {
					const answer = await this.options.askSite(tab, host, url);
					if (answer === "once") tab.allowed.add(host);
					else if (answer === "always") await this.options.sites.set(host, "always");
					else if (answer === "never") await this.options.sites.set(host, "never");
					this.step(tab, answer === "none" ? `No answer about ${host}` : answer === "never" ? `You did not allow ${host}` : `You allowed ${host}`);
					return answer === "once" || answer === "always";
				} finally {
					tab.ask = undefined;
					tab.driver = this.#restingDriver(tab);
					tab.pendingAsks.delete(host);
					this.#scheduleSave();
					this.#changed();
				}
			})();
			tab.pendingAsks.set(host, pending);
		}
		const askedAt = Date.now();
		const allowed = await pending;
		tab.ownerAskedMs = (tab.ownerAskedMs ?? 0) + Date.now() - askedAt;
		return allowed ? { ok: true } : { ok: false, reason: `${host} was not allowed. Do not try to reach it another way; tell the owner what you needed.` };
	}

	/** Record that the tab shows a question for the owner. */
	setAsk(tab: Tab, ask: BrowserAsk | undefined): void { tab.ask = ask; this.#changed(); }

	// --- events from Chromium ------------------------------------------------------------------------------------

	/** The page a session belongs to: the tab's own, or the window it opened while the owner holds it. */
	#pageOf(tab: Tab, sessionId: string) {
		const frame = tab.frames.get(sessionId);
		const child = [...tab.children.values()].find(c => c.sessionId === sessionId || c.page === frame?.page);
		return { sessionId, mainFrameId: frame ? undefined : child ? child.mainFrameId : tab.mainFrameId,
			popup: !!child, child, document: child?.page ?? tab.root };
	}

	#history(tab: Tab, page: TaskPage, session: string) {
		if (this.#cdp) void page.history(this.#cdp, session).then(() => this.#changed()).catch(() => undefined);
	}

	#privatePage(tab: Tab) {
		const publish = tab.publishPage, page = tab.popup?.page ?? tab.root;
		if (!this.#cdp || !publish || !tab.control || tab.controlLost) return;
		const { pageId, revision } = page.state;
		const query = tab.focusQuery = (tab.focusQuery ?? 0) + 1;
		void page.focus(this.#cdp).then(focus => {
			if (tab.publishPage === publish && tab.focusQuery === query && page === (tab.popup?.page ?? tab.root) && page.state.revision === revision) {
				publish({ type: "browser.page", tabId: tab.tabId, pageId, revision, url: page.url, ...focus });
			}
		}).catch(() => undefined);
	}

	#watchFrames(cdp: CdpConnection, sessionId: string) {
		return cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
			filter: [{ type: "iframe" }, { exclude: true }] }, sessionId);
	}

	async #frameControls(cdp: CdpConnection, sessionId: string, frame: { scriptId?: string }) {
		await cdp.send("Runtime.enable", {}, sessionId);
		await cdp.send("Runtime.addBinding", { name: this.#binding, executionContextName: this.#binding }, sessionId);
		frame.scriptId = (await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: this.#ownerScript, worldName: this.#binding, runImmediately: true }, sessionId)).identifier;
	}

	async #attachFrame(cdp: CdpConnection, tab: Tab, page: TaskPage, sessionId: string) {
		const frame = { page, scriptId: undefined };
		tab.frames.set(sessionId, frame);
		this.#sessions.set(sessionId, tab);
		await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }], handleAuthRequests: true }, sessionId);
		await cdp.send("Runtime.runIfWaitingForDebugger", {}, sessionId);
		await this.#watchFrames(cdp, sessionId);
		await cdp.send("Page.enable", {}, sessionId);
		await cdp.send("Page.setInterceptFileChooserDialog", { enabled: true }, sessionId);
		if (tab.input) await this.#frameControls(cdp, sessionId, frame);
	}

	#event(cdp: CdpConnection, event: CdpEvent): void {
		if (event.method === "Browser.downloadWillBegin") {
			const tab = [...this.tabs.values()].find(candidate => event.params.frameId && (candidate.mainFrameId === event.params.frameId || [...candidate.children.values()].some(child => child.mainFrameId === event.params.frameId)));
			if (tab?.control && tab.input) this.#downloadBegan(tab, event.params);
			else void this.#cancelDownload(event.params.guid);
			return;
		}
		if (event.method === "Browser.downloadProgress") {
			for (const tab of this.tabs.values()) if (tab.downloads.has(event.params.guid)) this.#downloadProgress(tab, event.params);
			return;
		}
		if (event.sessionId) {
			const tab = this.#sessions.get(event.sessionId);
			if (!tab) return;
			const page = this.#pageOf(tab, event.sessionId);
			const document = page.document;
			const front = document === (tab.popup?.page ?? tab.root);
			document.trackContext(event, this.#binding);
			if (document.observe(event, page.mainFrameId)) {
				if (event.method === "Page.frameStoppedLoading") this.#history(tab, document, event.sessionId);
				if (event.method === "Page.navigatedWithinDocument") {
					if (page.child) page.child.url = document.url; else tab.url = document.url;
					document.state.revision++;
					if (front) this.#transition(tab);
					this.#history(tab, document, event.sessionId);
				}
				this.#changed();
			}
			switch (event.method) {
				case "Target.attachedToTarget":
					void this.#attachFrame(cdp, tab, document, event.params.sessionId).catch(() => undefined);
					return;
				case "Target.detachedFromTarget":
					tab.frames.delete(event.params.sessionId); this.#sessions.delete(event.params.sessionId); return;
				case "Network.responseReceived": if (!page.popup) this.blocks.response(tab, event.params); return;
				case "Page.windowOpen":
					if (!tab.control) this.#windowUrls.set(tab, String(event.params.url ?? ""));
					return;
				case "Fetch.requestPaused": void this.#paused(cdp, tab, page, event.params); return;
				case "Fetch.authRequired": void this.#authRequired(cdp, tab, page, event.params); return;
				case "Page.javascriptDialogOpening": void this.#dialog(cdp, tab, page, event.params); return;
				case "Page.javascriptDialogClosed": if (tab.standIn?.kind === "dialog") { tab.standIn = undefined; this.#changed(); } return;
				case "Page.fileChooserOpened": this.#fileChooser(tab, page, event.params); return;
				case "Runtime.bindingCalled":
					if (tab.rememberBinding && event.params.name === tab.rememberBinding && !page.popup) this.#submitted(tab, event.params.payload);
					if (front && event.params.name === this.#binding) {
						if (event.params.payload === "focus") this.#privatePage(tab);
						else this.#reported(tab, page, event.params);
					}
					return;
				case "Page.frameNavigated": {
					const frame = event.params.frame;
					if (!page.popup) this.blocks.frame(tab, frame.url, frame.parentId ? undefined : frame.loaderId);
					if (frame.parentId || tab.frames.has(event.sessionId)) return;
					document.commit(frame.unreachableUrl || frame.url + (frame.urlFragment ?? ""), frame.loaderId, !!frame.unreachableUrl);
					if (event.params.type === "BackForwardCacheRestore") document.finish();
					this.#history(tab, document, event.sessionId);
					if (front) {
						this.#transition(tab);
						if (!this.headed || tab.viewport || page.popup) void this.#resize(cdp, tab, event.sessionId, tab.viewport).catch(() => undefined);
					}
					if (page.child) { page.child.url = document.url; page.child.mainFrameId = frame.id; this.#changed(); return; }
					if (!tab.control && !tab.signIn && !frame.unreachableUrl) tab.privateNavigation = false;
					tab.url = document.url || "about:blank"; tab.mainFrameId = event.params.frame.id; tab.updatedAt = this.#now();
					// A new page closes the stand-ins of the old one (a drop-down on a page that is gone).
					if (tab.standIn && (tab.standIn.kind === "select" || tab.standIn.kind === "picker" || tab.standIn.kind === "datalist")) tab.standIn = undefined;
					this.#scheduleSave(); this.#changed();
					return;
				}
			}
			return;
		}
		if (event.method === "Target.targetInfoChanged") {
			const info = event.params.targetInfo as { targetId: string; url: string; title: string; type: string };
			const tab = [...this.tabs.values()].find(candidate => candidate.targetId === info.targetId);
			if (tab) {
				if (info.url && !tab.control && !tab.privateNavigation) tab.url = webAddress(info.url) || "about:blank";
				tab.title = tab.privateNavigation || info.title === tab.url ? "" : String(info.title ?? "").slice(0, 200);
				tab.updatedAt = this.#now(); this.#scheduleSave(); this.#changed();
				return;
			}
		} else if (event.method === "Target.targetCreated") {
			const info = event.params.targetInfo as { targetId: string; type: string; openerId?: string };
			const known = [...this.tabs.values()].some(tab => tab.targetId === info.targetId);
			const opener = info.openerId ? [...this.tabs.values()].find(tab => tab.targetId === info.openerId || tab.children.has(info.openerId!)) : undefined;
			if (info.type !== "page" || !opener || known) return;
			if (opener.control && opener.input) {
				this.#child(opener, info.targetId, opener.children.get(info.openerId!)?.page ?? opener.root, "window");
			} else {
				const url = this.#windowUrls.get(opener);
				this.#windowUrls.delete(opener);
				if (url && /^https?:\/\//i.test(url) && opener.sessionId && !opener.stopped && !opener.control && !opener.signIn) {
					void cdp.send("Page.navigate", { url }, opener.sessionId).catch(() => undefined);
				}
			}
		} else if (event.method === "Target.attachedToTarget") {
			if (!event.params.waitingForDebugger) return;
			const { targetInfo, sessionId } = event.params;
			const owner = [...this.tabs.values()].find(tab => tab.children.has(targetInfo.targetId));
			if (owner?.control && owner.input) {
				void this.#adoptPopup(cdp, owner, owner.children.get(targetInfo.targetId)!, sessionId);
				return;
			}
			if (targetInfo.openerId) {
				void this.#closeAgentWindow(cdp, targetInfo.targetId, sessionId);
				return;
			}
			void this.#checkBlank(cdp, targetInfo.targetId, sessionId).catch(() => undefined);
		} else if (event.method === "Target.targetDestroyed" || event.method === "Target.targetCrashed") {
			const targetId = event.params.targetId as string;
			this.#blanks.delete(targetId);
			const popupOwner = [...this.tabs.values()].find(candidate => candidate.children.has(targetId));
			if (popupOwner) { this.#dropPopup(popupOwner, popupOwner.children.get(targetId)!); return; }
			const tab = [...this.tabs.values()].find(candidate => candidate.targetId === targetId);
			if (tab && event.method === "Target.targetDestroyed") {
				if (tab.sessionId) this.#sessions.delete(tab.sessionId);
				tab.sessionId = undefined; delete tab.targetId;
				for (const entry of [...tab.viewers]) { tab.viewers.delete(entry); entry.viewer.close(); entry.ended("closed"); }
				this.#changed();
			}
		}
	}

	async #dialog(cdp: CdpConnection, tab: Tab, page: { sessionId: string }, params: Record<string, any>): Promise<void> {
		const type = String(params.type) as "alert" | "confirm" | "prompt" | "beforeunload";
		if (tab.control && tab.input) {
			// The owner answers. The page is stuck until then and input would hang, so what is queued is dropped.
			tab.input?.clear();
			tab.pending.sessionId = page.sessionId;
			tab.standIn = { kind: "dialog", origin: URL.parse(params.url)?.origin, id: this.#standInSeq++, dialogType: type, message: String(params.message ?? "").slice(0, 2_000), ...(type === "prompt" ? { defaultPrompt: String(params.defaultPrompt ?? "").slice(0, 1_000) } : {}) };
			this.#changed();
			return;
		}
		// An agent is driving: a page dialog stops its script and blocks input until answered. Alerts and "leave this page" are
		// accepted, questions are declined, and what the page said is a step.
		const accept = type === "alert" || type === "beforeunload";
		if (!tab.privateNavigation) this.step(tab, `A page ${type} said “${String(params.message ?? "").slice(0, 60)}”`, "done");
		await cdp.send("Page.handleJavaScriptDialog", { accept }, page.sessionId).catch(() => undefined);
	}

	#fileChooser(tab: Tab, page: { sessionId: string }, params: Record<string, any>): void {
		if (!tab.control || typeof params.backendNodeId !== "number") { this.step(tab, "A file chooser was blocked", "done"); return; }
		tab.pending.file = { backendNodeId: params.backendNodeId, sessionId: page.sessionId };
		const document = this.#pageOf(tab, page.sessionId).document;
		const origin = [...document.contexts.values()].find(c => c.frameId === params.frameId)?.origin;
		tab.standIn = { kind: "file", origin, id: this.#standInSeq++, multiple: params.mode === "selectMultiple" };
		this.#changed();
	}

	async #authRequired(cdp: CdpConnection, tab: Tab, page: { sessionId: string }, params: Record<string, any>): Promise<void> {
		const requestId = String(params.requestId);
		const answer = (response: "CancelAuth" | "ProvideCredentials", credentials: { username?: string; password?: string } = {}) =>
			cdp.send("Fetch.continueWithAuth", { requestId, authChallengeResponse: { response, ...credentials } }, page.sessionId).catch(() => undefined);
		if (!tab.control || !tab.input || tab.standIn?.kind === "dialog") { await answer("CancelAuth"); return; }
		const challenge = (params.authChallenge ?? {}) as { origin?: string; realm?: string; source?: string };
		if (tab.pending.auth) { await answer("CancelAuth"); return; } // One prompt at a time.
		tab.pending.auth = { requestId, sessionId: page.sessionId };
		tab.standIn = { kind: "auth", id: this.#standInSeq++, origin: String(challenge.origin ?? "").slice(0, 200), ...(challenge.realm ? { realm: String(challenge.realm).slice(0, 200) } : {}), proxy: challenge.source === "Proxy" };
		this.#changed();
	}

	/** The page script reported native UI the picture cannot show. Ignored unless the owner holds the tab. */
	#reported(tab: Tab, page: { sessionId: string }, params: Record<string, any>): void {
		if (!tab.control) return;
		let report: NativeReport;
		try { report = JSON.parse(String(params.payload)) as NativeReport; } catch { return; }
		if (typeof report !== "object" || report === null) return;
		// Page bindings are callable by untrusted scripts, not just by our injected listeners.
		if (report.kind !== "datalist-close" && !Number.isSafeInteger(report.id)) return;
		if ((report.kind === "select" || report.kind === "datalist") && (!Array.isArray(report.options) || report.options.some(option => !option || typeof option !== "object"))) return;
		if (report.kind === "picker" && !["date", "time", "datetime-local", "month", "week", "color"].includes(report.input)) return;
		// A dialog or a prompt of the site is in front; native UI behind it waits.
		if (tab.standIn && (tab.standIn.kind === "dialog" || tab.standIn.kind === "auth" || tab.standIn.kind === "file")) return;
		tab.pending.contextId = typeof params.executionContextId === "number" ? params.executionContextId : undefined;
		tab.pending.sessionId = page.sessionId;
		const origin = this.#pageOf(tab, page.sessionId).document.contexts.get(`${page.sessionId}:${params.executionContextId}`)?.origin;
		const text = (value: unknown, max: number) => typeof value === "string" ? value.slice(0, max) : "";
		if (report.kind === "select" && Array.isArray(report.options)) {
			tab.standIn = {
				kind: "select", origin, id: this.#standInSeq++, ...(report.label ? { label: text(report.label, 80) } : {}), selected: text(report.selected, 10),
				options: report.options.slice(0, 500).map(option => ({ value: text(option.value, 10), label: text(option.label, 200), ...(option.disabled ? { disabled: true } : {}), ...(option.group ? { group: text(option.group, 100) } : {}) })),
			};
			tab.pending.standInId = report.id;
		} else if (report.kind === "picker") {
			tab.standIn = {
				kind: "picker", origin, id: this.#standInSeq++, input: report.input, value: text(report.value, 64), ...(report.label ? { label: text(report.label, 80) } : {}),
				...(report.min ? { min: text(report.min, 40) } : {}), ...(report.max ? { max: text(report.max, 40) } : {}), ...(report.step ? { step: text(report.step, 20) } : {}),
			};
			tab.pending.standInId = report.id;
		} else if (report.kind === "datalist" && Array.isArray(report.options)) {
			tab.standIn = { kind: "datalist", origin, id: this.#standInSeq++, options: report.options.slice(0, 50).map(option => ({ value: text(option.value, 200), ...(option.label ? { label: text(option.label, 120) } : {}) })) };
			tab.pending.standInId = report.id;
		} else if (report.kind === "datalist-close") {
			if (tab.standIn?.kind !== "datalist") return;
			tab.standIn = undefined;
		} else return;
		this.#changed();
	}

	async #paused(cdp: CdpConnection, tab: Tab, page: { sessionId: string; mainFrameId: string | undefined }, params: Record<string, any>): Promise<void> {
		const requestId = String(params.requestId);
		const decide = async (): Promise<boolean> => {
			let url: URL;
			try { url = new URL(String(params.request?.url)); } catch { return false; }
			if (url.protocol === "data:" || url.protocol === "blob:" || url.protocol === "about:") return true;
			if (url.protocol !== "http:" && url.protocol !== "https:") return false;
			const host = siteHost(url.href)!;
			// Do not forward a private POST to another origin, even across a 307 redirect.
			if (tab.signIn && (params.resourceType === "Document" || params.request?.method === "POST") && url.origin !== tab.signIn.origin) return false;
			const decided = this.options.sites.ruleFor(host);
			if (decided.rule === "never") {
				if (params.resourceType === "Document" && params.frameId === page.mainFrameId) {
					const document = this.#pageOf(tab, page.sessionId).document;
					document.blockedHost = host; document.fail(); this.#changed();
				}
				if (!tab.control && !tab.blockedNotes.has(host)) { tab.blockedNotes.add(host); this.step(tab, `Blocked ${host}`, "done"); }
				return false;
			}
			const isNavigation = params.resourceType === "Document" && params.frameId === page.mainFrameId;
			if (!tab.control) {
				const cooldown = this.blocks.cooldown(host);
				if (cooldown) {
					if (isNavigation) {
						tab.deniedNavigation = cooldown;
						tab.refused = true;
						this.#scheduleSave();
					}
					return false;
				}
			}
			// A page cannot reach the machine's own network unless the owner named that site.
			if (!isNavigation && isPrivateHost(host) && !decided.site) {
				let current = ""; try { current = new URL(tab.url).hostname; } catch { /* Blank. */ }
				if (!isPrivateHost(current)) return false;
			}
			// While the owner drives, a page the owner reaches by clicking is the owner's own choice; Never still holds.
			// Cross-origin iframes may be isolated targets without Page events on this session.
			if (!isNavigation && params.resourceType === "Document" && params.frameId && page.mainFrameId) this.blocks.frame(tab, url.href);
			if (isNavigation && decided.rule === "ask" && !tab.control) return (await this.authorize(tab, url.href)).ok;
			return true;
		};
		let allowed = false;
		try { allowed = await decide(); } catch (error) { this.options.log(`shared browser: request check failed: ${error}`); }
		if (cdp.closed) return;
		await cdp.send(allowed ? "Fetch.continueRequest" : "Fetch.failRequest", allowed ? { requestId } : { requestId, errorReason: "BlockedByClient" }, page.sessionId).catch(() => undefined);
	}

	// --- the owner takes a tab over ------------------------------------------------------------------------------

	/** How long a client that lost its socket keeps the tab before it is handed back. A reconnect inside this takes it back. */
	static readonly RELEASE_AFTER_MS = 30_000;
	/** The longest an agent's call waits for the owner. After that it gets a plain message and the agent may try again. */
	static readonly HOLD_AT_MOST_MS = 30 * 60_000;

	/** The session of the page in front: a window the page opened while the owner holds the tab, else the tab's own. */
	#front(tab: Tab): { targetId: string; sessionId: string } | undefined {
		if (tab.popup?.sessionId) return { targetId: tab.popup.targetId, sessionId: tab.popup.sessionId };
		return tab.targetId && tab.sessionId ? { targetId: tab.targetId, sessionId: tab.sessionId } : undefined;
	}

	#holding(tabId: number, holder: string): Tab {
		const tab = this.tabs.get(tabId);
		if (!tab) throw new ServerError("not_found", "There is no such browser tab");
		if (!tab.control || tab.control.holder !== holder) throw new ServerError("permission_denied", "This device does not hold the tab");
		return tab;
	}

	/**
	 * Hold a tab. One client at a time: another's hold needs `steal`. The agent's calls in flight are cancelled (they could
	 * read what the owner is about to type) and its next ones wait. Nothing the owner does is written down.
	 */
	async takeOver(tabId: number, request: { holder: string; label: string; steal: boolean; connection?: object; publishPage?: Tab["publishPage"] }): Promise<{ granted: boolean; tab: Tab }> {
		const tab = this.tabs.get(tabId);
		if (!tab) throw new ServerError("not_found", "There is no such browser tab");
		const cdp = this.#cdp;
		if (!cdp || cdp.closed || !tab.sessionId) throw new ServerError("not_ready", "This tab is not open in the browser right now");
		if (tab.changingControl || (tab.signIn && !["approve", "manual"].includes(tab.signIn.prompt.phase))) throw new ServerError("not_ready", "The driver is changing. Try again in a moment.");
		tab.signIn?.cancel();
		tab.remember = undefined;
		if (tab.control && !request.steal && (tab.control.holder !== request.holder || (!tab.controlLost && tab.controlConnection !== request.connection))) return { granted: false, tab };
		clearTimeout(tab.controlLost); tab.controlLost = undefined;
		tab.controlConnection = request.connection;
		tab.publishPage = request.publishPage;
		if (tab.control) {
			// The same client again (it reconnected) or another that took it: hold on, only the name may change.
			tab.input?.clear();
			if (tab.control.holder !== request.holder) void this.#resetViewport(tab);
			tab.control = { ...tab.control, holder: request.holder, label: request.label };
			this.#transition(tab);
			this.#changed();
			return { granted: true, tab };
		}
		// Another worker on this task may call a tool while the owner drives.
		tab.control = { holder: request.holder, label: request.label, since: this.#now(), conversationId: tab.conversationId, threadId: tab.threadId };
		tab.driver = "owner";
		tab.privateNavigation = true;
		tab.title = "";
		this.#scheduleSave();
		this.#transition(tab);
		// Calls in flight end now, with a note that says why; the ones that follow wait for the hand back.
		tab.changingControl = true;
		tab.abort.abort("takeover");
		// Detach the CLI daemon too: it subscribes to page events even between calls.
		this.options.disconnectAgent?.(tabId);
		tab.abort = new AbortController();
		tab.input = new InputQueue((call, current) => {
			const front = this.#front(tab);
			const connection = this.#cdp;
			if (!front || !connection || connection.closed) return Promise.resolve();
			const send = (method: string, params = {}) => connection.send(method, params, front.sessionId, 5_000);
			if (call.method === "openLink") return this.context({ type: "browser.context", action: "openLink", id: "link", tabId, holder: tab.control!.holder,
				...this.#identity(tab), x: Number(call.params.x), y: Number(call.params.y) });
			if (call.method === "history") return send("Page.getNavigationHistory").then(({ entries, currentIndex }) => {
				const entry = entries[currentIndex + Number(call.params.delta)];
				if (entry && current()) return send("Page.navigateToHistoryEntry", { entryId: entry.id });
			});
			return send(call.method, call.params);
		}, () => this.options.log("shared browser: input failed"));
		try { await this.#enterOwnerMode(cdp, tab); }
		catch {
			tab.control = undefined; tab.controlConnection = undefined; tab.input.close(); tab.input = undefined;
			tab.publishPage = undefined; this.#transition(tab);
			tab.driver = this.#restingDriver(tab);
			for (const wake of [...tab.held.keys()]) wake();
			this.#changed();
			throw new ServerError("bad_request", "Could not take the tab over");
		} finally { tab.changingControl = false; }
		this.#privatePage(tab);
		this.step(tab, "You took over", "done");
		this.#changed();
		return { granted: true, tab };
	}

	/** The page behaves for a person: windows open for real, native UI is reported, downloads are kept for the owner. */
	async #enterOwnerMode(cdp: CdpConnection, tab: Tab): Promise<void> {
		const sessionId = tab.sessionId;
		if (!sessionId) return;
		const send = (method: string, params: object = {}) => cdp.send(method, params, sessionId);
		// The page's reporting function exists only for a session that has the Runtime domain on, so it is added after it.
		await send("Runtime.enable");
		await send("Runtime.addBinding", { name: this.#binding, executionContextName: this.#binding });
		const binding = tab.rememberBinding = `__save${randomBytes(12).toString("hex")}`;
		await send("Runtime.addBinding", { name: binding, executionContextName: binding });
		tab.rememberScriptId = (await send("Page.addScriptToEvaluateOnNewDocument", {
			worldName: binding, source: rememberScript(binding), runImmediately: true,
		}) as { identifier: string }).identifier;
		tab.ownerScriptId = (await send("Page.addScriptToEvaluateOnNewDocument", { source: this.#ownerScript, worldName: this.#binding, runImmediately: true }) as { identifier: string }).identifier;
		for (const [id, frame] of tab.frames) await this.#frameControls(cdp, id, frame).catch(() => undefined);
		// Chromium's download policy is profile-wide. Use the DevTools GUID, never guess from a suggested filename.
		await cdp.send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: join(this.options.directory, "transfer"), eventsEnabled: true });
	}

	async #leaveOwnerMode(cdp: CdpConnection | undefined, sessionId: string | undefined, scriptId: string | undefined): Promise<void> {
		if (cdp && !cdp.closed && sessionId) {
			const send = (method: string, params: object = {}) => cdp.send(method, params, sessionId).catch(() => undefined);
			if (scriptId) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId });
			const reset = await send("Page.addScriptToEvaluateOnNewDocument", { worldName: this.#binding, runImmediately: true,
				source: `globalThis[Symbol.for(${JSON.stringify(NATIVE_OWNER_FLAG)})] = false;
				globalThis.contextClick = null;
				document.getSelection()?.removeAllRanges();
				const active = document.activeElement;
				if (active?.selectionStart != null) active.setSelectionRange(active.selectionEnd, active.selectionEnd);
				for (const field of document.querySelectorAll('input[type="password"],input[autocomplete="one-time-code"]')) field.value = "";` }) as { identifier: string } | undefined;
			if (reset) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: reset.identifier });
			await send("Runtime.removeBinding", { name: this.#binding });
			await send("Runtime.disable");
		}
	}

	/** Remove what the owner's session left on disk: files handed to a chooser and files the page downloaded. */
	async #cleanTransfers(tab: Tab): Promise<void> {
		const files = [...tab.downloads.values()];
		tab.downloads.clear();
		const upload = tab.uploadDir;
		tab.uploadDir = undefined;
		if (![...this.tabs.values()].some(other => other !== tab && other.control && other.input)) {
			await this.#cdp?.send("Browser.setDownloadBehavior", { behavior: "deny" }).catch(() => undefined);
		}
		if (upload) await rm(upload, { recursive: true, force: true }).catch(() => undefined);
		await Promise.all(files.map(async ({ download, path }) => {
			if (download.state === "downloading") await this.#cancelDownload(download.id);
			if (path) await rm(path, { force: true }).catch(() => undefined);
		}));
	}

	/** Give the tab back. The agent's waiting calls carry on with a note that the page changed. */
	async handBack(tabId: number, holder: string | undefined, reason: "owner" | "disconnected" | "closed" = "owner"): Promise<Tab> {
		const tab = this.tabs.get(tabId);
		if (!tab) throw new ServerError("not_found", "There is no such browser tab");
		if (!tab.control) return tab;
		if (tab.changingControl) throw new ServerError("not_ready", "The driver is changing");
		if (holder !== undefined && tab.control.holder !== holder) throw new ServerError("permission_denied", "This device does not hold the tab");
		clearTimeout(tab.controlLost); tab.controlLost = undefined;
		const cdp = this.#cdp;
		tab.changingControl = true;
		const { since: from, conversationId, threadId } = tab.control;
		tab.input?.close(); tab.input = undefined;
		// A question the page is still waiting on is answered the way an agent's would be, so the page is not left stuck.
		const sessionId = tab.pending.sessionId ?? tab.sessionId;
		if (tab.standIn?.kind === "dialog" && cdp && !cdp.closed) await cdp.send("Page.handleJavaScriptDialog", { accept: tab.standIn.dialogType === "alert" || tab.standIn.dialogType === "beforeunload" }, sessionId).catch(() => undefined);
		if (tab.pending.auth && cdp && !cdp.closed) await cdp.send("Fetch.continueWithAuth", { requestId: tab.pending.auth.requestId, authChallengeResponse: { response: "CancelAuth" } }, tab.pending.auth.sessionId).catch(() => undefined);
		tab.standIn = undefined; tab.pending = {};
		tab.publishPage = undefined;
		await this.#closeChildren(tab);
		await Promise.all([...tab.frames].map(([id, frame]) => this.#leaveOwnerMode(cdp, id, frame.scriptId)));
		const scriptId = tab.ownerScriptId; tab.ownerScriptId = undefined;
		if (tab.rememberBinding && tab.sessionId && cdp) {
			await cdp.send("Runtime.removeBinding", { name: tab.rememberBinding }, tab.sessionId).catch(() => undefined);
			await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: tab.rememberScriptId }, tab.sessionId).catch(() => undefined);
			tab.rememberBinding = undefined;
		}
		if (reason !== "owner") tab.remember = undefined;
		await this.#resetViewport(tab);
		await this.#leaveOwnerMode(cdp, tab.sessionId, scriptId);
		await this.#cleanTransfers(tab);
		tab.control = undefined;
		tab.controlConnection = undefined; tab.changingControl = false;
		this.#transition(tab);
		tab.lastSpan = { from, to: this.#now() };
		tab.needsSnapshot = true;
		if (reason === "owner") {
			this.blocks.clear(tab);
			// A held tool already tells its caller. The same signal cancels the grace
			// period on Stop, close, disconnect or another Take over.
			if (![...tab.held.values()].includes(conversationId)) {
				const { signal } = tab.abort;
				setTimeout(() => {
					if (!signal.aborted && !tab.stopped && !tab.control && this.tabs.get(tabId) === tab) {
						this.options.notifyHandBack?.(tab, conversationId, threadId);
					}
				}, 1000).unref();
			}
		}
		tab.driver = tab.pendingAsks.size > 0 ? "waiting" : this.#restingDriver(tab);
		this.step(tab, reason === "disconnected" ? "The tab was handed back (that device went away)" : "You handed the tab back", "done");
		for (const wake of [...tab.held.keys()]) wake();
		this.#scheduleSave();
		this.#changed();
		return tab;
	}

	/** A client's socket closed. Its tabs stay held for a short while, so a dropped connection that returns carries on. */
	connectionLost(holder: string, connection?: object): void {
		for (const tab of this.tabs.values()) {
			if (tab.control?.holder !== holder || tab.controlLost || (connection !== undefined && tab.controlConnection !== connection)) continue;
			tab.input?.clear();
			tab.publishPage = undefined;
			tab.controlLost = setTimeout(() => {
				// Leave the lost marker set so the same device can reclaim a verification even after the grace period.
				if (tab.block?.verification) return;
				tab.controlLost = undefined;
				void this.handBack(tab.tabId, holder, "disconnected").catch(() => undefined);
			}, BrowserHost.RELEASE_AFTER_MS);
		}
	}

	/**
	 * An agent's call arrives. While the owner holds the tab it waits here, so it neither reads the page nor types into it.
	 * Returns what the call should be told when it carries on, or why it gave up.
	 */
	async waitForOwner(tab: Tab, signal: AbortSignal, maxMs = BrowserHost.HOLD_AT_MOST_MS, conversationId = tab.conversationId): Promise<{ held: false } | { held: true; ms: number; outcome: "handed-back" | "stopped" | "too-long" }> {
		if (!tab.control && !tab.signIn) return { held: false };
		const started = Date.now();
		while (tab.control || tab.signIn) {
			if (signal.aborted || tab.stopped) return this.#heldDone(started, "stopped");
			const left = maxMs - (Date.now() - started);
			if (left <= 0) return this.#heldDone(started, "too-long");
			await new Promise<void>(resolve => {
				const wake = (): void => { clearTimeout(timer); signal.removeEventListener("abort", wake); tab.held.delete(wake); resolve(); };
				const timer = setTimeout(wake, Math.min(left, 60_000));
				signal.addEventListener("abort", wake, { once: true });
				tab.held.set(wake, conversationId);
				this.#changed();
			});
		}
		return this.#heldDone(started, "handed-back");
	}

	#heldDone(started: number, outcome: "handed-back" | "stopped" | "too-long"): { held: true; ms: number; outcome: "handed-back" | "stopped" | "too-long" } {
		this.#changed();
		return { held: true, ms: Date.now() - started, outcome };
	}

	#pageSize!: { width: number; height: number };

	#metrics(size: Tab["viewport"] = this.#pageSize) {
		const { width, height } = this.#process.dimensions;
		return { ...size, deviceScaleFactor: 1, mobile: false, ...(this.headed ? {} : { screenWidth: width, screenHeight: height }) };
	}

	// A scaled capture temporarily changes the compositor size. Never let a second
	// capture or a viewport change save that temporary size as the original.
	#withViewport<T>(tab: Tab, run: () => Promise<T>): Promise<T> {
		const result = (tab.captureQueue ?? Promise.resolve()).then(run);
		tab.captureQueue = result.then(() => undefined, () => undefined);
		return result;
	}

	// Running a scaled screenshot alongside a screencast leaves Chromium producing
	// fewer frames even after the clip is gone. Stop *before* capturing, not after.
	// The viewport queue excludes other captures, resizes and new screencasts.
	#withPausedViews<T>(tab: Tab, capture: () => Promise<T>): Promise<T> {
		return this.#withViewport(tab, async () => {
			const viewers = [...tab.viewers].map(entry => entry.viewer);
			try {
				await Promise.all(viewers.map(viewer => viewer.pauseCapture()));
				return await capture();
			} finally {
				await Promise.all(viewers.map(viewer => viewer.resumeCapture()));
			}
		});
	}

	#resize(cdp: CdpConnection, tab: Tab, session: string, size?: Tab["viewport"]) {
		return this.#withViewport(tab, () => cdp.send("Emulation.setDeviceMetricsOverride", this.#metrics(size), session));
	}

	agentScreenshot(tab: Tab, params: object) {
		const session = tab.sessionId, cdp = this.#cdp, signal = tab.abort.signal;
		return this.#withViewport(tab, async () => {
			if (!cdp || !session || tab.sessionId !== session || signal.aborted || tab.control || tab.signIn) throw new Error("Tab unavailable");
			const shot = await cdp.send("Page.captureScreenshot", params, session);
			if (signal.aborted || tab.control || tab.signIn) throw new Error("Tab unavailable");
			return shot;
		});
	}

	async #resetViewport(tab: Tab) {
		if (!tab.viewport) return;
		tab.viewport = undefined;
		if (tab.sessionId && this.#cdp) await this.#resize(this.#cdp, tab, tab.sessionId).catch(() => undefined);
		if (tab.popup && this.#cdp) await this.#resize(this.#cdp, tab, tab.popup.sessionId).catch(() => undefined);
	}

	async layout(request: BrowserLayoutRequest) {
		const tab = this.#holding(request.tabId, request.holder);
		const { host, width, height } = request;
		const session = this.#front(tab)?.sessionId;
		const cdp = this.#cdp;
		if (!cdp || tab.changingControl || !session || popupHost((tab.popup?.page ?? tab.root).url) !== host) {
			throw new ServerError("not_ready", "The page changed. Try again.");
		}
		const sites = this.options.sites;
		const choice = request.fit ? "phone" : request.layout ?? sites.layouts.get(host);
		const layout = choice ?? "phone";
		// Keep 1 CSS pixel per input unit even without a viewport meta tag. Mobile emulation
		// would apply Chrome's implicit 980px layout and invalidate the input transform.
		let resize: Promise<unknown> | undefined;
		const size = layout === "phone" ? { width, height } : { width: 1024, height: Math.min(2560, Math.round(height * 1024 / width)) };
		if (tab.viewport?.width !== size.width || tab.viewport.height !== size.height) {
			const shrinking = request.fit && tab.viewport && size.height < tab.viewport.height;
			tab.viewport = size;
			const page = tab.popup?.page ?? tab.root;
			const revision = ++page.state.revision;
			resize = this.#resize(cdp, tab, session, size).then(async () => {
				// The phone IME occupies real viewport space. Chromium does not scroll
				// the focused editor on an emulated resize (including inside frames).
				if (shrinking && page.state.revision === revision && tab.viewport === size &&
					tab.control?.holder === request.holder && this.#front(tab)?.sessionId === session) {
					await page.focus(cdp, true);
				}
			});
			this.#transition(tab);
		}
		const saved = !request.fit && request.layout && host ? sites.setLayout(host, request.layout) : undefined;
		const [viewport] = await Promise.all([
			choice ? undefined : cdp.send<{ result: { value?: boolean } }>("Runtime.evaluate", {
				expression: `!!document.querySelector('meta[name="viewport" i]')`, returnByValue: true,
			}, session, 2000).catch(() => undefined),
			resize, saved,
		]);
		return { layout, suggestDesktop: viewport?.result.value === false };
	}

	async sharp(request: BrowserSharpRequest) {
		const { tabId, holder, token, x, y, width, height, scale } = request;
		const tab = this.#holding(tabId, holder);
		const size = tab.viewport;
		const cdp = this.#cdp, session = this.#front(tab)?.sessionId;
		const { revision } = this.#identity(tab);
		if (!cdp || !session || tab.changingControl || !size || x + width > size.width || y + height > size.height || width * height * scale ** 2 > 12_000_000) {
			throw new ServerError("bad_request", "Invalid visible region");
		}
		// captureScreenshot clips in document space, not screen space.
		const { data } = await this.#withPausedViews(tab, async () => {
			const { cssVisualViewport: view } = await cdp.send<{ cssVisualViewport: { pageX: number; pageY: number } }>("Page.getLayoutMetrics", {}, session);
			return cdp.send<{ data: string }>("Page.captureScreenshot", {
				format: "jpeg", quality: 92, captureBeyondViewport: true,
				clip: { x: view.pageX + x, y: view.pageY + y, width, height, scale },
			}, session, 5000);
		});
		if (this.#holding(tabId, holder).viewport !== size || this.#front(tab)?.sessionId !== session || this.#identity(tab).revision !== revision) throw new ServerError("not_ready", "The page changed");
		const frame = encodeBrowserPicture({ tabId, seq: token, width, height, capturedAt: Date.now(), jpeg: Buffer.from(data, "base64") });
		frame[0] = BROWSER_FRAME.sharp;
		return frame;
	}

	/** Input from the client that holds the tab. Dropped when it does not, or while a page dialog is open. */
	input(tabId: number, holder: string, event: BrowserInputEvent): void {
		const tab = this.tabs.get(tabId);
		if (!tab?.control || tab.control.holder !== holder || !tab.input) return;
		if (tab.changingControl || tab.standIn?.kind === "dialog") return;
		for (const { viewer } of tab.viewers) viewer.activity();
		if (event.type === "mouse" && (event.button === 2 || event.button === 1 && (event.modifiers & 6))) {
			if (event.action === "up") tab.input.push([{ method: "openLink", params: { x: event.x, y: event.y } }]);
			return;
		}
		tab.input.push(inputCalls(event));
	}

	// --- stand-ins: answering the native UI the picture does not show --------------------------------------------

	/** A page dialog, answered outside the input queue: input hangs while a dialog is open. */
	async answerDialog(tabId: number, holder: string, standIn: number, accept: boolean, text: string | undefined): Promise<void> {
		const tab = this.#holding(tabId, holder);
		if (tab.standIn?.kind !== "dialog" || tab.standIn.id !== standIn) return;
		const sessionId = tab.pending.sessionId ?? tab.sessionId;
		tab.standIn = undefined;
		this.#changed();
		await this.#cdp?.send("Page.handleJavaScriptDialog", { accept, ...(accept && text !== undefined ? { promptText: text } : {}) }, sessionId).catch(() => undefined);
	}

	/** A drop-down, a picker or a suggestion list. The page script applies the choice and fires the page's own events. */
	async answerStandIn(tabId: number, holder: string, standIn: number, value: string | undefined): Promise<void> {
		const tab = this.#holding(tabId, holder);
		const current = tab.standIn;
		if (!current || current.id !== standIn || (current.kind !== "select" && current.kind !== "picker" && current.kind !== "datalist")) return;
		const { standInId, contextId, sessionId } = tab.pending;
		tab.standIn = undefined; tab.pending.standInId = undefined;
		this.#changed();
		if (value === undefined || standInId === undefined || contextId === undefined || !sessionId) return;
		const expression = `globalThis[Symbol.for(${JSON.stringify(NATIVE_APPLY)})](${standInId}, ${JSON.stringify(value)})`;
		await this.#cdp?.send("Runtime.evaluate", { expression, contextId }, sessionId).catch(() => undefined);
	}

	/** The site's own sign-in prompt (HTTP authentication). The credentials go to that one request and are not kept. */
	async answerAuth(tabId: number, holder: string, standIn: number, credentials: { username: string; password: string } | undefined): Promise<void> {
		const tab = this.#holding(tabId, holder);
		const pending = tab.pending.auth;
		if (tab.standIn?.kind !== "auth" || tab.standIn.id !== standIn || !pending) return;
		tab.pending.auth = undefined; tab.standIn = undefined;
		this.#changed();
		await this.#cdp?.send("Fetch.continueWithAuth", {
			requestId: pending.requestId,
			authChallengeResponse: credentials ? { response: "ProvideCredentials", username: credentials.username, password: credentials.password } : { response: "CancelAuth" },
		}, pending.sessionId).catch(() => undefined);
	}

	/** Files from the owner's device for the page's file chooser. They are written to a private folder, handed over, and removed on hand back. */
	async answerUpload(tabId: number, holder: string, standIn: number, files: { name: string; data: string }[] | undefined): Promise<void> {
		const tab = this.#holding(tabId, holder);
		const pending = tab.pending.file;
		if (tab.standIn?.kind !== "file" || tab.standIn.id !== standIn || !pending) return;
		if (!files || files.length === 0) { tab.pending.file = undefined; tab.standIn = undefined; this.#changed(); return; }
		const total = files.reduce((sum, file) => sum + base64Bytes(file.data), 0);
		if (total > BROWSER_FILE_BYTES) throw new ServerError("bad_request", `Those files are ${(total / 1_048_576).toFixed(1)} MB. The most this browser takes from a device is ${BROWSER_FILE_BYTES / 1_048_576} MB at a time.`);
		if (!tab.standIn.multiple && files.length > 1) throw new ServerError("bad_request", "This page takes one file");
		const root = tab.uploadDir ??= join(this.options.directory, "transfer", `u${tab.tabId}-${randomBytes(4).toString("hex")}`);
		const paths: string[] = [];
		for (const [index, file] of files.entries()) {
			const directory = join(root, `${standIn}-${index}`);
			await mkdir(directory, { recursive: true, mode: 0o700 });
			const path = join(directory, safeFileName(file.name));
			await writeFile(path, Buffer.from(file.data, "base64"), { mode: 0o600 });
			paths.push(path);
		}
		if (tab.uploadDir !== root || tab.control?.holder !== holder || tab.standIn?.id !== standIn) {
			if (tab.uploadDir !== root) await rm(root, { recursive: true, force: true }).catch(() => undefined);
			return;
		}
		tab.pending.file = undefined; tab.standIn = undefined;
		this.#changed();
		await this.#cdp?.send("DOM.setFileInputFiles", { files: paths, backendNodeId: pending.backendNodeId }, pending.sessionId);
	}

	async #cancelDownload(guid: string): Promise<void> {
		await this.#cdp?.send("Browser.cancelDownload", { guid }).catch(() => undefined);
		if (/^[a-f0-9-]+$/i.test(guid)) await rm(join(this.options.directory, "transfer", guid), { force: true }).catch(() => undefined);
	}
	#downloadBegan(tab: Tab, params: Record<string, any>): void {
		if (!tab.control || typeof params.guid !== "string") return;
		const id = params.guid.slice(0, 80);
		if (!/^[a-f0-9-]+$/i.test(id)) return;
		tab.downloads.set(id, { download: { id, name: safeFileName(String(params.suggestedFilename ?? ""), "download"), state: "downloading", received: 0 } });
		this.#changed();
	}

	#downloadProgress(tab: Tab, params: Record<string, any>): void {
		const entry = tab.downloads.get(String(params.guid));
		if (!entry) return;
		entry.download.received = Number(params.receivedBytes) || 0;
		if (typeof params.totalBytes === "number" && params.totalBytes > 0) entry.download.total = params.totalBytes;
		if (entry.download.reason === "tooLarge") return;
		if (Math.max(entry.download.received, entry.download.total ?? 0) > BROWSER_FILE_BYTES) {
			entry.download.state = "failed"; entry.download.reason = "tooLarge";
			void this.#cancelDownload(entry.download.id);
		} else if (params.state === "canceled") { entry.download.state = "failed"; entry.download.reason = "failed"; }
		else if (params.state === "completed") {
			entry.path = join(this.options.directory, "transfer", entry.download.id);
			entry.download.state = "ready";
		}
		this.#changed();
	}

	/** Bring a downloaded file to the client, or drop it. The file leaves the backend once it has been handed over. */
	async takeDownload(tabId: number, holder: string, downloadId: string, discard: boolean): Promise<{ name: string; size: number; data?: string }> {
		const tab = this.#holding(tabId, holder);
		const entry = tab.downloads.get(downloadId);
		if (!entry) throw new ServerError("not_found", "That download is gone");
		if (discard) {
			tab.downloads.delete(downloadId); this.#changed();
			if (entry.download.state === "downloading") await this.#cancelDownload(downloadId);
			if (entry.path) await rm(entry.path, { force: true }).catch(() => undefined);
			return { name: entry.download.name, size: 0 };
		}
		if (entry.download.state !== "ready" || !entry.path) throw new ServerError("not_ready", "That download is not finished");
		const size = (await stat(entry.path)).size;
		if (size > BROWSER_FILE_BYTES) throw new ServerError("bad_request", `${entry.download.name} is ${(size / 1_048_576).toFixed(1)} MB. The most this browser brings to a device is ${BROWSER_FILE_BYTES / 1_048_576} MB.`);
		const data = (await readFile(entry.path)).toString("base64");
		tab.downloads.delete(downloadId); this.#changed();
		await rm(entry.path, { force: true }).catch(() => undefined);
		return { name: entry.download.name, size, data };
	}

	// --- windows the page opens while the owner holds the tab ----------------------------------------------------

	async #closeAgentWindow(cdp: CdpConnection, targetId: string, sessionId: string) {
		// Closing a paused noopener target can resume its first navigation. Intercept it first.
		try {
			await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, sessionId);
			await cdp.send("Page.stopLoading", {}, sessionId);
			await cdp.send("Runtime.runIfWaitingForDebugger", {}, sessionId);
		} catch { /* The opener may already have closed this window. */ }
		await cdp.send("Target.closeTarget", { targetId }).catch(() => undefined);
	}

	async #adoptPopup(cdp: CdpConnection, tab: Tab, popup: NonNullable<Tab["popup"]>, sessionId: string): Promise<void> {
		const { targetId } = popup;
		try {
			popup.sessionId = sessionId;
			this.#sessions.set(sessionId, tab);
			const send = (method: string, params: object = {}) => cdp.send(method, params, sessionId);
			// A cross-site popup can stall Page.enable until the debugger resumes.
			// Fetch must be active before that first navigation is allowed to run.
			await send("Fetch.enable", { patterns: [{ urlPattern: "*" }], handleAuthRequests: true });
			const network = send("Network.enable").catch(() => undefined);
			await send("Runtime.runIfWaitingForDebugger");
			await network;
			await this.#watchFrames(cdp, sessionId);
			await send("Page.enable");
			await send("Emulation.setFocusEmulationEnabled", { enabled: true });
			await send("Emulation.setDeviceMetricsOverride", this.#metrics(tab.viewport));
			await send("Runtime.enable");
			await send("Runtime.addBinding", { name: this.#binding, executionContextName: this.#binding });
			await send("Page.addScriptToEvaluateOnNewDocument", { worldName: this.#binding, runImmediately: true,
				source: this.#ownerScript });
			await send("Page.setInterceptFileChooserDialog", { enabled: true }).catch(() => undefined);
			const { frameTree } = await cdp.send("Page.getFrameTree", {}, sessionId);
			const frame = frameTree.frame;
			popup.mainFrameId = frame.id;
			// A fast target can commit between resuming it and Page.enable. Reconcile
			// both the URL and completion, including missed frameStoppedLoading events.
			if (!popup.page.url && frame.url !== "about:blank") {
				popup.page.commit(frame.unreachableUrl || frame.url + (frame.urlFragment ?? ""), frame.loaderId, !!frame.unreachableUrl);
			}
			popup.url = popup.page.url;
			this.#history(tab, popup.page, sessionId);
		} catch {
			if (tab.children.has(targetId)) await this.#closeChild(tab, popup);
			return;
		}
		if (tab.children.has(targetId) && tab.input && tab.control) this.#select(tab, popup);
		if (popup.page.url && popup.page.state.load === "loading") {
			const revision = popup.page.state.revision;
			void cdp.send("Runtime.evaluate", { expression: "document.readyState", returnByValue: true }, sessionId, 2000).then(({ result }) => {
				if (revision === popup.page.state.revision && result.value === "complete" && !popup.page.state.pendingHost) {
					popup.page.finish(); this.#changed();
				}
			}).catch(() => undefined);
		}
	}

	#identity(tab: Tab) {
		const { pageId, revision } = (tab.popup?.page ?? tab.root).state;
		return { pageId, revision };
	}

	#transition(tab: Tab) {
		tab.input?.clear();
		this.#privatePage(tab);
		for (const entry of tab.viewers) entry.restart();
		this.#changed();
	}

	#child(tab: Tab, targetId: string, opener: TaskPage, kind: ChildPage["kind"]) {
		const child: ChildPage = { targetId, sessionId: "", mainFrameId: targetId, url: "", page: new TaskPage(this.#nextPageId++), opener: opener.state.pageId, kind };
		tab.children.set(targetId, child);
		return child;
	}

	#select(tab: Tab, child?: ChildPage) {
		tab.popup = child;
		(child?.page ?? tab.root).state.revision++;
		const session = this.#front(tab)?.sessionId;
		if (this.#cdp && session) {
			void this.#cdp.send("Page.bringToFront", {}, session).catch(() => undefined);
			if (child || tab.viewport) void this.#resize(this.#cdp, tab, session, tab.viewport).catch(() => undefined);
		}
		this.#transition(tab);
	}

	#dropPopup(tab: Tab, child: ChildPage) {
		tab.children.delete(child.targetId);
		this.#sessions.delete(child.sessionId);
		if (tab.pending.sessionId === child.sessionId || tab.frames.get(tab.pending.sessionId ?? "")?.page === child.page) {
			tab.standIn = undefined; tab.pending = {};
		}
		for (const [id, frame] of tab.frames) if (frame.page === child.page) { tab.frames.delete(id); this.#sessions.delete(id); }
		if (tab.popup === child) this.#select(tab, [...tab.children.values()].find(c => c.page.state.pageId === child.opener));
		this.#changed();
	}

	async #closeChildren(tab: Tab) {
		tab.popup = undefined;
		await Promise.all([...tab.children.values()].map(child => this.#closeChild(tab, child)));
	}

	async #closeChild(tab: Tab, child: ChildPage) {
		this.#dropPopup(tab, child);
		await this.#cdp?.send("Target.closeTarget", { targetId: child.targetId }).catch(() => undefined);
	}

	async closePopup(tabId: number, holder: string): Promise<void> {
		const tab = this.#holding(tabId, holder);
		if (tab.popup) await this.#closeChild(tab, tab.popup);
	}

	#checkPage(request: BrowserNavigateRequest | BrowserContextRequest) {
		const tab = this.#holding(request.tabId, request.holder);
		const { pageId, revision } = this.#identity(tab);
		if (request.pageId !== pageId || request.revision !== revision || tab.changingControl || !this.#front(tab) || !this.#cdp) {
			throw new ServerError("not_ready", "The page changed. Try again.");
		}
		return tab;
	}

	async navigate(request: BrowserNavigateRequest) {
		const tab = this.#checkPage(request), cdp = this.#cdp!;
		const { action, targetPageId } = request;
		const lease = tab.control;
		const page = tab.popup?.page ?? tab.root;
		const target = [...tab.children.values()].find(c => c.page.state.pageId === targetPageId && c.sessionId);
		const session = this.#front(tab)!.sessionId;
		const url = webAddress(request.url ?? "");
		if (action === "go" && !url || action === "new" && request.url && !url) throw new ServerError("bad_request", "Enter an HTTP or HTTPS address");
		if (action === "select" || action === "close") {
			if (action === "select" && (target || targetPageId === tab.root.state.pageId)) this.#select(tab, target);
			else if (action === "close" && target) await this.#closeChild(tab, target);
			else throw new ServerError("not_found", "No such child page");
		} else if (action === "new") {
			const { targetId } = await this.#createBlank(cdp);
			try {
				const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
				this.#checkPage(request);
				const child = this.#child(tab, targetId, page, "tab");
				await this.#adoptPopup(cdp, tab, child, sessionId);
				if (tab.popup !== child || lease !== tab.control || !tab.input) throw new ServerError("not_ready", "Could not open a new tab");
				if (url) this.#go(cdp, child.page, sessionId, url);
			} catch (error) {
				await cdp.send("Target.closeTarget", { targetId }).catch(() => undefined);
				throw error;
			}
		} else if (action === "go") this.#go(cdp, page, session, url);
		else if (action === "reload") await cdp.send("Page.reload", {}, session);
		else if (action === "cancel") { await cdp.send("Page.stopLoading", {}, session); page.finish(); this.#changed(); }
		else {
			const { entries, currentIndex } = await page.history(cdp, session);
			this.#checkPage(request);
			const entry = entries[currentIndex + (action === "back" ? -1 : 1)];
			if (entry) await cdp.send("Page.navigateToHistoryEntry", { entryId: entry.id }, session);
		}
		return this.#identity(tab);
	}

	#go(cdp: CdpConnection, page: TaskPage, session: string, url: string) {
		// Do not hold the request open across a slow response, dialog or auth challenge.
		const revision = page.state.revision;
		void cdp.send("Page.navigate", { url }, session).then(({ errorText }) => {
			if (errorText && errorText !== "net::ERR_ABORTED" && page.state.revision === revision) { page.fail(); this.#changed(); }
		}).catch(() => undefined);
	}

	async context(request: BrowserContextRequest) {
		const tab = this.#checkPage(request), cdp = this.#cdp!;
		const session = this.#front(tab)!.sessionId;
		const { action, x, y } = request;
		if (action !== "copy" && (x === undefined || y === undefined)) throw new ServerError("bad_request", "Missing page position");
		const page = tab.popup?.page ?? tab.root;
		const { selection, href, editable, text, frame } = await page.inspect(cdp, session, request);
		this.#checkPage(request);
		let handled = false;
		if (action === "openLink" && href) await this.navigate({ ...request, type: "browser.navigate", action: "new", url: href });
		if (action === "menu") {
			const evaluate = (expression: string) => cdp.send("Runtime.evaluate", { expression, contextId: frame.contextId, returnByValue: true }, frame.sessionId);
			await evaluate("globalThis.contextClick = null");
			this.#checkPage(request);
			for (const type of ["mousePressed", "mouseReleased"]) await cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "right", buttons: type === "mousePressed" ? 2 : 0, clickCount: 1 }, session);
			handled = (await evaluate("globalThis.contextClick?.defaultPrevented ?? true")).result.value;
		}
		if (action !== "openLink") this.#checkPage(request);
		const copy = action === "copy" ? text : action === "copyLink" ? href : undefined;
		return { selection, link: !!href, editable, handled, ...(copy ? { text: copy } : {}) };
	}

	// --- sign-ins kept in the profile ----------------------------------------------------------------------------

	/** Reserve the tab synchronously, before asking or reading a credential. Never release a possibly filled page. */
	async signIn(tab: Tab): Promise<boolean> {
		const cdp = this.#cdp;
		if (!cdp || tab.stopped || tab.calls > 1 || tab.control || tab.signIn || tab.remember || !tab.sessionId) return false;
		let origin: string;
		try { origin = exactOrigin(tab.url); } catch { return false; }
		const allowed = () => {
			const host = new URL(origin).hostname;
			if (this.blocks.cooldown(host)) return false;
			const { rule } = this.options.sites.ruleFor(host);
			return rule === "always" || (rule === "ask" && tab.allowed.has(host));
		};
		if (!allowed()) return false;
		let alert: AbortController | undefined;
		const attempt: PrivateSignIn = new PrivateSignIn(origin, () => {
			alert?.abort();
			if (attempt.prompt.phase !== "private") {
				alert = new AbortController();
				this.options.notifySignIn?.(tab, attempt, alert.signal);
			}
			this.#changed();
		});
		tab.signIn = attempt;
		tab.privateNavigation = true;
		this.options.disconnectAgent?.(tab.tabId);
		this.#changed();
		const timeout = setTimeout(() => attempt.cancel(), 120_000);
		const marker = join(this.options.directory, `private-${tab.tabId}`);
		let completed = false;
		try {
			writeFileAtomicSync(marker, "private");
			await attempt.run(tab, this.vault, cdp, allowed);
			completed = true;
		} catch {
			if (attempt.submitted && this.tabs.has(tab.tabId)) await this.closeTab(tab.tabId);
		} finally {
			alert?.abort();
			clearTimeout(timeout);
			if (completed || !attempt.submitted || !this.tabs.has(tab.tabId)) await rm(marker, { force: true }).catch(() => undefined);
			tab.signIn = undefined;
			if (attempt.submitted) {
				try { this.vault.record(origin, completed, tab.taskId); } catch { this.options.log("shared browser: could not record sign-in"); }
			}
			for (const wake of [...tab.held.keys()]) wake();
			this.#changed();
		}
		return completed;
	}

	changeSignIn(change: SignInChange) {
		const origin = exactOrigin(change.origin);
		if (["save", "rule", "forget"].includes(change.action)) {
			for (const tab of this.tabs.values()) if (tab.signIn?.origin === origin) tab.signIn.cancel();
			return this.vault.change(change);
		}
		if (!change.token) throw Error();
		for (const tab of this.tabs.values()) {
			if (tab.signIn?.origin === origin && tab.signIn.prompt.token === change.token) return tab.signIn.answer(change);
			if (tab.remember?.origin === origin && tab.remember.token === change.token) {
				if (change.action === "remember") {
					this.vault.change({ action: "remember", origin, ...tab.remember.credentials });
					this.vault.record(origin, true, tab.taskId);
				} else if (change.action !== "cancel") throw Error();
				tab.remember = undefined;
				this.#changed();
				return;
			}
		}
		throw Error();
	}

	#submitted(tab: Tab, payload: string) {
		if (!tab.control || tab.changingControl) return;
		try {
			const { origin, username, password } = JSON.parse(payload);
			if (exactOrigin(origin) !== origin || this.vault.get(origin)) return;
			const token = randomBytes(16).toString("hex");
			tab.remember = { origin, token, credentials: { username, password } };
			setTimeout(() => {
				if (tab.remember?.token === token) { tab.remember = undefined; this.#changed(); }
			}, 120_000).unref();
			this.#changed();
		} catch { /* Never report a binding payload. */ }
	}

	/** Cookie names and values never leave this method. */
	async signedIn(): Promise<{ running: boolean; sites: { host: string; cookies: number }[] }> {
		const cdp = this.#cdp;
		if (!cdp || cdp.closed) return { running: false, sites: [] };
		const { cookies } = await cdp.send<{ cookies: { domain: string }[] }>("Storage.getCookies", {});
		const counts = new Map<string, number>();
		for (const cookie of cookies) { const host = cookieHost(cookie.domain); if (host) counts.set(host, (counts.get(host) ?? 0) + 1); }
		return { running: true, sites: [...counts].map(([host, count]) => ({ host, cookies: count })).sort((a, b) => a.host.localeCompare(b.host)) };
	}

	/** Sign out of a site: delete its cookies and clear the storage of its pages. Tabs showing it are reloaded, signed out. */
	async clearSite(host: string): Promise<{ cookies: number; origins: number }> {
		const cdp = await this.connect();
		const { cookies } = await cdp.send<{ cookies: { name: string; domain: string; path: string }[] }>("Storage.getCookies", {});
		const mine = cookies.filter(cookie => cookieBelongsToSite(cookie.domain, host));
		const open = [...this.tabs.values()];
		let sessionId = open.find(tab => tab.sessionId)?.sessionId;
		let temporary: string | undefined;
		if (!sessionId) {
			temporary = (await this.#createBlank(cdp)).targetId;
			sessionId = (await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId: temporary, flatten: true })).sessionId;
		}
		try {
			for (const cookie of mine) await cdp.send("Network.deleteCookies", { name: cookie.name, domain: cookie.domain, path: cookie.path }, sessionId);
			const origins = new Set<string>([`https://${host}`, `http://${host}`]);
			const onSite = (url: string) => { try { const parsed = new URL(url); return parsed.hostname === host || parsed.hostname.endsWith(`.${host}`) ? parsed : undefined; } catch { return undefined; } };
			for (const tab of open) { const parsed = onSite(tab.url); if (parsed) origins.add(parsed.origin); }
			for (const origin of origins) await cdp.send("Storage.clearDataForOrigin", { origin, storageTypes: "all" }, sessionId).catch(() => undefined);
			for (const tab of open) if (tab.sessionId && onSite(tab.url)) await cdp.send("Page.reload", { ignoreCache: true }, tab.sessionId).catch(() => undefined);
			return { cookies: mine.length, origins: origins.size };
		} finally { if (temporary) await cdp.send("Target.closeTarget", { targetId: temporary }).catch(() => undefined); }
	}

	// --- watching ------------------------------------------------------------------------------------------------

	/** The target id the agent's proxy exposes, or undefined while the tab is not open. */
	targetOf(tab: Tab): string | undefined { return tab.sessionId ? tab.targetId : undefined; }

	async watch(tabId: number, options: { maxWidth: number; connection?: object; sequence?: { last: number }; state?: (event: BrowserWatchStateEvent) => void; send: (frame: Uint8Array) => boolean; ended: (reason: "closed" | "restarted" | "disabled") => void }): Promise<{ viewer: TabViewer; width: number; height: number; stop: () => void; ready: () => boolean }> {
		const tab = this.tabs.get(tabId);
		if (!tab) throw new ServerError("not_found", "There is no such browser tab");
		const cdp = this.#cdp;
		if (!cdp || cdp.closed || !this.#front(tab)) throw new ServerError("not_ready", "This tab is not open in the browser right now");
		const sequence = options.sequence ?? { last: 0 };
		const size = tab.viewport ?? this.#pageSize;
		let live = false;
		const entry = {
			...size, ended: options.ended, viewer: undefined as unknown as TabViewer,
			stop: () => { tab.viewers.delete(entry); entry.viewer.close(); },
			ready: () => live,
			restart: () => { void attach(); },
		};
		// Close synchronously, including any queued frame or still. A new DevTools session
		// cannot receive late screencast events or spend acks from the previous page.
		const attach = async () => {
			entry.viewer?.close();
			live = false;
			const front = this.#front(tab);
			if (!front) return;
			const identity = this.#identity(tab);
			const firstSeq = sequence.last + 1;
			const state = (state: BrowserWatchStateEvent["state"]) => {
				if (tab.viewers.has(entry) && entry.viewer === viewer) options.state?.({ type: "browser.watch.state", tabId, ...identity, firstSeq, state });
			};
			const visible = () => !tab.control || tab.controlConnection === options.connection;
			const viewer = new TabViewer({
				tabId, cdp, targetId: front.targetId, maxWidth: options.maxWidth, pageSize: () => tab.viewport ?? this.#pageSize,
				sequence, send: frame => visible() && options.send(frame),
				onDrawn: () => { if (!live) { live = true; state("live"); } },
				onStale: () => { live = false; state("stale"); },
				onEnded: () => { tab.viewers.delete(entry); },
				captureStill: (scale, current) => this.#withPausedViews(tab, async () => {
					const valid = () => current() && this.#front(tab)?.sessionId === front.sessionId && !tab.standIn;
					if (!valid()) return;
					const { width, height } = tab.viewport ?? this.#pageSize;
					const { cssVisualViewport } = await cdp.send<{ cssVisualViewport: { pageX: number; pageY: number } }>("Page.getLayoutMetrics", {}, front.sessionId);
					if (!valid()) return;
					const { data } = await cdp.send<{ data: string }>("Page.captureScreenshot", {
						format: "jpeg", quality: 92, captureBeyondViewport: false,
						clip: { x: cssVisualViewport.pageX, y: cssVisualViewport.pageY, width, height, scale },
					}, front.sessionId, 5000);
					if (valid()) return Buffer.from(data, "base64");
				}),
				onWrongSize: async (width, height) => {
					if (entry.viewer !== viewer || this.#front(tab)?.sessionId !== front.sessionId) return;
					const size = tab.viewport ?? this.#pageSize;
					this.options.log(`shared browser: tab ${tabId} has ${width}x${height} frames, restoring ${size.width}x${size.height}`);
					await this.#resize(cdp, tab, front.sessionId, size).catch(() => undefined);
				},
			});
			entry.viewer = viewer;
			if (!visible()) { state("private"); return; }
			state("starting");
			try {
				await this.#withViewport(tab, async () => {
					if (entry.viewer === viewer && tab.viewers.has(entry)) await viewer.start();
				});
			} catch { state("stale"); viewer.close(); }
		};
		tab.viewers.add(entry);
		await attach();
		return entry;
	}
}
