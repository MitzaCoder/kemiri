<script lang="ts">
 import { inspectorHref } from '#lib/backends.js';
	import { provideProjectApps, useProjectApps } from '#lib/agent-apps.svelte.js';
	import { provideSharedBrowser, useSharedBrowser } from '#lib/shared-browser.svelte.js';
	import { rememberConversationView, conversationBack } from "#lib/conversation-navigation.svelte.js";
	import { agentWaitingForUser } from '#lib/agent-activity.js';
	import type { ProjectBoard } from '#lib/board.svelte.js';
	import type { ProjectThreads } from '#lib/threads.svelte.js';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import BookOpenIcon from '@lucide/svelte/icons/book-open';
	import BotIcon from '@lucide/svelte/icons/bot';
	import PaperclipIcon from '@lucide/svelte/icons/paperclip';
	import ProjectArtifactsPanel from '#lib/components/artifacts/ProjectArtifactsPanel.svelte';
	import InfoIcon from '@lucide/svelte/icons/info';
	import TerminalIcon from '@lucide/svelte/icons/terminal';
	import FileDiffIcon from '@lucide/svelte/icons/file-diff';

	import { openWorkingChanges } from '#lib/code/working-changes-navigation.js';

	import { provideFilesNavigation } from '#lib/code/files-navigation.svelte.js';
	import { PROJECT_ROOT } from '#lib/code/file-location.js';
	import { onMount } from 'svelte';
 import { page } from '$app/state';
	import Banner from '#lib/components/Banner.svelte';
	import ConnectionBadge from '#lib/components/ConnectionBadge.svelte';
	import ContextPanel from '#lib/components/ContextPanel.svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import * as Popover from '#lib/components/ui/popover/index.js';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import { phoneNavigation } from '#lib/chat/phone-navigation.js';
	import ProjectsMenuButton from '#lib/components/ProjectsMenuButton.svelte';
	import ConversationSidebar from '#lib/components/ConversationSidebar.svelte';
	import MemoryPanel from '#lib/components/MemoryPanel.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import TranscriptColumn from '#lib/components/chat/TranscriptColumn.svelte';
	import { provideArtifactScope } from '#lib/artifacts.svelte.js';
	import { provideAttachmentRead } from '#lib/chat/file-scope.js';
	import { provideRefLinks } from '#lib/ref-links.svelte.js';
	import RefCardHost from '#lib/components/RefCardHost.svelte';
	import { fullTime } from '#lib/chat/time.js';
	import { projectHref, threadHref, workerHref } from '#lib/backends.js';
	import { startedLabel, type GlanceIdentity } from '#lib/glance.js';
	import { terminalHref } from '#lib/terminal.js';
	import {
		modelLabel,
		ProjectMemory,
		ProjectWorkers,
		type BackendConnection,
		type ChatSession,
		type ProjectContext
	} from '#lib/harness.svelte.js';
	import { visibleSidebarTabs, type SidebarTab } from '#lib/sidebar.js';
	import type { MemoryScope } from '@kemiri/protocol';
	import { CHAT_COLUMN_CLASS } from '#lib/chat/layout.js';
	import { buildTranscript, liveState } from '#lib/transcript.js';
	import { workerPlace, workerStatusLabel } from '#lib/workers.js';
	import ChatViewSwitch from '#lib/components/chat/ChatViewSwitch.svelte';
	import { chatView } from '#lib/chat/view.svelte.js';
	import DiskMenuRows from '#lib/components/DiskMenuRows.svelte';
	import { lowDisks } from '@kemiri/client';
	import { backendSettingsHref, projectAdvancedHref } from '#lib/settings.js';
	import { workerStateLine } from '#lib/background-job-page.js';
	import ReplyIcon from '@lucide/svelte/icons/reply';
	import { Separator } from '#lib/components/ui/separator/index.js';

	/**
	 * One worker's conversation, read-only: the same turns, tool cards and markdown
	 * as the coordinator's chat, without a composer. The user talks to the
	 * coordinator, never to a worker. The right sidebar shows this worker's context,
	 * the project's workers and its memory, exactly as the chat's does.
	 */
	let {
		backend,
		projectId,
		workerId,
		threadId
	}: {
		backend: BackendConnection;
		projectId: string;
		workerId: string;
		/** The background job this worker works for; undefined for main's workers. */
		threadId?: string;
	} = $props();

	/** Where this worker reports: main's chat, or its background job's. */
	const coordinatorHref = $derived(
		threadId === undefined ? projectHref(backend.id, projectId) : threadHref(backend.id, projectId, threadId)
	);

	const project = $derived(backend.projects.find((entry) => entry.id === projectId));
	provideProjectApps(useProjectApps(() => backend.features?.includes('apps') ? { client: backend.client, projectId } : undefined));
	// A browser card in the worker's chat shows its tab live, the way it does in the project chat.
	provideSharedBrowser(useSharedBrowser(() => backend.features?.includes('shared-browser') ? { client: backend.client } : undefined));
	provideArtifactScope(() => ({ client: backend.client, projectId, available: backend.supports('artifacts') }));
	provideAttachmentRead(() => ({ backendId: backend.id, read: (url) => backend.attachmentRequest(url) }));
	provideRefLinks(() => ({ links: project?.links, status: () => undefined }));
	const supportsWorkers = $derived(backend.supports('workers'));
	const supportsMemory = $derived(backend.supports('memory'));

	let session = $state<ChatSession | undefined>(undefined);
	let workers = $state<ProjectWorkers | undefined>(undefined);
	let projectContext = $state<ProjectContext | undefined>(undefined);
	let memory = $state<ProjectMemory | undefined>(undefined);
	/** The right sidebar: open, which tab, and whether it fills the page below the header. */
	const phone = new MediaQuery('(width < 40rem)');
	let menuOpen = $state(false);
	let sidebarOpen = $state(false);
	let sidebarTab = $state<SidebarTab>('info');
	let sidebarExpanded = $state(false);
	rememberConversationView(() => ({ open: sidebarOpen, tab: sidebarTab, expanded: sidebarExpanded }), saved => {
		sidebarOpen = saved.open; sidebarTab = saved.tab; sidebarExpanded = saved.expanded;
	});

	// The board is the coordinator's: a worker's page has no Board tab.
	const sidebarTabs = $derived(
		visibleSidebarTabs((feature) => backend.supports(feature)).filter((entry) => entry !== 'board')
	);
	const supportsSidebar = $derived(sidebarTabs.length > 0);

	const worker = $derived(workers?.worker(workerId));
	/** Who the Info tab is about: this worker, its task and what it runs on. */
	const infoIdentity = $derived<GlanceIdentity>({
		name: worker?.title || workerId,
		color: '#a78bfa',
		kind: worker?.taskId ? `worker · ${worker.taskId}` : 'worker',
		...(worker ? { model: modelLabel(worker.model, backend.models) } : {}),
		...(worker?.thinkingLevel ? { thinking: `${worker.thinkingLevel} thinking` } : {})
	});
	const filesNavigation = provideFilesNavigation(() => backend.features?.includes('project-files') === true,
		() => worker?.workspacePath ? { kind: 'worker', workerId } : threadId ? { kind: 'thread', threadId } : PROJECT_ROOT,
		() => worker?.workspacePath ?? (threadId ? undefined : project?.path));

	const live = $derived(liveState(session?.view));
	const entryAnchor = $derived(Number(/^#entry-([1-9]\d*)$/.exec(page.url.hash)?.[1]) || undefined);
 const items = $derived(buildTranscript(session?.entries ?? [], live, entryAnchor === undefined ? {} : { entryAnchor }));
 $effect(() => {
  const id = entryAnchor;
  const current = session;
  if (id === undefined || !current || current.status !== 'live') return;
  let cancelled = false;
  void (async () => {
   // Work-log links usually point into the tail. Bound paging for older retained runs.
   for (let pages = 0; pages < 8 && !cancelled && current.canLoadEarlier && (current.entries[0]?.id ?? 0) > id; pages++) await current.loadEarlier();
   if (!cancelled) requestAnimationFrame(() => document.getElementById(`entry-${id}`)?.scrollIntoView({ block: 'start' }));
  })().catch(() => { /* The regular earlier-history control is still available. */ });
  return () => { cancelled = true; };
 });
	const busy = $derived(live?.run !== undefined);
	let board = $state<ProjectBoard | undefined>(undefined);
	/** The job (or coordinator) this worker reports to, for its title and the way back. */
	let parentThreads = $state<ProjectThreads | undefined>(undefined);
	$effect(() => {
		if (threadId === undefined || !backend.supports('threads')) return;
		const watched = backend.watchThreads(projectId);
		parentThreads = watched;
		return () => { watched.stop(); if (parentThreads === watched) parentThreads = undefined; };
	});
	const parentTitle = $derived(threadId === undefined ? (backend.supports('coordinators') ? 'General' : 'Main chat') : parentThreads?.thread(threadId)?.title || 'its job');
	const stateLine = $derived(worker ? workerStateLine(worker.status, parentTitle) : undefined);
	const storageHref = $derived(backend.supports('storage-summary') ? backendSettingsHref(backend.id, 'storage') : backend.supports('storage') ? projectAdvancedHref(backend.id, projectId, 'storage') : undefined);
	const diskLow = $derived(backend.supports('server-status') && lowDisks(backend.status).length > 0);
	const waitingForUser = $derived(agentWaitingForUser(board?.board?.questions ?? [], threadId, worker?.taskId, true));
	$effect(() => {
		if (!backend.supports('board')) return;
		const watched = backend.watchBoard(projectId);
		board = watched;
		return () => { watched.stop(); if (board === watched) board = undefined; };
	});

	function updatedTitle(worker: { updatedAt: string }): string {
		const ms = Date.parse(worker.updatedAt);
		return Number.isNaN(ms) ? worker.updatedAt : fullTime(ms);
	}

	onMount(() => {
		void backend.ensureLoaded();
	});

	$effect(() => {
		if (!supportsWorkers) {
			workers = undefined;
			return;
		}
		const created = backend.watchWorkers(projectId, threadId);
		workers = created;
		return () => {
			created.stop();
			if (workers === created) workers = undefined;
		};
	});

	$effect(() => {
		const id = workerId;
		if (id.length === 0 || !supportsWorkers || !backend.supports('conversation')) {
			session = undefined;
			return;
		}
		const created = backend.watchWorker(projectId, id, { min: 50, max: 100 }, threadId);
		session = created;
		return () => {
			created.stop();
			if (session === created) session = undefined;
		};
	});

	$effect(() => {
		const id = workerId;
		if (id.length === 0 || !backend.supports('context')) {
			projectContext = undefined;
			return;
		}
		const created = backend.watchContext(projectId, id, threadId);
		projectContext = created;
		return () => {
			created.stop();
			if (projectContext === created) projectContext = undefined;
		};
	});

	// `supportsMemory` is derived, so a reconnect's identical feature list does not recreate the panel and drop the
	// open file and the archived toggle.
	$effect(() => {
		if (!supportsMemory) {
			memory = undefined;
			return;
		}
		const created = backend.watchMemory(projectId);
		memory = created;
		return () => {
			created.stop();
			if (memory === created) memory = undefined;
		};
	});

	/** A memory card's topic opens in the Memory tab, in the scope it was found in. */
	function openMemoryTopic(fileId: string, scope: MemoryScope): void {
		sidebarTab = 'memory';
		sidebarOpen = true;
		sidebarExpanded = false;
		void memory?.open(fileId, scope);
	}

	function toggleSidebar(target: SidebarTab): void {
		menuOpen = false;
		if (sidebarOpen && sidebarTab === target) {
			sidebarOpen = false;
			sidebarExpanded = false;
			return;
		}
		sidebarTab = target;
		sidebarOpen = true;
		sidebarExpanded = false;
	}

	async function loadEarlier(): Promise<void> {
		const current = session;
		await current?.loadEarlier();
		if (current?.watch.earlierError) throw new Error(current.watch.earlierError);
	}
</script>

{#snippet emptyState()}
	<div class="flex flex-1 flex-col items-center justify-center gap-2 py-16 text-center">
		<BotIcon class="size-6 text-(--chat-fg-subtle)" />
		<p class="text-sm font-medium">{worker?.title || workerId}</p>
		<p class="max-w-sm text-sm text-(--chat-fg-subtle)">
			{#if session === undefined}
				Loading the worker's transcript…
			{:else}
				This worker has not written anything yet.
			{/if}
		</p>
	</div>
{/snippet}

{#snippet workerActions()}
	{#if backend.features?.includes('project-changes-working') && worker?.workspacePath && worker.isolation === 'workspace' && (worker.status === 'running' || worker.status === 'idle')}
		<Button variant="ghost" size="icon-sm" aria-label="Uncommitted changes" title="Uncommitted changes" onclick={() => void openWorkingChanges({ kind: 'worker', workerId })}><FileDiffIcon /></Button>
	{/if}
	{#if backend.supports('terminal') && project && worker}
		<Button
			href={terminalHref(backend.id, { projectId: project.id, workerId })}
			variant="ghost"
			size="icon-sm"
			aria-label={worker.workspacePath ? "Open a terminal in this worker's workspace" : 'Open a terminal in the project folder'}
			title={worker.workspacePath ? "Open a terminal in this worker's workspace" : 'Open a terminal in the project folder'}
		>
			<TerminalIcon />
		</Button>
	{/if}
	{#if backend.supports('context')}
		<Button
			variant="ghost"
			size="icon-sm"
			onclick={() => toggleSidebar('info')}
			class="aria-pressed:bg-muted aria-pressed:text-foreground"
			aria-label="This worker's context"
			title="Context"
			aria-pressed={sidebarOpen && sidebarTab === 'info'}
		>
			<InfoIcon />
		</Button>
	{/if}
	{#if sidebarTabs.includes('artifacts')}
		<Button variant="ghost" size="icon-sm" onclick={() => toggleSidebar('artifacts')} aria-label="Artifacts" title="Artifacts" aria-pressed={sidebarOpen && sidebarTab === 'artifacts'}><PaperclipIcon /></Button>
	{/if}
	{#if supportsMemory}
		<Button
			variant="ghost"
			size="icon-sm"
			onclick={() => toggleSidebar('memory')}
			class="aria-pressed:bg-muted aria-pressed:text-foreground"
			aria-label="Memory"
			title="Memory"
			aria-pressed={sidebarOpen && sidebarTab === 'memory'}
		>
			<BookOpenIcon />
		</Button>
	{/if}
{/snippet}

<div class="worker-page flex h-full w-full overflow-hidden" use:phoneNavigation={phone.current && session?.status === 'live' && !waitingForUser && !sidebarOpen && !menuOpen}>
	<div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
			<header
				class="worker-header flex {CHAT_COLUMN_CLASS} shrink-0 flex-col gap-1 px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:px-3"
			>
				<div class="worker-row flex h-12 items-center gap-1">
					<ProjectsMenuButton back />
					<Button
						href={coordinatorHref}
						onclick={(event) => conversationBack(event, coordinatorHref)}
						variant="ghost"
						size="icon-sm"
						aria-label={`Back to ${parentTitle}`}
						title={`Back to ${parentTitle}`}
					>
						<ArrowLeftIcon />
					</Button>
					<div class="worker-title flex min-w-0 flex-1 items-center gap-2 max-sm:flex-col max-sm:items-start max-sm:gap-0 max-sm:leading-tight">
						<h1 class="min-w-0 max-w-full truncate px-1.5 text-[0.9375rem] font-semibold">{worker?.title || workerId}</h1>
						{#if stateLine}
							<span class="job-state {stateLine.tone} flex min-w-0 items-center gap-1.5 px-1.5 text-xs text-(--chat-fg-muted)" data-job-state aria-label={stateLine.line}>
								<i class="job-dot" aria-hidden="true"></i>
								<span class="min-w-0 truncate" aria-hidden="true">{stateLine.label}<span class="max-[22rem]:hidden">{stateLine.line.slice(stateLine.label.length)}</span></span>
							</span>
						{/if}
					</div>
					<span class="max-sm:hidden"><ConnectionBadge {backend} /></span>
					{#if !phone.current}{@render workerActions()}{/if}
					<Popover.Root bind:open={menuOpen}>
						<Popover.Trigger aria-label={diskLow ? 'More actions, a disk is low on space' : 'More actions'} title="More actions" class="relative grid size-8 shrink-0 place-items-center rounded-md text-(--chat-fg-muted) hover:bg-muted hover:text-foreground max-sm:size-12">
							<EllipsisIcon size={20} />
							{#if diskLow}<span class="absolute top-[5px] right-1 size-[7px] rounded-full bg-(--chat-warning) ring-2 ring-(--chat-bg) max-sm:top-[13px] max-sm:right-[11px]" data-disk-dot></span>
							{:else if !backend.ready}<span class="absolute top-1 right-1 size-2 rounded-full bg-(--chat-warning) max-sm:top-2 max-sm:right-2"></span>{/if}
						</Popover.Trigger>
						<Popover.Content align="end" class="max-h-[80dvh] w-64 gap-1 overflow-y-auto p-1 max-sm:[&_button]:min-h-12 max-sm:[&_a]:min-h-12">
							{#if worker && stateLine}
								<div class="px-2 pt-1.5 text-[0.8125rem] font-semibold" data-this-worker>This worker <span class="font-normal text-(--chat-fg-muted)">· {stateLine.label}</span></div>
								<p class="px-2 pb-1 text-xs text-(--chat-fg-muted)">
									{workerStatusLabel(worker.status)} · {modelLabel(worker.model, backend.models)}{worker.thinkingLevel !== null ? ` · thinking ${worker.thinkingLevel}` : ''}
									· {worker.isolation === 'workspace' ? 'own workspace' : 'shared checkout'}
									{#if worker.isolation === 'workspace'}<span class="font-mono break-all" title={worker.workspacePath ?? ''}>{workerPlace(worker)}</span>{/if}
									· updated <time datetime={worker.updatedAt}>{updatedTitle(worker)}</time>
								</p>
								<Button variant="ghost" size="sm" class="h-8 w-full justify-start gap-2 px-2 font-normal" href={coordinatorHref} onclick={event => { menuOpen = false; conversationBack(event, coordinatorHref); }}>
									<ReplyIcon class="size-4 text-(--chat-fg-muted)" /> Open {parentTitle}
								</Button>
								<p class="px-2 py-1 text-xs text-(--chat-fg-muted)">It reports to {parentTitle}. You steer it from there.</p>
								<Separator class="my-1" />
							{/if}
							{#if backend.inspectorEnabled}
        <Button variant="ghost" size="sm" class="h-8 w-full justify-start px-2 font-normal" href={backend.inspectorEnabled ? inspectorHref(backend.id, projectId, threadId, workerId) : undefined}>Inspect conversation</Button>
       {/if}
       <div class="flex items-center justify-between gap-1 px-2 py-1 text-xs text-(--chat-fg-muted)">Chat view <ChatViewSwitch onpick={() => menuOpen = false} /></div>
							<Separator class="my-1" />
							{#if backend.supports('server-status')}
								<DiskMenuRows status={backend.status} settingsHref={storageHref} onpick={() => menuOpen = false} />
							{/if}
							{#if phone.current}
								<div class="flex flex-wrap items-center gap-0 [&_a]:size-12 [&_button]:size-12">{@render workerActions()}</div>
							{/if}
							<div class="flex items-center gap-1 px-2 py-1 text-xs text-(--chat-fg-subtle) sm:hidden"><ConnectionBadge {backend} /></div>
						</Popover.Content>
					</Popover.Root>
				</div>
			</header>

		{#if !supportsWorkers}
			<div class="{CHAT_COLUMN_CLASS} px-4 sm:px-6">
				<Banner tone="warning">This backend does not advertise workers.</Banner>
			</div>
		{:else}
			{#if !backend.supports('conversation')}
				<div class="{CHAT_COLUMN_CLASS} px-4 sm:px-6">
					<Banner tone="warning">This backend does not advertise conversations.</Banner>
				</div>
			{/if}
	
			{#if session && session.status !== 'live'}
				<div class="{CHAT_COLUMN_CLASS} px-4 pb-2 sm:px-6">
					<Banner tone="warning">
						{#if session.status === 'connecting'}
							Connecting to the worker's transcript…
						{:else if session.status === 'reconnecting'}
							Reconnecting to the worker's transcript…{session.error ? ` ${session.error}` : ''}
						{:else}
							The worker's transcript view stopped.{session.error ? ` ${session.error}` : ''}
						{/if}
					</Banner>
				</div>
			{/if}
	
			{#if worker === undefined && workers?.loaded === true}
				<div class="{CHAT_COLUMN_CLASS} px-4 pb-2 sm:px-6">
					<Banner tone="warning">
						Worker "{workerId}" is not in this project's list any more; its transcript is only history.
					</Banner>
				</div>
			{/if}
	
			{#if worker?.status === 'failed' && worker.failure}
				<div class="{CHAT_COLUMN_CLASS} px-4 pb-2 sm:px-6">
					<Banner tone="error">{worker.failure}</Banner>
				</div>
			{/if}
	
			{#if workers?.error}
				<div class="{CHAT_COLUMN_CLASS} px-4 pb-2 sm:px-6">
					<Banner tone="error">{workers.error}</Banner>
				</div>
			{/if}
	
			{#key session}
			<TranscriptColumn admin={{backend, projectId, workerId}}
				clean={chatView.current === 'clean'}
				{items}
				cwd={worker?.isolation === 'shared' ? project?.path : (worker?.workspacePath ?? project?.path)}
				canLoadEarlier={session?.canLoadEarlier ?? false}
				loadingEarlier={session?.loadingEarlier ?? false}
				onLoadEarlier={loadEarlier}
				working={busy}
				running={busy}
				{waitingForUser}
				connected={session?.status === 'live'}
				runFailed={live?.runFailure !== undefined}
				onopentopic={openMemoryTopic}
				empty={emptyState}
			/>
			{/key}
	
			<div
				class="flex {CHAT_COLUMN_CLASS} min-h-12 shrink-0 items-center gap-2 px-4 pb-[max(env(safe-area-inset-bottom),0.75rem)] text-[0.8125rem] text-(--chat-fg-muted) sm:px-6"
			>
				<p class="min-w-0 flex-1">
					{#if worker?.modelNote}<span class="block text-xs [overflow-wrap:anywhere]">{worker.modelNote}</span>{/if}
					Read-only. Steer it from <a href={coordinatorHref} class="text-(--accent-2) hover:underline" onclick={(event) => conversationBack(event, coordinatorHref)}>{parentTitle}</a>.
				</p>
				{#if worker}<span class="shrink-0 rounded-full px-2 py-1 text-xs text-(--chat-fg-muted)">{modelLabel(worker.model, backend.models)}</span>{/if}
			</div>
		{/if}
		</div>

		{#if supportsSidebar}
			<ConversationSidebar
				bind:open={sidebarOpen}
				bind:tab={sidebarTab}
				bind:expanded={sidebarExpanded}
				tabs={sidebarTabs}
				label="Worker sidebar"
			>
				{#snippet artifactsPanel()}
					{#key `${backend.id}:${projectId}`}
						<ProjectArtifactsPanel client={backend.client} {projectId} tasks={board?.tasks ?? []} ondiscuss={() => sidebarOpen = false} />
					{/key}
				{/snippet}
				{#snippet infoPanel()}
					<ContextPanel
       inspectHref={backend.inspectorEnabled ? inspectorHref(backend.id, projectId, threadId, workerId) : undefined}
						identity={infoIdentity}
						spendDoc={session?.view?.docs?.['pi.usage']}
						since={worker ? startedLabel(worker.createdAt, Date.now()) : undefined}
						usageHref={`/usage?computer=${encodeURIComponent(backend.id)}`}
						context={projectContext?.context}
						loaded={projectContext?.loaded ?? false}
						error={projectContext?.error}
					/>
				{/snippet}
				{#snippet memoryPanel()}
					<MemoryPanel {memory} sharedByCoordinators={backend.supports('coordinators')} showCoordinatorWriters={backend.supports('memory-notes')} hrefForProject={(id) => projectHref(backend.id, id)} />
				{/snippet}
		</ConversationSidebar>
	{/if}
</div>

<RefCardHost readDetails={backend.supports('ref-details') ? (ref) => backend.client.readRefDetails(projectId, ref) : undefined} />


<style>
	@media (width < 40rem) {
		.worker-header { padding:env(safe-area-inset-top) 0 0; gap:0; }
		.worker-row { height:auto; min-height:48px; gap:0; }
		.worker-row :global(.project-launchers) { gap:0; }
		.worker-row :global(a) { order:-1; }
		.worker-row :global(button), .worker-row :global(a) { min-width:48px; min-height:48px; }
		.worker-page:global(.reading-older) .worker-row { margin-top:-48px; visibility:hidden; }
		@media (prefers-reduced-motion:no-preference) { .worker-row { transition:margin-top .2s, visibility .2s; } }
	}
	.job-dot { flex:none; width:7px; height:7px; border-radius:50%; background:var(--accent-2); }
	.job-state.working .job-dot { animation:job-breathe 2.6s ease-in-out infinite; }
	.job-state.finished .job-dot { background:var(--chat-success); }
	.job-state.failed .job-dot { background:var(--chat-danger); }
	.job-state.idle .job-dot { background:var(--chat-fg-subtle); }
	@keyframes job-breathe { 0%,100% { box-shadow:0 0 0 0 color-mix(in srgb,var(--accent-2) 50%,transparent); } 50% { box-shadow:0 0 0 5px transparent; } }
	@media (prefers-reduced-motion: reduce) { .job-state.working .job-dot { animation:none; } }
	.worker-icon {
		color: var(--accent-2);
		background: color-mix(in oklab, var(--accent-2) 12%, transparent);
	}
</style>

