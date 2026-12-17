<script lang="ts">
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import type { Component, Snippet } from 'svelte';
	import Fold from '#lib/components/glance/Fold.svelte';

	/**
	 * One line of the Glance page that opens in place: an icon, a label, a value and a chevron. `tone` colours the
	 * icon: amber for a warning, green when all is well. The opened part sits under the line, indented to the label.
	 */
	let {
		icon: Icon,
		label,
		value,
		tone = 'neutral',
		open = $bindable(false),
		labelWidth = 'auto',
		valueWrap = false,
		plain = false,
		name,
		children
	}: {
		icon: Component<{ class?: string }>;
		label: string;
		value: string;
		tone?: 'neutral' | 'good' | 'warn';
		open?: boolean;
		/** A fixed label column, so the values of several rows line up. */
		labelWidth?: string;
		/** Let a long value wrap instead of being cut off. */
		valueWrap?: boolean;
		/** A titled row (label in the text colour, value at the right) instead of a label and value pair. */
		plain?: boolean;
		name: string;
		children: Snippet;
	} = $props();

	const regionId = $derived(`glance-${name}`);
</script>

<div class="glance-row" class:open class:plain data-tone={tone} data-glance-row={name}>
	<button type="button" class="glance-row-head" aria-expanded={open} aria-controls={regionId} onclick={() => (open = !open)}>
		<Icon class="glance-row-icon size-4 shrink-0" />
		<span class="glance-row-label" style:width={labelWidth === 'auto' ? undefined : labelWidth} class:sized={labelWidth !== 'auto'}>{label}</span>
		<span class="glance-row-value" class:wrap={valueWrap}>{value}</span>
		<ChevronRightIcon class="glance-row-chev size-3.5 shrink-0" />
	</button>
	<Fold {open} id={regionId}>{@render children()}</Fold>
</div>

<style>
	.glance-row-head {
		display: flex;
		width: 100%;
		align-items: center;
		gap: 0.625rem;
		margin-inline: -0.375rem;
		padding: 0.5rem 0.375rem;
		box-sizing: content-box;
		border-radius: 0.625rem;
		text-align: left;
		transition: background 0.2s;
	}
	.glance-row-head:hover {
		background: var(--chat-surface);
	}
	.glance-row-head:focus-visible {
		outline: 2px solid var(--tone-ring);
		outline-offset: 2px;
	}
	:global(.glance-row-icon) {
		color: var(--chat-fg-muted);
	}
	.glance-row[data-tone='warn'] :global(.glance-row-icon) {
		color: var(--chat-warning);
	}
	.glance-row[data-tone='good'] :global(.glance-row-icon) {
		color: var(--chat-success);
	}
	.glance-row-label {
		flex: none;
		color: var(--chat-fg-muted);
		font-size: 0.8125rem;
	}
	.glance-row-label.sized {
		display: inline-block;
	}
	.glance-row-value {
		min-width: 0;
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.8125rem;
		font-weight: 500;
	}
	.glance-row.plain .glance-row-label {
		color: var(--chat-fg);
		font-size: 0.875rem;
		font-weight: 550;
	}
	.glance-row.plain .glance-row-value {
		color: var(--chat-fg-muted);
		font-weight: 400;
		text-align: right;
	}
	.glance-row-value.wrap {
		white-space: normal;
	}
	:global(.glance-row-chev) {
		color: var(--chat-fg-subtle);
		transition: transform 0.25s;
	}
	.glance-row.open :global(.glance-row-chev) {
		transform: rotate(90deg);
	}
	@media (prefers-reduced-motion: reduce) {
		:global(.glance-row-chev) {
			transition: none;
		}
	}
</style>
