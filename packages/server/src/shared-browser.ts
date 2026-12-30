/**
 * The shared browser service: the owner's switch, the per-project and per-role choice of who gets the tools, the site
 * rules, and the pieces underneath (Chromium, the host, the CLI runner). One per backend; see "Shared browser" in
 * docs/DESIGN.md.
 */
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import {
	BROWSER_PICTURE_WINDOW, BROWSER_WINDOW_BYTES,
	BROWSER_SCREENS, type BrowserScreen, type BrowserInputEvent, type BrowserProjectSetting, type BrowserSite, type BrowserSiteRule, type BrowserStatus, type BrowserTab, type McpRole,
} from "@kemiri/protocol";
import { findBrowserExecutable } from "./agent-browser.ts";
import { ServerError } from "./errors.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { resolveTimezone } from "./schedules.ts";
import { AgentBrowserRunner } from "./shared-browser-agent.ts";
import { BrowserHost, type AgentIdentity, type SiteDecision, type Tab } from "./shared-browser-host.ts";
import { hiddenScreen } from "./shared-browser-display.ts";
import { ChromiumProcess, XVFB_MISSING } from "./shared-browser-process.ts";
import { BrowserSites, siteHost } from "./shared-browser-sites.ts";
import { createSharedBrowserExtension } from "./shared-browser-tools.ts";
import { defineExtension, type Registry } from "@earendil-works/pi-durable";

export const SHARED_BROWSER_EXTENSION = "shared-browser";
export const BROWSER_ROLES: McpRole[] = ["coordinator", "workers", "background"];
export const SITE_ANSWERS = { once: "Allow this time", always: (host: string) => `Always allow ${host}`, never: (host: string) => `Never allow ${host}` } as const;

/** How the service asks the owner a question through the board and reads the answer. */
export type BrowserBoard = {
	ask(input: {
		key: string; conversationId: number; turnId: string; taskId: string | null; threadId: string; text: string; options: string[];
		onQuestion: (questionId: string) => void;
	}, signal: AbortSignal): Promise<string | null>;
	finish(conversationId: number, turnId: string): Promise<void>;
};

export type BrowserBinding = {
	projectId: string;
	registry: Registry;
	role(conversationId: number): McpRole | Promise<McpRole>;
	handBack(threadId: string, conversationId: number, taskId: string | undefined, tabName: string): Promise<void>;
	agent(conversationId: number): Promise<AgentIdentity | undefined>;
	board: BrowserBoard;
};

type Stored = { version: 1; screen: BrowserScreen; enabled: boolean; projects: Record<string, { enabled: boolean; roles: McpRole[] }> };

export type SharedBrowserOptions = {
	dataDir: string;
	configDir?: string;
	log: (message: string) => void;
	now?: () => string;
	/** The owner's time zone, else the backend's, for the times shown to them and to agents. Default: the backend's. */
	timeZone?: () => string;
	/** The agent-browser executable, installed on demand; null when it cannot be had. */
	agentCommand: () => Promise<string | null>;
	/** A cheap look at whether agent-browser is installed already (no download). */
	agentInstalled?: () => Promise<boolean>;
	findChromium?: () => string | null;
	/** Something a subscribed client should hear about. */
	changed?: () => void;
	retryDelays?: number[];
	/** Test seams. */
	startChromium?: ConstructorParameters<typeof ChromiumProcess>[0]["start"];
	onProxyCall?: (method: string, refused: string | undefined) => void;
	askTimeoutMs?: number;
};

export class SharedBrowser {
	readonly directory: string;
	readonly sites: BrowserSites;
	readonly host: BrowserHost;
	readonly runner: AgentBrowserRunner;
	readonly #process: ChromiumProcess;
	readonly #bindings = new Set<BrowserBinding>();
	readonly #listeners = new Set<(status: BrowserStatus) => void>();
	#stored: Stored = { version: 1, screen: "laptop", enabled: false, projects: {} };
	#chain: Promise<unknown> = Promise.resolve();
	#availability: { at: number; value: { available: boolean; reason?: string } } | undefined;

