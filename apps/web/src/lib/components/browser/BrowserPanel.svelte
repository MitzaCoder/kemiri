<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { pushState } from '$app/navigation';
	import { page as route } from '$app/state';
	import type { BrowserTab } from '@kemiri/protocol';
	import type { ProjectBoard } from '#lib/board.svelte.js';
	import type { SharedBrowserFeed } from '#lib/shared-browser.svelte.js';
	import { heldBy, tabsOfProject } from '#lib/shared-browser.js';
	import { taskName, webAddress, type Navigate } from '#lib/browser-navigation.js';
	import BrowserAddress from './BrowserAddress.svelte';
	import BrowserTabs from './BrowserTabs.svelte';
	import BrowserDock from './BrowserDock.svelte';
	import BrowserView from './BrowserView.svelte';
	import BrowserSteps from './BrowserSteps.svelte';
	import BrowserSites from './BrowserSites.svelte';
	import BrowserTray from './BrowserTray.svelte';
	import X from '@lucide/svelte/icons/x';
	import Back from '@lucide/svelte/icons/arrow-left';

	let { feed, board, projectId, name, selectedTabId = $bindable(), sheet, close }: {
		feed: SharedBrowserFeed; board?: ProjectBoard; projectId: string; name: string;
		selectedTabId?: number; sheet: boolean; close: () => void;
	} = $props();
	const status = $derived(feed.status);
	const tabs = $derived(tabsOfProject(status, projectId));
	const tab = $derived(tabs.find(t => t.tabId === selectedTabId) ?? tabs.find(t => t.driver === 'waiting') ?? tabs[0]);
	const id = $derived(tab?.tabId);
	const page = $derived(tab?.page);
	const count = $derived(tabs.reduce((n, t) => n + 1 + (t.children?.length ?? 0), 0));
	const mine = $derived(!!tab && feed.online && feed.granted === id && heldBy(tab, feed.client.browserHolder));
	const privatePage = $derived(mine && feed.page?.tabId === id && feed.page?.pageId === page?.pageId && feed.page?.revision === page?.revision ? feed.page : undefined);
	const url = $derived(privatePage?.url || (!tab?.control && page?.pageId === tab?.rootPageId && webAddress(tab?.url || '')?.origin === page?.origin ? tab?.url : '') || page?.origin || '');
	let width = $state(0), height = $state(0);
	const short = $derived(sheet && height > 0 && height < 510);
	let address = $state<BrowserAddress>(), view = $state<BrowserView>(), tray = $state<BrowserTray>();
	let editing = $state(false), live = $state(false), stale = $state(false), desktop = $state(false);
	let pending = $state(''), error = $state('');
	let subview = $state<'' | 'tabs' | 'menu' | 'steps' | 'sites' | 'details' | 'downloads'>('');
	let confirmClose = $state<BrowserTab>(), steal = $state(false), discard = $state<(() => void)>();
	let sheetBody = $state<HTMLElement>();
	const modal = $derived(!!(confirmClose || steal || discard));
	const failed = $derived(page?.load === 'failed' || tab?.obstacle?.kind === 'never');
	const blocked = $derived(!!(subview || modal || editing || failed || (tab?.standIn && tab.standIn.kind !== 'datalist') || tab?.signIn || tab?.ask));
	function report(cause: unknown) { error = cause instanceof Error ? cause.message : String(cause); }
	function dismiss() { confirmClose = discard = undefined; steal = false; error = ''; subview = ''; }
	function restore() { dismiss(); void tick().then(() => view?.focusPage()); }
	export function warnBeforeExit(action: () => void) {
		if (!mine || (!tab?.downloads?.some(d => d.state !== 'failed') && tab?.standIn?.kind !== 'file')) return false;
		discard = () => { dismiss(); action(); };
		return true;
	}
	function guard(action: () => void) {
		if (!warnBeforeExit(action)) action();
	}
	function exit() { guard(close); }
	let previousHolder: number | undefined;
	$effect(() => {
		if (previousHolder === id && id !== undefined && !mine && feed.online && !tab?.control && !untrack(() => pending)) error = 'Control ended';
		if (mine) previousHolder = id;
		else if (feed.online) previousHolder = undefined;
	});
	function select(entry: BrowserTab, target?: number) {
		if (entry !== tab) guard(() => { selectedTabId = entry.tabId; dismiss(); });
		else if (target && page?.pageId !== target) navigate('select', target);
		else restore();
	}
	function remove(entry: BrowserTab, target?: number) {
		if (target) navigate('close', target);
		else confirmClose = entry;
	}
	function closeTask() {
		if (!feed.online || !confirmClose) return;
		const closing = confirmClose;
		const destroy = () => { void feed.close(closing.tabId).catch(report); dismiss(); };
		if (closing === tab) guard(destroy); else destroy();
	}
	async function take(force = false) {
		if (!tab || !feed.online) return;
		dismiss(); pending = 'Taking over…';
		try { steal = !await feed.take(tab.tabId, force); }
		catch (cause) { report(cause); } finally { pending = ''; }
	}
	async function release() {
		if (!tab) return;
		previousHolder = undefined; dismiss(); pending = 'Returning…';
		try { await feed.release(tab.tabId); } catch (cause) { report(cause); } finally { pending = ''; }
	}
	const navigate: Navigate = (action, targetPageId, addressText) => {
		if (!mine || !tab || !page) return;
		dismiss(); view?.resetZoom();
		void feed.client.navigateBrowser({ action, tabId:tab.tabId, pageId:page.pageId, revision:page.revision, targetPageId, url:addressText })
			.then(() => { if (action === 'new' && !addressText) address?.edit(true); })
			.catch(report);
	};
	function back() {
		if (editing) { (document.activeElement as HTMLElement)?.blur(); return; }
		if (subview || modal || error) { restore(); return; }
		if (tray?.cancel() || view?.dismissLocal()) return;
		if (mine && page?.canBack) navigate('back');
		else if (mine && page && page.pageId !== tab?.rootPageId) navigate('close', page.pageId);
		else { exit(); return; }
	}
	$effect(() => {
		if (!sheet) return;
		// Use a shallow entry: Back stays in this project while a page or tray consumes it.
		const mark = () => pushState('', { ...route.state, browserSheet:true } as App.PageState);
		if (!untrack(() => 'browserSheet' in route.state)) mark();
		function pop() { back(); void tick().then(() => { if (sheetBody?.isConnected) mark(); }); }
		window.addEventListener('popstate', pop);
		return () => window.removeEventListener('popstate', pop);
	});
	$effect(() => {
		const current = id;
		if (current !== undefined) selectedTabId = current;
		dismiss(); desktop = false;
	});
	$effect(() => {
		if (modal || subview) void tick().then(() => sheetBody?.querySelector<HTMLButtonElement>('.confirm button, .sub button')?.focus());
	});
	$effect(() => {
		if (mine) return;
		desktop = false;
		if (untrack(() => subview === 'downloads')) dismiss();
	});
	$effect(() => {
		if (!sheet || !sheetBody || !window.visualViewport) return;
		const viewport = window.visualViewport;
		const dialog = sheetBody.closest<HTMLElement>('[role=dialog]');
		if (!dialog) return;
		function measure() { if (dialog) { dialog.style.height = `${viewport.height}px`; dialog.style.top = `${viewport.offsetTop}px`; } }
		measure(); viewport.addEventListener('resize',measure); viewport.addEventListener('scroll',measure);
		return () => { viewport.removeEventListener('resize',measure); viewport.removeEventListener('scroll',measure); dialog.style.height = dialog.style.top = ''; };
	});
	const all = () => subview = 'tabs';
	const menu = () => subview = 'menu';
	function key(event: KeyboardEvent) {
		if (event.defaultPrevented || event.isComposing) return;
		if (event.key === 'Escape' && (modal || subview || error || sheet || tab?.standIn)) { event.stopPropagation(); event.preventDefault(); back(); }
	}
