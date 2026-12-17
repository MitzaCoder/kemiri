<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { DropdownMenu } from 'bits-ui';
	import Search from '@lucide/svelte/icons/search';
	import ListFilter from '@lucide/svelte/icons/list-filter';
	import CheckCheck from '@lucide/svelte/icons/check-check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import X from '@lucide/svelte/icons/x';
	import Check from '@lucide/svelte/icons/check';
	import AnswerListRow from './AnswerListRow.svelte';
	import { ANSWER_GROUPINGS, answerCoordinatorId, answerTaskId, groupAnswers, taskQuestionRow, scopedAnswerRows, visibleUnreadAnswerIds, isUnreadAnswer, loadAnswerGrouping, saveAnswerGrouping, markVisibleAnswersRead, undoMarkedAnswers, type AnswerGrouping, type AnswerRow } from '#lib/answers.js';
	import type { ProjectAnswers } from '#lib/answers.svelte.js';
	import type { ProjectBoard } from '#lib/board.svelte.js';
	import { useTaskSearch } from '#lib/task-search.svelte.js';
	import { scopedTasks } from '#lib/coordinators.js';
	import type { Answer, BoardTask, TaskAnswerQuestion, ThreadSummary } from '@kemiri/protocol';
	import AnswerPage from './AnswerPage.svelte';
	import AnswerTaskChip from './AnswerTaskChip.svelte';
	import CoordinatorMark from '../CoordinatorMark.svelte';
	import TaskStateMascot from '../TaskStateMascot.svelte';

	let { catalogue, board, answerId, now, pathname, taskHref, chatHref, onnavigate, onleave, onopenTask, onlist, coordinatorId, coordinator, roster, scope, onscope }: {
		catalogue: ProjectAnswers; board?: ProjectBoard; answerId?: string; now: number; pathname: string;
		taskHref: (id: string) => string; chatHref: (answer: Answer) => string | undefined;
		onnavigate: (event: MouseEvent) => void; onleave: (event: MouseEvent) => void; onopenTask: (id: string) => void; onlist: () => void;
		coordinatorId: string; coordinator?: ThreadSummary; roster: readonly ThreadSummary[]; scope: 'coordinator' | 'all'; onscope: (scope: 'coordinator' | 'all') => void;
	} = $props();
	const liveTasks: BoardTask[] = $derived(board?.tasks ?? []);
	let archivedTasks = $state.raw<BoardTask[]>([]);
	const tasks = $derived([...liveTasks, ...archivedTasks.filter(task => !liveTasks.some(live => live.id === task.id))]);
	const search = useTaskSearch(() => liveTasks, () => board, 'answers');
	const query = $derived(search.query.trim());
	const answer = $derived(catalogue.answers.find(answer => answer.id === answerId));
	let found = $state.raw<{ query: string; answers: Answer[]; taskQuestions: TaskAnswerQuestion[] }>();
	let searchError = $state<string>();
	let searchOpen = $state(false);
	$effect(() => { if (query) searchOpen = true; });
	let searchInput = $state<HTMLInputElement>();
	let searchButton = $state<HTMLButtonElement>();
	let grouping = $state<AnswerGrouping>('inbox');
	$effect(() => { grouping = loadAnswerGrouping(); });
	let unreadOnly = $state(false);
	let reading = $state(false);
	let actionError = $state<string>();
	let markedIds = $state.raw<string[]>([]);
	let undoTimer: ReturnType<typeof setTimeout> | undefined;
	const selectedScope = $derived(scope === 'coordinator' ? coordinatorId : undefined);
	const searchPending = $derived(!!query && found?.query !== query);
	const fullRows = $derived<AnswerRow[]>([...catalogue.answers, ...catalogue.taskQuestions.map(taskQuestionRow)]);
	// The live board omits archived tasks. Resolve missing linked task metadata without changing
	// Tasks' Show archived preference, otherwise their questions would be assigned to the wrong scope.
	const missingTasks = $derived([...new Set(fullRows.map(answerTaskId).filter((id): id is string => !!id && !liveTasks.some(task => task.id === id)))].sort().join(','));
	$effect(() => {
		const missing = missingTasks;
		if (!missing || !board?.loaded || !catalogue.ready) return;
		let cancelled = false;
		void catalogue.client.readBoard(catalogue.projectId, { includeArchived: true }).then(snapshot => {
			if (!cancelled) archivedTasks = snapshot.tasks.filter(task => task.archived);
		}, () => { /* Keep unknown task questions visible in All coordinators. */ });
		return () => { cancelled = true; };
	});
	const scoped = $derived(scopedAnswerRows(query ? (searchPending ? [] : [
		// The search result supplies membership; the live catalogue supplies read flags and other fields.
		...catalogue.answers.filter(row => found?.answers.some(match => match.id === row.id)),
		...(found?.taskQuestions ?? []).map(taskQuestionRow),
	]) : fullRows, tasks, selectedScope));
	const unreadCount = $derived(visibleUnreadAnswerIds(scoped).length);
	const otherUnread = $derived(scope === 'coordinator' ? catalogue.answers.filter(row => isUnreadAnswer(row) && row.coordinatorId !== coordinatorId).length : 0);
	const shown = $derived(unreadOnly ? scoped.filter(isUnreadAnswer) : scoped);
	const shownUnread = $derived(visibleUnreadAnswerIds(shown).length);
	const answerCount = $derived(scoped.length);
	const groups = $derived(groupAnswers(shown, now, grouping));
	const matchingTasks = $derived(query && !unreadOnly ? search.search(new Set(scopedTasks(liveTasks, selectedScope).map(task => task.id))) : []);
	const markLabel = $derived(shownUnread ? `Mark all ${shownUnread} as read` : 'Mark all as read');
	const canMarkAll = $derived(catalogue.ready && !reading && !searchPending && !searchError && shownUnread > 0);
	$effect(() => {
		// Refetch search membership when the full catalogue changes, without narrowing the unread or reply index.
		void catalogue.answers;
		void catalogue.taskQuestions;
		const term = query;
		searchError = undefined;
		if (!term || !catalogue.ready) return;
		let cancelled = false;
		const timer = setTimeout(async () => {
			try {
				const matches = await catalogue.requests.list(term);
				if (!cancelled) found = { query: term, ...matches };
			} catch (error) {
				if (!cancelled) searchError = error instanceof Error ? error.message : String(error);
			}
		}, 180);
		return () => { cancelled = true; clearTimeout(timer); };
	});

	async function toggleSearch(open: boolean) {
		searchOpen = open;
		if (!open) { search.setQuery(''); found = undefined; }
		await tick();
		if (open) searchInput?.focus(); else searchButton?.focus();
	}
	function chooseGrouping(value: string) {
		const choice = ANSWER_GROUPINGS.find(option => option.id === value);
		if (choice) { grouping = choice.id; saveAnswerGrouping(grouping); }
	}
	function rowCoordinator(row: AnswerRow): string | undefined {
		if (scope !== 'all') return;
		if ('coordinatorTitle' in row) return row.coordinatorTitle;
		const id = answerCoordinatorId(row, tasks);
		return roster.find(thread => thread.id === id)?.title ?? (id === 'main' ? 'General' : id);
	}
	function dismissUndo() {
		clearTimeout(undoTimer);
		markedIds = [];
	}
	onDestroy(() => clearTimeout(undoTimer));
	async function markAllRead() {
		if (!canMarkAll || !catalogue.bulkReadSupported) return;
		reading = true;
		actionError = undefined;
		dismissUndo();
		try {
			markedIds = await markVisibleAnswersRead(shown, (ids, read) => catalogue.setRead(ids, read));
			if (markedIds.length) undoTimer = setTimeout(dismissUndo, 6000);
		} catch (error) { actionError = error instanceof Error ? error.message : String(error); }
		finally { reading = false; }
	}
	async function undo() {
		if (!catalogue.ready || reading || !markedIds.length) return;
		reading = true;
		actionError = undefined;
		const ids = markedIds;
		try {
			await undoMarkedAnswers(ids, (ids, read) => catalogue.setRead(ids, read));
			dismissUndo();
		} catch (error) { actionError = error instanceof Error ? error.message : String(error); }
		finally { reading = false; }
	}
	async function setRowRead(id: string, read: boolean) {
		actionError = undefined;
		try {
			await catalogue.updateRead(id, read);
			if (!read && id === answerId) onlist();
		} catch (error) { actionError = error instanceof Error ? error.message : String(error); }
	}
