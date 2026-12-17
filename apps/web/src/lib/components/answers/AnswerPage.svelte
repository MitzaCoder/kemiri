<script lang="ts">
	import { untrack } from 'svelte';
	import { DropdownMenu } from 'bits-ui';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import MailOpen from '@lucide/svelte/icons/mail';
	import MessageSquare from '@lucide/svelte/icons/message-square';
	import Pin from '@lucide/svelte/icons/pin';
	import Plus from '@lucide/svelte/icons/plus';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import { answerAskedQuestion, answerWhen, answerWorkLabel, answerTaskPrefix } from '#lib/answers.js';
	import type { ProjectAnswers } from '#lib/answers.svelte.js';
	import type { Answer, BoardTask } from '@kemiri/protocol';
	import AnswerTaskRow from './AnswerTaskRow.svelte';

	let { answer, catalogue, now, tasks, listHref, taskHref, chatHref, onnavigate, onleave, ondelete, onopenTask }: {
		answer: Answer; catalogue: ProjectAnswers; now: number; tasks: readonly BoardTask[];
		listHref: string; taskHref: (id: string) => string; chatHref?: string;
		onnavigate: (event: MouseEvent) => void; onleave: (event: MouseEvent) => void; ondelete: () => void; onopenTask: (id: string) => void;
	} = $props();
	let question = $state('');
	let menuOpen = $state(false);
	let confirmingDelete = $state(false);
	let earlierOpen = $state(false);
	let acting = $state(false);
	// The reply stamp when a question was sent. The "Sent to…" line stays until a newer reply arrives.
	let sentFor = $state<string>();
	let error = $state<string>();
	let readError = $state<string>();
	let titleElement = $state<HTMLElement>();
	let lastAsk: { question: string | undefined; requestId: string } | undefined;
	const when = $derived(answerWhen(answer.at, now));
	const taskIds = $derived([...new Set([...answer.related, ...(answer.taskId ? [answer.taskId] : [])])]);
	const asked = $derived(answerAskedQuestion(answer));
	const replyStamp = $derived(`${answer.at}:${answer.entryId ?? ''}`);
	const firstStamp = untrack(() => replyStamp);
	const firstTaskIds = untrack(() => taskIds);
	const awaitingReply = $derived(sentFor !== undefined && sentFor === replyStamp);
	const ready = $derived(catalogue.ready);
	const idle = $derived(ready && !acting);
	const workFailed = $derived(answer.working?.status === 'failed');

	async function markRead(id: string) {
		readError = undefined;
		try { await catalogue.updateRead(id, true); }
		catch (reason) { readError = reason instanceof Error ? reason.message : String(reason); }
	}

	// Opening a reply (or receiving a new reply while reading) marks it read once.
	// A read-flag change alone, including Mark as unread or Undo, must not mark it read again.
	const replyKey = $derived(`${answer.id}:${answer.at}:${answer.entryId ?? ''}:${!!answer.working}`);
	$effect(() => {
		void replyKey;
		if (catalogue.ready) untrack(() => {
			if (!answer.working && !answer.read) void markRead(answer.id);
		});
	});

	// A new reply replaces the one being read. Bring its title back into view.
	$effect(() => {
		if (replyStamp === firstStamp) return;
		titleElement?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
	});

	async function act(action: () => Promise<void>) {
		if (acting) return;
		acting = true;
		error = undefined;
		try { await action(); }
		catch (reason) { error = reason instanceof Error ? reason.message : String(reason); }
		finally { acting = false; }
	}

	function ask(text?: string) {
		void act(async () => {
			if (!lastAsk || lastAsk.question !== text) lastAsk = { question: text, requestId: crypto.randomUUID() };
			await catalogue.requests.ask(answer.id, lastAsk.requestId, text);
			lastAsk = undefined;
			question = '';
			sentFor = replyStamp;
		});
	}

	function submit(event: Event) {
		event.preventDefault();
		if (idle && question.trim()) ask(question.trim());
	}

	function leaveMenu() { menuOpen = false; confirmingDelete = false; }
</script>

