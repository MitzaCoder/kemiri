<!-- An opened worker: what it runs, its plan, what it reported, its model and the way to its chat. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { BoardTask, BoardTaskWorker, WorkerSummary } from '@kemiri/protocol';
	import { durationWords, isActiveWorker, workerTranscript } from '#lib/task-workers.js';
	import RunningCommand from './RunningCommand.svelte';
	import WorkerPlanSteps from './WorkerPlanSteps.svelte';
	import WorkerResults from './WorkerResults.svelte';

	let { worker, task, backendId, projectId, projectWorkers, workerHref, showPlan = true, showReported = true, beforeActions, moreActions }: {
		worker: BoardTaskWorker; task?: BoardTask; backendId: string; projectId: string; projectWorkers: readonly WorkerSummary[];
		workerHref: (worker: WorkerSummary) => string; showPlan?: boolean;
		/** What it runs and what it reported. */
		showReported?: boolean;
		beforeActions?: Snippet;
		moreActions?: Snippet;
	} = $props();
	const active = $derived(isActiveWorker(worker));
	const transcript = $derived(workerTranscript(worker, projectWorkers));
	const ran = $derived(worker.runStartedAt && worker.endedAt ? durationWords(worker.runStartedAt, Date.parse(worker.endedAt)) : undefined);
</script>

{#if active && showReported && worker.pulse}<RunningCommand pulse={worker.pulse} />{/if}
{#if active && showPlan && worker.plan}<WorkerPlanSteps plan={worker.plan} quiet={worker.state === 'quiet'} />{/if}
{#if active && showReported && task?.live}<WorkerResults lines={task.live.lines} {backendId} {projectId} taskId={task.id} conversationId={worker.conversationId} />{/if}
{@render beforeActions?.()}
{#if worker.model || transcript || moreActions}
	<p class="task-actions-line">
		{#if worker.model}<span class="text-sm text-(--chat-fg-muted) [overflow-wrap:anywhere]">{transcript?.modelNote ?? worker.model.modelId}{#if ran}, {ran}{/if}</span>{/if}
		{#if transcript}<a class="task-text-action" href={workerHref(transcript)}>Read its chat</a>{/if}
		{@render moreActions?.()}
	</p>
{/if}
