<script lang="ts">
	import ArrowUpRightIcon from '@lucide/svelte/icons/arrow-up-right';
	import CoinsIcon from '@lucide/svelte/icons/coins';
	import LayersIcon from '@lucide/svelte/icons/layers';
	import Banner from '#lib/components/Banner.svelte';
	import Fold from '#lib/components/glance/Fold.svelte';
	import Row from '#lib/components/glance/Row.svelte';
	import { contextBlockView, sawView, summariesRow, worthALookRow } from '#lib/glance.js';
	import type { ContextStats, ContextUsage } from '@kemiri/protocol';

	/**
	 * The Info tab's Context block: how full the model's window is as a large percent and a bar, with the soft and the
	 * firm limit marked and named, how much room is left before the next summary, two rows for the summaries and for
	 * prompt cache misses worth a look, and, for the coordinator, "Summarise now" with optional instructions asked for
	 * in place. Drawn from `ConversationContext.usage`, which an older backend does not send; the panel leaves the block
	 * out then.
	 */
	let {
		usage,
		stats,
		canCompact = false,
		compacting = false,
		compactError,
		oncompact,
		now = Date.now(),
		usageHref
	}: {
		usage: ContextUsage;
		/** What the conversation has done, when the backend counts it: the week's chart and the summaries' story. */
		stats?: ContextStats;
		/** Only the coordinator's conversation can be summarised from the app. */
		canCompact?: boolean;
		/** A summary is running, from this screen's request or the server's usage. */
		compacting?: boolean;
		compactError?: string;
		oncompact?: (instructions?: string) => void | Promise<void>;
		now?: number;
		/** Where "Open in Usage" goes. */
		usageHref?: string;
	} = $props();

	const view = $derived(contextBlockView(usage));
	const summaries = $derived(summariesRow(usage, now, stats));
	const saw = $derived(sawView(stats?.activity?.contextOverTime, usage));
	const sawId = `glance-saw-${Math.random().toString(36).slice(2, 8)}`;
	const worth = $derived(worthALookRow(usage.cacheMisses));

	let formOpen = $state(false);
	let instructions = $state('');
	let sending = $state(false);
	let summariesOpen = $state(false);
	let worthOpen = $state(false);
	const busy = $derived(compacting || sending);

	// The bar draws itself in from empty on the first view, then follows the numbers.
	let drawn = $state(0);
	$effect(() => {
		const target = view.percent;
		const frame = requestAnimationFrame(() => requestAnimationFrame(() => (drawn = target)));
		return () => cancelAnimationFrame(frame);
	});

	let labelBox = $state(0);
	let labelWidths = $state<number[]>([]);

	/**
	 * Where each mark's label goes: the soft one ends before its tick, the firm one starts after its own, kept inside
	 * the bar. When a narrow panel would make two labels run into each other, the later one drops to a second line.
	 */
	const labelSpots = $derived.by(() => {
		const spots: { x: number; row: number }[] = [];
		view.marks.forEach((mark, index) => {
			const width = labelWidths[index] ?? 0;
			const tick = (mark.percent / 100) * labelBox;
			let x = tick + 6;
			if (mark.hard) {
				if (mark.percent > 78) x = labelBox - width;
			} else if (mark.percent >= 28 && index === 0) {
				x = tick - 6 - width;
			}
			x = Math.max(0, Math.min(x, Math.max(0, labelBox - width)));
			const before = spots[index - 1];
			const previousWidth = labelWidths[index - 1] ?? 0;
			const row = before !== undefined && x < before.x + previousWidth + 8 ? before.row + 1 : 0;
			spots.push({ x, row });
		});
		return spots;
	});
	const labelRows = $derived(Math.max(0, ...labelSpots.map((spot) => spot.row)) + 1);

	let field = $state<HTMLTextAreaElement>();
	function openForm(): void {
		formOpen = true;
		field?.focus({ preventScroll: true });
	}

	async function summarise(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const text = instructions.trim();
		formOpen = false;
		instructions = '';
		sending = true;
		try {
			await oncompact?.(text.length === 0 ? undefined : text);
		} finally {
			sending = false;
		}
	}

</script>