</script>

{#snippet tabsRow(entry: BrowserTab, list: boolean)}
	<BrowserTabs {tabs} tab={entry} {sheet} {count} {mine} {name} {list} close={exit} {all} {menu} {select} {remove} create={() => navigate('new')}/>
{/snippet}
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="browser" class:sheet class:short bind:this={sheetBody} bind:clientWidth={width} bind:clientHeight={height} aria-label="Shared browser" data-testid="browser-panel" onkeydown={key}>
	{#if !status?.available || status.headed === false}<p role="alert">{status?.reason || 'Headless browser · No hidden screen. Some sites may refuse access.'}</p>{/if}
	{#if subview}
		<div class="sub"><button class="br-btn" onclick={restore}><Back/> Back to page</button></div>
		{#if subview === 'sites' && status}<BrowserSites {feed} {status}/>
		{:else if tab && page}
			{#if subview === 'tabs'}{@render tabsRow(tab, true)}
			{:else if subview === 'steps'}<BrowserSteps {tab}/>
			{:else if subview === 'details'}
				<div class="content"><h3><bdi>{page.origin || 'No web origin'}</bdi></h3>
					{page.security === 'secure' ? 'Encrypted connection. This does not verify the site’s intentions.' : page.security === 'insecure' ? 'Not secure · This connection is not encrypted.' : 'Connection security unknown.'}
				</div>
			{:else if subview === 'menu'}
				<div class="content menu">
					{#if short || width < 360}<button disabled={!mine || !page.canForward} onclick={() => navigate('forward')}>Forward</button>{/if}
					{#if short}
						<button disabled={!mine} onclick={() => navigate(page.load === 'loading' ? 'cancel' : 'reload')}>{page.load === 'loading' ? 'Cancel loading' : 'Reload'}</button>
						<button disabled={!mine} onclick={() => navigate('new')}>New tab</button>
						<button onclick={exit}>Close Browser</button>
					{/if}
					<button onclick={() => subview = 'steps'}>Recent steps</button>
					<button disabled={!mine} onclick={() => subview = 'downloads'}>Downloads</button>
					<button onclick={() => subview = 'sites'}>Sites</button>
					<button onclick={() => { desktop = false; view?.resetZoom(); restore(); }}>Fit page</button>
					<button disabled={!mine} onclick={() => { desktop = true; view?.resetZoom(); restore(); }}>Desktop layout</button>
					<button disabled={!mine} onclick={() => { dismiss(); view?.pasteText(); }}>Paste text</button>
					<button disabled={!feed.online} onclick={() => remove(tab!, page?.pageId !== tab?.rootPageId ? page?.pageId : undefined)}>{tab.children?.find(c => c.pageId === page?.pageId)?.kind === 'window' ? 'Close window' : 'Close tab'}</button>
					<p>{mine ? 'Input isn’t recorded. The agent can see the page after hand-back.' : 'Take over to browse'}</p>
				</div>
			{/if}
		{/if}
	{:else if tab && page}
		{#if !short}{@render tabsRow(tab, false)}{/if}
		<BrowserAddress bind:this={address} {page} {url} {mine} privatePath={!!tab.control && !mine && feed.online} {short} narrow={width < 360} {navigate} details={() => subview = 'details'} {menu} {all} {count} bind:editing/>
	{:else}
		<div class="content">{#if sheet}<button class="br-icon" onclick={exit} aria-label="Close Browser"><X/></button>{/if}
			<h3>No tabs open</h3>A task appears here when its agent opens a page.
			<button class="br-btn" onclick={() => subview = 'sites'}>Sites</button>
		</div>
	{/if}
	{#if tab && page}
		{#key tab.tabId}
			{#if !subview && failed}
				<div class="content">
					{#if tab.obstacle?.kind === 'never'}<h3>Blocked by Never · {tab.obstacle.host}</h3><button class="br-btn" onclick={() => subview = 'sites'}>Sites</button>
					{:else}<h3>Couldn’t load {page.pendingHost || webAddress(page.origin)?.host || 'page'}</h3><p>{page.error}</p><button class="br-btn" disabled={!mine} onclick={() => navigate('reload')}>Retry</button>{/if}
					<button class="br-btn" disabled={!mine || !page.canBack} onclick={() => navigate('back')}>Back</button>
				</div>
			{/if}
			<BrowserView bind:this={view} {feed} {tab} {name} {mine} {privatePage} {desktop} {blocked} hidden={!!subview || failed} {navigate} edit={() => address?.edit()} bind:live bind:stale {report}/>
			{#if feed.online && (!subview || subview === 'downloads') && !modal}
				<BrowserTray bind:this={tray} {tab} {feed} {board} {mine} downloads={subview === 'downloads'} restore={() => view?.focusPage()} {report}/>
			{/if}
		{/key}
	{/if}
	{#if !feed.online && tab && heldBy(tab, feed.client.browserHolder)}<p class="notice">Leaving now returns control on reconnect. Most holds expire after 30 seconds offline.</p>{/if}
	{#if error}<div class="notice" role="alert">{error}<button class="br-btn" onclick={() => error = ''}>Dismiss</button></div>{/if}
	{#if modal}
		<div class="confirm" role="alertdialog" aria-label="Confirm browser action">
			{#if discard}<h3>Discard pending transfers?</h3><button class="br-btn" onclick={dismiss}>Stay</button><button class="br-btn stop" onclick={discard}>Discard and hand back</button>
			{:else if confirmClose}<h3>Close {taskName(confirmClose)}? The agent will lose this page.</h3><button class="br-btn" onclick={dismiss}>Cancel</button><button class="br-btn stop" onclick={closeTask}>Close tab</button>
			{:else}<h3>Take over from {tab?.control?.label || 'another device'}?</h3><button class="br-btn" onclick={dismiss}>Cancel</button><button class="br-btn primary" onclick={() => take(true)}>Take over</button>{/if}
		</div>
	{/if}
	{#if tab}
		<BrowserDock {feed} {tab} {mine} {name} {live} {stale} compact={width < 360} {pending} handoff={() => mine ? guard(release) : take()} {report}/>
	{/if}
</section>
<style>
	.browser { display:flex; flex:1; flex-direction:column; min-width:0; min-height:0; overflow:hidden; background:var(--tone-bg); color:var(--tone-fg); font-weight:500; font-size:13px; line-height:18px; container-type:inline-size; --strip-height:40px; --address-height:44px; --dock-height:56px; --target:36px }
	.sheet { --strip-height:48px; --address-height:48px; --dock-height:64px; --target:48px; padding-top:env(safe-area-inset-top); font-size:14px; line-height:20px }
	.short { --dock-height:56px }
	.browser :global(svg) { flex-shrink:0; stroke-width:1.75 }
	.browser :global(svg[width="24"]) { width:18px; height:18px }
	.browser :global(button) { cursor:pointer; border-radius:10px }
	.browser :global(button:disabled) { cursor:default; opacity:.42 }
	.browser :global(button:hover:not(:disabled)) { background-color:var(--tone-surface-2) }
	.browser :global(button:focus-visible) { outline:2px solid var(--tone-primary); outline-offset:-2px }
	.browser :global(.br-icon), .browser :global(.br-btn) { display:inline-flex; align-items:center; justify-content:center; flex:none; height:var(--target); min-width:var(--target); gap:6px }
	.browser :global(.br-btn) { border-radius:99px; padding:0 14px; font-weight:600; color:var(--tone-primary); white-space:nowrap }
	.browser :global(.br-btn.primary), .browser :global(.br-btn.primary:hover:not(:disabled)) { background:var(--tone-primary); color:var(--tone-primary-fg) }
	.browser :global(.br-btn.stop) { color:var(--tone-danger) }
	.browser :global(.br-count) { padding:0 5px; border:1.5px solid; border-radius:6px; min-width:23px; line-height:18px }
	.browser :global(h3) {font-size:16px; font-weight:600; line-height:22px; margin-bottom:6px; overflow-wrap:anywhere}
	.sub, .confirm, .notice { flex:none; padding:6px 12px; border-bottom:1px solid var(--tone-border); overflow-wrap:anywhere }
	.confirm, .notice { max-height:45%; overflow:auto; background:var(--tone-surface); border-top:1px solid var(--tone-border) }
	.content { flex:1; overflow:auto; padding:16px; overflow-wrap:anywhere }
	.menu button { display:block; min-height:max(40px,var(--target)); text-align:left; width:100%; padding:0 12px }
	.menu p { color:var(--tone-fg-muted); padding:12px }
	.browser > :global(.dock) { margin-top:auto }
</style>
