<script lang="ts">
	import type { BrowserTab } from '@kemiri/protocol';
	import { driverName, taskName, webAddress } from '#lib/browser-navigation.js';
	import X from '@lucide/svelte/icons/x';
	import Plus from '@lucide/svelte/icons/plus';
	import More from '@lucide/svelte/icons/ellipsis';
	import Chevron from '@lucide/svelte/icons/chevron-down';
	import Check from '@lucide/svelte/icons/check';

	let { tabs, tab, sheet, count, mine, name, list, close, all, menu, select, remove, create }: {
		tabs: BrowserTab[]; tab: BrowserTab; sheet: boolean; count: number; mine: boolean; name: string; list: boolean;
		close: () => void; all: () => void; menu: () => void; create: () => void;
		select: (entry: BrowserTab, id?: number) => void; remove: (entry: BrowserTab, id?: number) => void;
	} = $props();
	let width = $state(0);
	const capacity = $derived(width > 760 ? Math.floor((width - 116) / 180) : 1);
	const start = $derived(Math.max(0, tabs.indexOf(tab) + 1 - capacity));
	const visible = $derived(tabs.slice(start, start + capacity));
	const child = $derived(tab.children?.find(c => c.pageId === tab.page?.pageId));
	const currentName = $derived(child ? `${child.kind === 'window' ? 'Window' : 'Tab'} · ${webAddress(child.origin)?.host || 'New tab'}` : taskName(tab));
	function rove(event: KeyboardEvent) {
		const targets = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[role=tab]')];
		const i = targets.indexOf(event.target as HTMLButtonElement);
		if (i < 0) return;
		const n = targets.length;
		const next = { ArrowRight:(i+1)%n, ArrowLeft:(i+n-1)%n, Home:0, End:n-1 }[event.key];
		if (next !== undefined) { event.preventDefault(); targets[next]?.focus(); }
	}
</script>
{#snippet x(label: string, action: () => void)}
	<button class="br-icon" title={label} aria-label={label} onclick={action}><X/></button>
{/snippet}
{#if list}
	<div class="list">
		<h3>All tabs</h3>
		{#each tabs as entry (entry.tabId)}
			{@const selected = entry === tab && !child}
			<div class="item" class:selected>
				<button class="row" aria-current={selected} onclick={() => select(entry, entry.rootPageId)}>
					<span><b>{taskName(entry)}</b><small>{webAddress(entry.url)?.host || 'New tab'} · {driverName(entry, entry === tab && mine, name)} driving</small></span>
					{#if selected}<Check/>{/if}
				</button>
				{@render x(`Close tab ${taskName(entry)}`, () => remove(entry))}
			</div>
			{#each entry.children ?? [] as page (page.pageId)}
				{@const front = entry === tab && page.pageId === child?.pageId}
				<div class="item child" class:selected={front}>
					<button class="row" aria-current={front} disabled={!mine || entry !== tab} onclick={() => select(entry, page.pageId)}><span>{page.kind === 'window' ? 'Window · ' : ''}{webAddress(page.origin)?.host || 'New tab'}<small>Temporary · Closes on hand-back</small></span>{#if front}<Check/>{/if}</button>
					{#if mine && entry === tab}{@render x(page.kind === 'window' ? 'Close window' : 'Close temporary tab', () => remove(entry, page.pageId))}{/if}
				</div>
			{/each}
		{/each}
	</div>
{:else}
	<div class="strip" bind:clientWidth={width}>
		{#if sheet}
			{@render x('Close Browser', close)}
			<button class="dropdown" title={currentName} aria-label={`All tabs, ${count}, ${currentName}`} onclick={all}><span>{currentName}</span><b class="br-count">{count}</b><Chevron/></button>
		{:else}
			<button class="br-icon" title="All tabs" aria-label={`All tabs, ${count}`} onclick={all}><b class="br-count">{count}</b></button>
			<div role="tablist" tabindex="-1" aria-label="Browser tabs" onkeydown={rove}>
				{#each visible as entry (entry.tabId)}
					{@const selected = entry === tab}
					{@const label = selected ? currentName : taskName(entry)}
					<div class:selected class:single={capacity === 1} class="task">
						<button role="tab" tabindex={selected ? 0 : -1} aria-selected={selected} title={label} onclick={() => select(entry)}>{label}</button>
						{@render x(selected && child?.kind === 'window' ? 'Close window' : `Close tab ${label}`, () => remove(entry, selected ? child?.pageId : undefined))}
					</div>
				{/each}
			</div>
		{/if}
		<button class="br-icon" disabled={!mine} title={mine ? 'New tab' : 'Take over to browse'} aria-label="New tab" onclick={create}><Plus/></button>
		<button class="br-icon" title="More" aria-label="More" onclick={menu}><More/></button>
	</div>
{/if}
<style>
	.strip, .item, .task, .dropdown, [role=tablist], .row {display:flex; align-items:center; min-width:0}
	.strip { flex:none; height:var(--strip-height); padding:0 4px; border-bottom:1px solid var(--tone-border) }
	.task, [role=tablist], .dropdown, .row { flex:1 }
	.task { max-width:224px; border-radius:10px; height:32px; }
	.single { max-width:none }
	.selected { background:var(--tone-surface-2); font-weight:600 }
	.dropdown { justify-content:center; gap:8px; font-weight:600; height:100% }
	[role=tab], .dropdown span { text-align:left; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; padding:6px 10px; min-width:0 }
	[role=tab] {flex:1}
	.list {padding:12px; overflow:auto}
	.item { border-radius:10px }
	.row { justify-content:space-between; text-align:left; padding:8px 12px; min-height:60px; overflow-wrap:anywhere; gap:8px }
	small { display:block; font-size:13px; font-weight:400; color:var(--tone-fg-muted) }
	.child {margin-left:24px}
</style>
