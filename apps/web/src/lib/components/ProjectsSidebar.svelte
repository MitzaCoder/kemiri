<script lang="ts">
	import LaterNotice from './LaterNotice.svelte';
	import { overlayScroll } from '#lib/scrollbars.js';
	import ChevronsLeftIcon from '@lucide/svelte/icons/chevrons-left';
	import ChevronsRightIcon from '@lucide/svelte/icons/chevrons-right';
	import GaugeIcon from '@lucide/svelte/icons/gauge';
	import PauseIcon from '@lucide/svelte/icons/pause';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import XIcon from '@lucide/svelte/icons/x';
	import BoxesIcon from '@lucide/svelte/icons/boxes';
	import { artifactLibrary } from '#lib/artifact-library.svelte.js';
	import { page } from '$app/state';
	import { codeViewOpen } from '#lib/code/code-chat.js';
	const codeOpen = $derived(!!page.params.id && !!page.params.backend && codeViewOpen(page.url, harness.backend(page.params.backend)?.features));
	import { version as webVersion } from '../../../package.json';
	import SelfUpdate from './SelfUpdate.svelte';
	import { aikiVersionLabel, shortVersionLabel, versionBackend } from '#lib/aiki-version.js';
	import { visibleReleaseUpdate } from '#lib/release-updates.js';
	import { MediaQuery } from 'svelte/reactivity';
	import { prefersReducedMotion } from 'svelte/motion';
	import { fade, slide } from 'svelte/transition';
	import { usageModal } from '#lib/usage-modal.svelte.js';
	import ArchivedProjects from '#lib/components/ArchivedProjects.svelte';
	import FolderPicker from '#lib/components/FolderPicker.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { coordinatorBadges, coordinatorHref, coordinatorRoster, coordinatorStorageKey, projectEntryHref } from '#lib/coordinators.js';
	import DeletionCountdown from './DeletionCountdown.svelte';
	import CoordinatorMark from './CoordinatorMark.svelte';
	import { connectionDotClass, connectionStatusLabel, connectionView } from '#lib/connection.js';
	import { harness, type BackendConnection } from '#lib/harness.svelte.js';
	import { openBackgroundJobLabel } from '#lib/background-job-page.js';
	import type { ProjectThreads } from '#lib/threads.svelte.js';
	import { backgroundJobsText } from '#lib/threads.js';
	import TaskStateMascot from './TaskStateMascot.svelte';
	import { projectMascotKind } from '#lib/task-mascot.js';
	import {
		attentionCount,
		compactAgo,
		coordinatorAttentionTone,
		needsYouLinks,
		projectAttentionTone,
		projectLaterLinks,
		projectRunningWorkers,
		pullLaterLinks,
		sidebarStatus,
	} from '#lib/sidebar-attention.js';
	import ProjectLaterMenu from './ProjectLaterMenu.svelte';
	import NeedsYou from '#lib/components/NeedsYou.svelte';
	import AlertInboxButton from '#lib/components/alerts/AlertInboxButton.svelte';
	import { projectsNav } from '#lib/projects-nav.svelte.js';
	import { getCoordinatorCreation } from '#lib/coordinator-creation.js';
	import {
		PROJECTS_NAV_WIDE_QUERY,
		activeProjects,
		archivedProjects,
		currentProject,
		projectInitial,
		projectRow,
		projectSeenKey,
		projectToneDotClass,
		type ProjectRow,
	} from '#lib/projects.js';
	import type { ProjectSummary } from '@kemiri/protocol';

	/**
	 * The projects sidebar: every backend's projects, grouped by backend, always beside
	 * the page. Wide screens get a persistent panel that collapses to an icon rail (this
	 * browser remembers which); narrow screens get the same content in a drawer opened
	 * from a page header and closed on navigation.
	 *
	 * Each project and each coordinator is one row: picture, name, and on the right the
	 * attention count (red for a failure, grey for review-only, amber otherwise), a
	 * working spinner, unread dot, or a quiet project's age. The open project and its
	 * coordinators share one soft card. Later lives on row hover or focus on desktop and
	 * a long press on touch. The footer is one quiet toolbar.
	 */
	const wide = new MediaQuery(PROJECTS_NAV_WIDE_QUERY);
	const motionDuration = $derived(prefersReducedMotion.current ? 0 : 160);
	const coordinatorCreation = getCoordinatorCreation();
	const current = $derived(currentProject(page.url.pathname));
	let openJobThreads = $state<ProjectThreads | undefined>(undefined);
	const openJob = $derived(openJobThreads?.threads.some(thread => thread.id === page.params.threadId && thread.kind === 'coordinator') ? undefined : openBackgroundJobLabel(page.params.threadId, openJobThreads?.threads ?? []));
	const currentRoster = $derived(coordinatorRoster(openJobThreads?.threads ?? []));
	$effect(() => {
		const backend = harness.backends.find(backend => backend.id === current?.backendId);
		if (!current || !backend?.supports('threads') || (!page.params.threadId && !backend.supports('coordinators'))) return;
		const watch = backend.watchThreads(current.projectId);
		openJobThreads = watch;
		return () => { watch.stop(); if (openJobThreads === watch) openJobThreads = undefined; };
	});
	const usageOpen = $derived(usageModal.open);
	const identityBackend = $derived(versionBackend(harness.backends, current?.backendId));
	const versionText = $derived(aikiVersionLabel(identityBackend?.connection.server?.version, identityBackend?.status, webVersion));
	const updateAvailable = $derived(visibleReleaseUpdate(identityBackend?.status?.updates));
	const displayVersion = $derived(updateAvailable ? versionText : shortVersionLabel(versionText));
	const attentionLinks = $derived(needsYouLinks(harness.backends));
	const settingsOpen = $derived(page.url.pathname === '/settings' || page.url.pathname.startsWith('/settings/'));

	let pickerBackend = $state<BackendConnection | undefined>(undefined);
	/** Relative times ("4m ago") age on their own; a new reply already redraws the rows. */
	let now = $state(Date.now());
	/** The row whose Later menu was requested by a touch long press. */
	let laterRequest = $state<{ key: string; sequence: number }>({ key: '', sequence: 0 });

	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 30_000);
		return () => clearInterval(timer);
	});

	function requestLater(key: string): void {
		laterRequest = { key, sequence: laterRequest.sequence + 1 };
	}

	function laterRequestFor(key: string): number {
		return laterRequest.key === key ? laterRequest.sequence : 0;
	}

	type LongPressOptions = { enabled: boolean; onpress: () => void };

	/** A quiet touch gesture: hold a row for half a second to open its Later menu, not to navigate. */
	function longPress(node: HTMLElement, initial: LongPressOptions) {
		let options = initial;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let startX = 0;
		let startY = 0;
		let suppressUntil = 0;
		const clear = () => {
			if (timer !== undefined) {
				clearTimeout(timer);
				timer = undefined;
			}
		};
		const down = (event: PointerEvent) => {
			if (!options.enabled || event.pointerType === 'mouse' || event.button !== 0) return;
			startX = event.clientX;
			startY = event.clientY;
			clear();
			timer = setTimeout(() => {
				timer = undefined;
				suppressUntil = performance.now() + 800;
				options.onpress();
			}, 500);
		};
		const move = (event: PointerEvent) => {
			if (timer !== undefined && Math.hypot(event.clientX - startX, event.clientY - startY) > 10) clear();
		};
		const click = (event: MouseEvent) => {
			if (performance.now() <= suppressUntil) {
				event.preventDefault();
				event.stopPropagation();
				suppressUntil = 0;
			}
		};
		node.addEventListener('pointerdown', down);
		node.addEventListener('pointermove', move);
		node.addEventListener('pointerup', clear);
		node.addEventListener('pointercancel', clear);
		node.addEventListener('pointerleave', clear);
		node.addEventListener('click', click, true);
		return {
			update(next: LongPressOptions) {
				options = next;
			},
			destroy() {
				clear();
				node.removeEventListener('pointerdown', down);
				node.removeEventListener('pointermove', move);
				node.removeEventListener('pointerup', clear);
				node.removeEventListener('pointercancel', clear);
				node.removeEventListener('pointerleave', clear);
				node.removeEventListener('click', click, true);
			},
		};
	}

	function isCurrent(backendId: string, projectId: string): boolean {
		return current?.backendId === backendId && current.projectId === projectId;
	}

	function row(backend: BackendConnection, project: ProjectSummary) {
		return projectRow(project, projectsNav.seen(projectSeenKey(backend.id, project.id)), now);
	}

	/** A rail tile's tooltip and accessible name: which backend, which project, what it is doing. */
	function railTitle(backend: BackendConnection, project: ProjectSummary, status: ProjectRow): string {
		return `${backend.name}: ${project.name} — ${sidebarStatus(project, status).label}${isCurrent(backend.id, project.id) && openJob ? ` · ${openJob}` : ''}`;
	}

	function backendTitle(backend: BackendConnection): string {
		const view = connectionView(backend.connection);
		const detail = view.title === undefined ? '' : ` · ${view.title}`;
		return `${backend.name} — ${view.label}${detail}`;
	}

	function openPicker(backend: BackendConnection): void {
		// The picker marks folders that are already projects, so its list must be current.
		void backend.refreshProjects();
		pickerBackend = backend;
	}

	async function addFolder(path: string): Promise<void> {
		const backend = pickerBackend;
		if (backend === undefined) return;
		await backend.addProject(path);
	}
	const artifactCount = $derived(page.route.id === '/artifacts' && !artifactLibrary.loading ? artifactLibrary.entries.length : null);
