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
import { join } from "node:path";
import type { BrowserAsk, BrowserDriver, BrowserStep, BrowserTab } from "@kemiri/protocol";
import { ServerError } from "./errors.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { CdpConnection, type CdpEvent } from "./shared-browser-cdp.ts";
import { ChromiumProcess, type ChromiumHandle } from "./shared-browser-process.ts";
import { BrowserSites, siteHost } from "./shared-browser-sites.ts";
import { TabViewer } from "./shared-browser-viewer.ts";

/** Desktop width, small enough that a page stays readable in the side panel; a watcher's picture is scaled, the page never resized for it. */
export const VIEWPORT = { width: 1024, height: 640 } as const;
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
	url: string; title: string; createdAt: string; updatedAt: string; allowed: string[]; stopped: boolean; targetId?: string;
};

export type Tab = {
	tabId: number; key: string; projectId: string; taskId?: string; label: string; conversationId: number; threadId: string; kind: AgentIdentity["kind"];
	url: string; title: string; createdAt: string; updatedAt: string;
	steps: BrowserStep[]; driver: BrowserDriver; stopped: boolean; ask?: BrowserAsk;
	targetId?: string; sessionId?: string; mainFrameId?: string;
	/** Sites the owner allowed this time for this tab. Kept with the tab so a reopened tab does not ask again. */
	allowed: Set<string>;
	last?: { jpeg: Uint8Array; width: number; height: number; capturedAt: number };
	viewers: Set<{ viewer: TabViewer; ended: (reason: "closed" | "restarted" | "disabled") => void }>;
	calls: number;
	idleTimer?: ReturnType<typeof setTimeout>;
	abort: AbortController;
	pendingAsks: Map<string, Promise<boolean>>;
	blockedNotes: Set<string>;
};

