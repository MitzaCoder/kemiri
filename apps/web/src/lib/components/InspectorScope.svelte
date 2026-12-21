<script lang="ts">
	import { onMount } from 'svelte';
	import type { InspectorRequest, InspectorResponse, InspectorTimeline } from '@kemiri/protocol';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { kinds } from '#lib/inspector.js';
	import InspectorDisclosure from './InspectorDisclosure.svelte';
	import InspectorWire from './InspectorWire.svelte';
	type Target = NonNullable<InspectorRequest['target']>;
	type Scope = NonNullable<Target['internal']>;
	type Reference = { index: number; recordingId?: number; entry?: number };
	let {
		backend,
		target,
		tab,
		outside,
	}: { backend: BackendConnection; target: Target; tab: string; outside?: InspectorTimeline['outside'] } = $props();
	let scope = $state<Scope>('conversation');
	let result = $state.raw<InspectorResponse>();
	let error = $state('');
	let selected = $state(0);
	const calls = $derived(result?.internal?.toReversed() ?? []);
	const call = $derived(calls[selected]);
	const project = $derived(result?.standing);
	const purposes: Record<string, string> = {
		compaction: 'Conversation summary',
		memory_extraction: 'Memory extraction',
		memory_maintenance: 'Memory cleanup',
		report_audit: 'Report audit',
		task_watcher: 'Live news watcher',
	};
	const scopes: Scope[] = ['conversation', 'project', 'computer'];

	const bytes = (n: number) => `${n.toLocaleString()} B`;
	const date = (n: number) =>
		new Date(n).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
	let generation = 0;
	let filter = $state('');
	async function load(next: Scope) {
		const id = ++generation;
		scope = next;
		error = '';
		result = undefined;
		try {
			const response = await backend.client.inspector({
				target: { ...target, ...(tab === 'Project' ? { standing: true } : { internal: scope }) },
			});
			if (id !== generation) return;
			selected = 0;
			result = response;
		} catch (e) {
			if (id === generation) error = String(e);
		}
	}
	onMount(() => {
		if (tab !== 'Exchange') void load('conversation');
	});
	async function read(ref: Reference, source: Target) {
		const { entry, recordingId, index } = ref;
		return (
			await backend.client.inspector({
				target: { ...source, part: { entry: entry ?? recordingId!, recordingId, index, reveal: false } },
			})
		).content;
	}
</script>

