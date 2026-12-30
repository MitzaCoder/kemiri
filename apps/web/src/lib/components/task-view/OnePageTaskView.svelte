<!--
	The task page in one column. What moves comes first: the work while it runs, the answer and the files once it ended.
	The order of each stage is in task-view/page-sections.ts.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import CheckIcon from '@lucide/svelte/icons/check';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import ClockIcon from '@lucide/svelte/icons/clock';
	import GitCompareArrowsIcon from '@lucide/svelte/icons/git-compare-arrows';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import XIcon from '@lucide/svelte/icons/x';
	import AdminCards from '#lib/components/AdminCards.svelte';
	import BoardQuestionCard from '#lib/components/BoardQuestionCard.svelte';
	import LaterMenu from '#lib/components/LaterMenu.svelte';
	import ReportSection from '#lib/components/ReportSection.svelte';
	import ReportStaleAction from '#lib/components/ReportStaleAction.svelte';
	import TaskActivity from '#lib/components/TaskActivity.svelte';
	import TaskDelivery from '#lib/components/TaskDelivery.svelte';
	import TaskDetailText from '#lib/components/TaskDetailText.svelte';
	import TaskFeedback from '#lib/components/TaskFeedback.svelte';
	import TaskRefs from '#lib/components/TaskRefs.svelte';
	import TaskRelations from '#lib/components/TaskRelations.svelte';
	import TaskReply from '#lib/components/TaskReply.svelte';
	import TaskStatusMenu from '#lib/components/TaskStatusMenu.svelte';
	import TaskUsage from '#lib/components/TaskUsage.svelte';
	import TaskWaitingForm from '#lib/components/TaskWaitingForm.svelte';
	import TaskApps from '#lib/components/apps/TaskApps.svelte';
	import TaskFiles from '#lib/components/artifacts/TaskFiles.svelte';
	import TaskText from '#lib/components/chat/TaskText.svelte';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { activityMinute } from '#lib/activity-minute.js';
	import { trackTaskComposer } from '#lib/alerts.svelte.js';
	import { answerRequests, answersWorkAndTasksSupported, canCopyToAnswers } from '#lib/answers.js';
	import { provideArtifactScope } from '#lib/artifacts.svelte.js';
	import { laterReturnLabel, taskLaterTarget } from '#lib/attention-later.js';
	import { splitRefMentions } from '#lib/refs.js';
	import { exactTime, relativeTime } from '#lib/relative-time.js';
	import { emptyFinishedResults } from '#lib/report-freshness.js';
	import { hasReportSection } from '#lib/report-sections.js';
	import { overlayScroll } from '#lib/scrollbars.js';
	import { acceptanceMarkdown, taskDetailState, taskNextPlacement } from '#lib/task-details.js';
	import { hasLinks, linkGroupsNotShownElsewhere, linkTarget, openFeedbackCount } from '#lib/task-relations.js';
	import type { TaskViewDesignProps } from '#lib/task-view/designs.js';
	import { showTaskReview, titleAboveBody } from '#lib/task-view/header.js';
	import { activityFact, checksFact, deliveryFact, linkedTasksFact, nextAsOneLine, notesFact, reportHeading, taskPageSections, taskPageStage, timeFact } from '#lib/task-view/page-sections.js';
	import { citedArtifactIds } from '#lib/task-files.js';
	import { rememberReadingPlace } from '#lib/task-view/reading-place.js';
	import { waitingSummary } from '#lib/task-waiting.js';
	import { latestEndedWorker, minutesWords, workerReason } from '#lib/task-workers.js';
	import { isSettled, taskDisplayToneClass, taskDisplayWords, taskRefs } from '#lib/tasks.js';
	import { formatTime } from '#lib/time-format.js';
	import DetailsRow from './DetailsRow.svelte';
	import TaskCoordinatorMove from './TaskCoordinatorMove.svelte';
	import TaskViewDesignMenu from './TaskViewDesignMenu.svelte';
	import TaskWorkSection from './TaskWorkSection.svelte';

	let { model, editor, compact, coordinatorMessages }: TaskViewDesignProps = $props();
	const {
		task, backend, projectId, board, tasks, previousTask, requestedId, editing, waitingForm, confirmDrop, closing, problem,
		needsYou, taskFieldsEnabled, fields, blockers, staleReport, failedChecks, artifacts,
		supportsLinks, feedbackEntries, feedbackLoading, feedbackBusy, feedbackProblem, timelineError, timelineEntries, timelineGroups,
		decided, questions, taskWorkers, now, taskLiveEnabled, delivery, owner, archivedLinks, partPage, taskDigest, derivedNotDone,
		work,
	} = $derived(model);
	const parts = $derived(work?.parts ?? []);
	const activeWorkers = $derived(work?.counts.active ?? 0);
	const stage = $derived(task ? taskPageStage(task, parts.length > 0, activeWorkers) : 'notStarted');
	const laterTarget = $derived(task && board?.laterEnabled && board.board ? taskLaterTarget(board.board, task) : undefined);
	const partClosureLabel = $derived(partPage?.closure
		? partPage.closure + (partPage.closure === 'Checked by the coordinator' && partPage.closedAt && Number.isFinite(Date.parse(partPage.closedAt))
			? ` · ${formatTime(partPage.closedAt, { hour: 'numeric', minute: '2-digit' })}` : '')
		: undefined);
	const partLabel = $derived(taskDigest ? model.artifactPartLabel : undefined);
	provideArtifactScope(() => ({ client: backend.client, projectId, available: backend.supports('artifacts'), reportSectionViews: backend.supports('task-report-section-views') }));
	const registerQuoteScope = $derived(model.registerQuoteScope);

	const finished = $derived(stage === 'finished');
	const nextPlacement = $derived(task && taskNextPlacement(task.report, task.status === 'review'));
	const showWork = $derived(parts.length > 0 || activeWorkers > 0 || (stage === 'underWay' && task?.status === 'in_progress'));
	/** A short Next stands under the running parts instead of in a section of its own. */
	const nextUnderParts = $derived(task && nextPlacement === 'next' && stage === 'underWay' && parts.length > 0 ? nextAsOneLine(task.report) : undefined);
	/** Only what the reader must act on is tinted. A task that waits for another task is not. */
	const cannotContinue = $derived(!!task && ((task.state?.kind === 'failed' && !model.raisedAttention) || (!!needsYou?.blocked && !!task.blockedReason?.trim())));
	const showNeedsYou = $derived(!!needsYou && (needsYou.ownerQuestions.length > 0 || needsYou.hasSteps || (needsYou.review && model.canClose) || cannotContinue));
	/** Names the cause, not the worker it happened to. */
	const failureText = $derived.by(() => {
		const ended = latestEndedWorker(work?.ownWorkers ?? []);
		return ended?.state === 'failed' ? workerReason(ended) : task?.state?.sentence?.text;
	});
	const raisedText = $derived.by(() => {
		const raised = model.raisedAttention;
		return raised && ((task?.state?.kind === 'failed' ? parts.find(part => part.id === raised.taskId)?.note : undefined) ?? raised.text);
	});
	const waitsForTasks = $derived(!cannotContinue && task && !isSettled(task.status) ? blockers : []);
	const waitsForOutside = $derived(!task ? undefined : task.status === 'waiting' && task.waiting ? waitingSummary(task)
		: task.state?.kind === 'waiting_outside' ? task.state.sentence?.text : undefined);
	const linkGroups = $derived(task ? linkGroupsNotShownElsewhere(task, tasks, archivedLinks ?? [], { parts: parts.length > 0, request: !!partPage, blockers: blockers.map(blocker => blocker.id) }) : []);
	const reviewVisible = $derived(showTaskReview(model.reviewCodeEnabled, delivery));

	let reopenNote = $state('');
	function openReopenForm(): void {
		reopenNote = '';
		model.showReopen();
	}
	let coordinatorMove = $state<ReturnType<typeof TaskCoordinatorMove>>();

	let answerCopy = $state<{ taskId: string; answerId?: string; error?: string }>();
	const canCopyAnswer = $derived(!!task && canCopyToAnswers(task, answersWorkAndTasksSupported(backend.features)) && !(answerCopy?.taskId === task.id && !answerCopy.error));
	async function copyToAnswers(): Promise<void> {
		if (!task) return;
		const taskId = task.id;
		answerCopy = { taskId };
		try { answerCopy = { taskId, answerId: await answerRequests(backend.client, projectId).copyFromTask(taskId) }; }
		catch (reason) { answerCopy = { taskId, error: reason instanceof Error ? reason.message : String(reason) }; }
		if (taskBody) taskBody.scrollTop = 0;
	}

	let taskBody = $state<HTMLElement | null>(null);
	let taskTitle = $state<HTMLElement | null>(null);
	let bar = $state<HTMLElement>();
	let titleScrolledAway = $state(false);
	$effect(() => {
		titleScrolledAway = false;
		if (!taskTitle || !taskBody) return;
		const title = taskTitle;
		title.focus({ preventScroll: true });
		// Start keyboard navigation at the bar, not halfway through the page.
		function startAtBar(event: KeyboardEvent) {
			if (event.target !== title || event.key !== 'Tab' || event.shiftKey) return;
			const first = bar?.querySelector<HTMLElement>('a[href], button:enabled');
			if (first) {
				event.preventDefault();
				first.focus();
			}
		}
		title.addEventListener('keydown', startAtBar);
		const observer = new IntersectionObserver(([entry]) => {
			titleScrolledAway = !!entry && titleAboveBody(entry);
		}, { root: taskBody });
		observer.observe(taskTitle);
		return () => {
			title.removeEventListener('keydown', startAtBar);
			observer.disconnect();
		};
	});
	$effect(() => {
		// Reveal the editor or status prompt even when the bar action was taken far down the page.
		if ((editing || waitingForm || confirmDrop || problem) && taskBody) taskBody.scrollTop = 0;
	});
	let reply = $state<{ focus(): void }>();
	$effect(() => reply && model.registerReply(reply));

	// A board push can move parts and whole sections. Hold on to what the reader sees, also where the browser does not.
	function keepReadingPlace(change: () => void): void {
		const restore = taskBody && rememberReadingPlace(taskBody);
		change();
		if (restore) void tick().then(() => restore(new Set()));
	}
	let shown: { viewKey: string; sections: string; standings: Map<string, string> } | undefined;
	$effect.pre(() => {
		const viewKey = model.viewTaskKey;
		const sections = taskPageSections(stage).join();
		const standings = new Map(parts.map(part => [`row:${part.id}`, part.standing]));
		void [task, needsYou, work, artifacts];
		const before = shown;
		shown = { viewKey, sections, standings };
		if (!taskBody || !before || before.viewKey !== viewKey) return;
		const restore = rememberReadingPlace(taskBody);
		const moved = new Set([...standings].flatMap(([id, standing]) => before.standings.get(id) === standing ? [] : [id]));
		if (before.sections !== sections) moved.add('work');
		void tick().then(() => { if (shown?.viewKey === viewKey) restore(moved); });
	});
