<script lang="ts">
	import { isQuietReply, stripQuietMarker, visibleReplyText } from '#lib/chat/clean-transcript.js';
	import type { Snippet } from 'svelte';
	import ActivityDisclosure from './ActivityDisclosure.svelte';
	import BookmarkCheck from '@lucide/svelte/icons/bookmark-check';
	import CircleStopIcon from '@lucide/svelte/icons/circle-stop';
	import CoinsIcon from '@lucide/svelte/icons/coins';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import AgentMascot from '#lib/components/AgentMascot.svelte';
	import type { AgentMotion } from '#lib/agent-activity.js';
	import { clockTime, compactNumber, duration, fullTime } from '#lib/chat/time.js';
	import { cacheMissDetail, cacheMissLine, turnUsageTitle } from '#lib/chat/cache.js';
	import { groupTurnParts, type TurnPart, type TurnUsage } from '#lib/transcript.js';
	import type { AdminRequest, CodeContextAnchor, CacheMiss, MemoryScope, WorkerSummary } from '@kemiri/protocol';
	import type { ThreadCards } from '#lib/threads.js';
	import CallCard from './CallCard.svelte';
	import CodingCalls from './CodingCalls.svelte';
	import TurnNotice from './TurnNotice.svelte';
	import StepsRow from './StepsRow.svelte';
	import ThinkingBlock from './ThinkingBlock.svelte';

	/**
	 * Everything the coordinator did between two user messages, under one orb:
	 * thinking, its answer, tool calls, and how it ended.
	 */
	let {
		clean = false, adminCard, prior, priorTarget, priorSteps = 0,
		parts, answerHref, codeAnchors = [],
		streaming = false,
		motion,
		cwd,
		workers = [],
		workerHref,
		scheduleName,
		workerTitlesBefore,
		onopentopic,
		onopenboard,
		threadCards,
		timestamp,
		ended,
		model,
		usage,
		cacheMisses = []
	}: {
		clean?: boolean;
		adminCard?: Snippet<[AdminRequest]>;
		prior?: Snippet;
		priorTarget?: string;
		priorSteps?: number;
		parts: readonly TurnPart[];
        codeAnchors?: readonly CodeContextAnchor[];
		answerHref?: (id: string) => string;
		streaming?: boolean;
		motion?: AgentMotion;
		/** The project directory, to shorten paths in tool cards. */
		cwd?: string;
		/** The project's workers, so a `worker_*` call shows the worker it acted on. */
		workers?: readonly WorkerSummary[];
		workerHref?: (worker: WorkerSummary) => string;
		/** The title of the schedule behind a worker, for workers a schedule started. */
		scheduleName?: (scheduleId: string) => string | undefined;
		/** Each retitling `worker_send`'s previous worker title, by call ID. */
		workerTitlesBefore?: ReadonlyMap<string, string>;
		/** A memory topic a card names opens in the Memory tab. */
		onopentopic?: (fileId: string, scope: MemoryScope) => void;
		/** Open the Board tab, from a `board` call's card. */
		onopenboard?: () => void;
		/** The project's threads, so a `thread_*` call shows the thread it started or acted on, live. */
		threadCards?: ThreadCards;
		timestamp?: number;
		ended?: number;
		model?: string;
		usage?: TurnUsage;
		/** Requests of this turn that re-billed much of the cached prompt; each gets a line under the reply. */
		cacheMisses?: readonly CacheMiss[];
	} = $props();

	const text = $derived(visibleReplyText(parts));
	const firstTextKey = $derived(parts.find(p => p.type === 'text')?.key);
	const quiet = $derived(isQuietReply(parts));
	const lastKey = $derived(parts.at(-1)?.key);
	const rows = $derived(groupTurnParts(parts));
	const work = $derived(rows.filter(row => row.kind !== 'part' || row.part.type === 'tool'));
	const visible = $derived(clean ? rows.filter(row => row.kind === 'part' && row.part.type !== 'tool') : rows);
	const steps = $derived(priorSteps + parts.filter(part => part.type === 'tool').length);
	const target = $derived(priorTarget ?? parts.find(p => p.type === 'tool' && p.entryAnchor !== undefined)?.key);
	const elapsed = $derived(timestamp !== undefined && ended !== undefined ? ended - timestamp : undefined);
	/** The reply's time always shows; its duration, model, tokens and cost wait for a hover, a focus or a tap on the time. */
	let metaOpen = $state(false);
	const hasMeta = $derived(
		(elapsed !== undefined && elapsed > 1000) || model !== undefined || (usage !== undefined && (usage.tokenCountsReported !== undefined || usage.output > 0))
	);

	function toggleMeta(event: MouseEvent): void {
		metaOpen = !metaOpen;
		// A pointer click leaves the time focused, and focus alone keeps the rest of the line open; drop it so a second
		// tap closes it again. A keyboard's Enter keeps the focus where it is.
		if (!metaOpen && event.detail > 0) (event.currentTarget as HTMLElement | null)?.blur();
	}
