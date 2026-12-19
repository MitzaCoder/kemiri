<script lang="ts">
	import Brief from './Brief.svelte';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import MessageSquare from '@lucide/svelte/icons/message-square';
	import Check from '@lucide/svelte/icons/check';
	import Clock from '@lucide/svelte/icons/clock';
	import X from '@lucide/svelte/icons/x';
	import CircleDotIcon from '@lucide/svelte/icons/circle-dot';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import GitMergeIcon from '@lucide/svelte/icons/git-merge';
	import GitPullRequestClosedIcon from '@lucide/svelte/icons/git-pull-request-closed';
	import GitPullRequestDraftIcon from '@lucide/svelte/icons/git-pull-request-draft';
	import GitPullRequestIcon from '@lucide/svelte/icons/git-pull-request';
	import TicketIcon from '@lucide/svelte/icons/ticket';
	import type { BoardTaskStatus, RefDetails, RefStatus } from '@kemiri/protocol';
	import {
		type CardRef,
		type TaskMention,
		cardKindWords,
		cardRefLabel,
		changeWords,
		checksTone,
		checksWords,
		failingChecksWords,
		githubStateWords,
		openWords,
		reviewLines
	} from '#lib/ref-card.js';
	import { refStatusToneClass, refStatusWords } from '#lib/refs.js';
	import { exactTime, relativeTime } from '#lib/relative-time.js';
	import { taskStatusToneClass, taskStatusWords } from '#lib/tasks.js';

	/**
	 * What a ticket or pull request's card says: what it is and where it stands, then the details the backend read (a pull
	 * request's branches, checks, reviews and size; an issue's people; a ticket's people, parent and sprint), the tasks
	 * that name it and the way out to GitHub or Jira. Without details it says what is known: the label, the link and the
	 * state last read for the board.
	 */
	let {
		cardRef,
		href,
		details,
		status,
		loading,
		tasks,
		taskHref,
		reviewHref,
		onleave
	}: {
		cardRef: CardRef;
		href: string;
		details: RefDetails | undefined;
		status: RefStatus | undefined;
		loading: boolean;
		tasks: readonly TaskMention[];
		taskHref: ((taskId: string) => string) | undefined;
		reviewHref?: string;
		/** A link inside the card was followed. */
		onleave: () => void;
	} = $props();

	const label = $derived(cardRefLabel(cardRef));
	const kind = $derived(cardKindWords(cardRef, details, status));
	const title = $derived((details?.kind !== 'jiraUnavailable' && details?.title) || status?.title || '');
	const count = new Intl.NumberFormat('en');
	const known = $derived(details?.kind === 'jiraUnavailable' ? undefined : details);
	const author = $derived(known && known.kind !== 'jira' ? known.author : null);
	const overview = $derived(details?.kind === 'pull' ? details.overview : undefined);
	const now = Date.now();

	/** The state in a word and its colour: from the details when read, else the state last read for the board. */
	const state = $derived.by((): { words: string; tone: string } | undefined => {
		if (details?.kind === 'jira') {
			const tone = details.category === 'done' ? 'done' : details.category === 'in_progress' ? 'working' : 'todo';
			return { words: details.status, tone: `task-status-${tone}` };
		}
		if (details?.kind === 'pull') {
			const tone = details.state === 'open' ? 'working' : details.state === 'draft' ? 'todo' : details.state === 'merged' ? 'done' : 'dropped';
			return { words: githubStateWords(details), tone: `task-status-${tone}` };
		}
		if (details?.kind === 'issue') {
			const tone = details.state === 'open' ? 'working' : details.closedAs === 'completed' ? 'done' : 'dropped';
			return { words: githubStateWords(details), tone: `task-status-${tone}` };
		}
		if (status !== undefined) return { words: refStatusWords(status), tone: refStatusToneClass(status) };
		return undefined;
	});

	const pullState = $derived(details?.kind === 'pull' ? details.state : status?.kind === 'pull' ? status.state : undefined);
	const review = $derived(pullState && reviewHref);
	const isOpenPull = $derived(pullState === 'open' || pullState === 'draft');

</script>

