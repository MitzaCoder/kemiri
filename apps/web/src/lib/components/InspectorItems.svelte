<script lang="ts">
	import { fmt, kinds, money, type Part, type columns } from '#lib/inspector.js';
	import { inventory, findings, sortItems, type Item, type Finding } from '#lib/inspector-items.js';
	let {
		parts,
		requests,
		open,
		tab,
		showItems,
	}: {
		parts: Part[];
		requests: ReturnType<typeof columns>;
		open: (p: Part) => void;
		tab: string;
		showItems: () => void;
	} = $props();
	const items = $derived(inventory(parts, requests));
	const hints = $derived(findings(items, requests));
	const headers = {
		name: 'Part',
		kind: 'Kind',
		size: 'Size',
		sent: 'Sent',
		carried: 'Carried',
		cost: 'Cost',
		first: 'First',
		last: 'Last',
		repeats: 'Repeats',
	};
	type Sort = keyof typeof headers;
	const keys = Object.keys(headers) as Sort[];
	let key = $state<Sort>('carried'),
		descending = $state(true),
		kind = $state(''),
		query = $state(''),
		repeated = $state(false),
		page = $state(0),
		source = $state.raw<Finding>();
	const pageSize = 50;
	const results = $derived(
		sortItems(
			(source?.items ?? items).filter(
				(i) =>
					(!kind || i.part.kind === kind) &&
					(!repeated || i.repeats > 1) &&
					i.name.toLowerCase().includes(query.trim().toLowerCase()),
			),
			key,
			descending,
		),
	);
	function sort(k: Sort) {
		descending = k === key ? !descending : k !== 'name' && k !== 'kind';
		key = k;
		page = 0;
	}
	function filter(f?: Finding) {
		source = f;
		page = 0;
		query = '';
		kind = '';
		repeated = false;
		showItems();
	}
	const start = $derived(page * pageSize);
	const color = (i: Item) => kinds.find((k) => k[0] === i.part.kind)?.[2];
</script>

