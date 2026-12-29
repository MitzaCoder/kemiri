<script lang="ts">
	import type { BrowserTab } from '@kemiri/protocol';
	import type { SharedBrowserFeed } from '#lib/shared-browser.svelte.js';
	import { driverName, taskName } from '#lib/browser-navigation.js';
	import { narration } from '#lib/shared-browser.js';
	import Square from '@lucide/svelte/icons/square';

	let { feed, tab, mine, name, live, stale, compact, pending, handoff, report }: {
		feed: SharedBrowserFeed; tab: BrowserTab; mine: boolean; name: string; live: boolean; stale: boolean; compact: boolean;
		pending: string; handoff: () => void; report: (error: unknown) => void;
	} = $props();
	let stopping = $state(false);
	const who = $derived(tab.driver === 'host' ? 'Host' : driverName(tab, mine, name));
	const detail = $derived(tab.held ? compact ? 'Waiting' : 'Agent waiting' : tab.control ? compact ? 'Paused' : 'Agent paused' : narration(tab));
	const status = $derived(!feed.online ? 'Offline · Stop unavailable' : tab.stopped ? 'Agent stopped' : stale ? 'Old picture' : live ? ['Live', detail].filter(Boolean).join(' · ') : tab.control && !mine ? 'Private page' : !tab.loaded ? 'Not open' : 'Connecting…');
	async function stop() {
		stopping = true;
		try { await feed.stop(tab.tabId, tab.stopped); } catch (error) { report(error); } finally { stopping = false; }
	}
</script>
<div class="dock">
	<div class="driver" role="status">
		<b>{!feed.online ? 'Control unknown' : compact ? who === 'Nobody' ? 'Idle' : who : `${who} driving`}</b>
		<span title={status}><i class:live={live && !tab.stopped && feed.online} class:attention={tab.held || stale}></i>{status}</span>
	</div>
	<button class="br-btn" class:stop={!tab.stopped} aria-label={`${tab.stopped ? 'Resume' : 'Stop'} agent on ${taskName(tab)}`} disabled={!feed.online || stopping} onclick={stop}>
		{#if !tab.stopped}<Square size={13}/>{/if}{tab.stopped ? 'Resume' : 'Stop'}
	</button>
	<button class="br-btn primary" data-testid={mine ? "browser-handback" : "browser-takeover"} disabled={!feed.online || !!pending || (!mine && (!tab.loaded || tab.driver === 'host' || !feed.status?.capabilities.input))} onclick={handoff}>{pending || (mine ? 'Hand back' : 'Take over')}</button>
</div>
<style>
	.dock { display:flex; flex:none; align-items:center; gap:8px; padding:4px 8px; min-height:var(--dock-height); border-top:1px solid var(--tone-border); }
	.driver { flex:1; min-width:0; line-height:18px }
	b,span { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
	span { color:var(--tone-fg-muted); font-size:12px }
	i { display:inline-block; width:7px; height:7px; margin-right:5px; background:currentColor; border-radius:50% }
	.live { background:var(--tone-success) }
	.attention { background:var(--tone-warning) }
	@container (width < 400px){.stop :global(svg){display:none}.dock .br-btn{padding-inline:10px}}
	@container (width < 360px){.dock {gap:2px}.dock .br-btn{padding-inline:7px}}
</style>
