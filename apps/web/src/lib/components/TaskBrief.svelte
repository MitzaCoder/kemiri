<script lang="ts">
	import { formatMinutes } from '@kemiri/client';
	import { firstReportLine, liveCounterLabels, livePlanProgress, type BoardTask } from '@kemiri/protocol';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import Images from '@lucide/svelte/icons/images';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { activityMinute } from '#lib/activity-minute.js';
	import { useRefLinks } from '#lib/ref-links.svelte.js';
	import { refStatusToneClass, refStatusWords } from '#lib/refs.js';
	import { compactRelativeTime, elapsedFor, relativeTime } from '#lib/relative-time.js';
	import { requestAttentionLink } from '#lib/request-parts.js';
	import type { TaskLinks } from '#lib/task-links.svelte.js';
	import { firstLine, refLabel, taskDisplayToneClass, taskDisplayWords } from '#lib/tasks.js';
	import Brief from './Brief.svelte';

	let { task, links, onleave }: { task: BoardTask; links: TaskLinks; onleave: () => void } = $props();
	const refLinks = useRefLinks();
	const { report, state, live, subtaskCount } = $derived(task);
	const attention = $derived(requestAttentionLink(task, links.questions(), links.href));
	const question = $derived(links.questions().find(q => q.id === attention?.questionId && q.status === 'open' && q.waitingOn !== 'agent' && !q.postponed));
	const blocked = $derived(state?.kind === 'blocked_by_task' ? state.refs : !state && task.status === 'blocked' ? task.blockedBy : []);
	const working = $derived(state ? state.kind === 'working' : task.status === 'in_progress');
	const reviewing = $derived(state ? state.kind === 'review' : task.status === 'review');
	const activity = $derived(state?.sentence ?? task.activity);
	const since = $derived(task.settledAt ?? state?.since ?? activity?.since);
	const phase = $derived(task.settledAt ? taskDisplayWords(task) : working ? 'Started' : reviewing ? 'Ready' : 'Updated');
	const checks = $derived(report.checks ?? []);
	const failed = $derived(checks.filter(c => c.result === 'failed').length);
	const proofs = $derived(report.blocks?.results?.filter(b => b.kind === 'proof').length ?? 0);
	const notDone = $derived((report.blocks?.notDone?.length ?? report.notDone?.split('\n').filter(line => line.trim()).length ?? 0) + (task.derivedNotDone?.length ?? 0));
	const summary = $derived(firstLine(report.summary || firstReportLine(report.results) || task.goal || task.description, 360));
	const note = $derived(working && live ? 'Live' : report.updatedAt ? `Report written ${relativeTime(report.updatedAt, $activityMinute)}` : undefined);
</script>

