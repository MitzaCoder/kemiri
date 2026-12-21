<script lang="ts">
	import InspectorItems from './InspectorItems.svelte';
	import InspectorChanges from './InspectorChanges.svelte';
	import InspectorScope from './InspectorScope.svelte';
	import InspectorWire from './InspectorWire.svelte';
	import { onMount } from 'svelte';
	import type { InspectorRequest, InspectorTimeline, InspectorResponse } from '@kemiri/protocol';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { inspectorHref } from '#lib/backends.js';
	import { columns, ordered, kinds, standing, fmt, pct, money, type Part } from '#lib/inspector.js';
	let {
		backend,
		back,
		target,
	}: { backend: BackendConnection; back: string; target: NonNullable<InspectorRequest['target']> } = $props();
	let data = $state.raw<InspectorTimeline>(),
		error = $state('');
	const project = $derived(backend.projects.find((p) => p.id === target.projectId));
	const current = $derived(data?.family.find((f) => f.workerId === target.workerId));
	const all = $derived(data ? columns(data) : []);
	let mode = $state<'parts' | 'changes' | 'wire'>('parts');
	let selected = $state(0),
		tab = $state('Make-up'),
		kind = $state(''),
		biggest = $state(false),
		detail = $state(false);
	const q = $derived(all[selected]);
	const totals = $derived(
		all.reduce(
			(acc, r) => ({
				tokens: acc.tokens + r.total,
				read: acc.read + r.read,
				miss: acc.miss + Number(!!r.miss),
				cost: acc.cost + (r.cost ?? 0),
				unknown: acc.unknown || r.cost === undefined,
				peak: Math.max(acc.peak, r.total),
			}),
			{ tokens: 0, read: 0, miss: 0, cost: 0, unknown: false, peak: 1 },
		),
	);
	const pageSize = 64;
	let start = $state(0),
		offset = $state(0);
	const chunk = $derived(all.slice(start, start + pageSize));
	const stack = $derived.by(() => {
		let end = 0;
		return ordered(data?.parts ?? [], selected).map((p) => {
			const tokens = p.bytes * q.scale;
			end += tokens;
			return { p, tokens, end, color: kinds.find((k) => k[0] === p.kind)?.[2] };
		});
	});
	const filtered = $derived.by(() => {
		const rows = stack.filter((row) => !kind || row.p.kind === kind);
		return biggest ? rows.sort((a, b) => b.tokens - a.tokens) : rows;
	});
	const boundary = $derived(q?.read ? stack.findIndex((row) => row.end >= q.read - 0.01) + 1 : 0);
	const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
	function choose(i: number) {
		selected = i;
		if (!all[i]?.recordingId && mode === 'wire') mode = 'parts';
		detail = true;
		kind = '';
		offset = 0;
		if (tab === 'Family') tab = 'Requests';
	}
	function move(by: number) {
		start += by;
		choose(start);
		detail = false;
	}
	onMount(async () => {
		try {
			data = (await backend.client.inspector({ target })).timeline;
			if (data?.outside) tab = 'Exchange';
			selected = Math.max(0, (data?.requests.length ?? 0) - 1);
			start = Math.floor(selected / pageSize) * pageSize;
		} catch (e) {
			error = String(e);
		}
	});
	let part = $state.raw<Part>(),
		content = $state<InspectorResponse['content']>(),
		partError = $state(''),
		copied = $state('');
	let sheet: HTMLDialogElement;
	async function read(p: Part, reveal = false) {
		const { content } = await backend.client.inspector({
			target: { ...target, part: { recordingId: p.recordingId, entry: p.entry, index: p.index, reveal } },
		});
		if (!content) throw new Error('Part not available');
		return content;
	}
	async function open(p: Part, reveal = false) {
		part = p;
		content = undefined;
		partError = '';
		copied = '';
		if (!sheet.open) sheet.showModal();
		try {
			const result = await read(p, reveal);
			if (part === p) content = result;
		} catch (e) {
			if (part === p) partError = String(e);
		}
	}
	async function copy() {
		if (content)
			try {
				await navigator.clipboard.writeText(content.text);
				copied = 'Copied';
			} catch {
				copied = 'Select text to copy';
			}
	}
	const carried = $derived.by(() => {
		if (!part) return 0;
		let sum = 0;
		for (const r of all.slice(part.from, part.until)) {
			if (r.cost === undefined) return undefined;
			sum += ((r.newCost + r.readCost) * part.bytes * r.scale) / (r.total || 1);
		}
		return sum;
	});
