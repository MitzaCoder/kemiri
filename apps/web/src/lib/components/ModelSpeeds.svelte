<script lang="ts">
	import type { ContextActivity } from '@kemiri/protocol';
	type Models = NonNullable<ContextActivity['modelSpeeds']>;
	type Metric = 'generation' | 'prompt' | 'latencyMs';
	let { models }: { models: Models } = $props();
	const key = (item: Models[number]) => JSON.stringify([item.provider, item.model]);
	let selected = $state('');
	let days = $state(7);
	const model = $derived(models.find(m => key(m) === selected) ?? models[0]);
	const range = $derived(model?.ranges.find(r => r.days === days));
	const format = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 1 });
</script>

{#snippet chart(metric: Metric, label: string, count: number)}
	{#if range}
		{@const unit = metric === 'latencyMs' ? 'ms' : 'tok/s'}
		{@const peak = Math.max(...range.buckets.map(b => b[metric] ?? 0))}
		<div class="row"><span>{label}</span><strong>{range[metric] === null ? '—' : `${format(range[metric])} ${unit} · n=${count}`}</strong></div>
		{#if peak > 0}
			<div class="bars" role="img" aria-label={`${label}, peak ${format(peak)} ${unit}`}>
				{#each range.buckets as bucket, i}
					{@const rate = bucket[metric]}
					{@const ago = range.buckets.length - i}
					<i class:pale={metric === 'latencyMs' && bucket.latencySource !== 'fit'} style:height="{100 * (rate ?? 0) / peak}%" title="{ago}–{ago - 1} {days === 1 ? 'h' : 'd'} ago: {rate === null ? '—' : `${format(rate)} ${unit}`}" ></i>
				{/each}
			</div>
			<small>0 – {format(peak)} {unit}</small>
		{:else if range[metric] !== null}<small>No bucket estimates</small>{/if}
	{/if}
{/snippet}

<section aria-label="Model speeds">
	<div class="row"><h3>Model speeds</h3>This project</div>
	{#if model && range}
		<select aria-label="Provider and model" value={key(model)} onchange={e => selected = e.currentTarget.value}>
			{#each models as item}<option value={key(item)}>{item.provider} / {item.model}</option>{/each}
		</select>
		<div class="ranges">
			{#each model.ranges as r}<button type="button" aria-pressed={days === r.days} onclick={() => days = r.days}>{r.days === 1 ? '24 h' : `${r.days} d`}</button>{/each}
		</div>
		{#if range.latencyMs !== null}
			{@render chart('generation', 'Generation', range.generationSamples)}
			{@render chart('prompt', 'Prompt · estimate', range.promptSamples)}
			{#if range.unavailable}<small>{range.unavailable}</small>{/if}
			{@render chart('latencyMs', range.latencySource === 'fit' ? 'Latency · intercept' : range.latencySource === 'small' ? 'Latency · ≤512 tokens' : 'First token · all sizes', range.latencySamples)}
			<div class="row"><span>{days === 1 ? '24 h' : `${days} d`} ago</span>{days === 1 ? 'Hourly' : 'Daily'}<span>Now</span></div>
			<p>Generation: median, ≥32 output tokens and ≥50 ms. Prompt and latency: fitted from time to first token, including queue and network. Pale bars: median first token instead. Gaps: no estimate.</p>
		{:else}<p>No timed requests in this range</p>{/if}
	{:else}<p>Waiting for timed requests</p>{/if}
</section>

<style>
	section { display: grid; grid-template-columns: minmax(0, 1fr); gap: .45rem; color: var(--chat-fg-muted); font-size: .8rem; font-variant-numeric: tabular-nums; }
	.row, .ranges { display: flex; align-items: center; gap: .45rem; flex-wrap: wrap; }
	.row { justify-content: space-between; }
	h3, strong { font-weight: 600; }
	strong { color: var(--chat-fg); }
	select, button { background: var(--chat-surface); color: var(--chat-fg); border-radius: .6rem; padding: .45rem .8rem; cursor: pointer; }
	button[aria-pressed=true] { box-shadow: inset 0 0 0 1px var(--tone-primary); }
	.bars { display: flex; gap: 2px; align-items: end; height: 2.4rem; }
	i { flex: 1; background: var(--tone-primary); border-radius: 2px; opacity: .8; }
	.pale { opacity: .32; }
	small { font-size: .72rem; }
</style>