<Brief title={task.title} status={taskDisplayWords(task)} tone={blocked.length ? 'task-status-blocked' : taskDisplayToneClass(task)} {note}>
	{#snippet identity()}
		<strong class="font-mono text-[1.06em] text-(--accent-2)">{task.id}</strong>
		{#if task.parent}<span class="truncate">part of <b class="font-mono text-(--chat-fg)">{task.parent}</b> {links.title(task.parent) ?? ''}</span>{/if}
	{/snippet}
	<p class="brief-meta">
		{#if since}
			{#if question || blocked.length}
				<span>Waiting {compactRelativeTime(since, $activityMinute)}</span>
			{:else}
				<span>{phase} {relativeTime(since, $activityMinute)}</span>
			{/if}
			<span>·</span>
		{/if}
		{#if question && question.blocksWork !== false && !state?.runningWork && !state?.liveWorkSince}
			work is paused on this
		{:else if !working && task.inProgressMinutes}
			worked {formatMinutes(task.inProgressMinutes)}
		{:else if blocked.length && task.inProgressMinutes === 0}
			not started
		{:else}
			asked {relativeTime(task.createdAt, $activityMinute)}
		{/if}
	</p>
	{#if question}
		{@const author = links.askedBy(question)}
		<section class="brief-inset question">
			<p class="text-[.9em] text-(--chat-fg-muted)"><b class="font-mono text-(--chat-fg)">{question.id}</b> {author ? `asked by ${author}` : ''}</p>
			<p class="line-clamp-4 font-medium">{question.text}</p>
			<div class="flex flex-wrap gap-[.4em]">
				{#each question.options as option}
					<span class="option" class:recommended={question.choices?.some(c => c.label === option && c.recommended)}>{option}</span>
				{/each}
			</div>
		</section>
	{:else if blocked.length}
		<section class="brief-inset">
			<span class="text-[.9em] text-(--chat-fg-muted)">Waits for</span>
			{#each blocked as id}
				{@const dependency = links.task(id)}
				<p class="flex items-center gap-2"><b class="font-mono text-(--accent-2)">{id}</b>
					{#if dependency}<span class="flex-1 truncate">{dependency.title}</span><span class="{taskDisplayToneClass(dependency)} text-[.9em] text-(--task-status)">{taskDisplayWords(dependency)}</span>{/if}
				</p>
			{/each}
		</section>
	{:else if working && (activity || live || report.now)}
		{@const counters = liveCounterLabels(live?.counters)}
		{@const started = live?.pulse?.since ?? activity?.since}
		<section class="brief-inset flex flex-col gap-[.42em]">
			<p class="flex items-center gap-2"><span class="task-status-dot pulse"></span><b>{activity?.text || live?.pulse?.label || report.now || 'Working'}</b>
				{#if started}<span class="ml-auto shrink-0 font-mono text-[.9em] text-(--chat-fg-muted)">{elapsedFor(started, $activityMinute)}</span>{/if}
			</p>
			{#if live?.plan?.length}
				{@const step = live.plan.find(s => s.status === 'doing')}
				<p class="flex items-center gap-2">
					<span class="flex gap-0.5" aria-hidden="true">{#each live.plan as item}<i class={item.status}></i>{/each}</span>
					<span class="truncate"><b>{livePlanProgress(live.plan)}</b>{step ? ` · ${step.text}` : ''}</span>
				</p>
			{:else if live?.planProgress}
				<p>{live.planProgress.done} of {live.planProgress.total} steps done</p>
			{/if}
			{#if counters.length}<p class="text-[.9em] text-(--chat-fg-muted)">{counters.join(' · ')}</p>{/if}
		</section>
	{:else}
		<p class="line-clamp-4 text-pretty">{state?.kind === 'failed' && activity ? activity.text : task.blockedReason || summary}</p>
	{/if}
	{#if subtaskCount?.total}
		<p class="flex items-center gap-2"><progress max={subtaskCount.total} value={subtaskCount.done}></progress>{subtaskCount.done} of {subtaskCount.total} parts done</p>
	{/if}
	{#if checks.length || proofs || notDone}
		<ul class="facts">
			{#if failed}<li><CircleX class="text-(--chat-danger)" />{failed} failed</li>{/if}
			{#if checks.length > failed}<li><CircleCheck class="text-(--chat-success)" />{checks.length - failed} {checks.length - failed === 1 ? 'check' : 'checks'} passed</li>{/if}
			{#if proofs}<li><Images />{proofs} {proofs === 1 ? 'proof' : 'proofs'}</li>{/if}
			{#if notDone}<li class="ml-auto"><TriangleAlert class="text-(--chat-warning)" />{notDone} not done</li>{/if}
		</ul>
	{/if}
	{#if task.refs.length}
		<div class="flex flex-wrap gap-[.4em]">
			{#each task.refs as ref}
				{@const status = refLinks()?.status(ref)}
				<span class="task-ref inline-flex max-w-full items-center gap-[.4em] text-[.86em] leading-[1.7]" title={ref}>
					{#if status}<i class="task-status-dot {refStatusToneClass(status)}"></i>{/if}
					<span class="truncate">{refLabel(ref, refLinks()?.links)}</span>
					{#if status}<span class="truncate font-sans text-(--chat-fg-muted)">{refStatusWords(status)}</span>{/if}
				</span>
			{/each}
		</div>
	{/if}
	{#snippet actions()}
		{#if question && attention}<a href={attention.href} onclick={onleave}>{question.kind === 'warning' ? 'Read warning' : 'Answer'}</a>{/if}
		<a href={links.href(task.id)} onclick={onleave}>{reviewing ? 'Review' : 'Open task'}</a>
	{/snippet}
</Brief>

<style>
	.brief-inset.question { display: grid; gap: .4em; border-color: color-mix(in oklab, var(--task-status) 34%, transparent); background: color-mix(in oklab, var(--task-status) 9%, transparent); }
	.option { border: 1px solid var(--chat-border-strong); border-radius: 999px; padding: .05em .7em; background: var(--chat-surface); font-size: .92em; }
	.recommended { border-color: var(--task-status); }
	.pulse { box-shadow: 0 0 0 .22em color-mix(in oklab, var(--task-status) 25%, transparent); }
	.todo, .done, .doing { width: .85em; height: .36em; border-radius: 9px; background: var(--chat-border-strong); }
	i.done { background: var(--task-status); }
	i.doing { background: color-mix(in oklab, var(--task-status) 45%, var(--chat-border-strong)); }
	progress { width: 5em; height: .6em; accent-color: var(--chat-success); }
	.facts { display: flex; flex-wrap: wrap; gap: .3em 1em; font-size: .94em; color: var(--chat-fg-muted); }
	li { display: inline-flex; align-items: center; gap: .32em; }
	li :global(svg) { width: 1.1em; height: 1.1em; }
</style>
