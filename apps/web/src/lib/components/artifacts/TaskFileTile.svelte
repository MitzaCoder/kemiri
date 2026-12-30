<script lang="ts">
	import type { HarnessClient } from '@kemiri/client';
	import type { Artifact } from '@kemiri/protocol';
	import { startArtifactDrag, endArtifactDrag } from '#lib/artifact-discuss.svelte.js';
	import { fileKindWords, type TaskFile } from '#lib/task-files.js';
	import FileFrame from './FileFrame.svelte';

	let { file, client, missing, onopen, onmissing }: {
		file: TaskFile;
		client: HarnessClient;
		missing: boolean;
		onopen: (file: TaskFile) => void;
		onmissing: (artifact: Artifact) => void;
	} = $props();
</script>

<button type="button" class="tile" aria-label="{fileKindWords(file)}: {file.title}{missing ? ', no longer here' : ''}" title={file.title} disabled={missing} onclick={() => onopen(file)}
	draggable={!missing} ondragstart={event => startArtifactDrag(event, client, file.artifact)} ondragend={endArtifactDrag} data-task-file={file.id}>
	<span class="picture" data-file-picture><FileFrame {file} {client} {missing} {onmissing} /></span>
	<span class="name">{file.title}</span>
</button>

<style>
	.tile { display: block; width: 100%; text-align: left; border-radius: 0.75rem; }
	.picture { position: relative; display: block; aspect-ratio: 16 / 10; border-radius: 0.75rem; }
	.name { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; padding-top: 0.45rem; font-size: 0.875rem; line-height: 1.4; overflow-wrap: anywhere; }
	.tile:hover:not(:disabled) .name { text-decoration: underline; text-underline-offset: 3px; }
	.tile:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 3px; }
	.tile:disabled { cursor: default; }
	.tile:disabled .name { color: var(--chat-fg-muted); }
</style>
