<script lang="ts">
	import { diffLines } from 'diff';
	import { columns, fmt, kinds, ordered, type Part } from '#lib/inspector.js';
	import { compareParts, type PartPair } from '#lib/inspector-changes.js';
	type Column = ReturnType<typeof columns>[number];
	let {
		parts,
		current,
		previous,
		open,
		read,
	}: {
		parts: Part[];
		current: Column;
		previous?: Column;
		open: (p: Part) => void;
		read: (p: Part) => Promise<string>;
	} = $props();
	const before = $derived(previous ? ordered(parts, previous.i) : []);
	const after = $derived(ordered(parts, current.i));
	const changes = $derived(compareParts(before, after, current.summary));
	const summary = $derived(current.summary ? after.find((p) => p.kind === 'summary') : undefined);
	const replaced = $derived(current.replaced ?? []);
	const entryCount = $derived(new Set(replaced.map((p) => p.entry)).size);
	const bytes = (list: Part[]) => list.reduce((sum, p) => sum + p.bytes, 0);
	const saved = $derived(bytes(replaced) - (summary?.bytes ?? 0));
	const max = $derived(Math.max(current.total, previous?.total ?? 0, 1));
	const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt(Math.abs(Math.round(n)))}`;
	const color = (p: Part) => kinds.find((k) => k[0] === p.kind)?.[2];
	let expanded = $state<number | null>(0);
	let pages = $state<Record<string, number>>({});
	const pageSize = 20;
	const cut = $derived(current.summary && summary && replaced.length);
	const groups = $derived([
		{ name: 'Added', list: changes.added, scale: current.scale },
		{ name: 'Removed', list: changes.removed, scale: previous?.scale ?? 0 },
	]);
	async function diff(pair: PartPair) {
		const [a, b] = await Promise.all([read(pair.before), read(pair.after)]);
		if (a === b) return [];
		const lines = diffLines(a, b, { timeout: 80, maxEditLength: 10000 });
		// In a huge rewrite the two original parts are still accessible in full.
		return lines
			?.filter((line) => line.added || line.removed)
			.map((line) => ({ added: line.added, value: line.value.replace(/\n$/, '') }));
	}
</script>

{#snippet rows(name: string, list: Part[], scale: number, entries = false)}
	{@const start = (pages[name] ?? 0) * pageSize}
	{#each list.slice(start, start + pageSize) as p}
		<button class="row" onclick={() => open(p)}>
			<i style:background={color(p)}></i>
			<span>{entries ? `Entry #${p.entry} · ` : ''}{p.label}</span>
			<small>{entries ? `${fmt(p.bytes)} B` : `≈ ${fmt(Math.round(p.bytes * scale))}`}</small> ›
		</button>
	{/each}
	{#if list.length > pageSize}
		<div class="pager">
			<button disabled={!start} onclick={() => (pages[name] = (pages[name] ?? 0) - 1)}>Previous</button>
			{start + 1}–{Math.min(start + pageSize, list.length)} of {list.length}
			<button disabled={start + pageSize >= list.length} onclick={() => (pages[name] = (pages[name] ?? 0) + 1)}>
				Next
			</button>
		</div>
	{/if}
{/snippet}

<section aria-label="Request changes">
	{#if previous}
		<div class="comparison">
			<div class="heading">
				<b>{current.summary ? 'Summary before' : 'Changes in'} #{current.i + 1}</b><strong>
					{signed(current.total - previous.total)} tokens
				</strong>
			</div>
			{#each [previous, current] as q}
				<div class="barrow">
					<span>#{q.i + 1} · {q.recordingId ? 'Exact' : 'Rebuilt'}</span>
					<div class="track" title="Cache line at {q.read.toLocaleString()} tokens">
						{#each q.shares as value, i}{#if value}<div
									style:background={kinds[i]?.[2]}
									style:width={`${(value / max) * 100}%`}
								></div>{/if}{/each}
						<div class="marker" style:left={`${(q.read / max) * 100}%`}></div>
					</div>
					<b>{fmt(q.total)}</b>
				</div>
			{/each}
			<div class="heading">
				<small>┆ Cache line　{fmt(previous.read)} → {fmt(current.read)}</small><small>
					{signed(current.read - previous.read)} cached
				</small>
			</div>
		</div>
	{:else}<p>This is the first request. Everything in it is new.</p>{/if}
	{#if cut && summary}
		<div class="summary">
			<div class="heading">
				<b>↘ {entryCount} {entryCount === 1 ? 'entry' : 'entries'} → one summary</b><strong>
					{fmt(Math.abs(saved))} B {saved >= 0 ? 'saved' : 'more'}
				</strong>
			</div>
			<p>{fmt(bytes(replaced))} B of history → {fmt(summary.bytes)} B of summary text</p>
			{#await read(summary)}<p>Loading summary…</p>{:then text}
				<pre>{text
						.replace(
							/^The conversation history before this point was compacted into the following summary:\s*<summary>\s*/,
							'',
						)
						.replace(/\s*<\/summary>\s*$/, '')}</pre>
			{:catch}<p>Summary text unavailable.</p>{/await}
			<button class="link" onclick={() => summary && open(summary)}>Open summary ›</button>
			<details><summary>Replaced entries · {entryCount}</summary>{@render rows('replaced', replaced, 0, true)}</details>
		</div>
	{/if}
	{#if previous && !cut}
		{#if changes.first}
			<p>
				First difference · part {changes.first.index + 1} ·
				<b>{changes.first.after?.label ?? changes.first.before?.label}</b>
			</p>
		{:else}<p>No change to the ordered parts.</p>{/if}
	{/if}
	{#if changes.changed.length}
		<h4>Changed · {changes.changed.length}</h4>
		{#each changes.changed as pair, i}
			<button class="row" aria-expanded={expanded === i} onclick={() => (expanded = expanded === i ? null : i)}>
				<i style:background={color(pair.after)}></i><span>{pair.after.label}</span>
				<small>
					≈ {fmt(Math.round(pair.before.bytes * (previous?.scale ?? 0)))} → {fmt(
						Math.round(pair.after.bytes * current.scale),
					)}
				</small>
				{expanded === i ? '▾' : '›'}
			</button>
			{#if expanded === i}
				{#if pair.retained}<p>The earlier copy is still in the prompt.</p>{/if}
				{#await diff(pair)}<p>Comparing text…</p>{:then lines}
					{#if lines?.length}<div class="diff">
							{#each lines as line}<pre class:added={line.added}>{line.added ? '+' : '−'} {line.value}</pre>{/each}
						</div>
					{:else}<p>
							{lines ? 'The visible text matches after masking.' : 'Open both parts to compare the full text.'}
						</p>{/if}
				{:catch}<p>Text unavailable.</p>{/await}
				<button class="link" onclick={() => open(pair.before)}>Before ›</button><button
					class="link"
					onclick={() => open(pair.after)}
				>
					After ›
				</button>
			{/if}
		{/each}
	{/if}
	{#if changes.moved.length}
		<h4>Moved · {changes.moved.length}</h4>
		{#each changes.moved as pair}<button class="row" onclick={() => open(pair.after)}>
				<i style:background={color(pair.after)}></i><span>{pair.after.label}</span><small>
					#{pair.oldIndex + 1} → #{pair.newIndex + 1}
				</small> ›
			</button>{/each}
	{/if}
	{#each groups as group}
		{#if group.list.length}
			<h4 class="heading">
				{group.name} · {group.list.length}<small>≈ {fmt(Math.round(bytes(group.list) * group.scale))} tokens</small>
			</h4>
			{@render rows(group.name, group.list, group.scale)}
		{/if}
	{/each}
	{#if previous}<p>Unchanged · {changes.unchanged} parts</p>{/if}
</section>

<style>
	section {
		font-size: 13px;
		font-variant-numeric: tabular-nums;
		overflow-wrap: anywhere;
		min-width: 0;
	}
	.heading,
	.row,
	.pager {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.heading {
		flex-wrap: wrap;
	}
	p,
	small,
	.pager {
		font-size: 12px;
		color: var(--muted);
	}
	p {
		margin: 8px 0;
	}
	.comparison,
	.summary {
		padding: 12px 14px;
		background: var(--chat-surface);
		border: 1px solid var(--rule);
		border-radius: 12px;
		margin: 10px 0;
	}
	.summary {
		border-left: 3px solid #d69744;
	}
	.barrow {
		display: grid;
		grid-template-columns: 94px minmax(0, 1fr) 52px;
		align-items: center;
		gap: 10px;
		font-size: 12px;
		margin: 11px 0;
	}
	.barrow b {
		text-align: right;
	}
	.track {
		height: 15px;
		display: flex;
		background: var(--chat-surface-2);
		position: relative;
	}
	.marker {
		border-left: 2px dashed var(--chat-fg);
		position: absolute;
		top: -3px;
		bottom: -3px;
		box-shadow: -1px 0 0 #ffffff80;
	}
	h4 {
		font-weight: 600;
		margin: 12px 0 2px;
	}
	.row {
		width: 100%;
		padding: 9px 5px;
		border-bottom: 1px solid var(--rule);
		text-align: left;
	}
	.row span {
		flex: 1;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.row i {
		width: 10px;
		height: 10px;
		border-radius: 3px;
	}
	button,
	summary {
		cursor: pointer;
	}
	button:hover {
		background: var(--hover);
	}
	button:disabled {
		opacity: 0.5;
	}
	.link,
	.pager button,
	summary {
		padding: 8px 8px 8px 0;
		color: var(--accent);
		font-weight: 500;
	}
	details {
		border-top: 1px solid var(--rule);
		margin-top: 4px;
	}
	.diff,
	.summary pre {
		max-height: 240px;
		overflow: auto;
		border-radius: 8px;
	}
	pre {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font-size: 12px;
		padding: 8px 10px;
		background: var(--chat-surface-2);
	}
	.diff pre {
		background: color-mix(in srgb, #d76852 14%, transparent);
	}
	.diff .added {
		background: color-mix(in srgb, #47b58a 16%, transparent);
	}
	@media (max-width: 700px) {
		.row,
		.link,
		summary {
			min-height: 44px;
		}
		.barrow {
			grid-template-columns: 86px minmax(0, 1fr) 45px;
		}
		.summary,
		.comparison {
			padding: 10px;
		}
	}
</style>
