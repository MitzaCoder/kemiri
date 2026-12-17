<script lang="ts">
	import SparklesIcon from '@lucide/svelte/icons/sparkles';
	import type { GlanceNumber } from '#lib/glance.js';

	/**
	 * "By the numbers": the conversation's story in a few figures, then one line of fun that changes on a tap. Each
	 * figure fades in a moment after the one before. Nothing here is drawn when the backend gave no figures.
	 */
	let {
		numbers,
		since,
		facts
	}: {
		numbers: GlanceNumber[];
		/** "Since 14 September", "Started today at 14:02". */
		since?: string;
		facts: string[];
	} = $props();

	let factIndex = $state(0);
	let fading = $state(false);
	const fact = $derived(facts.length === 0 ? undefined : facts[factIndex % facts.length]);

	function nextFact(): void {
		if (facts.length < 2) return;
		const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		fading = true;
		setTimeout(
			() => {
				factIndex = (factIndex + 1) % facts.length;
				fading = false;
			},
			reduced ? 0 : 220
		);
	}
</script>

{#if numbers.length > 0 || fact !== undefined}
	<section aria-label="By the numbers" class="glance-numbers" data-glance-numbers>
		<div class="glance-head">
			<h3>By the numbers</h3>
			{#if since}<span>{since}</span>{/if}
		</div>
		{#if numbers.length > 0}
			<div class="glance-grid">
				{#each numbers as number, index (number.label)}
					<div class="glance-num" style:animation-delay="{index * 45}ms">
						<b>{number.value}</b>
						<span>{number.label}</span>
					</div>
				{/each}
			</div>
		{/if}
		{#if fact !== undefined}
			<button type="button" class="glance-fact" onclick={nextFact} aria-label="Another fact">
				<SparklesIcon class="size-4 shrink-0" />
				<span aria-live="polite" style:opacity={fading ? 0 : 1}>{fact}</span>
			</button>
		{/if}
	</section>
{/if}

<style>
	.glance-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.625rem;
		margin-bottom: 0.625rem;
	}
	.glance-head h3 {
		color: var(--chat-fg-muted);
		font-size: 0.8125rem;
		font-weight: 600;
		white-space: nowrap;
	}
	.glance-head span {
		color: var(--chat-fg-muted);
		font-size: 0.8125rem;
		font-variant-numeric: tabular-nums;
	}
	.glance-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 1.125rem 0.75rem;
	}
	@container (min-width: 28rem) {
		.glance-grid {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
	}
	.glance-num {
		animation: glance-rise 0.6s both cubic-bezier(0.2, 0.7, 0.2, 1);
	}
	.glance-num b {
		display: block;
		font-size: 1.55rem;
		line-height: 1.15;
		font-weight: 660;
		letter-spacing: -0.02em;
		font-variant-numeric: tabular-nums;
	}
	.glance-num span {
		display: block;
		margin-top: 1px;
		color: var(--chat-fg-muted);
		font-size: 0.75rem;
	}
	@keyframes glance-rise {
		from {
			opacity: 0;
			transform: translateY(6px);
		}
	}
	.glance-fact {
		display: flex;
		width: 100%;
		align-items: flex-start;
		gap: 0.5rem;
		margin-top: 1.125rem;
		border-radius: 0.75rem;
		background: var(--chat-surface);
		padding: 0.5rem 0.625rem;
		color: var(--chat-fg-muted);
		font-size: 0.8125rem;
		text-align: left;
		transition: background 0.2s;
	}
	.glance-fact:hover {
		background: var(--chat-surface-2);
	}
	.glance-fact:focus-visible {
		outline: 2px solid var(--tone-ring);
		outline-offset: 2px;
	}
	.glance-fact :global(svg) {
		margin-top: 0.1em;
		color: var(--tone-primary);
	}
	.glance-fact span {
		transition: opacity 0.25s;
	}
	@media (prefers-reduced-motion: reduce) {
		.glance-num {
			animation: none;
		}
		.glance-fact span,
		.glance-fact {
			transition: none;
		}
	}
</style>
