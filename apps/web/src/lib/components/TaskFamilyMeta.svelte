<script lang="ts">
	import { taskPartProgress, taskRowProgress, taskUsesPartsSentence } from '#lib/task-parts.js';
	import { hasMultipleTaskCoordinators, useCoordinatorTaskView } from '#lib/coordinator-task-view.js';
	import { taskCoordinator } from '#lib/coordinators.js';
	import CoordinatorMark from './CoordinatorMark.svelte';
	import TaskIdChip from './TaskIdChip.svelte';
	import TaskPartsProgress from './TaskPartsProgress.svelte';
	import TaskActivityLine from './TaskActivityLine.svelte';
	import type { BoardTaskActivity } from '@kemiri/protocol';
	import GitBranchIcon from '@lucide/svelte/icons/git-branch';
	import LockIcon from '@lucide/svelte/icons/lock';
	import LinkIcon from '@lucide/svelte/icons/link';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import * as Popover from '#lib/components/ui/popover/index.js';
	import { linkGroups, linkTarget, openFeedbackCount, type LinkTarget } from '#lib/task-relations.js';
	import { taskDisplayToneClass } from '#lib/tasks.js';
	import type { TaskRow } from '#lib/tasks.js';

	type BoardTask = TaskRow['task'];
	let { requestView = false, task, tasks, archivedLinks = [], nested, taskHref, onopen, summary = '', activity, canToggle = false, expanded = false, foldedCount = 0, ontoggle }: {
		requestView?: boolean;
		task: BoardTask;
		tasks: readonly BoardTask[];
		archivedLinks?: readonly Pick<BoardTask, 'id' | 'title' | 'status' | 'archived'>[];
		nested: boolean;
		taskHref: (id: string) => string;
		onopen?: (id: string) => void;
		summary?: string;
		activity?: BoardTaskActivity;
		canToggle?: boolean;
		expanded?: boolean;
		foldedCount?: number;
		ontoggle?: () => void;
	} = $props();
	const getTaskView = useCoordinatorTaskView();
	function relationCoordinator(id: string) {
		const view = getTaskView?.();
		const related = tasks.find(row => row.id === id);
		return view && related && taskCoordinator(related) !== taskCoordinator(task) ? view.roster.find(row => row.id === taskCoordinator(related)) : undefined;
	}
	const parent = $derived(task.parent == null ? undefined : linkTarget(task.parent, tasks, archivedLinks));
	const progress = $derived(task.subtaskCount);
	const parts = $derived(taskRowProgress(task));
	const partsSentence = $derived(taskUsesPartsSentence(task) || (requestView && taskPartProgress(task) !== undefined && task.state?.group === 'waiting'));
	const feedback = $derived(openFeedbackCount(task));
	const hints = $derived(linkGroups(task, tasks, archivedLinks).filter(group => ['foundWhile', 'blockedBy', 'related'].includes(group.kind)));
	let openGroup = $state<string | null>(null);
	function relationLabel(label: string, target: LinkTarget): string {
		return `${label} ${target.id}${target.title ? `: ${target.title}` : ''}${target.archived ? ' (archived)' : ''}`;
	}
</script>