</script>

{#snippet skeletonRows()}
	<div class="space-y-3 px-3 py-4" role="status" aria-label="Loading answers">
		<div class="h-3 w-16 rounded bg-(--chat-border)"></div>
		<div class="divide-y divide-(--chat-border) rounded-lg border border-(--chat-border) bg-(--chat-bg)">
			{#each Array(4) as _, index (index)}
				<div class="flex gap-3 p-3 motion-safe:animate-pulse"><div class="mt-1 size-4 rounded-full bg-(--chat-border)"></div><div class="flex-1 space-y-2"><div class="h-3 w-3/4 rounded bg-(--chat-border)"></div><div class="h-2.5 w-full rounded bg-(--chat-border)"></div><div class="h-2.5 w-2/3 rounded bg-(--chat-border)"></div></div></div>
			{/each}
		</div>
	</div>
{/snippet}

<div class="answers-panel flex min-h-0 min-w-0 flex-1 flex-col" class:detail-open={!!answerId}>
	<div class="answers-toolbar-wrap shrink-0 border-b border-(--chat-border)">
		<div class="answers-toolbar flex min-h-12 items-center gap-1 px-2 py-1 sm:px-3" role="group" aria-label="Answers toolbar" class:search-open={searchOpen}>
			<div class="scope-and-count flex min-w-0 items-center gap-1">
				<DropdownMenu.Root>
					<DropdownMenu.Trigger class="scope-trigger flex min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-xs font-medium text-(--chat-fg) hover:bg-(--chat-surface-2)" aria-label={`Answer scope: ${scope === 'all' ? 'All coordinators' : 'This coordinator'}`}>
						{#if coordinator && scope === 'coordinator'}<CoordinatorMark thread={coordinator} />{/if}
						<span class="truncate">{scope === 'all' ? 'All coordinators' : 'This coordinator'}</span><ChevronDown size={13} class="shrink-0 text-(--chat-fg-muted)" />
					</DropdownMenu.Trigger>
					<DropdownMenu.Portal><DropdownMenu.Content align="start" sideOffset={5} class="z-[100] min-w-48 rounded-xl border border-(--chat-border) bg-(--chat-surface) p-1 shadow-xl">
						<DropdownMenu.RadioGroup value={scope} onValueChange={value => onscope(value === 'all' ? 'all' : 'coordinator')}>
							{#each [{ id: 'coordinator', label: coordinator ? `This coordinator · ${coordinator.title}` : 'This coordinator' }, { id: 'all', label: 'All coordinators' }] as option (option.id)}
								<DropdownMenu.RadioItem value={option.id} class="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm outline-none data-highlighted:bg-(--chat-surface-2)"><span class="w-4 shrink-0">{#if scope === option.id}<Check size={15} />{/if}</span>{option.label}</DropdownMenu.RadioItem>
							{/each}
						</DropdownMenu.RadioGroup>
					</DropdownMenu.Content></DropdownMenu.Portal>
				</DropdownMenu.Root>
				<button type="button" class="count-button shrink-0 rounded-lg px-2 py-1.5 text-xs font-semibold tabular-nums text-(--chat-fg-muted) hover:bg-(--chat-surface-2)" aria-pressed={unreadOnly} aria-label={unreadOnly ? 'Show all answers' : 'Show unread answers only'} title={unreadOnly ? 'Show all answers' : 'Show unread answers only'} onclick={() => unreadOnly = !unreadOnly}>{unreadCount || unreadOnly ? `${unreadCount} unread` : `${answerCount} ${answerCount === 1 ? 'answer' : 'answers'}`}</button>
			</div>
			{#if searchOpen}
				<div class="flex min-w-0 flex-1 items-center gap-1">
					<button type="button" class="toolbar-icon" aria-label="Close search" title="Close search" onclick={() => toggleSearch(false)}><ArrowLeft size={17} /></button>
					<input bind:this={searchInput} type="search" aria-label="Search answers and tasks" placeholder="Search answers and tasks…" value={search.query} class="h-9 min-w-0 flex-1 rounded-lg border border-(--chat-border) bg-(--chat-bg) px-2.5 text-base outline-none focus:border-(--accent-2)" oninput={event => search.setQuery(event.currentTarget.value)} onkeydown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); void toggleSearch(false); } }} />
				</div>
			{:else}
				<div class="flex-1"></div>
				<button bind:this={searchButton} class="toolbar-icon" type="button" aria-label="Search answers and tasks" title="Search answers and tasks" onclick={() => toggleSearch(true)}><Search size={19} /></button>
			{/if}
			{#if catalogue.bulkReadSupported}
				<button type="button" class="toolbar-icon mark-all" aria-label={markLabel} title={markLabel} disabled={!canMarkAll} onclick={markAllRead}><CheckCheck size={19} /><span class="wide-label">Mark all as read</span></button>
			{/if}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger class="toolbar-icon group-menu" aria-label="Answers list options" title="List options"><ListFilter size={19} /><span class="wide-label">Group</span></DropdownMenu.Trigger>
				<DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={5} class="z-[100] min-w-48 rounded-xl border border-(--chat-border) bg-(--chat-surface) p-1 shadow-xl" >
					<div class="px-3 py-1.5 text-xs font-semibold text-(--chat-fg-muted)">Group by</div>
					<DropdownMenu.RadioGroup value={grouping} onValueChange={chooseGrouping}>
						{#each ANSWER_GROUPINGS as option (option.id)}
							<DropdownMenu.RadioItem value={option.id} class="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm outline-none data-highlighted:bg-(--chat-surface-2)"><span class="w-4 shrink-0">{#if grouping === option.id}<Check size={15} />{/if}</span>{option.label}</DropdownMenu.RadioItem>
						{/each}
					</DropdownMenu.RadioGroup>
					<DropdownMenu.Separator class="my-1 border-t border-(--chat-border)" />
					<DropdownMenu.Item class="cursor-pointer rounded-md px-3 py-2 text-sm outline-none data-highlighted:bg-(--chat-surface-2)" onSelect={() => unreadOnly = !unreadOnly}>{unreadOnly ? 'Show all answers' : 'Unread only'}</DropdownMenu.Item>
					{#if catalogue.bulkReadSupported}<DropdownMenu.Item disabled={!canMarkAll} class="cursor-pointer rounded-md px-3 py-2 text-sm outline-none data-highlighted:bg-(--chat-surface-2) data-disabled:opacity-40" onSelect={markAllRead}>{markLabel}</DropdownMenu.Item>{/if}
				</DropdownMenu.Content></DropdownMenu.Portal>
			</DropdownMenu.Root>
		</div>
		{#if otherUnread}<div class="px-3 pb-2 text-xs text-(--chat-fg-muted)">{otherUnread} unread in other coordinators · <button class="font-semibold text-(--accent-2) hover:underline" onclick={() => onscope('all')}>Show all</button></div>{/if}
		{#if !catalogue.ready && catalogue.loaded}<p class="px-3 pb-2 text-xs text-(--chat-fg-muted)" role="status">Offline · showing the last loaded answers</p>{/if}
		{#if actionError}<p class="px-3 pb-2 text-xs text-(--chat-danger)" role="alert">Could not change read state: {actionError}</p>{/if}
	</div>
	<div class="answers-content min-h-0 flex-1">
		<div class="answers-list relative flex min-h-0 min-w-0 flex-1 flex-col">
			<div class="min-h-0 flex-1 overflow-y-auto" data-overlay-scrollbar>
				{#if catalogue.error && !catalogue.loaded}
					<p class="p-4 text-sm text-(--chat-danger)" role="alert">Could not load answers: {catalogue.error} <button class="font-medium underline" onclick={() => catalogue.refresh(true)}>Retry</button></p>
				{:else if !catalogue.loaded || (searchPending && catalogue.ready && !searchError)}
					{@render skeletonRows()}
				{:else}
					<div class="mx-auto w-full max-w-3xl px-3 pb-5">
						{#if searchError}<p class="py-3 text-sm text-(--chat-danger)" role="alert">Could not search answers: {searchError}</p>
						{:else if searchPending}<p class="py-4 text-sm text-(--chat-fg-muted)">Waiting for the connection to search answers.</p>
						{:else if !shown.length}
							<div class="flex flex-col items-center gap-2 px-5 py-12 text-center">
								{#if !query && !unreadOnly}<TaskStateMascot kind="done" identity="answers-empty" size={56} decorative motionAllowed={false}>{#snippet fallback()}{/snippet}</TaskStateMascot>{/if}
								<h3 class="text-sm font-semibold">{query ? 'No answers match this search' : unreadOnly ? 'No unread answers' : 'No answers yet'}</h3>
								<p class="max-w-64 text-xs leading-relaxed text-(--chat-fg-muted)">{query ? 'Search looks in titles, questions, replies and follow-ups.' : unreadOnly ? 'All replies in this view are read.' : 'Ask a quick question in Chat. Its reply is kept here so it is easy to find later.'}</p>
								{#if unreadOnly}<button class="text-xs font-semibold text-(--accent-2)" onclick={() => unreadOnly = false}>Show all answers</button>{/if}
							</div>
						{:else}
							{#each groups as group (group.id)}
								<section aria-label={group.label}>
									<div class="flex items-center gap-2 px-1 pt-3 pb-1 text-xs font-semibold text-(--chat-fg-muted)" class:unread-heading={group.kind === 'unread'}>
										{#if group.kind === 'task' && group.taskId}<h3 class="min-w-0"><AnswerTaskChip id={group.taskId} task={tasks.find(task => task.id === group.taskId)} href={taskHref(group.taskId)} showTitle onclick={onleave} /></h3>
										{:else}<h3>{group.label}</h3>{/if}
										{#if group.kind === 'unread'}<span class="unread-pill rounded-full px-1.5 py-0.5 text-[0.6875rem] tabular-nums">{group.answers.length}</span><span class="flex-1"></span>{#if catalogue.bulkReadSupported}<button class="text-xs font-semibold hover:underline disabled:opacity-40" disabled={!canMarkAll} onclick={markAllRead}>Mark all read</button>{/if}{/if}
									</div>
									<ul class="divide-y divide-(--chat-border) rounded-lg border border-(--chat-border) bg-(--chat-bg)" class:unread-group={group.kind === 'unread'}>
										{#each group.answers as row (row.id)}
											<AnswerListRow {row} {now} {pathname} {tasks} {taskHref} {onnavigate} {onleave} selected={row.id === answerId} dayGroup={group.kind === 'day'} coordinatorTitle={rowCoordinator(row)} {query} ready={catalogue.ready && !reading} onsetread={setRowRead} />
										{/each}
									</ul>
								</section>
							{/each}
						{/if}
						{#if matchingTasks.length}
							<section aria-label="Matching tasks" class="mt-4"><h3 class="px-1 pb-1 text-xs font-semibold text-(--chat-fg-muted)">Matching tasks</h3><ul class="space-y-1">{#each matchingTasks as match (match.id)}<li><AnswerTaskChip id={match.id} task={tasks.find(task => task.id === match.id)} href={taskHref(match.id)} showTitle onclick={onleave} /></li>{/each}</ul></section>
						{/if}
					</div>
				{/if}
			</div>
			{#if markedIds.length}
				<div class="undo-toast mx-3 mb-3 mt-1 flex shrink-0 items-center gap-2 rounded-xl border border-(--chat-border) bg-(--chat-surface) px-3 py-2 text-sm shadow-lg" role="status">
					<span class="min-w-0 flex-1">Marked {markedIds.length} {markedIds.length === 1 ? 'answer' : 'answers'} as read</span><button class="rounded-md px-2 py-1 font-semibold text-(--accent-2) hover:bg-(--chat-surface-2) disabled:opacity-40" onclick={undo} disabled={!catalogue.ready || reading}>Undo</button><button class="toolbar-icon" aria-label="Dismiss Undo" onclick={dismissUndo}><X size={16} /></button>
				</div>
			{/if}
		</div>
		<div class="answers-detail min-h-0 min-w-0 flex-1 overflow-y-auto" data-overlay-scrollbar>
			{#if answerId && answer}
				{#key answerId}<AnswerPage {answer} {catalogue} {now} {tasks} listHref={pathname} {taskHref} chatHref={chatHref(answer)} {onnavigate} {onleave} {onopenTask} ondelete={onlist} />{/key}
			{:else if answerId}
				<div class="missing-bar mx-auto flex h-12 w-full max-w-[41.25rem] items-center px-2">
					<a href={pathname} onclick={onnavigate} class="inline-flex h-9 items-center gap-1 rounded-xl px-2 text-sm font-medium text-(--chat-fg-muted) hover:bg-(--chat-surface) hover:text-(--chat-fg)"><ArrowLeft size={17} /> Answers</a>
				</div>
				<p class="px-4 pb-2 text-center text-xs text-(--chat-fg-muted)" role="status">{catalogue.loaded ? 'This answer is no longer available.' : 'Loading answer…'}</p>
			{:else}
				<div class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-(--chat-fg-muted)"><TaskStateMascot kind="done" identity="answers-detail-empty" size={56} decorative motionAllowed={false}>{#snippet fallback()}{/snippet}</TaskStateMascot><p class="text-sm">Choose an answer to read it.</p></div>
			{/if}
		</div>
	</div>
</div>

<style>
	.answers-panel { container: answers / inline-size; }
	.answers-content { display: flex; }
	.answers-detail { display: none; background: var(--chat-bg); }
	.detail-open .answers-toolbar-wrap, .detail-open .answers-list { display: none; }
	.detail-open .answers-detail { display: block; }
	.toolbar-icon, .answers-toolbar :global(.toolbar-icon) { display: inline-flex; flex: none; align-items: center; justify-content: center; gap: .35rem; min-width: 2rem; height: 2.25rem; padding: 0 .35rem; border-radius: .5rem; font-size: .75rem; font-weight: 600; color: var(--chat-fg-muted); }
	.toolbar-icon:hover:not(:disabled), .answers-toolbar :global(.toolbar-icon:hover:not(:disabled)), .answers-toolbar :global(.toolbar-icon[data-state='open']) { color: var(--chat-fg); background: var(--chat-surface-2); }
	.toolbar-icon:disabled { opacity: .4; }
	.toolbar-icon:focus-visible { outline: 2px solid var(--accent-2); }
	.count-button { background: color-mix(in srgb, var(--accent-2) 8%, var(--chat-surface)); }
	.count-button[aria-pressed='true'] { color: var(--accent-2); background: color-mix(in srgb, var(--accent-2) 18%, var(--chat-bg)); }
	.unread-heading { color: var(--accent-2); }
	.unread-pill { background: color-mix(in srgb, var(--accent-2) 14%, var(--chat-bg)); }
	.unread-group { background: color-mix(in srgb, var(--accent-2) 5%, var(--chat-bg)); border-color: color-mix(in srgb, var(--accent-2) 22%, var(--chat-border)); }
	.wide-label { display: none; }
	@container answers (max-width: 599px) { .search-open .scope-and-count { display: none; } }
	@container answers (min-width: 860px) {
		.wide-label { display: inline; }
		.answers-content .answers-list { display: flex; flex: 0 0 clamp(370px, 39%, 470px); border-right: 1px solid var(--chat-border); }
		.answers-content .answers-detail { display: block; }
		.detail-open .answers-toolbar-wrap { display: block; }
	}
</style>
