<script lang="ts">
	import { onMount } from 'svelte';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import ProjectsMenuButton from './ProjectsMenuButton.svelte';
	import { Button } from './ui/button/index.js';

	/** In place of every page of a project that was deleted while it was open, or before this address was opened. */
	let { backend, projectId }: { backend: BackendConnection; projectId: string } = $props();
	const removed = $derived(backend.projectDeletions.removed.get(projectId));
	const title = $derived(removed ? 'This project was deleted' : `This project is not on ${backend.name}`);
	let heading: HTMLHeadingElement;
	// The page that had the focus is gone.
	onMount(() => heading.focus());
</script>

<svelte:head><title>{title} · Kemiri</title></svelte:head>

<main class="relative grid min-h-0 flex-1 place-content-center justify-items-center gap-3 p-6 text-center">
	<div class="absolute top-[max(0.5rem,env(safe-area-inset-top))] left-2"><ProjectsMenuButton /></div>
	<span aria-hidden="true" class="text-3xl text-(--chat-fg-muted)">∅</span>
	<h1 bind:this={heading} tabindex="-1" class="text-lg font-semibold outline-none">{title}</h1>
	<p class="max-w-sm text-sm text-(--chat-fg-muted)">
		{#if removed}{removed.name} is gone from {backend.name} and from this device. Its code folder stays as it was.
		{:else}It may have been deleted. Its code folder is not touched by that.{/if}
	</p>
	<Button href="/">Go to projects</Button>
</main>
