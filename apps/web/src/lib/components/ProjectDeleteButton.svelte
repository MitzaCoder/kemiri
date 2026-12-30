<script lang="ts">
	import { tick, untrack } from 'svelte';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import ProjectDeleteSheet from './ProjectDeleteSheet.svelte';
	import { Button } from './ui/button/index.js';

	/** Opens the sheet. The countdown with Undo is the notice that every page shows, so this only says that it runs. */
	let { backend, project, named = false }: {
		backend: BackendConnection; project: { id: string; name: string; path: string };
		/** In a list of projects, a screen reader needs to hear which one. */
		named?: boolean;
	} = $props();
	let asking = $state(false);
	let host = $state<HTMLSpanElement>();
	const deletion = $derived(backend.projectDeletions.of(project.id));
	// Pressing Undo removes the notice that had the focus. Give it back to the button that started this.
	let counting = false;
	$effect(() => {
		const before = counting;
		counting = deletion !== undefined;
		if (before && !counting) untrack(() => { if (document.activeElement === document.body) host?.querySelector('button')?.focus(); });
	});

	async function closed(started: boolean): Promise<void> {
		asking = false;
		if (!started) return;
		await tick();
		if (deletion) document.querySelector<HTMLElement>(`[data-undo="${CSS.escape(deletion.operationId)}"]`)?.focus();
	}
</script>

<span bind:this={host} class="inline-flex min-h-9 items-center gap-1 max-sm:-ml-2.5 max-sm:min-h-11">
	{#if deletion}
		<span class="px-2.5 text-sm text-(--chat-fg-muted)">Being deleted…</span>
	{:else}
		<Button variant="ghost" class="text-(--chat-danger) max-sm:h-11" aria-label={named ? `Delete ${project.name}…` : undefined} aria-haspopup="dialog" disabled={!backend.ready} onclick={() => { asking = true; }}>Delete…</Button>
	{/if}
</span>
{#if asking}<ProjectDeleteSheet {backend} {project} onclose={started => void closed(started)} />{/if}