{#snippet kindIcon()}
	{#if cardRef.source === 'jira'}
		<TicketIcon class="size-3.5" />
	{:else if pullState === 'merged'}
		<GitMergeIcon class="size-3.5" />
	{:else if pullState === 'closed'}
		<GitPullRequestClosedIcon class="size-3.5" />
	{:else if pullState === 'draft'}
		<GitPullRequestDraftIcon class="size-3.5" />
	{:else if pullState === 'open' || cardRef.kind === 'pull'}
		<GitPullRequestIcon class="size-3.5" />
	{:else}
		<CircleDotIcon class="size-3.5" />
	{/if}
{/snippet}

{#snippet avatar(login: string)}
	{@const names = login.split(/[-_.]+/).filter(Boolean)}
	<span class="avatar" aria-hidden="true" style:--hue={(login.charCodeAt(0) * 47) % 360}>
		{(names.length > 1 ? names.map(name => name[0]).join('') : login).slice(0, 2).toUpperCase()}
	</span>
{/snippet}

{#snippet indicator(tone: string)}
	<span class="indicator task-status-{tone}" aria-hidden="true">
		{#if tone === 'done'}<Check />{:else if tone === 'blocked'}<X />{:else}<Clock />{/if}
	</span>
{/snippet}

<Brief {title} status={state?.words} tone={state?.tone} note={known?.checkedAt ? `${details?.kind === 'pull' && details.stale ? 'Stale · read' : 'Read'} ${relativeTime(known.checkedAt, now)}` : undefined}>
	{#snippet identity()}
		<span class="text-(--task-status)" aria-hidden="true">{@render kindIcon()}</span>
		{#if cardRef.source === 'github'}
			<span class="truncate font-mono" title={cardRef.repo}>{cardRef.repo}</span>
			<b class="font-mono text-(--chat-fg)">#{cardRef.number}</b>
		{:else}
			<b class="truncate font-mono text-(--chat-fg)">{label}</b>
		{/if}
	{/snippet}
	<p class="brief-meta">
		{#if author}
			{@render avatar(author)}<b class="text-(--chat-fg)">{author}</b>
			{#if overview?.createdAt && isOpenPull}opened {relativeTime(overview.createdAt, now)}{/if}
		{:else}{kind}{/if}
		{#if known?.updatedAt} · <span title={exactTime(known.updatedAt)}>updated {relativeTime(known.updatedAt, now)}</span>{/if}
		{#if details?.kind === 'pull' && !isOpenPull} · <span class="truncate">into <b class="font-mono">{details.baseBranch}</b></span>{/if}
	</p>
	{#if details?.kind === 'jiraUnavailable'}
		<p class="text-(--chat-fg-muted)">{details.message}</p>
	{:else if !details && loading}
		<div class="h-12 w-3/4 animate-pulse rounded bg-(--chat-surface-2)" aria-hidden="true"></div>
	{:else if details?.kind === 'pull'}
		{#if isOpenPull}
			{@const checks = details.checks}
			{@const reviews = details.reviews}
			{@const lines = reviewLines(reviews)}
			{@const people = [...reviews.changesRequestedBy, ...reviews.approvedBy, ...reviews.waitingOn]}
			<p class="branch"><b title={details.headBranch}>{details.headBranch}</b><ArrowRight class="size-[1em] shrink-0" aria-label="into" /><b title={details.baseBranch}>{details.baseBranch}</b></p>
			<ul class="brief-inset flex flex-col gap-[.55em]">
				<li>
					{@render indicator(checks ? checksTone(checks) : 'todo')}<b>Checks</b>
					<span>{checks ? checksWords(checks) : 'None'}</span>
					{#if checks}
						<span class="meter" aria-hidden="true">
							{#if checks.passed}<i class="bg-(--chat-success)" style:flex={checks.passed}></i>{/if}
							{#if checks.failing}<i class="bg-(--chat-danger)" style:flex={checks.failing}></i>{/if}
							{#if checks.running}<i class="bg-(--accent-2)" style:flex={checks.running}></i>{/if}
						</span>
						{#if failingChecksWords(checks)}<span class="col-[3/-1] font-mono text-[.9em] text-(--chat-danger)">{failingChecksWords(checks)}</span>{/if}
					{/if}
				</li>
				<li>
					{@render indicator(reviews.changesRequestedBy.length || reviews.decision === 'changes_requested' ? 'blocked' : reviews.waitingOn.length ? 'review' : lines[0]?.tone ?? 'todo')}
					<b>Review</b><span>{lines.map(line => line.text).join(' · ')}</span>
					<span class="flex -space-x-1">{#each people.slice(0, 3) as login}{@render avatar(login)}{/each}</span>
				</li>
				<li>
					{@render indicator(details.conflicts === null ? 'todo' : details.conflicts ? 'blocked' : 'done')}
					<b>Merge</b><span>{details.conflicts === null ? 'Conflicts unknown' : details.conflicts ? `Conflicts with ${details.baseBranch}` : overview?.mergeState === 'CLEAN' && pullState === 'open' ? 'Ready, no conflicts' : `No conflicts with ${details.baseBranch}`}</span>
				</li>
			</ul>
		{/if}
		{@const total = details.additions + details.deletions}
		{@const added = details.deletions === 0 ? 5 : details.additions === 0 ? 0 : Math.min(4, Math.max(1, Math.round(5 * details.additions / total)))}
		<p class="changes" title={changeWords(details)}>
			<b class="font-mono text-(--chat-success)">+{count.format(details.additions)}</b>
			<b class="font-mono text-(--chat-danger)">−{count.format(details.deletions)}</b>
			{#if total}<span class="flex gap-[1.5px]" aria-hidden="true">{#each [0,1,2,3,4] as index}<i class="size-[.5em] rounded-[1.5px] {index < added ? 'bg-(--chat-success)' : 'bg-(--chat-danger)'}"></i>{/each}</span>{/if}
			<span>{details.changedFiles} {details.changedFiles === 1 ? 'file' : 'files'}</span>
			{#if overview}
				<span>{overview.commitCount} {overview.commitCount === 1 ? 'commit' : 'commits'}</span>
				{#if overview.openThreads || overview.moreThreads}<span class="ml-auto flex items-center gap-1" title="Open review threads"><MessageSquare class="size-[1em]" />{overview.openThreads}{overview.moreThreads ? '+' : ''} open</span>{/if}
			{/if}
		</p>
		{#each overview?.issues ?? [] as issue}
			<p class="flex items-center gap-1 text-[.94em] text-(--chat-fg-muted)"><CircleDotIcon class="size-[1em] shrink-0" /><span class="truncate" title={issue.title}>Closes <b class="font-mono text-(--chat-fg)">#{issue.number}</b> {issue.title}</span></p>
		{/each}
	{:else if details}
		{#if details.excerpt && details.excerpt.trim() !== title.trim()}
			<p class="line-clamp-3 border-l-2 border-(--chat-border-strong) pl-[.7em] whitespace-pre-line text-(--chat-fg-muted)">{details.excerpt}</p>
		{/if}
		<dl class="brief-inset">
			{#if details.kind === 'issue'}
				<dt>Assignees</dt><dd>{details.assignees.join(', ') || 'Nobody'}</dd>
				{#if details.labels.length}
					<dt>Labels</dt><dd class="flex flex-wrap gap-1">{#each details.labels as name}<span class="rounded-full border border-(--chat-border-strong) px-2 text-[.92em]">{name}</span>{/each}</dd>
				{/if}
				<dt>Comments</dt><dd>{details.comments}</dd>
			{:else}
				{#if details.priority}<dt>Priority</dt><dd>{details.priority}</dd>{/if}
				<dt>Assignee</dt><dd>{details.assignee ?? 'Unassigned'}</dd>
				{#if details.reporter}<dt>Reporter</dt><dd>{details.reporter}</dd>{/if}
				{#if details.parent}
					<dt>{details.parent.type ?? 'Parent'}</dt>
					<dd><a href={details.parent.url} target="_blank" rel="noopener noreferrer" onclick={onleave} class="hover:underline"><b class="font-mono">{details.parent.key}</b> {details.parent.title}</a></dd>
				{/if}
				{#if details.sprint}<dt>Sprint</dt><dd>{details.sprint}</dd>{/if}
			{/if}
		</dl>
	{/if}
	{#if tasks.length}
		<div class="border-t border-(--chat-border) pt-[.5em]">
			{#each tasks as task (task.id)}
				<a href={taskHref?.(task.id)} onclick={onleave}
					class="flex items-center gap-[.55em] py-[.2em] hover:bg-(--chat-surface-2) {taskStatusToneClass(task.status as BoardTaskStatus)}">
					<span class="task-status-dot"></span><b class="font-mono text-(--accent-2)">{task.id}</b>
					<span class="flex-1 truncate" title={task.title}>{task.title}</span>
					<span class="text-[.9em] font-medium text-(--task-status)">{taskStatusWords(task.status as BoardTaskStatus)}</span>
				</a>
			{/each}
		</div>
	{/if}
	{#snippet actions()}
		{#if review}<a href={review} onclick={onleave}>Review in Kemiri</a>{/if}
		<a {href} target="_blank" rel="noopener noreferrer" onclick={onleave} aria-label={openWords(cardRef)}>
			{review ? 'GitHub' : openWords(cardRef)}<ExternalLinkIcon class="size-[1em]" aria-hidden="true" />
		</a>
	{/snippet}
</Brief>

<style>
	.avatar {
		display: inline-grid; place-items: center; flex: none; width: 1.9em; height: 1.9em; border-radius: 50%;
		font-size: .68em; font-weight: 700; color: white; background: oklch(.54 .13 var(--hue));
		box-shadow: 0 0 0 1.5px var(--chat-surface);
	}
	.branch, .changes { display: flex; align-items: center; color: var(--chat-fg-muted); }
	.branch { gap: .4em; font-size: .88em; }
	.branch b {
		font: 500 1em/1.6 var(--font-mono); color: var(--chat-fg); background: var(--chat-surface-2);
		border-radius: .35em; padding: 0 .45em; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
	}
	li { display: grid; grid-template-columns: 1.35em 3.9em minmax(0, 1fr) auto; gap: .1em .55em; align-items: center; color: var(--chat-fg-muted); }
	li b { color: var(--chat-fg); }
	.indicator {
		display: grid; place-items: center; width: 1.35em; height: 1.35em; border-radius: 50%; color: var(--task-status);
		background: color-mix(in oklab, currentColor 16%, transparent);
	}
	.indicator :global(svg) { width: .8em; height: .8em; stroke-width: 3; }
	.meter { display: flex; gap: 1.5px; width: 3.4em; height: .4em; border-radius: 9px; overflow: hidden; }
	.meter i { min-width: 2px; }
	.changes { flex-wrap: wrap; gap: .25em .7em; font-size: .94em; }
	dl { display: grid; grid-template-columns: 5.5em minmax(0,1fr); gap: .45em .7em; }
	dt { color: var(--chat-fg-muted); }
</style>