{#snippet part(ref: Reference, source: Target, title: string, size: number, kind: string, counts?: number[])}
	<InspectorDisclosure {title} {size} {kind} {counts}>
		{#await read(ref, source)}Loading…{:then content}
			{#if content?.masked}<small>Likely secrets masked</small>{/if}
			<pre>{content?.text}</pre>
		{:catch e}<p role="alert">{String(e)}</p>{/await}
	</InspectorDisclosure>
{/snippet}

{#if tab === 'Exchange'}
	<h2>Exchange with the outside agent</h2>
	<p class="notice">
		Only what Kemiri sent and received is visible. The agent keeps its own history, tools and model requests. These are
		stored messages, not a reconstruction of its prompt.
	</p>
	{#each outside ?? [] as p}
		{@render part(
			p,
			target,
			p.kind === 'reply'
				? 'Received · Reply'
				: p.kind === 'owner' || p.kind === 'harness'
					? 'Sent · Message'
					: p.label === 'instructions' ? 'Worker instructions' : `Instructions · ${p.label}`,
			p.bytes,
			p.kind,
		)}
	{:else}<p>No messages stored yet.</p>{/each}
{:else}
	{#if tab === 'Internal'}
		<h2>Internal requests</h2>
		<div class="switches">
			{#each scopes as name}<button aria-pressed={scope === name} onclick={() => load(name)}>This {name}</button>{/each}
		</div>
		<p>
			{scope === 'project'
				? 'Board audits and project memory cleanup serve the whole project.'
				: scope === 'computer'
					? 'Global memory cleanup serves all projects on this computer.'
					: 'Summaries, memory extraction and live news for this conversation.'}
		</p>
	{/if}
	{#if error}<p role="alert">{error}</p>
	{:else if !result}<p>Loading…</p>
	{:else if project}
		<h2>Project standing prompt</h2>
		<p>
			{project.coordinator.toLocaleString()} coordinator requests · {project.worker.toLocaleString()} worker requests
		</p>
		<p>
			Each row counts recorded requests carrying the same text. Versions appear separately, largest total bytes first.
		</p>
		<label>
			Show <select bind:value={filter}>
				<option value="">All parts</option>{#each kinds.slice(0, 5) as k}<option value={k[0]}>{k[1]}</option>{/each}
			</select>
		</label>
		<div class="counts headings"><span>Part</span><span>Size</span><span>Coord.</span><span>Worker</span></div>
		{#each project.parts.filter((p) => !filter || p.kind === filter) as p (`${p.recordingId}:${p.index}`)}
			{@render part(
				p,
				{ projectId: target.projectId, threadId: p.threadId, workerId: p.workerId },
				p.label === 'memory_index' ? 'Memory index' : p.label,
				p.bytes,
				p.kind,
				[p.coordinator, p.worker],
			)}
		{:else}<p>No matching parts in recorded requests.</p>{/each}
	{:else if call}
		<div class="internal">
			<aside>
				{#each calls as item, i}<button aria-pressed={selected === i} onclick={() => (selected = i)}>
						{purposes[item.purpose] ?? item.purpose}<small>{date(item.at)} · {item.model}</small>
					</button>{/each}
			</aside>
			{#key call}<article>
					<h3>{purposes[call.purpose] ?? call.purpose}</h3>
					<p>{date(call.at)} · {call.model} · {bytes(call.parts.reduce((n, p) => n + p.bytes, 0))}</p>
					{#each call.parts as p}
						{@render part(
							{ ...p, recordingId: call.recordingId },
							{ ...target, internal: scope },
							p.kind === 'harness' ? 'Prompt' : p.label,
							p.bytes,
							p.kind,
						)}
					{/each}
					{#if call.wire}<InspectorDisclosure title="Wire · Provider body">
							<InspectorWire {backend} target={{ ...target, internal: scope }} recordingId={call.recordingId} />
						</InspectorDisclosure>{:else}<p>Prompt only. No provider body was available.</p>{/if}
				</article>{/key}
		</div>
	{:else}<p>No internal requests recorded for this {scope}.</p>{/if}
{/if}

<style>
	h2,
	h3 {
		font-weight: 600;
		font-size: 17px;
		margin: 12px 0 6px;
	}
	h3 {
		margin-top: 0;
		font-size: 15px;
	}
	p,
	small,
	.headings {
		color: var(--muted);
	}
	p {
		margin: 6px 0 14px;
		max-width: 76ch;
	}
	small {
		font-size: 12px;
		display: block;
	}
	.notice {
		padding: 12px;
		background: var(--hover);
		color: inherit;
		border-left: 3px solid var(--accent);
	}
	.switches,
	aside {
		display: flex;
		gap: 4px;
		overflow: auto;
	}
	aside {
		flex-direction: column;
		max-height: 65vh;
	}
	button,
	select {
		padding: 8px;
		border: 1px solid var(--rule);
		border-radius: 7px;
		cursor: pointer;
		text-align: left;
		background: var(--chat-bg);
		color: inherit;
	}
	button[aria-pressed='true'],
	button:hover {
		color: var(--accent);
		background: var(--hover);
	}
	.internal {
		display: grid;
		grid-template-columns: minmax(200px, 24%) minmax(0, 1fr);
		gap: 20px;
	}
	pre {
		padding: 12px;
		background: var(--hover);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		max-height: 50vh;
		overflow: auto;
	}
	.counts {
		display: grid;
		align-items: center;
		gap: 6px;
		grid-template-columns: var(--columns);
		text-align: right;
		padding: 12px 6px 12px 16px;
		font-size: 12px;
	}
	.counts span:first-child {
		text-align: left;
	}
	@media (max-width: 680px) {
		.internal {
			display: block;
		}
		aside {
			flex-direction: row;
			margin-bottom: 16px;
		}
		aside button {
			white-space: nowrap;
		}
		.switches button {
			padding: 7px 5px;
		}
	}
</style>
