<!--
	Who works on the task and on what. A request lists its parts with their workers in one list; a task without parts
	shows its one worker with the plan open, or a row for each of several workers.
-->
<script lang="ts">
	import BanIcon from '@lucide/svelte/icons/ban';
	import CheckIcon from '@lucide/svelte/icons/check';
	import CircleIcon from '@lucide/svelte/icons/circle';
	import CircleDashedIcon from '@lucide/svelte/icons/circle-dashed';
	import CircleHelpIcon from '@lucide/svelte/icons/circle-help';
	import ClockIcon from '@lucide/svelte/icons/clock';
	import LockIcon from '@lucide/svelte/icons/lock';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import type { HarnessClient } from '@kemiri/client';
	import type { Artifact, BoardTask, BoardTaskWorker, WorkerSummary } from '@kemiri/protocol';
	import { activityMinute } from '#lib/activity-minute.js';
	import { splitMedia } from '#lib/media-gallery.js';
	import { artifactTitle } from '#lib/artifacts.js';
	import { relativeTime } from '#lib/relative-time.js';
	import { DONE_PARTS_SHOWN, partCounts, type PartRow, type PartStanding, type TaskWork } from '#lib/task-part-rows.js';
	import { currentWork, durationWords, finishedPartsHeading, isActiveWorker, latestEndedWorker, workerCountWords, workerReason, workersHeading } from '#lib/task-workers.js';
	import type { TaskPageStage } from '#lib/task-view/page-sections.js';
	import ArtifactDialog from '../artifacts/ArtifactDialog.svelte';
	import ArtifactThumb from '../artifacts/ArtifactThumb.svelte';
	import Markdown from '../markdown/Markdown.svelte';
	import PlanProgressBar from './PlanProgressBar.svelte';
	import WorkRow from './WorkRow.svelte';
	import WorkerDetails from './WorkerDetails.svelte';
	import WorkerPlanSteps from './WorkerPlanSteps.svelte';

	let { task, stage, work, nextLine, artifacts, client, backendId, projectId, projectWorkers, workerHref, taskHref }: {
		task: BoardTask;
		stage: TaskPageStage;
		work: TaskWork;
		nextLine?: string;
		artifacts: readonly Artifact[];
		client: HarnessClient;
		backendId: string;
		projectId: string;
		projectWorkers: readonly WorkerSummary[];
		workerHref: (worker: WorkerSummary) => string;
		taskHref: (id: string) => string;
	} = $props();

	const { ownWorkers, parts, partWorkers, counts } = $derived(work);
	const active = $derived(ownWorkers.filter(isActiveWorker));
	const latestEnded = $derived(latestEndedWorker(ownWorkers));
	const soloWorker = $derived(parts.length === 0 && active.length === 1 ? active[0] : undefined);
	const { done, dropped, total } = $derived(partCounts(parts));
	const finished = $derived(stage === 'finished' && counts.active === 0);
	const heading = $derived(finished ? finishedPartsHeading(done, total, dropped) : workersHeading(counts.active, total));
	const countWords = $derived(finished || (soloWorker && !workerReason(soloWorker)) ? [] : workerCountWords(counts, [...active, ...partWorkers], $activityMinute));
	const fact = $derived(finished ? counts.total ? `${counts.total} ${counts.total === 1 ? 'worker' : 'workers'}` : ''
		: parts.length ? done ? `${done} done` : '' : soloWorker?.runStartedAt ? durationWords(soloWorker.runStartedAt, $activityMinute) : '');

	const openRows = $state<Record<string, boolean>>({});
	let showAllDone = $state(false);
	let showReported = $state(false);
	const doneRows = $derived(parts.filter(row => row.standing === 'done'));
	const foldedDone = $derived(showAllDone || doneRows.length <= DONE_PARTS_SHOWN + 1 ? 0 : doneRows.length - DONE_PARTS_SHOWN);
	const shownParts = $derived(foldedDone ? parts.filter(row => row.standing !== 'done' || doneRows.indexOf(row) < DONE_PARTS_SHOWN) : parts);

	// A part that finishes while the page is open lights up once in its new place.
	let previousStanding: Map<string, PartStanding> | undefined;
	let justFinished = $state<string[]>([]);
	$effect(() => {
		const standing = new Map(parts.map(row => [row.id, row.standing]));
		const finishedNow = previousStanding ? parts.filter(row => row.standing === 'done' && previousStanding!.has(row.id) && previousStanding!.get(row.id) !== 'done').map(row => row.id) : [];
		if (finishedNow.length) justFinished = finishedNow;
		previousStanding = standing;
	});
	const finishedNews = $derived(parts.filter(row => justFinished.includes(row.id)).map(row => `Done: ${row.title}.`).join(' '));

	const standingWords: Record<PartStanding, string> = { active: 'Working', failed: 'Failed', needs_you: 'Needs you', idle: 'No worker', waiting: 'Waiting', done: 'Done', dropped: 'Dropped' };
	const standingIcons = { failed: TriangleAlertIcon, needs_you: CircleHelpIcon, idle: CircleDashedIcon, done: CheckIcon, dropped: BanIcon };
	const waitingIcons: Partial<Record<PartRow['state'], typeof LockIcon>> = { blocked_by_task: LockIcon, waiting_outside: ClockIcon };
	const rowIcon = (row: PartRow) => row.standing === 'active' ? undefined : row.standing === 'waiting' ? waitingIcons[row.state] ?? CircleIcon : standingIcons[row.standing];
	const standingTones: Partial<Record<PartStanding, string>> = { done: 'text-(--chat-success)!', failed: 'text-(--chat-danger)!', needs_you: 'text-(--task-quiet-text)!' };
	function rowWords(row: PartRow): string {
		return row.activeWorkers.length && row.activeWorkers.every(worker => worker.state === 'quiet') ? 'Quiet' : standingWords[row.standing];
	}
	/** One worker among several on a task is named by what it does, never by its internal name. */
	function workerRowTitle(worker: BoardTaskWorker): string {
		if (parts.length) return 'The request as a whole';
		return worker.title && worker.title !== task.title ? worker.title : currentWork(worker) ?? 'Working';
	}
	const partPictures = (row: PartRow) => splitMedia(artifacts.filter(artifact => artifact.partIds?.includes(row.id))).media.slice(0, 3);
	let preview = $state<Artifact>();
	let previewOpen = $state(false);