<section aria-label="Context" class="glance-context" class:busy data-glance-context>
	<div class="glance-head">
		<h3>Context</h3>
		{#if canCompact}
			<button
				type="button"
				class="glance-link"
				disabled={busy || formOpen}
				onclick={openForm}
				title="Replace earlier messages with a summary now"
			>
				Summarise now
			</button>
		{/if}
	</div>

	{#if view.measured}
		<div class="glance-big">
			<b>{view.percentLabel}</b>
			<span><strong>{view.tokens}</strong> of {view.window} tokens</span>
		</div>
		{#if saw}
			<div class="glance-saw">
				<svg viewBox="0 0 300 52" preserveAspectRatio="none" role="img" aria-label="How full the context was over the last week: it climbs, then drops at each summary.">
					<defs>
						<linearGradient id={sawId} x1="0" y1="0" x2="0" y2="1">
							<stop offset="0" stop-color="var(--accent-2)" stop-opacity="0.32" />
							<stop offset="1" stop-color="var(--accent-2)" stop-opacity="0" />
						</linearGradient>
					</defs>
					{#if saw.guide !== undefined}
						<line x1="0" x2="300" y1={saw.guide} y2={saw.guide} stroke="var(--chat-fg-subtle)" stroke-opacity="0.7" stroke-dasharray="2 4" vector-effect="non-scaling-stroke" />
					{/if}
					<path d={saw.area} fill="url(#{sawId})" />
					<path d={saw.line} fill="none" stroke="var(--accent-2)" stroke-width="1.5" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
				</svg>
				<em>{saw.label}</em>
			</div>
		{/if}
		<div
			role="meter"
			aria-label="Context used"
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={Math.round(view.percent)}
			aria-valuetext="{view.tokens} of {view.window} tokens ({view.percentLabel})"
			class="glance-meter"
		>
			<i class="glance-fill" style:width="{drawn}%"></i>
			{#each view.marks as mark (mark.label)}
				<i class="glance-tick" class:hard={mark.hard} style:left="{mark.percent}%"></i>
			{/each}
		</div>
		{#if view.marks.length > 0}
			<div class="glance-tl" aria-hidden="true" bind:clientWidth={labelBox} style:height="{labelRows * 1.3 + 0.2}em">
				{#each view.marks as mark, index (mark.label)}
					<span
						bind:clientWidth={labelWidths[index]}
						style:left="{labelSpots[index]?.x ?? 0}px"
						style:top="{(labelSpots[index]?.row ?? 0) * 1.3}em">{mark.label}</span
					>
				{/each}
			</div>
		{/if}
	{:else}
		<p class="glance-quiet">No model is set, so there is no context window to measure.</p>
	{/if}

	<p class="glance-note" role="status">
		{#if busy}
			<i class="glance-spin" aria-hidden="true"></i>Summarising earlier messages…
		{:else}
			{view.note}
		{/if}
	</p>

	<Fold open={formOpen}>
		<form class="glance-form" onsubmit={summarise}>
			<label>
				Earlier messages are replaced by a summary. What should it keep? (optional)
				<textarea
					bind:this={field}
					bind:value={instructions}
					rows="2"
					tabindex={formOpen ? 0 : -1}
					placeholder="Keep the deploy details and the open questions."
				></textarea>
			</label>
			<div>
				<button type="button" class="glance-quiet-button" onclick={() => (formOpen = false)}>Cancel</button>
				<button type="submit" class="glance-pill" disabled={busy}>Summarise</button>
			</div>
		</form>
	</Fold>

	{#if compactError}
		<div class="mt-2"><Banner tone="error">{compactError}</Banner></div>
	{/if}

	<div class="glance-rows">
		<Row icon={LayersIcon} label={summaries.label} value={summaries.value} name="summaries" labelWidth="7.2em" valueWrap bind:open={summariesOpen}>
			<p class="glance-expl">{summaries.more}</p>
		</Row>
		{#if worth}
			<Row
				icon={CoinsIcon}
				label={worth.label}
				value={worth.value}
				tone={worth.tone}
				name="worth-a-look"
				labelWidth="7.2em"
				valueWrap
				bind:open={worthOpen}
			>
				<p class="glance-expl">
					{worth.more}
					{#if worth.usageLink && usageHref}
						<br /><a class="glance-link" href={usageHref}>Open in Usage <ArrowUpRightIcon class="size-3.5" /></a>
					{/if}
				</p>
			</Row>
		{/if}
	</div>
</section>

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
	.glance-link {
		display: inline-flex;
		align-items: center;
		gap: 0.3125rem;
		border-radius: 0.375rem;
		color: var(--tone-primary);
		font-size: 0.8125rem;
		font-weight: 550;
		transition: opacity 0.2s;
	}
	.glance-link:hover {
		opacity: 0.75;
	}
	.glance-link:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.glance-link:focus-visible,
	.glance-pill:focus-visible,
	.glance-quiet-button:focus-visible,
	.glance-form textarea:focus-visible {
		outline: 2px solid var(--tone-ring);
		outline-offset: 2px;
	}
	.glance-big {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.625rem;
	}
	.glance-big b {
		font-size: 2.5rem;
		line-height: 1;
		font-weight: 680;
		letter-spacing: -0.03em;
		font-variant-numeric: tabular-nums;
	}
	.glance-big span {
		color: var(--chat-fg-muted);
		font-size: 0.8125rem;
	}
	.glance-big strong {
		color: var(--chat-fg);
		font-weight: 600;
	}
	.glance-saw {
		position: relative;
		height: 52px;
		margin-top: 0.75rem;
	}
	.glance-saw svg {
		display: block;
		width: 100%;
		height: 100%;
		overflow: visible;
	}
	.glance-saw em {
		position: absolute;
		top: -6px;
		right: 0;
		color: var(--chat-fg-muted);
		font-size: 0.75rem;
		font-style: normal;
	}
	.glance-meter {
		position: relative;
		height: 0.625rem;
		margin-top: 0.125rem;
		border-radius: 999px;
		background: var(--chat-surface-2);
	}
	.glance-fill {
		position: absolute;
		inset: 0 auto 0 0;
		border-radius: 999px;
		background: linear-gradient(90deg, var(--accent-2), color-mix(in oklab, var(--accent-2) 45%, var(--accent-3)));
		box-shadow: 0 0 14px color-mix(in oklab, var(--accent-2) 40%, transparent);
		transition:
			width 1.1s cubic-bezier(0.2, 0.7, 0.2, 1),
			filter 0.4s;
	}
	.busy .glance-fill {
		filter: saturate(0.5);
	}
	.glance-tick {
		position: absolute;
		top: -3px;
		bottom: -3px;
		width: 2px;
		border-radius: 2px;
		background: var(--chat-fg-subtle);
		transform: translateX(-1px);
	}
	.glance-tick.hard {
		background: var(--chat-fg);
		opacity: 0.7;
	}
	.glance-tl {
		position: relative;
		margin-top: 0.375rem;
		color: var(--chat-fg-muted);
		font-size: 0.75rem;
		white-space: nowrap;
	}
	.glance-tl span {
		position: absolute;
		top: 0;
	}
	.glance-note {
		display: flex;
		min-height: 1.5em;
		align-items: center;
		gap: 0.5rem;
		margin-top: 0.5rem;
		color: var(--chat-fg-muted);
		font-size: 0.8125rem;
	}
	.glance-quiet {
		color: var(--chat-fg-subtle);
		font-size: 0.8125rem;
	}
	.glance-spin {
		width: 0.95em;
		height: 0.95em;
		flex: none;
		border: 2px solid var(--chat-surface-2);
		border-top-color: var(--accent-2);
		border-radius: 50%;
		animation: glance-spin 1s linear infinite;
	}
	@keyframes glance-spin {
		to {
			transform: rotate(360deg);
		}
	}
	.glance-form {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 0.75rem 0 0.125rem;
	}
	.glance-form label {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		color: var(--chat-fg-muted);
		font-size: 0.8125rem;
	}
	.glance-form textarea {
		width: 100%;
		min-height: 3.4em;
		resize: vertical;
		border-radius: 0.625rem;
		background: var(--chat-surface);
		padding: 0.5rem 0.625rem;
		color: var(--chat-fg);
		font: inherit;
		font-size: 0.8125rem;
	}
	.glance-form > div {
		display: flex;
		justify-content: flex-end;
		gap: 1rem;
	}
	.glance-pill {
		border-radius: 999px;
		background: var(--tone-primary);
		padding: 0.375rem 0.875rem;
		color: var(--tone-primary-fg);
		font-size: 0.8125rem;
		font-weight: 600;
		transition: transform 0.15s;
	}
	.glance-pill:active {
		transform: scale(0.97);
	}
	.glance-pill:disabled {
		opacity: 0.5;
	}
	.glance-quiet-button {
		padding: 0.375rem 0.125rem;
		color: var(--chat-fg-muted);
		font-size: 0.8125rem;
	}
	.glance-rows {
		display: flex;
		flex-direction: column;
		margin-top: 0.875rem;
	}
	.glance-expl {
		max-width: 62ch;
		padding: 0.125rem 0 0.625rem 2.05em;
		color: var(--chat-fg-muted);
		font-size: 0.8125rem;
	}
	@media (prefers-reduced-motion: reduce) {
		.glance-fill,
		.glance-pill {
			transition: none;
		}
		.glance-spin {
			animation-duration: 3s;
		}
	}
</style>
