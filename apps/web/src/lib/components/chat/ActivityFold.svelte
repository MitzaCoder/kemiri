<script lang="ts">
	import { useTaskLinks } from '#lib/task-links.svelte.js';
	import type { Snippet } from 'svelte';
	import type { WorkerSummary } from '@kemiri/protocol';
	import type { TranscriptItem } from '#lib/transcript.js';
	import { disclosureTarget, type ActivityFold } from '#lib/chat/clean-transcript.js';
	import { clockTime } from '#lib/chat/time.js';
	import type { ThreadMessageLinks } from '#lib/thread-messages.js';
	import ActivityDisclosure from './ActivityDisclosure.svelte';

	let { fold, workers, messageLinks, messageAnchor, renderItems }: {
		fold: ActivityFold; workers: readonly WorkerSummary[]; messageLinks?: ThreadMessageLinks; messageAnchor?: string;
		renderItems: Snippet<[TranscriptItem[]]>;
	} = $props();
	const links = useTaskLinks();
	const event = $derived(fold.headline);
	const title = $derived.by(() => {
		if (event.kind === 'report') {
			const worker = workers.find(w => w.id === event.workerId);
			return `Worker finished · ${[worker?.taskId, (worker?.taskId && links()?.title(worker.taskId)) || worker?.title].filter(Boolean).join(' ') || event.workerId}`;
		}
		if (event.kind === 'checkin') {
			const n = fold.groups[0]?.checks ?? 1;
			return `Checked on the worker${n > 1 ? ` · ${n} times` : ''}`;
		}
		if (event.kind === 'threadMessage' || event.kind === 'thread') {
			if (event.kind === 'thread' && !event.threadId && event.notice.kind === 'message') return `From ${event.notice.from}`;
			const from = event.kind === 'threadMessage' ? event.message.from : event.threadId;
			const who = from && (messageLinks?.thread(from)?.title || from);
			return event.kind === 'threadMessage' && event.message.kind === 'reply' ? `${who} replied` : `From ${who}`;
		}
		return event.kind === 'board' && event.summary.startsWith('You answered') ? 'You answered a question' : 'Board updated';
	});
	const start = $derived(fold.start === undefined ? '' : clockTime(fold.start));
	const end = $derived(fold.end === undefined ? '' : clockTime(fold.end));
</script>

<div class="-my-2 flex min-w-0 flex-col items-start gap-2 sm:ml-[2.65rem]">
	<ActivityDisclosure target={disclosureTarget(fold.groups.flatMap(g => g.items), messageAnchor)}>
		{#snippet label()}
			<span class="size-1.5 shrink-0 rounded-full {event.kind === 'report' ? 'bg-emerald-500' : event.kind === 'checkin' ? 'bg-(--chat-fg-subtle)' : 'bg-(--accent-2)'}"></span>
			<span class="truncate" title={title}>{title}</span>
			{#if fold.more}<span class="shrink-0">+{fold.more} more</span>{/if}
			<span class="shrink-0 tabular-nums text-(--chat-fg-subtle)">{start}{end !== start ? `–${end}` : ''}</span>
		{/snippet}
		{#each fold.groups as group (group.key)}
			{#if group.checks > 1}
				<ActivityDisclosure target={disclosureTarget(group.items, messageAnchor)}>
					{#snippet label()}{group.checks} check-ins{/snippet}
					{@render renderItems(group.items)}
				</ActivityDisclosure>
			{:else}
				{@render renderItems(group.items)}
			{/if}
		{/each}
	</ActivityDisclosure>
</div>
