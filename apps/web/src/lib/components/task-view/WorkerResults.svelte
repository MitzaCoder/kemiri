<!-- What one worker reported so far, newest first, with a mark where the reader last looked. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import type { BoardLiveLine } from '@kemiri/protocol';
	import { activityMinute } from '#lib/activity-minute.js';
	import { liveSeenKey, reportedLiveLines, visitLiveTrail } from '#lib/task-live.js';
	import TaskLiveLine from '../TaskLiveLine.svelte';

	let { lines, backendId, projectId, taskId, conversationId }: {
		lines: readonly BoardLiveLine[]; backendId: string; projectId: string; taskId: string; conversationId: number;
	} = $props();
	const reported = $derived(reportedLiveLines(lines, conversationId));
	const newestFirst = $derived(reported.toReversed());
	const SHOWN = 3;
	let showEarlier = $state(false);
	let unseen = $state(0);
	let arrived = $state<string[]>([]);
	let visibility = $state<DocumentVisibilityState>('hidden');
	let visit: ReturnType<typeof visitLiveTrail> | undefined;

	$effect(() => {
		const update = () => { visibility = document.visibilityState; };
		update();
		document.addEventListener('visibilitychange', update);
		return () => document.removeEventListener('visibilitychange', update);
	});
	$effect(() => {
		if (visibility !== 'visible') { visit = undefined; arrived = []; return; }
		const seen = reported;
		const key = liveSeenKey(backendId, projectId, taskId, conversationId);
		untrack(() => {
			visit ??= visitLiveTrail({ getItem: key => localStorage.getItem(key), setItem: (key, id) => localStorage.setItem(key, id) }, key);
			const next = visit(seen);
			unseen = next.unseen;
			if (next.arrived.length) arrived = next.arrived;
		});
	});
</script>

{#if newestFirst.length}
	<ul role="list" class="grid gap-2" aria-label="Results so far">
		{#each showEarlier ? newestFirst : newestFirst.slice(0, SHOWN) as line, index (line.id)}
			{#if index > 0 && index === unseen}<li class="unseen"><span aria-hidden="true">↑</span> New since you looked</li>{/if}
			<TaskLiveLine {line} now={$activityMinute} arrived={arrived.includes(line.id)} />
		{/each}
	</ul>
	{#if newestFirst.length > SHOWN && !showEarlier}
		<button type="button" class="task-text-action" onclick={() => { showEarlier = true; }}>{newestFirst.length - SHOWN} earlier</button>
	{/if}
{/if}

<style>
	.unseen { display: flex; align-items: center; gap: 0.5rem; color: var(--chat-fg-muted); font-size: 0.8125rem; }
	.unseen::before, .unseen::after { content: ''; flex: 1; border-top: 1px solid var(--chat-border); }
</style>
