<script lang="ts">
	import { MediaQuery } from 'svelte/reactivity';
	import { tick, type Snippet } from 'svelte';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import CheckIcon from '@lucide/svelte/icons/check';
	import LayersIcon from '@lucide/svelte/icons/layers';
	import ListChecksIcon from '@lucide/svelte/icons/list-checks';
	import MessageSquareIcon from '@lucide/svelte/icons/message-square';
	import PauseIcon from '@lucide/svelte/icons/pause';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import SlidersHorizontalIcon from '@lucide/svelte/icons/sliders-horizontal';
	import { questionBadgeText } from '#lib/board.js';
	import * as Popover from '#lib/components/ui/popover/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import ThreadStatusBadge from './chat/ThreadStatusBadge.svelte';
	import { conversationChoices, conversationMenuIndex, coordinatorQuietLine, switcherJob } from '#lib/conversation-switcher.js';
	import CoordinatorMark from './CoordinatorMark.svelte';
	import { coordinatorBadges, coordinatorColor, coordinatorHref, coordinatorMark } from '#lib/coordinators.js';
	import type { BoardQuestion, Overview, ThreadSummary } from '@kemiri/protocol';
	let { shown = true, projectName, backendId, projectId, threadId, threads, questions, now, counts, onshowall, roster, seen, onnew, onalltasks, onmanage, onsavearea, onprefetch, archivedCoordinator, overviewRows, onrosteropen, jobLine, workLabel }: {
		/** A job's state, drawn under its title on a phone and beside it elsewhere. Replaces the project name and the job counts. */
		jobLine?: Snippet<[placement: 'sub' | 'inline']>;
		workLabel?: (row: ThreadSummary) => string;
		shown?: boolean; projectName: string; backendId: string; projectId: string; threadId?: string;
		threads: readonly ThreadSummary[]; questions: readonly BoardQuestion[]; now: number;
		counts: { needsYou: number; working: number }; onshowall: () => void;
		roster?: readonly ThreadSummary[]; seen?: (id: string) => string | null;
		archivedCoordinator?: ThreadSummary;
		overviewRows?: Overview['coordinators'];
		onrosteropen?: (open: boolean) => void;
		/** Saves the description typed in place; false when it could not be saved. */
		onsavearea?: (coordinator: ThreadSummary, area: string) => Promise<boolean>;
		onprefetch?: (id: string) => void;
		onnew?: () => void; onalltasks?: () => void; onmanage?: () => void;
	} = $props();
	const phone = new MediaQuery('(max-width: 639px)');
	let open = $state(false);
	let folds = $state<Record<string, boolean>>({});
	let editing = $state<string>();
	let editor = $state<HTMLElement | null>(null);
	let areaError = $state<string>();
	$effect(() => { if (!shown) open = false; });
	$effect(() => onrosteropen?.(shown && open && !!roster));
	$effect(() => { if (!open) { editing = undefined; areaError = undefined; } });
	let trigger = $state<HTMLButtonElement | null>(null);
	const choices = $derived(conversationChoices(roster ? threads.filter(row => row.kind !== 'coordinator') : threads, backendId, projectId, threadId, now));
	const jobRows = $derived([...choices.visible, ...choices.finished].map(row => ({ ...row, ...switcherJob(row.thread, questions, now) })));
	const jobsOf = (id: string) => jobRows.filter(row => (row.thread.parentThreadId ?? 'main') === id);
	const thread = $derived(archivedCoordinator ?? threads.find(thread => thread.id === (threadId ?? (roster ? 'main' : undefined))));
	const coordinator = $derived(thread && (thread.main || thread.kind === 'coordinator') ? thread : undefined);
	const coordinatorActivity = $derived(coordinator ? coordinatorBadges(coordinator) : undefined);
	const otherCoordinatorsNeedingAttention = $derived(roster?.filter(row => row.id !== (threadId ?? 'main') && coordinatorBadges(row).needsYou > 0).length ?? 0);
	const attentionBadge = $derived(questionBadgeText(otherCoordinatorsNeedingAttention));
	const titleTooltip = $derived(coordinator?.area || 'Switch conversation (Alt+J)');
	function close() { open = false; trigger?.focus(); }
	function choose(event: MouseEvent, current: boolean) {
		if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
		if (current) event.preventDefault();
		close();
	}
	function act(action?: () => void) { close(); action?.(); }
	function foldOpen(id: string, finished: readonly { current: boolean }[]) { return folds[id] ?? finished.some(row => row.current); }
	function keyboard(event: KeyboardEvent) {
		if ((event.target as HTMLElement).isContentEditable) return;
		if (event.key === 'Escape') { event.preventDefault(); close(); return; }
		const menu = event.currentTarget as HTMLElement;
		const rows = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]')).filter(row => row.getClientRects().length && getComputedStyle(row).visibility !== 'hidden');
		const index = conversationMenuIndex(event.key, rows.indexOf(document.activeElement as HTMLElement), rows.length);
		if (index !== undefined) { event.preventDefault(); rows[index]?.focus(); }
	}
	async function focusMenu(event: Event) {
		event.preventDefault(); await tick();
		document.querySelector<HTMLElement>('[data-conversation-menu] [role="menuitem"]')?.focus();
	}
	function shortcut(event: KeyboardEvent) {
		if (shown && !event.defaultPrevented && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key.toLowerCase() === 'j') {
			event.preventDefault(); open = true;
		}
	}
	/** One tap on the pencil turns the description into a field in place; Enter or leaving it saves, Escape drops it. */
	async function startEditing(row: ThreadSummary) {
		areaError = undefined; editing = row.id; await tick();
		if (!editor) return;
		editor.textContent = row.area ?? '';
		editor.focus();
		const range = document.createRange(); range.selectNodeContents(editor);
		const selection = getSelection(); selection?.removeAllRanges(); selection?.addRange(range);
	}
	let cancelEdit = false;
	async function finishEditing(row: ThreadSummary) {
		const text = editor?.textContent?.trim() ?? '';
		const save = !cancelEdit;
		cancelEdit = false; editing = undefined;
		if (!save || !text || text === (row.area ?? '').trim() || !onsavearea) return;
		if (!await onsavearea(row, text)) areaError = 'Could not save the description.';
	}
	function editorKeys(event: KeyboardEvent, row: ThreadSummary) {
		if (event.key !== 'Enter' && event.key !== 'Escape') return;
		event.preventDefault(); event.stopPropagation();
		cancelEdit = event.key === 'Escape';
		editor?.blur();
	}