	constructor(readonly options: SharedBrowserOptions) {
		this.directory = join(options.dataDir, "browser");
		this.sites = new BrowserSites(this.directory, options.now);
		const hash = createHash("sha256").update(options.dataDir).digest("hex").slice(0, 8);
		this.#process = new ChromiumProcess({
			directory: this.directory, executable: options.findChromium ?? (() => findBrowserExecutable()), log: options.log,
			screen: () => this.#stored.screen, scopePrefix: `kemiri-browser-${hash}`, ...(options.startChromium ? { start: options.startChromium } : {}),
		});
		this.host = new BrowserHost({
			...(options.configDir ? { configDir: options.configDir } : {}), directory: this.directory, process: this.#process, sites: this.sites, log: options.log, timeZone: options.timeZone ?? resolveTimezone, ...(options.now ? { now: options.now } : {}),
			disconnectAgent: tabId => { void this.runner.closeTab(tabId); },
			notifyHandBack: (tab, conversationId, threadId) => {
				const binding = [...this.#bindings].find(candidate => candidate.projectId === tab.projectId);
				if (!binding || !this.projectEnabled(tab.projectId)) return;
				const host = /^https?:/.test(tab.url) ? siteHost(tab.url) : undefined;
				const name = `browser tab ${tab.tabId}${host ? ` (${host})` : ""}`;
				void binding.handBack(threadId, conversationId, tab.taskId, name)
					.catch(error => options.log(`Browser hand-back notice: ${String(error)}`));
			},
			notifyBlock: (tab, block, signal) => {
				const binding = [...this.#bindings].find(candidate => candidate.projectId === tab.projectId);
				if (!binding) return;
				const turnId = `browser-block:${tab.tabId}:${randomUUID()}`;
				const action = block.verification ? "Choose Take over to verify, then Hand back." : "Choose Take over only if the page offers a manual step.";
				void binding.board.ask({
					key: turnId, conversationId: tab.conversationId, turnId, taskId: tab.taskId ?? null, threadId: tab.threadId,
					text: `${block.host}: ${block.step}. The agent stopped. Open Browser → Live. ${action} Never send secrets in chat.`,
					options: ["Dismiss"], onQuestion: () => {},
				}, signal).finally(() => binding.board.finish(tab.conversationId, turnId)).catch(() => undefined);
			},
			notifySignIn: (tab, attempt, signal) => {
				const binding = [...this.#bindings].find(candidate => candidate.projectId === tab.projectId);
				if (!binding) return;
				// Use the normal board notification path. Never accept credentials or codes as board answers.
				const { phase, origin, token } = attempt.prompt;
				const turnId = `browser-login:${tab.tabId}:${randomUUID()}`;
				const action = phase === "code" ? "enter the code for" : phase === "approve" ? "approve sign-in to" : "sign in to";
				const cancel = phase === "code" ? "Cancel and close tab" : "Cancel sign-in";
				void binding.board.ask({
					key: turnId, conversationId: tab.conversationId, turnId, taskId: tab.taskId ?? null, threadId: tab.threadId,
					text: `Shared browser needs you. Open Browser → Live to ${action} ${origin}. Never send secrets in chat.`,
					options: [cancel], onQuestion: () => {},
				}, signal).then(answer => {
					if (answer === cancel && !signal.aborted && attempt.prompt.token === token) attempt.cancel();
				}).finally(() => binding.board.finish(tab.conversationId, turnId)).catch(() => undefined);
			},
			changed: () => this.#publish(), askSite: (tab, host, url) => this.#askSite(tab, host, url),
			...(options.retryDelays ? { retryDelays: options.retryDelays } : {}),
		});
		this.runner = new AgentBrowserRunner({ dataDir: options.dataDir, host: this.host, command: options.agentCommand, log: options.log, ...(options.onProxyCall ? { onCall: options.onProxyCall } : {}) });
	}

	async open(): Promise<void> {
		const stored = await readJsonFile(join(this.directory, "settings.json")).catch(() => undefined) as Partial<Stored> | undefined;
		this.#stored = {
			screen: stored?.screen && Object.hasOwn(BROWSER_SCREENS, stored.screen) ? stored.screen : "laptop",
			version: 1, enabled: stored?.enabled === true,
			projects: Object.fromEntries(Object.entries(stored?.projects ?? {}).filter(([, value]) => value && typeof value.enabled === "boolean" && Array.isArray(value.roles))
				.map(([id, value]) => [id, { enabled: value.enabled, roles: value.roles.filter(role => BROWSER_ROLES.includes(role)) }])),
		};
		await this.sites.load();
		await this.host.load();
		// A Chromium that outlived the last backend process is picked up again; nothing is started until an agent needs it.
		if (this.#stored.enabled) await this.host.adoptRunning();
	}

	/** Leave Chromium running (a backend restart or deploy); end the CLI sessions and proxies this process made. */
	async close(): Promise<void> {
		await this.runner.stopAll().catch(() => undefined);
		await this.host.disconnect(false).catch(() => undefined);
	}

	get enabled(): boolean { return this.#stored.enabled; }

	// --- settings ------------------------------------------------------------------------------------------------

	async #save(): Promise<void> { await writeJsonFile(join(this.directory, "settings.json"), this.#stored, 0o600); }

	#serialize<T>(work: () => Promise<T>): Promise<T> {
		const run = this.#chain.then(work);
		this.#chain = run.catch(() => undefined);
		return run;
	}

	setEnabled(enabled: boolean): Promise<BrowserStatus> {
		return this.#serialize(async () => {
			if (enabled === this.#stored.enabled) return this.status();
			if (enabled) {
				const availability = await this.availability(true);
				if (!availability.available) throw new ServerError("bad_request", availability.reason ?? "The shared browser cannot run on this backend.");
			}
			this.#stored.enabled = enabled;
			await this.#save();
			this.#publishTools();
			if (!enabled) {
				await this.runner.stopAll().catch(() => undefined);
				await this.host.disconnect(true);
			}
			this.#publish();
			return this.status();
		});
	}

	setScreen(screen: BrowserScreen): Promise<BrowserStatus> {
		return this.#serialize(async () => {
			if (screen === this.#stored.screen) return this.status();
			const next = { ...this.#stored, screen };
			await writeJsonFile(join(this.directory, "settings.json"), next, 0o600);
			this.#stored = next;
			if (this.enabled) {
				await this.runner.stopAll();
				await this.host.restartIfRunning();
			}
			this.#publish();
			return this.status();
		});
	}

	setProject(setting: BrowserProjectSetting): Promise<BrowserStatus> {
		return this.#serialize(async () => {
			const roles = BROWSER_ROLES.filter(role => setting.roles.includes(role));
			this.#stored.projects[setting.projectId] = { enabled: setting.enabled, roles };
			await this.#save();
			this.#publishTools();
			this.#publish();
			return this.status();
		});
	}

	/** May an agent in `role` of this project use the browser right now? */
	permitted(projectId: string, role: McpRole): boolean {
		const project = this.#stored.projects[projectId];
		return this.#stored.enabled && project?.enabled === true && project.roles.includes(role);
	}

	projectEnabled(projectId: string): boolean {
		const project = this.#stored.projects[projectId];
		return this.#stored.enabled && project?.enabled === true && project.roles.length > 0;
	}

	async availability(force = false): Promise<{ available: boolean; reason?: string }> {
		const cached = this.#availability;
		if (!force && cached && Date.now() - cached.at < 30_000) return cached.value;
		const chromium = (this.options.findChromium ?? (() => findBrowserExecutable()))();
		const value = !chromium
			? { available: false, reason: "No Chromium or Chrome was found on this backend. Install one, or set KEMIRI_BROWSER_EXECUTABLE." }
			: process.platform === "win32" ? { available: false, reason: "The shared browser needs Linux or macOS." }
			: process.platform === "linux" && !hiddenScreen() ? { available: false, reason: XVFB_MISSING } : { available: true };
		this.#availability = { at: Date.now(), value };
		return value;
	}

	// --- tools ---------------------------------------------------------------------------------------------------

	bind(binding: BrowserBinding): () => void {
		this.#bindings.add(binding);
		this.#installTools(binding);
		return () => { this.#bindings.delete(binding); binding.registry.install(defineExtension({ name: SHARED_BROWSER_EXTENSION })); };
	}

	#publishTools(): void { for (const binding of this.#bindings) this.#installTools(binding); }

	#installTools(binding: BrowserBinding): void {
		// Always install, even an empty extension: installing replaces in place, so the extension keeps its place in the prompt.
		binding.registry.install(this.projectEnabled(binding.projectId) ? createSharedBrowserExtension(this, binding) : defineExtension({ name: SHARED_BROWSER_EXTENSION }));
	}

	// --- asking the owner ----------------------------------------------------------------------------------------

	async #askSite(tab: Tab, host: string, url: string): Promise<SiteDecision> {
		const binding = [...this.#bindings].find(candidate => candidate.projectId === tab.projectId);
		if (!binding) return "none";
		const options = [SITE_ANSWERS.once, SITE_ANSWERS.always(host), SITE_ANSWERS.never(host)];
		const turnId = `browser:${tab.tabId}:${Date.now()}`;
		let shown = url;
		try { const parsed = new URL(url); shown = `${parsed.origin}${parsed.pathname}`; } catch { /* Keep the text. */ }
		const signal = AbortSignal.any([tab.abort.signal, AbortSignal.timeout(this.options.askTimeoutMs ?? 10 * 60_000)]);
		try {
			const answer = await binding.board.ask({
				key: turnId, conversationId: tab.conversationId, turnId, taskId: tab.taskId ?? null, threadId: tab.threadId, options,
				text: `Shared browser: may agents open ${host}?\n${tab.label} wants to open ${shown}. Nobody has decided about this site yet. Page content can try to steer an agent, so Allow only sites you trust for this work.`,
				onQuestion: questionId => this.host.setAsk(tab, { questionId, host, options }),
			}, signal);
			if (answer === options[0]) return "once";
			if (answer === options[1]) return "always";
			if (answer === options[2]) return "never";
			return "none";
		} catch { return "none"; }
		finally { await binding.board.finish(tab.conversationId, turnId).catch(() => undefined); }
	}

	// --- status and what clients ask for --------------------------------------------------------------------------

	async status(): Promise<BrowserStatus> {
		const availability = await this.availability();
		const enabled = this.#stored.enabled;
		return {
			enabled, screen: this.#stored.screen, ...(this.host.connected ? { available: true } : this.host.startError ? { available: false, reason: this.host.startError } : availability),
			headed: this.host.connected ? this.host.headed : Boolean(hiddenScreen()),
			running: this.host.connected, ...(this.host.version ? { chromium: this.host.version } : {}),
			...(this.host.connected && this.host.graphics ? { graphics: this.host.graphics } : {}),
			projects: Object.entries(this.#stored.projects).map(([projectId, value]) => ({ projectId, enabled: value.enabled, roles: value.roles })),
			tabs: enabled ? this.host.list() : [], sites: this.sites.list(),
			capabilities: { navigation: true, input: true, phone: true }, limits: { pictureWindow: BROWSER_PICTURE_WINDOW, windowBytes: BROWSER_WINDOW_BYTES },
		};
	}

	subscribe(listener: (status: BrowserStatus) => void): () => void { this.#listeners.add(listener); return () => this.#listeners.delete(listener); }

	#publishing = false;
	#publishAgain = false;
	#publish(): void {
		this.options.changed?.();
		if (this.#listeners.size === 0) return;
		// One status read at a time; a change that arrives meanwhile is sent after it, never dropped.
		if (this.#publishing) { this.#publishAgain = true; return; }
		this.#publishing = true;
		void this.status().then(status => { for (const listener of this.#listeners) { try { listener(status); } catch { /* A client must not break the others. */ } } })
			.finally(() => { this.#publishing = false; if (this.#publishAgain) { this.#publishAgain = false; this.#publish(); } });
	}

	async setSite(host: string, rule: BrowserSiteRule | null): Promise<BrowserSite[]> {
		const sites = await this.sites.set(host, rule);
		this.#publish();
		return sites;
	}

	/** Start sending a tab's pictures. The caller keeps the handle and calls `stop` when its connection closes. */
	async watch(tabId: number, options: Parameters<BrowserHost["watch"]>[1]) {
		if (!this.#stored.enabled) throw new ServerError("bad_request", "The shared browser is turned off");
		if (!this.host.tab(tabId)) throw new ServerError("not_found", "There is no such browser tab");
		try { return await this.host.watch(tabId, options); }
		catch (error) { throw error instanceof ServerError ? error : new ServerError("bad_request", error instanceof Error ? error.message : "Could not watch the tab"); }
	}

	// --- taking a tab over ---------------------------------------------------------------------------------------

	#on(): void { if (!this.#stored.enabled) throw new ServerError("bad_request", "The shared browser is turned off"); }

	async takeOver(tabId: number, request: { holder: string; label: string; steal: boolean; connection?: object; publishPage?: Tab["publishPage"] }): Promise<{ granted: boolean; tab: BrowserTab }> {
		this.#on();
		const { granted, tab } = await this.host.takeOver(tabId, request);
		return { granted, tab: this.host.view(tab, request.connection) };
	}

	async handBack(tabId: number, holder: string): Promise<BrowserTab> { this.#on(); return this.host.view(await this.host.handBack(tabId, holder)); }

	/** A client's socket closed: its tabs are handed back after a short grace, unless it returns. */
	connectionLost(holder: string, connection?: object): void { this.host.connectionLost(holder, connection); }

	/** Input from the client that holds the tab. Never logged, never kept. */
	input(tabId: number, holder: string, event: BrowserInputEvent): void { if (this.#stored.enabled) this.host.input(tabId, holder, event); }

	answerDialog(...args: Parameters<BrowserHost["answerDialog"]>) { this.#on(); return this.host.answerDialog(...args); }
	answerStandIn(...args: Parameters<BrowserHost["answerStandIn"]>) { this.#on(); return this.host.answerStandIn(...args); }
	answerAuth(...args: Parameters<BrowserHost["answerAuth"]>) { this.#on(); return this.host.answerAuth(...args); }
	answerUpload(...args: Parameters<BrowserHost["answerUpload"]>) { this.#on(); return this.host.answerUpload(...args); }
	takeDownload(...args: Parameters<BrowserHost["takeDownload"]>) { this.#on(); return this.host.takeDownload(...args); }
	closePopup(...args: Parameters<BrowserHost["closePopup"]>) { this.#on(); return this.host.closePopup(...args); }

	async signedIn(change?: import("./shared-browser-vault.ts").SignInChange) {
		this.#on();
		try {
			if (change) this.host.changeSignIn(change);
			return { ...await this.host.signedIn(), saved: this.host.vault.list() };
		} catch { throw new ServerError("bad_request", "Could not update sign-ins. Check the HTTPS address, fields and current prompt."); }
	}

	/** Sign out and clear a site: its cookies and page storage in the lasting profile. */
	async clearSite(input: string): Promise<{ host: string; cookies: number; origins: number }> {
		this.#on();
		const host = siteHost(input);
		if (!host) throw new ServerError("bad_request", "That is not a site address");
		const cleared = await this.host.clearSite(host);
		this.#publish();
		return { host, ...cleared };
	}

	stopTab(tabId: number, resume: boolean): BrowserTab {
		const tab = this.host.stop(tabId, resume);
		if (!tab) throw new ServerError("not_found", "There is no such browser tab");
		return this.host.view(tab);
	}

	async closeTab(tabId: number): Promise<void> {
		if (!(await this.host.closeTab(tabId))) throw new ServerError("not_found", "There is no such browser tab");
		await this.runner.closeTab(tabId);
	}

	/** Sites and their sign-ins are shared by every project and stay. */
	async forgetProject(projectId: string): Promise<void> {
		await this.reconcile(projectId, () => false);
		await this.#serialize(async () => {
			if (!Object.hasOwn(this.#stored.projects, projectId)) return;
			delete this.#stored.projects[projectId];
			await this.#save();
		});
		this.#publish();
	}

	hasTabs(projectId: string): boolean { return [...this.host.tabs.values()].some(tab => tab.projectId === projectId); }

	/** Close the tabs of agents whose task closed or whose worker was forgotten. */
	async reconcile(projectId: string, active: (agent: { taskId: string | undefined; kind: AgentIdentity["kind"]; threadId: string; conversationId: number }) => boolean): Promise<void> {
		const gone: number[] = [];
		await this.host.closeTabsWhere(projectId, tab => {
			const unwanted = !active({ taskId: tab.taskId, kind: tab.kind, threadId: tab.threadId, conversationId: tab.conversationId });
			if (unwanted) gone.push(tab.tabId);
			return unwanted;
		});
		for (const tabId of gone) await this.runner.closeTab(tabId);
	}
}
