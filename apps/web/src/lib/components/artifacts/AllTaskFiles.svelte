<script lang="ts">
	import type { HarnessClient } from '@kemiri/client';
	import type { Artifact } from '@kemiri/protocol';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { isDocument, kindFilters, type TaskFile, type TaskFileKind } from '#lib/task-files.js';
	import TaskDocumentList from './TaskDocumentList.svelte';
	import TaskFileTile from './TaskFileTile.svelte';

	/** Every file of the task over the page, which keeps its place behind. Pictures load as they come into view. */
	let { open = $bindable(false), files, client, isMissing, onopen, onmissing }: {
		open?: boolean;
		files: readonly TaskFile[];
		client: HarnessClient;
		isMissing: (file: TaskFile) => boolean;
		/** Opens a file among the ones shown now. */
		onopen: (file: TaskFile, among: readonly TaskFile[]) => void;
		onmissing: (artifact: Artifact) => void;
	} = $props();

	let content = $state<HTMLElement | null>(null);
	let chosen = $state<TaskFileKind>();
	const filters = $derived(kindFilters(files));
	const kind = $derived(filters.some(filter => filter.kind === chosen) ? chosen : undefined);
	const shown = $derived(kind ? files.filter(file => file.kind === kind) : files);
	const pictured = $derived(shown.filter(file => !isDocument(file)));
	const documents = $derived(shown.filter(isDocument));
</script>

<Dialog.Root bind:open>
	<Dialog.Content bind:ref={content} class="top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none bg-(--chat-bg) p-0 text-(--chat-fg) ring-0 sm:max-w-none" data-all-task-files
		onOpenAutoFocus={event => { event.preventDefault(); content?.focus(); }}>
		<header class="shrink-0 px-4" style="padding-top: env(safe-area-inset-top)">
			<Dialog.Title class="mx-auto flex min-h-14 max-w-[76rem] items-baseline pt-4 text-lg font-bold">All files <span class="ml-2 text-sm font-normal text-(--chat-fg-muted) tabular-nums">{files.length}</span></Dialog.Title>
			<Dialog.Description class="sr-only">Every file of this task and its parts. Choose one to open it.</Dialog.Description>
		</header>
		<div class="viewport" data-all-files-scroll>
			<div class="content">
				{#if filters.length}
					<div class="filters" role="group" aria-label="Show">
						<button type="button" aria-pressed={!kind} onclick={() => { chosen = undefined; }}>Everything <small>{files.length}</small></button>
						{#each filters as filter (filter.kind)}
							<button type="button" aria-pressed={kind === filter.kind} onclick={() => { chosen = filter.kind; }}>{filter.label} <small>{filter.count}</small></button>
						{/each}
					</div>
				{/if}
				{#if pictured.length}
					<ul class="grid-tiles" role="list">
						{#each pictured as file (file.id)}<li><TaskFileTile {file} {client} missing={isMissing(file)} onopen={file => onopen(file, shown)} {onmissing} /></li>{/each}
					</ul>
				{/if}
				{#if documents.length}<TaskDocumentList files={documents} onopen={file => onopen(file, shown)} />{/if}
			</div>
		</div>
	</Dialog.Content>
</Dialog.Root>

<style>
	.viewport { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; container-type: inline-size; padding: 0.25rem 1rem max(2rem, env(safe-area-inset-bottom)); }
	.content { max-width: 76rem; margin-inline: auto; display: grid; gap: 1.25rem; }
	.filters { display: flex; flex-wrap: wrap; gap: 0.2rem 1.15rem; font-size: 0.9375rem; }
	.filters button { min-height: 2.75rem; color: var(--chat-fg-muted); }
	.filters button[aria-pressed='true'] { color: var(--chat-fg); font-weight: 700; box-shadow: inset 0 -2px var(--accent-2); }
	.filters small { margin-left: 0.15rem; font-weight: 500; font-variant-numeric: tabular-nums; }
	.filters button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; border-radius: 0.25rem; }
	.grid-tiles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.1rem 0.9rem; }
	/* Tiles far away keep their size and cost nothing to draw. */
	.grid-tiles li { content-visibility: auto; contain-intrinsic-size: auto 11rem; min-width: 0; padding: 4px; margin: -4px; }
	@container (min-width: 40rem) { .grid-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
	@container (min-width: 60rem) { .grid-tiles { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
</style>