{#snippet relationIcon(kind: string)}
	{#if kind === 'foundWhile'}<GitBranchIcon class="size-3" aria-hidden="true" />
	{:else if kind === 'blockedBy'}<LockIcon class="size-3" aria-hidden="true" />
	{:else}<LinkIcon class="size-3" aria-hidden="true" />{/if}
{/snippet}

{#if activity || summary || (parent && !nested) || parts || (progress && progress.total > 0) || canToggle || hints.length > 0 || feedback > 0}
	<span class="family-meta flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.6875rem] leading-4 text-(--chat-fg-subtle)">
		{#if activity && !partsSentence}<TaskActivityLine {activity} compact stateTone={task.state ? taskDisplayToneClass(task) : undefined} />{:else if summary && !partsSentence}<span class="max-w-full text-(--chat-fg-muted)" class:truncate={task.status !== 'waiting'} class:text-task-sm={task.status !== 'waiting'} class:text-xs={task.status === 'waiting'}>{summary}</span>{/if}
		{#if parent && !nested}
			{@const coordinator = relationCoordinator(parent.id)}
			{@const label = relationLabel(requestView || coordinator ? 'Part of' : 'Subtask of', parent)}
			<a href={taskHref(parent.id)} onclick={() => onopen?.(parent.id)} title={label} aria-label={label} class="family-link" class:opacity-60={parent.closed} data-parent-chip={parent.id}>{#if requestView || coordinator}Part of {:else}↳ {/if}<TaskIdChip taskId={parent.id} /></a>
		{/if}
		{#each hints as group (group.kind)}
			{@const label = group.items.map(target => relationLabel(group.label, target)).join('; ')}
			{#if group.items.length === 1}
				{@const target = group.items[0]!}
				{@const coordinator = group.kind === 'blockedBy' ? relationCoordinator(target.id) : undefined}
				<a href={taskHref(target.id)} onclick={() => onopen?.(target.id)} title={label} aria-label={label} class="family-link inline-flex items-center" class:opacity-60={target.closed}>
					{#if coordinator}
						{@const view = getTaskView?.()}
						{#if view && hasMultipleTaskCoordinators(view)}<CoordinatorMark thread={coordinator} compact />{/if} Waits for {target.id}
					{:else}{@render relationIcon(group.kind)}{/if}
				</a>
			{:else}
				<Popover.Root open={openGroup === group.kind} onOpenChange={(open) => openGroup = open ? group.kind : null}>
					<Popover.Trigger class="family-link inline-flex items-center gap-1" title={label} aria-label={label}>
						{@render relationIcon(group.kind)}{group.items.length}
					</Popover.Trigger>
					<Popover.Content class="w-80 p-1" side="bottom" align="start">
						<p class="px-2 py-1 text-xs font-medium">{group.label}</p>
						{#each group.items as target (target.id)}
							<a href={taskHref(target.id)} onclick={() => { openGroup = null; onopen?.(target.id); }} class="block rounded px-2 py-2 text-sm hover:bg-(--chat-surface-2) focus-visible:outline-2 focus-visible:outline-(--accent-2)" class:opacity-60={target.closed}>
								{relationLabel(group.label, target)}
							</a>
						{/each}
					</Popover.Content>
				</Popover.Root>
			{/if}
		{/each}
		{#if parts || (progress && progress.total > 0) || canToggle}
			{@const label = parts?.text ?? (progress && progress.total > 0 ? `${progress.done} of ${progress.total} subtasks done` : `Subtasks of ${task.id}`)}
			{#if canToggle}
				<button type="button" class="family-link family-progress" class:request-progress={requestView} aria-label="{expanded ? 'Collapse' : 'Expand'} {requestView ? 'parts' : 'subtasks'} of {task.id}, {label}" aria-expanded={expanded} title="{label} · {requestView ? (expanded ? 'Collapse parts' : 'Expand parts') : expanded ? 'Collapse subtasks' : `Expand subtasks (${foldedCount} folded)`}" onclick={ontoggle} data-subtask-chip>
					<TaskPartsProgress {task} /><ChevronRightIcon class="size-3 {expanded ? 'rotate-90' : ''}" aria-hidden="true" />
				</button>
			{:else}
				<span class="family-progress" title={label} aria-label={label} data-subtask-chip><TaskPartsProgress {task} /></span>
			{/if}
		{/if}
		{#if feedback > 0}<span data-feedback-badge={feedback}>{feedback} feedback</span>{/if}
	</span>
{/if}

<style>
	.family-meta :global(.family-link) { position: relative; z-index: 1; border-radius: 3px; }
	.family-meta :global(.family-link:hover) { color: var(--chat-fg); }
	.family-meta :global(.family-link:focus-visible) { outline: 2px solid var(--accent-2); outline-offset: 3px; }
	.family-progress { max-width: 100%; display: inline-flex; align-items: center; gap: 4px; padding: 1px 4px; border-radius: 4px; background: color-mix(in oklab, var(--chat-fg-subtle) 8%, transparent); white-space: nowrap; }
	/* Hit areas grow out of the inline box, never adding a disclosure column or a padded metadata row. */
	button.family-progress::before { content: ''; position: absolute; inset: -12px -4px; }
	@media (pointer: coarse) {
		.family-meta :global(.family-link)::before { content: ''; position: absolute; inset: -12px -4px; }
	}
	button.request-progress { min-height: 24px; }
	button.request-progress::before { inset: 0 -4px; }
</style>
