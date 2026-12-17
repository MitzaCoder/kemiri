<script lang="ts">
	import SparklesIcon from '@lucide/svelte/icons/sparkles';
	import type { ActivityView, GlanceNumber, ToolBars } from '#lib/glance.js';

	/**
	 * "By the numbers": the conversation's story in a few figures, then one line of fun that changes on a tap. Each
	 * figure fades in a moment after the one before. Nothing here is drawn when the backend gave no figures.
	 */
	let {
		numbers,
		since,
		facts,
		activity,
		tools = []
	}: {
		numbers: GlanceNumber[];
		/** Requests a day, when the backend's request log has them. */
		activity?: ActivityView;
		/** The most used tools. */
		tools?: ToolBars;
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

{#if numbers.length > 0 || fact !== undefined || activity !== undefined || tools.length > 0}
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
		{#if activity !== undefined || tools.length > 0}
			<div class="glance-duo">
				{#if activity}
					<div>
						<p class="glance-mini">Requests a day · last 30 days</p>
						<div class="glance-act" role="img" aria-label={activity.peak}>
							{#each activity.bars as bar, index (index)}
								<i class:hi={bar.peak} style:height="{bar.height}%" style:animation-delay="{index * 14}ms" title={bar.title}></i>
							{/each}
						</div>
						<div class="glance-act-x"><span>{activity.from}</span><span>{activity.peak}</span><span>{activity.to}</span></div>
					</div>
				{/if}
				{#if tools.length > 0}
					<div>
						<p class="glance-mini">Most used tools</p>
						<div class="glance-tt">
							{#each tools as tool, index (tool.name)}
								<code>{tool.name}</code>
								<i style:width="{tool.share}%" style:animation-delay="{index * 60}ms"></i>
								<span>{tool.count}</span>
							{/each}
						</div>
					</div>
				{/if}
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
	.glance-duo {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 1.25rem;
		margin-top: 1.25rem;
	}
	@container (min-width: 28rem) {
		.glance-duo {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.glance-mini {
		margin-bottom: 0.5rem;
		color: var(--chat-fg-muted);
		font-size: 0.75rem;
	}
	.glance-act {
		display: flex;
		height: 38px;
		align-items: flex-end;
		gap: 2px;
	}
	.glance-act i {
		min-height: 2px;
		flex: 1;
		border-radius: 2px;
		background: var(--tone-primary);
		opacity: 0.3;
		transform-origin: bottom;
		animation: glance-grow 0.7s both cubic-bezier(0.2, 0.7, 0.2, 1);
		transition: opacity 0.2s;
	}
	.glance-act i:hover,
	.glance-act i.hi {
		opacity: 1;
	}
	.glance-act-x {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		margin-top: 0.25rem;
		color: var(--chat-fg-muted);
		font-size: 0.6875rem;
	}
	.glance-tt {
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: center;
		gap: 0.3125rem 0.625rem;
		font-size: 0.75rem;
	}
	.glance-tt code {
		font-family: var(--font-mono, ui-monospace, monospace);
		color: var(--chat-fg);
	}
	.glance-tt i {
		height: 4px;
		border-radius: 4px;
		background: var(--tone-primary);
		opacity: 0.55;
		transform-origin: left;
		animation: glance-growx 0.8s both cubic-bezier(0.2, 0.7, 0.2, 1);
	}
	.glance-tt span {
		color: var(--chat-fg-muted);
		font-variant-numeric: tabular-nums;
		text-align: right;
	}
	@keyframes glance-grow {
		from {
			transform: scaleY(0);
		}
	}
	@keyframes glance-growx {
		from {
			transform: scaleX(0);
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
		.glance-num,
		.glance-act i,
		.glance-tt i {
			animation: none;
		}
		.glance-fact span,
		.glance-fact {
			transition: none;
		}
	}
</style>
