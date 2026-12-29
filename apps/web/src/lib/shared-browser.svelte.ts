import type { HarnessClient } from '@kemiri/client';
import type { BrowserScreen, BrowserStatus, BrowserSiteRule } from '@kemiri/protocol';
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

	constructor(client: HarnessClient) {
		this.client = client;
		this.pictures = new BrowserPictures(client);
		// The built-in meter, for anyone who wants the numbers: `__kemiriBrowserMeter()` in the page's console.
		if (typeof window !== 'undefined') (window as unknown as { __kemiriBrowserMeter?: () => unknown }).__kemiriBrowserMeter = () => ({ ...this.meter.summary(), taps: this.taps.meter.summary() });
		this.#offChanges = client.onBrowserChanged(status => { this.status = status; this.loaded = true; this.error = undefined; });
		let connected = client.connected;
		this.#offState = client.subscribe(state => {
			if (state.status !== 'ready') { connected = false; this.#sequence++; return; }
			if (connected) return;
			connected = true;
			// Reclaim even when the panel is closed. Never steal another device's hold.
			for (const tab of this.status?.tabs ?? []) {
				if (heldBy(tab, client.browserHolder)) void client.takeOverBrowserTab(tab.tabId, 'this browser').catch(() => undefined);
			}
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

	dispose(): void { this.#sequence++; this.#offState(); this.#offChanges(); }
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
