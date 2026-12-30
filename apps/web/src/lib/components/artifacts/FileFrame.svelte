<script lang="ts">
	import type { HarnessClient } from '@kemiri/client';
	import type { Artifact } from '@kemiri/protocol';
	import type { TaskFile } from '#lib/task-files.js';
	import ArtifactThumb from './ArtifactThumb.svelte';

	/** The still picture of one file, filling its parent: a pair half before and half after, a recording's first frame, a page. */
	let { file, client, missing = false, large = false, onratio, onmissing }: {
		file: TaskFile;
		client: HarnessClient;
		missing?: boolean;
		large?: boolean;
		onratio?: (ratio: number) => void;
		onmissing: (artifact: Artifact) => void;
	} = $props();
</script>

<span class="file-frame" data-file-frame>
	{#if missing}
		<span class="gone">This file is no longer here.</span>
	{:else}
		{#key file.artifact.id}
			<ArtifactThumb artifact={file.artifact} {client} class="size-full" top {large} {onratio} onmissing={() => onmissing(file.artifact)} />
		{/key}
		{#if file.before}
			{@const before = file.before}
			<span class="before-half">
				{#key before.id}<ArtifactThumb artifact={before} {client} class="size-full" top onmissing={() => onmissing(before)} />{/key}
			</span>
			<span class="mark start">Before</span><span class="mark end">After</span>
		{:else if file.kind === 'page'}
			<span class="mark start">Page</span>
		{/if}
	{/if}
</span>

<style>
	.file-frame { position: absolute; inset: 0; overflow: hidden; border-radius: inherit; background: var(--chat-surface-2); }
	.file-frame::after { content: ''; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px var(--chat-border); pointer-events: none; }
	/* Quiet while it loads. */
	.file-frame :global(.artifact-thumb) { background: var(--chat-surface-2); color: var(--chat-fg-muted); }
	.before-half { position: absolute; inset: 0; clip-path: inset(0 50% 0 0); }
	.before-half::after { content: ''; position: absolute; inset: 0 50% 0 auto; width: 2px; background: white; }
	.mark { position: absolute; bottom: 0.4rem; border-radius: 99px; padding: 0.05rem 0.5rem; font-size: 0.6875rem; font-weight: 600; line-height: 1.125rem; color: white; background: rgb(12 10 24 / 0.68); pointer-events: none; }
	.start { left: 0.4rem; }
	.end { right: 0.4rem; }
	.gone { position: absolute; inset: 0; display: grid; place-items: center; padding: 0.75rem; text-align: center; font-size: 0.8125rem; line-height: 1.35; color: var(--chat-fg-muted); }
</style>