</script>

<svelte:window onkeydown={shortcut} />

{#snippet title()}
	{#if roster}
		{#if coordinator}<span class="switcher-avatar flex shrink-0 items-center @max-[7rem]/switcher:hidden" class:working={coordinatorActivity?.working && !coordinatorActivity.paused && !coordinator.archived} style:--c={coordinatorColor(coordinator)}><CoordinatorMark thread={coordinator} /></span>{/if}
		<span class="conversation-name min-w-0 leading-tight">{#if jobLine}{#if phone.current}{@render jobLine('sub')}{/if}{:else}<small class="block truncate text-[.65rem] text-(--chat-fg-muted)">{projectName}</small>{/if}{#key threadId}<strong class="block truncate">{thread?.title || threadId || 'General'}</strong>{/key}</span>
		{#if coordinator}
			{#if coordinator.archived}
				<span class="shrink-0 text-xs text-(--chat-fg-subtle)">Archived</span>
			{:else if coordinatorActivity?.paused}
				<span class="shrink-0 text-(--chat-fg-muted) @max-[7rem]/switcher:sr-only" role="img" aria-label="Paused" title="Paused"><PauseIcon class="size-3.5" /></span>
			{:else if coordinatorActivity?.working}
				<span class="sr-only">Working</span>
			{/if}
		{:else if thread && !jobLine}<ThreadStatusBadge {thread} class="shrink-0 max-sm:sr-only" />{/if}
	{:else}
		<span class="min-w-0 truncate"><strong>{threadId ? thread?.title || threadId : projectName}</strong>{#if !threadId}<span class="font-normal text-(--chat-fg-subtle)"> · Main chat</span>{/if}</span>
		{#if thread}<ThreadStatusBadge {thread} class="shrink-0 max-sm:sr-only" />{/if}
	{/if}
	<ChevronDownIcon class="trig-chev @max-[6rem]/switcher:hidden size-3.5 shrink-0 text-(--chat-fg-muted)" />
	{#if attentionBadge}
		<span class="sw-pill coordinator-attention shrink-0" title={`${otherCoordinatorsNeedingAttention} other coordinators need attention`}>
			<span aria-hidden="true">{attentionBadge}</span><span class="sr-only">{otherCoordinatorsNeedingAttention} other {otherCoordinatorsNeedingAttention === 1 ? 'coordinator needs' : 'coordinators need'} attention</span>
		</span>
	{/if}
{/snippet}
{#snippet footer(items: { icon: typeof PlusIcon; label: string; run?: () => void; strong?: boolean }[])}
	<div class="sw-foot" role="presentation">
		{#each items as item (item.label)}
			{@const Icon = item.icon}
			<button role="menuitem" type="button" class="sw-fb" class:strong={item.strong} onclick={() => act(item.run)}><Icon aria-hidden="true" /><span>{item.label}</span></button>
		{/each}
	</div>
{/snippet}
{#snippet glyph(kind: ReturnType<typeof switcherJob>['glyph'])}
	{#if kind === 'working'}<span class="sw-spin"></span>
	{:else if kind === 'failed'}<span class="sw-dot bad"></span>
	{:else if kind === 'needs_you'}<span class="sw-dot warn"></span>
	{:else if kind === 'finished'}<CheckIcon class="sw-done size-3.5" aria-hidden="true" />
	{:else}<span class="sw-dot"></span>{/if}
{/snippet}
{#snippet jobs(rows: typeof jobRows)}
	{#each rows as row (row.href)}
		<a role="menuitem" href={row.href} onclick={event => choose(event, row.current)} class="sw-job" class:here={row.current} class:fin={row.settled} aria-current={row.current ? 'page' : undefined}>
			<span class="sw-jd">{@render glyph(row.glyph)}</span>
			<span class="sw-jx"><span class="sw-jt">{row.title}</span>{#if row.line}<span class="sw-jl">{row.line}</span>{/if}</span>
			<span class="sw-jm">{#if row.word}<span class="sw-word" class:bad={row.state === 'failed'} class:warn={row.state === 'needs_you'}>{row.word}</span>{/if}<span>{row.age}</span></span>
		</a>
	{/each}
{/snippet}
{#snippet finished(id: string, rows: typeof jobRows)}
	{#if rows.length}
		{@const unfolded = foldOpen(id, rows)}
		<div class="sw-finbox" class:open={unfolded}>
			<button role="menuitem" type="button" class="sw-job more" aria-expanded={unfolded} onclick={() => folds[id] = !unfolded}>
				<span class="sw-jd"><ChevronRightIcon class="sw-chev-r size-3.5" aria-hidden="true" /></span>
				<span class="sw-jx"><span class="sw-jt">{rows.length} finished</span></span>
			</button>
			<div class="sw-fold"><div class="sw-in">{@render jobs(rows)}</div></div>
		</div>
	{/if}
{/snippet}
{#snippet list()}
	<div role="menu" tabindex="-1" aria-label="Conversations" data-conversation-menu onkeydown={keyboard} class="sw-menu">
		<div class="sw-list">
		{#if roster}
			{#each archivedCoordinator ? [...roster, archivedCoordinator] : roster as row, index (row.id)}
				{@const here = row.id === (threadId ?? 'main')}
				{@const badges = coordinatorBadges(row, seen?.(row.id))}
				{@const own = jobsOf(row.id)}
				{@const live = own.filter(job => !job.settled)}
				{@const done = own.filter(job => job.settled)}
				{@const quiet = coordinatorQuietLine(row, overviewRows?.find(entry => entry.coordinatorId === row.id)?.counts.open, workLabel?.(row))}
				<div class="sw-grp" class:here style:--c={coordinatorColor(row)} style:--n={index}>
					<div class="sw-card">
						<a role="menuitem" href={coordinatorHref(backendId, projectId, row.id)} onclick={event => choose(event, here)}
							onpointerenter={event => { if (event.pointerType === 'mouse' && !here) onprefetch?.(row.id); }}
							aria-current={here ? 'page' : undefined} class="sw-co">
							<span class="sw-av" class:working={badges.working && !badges.paused && !row.archived} aria-hidden="true">{coordinatorMark(row.title)}</span>
							<span class="sw-tx">
								<span class="sw-nm"><b>{row.title}</b>{#if badges.unread}<i class="sw-unread" title="Unread reply" role="img" aria-label="Unread reply"></i>{/if}{#if index < 9}<span class="sw-key" aria-hidden="true">Alt {index + 1}</span>{/if}</span>
								{#if quiet}<span class="sw-sub" class:wrap={!!workLabel}>{quiet}</span>{/if}
							</span>
							<span class="sw-tok">
								{#if badges.paused}<span title="Paused"><PauseIcon class="size-3.5" aria-hidden="true" /></span>{/if}
								{#if badges.needsYou}<span class="sw-pill" title="{badges.needsYou} wait on you">{badges.needsYou}<span class="sr-only"> wait on you</span></span>{/if}
							</span>
							<span class="sr-only">, {row.archived ? 'Archived' : badges.state}</span>
						</a>
						{#if here}
							<div class="sw-area">
								{#if editing === row.id}
									<div class="sw-areatext editing" contenteditable="plaintext-only" role="textbox" tabindex="0" aria-multiline="true" aria-label="Description" bind:this={editor} onkeydown={event => editorKeys(event, row)} onblur={() => finishEditing(row)}></div>
								{:else}
									<p class="sw-areatext" id="switcher-area">{row.area || 'No description yet'}</p>
									{#if !row.archived && onsavearea}
										<button role="menuitem" type="button" class="sw-ib" aria-label="Edit description" title="Edit description" onclick={() => startEditing(row)}><PencilIcon class="size-3.5" aria-hidden="true" /></button>
									{/if}
								{/if}
							</div>
							{#if areaError}<p class="sw-error" role="alert">{areaError}</p>{/if}
						{/if}
					</div>
					{@render jobs(live)}
					{@render finished(row.id, done)}
				</div>
			{/each}
		{:else}
			{@const live = jobRows.filter(job => !job.settled)}
			{@const done = jobRows.filter(job => job.settled)}
			<div class="sw-grp" class:here={choices.main.current} style:--c="var(--accent-2)" style:--n="0">
				<div class="sw-card">
					<a role="menuitem" href={choices.main.href} onclick={event => choose(event, choices.main.current)} aria-current={choices.main.current ? 'page' : undefined} class="sw-co">
						<span class="sw-av" aria-hidden="true"><MessageSquareIcon class="size-4" /></span>
						<span class="sw-tx"><span class="sw-nm"><b>Main chat</b></span><span class="sw-sub wrap">You talk here. It hands big jobs to the background and reports back.</span></span>
						{#if choices.main.current}<span class="sr-only">You are here</span>{/if}
					</a>
				</div>
				{@render jobs(live)}
				{@render finished('main-chat', done)}
			</div>
		{/if}
		</div>
		{#if roster}
			{@render footer([
				{ icon: PlusIcon, label: 'New', run: onnew, strong: true },
				{ icon: ListChecksIcon, label: 'All tasks', run: onalltasks },
				{ icon: LayersIcon, label: 'All jobs', run: onshowall },
				{ icon: SlidersHorizontalIcon, label: 'Manage', run: onmanage }
			])}
		{:else}
			{@render footer([{ icon: LayersIcon, label: 'All jobs', run: onshowall }])}
		{/if}
	</div>
{/snippet}

<div class="@container/switcher flex min-w-0 flex-1 flex-wrap items-center gap-1 sm:flex-nowrap">
	{#if phone.current}
		<Dialog.Root bind:open>
			<Dialog.Trigger bind:ref={trigger} class="switcher-trigger max-sm:w-full" aria-haspopup="menu" aria-keyshortcuts="Alt+J" title={titleTooltip}>{@render title()}</Dialog.Trigger>
			<Dialog.Content showCloseButton={false} class="top-auto bottom-0 left-0 max-h-[90dvh] w-full max-w-none translate-x-0 translate-y-0 gap-0 overflow-hidden rounded-t-[28px] rounded-b-none p-0 pb-[env(safe-area-inset-bottom)] duration-300 data-open:zoom-in-100 data-closed:zoom-out-100 data-open:slide-in-from-bottom-full data-closed:slide-out-to-bottom-full" onOpenAutoFocus={focusMenu} onCloseAutoFocus={event => { event.preventDefault(); trigger?.focus(); }}>
				<div class="sw-grab" aria-hidden="true"></div>
				<Dialog.Title class="sw-sheet-title">{roster ? 'Coordinators' : 'Conversations'} · {projectName}</Dialog.Title>
				<Dialog.Description class="sr-only">{roster ? 'Switch between coordinators and their background jobs.' : 'Switch between Main chat and background jobs.'}</Dialog.Description>
				{@render list()}
			</Dialog.Content>
		</Dialog.Root>
	{:else}
		<Popover.Root bind:open>
			<Popover.Trigger bind:ref={trigger} class="switcher-trigger max-sm:w-full" aria-haspopup="menu" aria-keyshortcuts="Alt+J" title={titleTooltip}>{@render title()}</Popover.Trigger>
			<Popover.Content align="start" class="sw-pop w-[24rem] max-w-[calc(100vw-2rem)] gap-0 overflow-hidden rounded-2xl p-0 shadow-(--tone-shadow)" onOpenAutoFocus={focusMenu} onCloseAutoFocus={event => { event.preventDefault(); trigger?.focus(); }}>{@render list()}</Popover.Content>
		</Popover.Root>
	{/if}
	{#if jobLine && !phone.current}{@render jobLine('inline')}{/if}
	{#if !roster && !jobLine}<div class="max-sm:sr-only flex shrink-0 gap-1 pb-1 text-[0.625rem] sm:pb-0" aria-label="Background job counts">
		<span class="rounded-full bg-(--chat-warning)/10 px-1.5 py-1 text-(--chat-warning)" title="Background jobs needing you">{counts.needsYou} needs you</span>
		<span class="rounded-full bg-(--chat-surface-2) px-1.5 py-1 text-(--chat-fg-muted)" title="Background jobs working">{counts.working} working</span>
	</div>{/if}
</div>
<style>
	/* Trigger */
	:global(.switcher-trigger) { display:flex; align-items:center; gap:0.375rem; min-width:0; min-height:2.75rem; border-radius:0.625rem; padding:0.25rem 0.5rem; font-size:0.9375rem; text-align:left; }
	:global(.switcher-trigger) :global(.trig-chev) { transition:transform 220ms cubic-bezier(.2,.8,.2,1); }
	:global(.switcher-trigger[data-state='open']) :global(.trig-chev) { transform:rotate(180deg); }
	.conversation-name strong { font-weight:650; }
	.sw-pill, .coordinator-attention { display:grid; place-items:center; min-width:1.25rem; height:1.25rem; padding-inline:.375rem; border-radius:.625rem; background:color-mix(in srgb,var(--tone-warning) 20%,transparent); color:color-mix(in srgb,var(--tone-warning) 78%,var(--tone-fg)); font-size:.71875rem; font-weight:700; font-variant-numeric:tabular-nums; line-height:1; flex:none; }
	.switcher-avatar { position:relative; }
	.switcher-avatar.working::after { content:""; position:absolute; inset:-3px; border-radius:.6rem; padding:1.5px; background:conic-gradient(from var(--sw-ang),transparent 0 50%,color-mix(in srgb,var(--c) 85%,var(--tone-fg)) 100%); mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0); -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); -webkit-mask-composite:xor; mask-composite:exclude; animation:sw-orbit 2.8s linear infinite; pointer-events:none; }
	@media (width < 40rem) {
		:global(.switcher-trigger) { gap:6px; padding:4px; min-height:48px; position:relative; }
		.conversation-name { display:flex; flex-direction:column-reverse; }
		.conversation-name small { font-size:.6875rem; }
		@container switcher (width >= 64px) {
			.switcher-avatar { display:flex; }
			.switcher-avatar :global(.coordinator-mark) { width:22px; height:22px; border-radius:50%; font-size:12px; }
			.switcher-avatar.working::after { border-radius:50%; }
		}
		@media (prefers-reduced-motion:no-preference) { .conversation-name strong { animation:sw-rename 240ms both; } }
	}
	@media (width >= 40rem) { @media (prefers-reduced-motion:no-preference) { .conversation-name strong { animation:sw-rename 240ms both; } } }
	:global(.switcher-trigger:hover) { background:var(--chat-surface-2); }
	:global(.switcher-trigger:focus-visible) { outline:2px solid var(--tone-ring); }

	/* Menu */
	.sw-menu { --sw-pop:var(--tone-bg); display:flex; flex-direction:column; min-height:0; max-height:min(70dvh,40rem); background:var(--sw-pop); color:var(--tone-fg); font-size:14px; line-height:1.35; }
	:global(.dark) .sw-menu { --sw-pop:var(--popover); }
	.sw-menu:focus { outline:none; }
	.sw-menu a, .sw-menu button { color:inherit; text-align:left; text-decoration:none; -webkit-tap-highlight-color:transparent; }
	.sw-menu :focus-visible { outline:2px solid var(--tone-ring); outline-offset:-2px; border-radius:inherit; }
	.sw-list { overflow-y:auto; overscroll-behavior:contain; padding:6px; min-height:0; flex:1; scrollbar-width:thin; scrollbar-color:var(--tone-border-strong) transparent; }
	.sw-grp + .sw-grp { margin-top:2px; }
	.sw-grp { animation:sw-rise .34s cubic-bezier(.2,.8,.2,1) both; animation-delay:calc(var(--n,0) * 30ms + 40ms); }
	.sw-card { border-radius:14px; transition:background .28s; }
	.here > .sw-card { background:linear-gradient(135deg,color-mix(in srgb,var(--c) 20%,transparent),color-mix(in srgb,var(--c) 9%,transparent)); }
	.sw-co { display:flex; align-items:center; gap:10px; width:100%; padding:8px; border-radius:14px; min-height:52px; transition:background .15s; }
	.sw-co:hover { background:var(--tone-surface-2); }
	.here > .sw-card > .sw-co:hover { background:transparent; }
	.sw-co:hover .sw-key, .sw-co:focus-visible .sw-key { opacity:1; }
	.sw-av { position:relative; flex:none; display:grid; place-items:center; width:32px; height:32px; border-radius:10px; font-weight:700; font-size:14px; line-height:1; background:linear-gradient(140deg,color-mix(in srgb,var(--c) 36%,var(--sw-pop)),color-mix(in srgb,var(--c) 16%,var(--sw-pop))); color:color-mix(in srgb,var(--c) 58%,var(--tone-fg)); }
	.sw-av.working::after { content:""; position:absolute; inset:-3px; border-radius:13px; padding:1.5px; background:conic-gradient(from var(--sw-ang),transparent 0 50%,color-mix(in srgb,var(--c) 85%,var(--tone-fg)) 100%); mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0); -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); -webkit-mask-composite:xor; mask-composite:exclude; animation:sw-orbit 2.8s linear infinite; }
	.sw-tx { min-width:0; flex:1; display:flex; flex-direction:column; gap:2px; }
	.sw-nm { display:flex; align-items:center; gap:7px; min-width:0; font-weight:600; font-size:14.5px; }
	.sw-nm > b { font-weight:inherit; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
	.sw-sub { font-size:12.5px; color:var(--tone-fg-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
	.sw-sub.wrap { white-space:normal; }
	.sw-unread { width:6px; height:6px; border-radius:50%; background:var(--tone-accent-2); flex:none; }
	.sw-key { font:500 10.5px/1 var(--font-sans); color:var(--tone-fg-muted); opacity:0; transition:opacity .15s; white-space:nowrap; flex:none; }
	.sw-tok { display:flex; align-items:center; gap:8px; flex:none; color:var(--tone-fg-muted); }
	.sw-area { display:flex; align-items:flex-start; gap:4px; padding:0 6px 10px 50px; }
	.sw-areatext { margin:0; flex:1; min-width:0; font-size:12.5px; color:var(--tone-fg-muted); line-height:1.45; border-radius:6px; outline-offset:3px; white-space:pre-line; overflow-wrap:anywhere; }
	.sw-areatext.editing { color:var(--tone-fg); outline:2px solid var(--tone-ring); }
	.sw-error { margin:0; padding:0 12px 8px 50px; font-size:12px; color:var(--tone-danger); }
	.sw-ib { display:grid; place-items:center; width:28px; height:28px; margin-top:-5px; border-radius:8px; color:var(--tone-fg-muted); flex:none; }
	.sw-ib:hover { background:color-mix(in srgb,var(--tone-fg) 8%,transparent); color:var(--tone-fg); }

	/* Jobs */
	.sw-job { display:flex; align-items:flex-start; gap:10px; width:100%; padding:6px 8px; border-radius:10px; min-height:32px; transition:background .15s; background:none; border:0; cursor:pointer; font:inherit; }
	.sw-job:hover { background:var(--tone-surface-2); }
	.sw-job.here { background:color-mix(in srgb,var(--tone-accent-2) 13%,transparent); }
	.sw-jd { width:32px; height:20px; flex:none; display:grid; place-items:center; color:var(--tone-fg-muted); }
	.sw-dot { width:7px; height:7px; border-radius:50%; background:var(--k,var(--tone-fg-muted)); }
	.sw-dot.bad { --k:var(--tone-danger); box-shadow:0 0 0 4px color-mix(in srgb,var(--tone-danger) 16%,transparent); }
	.sw-dot.warn { --k:var(--tone-warning); box-shadow:0 0 0 4px color-mix(in srgb,var(--tone-warning) 16%,transparent); }
	.sw-spin { width:12px; height:12px; border-radius:50%; border:1.6px solid color-mix(in srgb,var(--tone-accent-2) 24%,transparent); border-top-color:var(--tone-accent-2); animation:sw-spin 1.2s linear infinite; }
	:global(.sw-done) { color:var(--tone-success); }
	.sw-jx { min-width:0; flex:1; display:flex; flex-direction:column; gap:2px; }
	.sw-jt { font-size:13.5px; font-weight:500; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; line-height:20px; }
	.sw-jl { font-size:12.5px; color:var(--tone-fg-muted); line-height:1.4; display:-webkit-box; -webkit-line-clamp:2; line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
	.sw-jm { font-size:12px; color:var(--tone-fg-muted); white-space:nowrap; line-height:20px; flex:none; display:flex; align-items:center; gap:6px; }
	.sw-word { font-weight:600; }
	.sw-word.bad { color:var(--tone-danger); }
	.sw-word.warn { color:color-mix(in srgb,var(--tone-warning) 78%,var(--tone-fg)); }
	.more .sw-jt { color:var(--tone-fg-muted); font-weight:500; }
	.fin .sw-jt { color:var(--tone-fg-muted); font-weight:450; }
	:global(.sw-chev-r) { transition:transform .22s; }
	.open > .more :global(.sw-chev-r) { transform:rotate(90deg); }
	.sw-fold { display:grid; grid-template-rows:0fr; transition:grid-template-rows .28s cubic-bezier(.2,.8,.2,1); }
	.sw-in { overflow:hidden; min-height:0; visibility:hidden; opacity:0; transition:opacity .2s,visibility 0s .28s; }
	.open > .sw-fold { grid-template-rows:1fr; }
	.open > .sw-fold > .sw-in { visibility:visible; opacity:1; transition:opacity .28s .06s,visibility 0s; }

	/* Footer */
	.sw-foot { display:flex; gap:2px; padding:6px; border-top:1px solid var(--tone-border); flex:none; }
	.sw-fb { flex:1; display:flex; align-items:center; justify-content:center; gap:6px; height:36px; border-radius:10px; font-size:13px; font-weight:500; color:var(--tone-fg-muted) !important; transition:background .15s,color .15s,transform .12s; white-space:nowrap; background:none; border:0; cursor:pointer; }
	.sw-fb :global(svg) { width:18px; height:18px; flex:none; }
	.sw-fb:hover { background:var(--tone-surface-2); color:var(--tone-fg) !important; }
	.sw-fb:active { transform:scale(.96); }
	.sw-fb.strong { color:var(--tone-fg) !important; }
	@container switcher (max-width:400px) { .sw-fb :global(svg) { display:none; } }

	/* Phone sheet */
	:global(.sw-sheet-title) { padding:6px 22px 8px; font-size:12px; font-weight:600; color:var(--tone-fg-muted); letter-spacing:.02em; flex:none; }
	.sw-grab { width:32px; height:4px; border-radius:4px; background:var(--tone-border-strong); margin:10px auto 4px; flex:none; }
	@media (width < 40rem) {
		.sw-menu { max-height:calc(90dvh - 4rem); }
		.sw-list { padding:0 10px 6px; }
		.sw-co { min-height:62px; padding:10px; gap:12px; }
		.sw-av { width:36px; height:36px; border-radius:12px; font-size:15px; }
		.sw-av.working::after { border-radius:15px; }
		.sw-nm { font-size:16px; }
		.sw-sub { font-size:13px; }
		.sw-key { display:none; }
		.sw-pill { min-width:22px; height:22px; border-radius:11px; font-size:12.5px; }
		.sw-area { padding:0 2px 6px 58px; align-items:center; }
		.sw-areatext { font-size:13.5px; }
		.sw-ib { width:44px; height:44px; border-radius:12px; margin-top:0; }
		.sw-error { padding-left:58px; }
		.sw-job { min-height:44px; padding:11px 10px; gap:12px; }
		.sw-jd { width:36px; height:22px; }
		.sw-jt { font-size:14.5px; line-height:22px; }
		.sw-jl { font-size:13px; }
		.sw-jm { font-size:12.5px; line-height:22px; }
		.sw-foot { padding:4px 10px 0; }
		.sw-fb { height:54px; flex-direction:column; gap:4px; font-size:11.5px; border-radius:14px; }
		.sw-fb :global(svg) { width:20px; height:20px; display:block; }
	}
	@media (prefers-reduced-motion:reduce) {
		.sw-menu *, .sw-menu :global(*), .switcher-avatar::after, .conversation-name strong, :global(.switcher-trigger) :global(.trig-chev) { animation:none !important; transition:none !important; }
	}
</style>
