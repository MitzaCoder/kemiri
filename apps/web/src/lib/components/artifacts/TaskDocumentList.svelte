<script lang="ts">
	import FootprintsIcon from '@lucide/svelte/icons/footprints';
	import { isTourArtifact } from '@kemiri/protocol';
	import { fileKindWords, type TaskFile } from '#lib/task-files.js';
	import ArtifactKindIcon from './ArtifactKindIcon.svelte';

	/** Logs, notes and other files without a picture, by name. */
	let { files, onopen }: { files: readonly TaskFile[]; onopen: (file: TaskFile) => void } = $props();
</script>

<ul class="documents" role="list" aria-label="Documents">
	{#each files as file (file.id)}
		<li>
			<button type="button" onclick={() => onopen(file)} data-task-file={file.id}>
				{#if isTourArtifact(file.artifact)}<FootprintsIcon class="size-4 shrink-0" aria-hidden="true" />{:else}<ArtifactKindIcon kind={file.artifact.kind} class="size-4 shrink-0" />{/if}
				<span class="name">{file.title}</span>
				<small>{fileKindWords(file)}</small>
			</button>
		</li>
	{/each}
</ul>

<style>
	.documents { display: grid; }
	li + li { border-top: 1px solid var(--chat-border); }
	button { display: flex; align-items: center; gap: 0.6rem; width: 100%; min-height: 2.75rem; padding: 0.45rem 0; text-align: left; color: var(--chat-fg-muted); }
	.name { flex: 1; min-width: 0; color: var(--chat-fg); font-size: 0.9375rem; line-height: 1.4; overflow-wrap: anywhere; }
	button:hover .name { text-decoration: underline; text-underline-offset: 3px; }
	small { font-size: 0.8125rem; white-space: nowrap; }
	button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; border-radius: 0.375rem; }
</style>