</script>

{#snippet parentRequest()}
	{#if partPage}
		<a title={partPage.requestTitle ?? partPage.requestId} class="task-request-link min-w-0 max-w-full truncate rounded-md py-1 text-sm font-medium text-(--accent-2) hover:underline" href={model.taskHref(partPage.requestId)}>‹ {partPage.requestTitle ?? partPage.requestId}</a>
	{/if}
{/snippet}

{#if task}
	{#snippet introduction()}
		{#if compact}{@render parentRequest()}{/if}
		<Dialog.Title bind:ref={taskTitle} level={1} tabindex={-1} class="task-title leading-snug font-semibold break-words"
			>{#each splitRefMentions(task.title, model.refLinks) as piece, index (index)}{#if piece.href}<a
						href={piece.href}
						target="_blank"
						rel="noopener noreferrer"
						class="underline decoration-(--chat-border-strong) underline-offset-2 hover:decoration-current">{piece.text}</a
					>{:else}<TaskText text={piece.text} />{/if}{/each}</Dialog.Title
		>
		{#if fields?.goal && !(finished && fields.hasSummary)}<p class="task-goal">{fields.goal}</p>{/if}
		{#if fields?.hasSummary}<ReportSection {task} section="summary" class="task-summary" />{/if}
		{#key task.id}
			{#if taskRefs(task).length > 0}<div class="task-metadata"><TaskRefs refs={taskRefs(task)} {compact} /></div>{/if}
		{/key}
		{#if answerCopy?.taskId === task.id}
			{#if answerCopy.error}<p class="text-sm text-(--chat-danger)" role="alert">Could not copy to Answers: {answerCopy.error}</p>
			{:else}<p class="text-sm text-(--chat-fg-muted)" role="status">{#if answerCopy.answerId}Copied to Answers. <a class="task-text-action" href={`?answer=${answerCopy.answerId}`}>View answer</a>{:else}Copying to Answers…{/if}</p>{/if}
		{/if}
		{#if waitingForm}
			<TaskWaitingForm waiting={task.waiting} busy={closing} onsave={(note, until)=>model.setStatus('waiting',note,until)} oncancel={model.cancelWaiting}/>
		{:else if confirmDrop}
			<div class="flex flex-wrap items-center gap-2"><span class="text-xs"><TaskDetailText text={`Drop ${task.id}? It will not be done.`} /></span><Button variant="destructive" size="sm" disabled={closing} onclick={()=>model.setStatus('dropped')}>Drop it</Button><Button variant="ghost" size="sm" onclick={model.cancelDrop}>Keep</Button></div>
		{/if}
		{#if problem}
			<p class="text-xs text-(--chat-danger)" role="alert"><TaskDetailText text={problem} /></p>
		{/if}
	{/snippet}

	{#snippet questionCard(question: NonNullable<typeof needsYou>['ownerQuestions'][number])}
		<div id={`task-question-${encodeURIComponent(question.id)}`}><BoardQuestionCard {board} {question} {taskFieldsEnabled} plain askedBy={model.questionAskedBy(question)}
			onclarify={model.supportsClarify ? model.clarifyQuestion : undefined}
			onanswer={model.answerQuestion} /></div>
	{/snippet}

	{#snippet blockerList(ids: readonly string[])}
		<ul class="grid gap-1" role="list">
			{#each ids as id (id)}
				{@const target = linkTarget(id, tasks, archivedLinks)}
				{@const row = tasks.find(candidate => candidate.id === id)}
				{@const working = row ? model.activeWorkersOn(row) : 0}
				<li class="flex flex-wrap items-baseline gap-x-3.5 gap-y-0.5">
					<a class="font-semibold text-(--accent-2) hover:underline" href={model.taskHref(id)}><TaskDetailText text={target.title || id} focusable={false} /></a>
					{#if row}<span class="{taskDisplayToneClass(row)} inline-flex items-center gap-1.5 text-sm text-(--chat-fg-muted)"><span class="task-status-dot" aria-hidden="true"></span>{taskDisplayWords(row, tasks)}{#if working}, {working} {working === 1 ? 'worker' : 'workers'}{/if}</span>{/if}
				</li>
			{/each}
		</ul>
	{/snippet}

	{#snippet requestText()}
		{#if task.description.trim()}<Markdown source={task.description} class="task-detail-markdown" />
		{:else if !task.acceptance?.trim()}<p class="text-(--chat-fg-muted)">No request was written.</p>{/if}
	{/snippet}

	{#snippet attention()}
		{#if model.raisedAttention && task.state?.group !== 'later'}
			<section class="task-needs-you" aria-label="Needs you">
				<h2 class="task-detail-heading">Needs you</h2>
				<a class="underline underline-offset-2" href={model.raisedAttention.href}>{raisedText}</a>
				<p class="text-sm text-(--chat-fg-muted)">From the part “{model.raisedAttention.partTitle ?? model.raisedAttention.taskId}”</p>
			</section>
		{/if}
		{#if board && laterTarget?.later}
			<section class="task-quiet-panel" aria-label="Later">
				<div class="flex items-center gap-2 text-xs text-(--chat-fg-muted)">
					<ClockIcon size={15} aria-hidden="true" /><span class="flex-1">{laterReturnLabel(laterTarget.later)}</span>
					<LaterMenu target={laterTarget} save={board.setLater} />
				</div>
				{#each needsYou?.laterQuestions ?? [] as question (question.id)}{@render questionCard(question)}{/each}
			</section>
		{/if}
		{#if needsYou && showNeedsYou}
			{@const postponed = task.state?.group === 'later'}
			<section class={postponed ? 'task-quiet-panel' : 'task-needs-you'} aria-label={postponed ? 'Postponed actions' : 'Needs you'} id={postponed ? undefined : 'task-needs-you'} data-needs-you={postponed ? undefined : ''}>
				<h2 class="task-detail-heading">{postponed ? 'Postponed actions' : 'Needs you'}</h2>
				{#each needsYou.ownerQuestions as question (question.id)}{@render questionCard(question)}{/each}
				{#if needsYou.hasSteps}
					<div class="flex flex-col gap-3" id="task-steps" data-task-steps>
						<h3 class="font-semibold">Your steps</h3>
						<ReportSection {task} section="steps" />
					</div>
				{/if}
				{#if needsYou.review && model.canClose}
					<div class="flex flex-col gap-3">
						<h3 class="font-semibold">Check the work</h3>
						{#if nextPlacement === 'review'}<ReportSection {task} section="next" />{/if}
						<div class="flex flex-wrap gap-2">
							<Button class="min-h-11" disabled={closing} onclick={model.completeReview}>It works: close the task</Button>
							<Button class="min-h-11" variant="outline" onclick={model.focusReply}>Something is off…</Button>
						</div>
					</div>
				{/if}
				{#if cannotContinue}
					{#if task.blockedReason?.trim()}<Markdown source={task.blockedReason} class="task-detail-markdown" />
					{:else if failureText}<p>{failureText}</p>{/if}
					{#if blockers.length}
						<h3 class="font-semibold">Also waits for</h3>
						{@render blockerList(blockers.map(blocker => blocker.id))}
					{/if}
				{/if}
			</section>
		{/if}
		{#if waitsForTasks.length}
			<section class="task-waits-for" aria-label="Waits for">
				<p class="text-sm text-(--chat-fg-muted)">Waits for {waitsForTasks.length === 1 ? 'another task' : `${waitsForTasks.length} other tasks`}</p>
				{@render blockerList(waitsForTasks.map(blocker => blocker.id))}
			</section>
		{:else if waitsForOutside}
			<section class="task-waits-for" aria-label="Waits for"><p>{waitsForOutside}</p></section>
		{/if}
		{#if needsYou?.questionsForAgent.length}
			<section class="task-quiet-panel" aria-label="Questions waiting for the coordinator">
				<h2 class="task-detail-heading">{task.state?.checkingFeedbackId ? 'Question being checked' : 'Waiting for an agent reply'}</h2>
				{#each needsYou.questionsForAgent as question (question.id)}{@render questionCard(question)}{/each}
			</section>
		{/if}
	{/snippet}

	{#snippet reviewCode()}
		<button class="task-review" aria-label="Review code changes" title="Review code changes" onclick={model.openCodeReview}>
			<span class="task-meta-chip"><GitCompareArrowsIcon size={15}/><span>Review code</span></span>
		</button>
	{/snippet}

	{#snippet report()}
		{@const hasResults = hasReportSection(task.report, 'results')}
		{@const heading = hasResults ? reportHeading(task.report, stage) : finished ? 'Result' : 'So far'}
		{@const missing = emptyFinishedResults(task) && !fields?.hasSummary && !hasResults}
		{#if hasResults || staleReport || failedChecks || missing}
			<section class="task-section" aria-label={heading ?? 'Report'} data-reading-block="report" data-task-report>
				{#if heading}<header class="task-section-header"><h2>{heading}</h2></header>{/if}
				<div class="grid gap-4">
					{#if staleReport}
						<div class="task-stale-report flex flex-wrap items-center gap-x-1 text-sm text-(--chat-fg-muted)"><span>Report may be out of date.</span><ReportStaleAction {backend} {projectId} taskId={task.id} /></div>
					{/if}
					{#if failedChecks}<p class="text-(--chat-danger)">{failedChecks}</p>{/if}
					{#if hasResults}<div><ReportSection {task} section="results" /></div>
					{:else if missing}<p class="text-(--chat-fg-muted)">The work is finished, but no result was written.</p>{/if}
				</div>
			</section>
		{/if}
	{/snippet}

	{#snippet details()}
		<section class="task-section" aria-labelledby="task-details-heading">
			<h2 id="task-details-heading" class="sr-only">Details</h2>
			<ul class="border-t border-(--chat-border)" role="list">
				{#if stage !== 'notStarted' && (task.description.trim() || task.acceptance?.trim())}
					<DetailsRow topic="request" title="The request" fact={`From ${task.createdBy === 'user' ? 'you' : 'the coordinator'}, ${relativeTime(task.createdAt, $activityMinute)}`}>
						{@render requestText()}
						{#if task.acceptance?.trim()}<div><h4 class="mb-1 font-semibold">Done when</h4><Markdown source={acceptanceMarkdown(task.acceptance)} class="task-detail-markdown" /></div>{/if}
					</DetailsRow>
				{/if}
				{#if fields?.checks.length}
					{@const fact = checksFact(fields.checks)}
					<DetailsRow topic="checks" title="Checks" fact={fact.text} attention={fact.failed}>
						<ul role="list" class="flex flex-col gap-1.5">
							{#each fields.checks as check}
								<li class="flex items-baseline gap-2">
									{#if check.result === 'passed'}
										<CheckIcon class="size-4 shrink-0 self-start mt-1 text-(--chat-success)" aria-hidden="true" />
									{:else}
										<XIcon class="size-4 shrink-0 self-start mt-1 text-(--chat-danger)" aria-hidden="true" />
									{/if}
									<span><span class="sr-only">{check.result}: </span>{check.name}{#if check.count}{' '}<span class="text-(--chat-fg-muted)">· {check.count.toLocaleString()}</span>{/if}{#if check.note?.trim()}{' '}<span class="text-sm text-(--chat-fg-muted)">— {check.note}</span>{/if}</span>
								</li>
							{/each}
						</ul>
					</DetailsRow>
				{/if}
				{#if delivery || task.codeReview}
					<DetailsRow topic="delivery" title="Code and delivery" fact={deliveryFact(delivery, task.codeReview?.verdict)}>
						{#if task.codeReview}<p class={task.codeReview.verdict === 'approve' ? 'text-(--chat-success)' : 'text-(--chat-fg-muted)'}>{task.codeReview.verdict === 'approve' ? 'Code approved at reviewed versions' : 'Code changes requested'}</p>{/if}
						{#if delivery}<TaskDelivery {delivery} partTitle={model.partTitle} taskHref={model.taskHref} {projectId} taskId={task.id} changesClient={model.changesClient} />{/if}
						{#if reviewVisible}{@render reviewCode()}{/if}
					</DetailsRow>
				{/if}
				{#if decided.length}
					<DetailsRow topic="decided" title="Decided" fact={`${decided.length} ${decided.length === 1 ? 'decision' : 'decisions'}`}>
						<ul role="list" class="divide-y divide-(--chat-border)">
							{#each decided as row (row.id)}
								<li>
									<details>
										<summary class="task-fold gap-2 pr-2 text-sm font-medium">
											<ChevronRightIcon class="size-4 shrink-0" aria-hidden="true" />
											<span class="min-w-0 break-words"><TaskDetailText text={row.decision?.text ?? (row.question?.answer || 'Question answered')} focusable={false} /></span>
										</summary>
										<div class="flex flex-col gap-2 pb-3 pl-6 text-sm text-(--chat-fg-muted)">
											{#if row.question}
												<div><p class="text-xs font-semibold">Question</p><Markdown source={row.question.text} /></div>
												{#if row.decision && row.question.answer}<div><p class="text-xs font-semibold">Answer</p><Markdown source={row.question.answer} /></div>{/if}
												<p class="text-xs">{model.writerName({ author: 'user', threadId: null, workerId: null })} {#if row.question.answeredAt}· <time datetime={row.question.answeredAt}>{exactTime(row.question.answeredAt)}</time>{/if}</p>
											{:else}<p class="text-xs">{model.threadName(row.decision?.threadId ?? 'main')} · <time datetime={row.at}>{exactTime(row.at)}</time></p>{/if}
											{#if row.why}<Markdown source={row.why} />{/if}
										</div>
									</details>
								</li>
							{/each}
						</ul>
					</DetailsRow>
				{/if}
				{#if supportsLinks && (feedbackEntries.length || openFeedbackCount(task) || feedbackProblem || timelineError)}
					<DetailsRow topic="notes" title="Your notes" fact={feedbackProblem || timelineError ? 'Could not be read' : notesFact(task.feedback, feedbackEntries.length)} openAtFirst={openFeedbackCount(task) > 0}>
						<TaskFeedback entries={feedbackEntries} loading={feedbackLoading} busy={feedbackBusy}
							problem={feedbackProblem ?? timelineError} onset={model.setFeedback} threadName={model.threadName} />
					</DetailsRow>
				{/if}
				{#if linkGroups.length}
					<DetailsRow topic="links" title="Linked tasks" fact={linkedTasksFact(linkGroups)}>
						<TaskRelations {task} groups={linkGroups} hrefOf={model.taskHref} partsShownElsewhere={parts.length > 0} />
					</DetailsRow>
				{/if}
				{#if supportsLinks || task.snapshots || taskWorkers.length || now || coordinatorMessages}
					<DetailsRow topic="activity" title="Activity" fact={activityFact(task.updatedAt, $activityMinute, coordinatorMessages?.count ?? 0)}>
						<TaskActivity {board} {task} writerName={model.writerName} loading={supportsLinks && timelineEntries === undefined} error={timelineError}
							sources={{ entries: timelineEntries, groups: timelineGroups, questions, decisions: decided, feedback: feedbackEntries, workers: taskWorkers, now: activeWorkers ? undefined : now, taskLiveEnabled, deliveryShown: !!delivery }}
							workerHref={model.workerHref}
							taskHref={model.taskHref} />
						{#if coordinatorMessages}<div><h4 class="mb-1 font-semibold">Coordinator messages</h4>{@render coordinatorMessages.content()}</div>{/if}
					</DetailsRow>
				{/if}
				<DetailsRow topic="usage" title="Time and usage" fact={timeFact(task.inProgressMinutes, work?.counts.total ?? 0, stage !== 'notStarted')}>
					<dl class="task-facts">
						{#if coordinatorMove?.coordinatorName()}<div><dt>Coordinator</dt><dd>{coordinatorMove.coordinatorName()}</dd></div>{/if}
						{#if owner && owner.label !== coordinatorMove?.coordinatorName()}<div><dt>Owner thread</dt><dd>{#if owner.threadId}<a class="underline underline-offset-2" href={model.threadHref(owner.threadId)}>{owner.label}</a>{:else}{owner.label}{/if}</dd></div>{/if}
						{#if task.archived}<div><dt>Status</dt><dd>Archived</dd></div>{/if}
						{#if task.inProgressMinutes}<div><dt>Time in progress</dt><dd data-in-progress>{minutesWords(task.inProgressMinutes)}</dd></div>{/if}
						<div><dt>Created</dt><dd><time datetime={task.createdAt}>{exactTime(task.createdAt)}</time></dd></div>
						<div><dt>Updated</dt><dd><time datetime={task.updatedAt}>{exactTime(task.updatedAt)}</time></dd></div>
						{#if task.settledAt}<div><dt>Closed</dt><dd><time datetime={task.settledAt}>{exactTime(task.settledAt)}</time></dd></div>{/if}
						{#each taskWorkers as { id, worker } (id)}
							<div><dt>Worker</dt><dd>{#if worker}{worker.modelNote ?? worker.model.modelId}, <a class="underline underline-offset-2" href={model.workerTranscriptHref(worker)}>read its chat</a>{:else}No longer on record{/if}</dd></div>
						{/each}
					</dl>
					{#if requestedId !== null && model.supportsUsage}<TaskUsage client={backend.client} {projectId} taskId={task.id} />{/if}
				</DetailsRow>
			</ul>
		</section>
	{/snippet}

	{@const status = task.state?.group !== 'later' && task.state?.kind === 'waiting_outside' ? 'Waiting'
		: task.state?.group !== 'later' && task.state?.kind === 'blocked_by_task' ? 'Blocked'
		: task.state ? taskDisplayWords(task) : taskDetailState(task.status, needsYou!)}
	{#key task.id}<TaskCoordinatorMove bind:this={coordinatorMove} {task} {board} />{/key}
	<header bind:this={bar} class="task-bar" class:scrolled={titleScrolledAway}>
		<div class="task-actions flex items-center gap-2">
			{#if partPage && !compact}
				{@render parentRequest()}
			{:else if previousTask}
				<Button variant="ghost" size="icon-sm" class="size-11 shrink-0" aria-label={`Back to ${previousTask.id}`} title={`Back to ${previousTask.id} · ${previousTask.title}`} onclick={model.goBack}><ArrowLeftIcon /></Button>
			{/if}
			<span class="shrink-0 whitespace-nowrap text-xs text-(--chat-fg-subtle)" class:font-mono={!partPage}>{partPage?.position ?? task.id}</span>
			<TaskStatusMenu status={task.status} {task} label={partClosureLabel ?? status} disabled={closing || !model.canClose} supportsWaiting={model.supportsWaiting} onpick={model.pickStatus} />
			<span class="task-bar-title" aria-hidden="true" title={task.title}>{titleScrolledAway ? task.title : ''}</span>
			<div class="ml-auto flex shrink-0 items-center">
				{#if reviewVisible && task.status === 'review'}{@render reviewCode()}{/if}
				{#if board && laterTarget && !laterTarget.later}<LaterMenu target={laterTarget} save={board.setLater} compact />{/if}
				{#if !compact && !editing}
					<Button variant="ghost" size="icon-sm" class="size-11" onclick={model.showEditor} aria-label="Edit {task.id}" title="Edit the task"><PencilIcon /></Button>
				{/if}
				<TaskViewDesignMenu onedit={compact && !editing ? model.showEditor : undefined}
					onmove={coordinatorMove?.canMove() ? coordinatorMove.openPicker : undefined}
					onshowlinked={hasLinks(task) ? model.showLinked : undefined}
					oncopytoanswers={canCopyAnswer ? () => void copyToAnswers() : undefined} />
				<Button variant="ghost" size="icon-sm" class="size-11" onclick={model.close} aria-label="Close the task page" title="Close the task page"><XIcon /></Button>
			</div>
		</div>
	</header>

	<div class="task-body-viewport relative flex min-h-0 flex-1 flex-col">
		<div bind:this={taskBody} use:registerQuoteScope data-navigation-scroll="task-body" use:overlayScroll={'parent'}
			class="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-task-body>
			{#key model.viewTaskKey}
				<div class="task-column">
					<AdminCards {backend} {projectId} taskId={task.id}/>
					<div class="task-introduction" data-reading-block="introduction">{@render introduction()}</div>
					{#if editing}
						{@render editor()}
					{:else}
						{@render attention()}
						{#each taskPageSections(stage) as section (section)}
							{#if section === 'request'}
								<section class="task-section task-prose" aria-label="The request" data-reading-block="request">
									{@render requestText()}
									{#if task.acceptance?.trim()}<div><h2>Done when</h2><Markdown source={acceptanceMarkdown(task.acceptance)} class="task-detail-markdown" /></div>{/if}
									{#if !waitsForTasks.length && !cannotContinue && !parts.length}<p class="text-(--chat-fg-muted)">Nobody works on this yet.</p>{/if}
								</section>
							{:else if section === 'work' && work && showWork}
								<TaskWorkSection {task} {stage} {work} nextLine={nextUnderParts} {artifacts} client={backend.client}
									backendId={backend.id} {projectId} projectWorkers={model.projectWorkers} workerHref={model.workerTranscriptHref} taskHref={model.taskHref} />
							{:else if section === 'apps'}<TaskApps {backend} {projectId} taskId={task.id} />
							{:else if section === 'files' && artifacts.length > 0}
								{#key task.id}
									<TaskFiles {artifacts} cited={citedArtifactIds(task.report)} finished={stage === 'finished'} {partLabel} client={backend.client} {projectId}
										onupdatetags={model.supportsArtifactTags ? model.updateArtifactTags : undefined} {keepReadingPlace} />
								{/key}
							{:else if section === 'report'}{@render report()}
							{:else if section === 'notDone' && (fields?.hasNotDone || derivedNotDone.length)}
								<section class="task-section" aria-labelledby="task-not-done-heading" data-reading-block="notDone">
									<header class="task-section-header"><h2 id="task-not-done-heading">Not done</h2></header>
									<div class="grid gap-3">
										{#if fields?.hasNotDone}<div><ReportSection {task} section="notDone" /></div>{/if}
										{#each derivedNotDone as line (line.partId)}
											<p class="border-l-2 border-(--chat-border-strong) pl-3 text-sm text-(--chat-fg-muted)"><span class="text-xs font-semibold">From part · </span><a class="underline underline-offset-2" href={model.taskHref(line.partId)}>{line.text}</a></p>
										{/each}
									</div>
								</section>
							{:else if section === 'next' && nextPlacement === 'next' && !nextUnderParts}
								<section class="task-section" aria-labelledby="task-next-heading" data-reading-block="next">
									<header class="task-section-header"><h2 id="task-next-heading">Next</h2></header>
									<ReportSection {task} section="next" />
								</section>
							{:else if section === 'details'}{@render details()}{/if}
						{/each}
					{/if}
				</div>
			{/key}
		</div>
	</div>
	{#if !editing}
		<footer class="max-h-[45%] shrink-0 overflow-y-auto border-t border-(--chat-border)" data-task-reply use:trackTaskComposer>
			<div class="mx-auto w-full max-w-[52rem]">
				{#key model.viewTaskKey}
					{#if partPage}
						{#if model.reopenForm}
							<form class="flex flex-col gap-2 p-2" onsubmit={event => { event.preventDefault(); if (reopenNote.trim()) void model.setStatus('in_progress', undefined, undefined, reopenNote.trim()); }}>
								<label class="text-xs font-semibold" for="part-reopen-note">Why should this part reopen?</label>
								<textarea id="part-reopen-note" bind:value={reopenNote} class="rounded-md border border-(--chat-border-strong) bg-(--chat-surface) p-2 text-sm" required></textarea>
								<div class="flex gap-2"><Button type="submit" disabled={closing || !reopenNote.trim()}>Reopen part</Button><Button variant="ghost" type="button" onclick={model.cancelReopen}>Cancel</Button></div>
							</form>
						{:else}
							<div class="flex gap-2 px-2">{#if isSettled(task.status)}<Button variant="outline" onclick={openReopenForm}>Reopen with a note…</Button>{/if}<Button variant="ghost" onclick={model.focusReply}>Comment</Button></div>
						{/if}
					{/if}
					<TaskReply bind:this={reply} {backend} {projectId} taskId={task.id} coordinatorId={task.coordinatorId} {compact} />
				{/key}
			</div>
		</footer>
	{/if}
{/if}
