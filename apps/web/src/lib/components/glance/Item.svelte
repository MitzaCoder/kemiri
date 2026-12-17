<script lang="ts">
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import type { Snippet } from 'svelte';
	import Fold from '#lib/components/glance/Fold.svelte';

	/** A smaller line inside an opened row (a file, a skill, a tool) that opens in place to show more. */
	let {
		head,
		children,
		open = $bindable(false),
		label
	}: { head: Snippet; children?: Snippet; open?: boolean; label?: string } = $props();
</script>

<div class="glance-item" class:open>
	{#if children}
		<button type="button" class="glance-item-head" aria-expanded={open} aria-label={label} onclick={() => (open = !open)}>
			<ChevronRightIcon class="glance-item-chev size-3.5 shrink-0" />
			{@render head()}
		</button>
		<Fold {open}>{@render children()}</Fold>
	{:else}
		<div class="glance-item-head plain">
			<span class="size-3.5 shrink-0"></span>
			{@render head()}
		</div>
	{/if}
</div>

<style>
	.glance-item-head {
		display: flex;
		width: 100%;
		min-width: 0;
		align-items: center;
		gap: 0.5rem;
		border-radius: 0.5rem;
		padding: 0.3125rem 0;
		text-align: left;
	}
	button.glance-item-head:hover {
		background: var(--chat-surface);
	}
	button.glance-item-head:focus-visible {
		outline: 2px solid var(--tone-ring);
		outline-offset: 2px;
	}
	:global(.glance-item-chev) {
		color: var(--chat-fg-subtle);
		transition: transform 0.25s;
	}
	.glance-item.open :global(.glance-item-chev) {
		transform: rotate(90deg);
	}
	@media (prefers-reduced-motion: reduce) {
		:global(.glance-item-chev) {
			transition: none;
		}
	}
</style>
