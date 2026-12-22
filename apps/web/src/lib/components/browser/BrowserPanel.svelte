<script lang="ts">
	import type { ProjectBoard } from '#lib/board.svelte.js';
	import type { SharedBrowserFeed } from '#lib/shared-browser.svelte.js';
	import { SAME_USER_LIMIT, ringFor, tabName, tabsOfProject } from '#lib/shared-browser.js';
	import { backendSettingsHref } from '#lib/settings.js';
	import LockIcon from '@lucide/svelte/icons/lock';
	import BrowserSites from './BrowserSites.svelte';
	import BrowserView from './BrowserView.svelte';

	/**
	 * The Browser tab of the side panel: this project's tabs, the live page of the one chosen and who is driving it, and
	 * the Sites list. Watching only; taking a tab over is the next stage.
	 */
	let { feed, board, projectId, backendId, selectedTabId = $bindable(), view = $bindable('live') }: {
		feed: SharedBrowserFeed;
		board?: ProjectBoard;
		projectId: string;
		backendId: string;
		selectedTabId?: number | undefined;
		view?: 'live' | 'sites';
	} = $props();

	const status = $derived(feed.status);
	const tabs = $derived(tabsOfProject(status, projectId));
	const tab = $derived(tabs.find(entry => entry.tabId === selectedTabId) ?? tabs.find(entry => entry.driver === 'waiting') ?? tabs[0]);
	const projectOn = $derived(status?.projects.find(entry => entry.projectId === projectId));
	const url = $derived.by(() => {
		try { const parsed = new URL(tab?.url ?? ''); return { host: parsed.host, rest: `${parsed.pathname}${parsed.search}`.replace(/^\/$/, '') }; } catch { return { host: tab?.url === 'about:blank' ? '' : tab?.url ?? '', rest: '' }; }
	});
</script>

<div class="br" data-testid="browser-panel">
	{#if !status}
		<p class="note">{feed.error ?? 'Loading the browser…'}</p>
	{:else}
		<div class="top">
			<div class="tabs" role="tablist" aria-label="Browser tabs">
				{#each tabs as entry (entry.tabId)}
					<button class="bt" role="tab" aria-selected={entry.tabId === tab?.tabId && view === 'live'} onclick={() => { selectedTabId = entry.tabId; view = 'live'; }}>
						<span class="dot" data-ring={ringFor(entry)}></span>{tabName(entry)}<small>{entry.taskId ?? ''}</small>
					</button>
				{/each}
			</div>
			<div class="seg" role="tablist" aria-label="Browser view">
				<button role="tab" aria-selected={view === 'live'} onclick={() => (view = 'live')}>Live</button>
				<button role="tab" aria-selected={view === 'sites'} onclick={() => (view = 'sites')}>Sites</button>
			</div>
		</div>
		{#if !status.available && status.reason}
			<p role="alert" class="warning">{status.reason}</p>
		{:else if status.headed === false}
			<p role="status" class="warning">Headless browser · No hidden screen. Some sites may refuse access.</p>
		{/if}
		{#if view === 'sites'}
			<BrowserSites {feed} {status} />
		{:else if tab}
			<div class="live">
				<div class="url"><LockIcon class="size-3" /><span><b>{url.host}</b>{url.rest}</span></div>
				{#key tab.tabId}<BrowserView {feed} {tab} {board} />{/key}
				<p class="label"><b>{tab.label}</b>{#if tab.taskId}{' · '}{tab.taskId}{/if}</p>
				{#if tab.steps.length}
					<ul class="steps" aria-label="What the agent did">
						{#each tab.steps.slice(-4) as step (step.at + step.text)}
							<li class={step.state}>{step.text}</li>
						{/each}
					</ul>
				{/if}
			</div>
		{:else}
			<div class="empty">
				<p><b>No browser tabs in this project yet.</b></p>
				<p>
					{#if projectOn?.enabled}
						When an agent opens a page, it appears here and you can watch it.
					{:else}
						Agents in this project do not have the browser yet. Turn it on for this project under
						<a href={backendSettingsHref(backendId, 'advanced')}>Settings, Computer, Advanced</a>.
					{/if}
				</p>
				<p class="limit">{SAME_USER_LIMIT}</p>
			</div>
		{/if}
	{/if}
</div>

<style>
	.br { flex: 1; display: flex; flex-direction: column; min-height: 0; min-width: 0; padding: 0 10px 10px; font-size: 13px; }
	.top { display: flex; align-items: center; gap: 6px; height: 36px; flex: none; }
	.tabs { display: flex; gap: 2px; min-width: 0; overflow: hidden; flex: 1; }
	.bt { border: 0; background: transparent; display: flex; gap: 6px; align-items: center; padding: 5px 10px; border-radius: 999px; font-size: 12px; color: var(--tone-fg-muted); white-space: nowrap; cursor: pointer; min-width: 0; }
	.bt[aria-selected='true'] { background: var(--tone-surface); color: var(--tone-fg); font-weight: 600; }
	.bt small { font-weight: 500; color: var(--tone-fg-muted); font-size: 11px; }
	.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--tone-fg-muted); flex: none; }
	.dot[data-ring='agent'] { background: #22d3ee; animation: breathe 2.4s ease-in-out infinite; }
	.dot[data-ring='wait'] { background: var(--tone-warning); animation: breathe 1.6s ease-in-out infinite; }
	@keyframes breathe { 50% { opacity: 0.45; transform: scale(0.82); } }
	.seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: 999px; background: var(--tone-surface); flex: none; }
	.seg button { border: 0; background: transparent; padding: 4px 11px; border-radius: 999px; font-size: 12px; color: var(--tone-fg-muted); white-space: nowrap; cursor: pointer; }
	.seg button[aria-selected='true'] { background: var(--tone-bg); color: var(--tone-fg); box-shadow: 0 1px 2px rgb(0 0 0 / 0.12); }
	.live { flex: 1; display: flex; flex-direction: column; min-height: 0; overflow: auto; gap: 6px; }
	.url { display: flex; gap: 6px; align-items: center; height: 26px; flex: none; color: var(--tone-fg-muted); font-size: 11.5px; padding: 0 4px; min-width: 0; }
	.url span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.url b { color: var(--tone-fg); font-weight: 500; }
	.label { margin: 2px 4px 0; color: var(--tone-fg-muted); font-size: 11.5px; }
	.label b { color: var(--tone-fg); font-weight: 600; }
	.steps { list-style: none; margin: 0 4px; padding: 0; font-size: 12px; color: var(--tone-fg-muted); display: grid; gap: 2px; }
	.steps li { display: flex; gap: 6px; align-items: center; }
	.steps li::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--tone-success); flex: none; }
	.steps li.now::before { background: #22d3ee; animation: breathe 1.4s infinite; }
	.steps li.waiting::before { background: var(--tone-warning); }
	.warning { margin: 4px 0 8px; padding: 8px 10px; border-left: 3px solid var(--tone-warning); background: var(--tone-surface); color: var(--tone-fg); font-size: 13px; white-space: pre-line; }
	.empty, .note { padding: 18px 8px; color: var(--tone-fg-muted); font-size: 12.5px; }
	.empty p { margin: 0 0 8px; }
	.empty b { color: var(--tone-fg); }
	.empty a { color: var(--tone-primary); text-decoration: underline; }
	.limit { font-size: 11.5px; }
	@media (prefers-reduced-motion: reduce) { .dot, .steps li { animation: none !important; } }
</style>
