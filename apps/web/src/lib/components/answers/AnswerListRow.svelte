<script lang="ts">
	import Pin from '@lucide/svelte/icons/pin';
	import MessageCircle from '@lucide/svelte/icons/message-circle';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Reply from '@lucide/svelte/icons/reply';
	import { DropdownMenu } from 'bits-ui';
	import { answerPreview, answerRowTime, answerTaskId, answerTaskPrefix, answerWorkLabel, isUnreadAnswer, type AnswerRow } from '#lib/answers.js';
	import type { BoardTask } from '@kemiri/protocol';
	import AnswerTaskChip from './AnswerTaskChip.svelte';
	import TaskStateMascot from '../TaskStateMascot.svelte';

	let { row, now, pathname, tasks, taskHref, onnavigate, onleave, selected = false, dayGroup = true, coordinatorTitle, query = '', ready = true, onsetread }: {
		row: AnswerRow; now: number; pathname: string; tasks: readonly BoardTask[];
		taskHref: (id: string) => string; onnavigate: (event: MouseEvent) => void; onleave: (event: MouseEvent) => void;
		selected?: boolean; dayGroup?: boolean; coordinatorTitle?: string; query?: string; ready?: boolean;
		onsetread?: (id: string, read: boolean) => void;
	} = $props();
	const taskId = $derived(answerTaskId(row));
	const taskQuestion = $derived('feedbackId' in row ? row : undefined);
	const answer = $derived('related' in row ? row : undefined);
	const work = $derived(answer?.working);
	const unread = $derived(isUnreadAnswer(row));
	const failed = $derived(work?.status === 'failed' || work?.status === 'stopped' || work?.status === 'unavailable');
</script>

<li class="answer-row relative grid grid-cols-[1.5rem_minmax(0,1fr)] items-start gap-x-2 px-2.5 py-2.5 hover:bg-(--chat-surface-2)/50" class:selected>
	<span class="flex min-h-6 items-center justify-center text-(--accent-2)" aria-hidden="true">
		{#if taskQuestion}<MessageCircle size={15} />
		{:else if failed}<CircleAlert size={16} class="text-(--chat-danger)" />
		{:else if work}
			<TaskStateMascot kind="working" identity={`answer:${row.id}`} stamp={row.at} size={20} decorative motionAllowed={work.status === 'running'}>
				{#snippet fallback()}<span class="size-2 rounded-full bg-current {work.status === 'running' ? 'motion-safe:animate-pulse' : ''}"></span>{/snippet}
			</TaskStateMascot>
		{:else if unread}<span class="size-2 rounded-full bg-current"></span>
		{:else if row.pinned}<Pin size={15} />{/if}
	</span>
	<div class="min-w-0 space-y-1">
		<div class="flex items-start gap-2">
			{#if taskQuestion}
				<a href={taskHref(taskQuestion.taskId)} onclick={onleave} class="row-link min-w-0 flex-1 line-clamp-2 text-sm leading-snug font-medium">{row.title}</a>
			{:else if answer}
				<a href={`${pathname}?answer=${answer.id}`} onclick={onnavigate} class="row-link min-w-0 flex-1 line-clamp-2 text-sm leading-snug {unread ? 'font-semibold' : 'font-medium'}" aria-current={selected ? 'page' : undefined} aria-label={unread ? `${row.title}, unread` : undefined}>{row.title}</a>
			{/if}
			<time datetime={row.at} class="shrink-0 pt-0.5 text-[0.6875rem] whitespace-nowrap tabular-nums text-(--chat-fg-subtle)">{answerRowTime(row.at, now, dayGroup)}</time>
			{#if answer && !work && onsetread}
				<DropdownMenu.Root>
					<DropdownMenu.Trigger disabled={!ready} class="relative z-10 -my-1 -mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-(--chat-fg-muted) hover:bg-(--chat-surface-2) disabled:opacity-40" aria-label={`Actions for ${row.title}`} title="Answer actions"><Ellipsis size={17} /></DropdownMenu.Trigger>
					<DropdownMenu.Portal><DropdownMenu.Content sideOffset={4} align="end" class="z-[100] rounded-lg border border-(--chat-border) bg-(--chat-surface) p-1 shadow-lg">
						<DropdownMenu.Item class="cursor-pointer rounded-md px-3 py-2 text-sm outline-none data-highlighted:bg-(--chat-surface-2)" onSelect={() => onsetread?.(answer!.id, unread)}>{unread ? 'Mark as read' : 'Mark as unread'}</DropdownMenu.Item>
					</DropdownMenu.Content></DropdownMenu.Portal>
				</DropdownMenu.Root>
			{/if}
		</div>
		<p class="line-clamp-2 text-xs leading-relaxed {failed ? 'text-(--chat-danger)' : 'text-(--chat-fg-muted)'}">{taskQuestion ? (taskQuestion.note ? answerPreview(taskQuestion.note, query) : 'Question on a task') : work ? answerWorkLabel(work, row.at, now) : answerPreview(answer?.answer ?? '', query)}</p>
		{#if taskId || answer?.exchanges.length || coordinatorTitle}
			<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.6875rem] text-(--chat-fg-subtle)">
				{#if taskId}<div class="relative z-10 min-w-0 max-w-full"><AnswerTaskChip id={taskId} task={tasks.find(task => task.id === taskId)} href={taskHref(taskId)} prefix={answer ? answerTaskPrefix(answer, taskId) : undefined} onclick={onleave} /></div>{/if}
				{#if answer?.exchanges.length}<span class="inline-flex items-center gap-1"><Reply size={12} aria-hidden="true" />{answer.exchanges.length} {answer.exchanges.length === 1 ? 'follow-up' : 'follow-ups'}</span>{/if}
				{#if coordinatorTitle}<span>{coordinatorTitle}</span>{/if}
			</div>
		{/if}
	</div>
</li>

<style>
	.answer-row.selected { background: color-mix(in srgb, var(--accent-2) 11%, var(--chat-bg)); }
	.row-link::after { content: ''; position: absolute; inset: 0; border-radius: 7px; }
	.row-link:focus-visible::after { outline: 2px solid var(--accent-2); outline-offset: -2px; }
</style>
