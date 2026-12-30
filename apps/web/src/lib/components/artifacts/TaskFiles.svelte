<script lang="ts">
	import type { HarnessClient } from '@kemiri/client';
	import type { Artifact } from '@kemiri/protocol';
	import { tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import type { Rect } from '#lib/media-gallery.js';
	import { DOCUMENTS_SHOWN, frontRow, isDocument, opensInViewer, orderTaskFiles, versionKey, type TaskFile } from '#lib/task-files.js';
	import AllTaskFiles from './AllTaskFiles.svelte';
	import ArtifactDialog from './ArtifactDialog.svelte';
	import LeadTaskFile from './LeadTaskFile.svelte';
	import MediaViewer from './MediaViewer.svelte';
	import TaskDocumentList from './TaskDocumentList.svelte';
	import TaskFileTile from './TaskFileTile.svelte';

	/**
	 * The task's files: one large picture, up to three small ones, a few documents by name, and See all for the rest.
	 * `task-files.ts` decides the order. While the section is in view its pictures keep their places.
	 */
	let { artifacts, cited, finished, client, projectId, partLabel, onupdatetags, keepReadingPlace }: {
		artifacts: readonly Artifact[];
		/** The files the report shows, in its order. */
		cited: readonly string[];
		finished: boolean;
		client: HarnessClient;
		projectId: string;
		partLabel?: (artifact: Artifact) => string | undefined;
		/** Given only when the backend can change tags. */
		onupdatetags?: (artifact: Artifact, tags: string[]) => Promise<void>;
		/** Runs a change that can move the page, and holds what the reader looks at. */
		keepReadingPlace: (change: () => void) => void;
	} = $props();

	const missing = new SvelteSet<string>();
	const isMissing = (file: TaskFile) => missing.has(versionKey(file.artifact));
	const markMissing = (artifact: Artifact) => { missing.add(versionKey(artifact)); };

	const files = $derived(orderTaskFiles(artifacts, cited, missing));
	const documents = $derived(files.filter(isDocument));
	let shownIds = $state.raw<readonly string[]>([]);
	const front = $derived(frontRow(files, shownIds, isMissing));
	const shownDocuments = $derived(documents.length <= DOCUMENTS_SHOWN + 1 ? documents : documents.slice(0, DOCUMENTS_SHOWN));
	const hidden = $derived(files.length - front.length - shownDocuments.length);

	let section = $state<HTMLElement>();
	let inView = false;
	$effect(() => {
		if (!section) return;
		const observer = new IntersectionObserver(entries => { inView = entries.at(-1)!.isIntersecting; if (!inView) chooseAgain(); });
		observer.observe(section);
		return () => observer.disconnect();
	});
	function chooseAgain(): void {
		const best = frontRow(files).map(file => file.id);
		if (best.join() !== untrack(() => front).map(file => file.id).join()) keepReadingPlace(() => { shownIds = best; });
	}
	$effect(() => {
		const best = frontRow(files).map(file => file.id);
		untrack(() => { if (inView) shownIds = front.map(file => file.id); else if (best.join() !== shownIds.join()) shownIds = best; });
	});
	// A finished task shows its result, also to somebody who was looking at the work.
	$effect.pre(() => { if (finished) untrack(() => { shownIds = frontRow(files).map(file => file.id); }); });

	let allOpen = $state(false);
	/** Both halves of a pair are in `ids`, so the one that stays after a delete is still there. */
	let viewer = $state<{ ids: readonly string[]; startId: string }>();
	let opener: HTMLElement | undefined;
	const byId = $derived(new Map(files.flatMap(file => [[file.id, file] as const, ...(file.before ? [[file.before.id, file] as const] : [])])));
	const viewed = $derived(viewer ? [...new Set(viewer.ids.flatMap(id => byId.get(id) ?? []))] : []);
	let dialogId = $state<string>();
	let dialogOpen = $state(false);
	const dialogFile = $derived(dialogId ? byId.get(dialogId) : undefined);

	function open(file: TaskFile, among: readonly TaskFile[]): void {
		if (opensInViewer(file)) {
			opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
			viewer = { ids: among.filter(file => opensInViewer(file) && !isMissing(file)).flatMap(file => file.before ? [file.id, file.before.id] : [file.id]), startId: file.id };
		} else {
			dialogId = file.id;
			dialogOpen = true;
		}
	}
	/** All pictures follow the front row's own order first, so the next one is the one beside it. */
	const openFromPage = (file: TaskFile) => open(file, [...new Set([...front, ...files])]);
	async function closeViewer(): Promise<void> {
		viewer = undefined;
		await tick();
		// The tile it was opened from is gone when its file was deleted.
		const target = opener?.isConnected ? opener : allOpen ? document.querySelector<HTMLElement>('[data-all-task-files]') : section?.querySelector('button');
		target?.focus({ preventScroll: true });
	}
	$effect(() => { if (viewer && viewed.length === 0) void closeViewer(); });

	/** Where a file's picture is on screen, for the viewer's flight in and out. */
	function originRect(fileId: string): Rect | undefined {
		const root = allOpen ? document.querySelector('[data-all-task-files]') : section;
		const picture = [...root?.querySelectorAll<HTMLElement>('[data-task-file]') ?? []].find(element => element.dataset.taskFile === fileId)?.querySelector('[data-file-picture]');
		if (!picture) return undefined;
		const { left, top, width, height, right, bottom } = picture.getBoundingClientRect();
		return width === 0 || right < 0 || left > innerWidth || bottom < 0 || top > innerHeight ? undefined : { left, top, width, height };
	}
</script>

<section bind:this={section} class="task-section" aria-labelledby="task-files-heading" data-reading-block="files" data-task-files>
	<header class="task-section-header">
		<h2 id="task-files-heading">Files</h2>
		{#if hidden > 0}<button type="button" class="task-text-action" onclick={() => { allOpen = true; }} data-see-all>See all {files.length}</button>
		{:else if files.length > 1}<span class="task-section-fact">{files.length}</span>{/if}
	</header>
	<div class="files">
		{#if front[0]}<LeadTaskFile file={front[0]} {client} missing={isMissing(front[0])} onopen={openFromPage} onmissing={markMissing} {keepReadingPlace} />{/if}
		{#if front.length > 1}
			<ul class="tiles" class:few={front.length < 4} role="list">
				{#each front.slice(1) as file (file.id)}<li><TaskFileTile {file} {client} missing={isMissing(file)} onopen={openFromPage} onmissing={markMissing} /></li>{/each}
				{#if hidden > 0}<li class="more"><button type="button" onclick={() => { allOpen = true; }}>{hidden} more</button></li>{/if}
			</ul>
		{/if}
		{#if shownDocuments.length}<TaskDocumentList files={shownDocuments} onopen={openFromPage} />{/if}
	</div>
</section>

<AllTaskFiles bind:open={allOpen} {files} {client} {isMissing} onopen={open} onmissing={markMissing} />
<ArtifactDialog artifact={dialogFile?.artifact} {client} partName={dialogFile && partLabel?.(dialogFile.artifact)} bind:open={dialogOpen} />
{#if viewer && viewed.length}
	<MediaViewer files={viewed} startId={viewer.startId} {client} {projectId} {partLabel} {onupdatetags} {originRect} onmissing={markMissing} onclose={() => void closeViewer()} />
{/if}

<style>
	header :global(.task-text-action) { margin-block: -0.625rem; }
	.files { container: task-files / inline-size; display: grid; gap: 1.1rem; }
	.tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1.1rem 0.9rem; }
	.tiles.few { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	.more { display: none; }
	@container task-files (max-width: 30rem) {
		.tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
		/* The fourth place, which would stay empty beside three small pictures. */
		.tiles:not(.few) .more { display: block; }
		.more button { width: 100%; aspect-ratio: 16 / 10; border-radius: 0.75rem; background: var(--chat-surface-2); color: var(--accent-2); font-size: 0.9375rem; font-weight: 650; }
		.more button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 3px; }
	}
</style>
