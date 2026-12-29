import type { HarnessClient } from '@kemiri/client';
import type { BrowserPageEvent, BrowserScreen, BrowserStatus, BrowserSiteRule } from '@kemiri/protocol';
import { getContext, setContext } from 'svelte';
import { BrowserPictures } from './browser-pictures.js';
import { AgeMeter, TapTracker, heldBy } from './shared-browser.js';

/** One backend's shared browser as the app sees it: whether it is on, its tabs, its site rules. Pushed by the backend. */
export class SharedBrowserFeed {
	status = $state<BrowserStatus>();
	loaded = $state(false);
	error = $state<string>();
	/** Picture age as the viewer drew it, for the built-in meter. */
	readonly meter = new AgeMeter();
	/** Tap to picture, for the same meter's second half. */
	readonly taps = new TapTracker();
	#sequence = 0;
	#offChanges: () => void;
	#offState: () => void;
	readonly client: HarnessClient;
	readonly pictures: BrowserPictures;

	online = $state(false);
	navigation = $state(false);
	page = $state.raw<BrowserPageEvent>();
	granted = $state<number>();
	#offPage: () => void;
	#wanted = $state<number>();
	get requested() { return this.#wanted; }

	// Only explicit requests can establish a lease. A status push can revoke one,
	// but cannot grant it (including a delayed push from before a hand-back).
	async take(tabId: number, steal = false) {
		this.#wanted = tabId;
		try {
			const result = await this.client.takeOverBrowserTab(tabId, 'this browser', steal);
			if (this.#wanted !== tabId) {
				if (result.granted) await this.release(tabId);
				return false;
			}
			if (!result.granted) this.#wanted = this.page = undefined;
			else {
				this.granted = tabId;
				if (this.status) this.status.tabs = this.status.tabs.map(t => t.tabId === tabId ? result.tab : t);
			}
			return result.granted;
		} catch (error) {
			if (this.client.connected && this.#wanted === tabId) this.#wanted = this.page = undefined;
			throw error;
		}
	}

	leave(tabId: number) {
		if (this.#wanted === tabId) void this.release(tabId).catch(() => undefined);
	}

	async release(tabId: number) {
		if (this.#wanted === tabId) this.#wanted = undefined;
		if (this.granted === tabId) this.granted = undefined;
		if (this.page?.tabId === tabId) this.page = undefined;
		if (!this.client.connected) return;
		const tab = await this.client.handBackBrowserTab(tabId);
		if (this.status) this.status.tabs = this.status.tabs.map(t => t.tabId === tabId ? tab : t);
	}

	constructor(client: HarnessClient) {
		this.client = client;
		this.pictures = new BrowserPictures(client);
		// The built-in meter, for anyone who wants the numbers: `__kemiriBrowserMeter()` in the page's console.
		if (typeof window !== 'undefined') (window as unknown as { __kemiriBrowserMeter?: () => unknown }).__kemiriBrowserMeter = () => ({ ...this.meter.summary(), taps: this.taps.meter.summary() });
		this.#offPage = client.onBrowserPage(event => { if (event.tabId === this.#wanted) this.page = event; });
		this.#offChanges = client.onBrowserChanged(status => {
			this.status = status; this.loaded = true; this.error = undefined;
			if (this.granted !== undefined && !status.tabs.some(t => t.tabId === this.granted && heldBy(t, client.browserHolder))) {
				this.granted = this.#wanted = this.page = undefined;
			}
		});
		this.navigation = !!client.state.features?.includes('browser-navigation');
		let connected = client.connected;
		this.#offState = client.subscribe(state => {
			if (state.status !== 'ready') {
				connected = this.online = false;
				this.granted = this.page = undefined;
				this.#sequence++;
				if (this.status) for (const tab of this.status.tabs) { delete tab.standIn; delete tab.downloads; }
				return;
			}
			if (connected) return;
			connected = true;
			this.navigation = !!state.features?.includes('browser-navigation');
			void this.load();
		});
		if (client.connected) void this.load();
	}

