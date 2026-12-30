<!-- One topic of the task as a row with its main fact in sight. It opens in place and remembers that for the next task. -->
<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { readDetailsRowOpen, saveDetailsRowOpen, type DetailsRowTopic } from '#lib/task-details.js';

	let { topic, title, fact, attention = false, openAtFirst = false, children }: {
		topic: DetailsRowTopic; title: string; fact?: string;
		/** The fact names a problem. */
		attention?: boolean;
		/** Opens without a saved choice, for something that waits for the reader. */
		openAtFirst?: boolean;
		children: Snippet;
	} = $props();
	let open = $state(untrack(() => openAtFirst || readDetailsRowOpen(topic)));
	const contentId = $props.id();

	function toggle(): void {
		open = !open;
		saveDetailsRowOpen(topic, open);
	}
</script>

<li data-reading-block={`details:${topic}`}>
	<h3>
		<button type="button" aria-expanded={open} aria-controls={contentId} onclick={toggle}>
			<span class="topic">{title}</span>
			{#if fact}<span class="fact" class:attention>{fact}</span>{/if}
			<ChevronRightIcon class="size-4 shrink-0 text-(--chat-fg-subtle) {fact ? '' : 'ml-auto'} {open ? 'rotate-90' : ''}" aria-hidden="true" />
		</button>
	</h3>
	<div id={contentId} hidden={!open}>{#if open}<div class="opened-content">{@render children()}</div>{/if}</div>
</li>

<style>
	li { border-bottom: 1px solid var(--chat-border); }
	button { display: flex; align-items: center; gap: 0.9rem; width: 100%; min-height: 2.875rem; padding: 0.3rem 0; text-align: left; cursor: pointer; }
	button:hover .topic { text-decoration: underline; text-decoration-color: var(--chat-border-strong); text-underline-offset: 3px; }
	button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; border-radius: 0.375rem; }
	.topic { flex: none; font-weight: 550; }
	.fact { flex: 1; min-width: 0; text-align: right; font-size: 0.875rem; line-height: 1.35; color: var(--chat-fg-muted); overflow-wrap: anywhere; }
	.fact.attention { color: var(--chat-danger); }
	.opened-content { display: flex; flex-direction: column; gap: 0.75rem; max-width: 42rem; padding: 0.1rem 0 1.1rem; font-size: 0.9375rem; }
</style>