/** Hosts a page must not reach from a public page: the machine itself and its networks. */
export function isPrivateHost(host: string): boolean {
	if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
	if (host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) return host.includes(":");
	const parts = host.split(".").map(Number);
	if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
	const [a, b] = parts as [number, number, number, number];
	return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

/** Injected into every page of an agent tab: a new window or `target=_blank` opens in the same tab, so no page escapes the host's tab. */
const SAME_TAB_SCRIPT = `(() => {
	const open = url => { if (url) location.href = String(url); return null; };
	try { window.open = open; } catch {}
	document.addEventListener("click", event => {
		const link = event.target && event.target.closest ? event.target.closest("a[target]") : null;
		if (link && link.target && link.target !== "_self") link.target = "_self";
	}, true);
})();`;

export class BrowserHost {
	readonly tabs = new Map<number, Tab>();
	readonly #process: ChromiumProcess;
	readonly #path: string;
	#nextTabId = 1;
	#generation = 0;
	#cdp: CdpConnection | undefined;
	#handle: ChromiumHandle | undefined;
	#connecting: Promise<CdpConnection> | undefined;
	#sessions = new Map<string, Tab>();
	#changeTimer: ReturnType<typeof setTimeout> | undefined;
	#saveTimer: ReturnType<typeof setTimeout> | undefined;
	#wanted = false;
	#retry = 0;
	#retryTimer: ReturnType<typeof setTimeout> | undefined;
	#unsubscribe: (() => void)[] = [];

	constructor(readonly options: {
		directory: string;
		process: ChromiumProcess;
		sites: BrowserSites;
		log: (message: string) => void;
		now?: () => string;
		/** Something changed that a client should hear about; coalesced. */
		changed: () => void;
		/** Ask the owner whether agents may open `host`. Resolves when answered or given up. */
		askSite: (tab: Tab, host: string, url: string) => Promise<SiteDecision>;
		/** Reconnect delays in ms; tests shorten them. */
		retryDelays?: number[];
	}) {
		this.#process = options.process;
		this.#path = join(options.directory, "tabs.json");
	}

	#now(): string { return (this.options.now ?? (() => new Date().toISOString()))(); }
	get connected(): boolean { return this.#cdp !== undefined && !this.#cdp.closed; }
	get version(): string | undefined { return this.#handle?.version; }
	get port(): number | undefined { return this.#handle?.port; }
	get pid(): number | undefined { return this.#handle?.pid; }
	get connection(): CdpConnection | undefined { return this.#cdp; }
	/** Counts connections to Chromium, so a CLI session made for an earlier one can be ended. */
	get generation(): number { return this.#generation; }

	// --- persistence ---------------------------------------------------------------------------------------------

	async load(): Promise<void> {
		const stored = await readJsonFile(this.#path).catch(() => undefined) as { nextTabId?: number; tabs?: StoredTab[] } | undefined;
		this.#nextTabId = Math.max(1, Number(stored?.nextTabId) || 1);
		for (const row of Array.isArray(stored?.tabs) ? stored.tabs : []) {
			if (!Number.isInteger(row.tabId) || typeof row.key !== "string" || typeof row.projectId !== "string") continue;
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
			steps: [], driver: stored?.stopped ? "stopped" : "idle", stopped: stored?.stopped ?? false,
			allowed: new Set(stored?.allowed ?? []), ...(stored?.targetId ? { targetId: stored.targetId } : {}),
			viewers: new Set(), calls: 0, abort: new AbortController(), pendingAsks: new Map(), blockedNotes: new Set(),
		};
	}

	#scheduleSave(): void {
		if (this.#saveTimer) return;
		this.#saveTimer = setTimeout(() => { this.#saveTimer = undefined; void this.save(); }, 500);
	}

	async save(): Promise<void> {
		const tabs: StoredTab[] = [...this.tabs.values()].map(tab => ({
			tabId: tab.tabId, key: tab.key, projectId: tab.projectId, ...(tab.taskId === undefined ? {} : { taskId: tab.taskId }), label: tab.label,
			conversationId: tab.conversationId, threadId: tab.threadId, kind: tab.kind, url: tab.url, title: tab.title, createdAt: tab.createdAt, updatedAt: tab.updatedAt,
			allowed: [...tab.allowed], stopped: tab.stopped, ...(tab.targetId ? { targetId: tab.targetId } : {}),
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
		this.#wanted = true;
		if (this.#cdp && !this.#cdp.closed) return Promise.resolve(this.#cdp);
		this.#connecting ??= this.#connect().finally(() => { this.#connecting = undefined; });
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
		const handle = await this.#process.ensure(true);
		this.#handle = handle;
		const cdp = await CdpConnection.connect(handle.wsUrl);
		this.#cdp = cdp;
		this.#generation++;
		this.#unsubscribe.push(cdp.on(event => this.#event(cdp, event)), cdp.onClose(() => this.#lost(cdp)));
		await cdp.send("Target.setDiscoverTargets", { discover: true });
		await cdp.send("Browser.setDownloadBehavior", { behavior: "deny" }).catch(() => undefined);
		await this.#reconcile(cdp);
		this.#retry = 0;
		this.options.log(`shared browser: ${handle.adopted ? "adopted" : "started"} ${handle.version} on port ${handle.port}`);
		this.options.changed();
		return cdp;
	}

	/**
	 * Match the tabs we remember to the pages Chromium has now. A tab whose target is still there (the backend restarted,
	 * Chromium did not) is attached as it is. Every other tab is opened again at its last address; Chromium's own
	 * restored pages and blank tabs are closed, so each restart leaves exactly the tabs the host knows.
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
				if (reopen) tab.targetId = (await cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" })).targetId;
				claimed.add(tab.targetId!);
				await this.#attach(cdp, tab);
				if (reopen && lastUrl !== "about:blank") await this.#reload(cdp, tab, lastUrl);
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

	/** Planned stop: leave Chromium running when `closeBrowser` is false (a backend shutdown), close it cleanly when true. */
	async disconnect(closeBrowser: boolean): Promise<void> {
		this.#wanted = false;
		clearTimeout(this.#retryTimer);
		const cdp = this.#cdp;
		for (const tab of this.tabs.values()) for (const entry of [...tab.viewers]) { tab.viewers.delete(entry); entry.viewer.close(); entry.ended(closeBrowser ? "disabled" : "restarted"); }
		if (closeBrowser) await this.#process.close(cdp);
		cdp?.close();
		this.#cdp = undefined;
		clearTimeout(this.#changeTimer); clearTimeout(this.#saveTimer);
		await this.save();
	}

	// --- tabs ----------------------------------------------------------------------------------------------------

	async #attach(cdp: CdpConnection, tab: Tab): Promise<void> {
		const targetId = tab.targetId!;
		const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
		tab.sessionId = sessionId;
		this.#sessions.set(sessionId, tab);
		const send = (method: string, params: object = {}) => cdp.send(method, params, sessionId);
		await send("Page.enable");
		await send("Emulation.setFocusEmulationEnabled", { enabled: true });
		await send("Emulation.setDeviceMetricsOverride", { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false });
		await send("Page.setInterceptFileChooserDialog", { enabled: true }).catch(() => undefined);
		await send("Page.addScriptToEvaluateOnNewDocument", { source: SAME_TAB_SCRIPT });
		await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
		const tree = await send("Page.getFrameTree").catch(() => undefined) as { frameTree?: { frame?: { id: string; url: string } } } | undefined;
		if (tree?.frameTree?.frame) { tab.mainFrameId = tree.frameTree.frame.id; if (tab.url === "about:blank" && tree.frameTree.frame.url) tab.url = tree.frameTree.frame.url; }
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
				const created = await cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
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

	list(): BrowserTab[] {
		return [...this.tabs.values()].map(tab => this.view(tab)).sort((a, b) => a.tabId - b.tabId);
	}

	view(tab: Tab): BrowserTab {
		let host = "";
		try { host = new URL(tab.url).hostname; } catch { /* A blank page has no host. */ }
		return {
			tabId: tab.tabId, projectId: tab.projectId, ...(tab.taskId === undefined ? {} : { taskId: tab.taskId }), label: tab.label,
			url: tab.url, host, title: tab.title, driver: tab.driver, steps: tab.steps, ...(tab.ask ? { ask: tab.ask } : {}),
			loaded: tab.sessionId !== undefined, createdAt: tab.createdAt, updatedAt: tab.updatedAt,
		};
	}

	async closeTab(tabId: number): Promise<boolean> {
		const tab = this.tabs.get(tabId);
		if (!tab) return false;
		tab.abort.abort();
		clearTimeout(tab.idleTimer);
		for (const entry of [...tab.viewers]) { tab.viewers.delete(entry); entry.viewer.close(); entry.ended("closed"); }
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
		if (tab.stopped) {
			tab.abort.abort();
			tab.abort = new AbortController();
			tab.ask = undefined;
			tab.driver = "stopped";
			this.step(tab, "The owner stopped the agent", "done");
		} else {
			tab.driver = "idle";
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
		if (!tab.stopped && tab.driver !== "waiting") { tab.driver = "agent"; this.#changed(); }
	}

	endCall(tab: Tab): void {
		tab.calls = Math.max(0, tab.calls - 1);
		if (tab.calls > 0) return;
		clearTimeout(tab.idleTimer);
		tab.idleTimer = setTimeout(() => {
			if (tab.calls === 0 && !tab.stopped && tab.driver !== "waiting") { tab.driver = "idle"; this.#changed(); }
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
		const { rule } = this.options.sites.ruleFor(host);
		if (rule === "never") return { ok: false, reason: `The owner does not allow agents on ${host}.` };
		if (rule === "always" || tab.allowed.has(host)) return { ok: true };
		let pending = tab.pendingAsks.get(host);
		if (!pending) {
			pending = (async () => {
				tab.driver = "waiting";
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
					tab.driver = tab.stopped ? "stopped" : tab.calls > 0 ? "agent" : "idle";
					tab.pendingAsks.delete(host);
					this.#scheduleSave();
					this.#changed();
				}
			})();
			tab.pendingAsks.set(host, pending);
		}
		return await pending ? { ok: true } : { ok: false, reason: `${host} was not allowed. Do not try to reach it another way; tell the owner what you needed.` };
	}

	/** Record that the tab shows a question for the owner. */
	setAsk(tab: Tab, ask: BrowserAsk | undefined): void { tab.ask = ask; this.#changed(); }

	// --- events from Chromium ------------------------------------------------------------------------------------

	#event(cdp: CdpConnection, event: CdpEvent): void {
		if (event.sessionId) {
			const tab = this.#sessions.get(event.sessionId);
			if (!tab) return;
			if (event.method === "Fetch.requestPaused") void this.#paused(cdp, tab, event.params);
			else if (event.method === "Page.javascriptDialogOpening") void this.#dialog(cdp, tab, event.params);
			else if (event.method === "Page.fileChooserOpened") this.step(tab, "A file chooser was blocked", "done");
			else if (event.method === "Page.frameNavigated" && !event.params.frame?.parentId) {
				tab.url = String(event.params.frame.url ?? tab.url); tab.mainFrameId = event.params.frame.id; tab.updatedAt = this.#now();
				this.#scheduleSave(); this.#changed();
			}
			return;
		}
		if (event.method === "Target.targetInfoChanged") {
			const info = event.params.targetInfo as { targetId: string; url: string; title: string; type: string };
			const tab = [...this.tabs.values()].find(candidate => candidate.targetId === info.targetId);
			if (tab) {
				if (info.url && info.url !== tab.url) tab.url = info.url;
				tab.title = info.title === tab.url ? "" : String(info.title ?? "").slice(0, 200);
				tab.updatedAt = this.#now(); this.#scheduleSave(); this.#changed();
			}
		} else if (event.method === "Target.targetCreated") {
			const info = event.params.targetInfo as { targetId: string; type: string; openerId?: string };
			const known = [...this.tabs.values()].some(tab => tab.targetId === info.targetId);
			const opener = info.openerId ? [...this.tabs.values()].find(tab => tab.targetId === info.openerId) : undefined;
			// A window a page opened is not a tab of ours: close it.
			if (info.type === "page" && opener && !known) void cdp.send("Target.closeTarget", { targetId: info.targetId }).catch(() => undefined);
		} else if (event.method === "Target.targetDestroyed" || event.method === "Target.targetCrashed") {
			const targetId = event.params.targetId as string;
			const tab = [...this.tabs.values()].find(candidate => candidate.targetId === targetId);
			if (tab && event.method === "Target.targetDestroyed") {
				if (tab.sessionId) this.#sessions.delete(tab.sessionId);
				tab.sessionId = undefined; delete tab.targetId;
				for (const entry of [...tab.viewers]) { tab.viewers.delete(entry); entry.viewer.close(); entry.ended("closed"); }
				this.#changed();
			}
		}
	}

	async #dialog(cdp: CdpConnection, tab: Tab, params: Record<string, any>): Promise<void> {
		const type = String(params.type);
		// A page dialog stops its script and blocks input until answered. Alerts and "leave this page" are accepted,
		// questions are declined, and the agent can read what happened in the steps.
		const accept = type === "alert" || type === "beforeunload";
		this.step(tab, `A page ${type} said “${String(params.message ?? "").slice(0, 60)}”`, "done");
		await cdp.send("Page.handleJavaScriptDialog", { accept }, tab.sessionId).catch(() => undefined);
	}

	async #paused(cdp: CdpConnection, tab: Tab, params: Record<string, any>): Promise<void> {
		const requestId = String(params.requestId);
		const decide = async (): Promise<boolean> => {
			let url: URL;
			try { url = new URL(String(params.request?.url)); } catch { return false; }
			if (url.protocol === "data:" || url.protocol === "blob:" || url.protocol === "about:") return true;
			if (url.protocol !== "http:" && url.protocol !== "https:") return false;
			const host = siteHost(url.href)!;
			const decided = this.options.sites.ruleFor(host);
			if (decided.rule === "never") {
				if (!tab.blockedNotes.has(host)) { tab.blockedNotes.add(host); this.step(tab, `Blocked ${host}`, "done"); }
				return false;
			}
			const isNavigation = params.resourceType === "Document" && params.frameId === tab.mainFrameId;
			// A page cannot reach the machine's own network unless the owner named that site.
			if (!isNavigation && isPrivateHost(host) && !decided.site) {
				let current = ""; try { current = new URL(tab.url).hostname; } catch { /* Blank. */ }
				if (!isPrivateHost(current)) return false;
			}
			if (isNavigation && decided.rule === "ask") return (await this.authorize(tab, url.href)).ok;
			return true;
		};
		let allowed = false;
		try { allowed = await decide(); } catch (error) { this.options.log(`shared browser: request check failed: ${error}`); }
		if (cdp.closed) return;
		await cdp.send(allowed ? "Fetch.continueRequest" : "Fetch.failRequest", allowed ? { requestId } : { requestId, errorReason: "BlockedByClient" }, tab.sessionId).catch(() => undefined);
	}

	// --- watching ------------------------------------------------------------------------------------------------

	/** The target id the agent's proxy exposes, or undefined while the tab is not open. */
	targetOf(tab: Tab): string | undefined { return tab.sessionId ? tab.targetId : undefined; }

	async watch(tabId: number, options: { maxWidth: number; send: (frame: Uint8Array) => boolean; ended: (reason: "closed" | "restarted" | "disabled") => void }): Promise<{ viewer: TabViewer; width: number; height: number; stop: () => void }> {
		const tab = this.tabs.get(tabId);
		if (!tab) throw new ServerError("not_found", "There is no such browser tab");
		const cdp = this.#cdp;
		if (!cdp || cdp.closed || !tab.targetId || !tab.sessionId) throw new ServerError("not_ready", "This tab is not open in the browser right now");
		const entry = { viewer: undefined as unknown as TabViewer, ended: options.ended };
		const viewer = new TabViewer({
			tabId, cdp, targetId: tab.targetId, maxWidth: options.maxWidth, send: options.send,
			onEnded: () => { tab.viewers.delete(entry); },
			onPicture: picture => { tab.last = picture; },
		});
		entry.viewer = viewer;
		tab.viewers.add(entry);
		const initial = await this.#firstPicture(cdp, tab, options.maxWidth);
		await viewer.start(initial);
		return { viewer, width: VIEWPORT.width, height: VIEWPORT.height, stop: () => { tab.viewers.delete(entry); viewer.close(); } };
	}

	/** The picture a viewer sees first: a fresh capture, since a still page produces no screencast frames. */
	async #firstPicture(cdp: CdpConnection, tab: Tab, maxWidth: number): Promise<{ jpeg: Uint8Array; width: number; height: number; capturedAt: number } | undefined> {
		try {
			const scale = Math.min(1, maxWidth / VIEWPORT.width);
			const shot = await cdp.send<{ data: string }>("Page.captureScreenshot", {
				format: "jpeg", quality: 70, clip: { x: 0, y: 0, width: VIEWPORT.width, height: VIEWPORT.height, scale },
			}, tab.sessionId, 5_000);
			return { jpeg: Uint8Array.from(Buffer.from(shot.data, "base64")), width: VIEWPORT.width, height: VIEWPORT.height, capturedAt: Date.now() };
		} catch { return tab.last; }
	}
}
