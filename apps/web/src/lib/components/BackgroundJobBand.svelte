<script lang="ts">
	import { Button } from './ui/button/index.js';
	import ThreadStopButton from './ThreadStopButton.svelte';
	import BoardQuestionCard from './BoardQuestionCard.svelte';
	import { backgroundJobBandText } from '#lib/background-job-page.js';
	import { inThread } from '#lib/threads.js';
	import { openQuestions } from '#lib/board.js';
	import type { ThreadSummary } from '@kemiri/protocol';
	import type { ProjectThreads } from '#lib/threads.svelte.js';
	import type { ProjectBoard } from '#lib/board.svelte.js';
	let { thread, projectName, mainHref, parentTitle = 'Main chat', threads, board, now, scheduleName, onpromote }: {
		thread: ThreadSummary; projectName: string; mainHref: string; parentTitle?: string; threads: ProjectThreads;
		board?: ProjectBoard; now: number; scheduleName?: string; onpromote?: () => void;
	} = $props();
	const text = $derived(backgroundJobBandText(thread, now, scheduleName, parentTitle));
	const waiting = $derived(board?.board ? openQuestions(board.board).filter(question => inThread(question, thread.id)) : []);
	let chosen = $state<string | undefined>(undefined);
	const current = $derived(waiting.find(question => question.id === chosen) ?? waiting[0]);
	function nextQuestion() {
		const index = waiting.findIndex(question => question.id === current?.id);
		chosen = waiting[(index + 1) % waiting.length]?.id;
	}
</script>
<section aria-label="About this background job" data-background-job-band class="job-band shrink-0 border-y border-(--accent-2)/20 px-3 py-1 sm:px-4">
	<div class="flex min-w-0 flex-wrap items-center gap-x-2">
		<p class="min-w-0 flex-1 text-xs leading-5 max-sm:basis-full text-(--chat-fg-muted)">
			<span class="font-medium text-(--chat-fg)">Background job of {projectName}</span> · {text.origin} · {text.outcome}
		</p>
		<div class="ml-auto flex shrink-0 items-center gap-1">
			<Button href={mainHref} variant="ghost" size="sm" class="min-h-11 px-2 text-xs">← {parentTitle}</Button>
			{#if onpromote && !thread.archived}<Button variant="ghost" size="sm" class="min-h-11 px-2 text-xs" onclick={onpromote}>Keep as coordinator</Button>{/if}
			{#if text.canStop}<ThreadStopButton {thread} {threads} class="min-h-11 px-2 text-xs" />{/if}
		</div>
	</div>
	{#if current && board}
		<div class="pb-2" data-job-question>
			<div class="flex items-center gap-2 text-xs text-(--chat-fg-muted)">
				<p class="py-1 font-medium text-(--chat-warning)">{current.waitingOn === 'agent' ? 'Waiting for the agent' : 'It is waiting for your answer'}</p>
				{#if waiting.length > 1}<button type="button" class="ml-auto min-h-11 px-2 text-(--accent-2)" onclick={nextQuestion} aria-label="Show another waiting question">+{waiting.length - 1} more</button>{/if}
			</div>
			{#key current.id}
				<BoardQuestionCard {board} question={current} compact strip taskFieldsEnabled={board?.taskFieldsEnabled} onanswer={(question, answer) => board!.answer(question.id, question.revision, answer)}
					onclarify={board.clarifyEnabled ? (entry, text) => board!.clarify(entry.id, entry.revision, text) : undefined} />
			{/key}
		</div>
	{/if}
</section>
<style>
	.job-band { background: color-mix(in oklab, var(--accent-2) 6%, var(--chat-surface)); }
</style>