	async load(): Promise<void> {
		const sequence = ++this.#sequence;
		try {
			const status = await this.client.getBrowserStatus();
			if (sequence !== this.#sequence) return;
			this.status = status;
			this.online = true;
			if (!status.tabs.some(t => t.tabId === this.#wanted && heldBy(t, this.client.browserHolder))) this.#wanted = undefined;
			// Never acquire an unheld page just because the socket came back.
			for (const tab of status.tabs) {
				if (!heldBy(tab, this.client.browserHolder)) continue;
				if (tab.tabId === this.#wanted) void this.take(tab.tabId).catch(() => undefined);
				else {
					// Hand-back is socket-scoped. After an offline exit, rebind only this
					// client's surviving hold, then return it without enabling page input.
					void this.client.takeOverBrowserTab(tab.tabId, 'this browser').then(result => {
						if (result.granted && this.navigation && this.#wanted !== tab.tabId) return this.release(tab.tabId);
					}).catch(() => undefined);
				}
			}
			this.loaded = true;
			this.error = undefined;
		} catch (error) {
			if (sequence !== this.#sequence) return;
			this.error = error instanceof Error ? error.message : String(error);
		}
	}

	setScreen(screen: BrowserScreen) { return this.client.setBrowserScreen(screen).then(status => { this.status = status; }); }
	setEnabled(enabled: boolean) { return this.client.setBrowserEnabled(enabled).then(status => { this.status = status; }); }
	setProject(projectId: string, enabled: boolean, roles: Parameters<HarnessClient['setBrowserProject']>[0]['roles']) {
		return this.client.setBrowserProject({ projectId, enabled, roles }).then(status => { this.status = status; });
	}
	async setSite(host: string, rule: BrowserSiteRule | null) {
		const sites = await this.client.setBrowserSite(host, rule);
		if (this.status) this.status = { ...this.status, sites };
	}
	signedIn() { return this.client.getBrowserSignedIn(); }
	clearSite(host: string) { return this.client.clearBrowserSite(host); }
	stop(tabId: number, resume = false) { return this.client.stopBrowserTab(tabId, resume); }
	close(tabId: number) { return this.client.closeBrowserTab(tabId); }

	dispose(): void { this.#sequence++; this.#offState(); this.#offPage(); this.#offChanges(); }
}

const feeds = new WeakMap<HarnessClient, { feed: SharedBrowserFeed; users: number }>();

/** The backend's feed while the component lives; shared by every component of that backend. Nothing is asked of a backend without the feature. */
export function useSharedBrowser(scope: () => { client: HarnessClient } | undefined) {
	let feed = $state<SharedBrowserFeed>();
	// A new hello replaces the feature list, not the client or its live tabs.
	const client = $derived(scope()?.client);
	$effect(() => {
		const target = client;
		if (!target) { feed = undefined; return; }
		let entry = feeds.get(target);
		if (!entry) feeds.set(target, entry = { feed: new SharedBrowserFeed(target), users: 0 });
		entry.users++;
		const held = entry;
		feed = held.feed;
		return () => {
			if (--held.users > 0) return;
			held.feed.dispose();
			feeds.delete(target);
		};
	});
	return { get current() { return feed; } };
}

const SHARED_BROWSER = Symbol('shared-browser');
export function provideSharedBrowser(browser: ReturnType<typeof useSharedBrowser>): void { setContext(SHARED_BROWSER, browser); }
export function sharedBrowser(): ReturnType<typeof useSharedBrowser> | undefined { return getContext(SHARED_BROWSER); }

const OPENER = Symbol('shared-browser-opener');
/** The chat gives its cards a way to open the Browser tab on one tab. */
export function provideBrowserOpener(open: (tabId: number) => void): void { setContext(OPENER, open); }
export function browserOpener(): ((tabId: number) => void) | undefined { return getContext(OPENER); }