</script>

{#snippet projectRowView(backend: BackendConnection, project: ProjectSummary, status: ProjectRow, count: number, summary: ReturnType<typeof sidebarStatus>)}
	{@const currentRow = isCurrent(backend.id, project.id)}
	{@const projectKey = `project:${backend.id}:${project.id}`}
	{@const working = summary.working}
	{@const running = projectRunningWorkers(project)}
	{@const age = compactAgo(project.activity?.lastReplyAt, now)}
	{@const jobsNote = backend.supports('coordinators') ? (count ? `${count} need attention` : '') : backgroundJobsText(project.activity?.backgroundJobs, project.activity?.backgroundThreads)}
	{@const workersNote = running > 0 ? `${running} worker${running === 1 ? '' : 's'}` : undefined}
	{@const special = status.tone === 'warn' || status.tone === 'error' ? summary.label : summary.label.startsWith('Returns') || /^\d+ waiting/.test(summary.label) ? summary.label : undefined}
	{@const trailText = count ? undefined : working ? workersNote : age || special || (jobsNote || undefined)}
	{@const rowTitle = `${status.title} · ${summary.label}${count ? ` · ${count} need attention` : ''}${currentRow && openJob ? ` · ${openJob}` : ''}`}
	{@const rowLabel = `${project.name}, ${summary.label}${count ? `, ${count} need attention` : ''}${status.unread ? ', new reply' : ''}`}
	<div
		class="sidebar-row project-row"
		class:current={currentRow}
		use:longPress={{ enabled: backend.ready && backend.supports('attention-later') && count > 0, onpress: () => requestLater(projectKey) }}
	>
		<a
			href={projectEntryHref(backend.id, project.id, backend.supports('coordinators'), projectsNav.lastCoordinator)}
			onclick={() => projectsNav.closeDrawer()}
			class="row-link"
			aria-current={currentRow ? 'page' : undefined}
			aria-label={rowLabel}
			title={rowTitle}
		>
			<span class="row-slot">
				<TaskStateMascot kind={backend.ready ? projectMascotKind(project) : undefined} identity={`project:${backend.id}:${project.id}`} size={20} reserveSpace decorative>
					{#snippet fallback()}
						{#if summary.glyph === '·'}
							<span class="qdot" aria-hidden="true"></span>
						{:else}
							<span class="status-glyph" class:working aria-hidden="true">{summary.glyph}</span>
						{/if}
					{/snippet}
				</TaskStateMascot>
			</span>
			<span class="row-name">{project.name}</span>
			{#if isCurrent(backend.id, project.id) && openJob}
				<span class="sr-only" data-open-background-job>{openJob}</span>
			{/if}
		</a>
		<span class="row-trail" aria-hidden="true" data-background-jobs={!count && jobsNote ? jobsNote : undefined}>
			{#if count && backend.ready && backend.supports('attention-later')}
				<ProjectLaterMenu {backend} projectId={project.id} label={project.name} openRequest={laterRequestFor(projectKey)} />
			{/if}
			{#if status.unread}<span class="unread-dot" title="New reply since you last looked"></span>{/if}
			{#if working}<span class="spin" title="Working"></span>{/if}
			{#if count}
				{#key count}<span class="n {projectAttentionTone(project)}" data-attention-count>{count > 99 ? '99+' : count}</span>{/key}
			{:else if trailText}
				<span class="trail-text">{trailText}</span>
			{/if}
		</span>
	</div>
{/snippet}

{#snippet navBody(rail: boolean, drawer: boolean)}
	<div class="projects-pane flex h-full min-h-0 flex-col">
		<div
			class="flex shrink-0 items-center gap-1 px-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] pb-0.5"
			class:justify-center={rail}
			class:flex-col={rail}
		>
			{#if !rail}
				<h2 class="min-w-0 flex-1 truncate px-1.5 text-[0.6875rem] font-semibold tracking-wide uppercase text-(--chat-fg-subtle)">
					Projects
				</h2>
			{/if}
			{#if !drawer}<AlertInboxButton class={rail ? '' : 'size-7 max-sm:size-9'} />{/if}
			{#if drawer}
				<Button
					variant="ghost"
					size="icon-sm"
					class="size-7 max-sm:size-9"
					onclick={() => projectsNav.closeDrawer()}
					aria-label="Close projects"
					title="Close"
				>
					<XIcon />
				</Button>
			{:else}
				<Button
					variant="ghost"
					size="icon-sm"
					class={rail ? '' : 'size-7 max-sm:size-9'}
					onclick={() => projectsNav.toggleCollapsed()}
					aria-label={rail ? 'Expand the projects sidebar' : 'Collapse the projects sidebar'}
					title={rail ? 'Expand' : 'Collapse'}
					aria-expanded={!rail}
				>
					{#if rail}<ChevronsRightIcon />{:else}<ChevronsLeftIcon />{/if}
				</Button>
			{/if}
		</div>

		<div class="relative flex min-h-0 flex-1 flex-col">
		<nav
			aria-label="Projects"
			use:overlayScroll={'parent'}
			class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-2"
			class:flex={rail}
			class:flex-col={rail}
			class:items-center={rail}
		>
			{#if !rail}<NeedsYou links={attentionLinks} later={projectLaterLinks(harness.backends)} pullLater={pullLaterLinks(harness.backends)} onnavigate={() => projectsNav.closeDrawer()} />{/if}
			<a href="/artifacts" aria-current={page.url.pathname === '/artifacts' ? 'page' : undefined}
				aria-label={rail ? artifactCount === null ? 'Artifacts' : `Artifacts, ${artifactCount} kept` : undefined} title="Artifacts"
				onclick={() => projectsNav.closeDrawer()}
				class="artifacts-link my-1 flex items-center gap-2 rounded-lg px-2 py-2 text-sm text-(--chat-fg-muted) hover:bg-(--chat-surface-2) aria-[current=page]:bg-(--chat-surface-2) aria-[current=page]:text-(--accent-2)"
				class:justify-center={rail} class:size-9={rail}>
				<BoxesIcon class="size-4 shrink-0" />
				{#if !rail}<span class="flex-1 font-medium">Artifacts</span><span class="text-xs text-(--chat-fg-subtle)">{artifactCount}</span>{/if}
			</a>
			{#if harness.backends.length === 0}
				{#if !rail}
					<p class="px-1.5 py-2 text-xs leading-5 text-(--chat-fg-subtle)">
						No backends yet. <a class="underline" href="/settings/backends">Add one</a> to see its projects here.
					</p>
				{/if}
			{/if}

			{#each harness.backends as backend (backend.id)}
				{@const view = connectionView(backend.connection)}
				{@const statusText = connectionStatusLabel(backend.connection)}
				{@const projects = activeProjects(backend.projects)}
				<div class="backend-group flex flex-col" class:items-center={rail} class:w-full={rail}>
					{#if rail}
						<span class="sr-only">{backend.name}</span>
						<span
							class="my-1 flex w-9 shrink-0 items-center justify-center gap-1"
							title={backendTitle(backend)}
						>
							<span class="h-px flex-1 rounded-full bg-(--chat-border)" aria-hidden="true"></span>
							<span
								class="size-1.5 rounded-full {connectionDotClass(view.tone)}"
								aria-hidden="true"
							></span>
						</span>
					{:else}
						<div class="backend-heading">
							<span class="backend-name" title={backendTitle(backend)}>
								{backend.name}
							</span>
							{#if !backend.ready}
								<span class="backend-status" class:warn={view.tone === 'warn'} class:err={view.tone === 'err'} class:muted={view.tone === 'muted'} title={backendTitle(backend)}>
									{#if view.tone === 'warn'}<span class="status-pulse" aria-hidden="true"></span>{:else if view.tone === 'err'}<span class="status-dot err" aria-hidden="true"></span>{:else}<span class="status-dot muted" aria-hidden="true"></span>{/if}
									{statusText}
								</span>
							{/if}
							{#if backend.authNotice}<a class="auth-notice" href={`/settings/backends/${backend.id}`} title={backend.authNotice}>{backend.authNotice}</a>{/if}
							{#if backend.supports('filesystem') && backend.ready}
								<Button
									variant="ghost"
									size="icon-xs"
									onclick={() => openPicker(backend)}
									aria-label="Add a project to {backend.name}"
									title="Add a project"
								>
									<PlusIcon />
								</Button>
							{/if}
						</div>
					{/if}

					{#if projects.length === 0 && !rail && backend.ready}
						<p class="empty-note">
							{#if backend.supports('projects') && archivedProjects(backend.projects).length > 0}
								No projects, only archived ones.
							{:else if backend.supports('projects')}
								No projects yet.
							{:else}
								This backend has no projects.
							{/if}
						</p>
					{/if}

					{#each projects as project (project.id)}
						{@const status = row(backend, project)}
						{@const count = attentionCount(project)}
						{@const summary = sidebarStatus(project, status)}
						{@const jobsNote = backend.supports('coordinators') ? (count ? `${count} need attention` : '') : backgroundJobsText(project.activity?.backgroundJobs, project.activity?.backgroundThreads)}
						{#if rail}
							<a
								href={projectEntryHref(backend.id, project.id, backend.supports('coordinators'), projectsNav.lastCoordinator)}
								onclick={() => projectsNav.closeDrawer()}
								class="relative grid size-9 shrink-0 place-items-center rounded-lg text-xs font-semibold transition-colors hover:bg-(--chat-surface-2)"
								class:bg-(--chat-surface-2)={isCurrent(backend.id, project.id)}
								class:text-(--chat-fg)={isCurrent(backend.id, project.id)}
								class:text-(--chat-fg-muted)={!isCurrent(backend.id, project.id)}
								class:ring-2={status.unread}
								class:ring-(--primary)={status.unread}
								class:ring-offset-0={status.unread}
								aria-current={isCurrent(backend.id, project.id) ? 'page' : undefined}
								aria-label="{railTitle(backend, project, status)}{status.unread ? ', new reply' : ''}{count ? `, ${count} outstanding actions` : ''}"
								title={`${railTitle(backend, project, status)}${count ? ` · ${count} outstanding actions` : ''}`}
							>
								{projectInitial(project.name)}
								{#if count}
									<span
										class="absolute -top-1 -right-1 grid min-w-4 place-items-center rounded-full px-1 text-[0.625rem] leading-4 font-semibold text-white"
										style:background={summary.urgent ? 'var(--chat-warning)' : 'var(--chat-surface-2)'}
										style:color={summary.urgent ? 'var(--chat-bg)' : 'var(--chat-fg-muted)'}
										aria-hidden="true"
										data-attention-count
									>
										{count > 9 ? '9+' : count}
									</span>
								{/if}
								<span
									class="absolute right-0.5 bottom-0.5 size-2 rounded-full {projectToneDotClass(status.tone)}"
									aria-hidden="true"
								></span>
							</a>
						{:else if isCurrent(backend.id, project.id)}
							<div class="ocard">
								{@render projectRowView(backend, project, status, count, summary)}
								{#if backend.supports('coordinators') && currentRoster.length > 0}
									<div class="roster-wrap" transition:slide={{ duration: motionDuration }}>
										<div class="roster" role="group" aria-label="Project coordinators" transition:fade={{ duration: motionDuration }}>
											{#each currentRoster as coordinator (coordinator.id)}
												{@const here = coordinator.id === (page.params.threadId ?? 'main')}
												{@const badges = coordinatorBadges(coordinator, projectsNav.coordinatorSeen(coordinatorStorageKey(backend.id, project.id, `seen:${coordinator.id}`)))}
												{@const deletion = backend.deletions.active.find(row => row.projectId === project.id && row.threadId === coordinator.id)}
												{@const coordinatorKey = `coordinator:${backend.id}:${project.id}:${coordinator.id}`}
												<div
													class="sidebar-row coordinator-row"
													class:here
													use:longPress={{ enabled: backend.ready && backend.supports('attention-later') && badges.needsYou > 0, onpress: () => requestLater(coordinatorKey) }}
												>
													<a
														href={coordinatorHref(backend.id, project.id, coordinator.id)}
														aria-current={here ? 'page' : undefined}
														aria-label={`${coordinator.title}${badges.needsYou ? `, ${badges.needsYou} need attention` : ''}${badges.working ? ', working' : ''}${badges.unread ? ', unread reply' : ''}${badges.paused ? ', paused' : ''}`}
														title={`${coordinator.title} — ${badges.state}`}
														onclick={() => projectsNav.closeDrawer()}
														class="row-link"
													>
														<CoordinatorMark thread={coordinator} />
														<span class="row-name">{coordinator.title}</span>
													</a>
													{#if deletion}
														<DeletionCountdown {backend} event={deletion} compact />
													{:else}
														<span class="row-trail" aria-hidden="true">
															{#if badges.needsYou && backend.ready && backend.supports('attention-later')}
																<ProjectLaterMenu {backend} projectId={project.id} label={coordinator.title} coordinatorId={coordinator.id} threads={openJobThreads?.threads ?? currentRoster} openRequest={laterRequestFor(coordinatorKey)} />
															{/if}
															{#if badges.unread}<span class="unread-dot" title="Unread reply"></span>{/if}
															{#if badges.paused}<span class="pause" title="Paused"><PauseIcon size={12} /></span>{/if}
															{#if badges.working}<span class="spin" title="Working"></span>{/if}
															{#if badges.needsYou}
																{#key badges.needsYou}<span class="n {coordinatorAttentionTone(coordinator)}">{badges.needsYou > 99 ? '99+' : badges.needsYou}</span>{/key}
															{/if}
														</span>
													{/if}
												</div>
											{/each}
											<button
												type="button"
												aria-haspopup="dialog"
												onclick={() => coordinatorCreation.open(backend, project.id)}
												class="coordinator-row new-coordinator"
											>
												<PlusIcon aria-hidden="true" />
												<span class="row-name">New coordinator</span>
											</button>
										</div>
									</div>
								{/if}
							</div>
						{:else}
							{@render projectRowView(backend, project, status, count, summary)}
						{/if}
					{/each}
					{#if !rail}
						<ArchivedProjects
							{backend}
							forceOpen={current?.backendId === backend.id &&
								archivedProjects(backend.projects).some((entry) => entry.id === current?.projectId)}
							onnavigate={() => projectsNav.closeDrawer()}
						/>
					{/if}
				</div>
			{/each}
		</nav>
		</div>

		{#if rail}
			<div class="flex shrink-0 flex-col gap-1 border-t border-(--chat-border) p-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))]">
				<button
					type="button"
					onclick={() => {
						projectsNav.closeDrawer();
						usageModal.open = true;
					}}
					class="flex size-9 items-center justify-center rounded-lg transition-colors hover:bg-(--chat-surface-2)"
					class:text-(--chat-fg-muted)={!usageOpen}
					class:text-(--chat-fg)={usageOpen}
					class:bg-(--chat-surface-2)={usageOpen}
					aria-haspopup="dialog"
					aria-label="Usage: subscription limits and when they reset"
					title="Usage: subscription limits and when they reset"
				>
					<GaugeIcon class="size-4 shrink-0" />
				</button>
				<a
					href="/settings"
					onclick={() => projectsNav.closeDrawer()}
					class="flex size-9 items-center justify-center rounded-lg transition-colors hover:bg-(--chat-surface-2)"
					class:text-(--chat-fg-muted)={!settingsOpen}
					class:text-(--chat-fg)={settingsOpen}
					class:bg-(--chat-surface-2)={settingsOpen}
					aria-current={settingsOpen ? 'page' : undefined}
					aria-label="Settings for this project, this computer and this device"
					title="Settings for this project, this computer and this device"
				>
					<SettingsIcon class="size-4 shrink-0" />
				</a>
				<a
					href="/settings/about"
					onclick={() => projectsNav.closeDrawer()}
					data-aiki-version
					class="flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-1.5 py-1 text-[0.6875rem] leading-4 text-(--chat-fg-subtle) hover:bg-(--chat-surface-2) focus-visible:outline-2 focus-visible:outline-(--primary)"
					title={`${identityBackend ? `${identityBackend.name}: ` : ''}${versionText} — About and updates`}
					aria-label={`${versionText} — About and updates`}
				>
					{#if updateAvailable}<span class="size-1.5 shrink-0 rounded-full bg-(--primary)" aria-hidden="true"></span>{/if}
					<span class="min-w-0 break-words">v</span>
				</a>
			</div>
		{:else}
			<div class="sidebar-footer">
				{#if identityBackend && (updateAvailable || identityBackend.status?.selfUpdate?.phase !== 'idle')}
					<SelfUpdate backend={identityBackend} compact />
				{/if}
				<div class="sidebar-toolbar">
					<button
						type="button"
						onclick={() => {
							projectsNav.closeDrawer();
							usageModal.open = true;
						}}
						class="tool-chip"
						class:active={usageOpen}
						aria-haspopup="dialog"
						aria-label="Usage: subscription limits and when they reset"
						title="Usage: subscription limits and when they reset"
					>
						<GaugeIcon aria-hidden="true" />
						<span>Usage</span>
					</button>
					<a
						href="/settings"
						onclick={() => projectsNav.closeDrawer()}
						class="tool-chip"
						class:active={settingsOpen}
						aria-current={settingsOpen ? 'page' : undefined}
						aria-label="Settings for this project, this computer and this device"
						title="Settings for this project, this computer and this device"
					>
						<SettingsIcon aria-hidden="true" />
						<span>Settings</span>
					</a>
					<a
						href="/settings/about"
						onclick={() => projectsNav.closeDrawer()}
						data-aiki-version
						class="version-link"
						class:updating={updateAvailable}
						title={`${identityBackend ? `${identityBackend.name}: ` : ''}${versionText} — About and updates`}
						aria-label={`${versionText} — About and updates`}
					>
						{#if updateAvailable}<span class="update-dot" aria-hidden="true"></span>{/if}
						<span class="version-text">{displayVersion}</span>
					</a>
				</div>
			</div>
		{/if}
	</div>
{/snippet}

{#if wide.current}
	<aside
		class="flex h-full shrink-0 flex-col border-r border-(--chat-border) bg-(--chat-surface)/40 transition-[width] duration-200 ease-out motion-reduce:transition-none"
		style:width={projectsNav.collapsed ? '3.5rem' : '16.5rem'}
		aria-label="Projects sidebar" inert={codeOpen}
	>
		{@render navBody(projectsNav.collapsed, false)}
	</aside>
{:else}
	<Dialog.Root
		open={projectsNav.drawerOpen && !codeOpen}
		onOpenChange={(open) => projectsNav.setDrawer(open)}
	>
		<Dialog.Content
			showCloseButton={false}
			class="inset-y-0 top-0 left-0 flex h-dvh max-h-dvh w-[min(86vw,19rem)] max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none p-0 ring-1 sm:max-w-none"
		>
			<Dialog.Title class="sr-only">Projects</Dialog.Title>
			<LaterNotice inDialog />
			{@render navBody(false, true)}
		</Dialog.Content>
	</Dialog.Root>
{/if}

{#if pickerBackend}
	<FolderPicker
		backend={pickerBackend}
		open={true}
		onclose={() => (pickerBackend = undefined)}
		onadd={addFolder}
	/>
{/if}

<style>
	.projects-pane { --sb-row: 32px; --sb-crow: 28px; --sb-needs: 30px; --sb-name: 13px; --sb-small: 11.5px; }
	@media (max-width: 63.999rem) {
		.projects-pane { --sb-row: 44px; --sb-crow: 38px; --sb-needs: 38px; --sb-name: 14px; --sb-small: 12.5px; }
	}

	.backend-group { min-width: 0; }
	.backend-group + .backend-group,
	.artifacts-link + .backend-group {
		margin-top: 6px;
		padding-top: 2px;
		border-top: 1px solid var(--chat-border);
	}
	.backend-heading { display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 2px 0 8px; }
	.backend-name {
		flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
		font-size: 11px; font-weight: 600; letter-spacing: .03em; text-transform: uppercase; color: var(--chat-fg-subtle);
	}
	.backend-status { display: inline-flex; align-items: center; gap: 6px; flex: none; padding-right: 6px; font-size: var(--sb-small); font-weight: 500; white-space: nowrap; }
	.backend-status.warn { color: color-mix(in oklab, var(--chat-warning) 62%, var(--chat-fg)); }
	.backend-status.err { color: var(--chat-danger); }
	.backend-status.muted { color: var(--chat-fg-subtle); }
	.status-pulse { width: 7px; height: 7px; flex: none; border-radius: 50%; background: var(--chat-warning); animation: pulse 1.8s ease-in-out infinite; }
	.status-dot { width: 7px; height: 7px; flex: none; border-radius: 50%; background: var(--chat-fg-subtle); }
	.status-dot.err { background: var(--chat-danger); }
	.auth-notice { max-width: 12rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10.5px; color: var(--muted-foreground); }
	.empty-note { padding: 2px 8px; font-size: 10.5px; line-height: 16px; color: var(--chat-fg-subtle); }
	@media (max-width: 63.999rem) { .backend-heading { height: 32px; } }

	.sidebar-row {
		position: relative; display: flex; align-items: center; gap: 8px; min-width: 0;
		min-height: var(--sb-row); padding: 0 8px; border-radius: 8px;
		transition: background 120ms;
	}
	.sidebar-row:hover { background: var(--chat-surface-2); }
	.sidebar-row:has(.row-link:focus-visible) { outline: 2px solid var(--accent-2); outline-offset: -2px; }
	.row-link { position: static; display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; color: inherit; text-decoration: none; }
	.row-link::after { content: ''; position: absolute; inset: 0; border-radius: inherit; }
	.row-slot { display: grid; place-items: center; width: 20px; height: 20px; flex: none; }
	.row-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--sb-name); font-weight: 500; color: var(--chat-fg); }
	.qdot { width: 4px; height: 4px; border-radius: 50%; background: var(--chat-fg-subtle); opacity: .7; }
	.status-glyph { display: grid; place-items: center; width: 20px; height: 20px; font-size: 14px; line-height: 1; color: var(--chat-fg-subtle); }
	.status-glyph.working { color: var(--accent-2); }
	.row-trail {
		display: flex; align-items: center; gap: 6px; flex: none; pointer-events: none;
		font-size: var(--sb-small); color: var(--chat-fg-subtle); font-variant-numeric: tabular-nums;
	}
	.trail-text { max-width: 8.5rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.n {
		display: grid; place-items: center; min-width: 20px; height: 18px; padding: 0 6px; border-radius: 9px;
		font-size: 11px; line-height: 1; font-weight: 650; font-variant-numeric: tabular-nums;
		background: color-mix(in oklab, var(--chat-warning) 13%, transparent);
		color: color-mix(in oklab, var(--chat-warning) 62%, var(--chat-fg));
		animation: num-in 160ms ease-out;
	}
	.n.calm { background: var(--chat-surface-2); color: var(--chat-fg-muted); }
	.n.bad { background: color-mix(in oklab, var(--chat-danger) 13%, transparent); color: color-mix(in oklab, var(--chat-danger) 78%, var(--chat-fg)); }
	.unread-dot { width: 6px; height: 6px; flex: none; border-radius: 50%; background: var(--accent-2); }
	.spin {
		width: 12px; height: 12px; flex: none; border-radius: 50%;
		border: 1.6px solid color-mix(in oklab, var(--accent-2) 22%, transparent);
		border-top-color: var(--accent-2);
		animation: spin 1.2s linear infinite;
	}
	.pause { display: grid; place-items: center; color: var(--chat-fg-muted); }
	.row-trail :global(.later-trigger) {
		pointer-events: auto; position: relative; z-index: 1;
		width: 22px; min-width: 22px; min-height: 22px; padding: 0; border-radius: 6px;
		color: var(--chat-fg-subtle);
	}
	.row-trail :global(.later-trigger svg) { width: 14px; height: 14px; }
	.sidebar-row .row-trail :global(.later-trigger) { display: none; }
	.sidebar-row:hover .row-trail :global(.later-trigger),
	.sidebar-row:focus-within .row-trail :global(.later-trigger),
	.sidebar-row:has(:global(.later-trigger[data-state='open'])) .row-trail :global(.later-trigger) {
		display: inline-flex;
		animation: later-in 120ms ease-out;
	}
	@media (pointer: coarse) {
		.sidebar-row:hover .row-trail :global(.later-trigger),
		.sidebar-row:focus-within .row-trail :global(.later-trigger) { display: none; }
		.sidebar-row:focus-within:has(:focus-visible) .row-trail :global(.later-trigger) { display: inline-flex; }
		.sidebar-row:has(:global(.later-trigger[data-state='open'])) .row-trail :global(.later-trigger) { display: inline-flex; }
	}

	.ocard {
		display: flex; flex-direction: column; margin: 1px 0 3px; padding: 2px;
		border-radius: 10px; background: color-mix(in oklab, var(--chat-surface-2) 70%, transparent);
	}
	.ocard .project-row { min-height: calc(var(--sb-row) - 2px); background: transparent; }
	.ocard .project-row:hover { background: var(--chat-surface-2); }
	.project-row.current .row-name { font-weight: 650; }
	.roster-wrap { min-width: 0; }
	.roster { display: grid; gap: 1px; }
	.coordinator-row {
		position: relative; display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0;
		min-height: var(--sb-crow); padding: 0 8px 0 9px; border-radius: 7px; text-align: left;
		transition: background 120ms;
	}
	.coordinator-row .row-trail { color: var(--chat-fg-subtle); }
	.coordinator-row .row-name { font-size: calc(var(--sb-name) - .5px); font-weight: 450; }
	.coordinator-row.here { background: var(--chat-bg); box-shadow: 0 1px 2px rgb(20 16 60 / .10), 0 0 0 1px color-mix(in oklab, var(--chat-border) 70%, transparent); }
	.coordinator-row.here .row-name { font-weight: 600; }
	@media (hover: hover) and (pointer: fine) {
		.coordinator-row:not(.here):hover { background: color-mix(in oklab, var(--chat-bg) 55%, transparent); }
	}
	.coordinator-row :global(.coordinator-mark) { width: 18px; height: 18px; border-radius: 5.5px; font-size: 10px; }
	.new-coordinator {
		border: 0; background: transparent; color: var(--chat-fg-muted); font: inherit; cursor: pointer;
		justify-content: flex-start;
	}
	.new-coordinator:hover { background: color-mix(in oklab, var(--chat-bg) 55%, transparent); }
	.new-coordinator:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
	.new-coordinator :global(svg) { width: 18px; height: 18px; padding: 2px; flex: none; color: var(--chat-fg-subtle); }
	.new-coordinator .row-name { flex: 0 0 auto; font-size: calc(var(--sb-name) - .5px); font-weight: 450; color: inherit; }

	.sidebar-footer {
		display: flex; flex: none; flex-direction: column; gap: 4px;
		border-top: 1px solid var(--chat-border);
		padding: 4px 6px max(6px, env(safe-area-inset-bottom));
	}
	.sidebar-toolbar { display: flex; align-items: center; gap: 2px; min-height: 40px; }
	@media (max-width: 63.999rem) { .sidebar-toolbar { min-height: 48px; } }
	.tool-chip {
		display: inline-flex; align-items: center; gap: 6px; min-height: 28px; padding: 0 7px;
		border-radius: 7px; font-size: 12.5px; font-weight: 500; color: var(--chat-fg-muted); white-space: nowrap;
		transition: background 120ms, color 120ms;
	}
	.tool-chip:hover, .tool-chip.active { background: var(--chat-surface-2); color: var(--chat-fg); }
	.tool-chip:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
	.tool-chip :global(svg) { width: 15px; height: 15px; flex: none; }
	@media (pointer: coarse) { .tool-chip { min-height: 40px; } }
	.version-link {
		display: inline-flex; align-items: center; gap: 5px; min-width: 0; margin-left: auto;
		padding: 2px 6px; border-radius: 6px; font-size: 11px; line-height: 16px;
		color: var(--chat-fg-subtle); white-space: nowrap;
	}
	.version-link:hover { color: var(--chat-fg-muted); }
	.version-link:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
	.version-text { overflow: hidden; text-overflow: ellipsis; }
	.update-dot { width: 6px; height: 6px; flex: none; border-radius: 50%; background: var(--primary); }

	@keyframes spin { to { transform: rotate(360deg); } }
	@keyframes pulse { 50% { opacity: .35; } }
	@keyframes num-in { from { opacity: .25; } to { opacity: 1; } }
	@keyframes later-in { from { opacity: 0; } to { opacity: 1; } }
	@media (prefers-reduced-motion: reduce) {
		.sidebar-row, .coordinator-row, .tool-chip, .new-coordinator { transition: none; }
		.n, .spin, .status-pulse, .sidebar-row .row-trail :global(.later-trigger) { animation: none; }
	}
</style>
