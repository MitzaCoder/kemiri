<script lang="ts">
	import { onDestroy } from 'svelte';
	import { page } from '$app/state';
	import { codeViewOpen } from '#lib/code/code-chat.js';
	import { harness, type BackendConnection } from '#lib/harness.svelte.js';
	import { keepProjects, projectGone } from '#lib/kept-projects.js';
	import { PausableBackend } from '#lib/pausable-backend.svelte.js';
	import ProjectChats from './ProjectChats.svelte';

	/**
	 * The chats of the project on screen and of the projects open before it (T860). It lives above the routes, so leaving
	 * a project hides its chats instead of throwing them away. Hidden ones are paused and the browser skips their layout.
	 */
	type Project = { key: string; projectId: string; source: BackendConnection; pausable: PausableBackend };

	const chatRoute = $derived(page.route.id === '/b/[backend]/projects/[id]' || page.route.id === '/b/[backend]/projects/[id]/threads/[threadId]');
	const source = $derived(harness.backend(page.params.backend ?? ''));
	const projectId = $derived(page.params.id ?? '');
	const workerCodeRoute = $derived(page.route.id === '/b/[backend]/projects/[id]/workers/[workerId]' || page.route.id === '/b/[backend]/projects/[id]/threads/[threadId]/workers/[workerId]');
	const open = $derived(source !== undefined && !projectGone(source, projectId) && (chatRoute || (workerCodeRoute && codeViewOpen(page.url, source.features))));

	let kept: readonly Project[] = [];
	const shown = $derived.by((): Project | undefined => {
		if (!open || !source) return undefined;
		const key = `${source.id}:${projectId}`;
		return kept.find(project => project.key === key && project.source === source) ?? { key, projectId, source, pausable: new PausableBackend(source) };
	});
	/** A deleted or archived project, a removed computer or one that signed this device out keeps nothing here. */
	function valid({ source, projectId }: Project): boolean {
		return harness.backends.includes(source) && source.connection.status !== 'closed' &&
			!projectGone(source, projectId) && !source.projects.some(project => project.id === projectId && project.archived);
	}
	const projects = $derived(kept = keepProjects(kept, shown, valid));
	// Stable order: moving an element would lose its reading place.
	const mounted = $derived([...projects].sort((left, right) => left.key < right.key ? -1 : 1));

	let started: readonly Project[] = [];
	$effect(() => {
		for (const project of started) if (!projects.includes(project)) project.pausable.stop();
		started = projects;
	});
	onDestroy(() => { for (const project of started) project.pausable.stop(); });
</script>

{#each mounted as project (project)}
	{@const active = project === shown}
	<div class="absolute inset-0 flex" class:invisible={!active} class:paused={!active} inert={!active} aria-hidden={!active || undefined}>
		<ProjectChats pausable={project.pausable} projectId={project.projectId} threadId={active ? page.params.threadId : undefined} {active} />
	</div>
{/each}

<style>
	/* Keeps the scroll places and skips layout and paint, which a hidden or display:none element does not do together. */
	.paused { content-visibility: hidden; }
</style>