<article class="answer-page mx-auto flex min-h-full w-full max-w-[41.25rem] flex-col" aria-labelledby="answer-title">
	<div class="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-0.5 bg-(--chat-bg) px-2" role="group" aria-label="Answer">
		<a href={listHref} onclick={onnavigate} class="answer-back inline-flex h-9 items-center gap-1 rounded-xl px-2 text-sm font-medium text-(--chat-fg-muted) hover:bg-(--chat-surface) hover:text-(--chat-fg)"><ArrowLeft size={17} /> Answers</a>
		<span class="flex-1"></span>
		<button type="button" class="bar-icon" class:accent={answer.pinned} aria-pressed={!!answer.pinned} aria-label={answer.pinned ? 'Unpin' : 'Pin'} title={answer.pinned ? 'Unpin' : 'Pin'} disabled={!idle} onclick={() => act(async () => {
			await catalogue.requests.update(answer.id, { pinned: !answer.pinned });
		})}><Pin size={19} class="pin-icon {answer.pinned ? 'pinned' : ''}" /></button>
		<DropdownMenu.Root bind:open={menuOpen} onOpenChange={open => { if (!open) confirmingDelete = false; }}>
			<DropdownMenu.Trigger class="bar-icon" aria-label="More actions" title="More actions"><Ellipsis size={19} /></DropdownMenu.Trigger>
			<DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={4} class="z-[100] w-60 rounded-2xl border border-(--chat-border) bg-(--chat-surface) p-1.5 shadow-xl">
				{#if confirmingDelete}
					<div class="px-2.5 pt-2.5 pb-1.5" role="group" aria-label="Delete this answer?">
						<p class="text-sm font-semibold">Delete this answer?</p>
						<p class="mt-0.5 text-[0.8125rem] leading-snug text-(--chat-fg-muted)">Its earlier replies go too. The chat and linked tasks stay.</p>
						<div class="mt-2.5 flex gap-1">
							<button type="button" class="quiet-button rounded-xl bg-(--chat-danger) px-3 text-sm font-medium text-white disabled:opacity-40" disabled={!idle} onclick={() => { leaveMenu(); void act(async () => {
								await catalogue.requests.delete(answer.id);
								ondelete();
							}); }}>Delete answer</button>
							<button type="button" class="quiet-button rounded-xl px-3 text-sm text-(--chat-fg-muted) hover:bg-(--chat-surface-2)" onclick={() => confirmingDelete = false}>Cancel</button>
						</div>
					</div>
				{:else}
					{#if !answer.working}
						<DropdownMenu.Item disabled={!idle} onSelect={() => void act(async () => {
							await catalogue.updateRead(answer.id, false);
							ondelete();
						})} class="menu-item flex h-10 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-sm outline-none data-disabled:opacity-40 data-highlighted:bg-(--chat-surface-2)"><MailOpen size={17} class="text-(--chat-fg-muted)" />Mark as unread</DropdownMenu.Item>
					{/if}
					{#if chatHref}
						<DropdownMenu.Item class="menu-item h-10 cursor-pointer rounded-xl text-sm outline-none data-highlighted:bg-(--chat-surface-2)">
							{#snippet child({ props })}<a {...props} href={chatHref} onclick={event => { leaveMenu(); onleave(event); }} class="flex h-10 w-full items-center gap-3 rounded-xl px-3 {props.class ?? ''}"><MessageSquare size={17} class="text-(--chat-fg-muted)" />Show in chat</a>{/snippet}
						</DropdownMenu.Item>
					{/if}
					<DropdownMenu.Item disabled={!idle} onSelect={event => { event.preventDefault(); confirmingDelete = true; }} class="menu-item flex h-10 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-sm text-(--chat-danger) outline-none data-disabled:opacity-40 data-highlighted:bg-(--chat-surface-2)"><Trash2 size={17} />Delete</DropdownMenu.Item>
				{/if}
			</DropdownMenu.Content></DropdownMenu.Portal>
		</DropdownMenu.Root>
	</div>
	{#if !ready}<p class="px-4 pb-2 text-center text-xs text-(--chat-fg-muted)" role="status">Offline · showing what was loaded last</p>{/if}

	<div class="flex-1 px-5 pb-6 sm:px-7">
		<h1 bind:this={titleElement} id="answer-title" class="mt-1 mb-1.5 scroll-mt-14 text-[1.375rem] leading-[1.24] font-semibold tracking-tight text-balance text-(--chat-fg)">{answer.title}</h1>
		<p class="mb-4 flex flex-wrap items-center gap-x-2 text-[0.78125rem] {workFailed ? 'text-(--chat-danger)' : 'text-(--chat-fg-muted)'}" role={answer.working ? 'status' : undefined}>
			{#if answer.working}
				{#if answer.working.status === 'running'}<span class="size-2 shrink-0 rounded-full bg-(--accent-2) motion-safe:animate-pulse" aria-hidden="true"></span>{/if}
				{answerWorkLabel(answer.working, answer.at, now)}
			{:else}
				<span>{answer.coordinatorTitle}</span><span aria-hidden="true">·</span><time datetime={answer.at}>{when}</time><span aria-hidden="true">·</span><span class="font-mono text-[0.6875rem] text-(--chat-fg-subtle)">{answer.id}</span>
			{/if}
		</p>
		{#if answer.working}
			<p class="text-[0.9375rem] leading-relaxed text-(--chat-fg)">{answer.question}</p>
		{:else}
			{#key replyStamp}
				<div class:fresh={replyStamp !== firstStamp}>
					{#if asked}<p class="asked mb-3.5 inline-block max-w-full rounded-2xl px-3.5 py-1.5 text-sm leading-snug break-words whitespace-pre-line" aria-label="You asked">{asked}</p>{/if}
					<Markdown source={answer.answer} />
				</div>
			{/key}
		{/if}

		{#if taskIds.length || (!answer.taskId && !answer.working)}
			<div class="-mx-2.5 mt-4" aria-label="Related tasks" role="group">
				{#each taskIds as id (id)}
					<AnswerTaskRow {id} task={tasks.find(task => task.id === id)} href={taskHref(id)} prefix={answerTaskPrefix(answer, id)} onclick={onleave} fresh={id === answer.taskId && !firstTaskIds.includes(id)} />
				{/each}
				{#if !answer.taskId && !answer.working}
					<button type="button" class="make-task grid min-h-10 w-full grid-cols-[1.125rem_minmax(0,1fr)_auto] items-center gap-2 rounded-xl px-2.5 text-left text-sm font-medium text-(--accent-2) hover:bg-(--chat-surface) disabled:opacity-40" disabled={!idle} onclick={() => act(async () => {
						const taskId = await catalogue.requests.turnIntoTask(answer.id);
						onopenTask(taskId);
					})}><Plus size={16} class="justify-self-center" /><span>Turn into a task</span><span></span></button>
				{/if}
			</div>
		{/if}

		{#if !answer.working}
			<p class="mt-2 flex min-h-10 items-center justify-between gap-2.5 text-xs text-(--chat-fg-muted)">
				<span>A snapshot. It does not update.</span>
				<button type="button" class="quiet-button -mr-2.5 gap-1.5 rounded-xl px-2.5 text-[0.84375rem] font-medium text-(--accent-2) hover:bg-(--accent-2)/10 disabled:opacity-40" disabled={!idle || awaitingReply} onclick={() => ask()}><RefreshCw size={15} />Ask again</button>
			</p>
		{/if}
		{#if awaitingReply}
			<p class="flex items-center gap-2 py-2 text-[0.8125rem] text-(--chat-fg-muted)" role="status"><span class="size-2 shrink-0 rounded-full bg-(--accent-2) motion-safe:animate-pulse" aria-hidden="true"></span>Sent to {answer.coordinatorTitle}. The new reply will appear here when it is ready.</p>
		{/if}
		{#if error}<p class="mt-2 text-sm text-(--chat-danger)" role="alert">{error}</p>{/if}
		{#if readError}
			<p class="mt-2 text-sm text-(--chat-danger)" role="alert">Could not mark this answer read: {readError}
				<button class="font-medium underline" onclick={() => markRead(answer.id)}>Retry</button>
			</p>
		{/if}

		{#if answer.exchanges.length}
			<button type="button" class="earlier-toggle -ml-2 mt-0.5 inline-flex h-9 items-center gap-1.5 rounded-xl py-0 pr-2.5 pl-1.5 text-[0.8125rem] text-(--chat-fg-muted) hover:bg-(--chat-surface) hover:text-(--chat-fg)" aria-expanded={earlierOpen} aria-controls="answer-earlier-replies" onclick={() => earlierOpen = !earlierOpen}><ChevronRight size={15} class="chevron {earlierOpen ? 'rotate-90' : ''}" />{answer.exchanges.length} earlier {answer.exchanges.length === 1 ? 'reply' : 'replies'}</button>
			<div id="answer-earlier-replies" class="fold" class:open={earlierOpen} inert={!earlierOpen}>
				<div>
					{#each answer.exchanges as exchange}
						<section class="py-2 pb-2.5">
							<p class="text-sm leading-snug font-semibold">{exchange.question}</p>
							<p class="mt-px mb-1.5 text-xs text-(--chat-fg-muted)">{exchange.coordinatorTitle} · <time datetime={exchange.at}>{answerWhen(exchange.at, now)}</time></p>
							<Markdown source={exchange.answer} />
						</section>
					{/each}
				</div>
			</div>
		{/if}
	</div>

	{#if !answer.working}
		<div class="composer sticky bottom-0 z-10 px-3.5 pt-1.5 pb-3.5 sm:px-[1.375rem]">
			<form class="field flex min-h-[2.875rem] items-end gap-1.5 rounded-[1.4375rem] bg-(--chat-surface) py-[0.3125rem] pr-[0.3125rem] pl-4 focus-within:bg-(--chat-surface-2)" onsubmit={submit}>
				<textarea bind:value={question} rows="1" aria-label="Follow-up question" placeholder="Ask a follow-up…" disabled={!ready || acting} autocomplete="off"
					onkeydown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) submit(event); }}
					class="min-w-0 flex-1 resize-none self-center border-0 bg-transparent py-1 text-base leading-snug text-(--chat-fg) outline-none placeholder:text-(--chat-fg-muted)"></textarea>
				<button type="submit" class="send flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-30" aria-label="Send follow-up" disabled={!idle || !question.trim()}><ArrowUp size={18} /></button>
			</form>
		</div>
	{/if}
</article>

<style>
	.answer-page :global(.bar-icon) { display: inline-flex; width: 2.5rem; height: 2.5rem; align-items: center; justify-content: center; border-radius: 999px; color: var(--chat-fg-muted); transition: background-color .25s, color .25s, transform .25s cubic-bezier(.2, .75, .2, 1); }
	.answer-page :global(.bar-icon:hover:not(:disabled)), .answer-page :global(.bar-icon[data-state='open']) { background: var(--chat-surface); color: var(--chat-fg); }
	.answer-page :global(.bar-icon:active:not(:disabled)) { transform: scale(.92); }
	.answer-page :global(.bar-icon:disabled) { opacity: .4; }
	.answer-page :global(.bar-icon.accent) { color: var(--accent-2); }
	.answer-page :global(.bar-icon:focus-visible), .answer-page button:focus-visible, .answer-page a:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 1px; }
	:global(.pin-icon) { transition: transform .45s cubic-bezier(.2, .75, .2, 1), fill .3s; }
	:global(.pin-icon.pinned) { fill: currentColor; transform: rotate(-18deg) scale(1.06); }
	.quiet-button { display: inline-flex; height: 2.25rem; align-items: center; transition: background-color .25s, opacity .25s, transform .25s cubic-bezier(.2, .75, .2, 1); white-space: nowrap; }
	.quiet-button:active:not(:disabled) { transform: scale(.97); }
	.asked { background: var(--chat-user-bubble); }
	.fresh { animation: answer-fresh .55s cubic-bezier(.2, .75, .2, 1) both; }
	@keyframes answer-fresh { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
	.answer-page :global(.chevron) { transition: transform .35s cubic-bezier(.2, .75, .2, 1); }
	/* Everything that opens, opens slowly and evenly. */
	.fold { display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows .38s cubic-bezier(.2, .75, .2, 1), opacity .3s; }
	.fold.open { grid-template-rows: 1fr; opacity: 1; }
	.fold > div { min-height: 0; overflow: hidden; visibility: hidden; transition: visibility 0s .38s; }
	.fold.open > div { visibility: visible; transition-delay: 0s; }
	.composer::before { content: ''; position: absolute; inset: -1.25rem 0 auto; height: 1.25rem; background: linear-gradient(transparent, var(--chat-bg)); pointer-events: none; }
	.composer { background: var(--chat-bg); }
	.field { transition: background-color .3s, box-shadow .3s; }
	.field:focus-within { box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent-2) 38%, transparent); }
	.field textarea { field-sizing: content; max-height: 8rem; }
	.send { transition: opacity .3s, transform .3s cubic-bezier(.2, .75, .2, 1); }
	.send:disabled { transform: scale(.9); }
	@container answers (min-width: 860px) { .answer-back { display: none; } }
	@media (prefers-reduced-motion: reduce) {
		.fold, .fold > div, .field, .send, :global(.pin-icon), .answer-page :global(.chevron), .answer-page :global(.bar-icon) { transition: none; }
		.fresh { animation: none; }
	}
</style>
