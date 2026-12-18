<script lang="ts">
	import type { ToolPart } from '#lib/transcript.js';
	import ToolCard from '#lib/components/chat/ToolCard.svelte';
	import { browserOpener, sharedBrowser } from '#lib/shared-browser.svelte.js';
	import { browserCallDetails, narration, pillFor, tabName } from '#lib/shared-browser.js';
	import { inView } from '#lib/in-view.js';
	import GlobeIcon from '@lucide/svelte/icons/globe';
	import BrowserView from './BrowserView.svelte';

	/**
	 * A browser tool call in the chat. `browser_open` is the card of a browsing run: a live picture of the tab, its
	 * state and its latest steps in plain words. Every other `browser_*` call is one line with the step it took.
	 */
	let { part, cwd }: { part: ToolPart; cwd?: string } = $props();
	const browser = sharedBrowser();
	const openPanel = browserOpener();
	const details = $derived(browserCallDetails(part));
	const feed = $derived(browser?.current);
	const tab = $derived(details.tabId === undefined ? undefined : feed?.status?.tabs.find(entry => entry.tabId === details.tabId));
	let visible = $state(false);
	const pill = $derived(tab ? pillFor(tab) : undefined);
</script>

{#if part.name === 'browser_open' && !part.isError}
	<div class="bcard" data-testid="browser-card" use:inView={() => (visible = true)}>
		<span class="thumb">
			{#if tab && feed}
				<BrowserView {feed} {tab} compact maxWidth={360} active={visible} />
			{:else}
				<span class="gone"><GlobeIcon class="size-4" /></span>
			{/if}
		</span>
		<span class="body">
			<span class="head">
				<GlobeIcon class="size-4 shrink-0" />
				<b>{tab ? tabName(tab) : details.host ?? 'Shared browser'}</b>
				{#if pill}
					<em><span class="orb" class:live={pill.orb === 'live'} class:wait={pill.orb === 'wait'}></span>{pill.kind === 'work' ? 'live' : pill.kind === 'ask' ? 'needs you' : pill.kind === 'stopped' ? 'stopped' : 'idle'}</em>
				{/if}
			</span>
			{#if tab}
				<ul class="steps">
					{#each tab.steps.slice(-4) as step (step.at + step.text)}<li class={step.state}>{step.text}</li>{/each}
				</ul>
				{#if openPanel}<button class="open" onclick={() => openPanel(tab.tabId)}>Open in the browser tab</button>{/if}
			{:else}
				<span class="muted">{details.step ?? 'The tab is closed.'}</span>
			{/if}
		</span>
	</div>
{:else if part.isError}
	<ToolCard {part} {cwd} />
{:else}
	<div class="line" data-testid="browser-line"><GlobeIcon class="size-3.5 shrink-0" /><span>{details.step ?? (tab ? narration(tab) : part.name.replace('browser_', 'Browser: '))}</span></div>
{/if}

<style>
	.bcard { display: grid; grid-template-columns: 116px minmax(0, 1fr); gap: 12px; padding: 9px; border-radius: 14px; background: var(--chat-surface); margin: 8px 0; max-width: 34rem; }
	.thumb { width: 116px; align-self: start; }
	.gone { display: grid; place-items: center; aspect-ratio: 8 / 5; border-radius: 9px; background: var(--chat-surface-2); color: var(--chat-fg-muted); }
	.body { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 12.5px; }
	.head { display: flex; gap: 6px; align-items: center; font-weight: 600; min-width: 0; }
	.head b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.head em { margin-left: auto; font-style: normal; font-weight: 500; color: var(--chat-fg-muted); font-size: 11.5px; display: flex; gap: 5px; align-items: center; white-space: nowrap; }
	.orb { width: 8px; height: 8px; border-radius: 50%; background: var(--chat-fg-muted); }
	.orb.live { background: #6366f1; animation: breathe 2.4s ease-in-out infinite; }
	.orb.wait { background: var(--chat-warning); animation: breathe 1.6s ease-in-out infinite; }
	@keyframes breathe { 50% { opacity: 0.45; transform: scale(0.82); } }
	.steps { list-style: none; margin: 0; padding: 0; font-size: 12px; color: var(--chat-fg-muted); display: grid; gap: 2px; }
	.steps li { display: flex; gap: 6px; align-items: center; }
	.steps li::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--chat-success); flex: none; }
	.steps li.now::before { background: #22d3ee; animation: breathe 1.4s infinite; }
	.steps li.waiting::before { background: var(--chat-warning); }
	.muted { color: var(--chat-fg-muted); }
	.open { align-self: flex-start; border: 0; background: transparent; color: var(--accent-2); font-weight: 600; font-size: 12px; padding: 2px 0; cursor: pointer; }
	.open:hover { text-decoration: underline; }
	.line { display: flex; gap: 6px; align-items: center; font-size: 12px; color: var(--chat-fg-muted); margin: 2px 0 2px 6px; }
	@media (prefers-reduced-motion: reduce) { .orb, .steps li { animation: none !important; } }
	@media (max-width: 420px) { .bcard { grid-template-columns: 88px minmax(0, 1fr); } .thumb { width: 88px; } }
</style>
