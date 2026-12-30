<!--
	One row of the work on a task: a part with its workers, or one of several workers on the same task. The whole row
	opens in place; links live inside, so a tap never leaves the page by accident.
-->
<script lang="ts">
	import type { Component, Snippet } from 'svelte';
	import type { BoardTaskWorker } from '@kemiri/protocol';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { exactTime } from '#lib/relative-time.js';
	import { currentWork, durationWords, workerReason } from '#lib/task-workers.js';
	import PlanProgressBar from './PlanProgressBar.svelte';

	let { id, title, stateWords, icon, iconClass = '', note, noteClass = '', context, workers, now, open, justFinished = false, ontoggle, children }: {
		id: string;
		title: string;
		/** Read out before the title; the picture says the same to the eye. */
		stateWords: string;
		/** Shown when no worker is active; an active worker shows its dot. */
		icon?: Component<{ size?: number }>;
		iconClass?: string;
		note?: string;
		noteClass?: string;
		context?: string;
		workers: readonly BoardTaskWorker[];
		now: number;
		open: boolean;
		justFinished?: boolean;
		ontoggle: () => void;
		children: Snippet;
	} = $props();
	const contentId = $props.id();
	const onlyWorker = $derived(workers.length === 1 ? workers[0] : undefined);
	const active = $derived(workers.length > 0 || !icon);
	const Icon = $derived(icon);
	const dotState = $derived(workers.length > 0 && workers.every(worker => worker.state !== 'working') ? workers[0]!.state : 'working');
</script>

{#snippet workerLines(worker: BoardTaskWorker)}
	{@const reason = workerReason(worker)}
	{@const work = currentWork(worker)}
	{@const showWork = !!work && work !== title && !(open && worker.plan)}
	{#if reason}<span class="reason {worker.state}">{reason}</span>{/if}
	{#if showWork || worker.plan}
		<span class="current" class:only-progress={!showWork}>
			{#if showWork}<span class="current-work">{work}</span>{/if}
			{#if worker.plan}<PlanProgressBar plan={worker.plan} quiet={worker.state === 'quiet'} />{/if}
		</span>
	{/if}
{/snippet}

<li class="work-row" class:active class:just-finished={justFinished} data-reading-block={`row:${id}`} data-work-row={id}>
	<h3>
		<button type="button" aria-expanded={open} aria-controls={contentId} onclick={ontoggle}>
			<span class="mark {iconClass}" aria-hidden="true">
				{#if workers.length || !Icon}<span class="worker-dot {dotState}"></span>{:else}<Icon size={15} />{/if}
			</span>
			<span class="body">
				<span class="title"><span class="sr-only">{stateWords}: </span>{title}</span>
				{#if context}<span class="note">{context}</span>{/if}
				{#if onlyWorker}{@render workerLines(onlyWorker)}
				{:else}
					{#each workers as worker (worker.id)}
						<span class="worker"><span class="worker-dot {worker.state}" aria-hidden="true"></span><span class="grid min-w-0 flex-1">{@render workerLines(worker)}</span>
							{#if worker.runStartedAt}<span class="note">{durationWords(worker.runStartedAt, now)}</span>{/if}</span>
					{/each}
				{/if}
				{#if note}<span class="note {noteClass}">{note}</span>{/if}
			</span>
			<span class="end">
				{#if onlyWorker?.runStartedAt}
					<time datetime={onlyWorker.runStartedAt} title={`Since ${exactTime(onlyWorker.runStartedAt)}`}><span class="sr-only">for </span>{durationWords(onlyWorker.runStartedAt, now)}</time>
				{/if}
				<span class="chevron" class:open aria-hidden="true"><ChevronRightIcon size={15} /></span>
			</span>
		</button>
	</h3>
	<div id={contentId} hidden={!open}>{#if open}<div class="opened-content">{@render children()}</div>{/if}</div>
</li>

<style>
	.work-row { border-bottom: 1px solid var(--chat-border); overflow-anchor: none; }
	button { display: grid; grid-template-columns: 1.125rem minmax(0, 1fr) auto; gap: 0.75rem; align-items: start; width: 100%; min-height: 2.75rem; padding: 0.8rem 0; text-align: left; font-size: 1em; line-height: 1.45; cursor: pointer; }
	button:hover .title { text-decoration: underline; text-decoration-color: var(--chat-border-strong); text-underline-offset: 3px; }
	button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; border-radius: 0.375rem; }
	.mark { display: grid; place-items: center; height: 1.45em; color: var(--chat-fg-subtle); }
	.body { display: grid; gap: 0.15rem; min-width: 0; }
	.title { font-weight: 500; overflow-wrap: anywhere; }
	.active .title { font-weight: 650; }
	.note, .current-work { font-size: 0.9375rem; font-weight: 400; color: var(--chat-fg-muted); overflow-wrap: anywhere; }
	.reason { font-size: 0.9375rem; font-weight: 550; }
	.reason.quiet { color: var(--task-quiet-text); }
	.current { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.3rem 1rem; }
	.current.only-progress { justify-content: flex-start; }
	.current-work { flex: 1 1 12rem; min-width: 0; }
	.worker { display: flex; align-items: baseline; gap: 0.6rem; }
	.end { display: flex; align-items: center; gap: 0.5rem; height: 1.45em; font-size: 0.875rem; font-weight: 400; color: var(--chat-fg-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
	.chevron { color: var(--chat-fg-subtle); }
	.chevron.open { transform: rotate(90deg); }
	.opened-content { display: grid; gap: 0.9rem; padding: 0.1rem 0 1.1rem 1.875rem; }
	@media (prefers-reduced-motion: no-preference) {
		.chevron { transition: transform 0.15s; }
		.just-finished { animation: finished 1.6s ease-out; }
		@keyframes finished { from { background: var(--chat-surface-2); } to { background: transparent; } }
	}
	/* The bars line up under the running times, whatever their length. */
	@container task-sheet (min-width: 40.01rem) {
		.active .end { justify-content: flex-end; width: 6.25rem; }
		.active .body > .current { margin-right: calc(1.4375rem - 6.25rem - 0.75rem); }
	}
	@container task-sheet (max-width: 40rem) { .note, .current-work, .reason { font-size: 0.875rem; } }
</style>