</script>

<div class="inspector">
	<header>
		<a href={back} aria-label="Back to conversation">←</a><b>Inspector</b><span>
			{project?.name} / {current?.title ?? target.threadId}
		</span>{#if data?.outside}<em>Outside agent</em>{:else if q && !['Project', 'Internal'].includes(tab)}<em>
				{q.recordingId ? 'Exact' : 'Rebuilt'}
			</em>{/if}
	</header>
	{#if data}
		{#if q && !['Project', 'Internal'].includes(tab)}
			<div class="facts">
				<div>Request #{selected + 1} sent<b>{q.prompt ? '' : '≈ '}{fmt(q.total)}</b>input tokens</div>
				<div>Standing prompt<b>≈ {fmt(q.standing)}</b>{pct(q.standing, q.total)} of this request</div>
				<div>
					Carried so far<b>{fmt(totals.tokens)}</b>{totals.unknown ? 'Partial · ' : ''}{money(totals.cost)} · {all.length}
					{all.length === 1 ? 'request' : 'requests'}
				</div>
				<div>Read from cache<b>{pct(totals.read, totals.tokens)}</b>{totals.miss} misses</div>
			</div>
			<section class="timeline">
				<div class="line">
					<b>Every request, by what it sent</b><span></span>
					{#if all.length > pageSize}<button disabled={!start} onclick={() => move(-pageSize)}>‹</button>{/if}#{start +
						1}–{start + chunk.length}
					{#if all.length > pageSize}<button
							disabled={start + chunk.length >= all.length}
							onclick={() => move(pageSize)}
						>
							›
						</button>{/if}
				</div>
				<div class="chart">
					{#each chunk as r}
						<button
							class="bar"
							class:rebuilt={!r.recordingId}
							aria-label="Request {r.i + 1}"
							aria-pressed={selected === r.i}
							title="#{r.i + 1} · {time(r.at)} · {fmt(r.total)} · {r.wake}"
							onclick={() => choose(r.i)}
						>
							<span class="flags">
								{r.summary ? '↘' : ''}{r.startWorker ? '⚑' : ''}{r.wake === 'worker_report' ? '⚐' : ''}{r.miss
									? '●'
									: ''}
							</span>
							{#each r.shares as value, i}{#if value}<i
										style:background={kinds[i][2]}
										style:height={`${(100 * value) / totals.peak}%`}
									></i>{/if}{/each}
						</button>
					{/each}
				</div>
				<div class="legend">↘ Summary　● Cache miss　⚑ Worker started　⚐ Report</div>
			</section>
		{/if}
		<nav>
			{#each [...(data.outside ? ['Exchange'] : ['Make-up', 'Requests', 'Items', 'Findings']), 'Internal', 'Project', 'Family'] as name}<button
					aria-pressed={tab === name}
					onclick={() => {
						tab = name;
						detail = false;
						kind = '';
						offset = 0;
					}}
				>
					{name}
				</button>{/each}
		</nav>
		{#if tab === 'Items' || tab === 'Findings'}
			<div class="ledger">
				<InspectorItems parts={data.parts} requests={all} {tab} {open} showItems={() => (tab = 'Items')} />
			</div>
		{:else if tab === 'Internal' || tab === 'Project' || tab === 'Exchange'}
			{#key tab}<InspectorScope {backend} {target} {tab} outside={data.outside} />{/key}
		{:else if tab === 'Family'}
			<div class="family">
				{#each data.family as member}
					<a
						class="line row"
						aria-current={current === member ? 'page' : undefined}
						href={inspectorHref(backend.id, target.projectId, member.threadId, member.workerId)}
					>
						<span>{member.workerId ?? 'Coordinator'} · <b>{member.title}</b></span>{member.taskId ?? ''}
						{current === member ? 'Here' : '→'}
					</a>
				{/each}
			</div>
		{:else if q}
			<div class="split" class:detail>
				<aside>
					{#if tab === 'Make-up'}
						{#each kinds as k, i}
							{#if i === 0 || i === standing.length}<div class="line sub">
									<span>{i === 0 ? 'Standing prompt' : 'History'}</span>≈ {fmt(
										i === 0 ? q.standing : q.total - q.standing,
									)}
								</div>{/if}
							{#if q.shares[i]}
								<button
									class="line row"
									aria-pressed={kind === k[0]}
									onclick={() => {
										mode = 'parts';
										kind = kind === k[0] ? '' : k[0];
										offset = 0;
										detail = true;
									}}
								>
									<i style:background={k[2]}></i><span>{k[1]}</span>{fmt(q.shares[i])}<small>
										{pct(q.shares[i], q.total)}
									</small>
								</button>
							{/if}
						{/each}
					{:else}
						{#each chunk as r}<button class="line row" aria-pressed={selected === r.i} onclick={() => choose(r.i)}>
								#{r.i + 1} <small>{time(r.at)}</small><span>
									{r.summary ? '↘ Summary' : r.wake.replaceAll('_', ' ')}
									{r.miss ? '●' : ''}
								</span>{fmt(r.total)}
							</button>{/each}
					{/if}
				</aside>
				<article>
					<div class="line">
						<button class="mobile" onclick={() => (detail = false)}>← {tab}</button><b>Request #{selected + 1}</b><span>
							{time(q.at)} · {q.wake.replaceAll('_', ' ')}
						</span>{money(q.cost)}
					</div>
					<p>
						{q.model} · {fmt(q.read)} cached · {fmt(q.write)} written · {fmt(q.output)} out {q.miss
							? `· ${fmt(q.miss)} missed (${q.reason})`
							: ''}
					</p>
					<p>
						{q.recordingId ? 'Recorded at send time.' : 'Rebuilt from stored messages, not the wire.'} ≈ Shares use text size
						scaled to input tokens.
					</p>
					<div class="line tools">
						<button aria-pressed={mode === 'parts'} onclick={() => (mode = 'parts')}>Parts</button>
						<button aria-pressed={mode === 'changes'} onclick={() => (mode = 'changes')}>Changes</button>
						{#if q.recordingId}<button aria-pressed={mode === 'wire'} onclick={() => (mode = 'wire')}>Wire</button>{/if}
						{#if mode === 'parts'}<span>{filtered.length}</span>
							{#if kind}<button
									onclick={() => {
										kind = '';
										offset = 0;
									}}
								>
									{kinds.find((k) => k[0] === kind)?.[1]} ×
								</button>{/if}
							<button
								aria-pressed={!biggest}
								onclick={() => {
									biggest = false;
									offset = 0;
								}}
							>
								In order
							</button><button
								aria-pressed={biggest}
								onclick={() => {
									biggest = true;
									offset = 0;
								}}
							>
								Biggest first
							</button>{/if}
					</div>
					{#if mode === 'changes'}
						{#key selected}<InspectorChanges
								parts={data.parts}
								current={q}
								previous={all[selected - 1]}
								{open}
								read={async (p) => (await read(p)).text}
							/>{/key}
					{:else if mode === 'wire' && q.recordingId}
						{#key q.recordingId}<InspectorWire {backend} {target} recordingId={q.recordingId} />{/key}
					{:else}
						{#if q.summary}<button class="summary-link" onclick={() => (mode = 'changes')}>
								↘ A summary landed before this request. See what it replaced ›
							</button>{/if}
						<div class="parts">
							<div class="column">
								{#each stack as row}<i style:background={row.color} style:flex={row.tokens}></i>{/each}
								<div style:top={pct(q.read, q.total)}></div>
							</div>
							<div class="rows">
								{#each filtered.slice(offset, offset + pageSize) as row, i}
									{#if !kind && !biggest && offset + i === boundary}<div class="water">
											Cache line · {fmt(q.read)} read above
										</div>{/if}
									<button class="line row" onclick={() => open(row.p)}>
										<i style:background={row.color}></i><span>{row.p.label}</span>≈ {fmt(row.tokens)} ›
									</button>
								{/each}
								{#if !kind && !biggest && boundary === stack.length && offset + pageSize >= stack.length}<div
										class="water"
									>
										Cache line · {fmt(q.read)} read above
									</div>{/if}
								{#if filtered.length > pageSize}<div class="line">
										<button disabled={!offset} onclick={() => (offset -= pageSize)}>Previous</button><span>
											{offset + 1}–{Math.min(filtered.length, offset + pageSize)}
										</span><button disabled={offset + pageSize >= filtered.length} onclick={() => (offset += pageSize)}>
											Next
										</button>
									</div>{/if}
							</div>
						</div>
					{/if}
				</article>
			</div>
		{:else}<p>No stored requests yet.</p>{/if}
	{:else}<p>{error || 'Rebuilding conversation…'}</p>{/if}
	<dialog
		bind:this={sheet}
		onclose={() => {
			part = undefined;
			content = undefined;
		}}
	>
		{#if part}
			<div class="line"><b>{part.label}</b><span></span><button onclick={() => sheet.close()}>Close ×</button></div>
			<p>
				Source · {part.source} #{part.entry} · {part.bytes.toLocaleString()} bytes of text in the {part.recordingId
					? 'recording'
					: 'project store'}
			</p>
			<p>
				{#if part.until === part.from}Stored before the summary, not yet sent.{:else}Sent {part.until - part.from}
					{part.until - part.from === 1 ? 'time' : 'times'} · #{part.from + 1}–{part.until} · ≈ {money(carried)} carried at
					API prices{/if}
			</p>
			{#if content}
				<div class="line tools">
					<span>{content.masked ? 'Likely secrets masked' : 'Stored text'}</span>{#if content.masked}<button
							onclick={() => part && open(part, true)}
						>
							Reveal
						</button>{/if}<button onclick={copy}>{copied || (content.masked ? 'Copy masked' : 'Copy text')}</button>
				</div>
				<pre>{content.text}</pre>
			{:else}<p>{partError || 'Loading…'}</p>{/if}
		{/if}
	</dialog>
</div>

<style>
	.inspector {
		font-size: 13px;
		font-variant-numeric: tabular-nums;
		width: 100%;
		height: 100%;
		overflow: auto;
		background: var(--chat-bg);
		color: var(--chat-fg);
		--columns: minmax(0, 1fr) minmax(76px, 15%) repeat(2, minmax(48px, 12%));
		--rule: var(--chat-border);
		--muted: var(--chat-fg-muted);
		--accent: light-dark(#275d86, #8acdf5);
		--hover: color-mix(in srgb, var(--accent) 12%, transparent);
		padding: 12px clamp(12px, 3vw, 48px) 32px;
	}
	header,
	.line,
	nav {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	header {
		font-size: 16px;
		padding: 8px 0 18px;
	}
	span {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	em {
		border: 1px solid var(--rule);
		padding: 3px 10px;
		border-radius: 20px;
		font-style: normal;
		font-size: 12px;
	}
	button,
	a {
		text-align: left;
		cursor: pointer;
		border-radius: 6px;
		padding: 6px 9px;
	}
	button:hover,
	a:hover,
	[aria-pressed='true'],
	[aria-current] {
		background: var(--hover);
		color: var(--accent);
	}
	button:disabled {
		opacity: 0.45;
	}
	small,
	p,
	.sub,
	.facts,
	.legend {
		color: var(--muted);
		font-size: 12px;
	}
	small {
		min-width: 36px;
		text-align: right;
	}
	p {
		margin: 6px 0;
		overflow-wrap: anywhere;
	}
	.facts {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		background: var(--chat-surface);
		border: 1px solid var(--rule);
		border-radius: 14px;
		padding: 14px 0;
	}
	.facts div {
		padding: 0 16px;
	}
	.facts div + div {
		border-left: 1px solid var(--rule);
	}
	.facts b {
		display: block;
		color: var(--chat-fg);
		font-size: 22px;
	}
	.timeline {
		margin: 18px 0;
	}
	.chart {
		display: flex;
		height: 136px;
		padding-top: 24px;
		border-bottom: 1px solid var(--rule);
		gap: 2px;
	}
	.bar {
		position: relative;
		display: flex;
		flex-direction: column-reverse;
		flex: 1;
		min-width: 0;
		max-width: 60px;
		padding: 0;
		border-radius: 0;
	}
	.bar[aria-pressed='true'] {
		outline: 2px solid var(--accent);
	}
	.bar.rebuilt:after {
		content: '';
		position: absolute;
		inset: 0;
		background: repeating-linear-gradient(130deg, transparent 0 4px, #ffffff25 4px 5px);
	}
	.flags {
		position: absolute;
		bottom: 100%;
		left: 50%;
		transform: translateX(-50%);
		color: var(--chat-warning);
	}
	.legend {
		padding-top: 7px;
	}
	.ledger {
		container: ledger / inline-size;
	}
	nav {
		gap: 2px;
		flex-wrap: wrap;
		border-bottom: 1px solid var(--rule);
		margin-bottom: 14px;
	}
	nav button {
		padding: 10px clamp(4px, 1vw, 12px);
		font-weight: 600;
		border-radius: 0;
	}
	nav [aria-pressed='true'] {
		border-bottom: 2px solid currentColor;
		background: none;
	}
	.split {
		display: grid;
		grid-template-columns: minmax(255px, 31%) minmax(0, 1fr);
		gap: 20px;
	}
	aside {
		border-right: 1px solid var(--rule);
		padding-right: 16px;
	}
	.sub {
		padding: 10px 8px;
		font-weight: 600;
	}
	.row {
		width: 100%;
		padding: 9px 8px;
		border-bottom: 1px solid var(--rule);
	}
	.row i {
		width: 10px;
		height: 10px;
		border-radius: 3px;
	}
	.summary-link {
		display: block;
		color: var(--accent);
		background: var(--hover);
		margin: 8px 0;
		width: 100%;
	}
	.tools {
		margin: 12px 0;
		flex-wrap: wrap;
		font-size: 12px;
	}
	.tools button {
		background: var(--chat-surface-2);
	}
	.tools [aria-pressed='true'] {
		background: var(--hover);
	}
	.parts {
		display: flex;
		gap: 14px;
	}
	.rows {
		flex: 1;
		min-width: 0;
	}
	.column {
		display: flex;
		flex-direction: column;
		position: sticky;
		top: 15px;
		height: clamp(150px, 33vh, 410px);
		width: 32px;
	}
	.column div {
		position: absolute;
		inset-inline: -5px;
		border-top: 2px dashed var(--accent);
	}
	.water {
		border-top: 1px dashed var(--accent);
		color: var(--accent);
		font-size: 12px;
		padding: 5px 8px;
	}
	.mobile {
		display: none;
	}
	dialog {
		margin: auto 0 auto auto;
		width: min(620px, 100%);
		height: 100%;
		max-height: 100%;
		max-width: 100%;
		padding: 24px 18px;
		background: var(--chat-surface);
		color: var(--chat-fg);
		overflow-wrap: anywhere;
	}
	dialog::backdrop {
		background: #12192866;
	}
	pre {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		padding: 16px;
		background: var(--chat-surface-2);
		border-radius: 10px;
		font-size: 12px;
	}
	@media (max-width: 700px) {
		nav {
			justify-content: space-between;
			flex-wrap: wrap;
		}
		nav button {
			padding: 10px 3px;
			font-size: 12px;
		}
		.facts {
			grid-template-columns: 1fr 1fr;
			gap: 8px 0;
			padding: 8px 0;
		}
		.facts div {
			padding: 0 10px;
		}
		.facts b {
			font-size: 17px;
		}
		.chart {
			height: 104px;
			gap: 1px;
		}
		.split {
			display: block;
		}
		aside {
			border: none;
			padding: 0;
		}
		.split:not(.detail) article,
		.detail aside {
			display: none;
		}
		.mobile {
			display: block;
		}
		.line {
			gap: 6px;
		}
		.legend {
			font-size: 10px;
		}
		.column {
			width: 20px;
		}
		.row {
			min-height: 44px;
		}
		.tools {
			gap: 3px;
		}
		.tools button {
			padding: 8px 5px;
		}
		header {
			font-size: 14px;
			padding: 0 0 10px;
		}
	}
</style>
