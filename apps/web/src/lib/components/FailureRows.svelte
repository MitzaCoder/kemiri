<script lang="ts">
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { page } from '$app/state';
	import type { AttentionFailure } from '@kemiri/protocol';
	import type { ProjectBoard } from '#lib/board.svelte.js';
	import { projectHref, threadHref, workerHref } from '#lib/backends.js';
	import { Button } from './ui/button/index.js';

	/** Failed workers, jobs and coordinators that no task row stands for, as list items. */
	let { board, failures }: { board: ProjectBoard | undefined; failures: readonly AttentionFailure[] } = $props();
	let dismissing = $state<string>();
	let dismissError = $state<string>();

	function failureHref(failure: AttentionFailure): string {
		const backendId = page.params.backend ?? '';
		const projectId = board?.projectId ?? '';
		const threadId = failure.threadId === 'main' ? undefined : failure.threadId;
		if (failure.workerId) return workerHref(backendId, projectId, failure.workerId, threadId);
		return threadId ? threadHref(backendId, projectId, threadId) : projectHref(backendId, projectId);
	}

	async function dismissFailure(failure: AttentionFailure) {
		if (dismissing !== undefined) return;
		dismissing = failure.id;
		dismissError = undefined;
		try { await board?.acknowledgeFailure(failure.id); }
		catch { dismissError = 'Could not dismiss the failure. Try again.'; }
		finally { dismissing = undefined; }
	}
</script>

{#each failures as failure (failure.id)}
	<li class="flex min-h-11 items-center gap-1 px-2 py-1 text-sm">
		<a class="flex min-w-0 flex-1 items-center gap-2 rounded-md p-1 hover:underline" href={failureHref(failure)}>
			<TriangleAlertIcon class="size-4 shrink-0 text-(--chat-fg-muted)" />
			<span>{failure.kind === 'worker' ? 'A worker failed' : failure.kind === 'job' ? 'A job failed' : 'A coordinator failed'}: {failure.title}</span>
		</a>
		<Button size="sm" variant="ghost" aria-label="Dismiss failure: {failure.title}" disabled={dismissing !== undefined} onclick={() => dismissFailure(failure)}>Dismiss</Button>
	</li>
{/each}
{#if dismissError}<li role="alert" class="px-2 py-1 text-sm">{dismissError}</li>{/if}