{#if tab === 'Findings'}
	<p>Across {requests.length} requests · Sizes are estimates. Open the source to check each hint.</p>
	<div class="cards">
		{#each hints as hint}
			<section style:border-left-color={color(hint.items[0])}>
				<h3>{hint.title}</h3>
				<p>{hint.detail}</p>
				{#if hint.items.length === 1}<button onclick={() => open(hint.items[0].part)}>
						Open {hint.items[0].name} ›
					</button>
				{:else}<button onclick={() => filter(hint)}>Show {hint.items.length} parts ›</button>{/if}
			</section>
		{:else}<p>No findings in these requests.</p>{/each}
	</div>
{:else}
	{#if source}<div class="source"><b>{source.title}</b><button onclick={() => filter()}>All items ×</button></div>{/if}
	<div class="filters">
		<input
			type="search"
			aria-label="Filter by part name"
			placeholder="Filter by part name"
			bind:value={query}
			oninput={() => (page = 0)}
		/>
		<select aria-label="Filter by kind" bind:value={kind} onchange={() => (page = 0)}>
			<option value="">All kinds</option>{#each kinds as k}<option value={k[0]}>{k[1]}</option>{/each}
		</select>
		<button
			aria-pressed={repeated}
			onclick={() => {
				repeated = !repeated;
				page = 0;
			}}
		>
			Repeats only
		</button>
		<select
			class="mobile"
			aria-label="Sort items"
			bind:value={key}
			onchange={() => {
				descending = key !== 'name' && key !== 'kind';
				page = 0;
			}}
		>
			{#each keys as k}<option value={k}>{headers[k]}</option>{/each}
		</select>
		<button class="mobile" aria-label="Reverse order" onclick={() => sort(key)}>{descending ? '↓' : '↑'}</button>
		<span>{results.length} {results.length === 1 ? 'part' : 'parts'}</span>
	</div>
	<p>≈ Tokens per send and in total · Cost at API prices · Repeats show peak copies in one request.</p>
	<table aria-label="Conversation items">
		<thead>
			<tr>
				{#each keys as k}<th aria-sort={k === key ? (descending ? 'descending' : 'ascending') : 'none'}>
						<button onclick={() => sort(k)}>{headers[k]}{key === k ? (descending ? ' ↓' : ' ↑') : ''}</button>
					</th>{/each}
			</tr>
		</thead>
		<tbody>
			{#each results.slice(start, start + pageSize) as item}
				<tr>
					<td>
						<button class="part" title={item.name} onclick={() => open(item.part)}>
							<i style:background={color(item)}></i><span>{item.name}</span>
						</button>
					</td>
					<td>{item.kind}</td><td><span class="mobile">Size&nbsp;</span>{fmt(item.size)}</td><td>
						<span class="mobile">Sent&nbsp;</span>{item.sent}
					</td>
					<td><span class="mobile">Carried&nbsp;</span><b>{fmt(item.carried)}</b></td><td>{money(item.cost)}</td>
					<td>#{item.first}</td><td><span class="mobile">–</span>#{item.last}</td><td>
						{item.repeats > 1 ? `×${item.repeats}` : '—'}
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
	{#if !results.length}<p>No matching parts.</p>{/if}
	{#if results.length > pageSize}<div class="pager">
			<button disabled={!page} onclick={() => page--}>Previous</button>{start + 1}–{Math.min(
				results.length,
				start + pageSize,
			)} of {results.length}<button disabled={start + pageSize >= results.length} onclick={() => page++}>Next</button>
		</div>{/if}
	<p>
		Each row covers one continuous stored range. Moving a part or switching recording on or off can start another row.
	</p>
{/if}

<style>
	p {
		font-size: 12px;
		color: var(--muted);
		margin: 10px 0;
		line-height: 1.55;
	}
	.cards {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(345px, 100%), 1fr));
		gap: 12px;
	}
	section {
		background: var(--chat-surface);
		border: 1px solid var(--rule);
		border-left-width: 3px;
		border-radius: 12px;
		padding: 14px 16px;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		overflow-wrap: anywhere;
		line-height: 1.45;
	}
	h3 {
		font-size: 14px;
		font-weight: 600;
	}
	section button {
		margin-top: auto;
		text-align: left;
		overflow-wrap: anywhere;
		max-width: 100%;
	}
	.source,
	.filters,
	.pager {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}
	.source {
		margin-bottom: 10px;
		justify-content: space-between;
	}
	.pager {
		justify-content: center;
		margin: 10px;
	}
	button,
	select,
	input {
		font: inherit;
		cursor: pointer;
		border-radius: 8px;
		padding: 7px 10px;
		color: var(--accent);
		background: var(--chat-surface-2);
	}
	button:hover,
	button[aria-pressed='true'],
	tr:hover {
		background: var(--hover);
	}
	button[aria-pressed='true'] {
		box-shadow: inset 0 0 0 1px var(--accent);
	}
	button:disabled {
		opacity: 0.5;
	}
	input,
	select {
		min-width: 0;
		color: inherit;
		background: var(--chat-surface);
		border: 1px solid var(--rule);
	}
	input {
		cursor: text;
	}
	.filters span {
		margin-left: auto;
		color: var(--muted);
		font-size: 12px;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		white-space: nowrap;
		font-size: 12px;
		text-align: right;
	}
	th {
		position: sticky;
		top: 0;
		background: var(--chat-bg);
		z-index: 1;
	}
	th,
	td {
		border-bottom: 1px solid var(--rule);
		padding: 0 6px;
	}
	th button,
	.part {
		background: none;
		color: inherit;
		font-weight: 600;
		padding: 10px 0;
	}
	th button {
		width: 100%;
		text-align: inherit;
	}
	th:not([aria-sort='none']) button {
		color: var(--accent);
	}
	:is(th, td):nth-child(-n + 2) {
		text-align: left;
	}
	td:first-child {
		width: 29%;
		max-width: 0;
	}
	td:nth-child(2),
	td:nth-child(6) {
		color: var(--muted);
	}
	.part {
		display: flex;
		gap: 8px;
		align-items: center;
		width: 100%;
		color: var(--accent);
		font-size: 13px;
	}
	.part span {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	i {
		width: 9px;
		height: 9px;
		flex-shrink: 0;
		border-radius: 3px;
	}
	.mobile {
		display: none;
	}
	@container ledger (max-width:780px) {
		.mobile {
			display: inline;
		}
		.filters input,
		.filters select:not(.mobile) {
			flex: 1 1 43%;
			width: 43%;
		}
		.filters {
			gap: 5px;
			font-size: 12px;
		}
		button,
		select,
		input {
			min-height: 40px;
			padding: 6px 8px;
		}
		table,
		tbody {
			display: block;
		}
		thead {
			display: none;
		}
		tr {
			display: flex;
			flex-wrap: wrap;
			align-items: center;
			gap: 3px 7px;
			border-bottom: 1px solid var(--rule);
			padding: 6px 0 10px;
			font-size: 11px;
		}
		td {
			padding: 0;
			border: 0;
		}
		td:first-child {
			flex: 1 1 44%;
			width: auto;
			min-width: 0;
			max-width: none;
			order: -4;
		}
		td:nth-child(2) {
			order: -3;
		}
		td:nth-child(6) {
			order: -2;
		}
		td:last-child {
			order: -1;
			color: var(--accent);
			font-weight: 600;
		}
		tr:before {
			content: '';
			flex-basis: 100%;
		}
		td:nth-child(7) {
			margin-left: auto;
		}
		td:nth-child(8) {
			margin-left: -7px;
		}
		td .mobile {
			color: var(--muted);
		}
	}
</style>