</script>

{#if motion !== 'waiting' || parts.length > 0}
<div class="flex gap-3 sm:gap-4">
	{#if !quiet}
	<div class="hidden pt-0.5 sm:block" role="img" aria-label={motion === 'waiting' ? 'Waiting for your answer…' : 'Assistant'}>
		<AgentMascot state={motion ?? (streaming ? 'working' : 'idle')} />
	</div>
	{/if}
	<div class="min-w-0 flex-1">
		{@render renderRows(visible)}
		{#snippet renderRows(entries: typeof rows)}
		{#each entries as row (row.key)}
			<!-- Each row rises as it lands, so a turn that grows while the model works assembles itself instead of jumping. -->
			<div id={row.kind === 'part' && (row.part.type === 'tool' || row.part.type === 'text') && row.part.entryAnchor !== undefined ? `entry-${row.part.entryAnchor}` : undefined} class="animate-rise motion-reduce:animate-none">
				{#if row.kind === 'thinking'}
					<ThinkingBlock steps={row.steps} active={row.steps.at(-1)?.streaming === true} />
				{:else if row.kind === 'coding'}
					<CodingCalls
						items={row.items}
						{cwd}
						activeKey={row.items.find((item) => item.kind === 'thinking' && item.streaming === true)?.key}
					/>
				{:else if row.kind === 'steps'}
					<StepsRow
						calls={row.calls}
						{cwd}
						{workers}
						{workerHref}
						{scheduleName}
						{workerTitlesBefore}
						{onopentopic}
						{onopenboard}
						{threadCards}
					/>
				{:else if row.part.type === 'admin'}
					{@render adminCard?.(row.part.request)}
				{:else if row.part.type === 'text' && quiet}
					{#if row.part.text.trim()}<p class="px-1 text-xs leading-5 text-(--chat-fg-muted)">No reply needed</p>{/if}
				{:else if row.part.type === 'text'}
					{@const source = row.part.key === firstTextKey ? stripQuietMarker(row.part.text) : row.part.text}
					{#if source.trim()}<Markdown {codeAnchors} {source} streaming={streaming && row.part.key === lastKey} class="my-2" />{/if}
					{#if row.part.answerId && answerHref}
						<a href={answerHref(row.part.answerId)} class="mb-2 inline-flex w-fit items-center gap-1.5 rounded-full border border-(--chat-border) bg-(--chat-surface-2)/50 px-2.5 py-1 text-xs font-medium text-(--chat-fg-muted) hover:border-(--accent-2) hover:text-(--chat-fg)">
							<BookmarkCheck size={13} aria-hidden="true" /> Saved in Answers
						</a>
					{/if}
				{:else if row.part.type === 'tool'}
					<CallCard
						part={row.part}
						{cwd}
						{workers}
						{workerHref}
						{scheduleName}
						{workerTitlesBefore}
						{onopentopic}
						{onopenboard}
						{threadCards}
					/>
				{:else if row.part.type === 'error'}
					<div class="my-2">
						<TurnNotice item={{ kind: 'notice', key: row.part.key, tone: 'error',
							text: row.part.count ? `The model request failed ${row.part.count} times.` : 'The model request failed.',
							detail: row.part.message }} />
					</div>
				{:else}
					<p class="my-2 flex items-center gap-1.5 text-sm text-(--chat-fg-subtle)">
						<CircleStopIcon class="size-3.5" />
						Stopped.
					</p>
				{/if}
			</div>
		{/each}
		{/snippet}

		{#if !clean && streaming && parts.length === 0}
			{#if motion !== 'waiting'}
				<p class="my-2 text-sm font-medium shimmer-text">Working…</p>
			{/if}
		{/if}

		{#each cacheMisses as miss, index (index)}
			<p class="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-(--chat-fg-subtle)" title={cacheMissDetail(miss)}>
				<CoinsIcon class="size-3.5 shrink-0 text-(--chat-warning)" aria-hidden="true" />
				<span class="min-w-0 truncate">{cacheMissLine(miss)}</span>
			</p>
		{/each}

		{#if !quiet && (!streaming || (clean && target))}
			<div
				class="group/meta mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-(--chat-fg-subtle) opacity-80 transition-opacity hover:opacity-100"
				data-meta
			>
				{#if text}
					<span class="-ml-1.5 inline-flex items-center">
						<CopyButton {text} label="Copy reply" />
					</span>
				{/if}
				{#if clean}
					{#if ended !== undefined}<time title={fullTime(ended)} datetime={new Date(ended).toISOString()}>{clockTime(ended)}</time>{/if}
					{#if prior || work.length || hasMeta}
						<ActivityDisclosure {target}>
							{#snippet label()}{steps ? `${steps} ${steps === 1 ? 'step' : 'steps'}` : 'Details'}{/snippet}
							{@render prior?.()}
							{@render renderRows(work)}
							{#if hasMeta}<div class="flex flex-wrap gap-3 text-xs text-(--chat-fg-muted)">{@render metadata()}</div>{/if}
						</ActivityDisclosure>
					{/if}
				{:else}
				{#if ended !== undefined}
					<button
						type="button"
						class="tabular-nums transition-colors hover:text-(--chat-fg) focus-visible:text-(--chat-fg)"
						onclick={toggleMeta}
						aria-expanded={hasMeta ? metaOpen : undefined}
						aria-label={hasMeta ? (metaOpen ? 'Hide what this reply took' : 'Show what this reply took') : undefined}
						title={hasMeta ? `${fullTime(ended)} · tap for the rest` : fullTime(ended)}
					>
						<time datetime={new Date(ended).toISOString()}>{clockTime(ended)}</time>
					</button>
				{/if}
				<span
					class="flex-wrap items-center gap-x-3 gap-y-1 {metaOpen
						? 'inline-flex'
						: 'hidden'} group-hover/meta:inline-flex group-focus-within/meta:inline-flex"
				>
					{@render metadata()}
				</span>
				{/if}
				{#snippet metadata()}
					{#if elapsed !== undefined && elapsed > 1000}
						<span title="Response time">{duration(elapsed)}</span>
					{/if}
					{#if model}
						<span>{model}</span>
					{/if}
					{#if usage?.tokenCountsReported === false}
						<span>Token counts not reported</span>
					{:else if usage !== undefined && (usage.tokenCountsReported === true || usage.output > 0)}
						<span title={turnUsageTitle(usage)}
							>↑{compactNumber(usage.input)} ↓{compactNumber(usage.output)}{#if usage.cacheRead > 0}<span
									class="ml-2">{compactNumber(usage.cacheRead)} cached</span
								>{/if}</span
						>
					{/if}
					{#if usage !== undefined && usage.cost > 0}
						<span>${usage.cost < 0.01 ? usage.cost.toFixed(4) : usage.cost.toFixed(2)}</span>
					{/if}
				{/snippet}
			</div>
		{/if}
	</div>
</div>
{/if}