</script>

{#snippet details(worker: BoardTaskWorker, workerTask: BoardTask | undefined)}
	<WorkerDetails {worker} task={workerTask} {backendId} {projectId} {projectWorkers} {workerHref} />
{/snippet}

{#snippet openedPart(row: PartRow)}
	{@const detailed = row.activeWorkers.length ? row.activeWorkers : row.latestEndedWorker ? [row.latestEndedWorker] : []}
	{#snippet proof()}{@render partProof(row)}{/snippet}
	{#snippet openPart()}<a class="task-text-action" href={taskHref(row.id)}>Open the part</a>{/snippet}
	{#each detailed as worker, index (worker.id)}
		{@const last = index === detailed.length - 1}
		<WorkerDetails {worker} task={row.task} {backendId} {projectId} {projectWorkers} {workerHref} beforeActions={last ? proof : undefined} moreActions={last ? openPart : undefined} />
	{:else}
		{@render proof()}
		<p class="task-actions-line">{@render openPart()}</p>
	{/each}
{/snippet}

{#snippet partProof(row: PartRow)}
	{@const pictures = partPictures(row)}
	{#if row.facts.length || row.failedChecks}
		<p class="text-sm text-(--chat-fg-muted)">{#if row.failedChecks}<span class="text-(--chat-danger)">{row.failedChecks} {row.failedChecks === 1 ? 'check' : 'checks'} failed</span>{row.facts.length ? ', ' : ''}{/if}{row.facts.join(', ')}</p>
	{/if}
	{#if pictures.length}
		<ul class="part-pictures" role="list">
			{#each pictures as picture (picture.id)}
				<li><button type="button" aria-label="Open {artifactTitle(picture)}" title={artifactTitle(picture)} onclick={() => { preview = picture; previewOpen = true; }}>
					<ArtifactThumb artifact={picture} {client} class="aspect-video w-full" />
				</button></li>
			{/each}
		</ul>
	{/if}
{/snippet}

<section class="task-section" aria-labelledby="task-work-heading" data-reading-block="work" data-task-work>
	<header class="task-section-header">
		<h2 id="task-work-heading">{heading}</h2>
		{#if parts.length}<span class="sr-only" role="status">{finishedNews}</span>{/if}
		{#if fact}<span class="task-section-fact">{#if soloWorker && !finished}<span class="sr-only">for </span>{/if}{fact}</span>{/if}
	</header>
	{#if countWords.length}
		<ul class="worker-counts" role="list" aria-label="Workers by state">
			{#each countWords as count (count.state)}<li class={count.state}><span class="worker-dot {count.state}" aria-hidden="true"></span>{count.text}</li>{/each}
		</ul>
	{/if}

	{#if soloWorker}
		{@const reason = workerReason(soloWorker)}
		{@const reported = !!task.live?.lines.some(line => (line.kind === 'result' || line.kind === 'fact') && line.actor.conversationId === soloWorker.conversationId)}
		<div class="solo-worker">
			{#if reason}<p class="solo-reason {soloWorker.state}">{reason}</p>{/if}
			{#if soloWorker.plan}
				<PlanProgressBar plan={soloWorker.plan} quiet={soloWorker.state === 'quiet'} wide />
				<div class="solo-plan"><WorkerPlanSteps plan={soloWorker.plan} quiet={soloWorker.state === 'quiet'} /></div>
			{:else if !soloWorker.pulse}<p class="text-(--chat-fg-muted)">It has not written a plan yet.</p>{/if}
			<WorkerDetails worker={soloWorker} {task} {backendId} {projectId} {projectWorkers} {workerHref} showPlan={false} showReported={showReported || !soloWorker.plan}>
				{#snippet moreActions()}
					{#if soloWorker.plan && (reported || soloWorker.pulse)}
						<button type="button" class="task-text-action" aria-expanded={showReported} onclick={() => { showReported = !showReported; }}>{showReported ? 'Hide what it did' : 'What it did so far'}</button>
					{/if}
				{/snippet}
			</WorkerDetails>
		</div>
	{:else if parts.length || active.length}
		<ul class="work-rows" role="list">
			{#each active as worker (worker.id)}
				<WorkRow id={`worker:${worker.id}`} title={workerRowTitle(worker)} stateWords={worker.state === 'quiet' ? 'Quiet' : worker.state === 'waiting' ? 'Waiting' : 'Working'}
					workers={[worker]} now={$activityMinute} open={!!openRows[worker.id]} ontoggle={() => { openRows[worker.id] = !openRows[worker.id]; }}>
					{@render details(worker, task)}
				</WorkRow>
			{/each}
			{#each shownParts as row (row.id)}
				<WorkRow id={row.id} title={row.title} stateWords={rowWords(row)} icon={rowIcon(row)}
					iconClass={standingTones[row.standing]} note={row.note} noteClass={row.standing === 'failed' ? 'text-(--chat-danger)!' : row.standing === 'needs_you' ? 'font-medium! text-(--task-quiet-text)!' : ''}
					context={row.parentTitle && `Part of “${row.parentTitle}”`} workers={row.activeWorkers} now={$activityMinute}
					open={!!openRows[row.id]} justFinished={justFinished.includes(row.id)} ontoggle={() => { openRows[row.id] = !openRows[row.id]; }}>
					{@render openedPart(row)}
				</WorkRow>
			{/each}
		</ul>
		{#if foldedDone}<button type="button" class="task-text-action mt-2" onclick={() => { showAllDone = true; }}>Show {foldedDone} more finished {foldedDone === 1 ? 'part' : 'parts'}</button>{/if}
	{:else if latestEnded}
		<div class="solo-worker">
			<p class={latestEnded.state === 'failed' ? 'text-(--chat-danger)' : 'text-(--chat-fg-muted)'}>{workerReason(latestEnded) ?? `The last one ${latestEnded.state === 'stopped' ? 'was stopped' : 'finished'}${latestEnded.endedAt ? ` ${relativeTime(latestEnded.endedAt, $activityMinute)}` : ''}.`}</p>
			{@render details(latestEnded, undefined)}
		</div>
	{/if}
	{#if nextLine}<div class="next-line"><h3>Next</h3> <Markdown source={nextLine} inline /></div>{/if}
</section>
<ArtifactDialog artifact={preview} {client} bind:open={previewOpen} />

<style>
	.worker-counts { display: flex; flex-wrap: wrap; gap: 0.2rem 1.1rem; margin: -0.35rem 0 0.7rem; font-size: 0.9375rem; }
	.worker-counts li { display: inline-flex; align-items: center; gap: 0.5rem; }
	.worker-counts .quiet { color: var(--task-quiet-text); }
	.worker-counts .failed { color: var(--chat-danger); }
	.work-rows { border-top: 1px solid var(--chat-border); }
	.solo-worker { display: grid; gap: 0.7rem; justify-items: start; }
	.solo-worker > :global(.plan-progress) { width: 100%; }
	.solo-reason { font-weight: 550; }
	.solo-reason.quiet { color: var(--task-quiet-text); }
	.part-pictures { display: flex; gap: 0.6rem; }
	.part-pictures li { flex: 0 1 9rem; min-width: 0; }
	.part-pictures button { display: block; width: 100%; overflow: hidden; border-radius: 0.625rem; border: 1px solid var(--chat-border); cursor: pointer; }
	.part-pictures button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; }
	.next-line { margin-top: 0.85rem; font-size: 0.9375rem; color: var(--chat-fg-muted); }
	.next-line h3 { display: inline; margin-right: 0.35rem; font-weight: 650; color: var(--chat-fg); }
	.next-line :global(*) { display: inline; }
</style>
