<script lang="ts">
	import { hasMultipleTaskCoordinators, taskCoordinatorInAllView, useCoordinatorTaskView } from '#lib/coordinator-task-view.js';
	import { taskCoordinator } from '#lib/coordinators.js';
	import CoordinatorMark from './CoordinatorMark.svelte';
	import TaskStateLabel from './TaskStateLabel.svelte';
	import TaskStateMascot from './TaskStateMascot.svelte';
	import { taskMascotKind } from '#lib/task-mascot.js';
	import { taskMascotsPreference } from '#lib/task-mascots-preference.svelte.js';
	import { taskPlanProgress } from '#lib/task-parts.js';
	import TaskPartsProgress from './TaskPartsProgress.svelte';
	import TaskIdChip from './TaskIdChip.svelte';
	import TaskActivityLine from './TaskActivityLine.svelte';
	import { taskRowActivity } from '#lib/task-activity.js';
	import { waitingSummary } from '#lib/task-waiting.js';
	import CircleHelpIcon from '@lucide/svelte/icons/circle-help';
	import ListChecksIcon from '@lucide/svelte/icons/list-checks';
	import LayersIcon from '@lucide/svelte/icons/layers';
	import LinkIcon from '@lucide/svelte/icons/link';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import UserCogIcon from '@lucide/svelte/icons/user-cog';
	import type { Snippet } from 'svelte';
	import RefChip from '#lib/components/RefChip.svelte';
	import TaskRelationChips from '#lib/components/TaskRelationChips.svelte';
	import { blockersOf } from '#lib/board.js';
	import { cardGist, cardTime, type KanbanCard } from '#lib/kanban.js';
	import { useRefLinks } from '#lib/ref-links.svelte.js';
	import { isWarning, refLabel, taskRefs, taskDisplayToneClass } from '#lib/tasks.js';
	import type { requestAttentionLink } from '#lib/request-parts.js';
	import { taskOwner } from '#lib/threads.js';
	import type { BoardTask, BoardTaskBrief, ThreadSummary, WorkerSummary } from '@kemiri/protocol';

	/**
	 * One task on the board: what a list row says (status dot, title, gist, refs with their live state, time and ID) and,
	 * when it matters, the worker on it, what it waits for and the background job that holds it. Its title's link
	 * covers the card, so a click anywhere but a chip or the menu opens the task's sheet. A task that needs the user is
	 * tinted like its list row. `ghost` draws the copy that follows the pointer while it is dragged.
	 */
	let {
		card,
		tasks,
		workers = [],
		threads = [],
		now,
		href,
		onopen,
		archivedLinks = [],
		taskHref,
		onopentask,
		menu,
		ghost = false,
		lifted = false,
		searchHit,
		activityEnabled = false,
		requestView = false,
		attention
	}: {
		card: KanbanCard;
		activityEnabled?: boolean;
		requestView?: boolean;
		attention?: ReturnType<typeof requestAttentionLink>;
		/** Every task on the board, to name what this one waits for. */
		tasks: readonly BoardTask[];
		workers?: readonly WorkerSummary[];
		threads?: readonly ThreadSummary[];
		now: number;
		href: string;
		onopen?: () => void;
		/** Archived tasks the board names only by title and status, for a parent chip. */
		archivedLinks?: readonly BoardTaskBrief[];
		/** Where a task opens, for the parent chip. */
		taskHref?: (taskId: string) => string;
		onopentask?: (taskId: string) => void;
		/** The "Move to…" menu, at the card's top right. */
		menu?: Snippet;
		ghost?: boolean;
		/** The card being dragged: its place stays, faded. */
		lifted?: boolean;
		searchHit?: import('#lib/task-search.js').TaskSearchHit;
	} = $props();

	const refLinks = useRefLinks();

	const task = $derived(card.task);
	const getTaskView = useCoordinatorTaskView();
	const coordinatorView = $derived(getTaskView?.());
	const coordinator = $derived(taskCoordinatorInAllView(task, coordinatorView));
	const needsYou = $derived(task.state ? task.state.group === 'needs_you' : card.waiting.length > 0 && card.column !== 'done');
	const warned = $derived(card.waiting.some(isWarning));
	const gist = $derived(cardGist(card, activityEnabled));
	const activity = $derived(taskRowActivity(task, activityEnabled, tasks));
	const refs = $derived(taskRefs(task));
	const time = $derived(cardTime(card, now));
	const closed = $derived((card.column === 'done' || card.column === 'closed'));
	const running = $derived(
		workers.filter((worker) => worker.status === 'running' && (worker.taskId === task.id || (worker.taskId === undefined && task.workerIds.includes(worker.id))))
	);
	const waitsFor = $derived(task.status === 'done' || task.status === 'dropped' ? [] : blockersOf(task, tasks).filter((blocker) => !blocker.settled));
	const owner = $derived(taskOwner(task, threads));
	const ownerShown = $derived(owner?.claimed === true && !owner.main && (!coordinatorView || task.ownerThreadId !== taskCoordinator(task)));
	const foreignBlockers = $derived(coordinatorView ? waitsFor.flatMap(blocker => {
		const row = tasks.find(task => task.id === blocker.id);
		const coordinator = row && taskCoordinator(row) !== taskCoordinator(task) ? coordinatorView.roster.find(owner => owner.id === taskCoordinator(row)) : undefined;
		return coordinator ? [{ blocker, coordinator }] : [];
	}) : []);
