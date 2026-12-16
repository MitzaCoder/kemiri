<script lang="ts">
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import BoardQuestionCard from './BoardQuestionCard.svelte';
	import { inThread } from '#lib/threads.js';
	import { openQuestions } from '#lib/board.js';
	import type { ProjectBoard } from '#lib/board.svelte.js';

	/**
	 * A job's waiting question as one amber line above the message box. Tapping it opens the question in place, so the
	 * owner can answer without leaving the job; another tap folds it away.
	 */
	let { board, threadId }: { board: ProjectBoard; threadId: string } = $props();
	const waiting = $derived(board.board ? openQuestions(board.board).filter(question => inThread(question, threadId)) : []);
	let chosen = $state<string | undefined>(undefined);
	let open = $state(false);
	const current = $derived(waiting.find(question => question.id === chosen) ?? waiting[0]);
	function nextQuestion() {
		const index = waiting.findIndex(question => question.id === current?.id);
		chosen = waiting[(index + 1) % waiting.length]?.id;
	}
</script>

{#if current}
	<div class="mb-1.5" data-job-question>
		<button type="button" class="job-ask flex min-h-10 w-full items-center gap-2 rounded-2xl px-3 text-left text-[0.8125rem] text-(--chat-fg)" aria-expanded={open} onclick={() => open = !open}>
			<span class="size-1.5 shrink-0 rounded-full bg-(--chat-warning)" aria-hidden="true"></span>
			<span class="min-w-0 flex-1 truncate"><b class="font-semibold">{current.waitingOn === 'agent' ? 'Waiting for the agent' : 'Waiting for your answer'}</b> · {current.text}</span>
			{#if waiting.length > 1}<span class="shrink-0 text-xs text-(--chat-fg-muted)">+{waiting.length - 1} more</span>{/if}
			<ChevronRightIcon class="size-3.5 shrink-0 text-(--chat-fg-muted) transition-transform motion-reduce:transition-none {open ? 'rotate-90' : ''}" aria-hidden="true" />
		</button>
		<div class="job-ask-body grid motion-reduce:transition-none" class:open inert={!open}>
			<div class="min-h-0 overflow-hidden">
				{#if waiting.length > 1}
					<button type="button" class="min-h-11 px-3 text-xs text-(--accent-2)" onclick={nextQuestion} aria-label="Show another waiting question">Show another question</button>
				{/if}
				{#key current.id}
					<BoardQuestionCard {board} question={current} compact strip taskFieldsEnabled={board.taskFieldsEnabled} onanswer={(question, answer) => board.answer(question.id, question.revision, answer)}
						onclarify={board.clarifyEnabled ? (entry, text) => board.clarify(entry.id, entry.revision, text) : undefined} />
				{/key}
			</div>
		</div>
	</div>
{/if}

<style>
	.job-ask { background: color-mix(in oklab, var(--chat-warning) 11%, transparent); transition: background 0.18s; }
	.job-ask:hover { background: color-mix(in oklab, var(--chat-warning) 17%, transparent); }
	.job-ask-body { grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows 0.3s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.24s ease; }
	.job-ask-body.open { grid-template-rows: 1fr; opacity: 1; }
	@media (prefers-reduced-motion: reduce) { .job-ask-body { transition: none; } }
</style>