</script>

<article
	data-no-task-preview
	class="task-card {taskDisplayToneClass(task)} relative flex min-w-0 gap-2 rounded-xl border px-3 py-2.5"
	class:task-card-warning={needsYou && warned}
	class:task-card-question={needsYou && !warned}
	class:task-card-dropped={task.status === 'dropped'}
	class:task-card-ghost={ghost}
	class:task-card-lifted={lifted}
	class:search-context={searchHit?.context === true}
	data-task={task.id}
	aria-hidden={ghost ? 'true' : undefined}
>
	<TaskStateMascot kind={taskMascotKind(task)} identity={`board:${task.id}${ghost ? ":ghost" : ""}`} stamp={task.state?.since} reserveSpace motionAllowed={!ghost && !lifted} decorative={ghost || !!attention || !!activity}>
	{#snippet fallback()}
	<span class="flex h-5 w-3.5 shrink-0 items-center justify-center" aria-hidden="true">
		{#if needsYou && (warned || task.state?.kind === 'failed')}
			<TriangleAlertIcon class="size-3.5 text-(--chat-warning)" />
		{:else if task.state?.kind === 'steps_needed'}
			<ListChecksIcon class="size-3.5 text-(--task-status)" />
		{:else if needsYou && (!task.state || task.state.kind === 'answer_needed')}
			<CircleHelpIcon class="size-3.5 text-(--accent-2)" />
		{:else}
			<span class="task-status-dot" class:task-card-pulse={(task.state ? !taskMascotsPreference.enabled && !!task.state.liveWorkSince : task.status === 'in_progress') && !ghost}></span>
		{/if}
	</span>
	{/snippet}
	</TaskStateMascot>
	<div class="flex min-w-0 flex-1 flex-col gap-1">
		<a
			{href}
			draggable="false"
			tabindex={ghost ? -1 : undefined}
			onclick={() => onopen?.()}
			class="task-card-link line-clamp-3 pr-6 text-[0.875rem] leading-5 font-medium break-words outline-none {closed
				? 'text-(--chat-fg-muted)'
				: 'text-(--chat-fg)'}"
			aria-label="Open {task.id}: {task.title}">{#each task.title.split('') as letter, at}{#if searchHit?.ranges.some(([start, end]) => at >= start && at < end)}<mark>{letter}</mark>{:else}{letter}{/if}{/each}</a
		>
		{#if task.waiting && !activity}<p class="text-xs text-(--chat-fg-subtle)">{waitingSummary(task)}</p>{/if}
{#if searchHit?.snippet}<p class="truncate text-xs text-(--chat-fg-muted)">{searchHit.snippet}</p>{/if}
{#if attention}
			<p class="text-xs text-(--chat-fg-muted)">{task.state?.kind === 'answer_needed' && attention.questionId ? `Answer needed: ${attention.text}` : attention.text}{#if attention.partTitle}{` · asked while building “${attention.partTitle}”`}{/if}</p>
		{:else if activity && (task.state || !searchHit?.snippet)}
			<TaskActivityLine {activity} compact stateTone={task.state ? taskDisplayToneClass(task) : undefined} />
{:else if !searchHit?.snippet && gist.length > 0 && task.status !== 'waiting'}
			<p class="line-clamp-2 text-task-sm break-words text-(--chat-fg-muted)">{gist}</p>
		{/if}
		{#if task.state?.runningWork && task.state.kind !== 'working'}
			<TaskActivityLine activity={task.state.runningWork} compact stateTone="task-status-working" />
		{/if}
		{#if needsYou && card.waiting.length > 1}
			<p class="text-[0.6875rem] leading-4 text-(--chat-fg-subtle)">+{card.waiting.length - 1} more waiting</p>
		{/if}
		{#if (requestView && (task.partsDigest?.total || task.subtaskStates?.length)) || taskPlanProgress(task)}
			<p class="flex items-center gap-2 text-xs text-(--chat-fg-muted)"><TaskPartsProgress {task} /></p>
		{/if}
		{#if !ghost}
			<TaskRelationChips {task} {tasks} {archivedLinks} hrefOf={taskHref} onopen={onopentask} />
		{/if}
		{#if refs.length > 0}
			{@const current = refLinks()}
			<div class="flex min-w-0 flex-wrap items-center gap-1 text-[0.6875rem] leading-4 text-(--chat-fg-subtle)">
				{#each refs.slice(0, 3) as ref (ref)}
					<RefChip {ref} links={current?.links} status={current?.status(ref)} />
				{/each}
				{#if refs.length > 3}
					<span title={refs.slice(3).map((ref) => refLabel(ref, current?.links)).join('\n')}>+{refs.length - 3}</span>
				{/if}
			</div>
		{/if}
		{#if running.length > 0 || waitsFor.length > 0 || ownerShown}
			<ul class="flex min-w-0 flex-col gap-0.5 text-[0.6875rem] leading-4 text-(--chat-fg-muted)">
				{#each running as worker (worker.id)}
					<li class="flex min-w-0 items-center gap-1.5" title={worker.title}>
						<UserCogIcon class="size-3 shrink-0 text-(--task-status-working)" aria-hidden="true" />
						<span class="truncate"><span class="text-(--chat-fg-subtle)">Worker</span> {worker.id} · {worker.modelNote ?? worker.model.modelId}</span>
					</li>
				{/each}
				{#each foreignBlockers as { blocker, coordinator } (blocker.id)}<li class="flex items-center gap-1">{#if coordinatorView && hasMultipleTaskCoordinators(coordinatorView)}<CoordinatorMark thread={coordinator} compact />{/if} Waits for {blocker.id}</li>{/each}
				{#if waitsFor.length > 0 && !foreignBlockers.length && task.state?.kind !== 'blocked_by_task'}
					<li class="flex min-w-0 items-center gap-1.5" title={waitsFor.map((blocker) => `${blocker.id} · ${blocker.title}`).join('\n')}>
						<LinkIcon class="size-3 shrink-0 text-(--chat-fg-subtle)" aria-hidden="true" />
						<span class="truncate"
							><span class="text-(--chat-fg-subtle)">Waits for</span>
							{waitsFor.map((blocker) => blocker.id).join(', ')}</span
						>
					</li>
				{/if}
				{#if ownerShown && owner !== undefined}
					<li class="flex min-w-0 items-center gap-1.5" title="A background job holds this task">
						<LayersIcon class="size-3 shrink-0 text-(--chat-fg-subtle)" aria-hidden="true" />
						<span class="truncate">{owner.label}</span>
					</li>
				{/if}
			</ul>
		{/if}
		<div class="flex items-center gap-1.5 text-[0.6875rem] leading-4 text-(--chat-fg-subtle)">
			{#if !task.state && (needsYou || task.status === 'dropped')}
				<span class="inline-flex min-w-0 items-center gap-1 break-words font-medium text-(--task-status)">
					<span class="task-status-dot" aria-hidden="true"></span><TaskStateLabel {task} {tasks} />
				</span>
			{/if}
			{#if coordinator}<span class="flex min-w-0 items-center gap-1" title={coordinator.title}><CoordinatorMark thread={coordinator} compact /><span class="truncate">{coordinator.title}</span></span>{/if}
			<span class="flex-1"></span>
			<span class="whitespace-nowrap tabular-nums" title={time.title}>{time.text}</span>
			<span aria-hidden="true">·</span>
			<TaskIdChip taskId={task.id} />
		</div>
	</div>
	{#if menu !== undefined && !ghost}
		<div class="task-card-menu-slot absolute top-1.5 right-1.5">{@render menu()}</div>
	{/if}
</article>

<style>
	.search-context { opacity: 0.5; }
	mark { background: color-mix(in oklab, var(--accent-2) 22%, transparent); color: inherit; }
	.task-card {
		border-color: color-mix(in oklab, var(--chat-border) 85%, transparent);
		background: color-mix(in oklab, var(--chat-bg) 55%, var(--chat-surface));
		box-shadow: 0 1px 2px color-mix(in oklab, var(--chat-shadow, #000) 6%, transparent);
		transition:
			background-color 120ms ease,
			border-color 120ms ease,
			opacity 120ms ease;
	}
	/* The title's link reaches over the card; the chips and the menu sit above it. */
	.task-card-link::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: inherit;
	}
	.task-card:has(.task-card-link:focus-visible) {
		box-shadow: 0 0 0 2px var(--accent-2);
	}
	.task-card:hover:not(:has(.ref-chip:hover, .relation-chip:hover, .task-card-menu-slot:hover)) {
		border-color: color-mix(in oklab, var(--chat-border-strong) 90%, transparent);
	}
	.task-card-menu-slot {
		z-index: 1;
	}
	/* Only cards that need the user get a wash: amber for a warning, the accent for a question. */
	.task-card-warning {
		border-color: color-mix(in oklab, var(--chat-warning) 35%, transparent);
		background: color-mix(in oklab, var(--chat-warning) 9%, var(--chat-bg));
	}
	.task-card-question {
		border-color: color-mix(in oklab, var(--accent-2) 30%, transparent);
		background: color-mix(in oklab, var(--accent-2) 8%, var(--chat-bg));
	}
	.task-card-dropped {
		opacity: 0.6;
	}
	.task-card-dropped .task-card-link {
		text-decoration: line-through;
		text-decoration-color: color-mix(in oklab, var(--chat-fg-subtle) 60%, transparent);
	}
	.task-card-lifted {
		opacity: 0.35;
		border-style: dashed;
	}
	.task-card-ghost {
		pointer-events: none;
		border-color: color-mix(in oklab, var(--chat-border-strong) 90%, transparent);
		box-shadow:
			0 12px 28px -8px color-mix(in oklab, #000 28%, transparent),
			0 2px 6px color-mix(in oklab, #000 10%, transparent);
	}
	/* The menu is a hint for a pointer that hovers; a touch screen always shows it. */
	@media (hover: hover) and (pointer: fine) {
		.task-card-menu-slot {
			opacity: 0;
			transition: opacity 120ms ease;
		}
		.task-card:hover .task-card-menu-slot,
		.task-card:focus-within .task-card-menu-slot,
		.task-card-menu-slot:has(:global([aria-expanded='true'])) {
			opacity: 1;
		}
	}
	.task-card-pulse {
		animation: task-card-pulse 2.4s ease-in-out infinite;
	}
	@keyframes task-card-pulse {
		0%,
		100% {
			box-shadow: 0 0 0 0 color-mix(in oklab, var(--task-status) 45%, transparent);
		}
		50% {
			box-shadow: 0 0 0 3.5px color-mix(in oklab, var(--task-status) 0%, transparent);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.task-card-pulse {
			animation: none;
		}
	}
</style>
