<script module lang="ts">
	/** Known shapes, so a picture opened before stands right from the start. */
	const ratios = new Map<string, number>();
</script>

<script lang="ts">
	import type { HarnessClient } from '@kemiri/client';
	import type { Artifact } from '@kemiri/protocol';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import { startArtifactDrag, endArtifactDrag } from '#lib/artifact-discuss.svelte.js';
	import { tagsOf } from '#lib/media-gallery.js';
	import { fileKindWords, noteOf, type TaskFile } from '#lib/task-files.js';
	import CompareSlider from './CompareSlider.svelte';
	import FileFrame from './FileFrame.svelte';

	/**
	 * The large picture. Its height is reserved before the picture arrives: a file tagged `phone` is expected upright, the
	 * rest wide. The frame then takes the picture's own shape inside that height, so nothing empty stands around it.
	 */
	let { file, client, missing, onopen, onmissing, keepReadingPlace }: {
		file: TaskFile;
		client: HarnessClient;
		missing: boolean;
		onopen: (file: TaskFile) => void;
		onmissing: (artifact: Artifact) => void;
		/** Runs a change that can move the page. */
		keepReadingPlace: (change: () => void) => void;
	} = $props();

	const WIDE = 16 / 9;
	const PHONE = 0.46;
	const shapeKey = $derived(`${file.artifact.id}~${file.artifact.version ?? 1}`);
	let measured = $state<{ key: string; ratio: number }>();
	const natural = $derived(missing || file.kind === 'page' ? WIDE : (measured?.key === shapeKey ? measured.ratio : ratios.get(shapeKey)) ?? (tagsOf(file.artifact).includes('phone') ? PHONE : WIDE));
	const upright = $derived(natural < 1);
	// Nearly wide pictures fill the column, and a very long page shows its top.
	const shape = $derived(natural > 1.4 && natural < 2.1 ? WIDE : Math.max(PHONE, natural));
	const measure = (ratio: number) => {
		ratios.set(shapeKey, ratio);
		const remeasure = () => { measured = { key: shapeKey, ratio }; };
		if (ratio < 1 === upright) remeasure();
		else keepReadingPlace(remeasure);
	};
	const note = $derived(noteOf(file.artifact));
</script>

<figure class="lead" class:upright data-task-file={file.id}>
	<div class="stage">
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="picture" style:aspect-ratio={shape} style:--shape={shape} data-file-picture draggable={!missing} ondragstart={event => startArtifactDrag(event, client, file.artifact)} ondragend={endArtifactDrag}>
			{#if file.before && !missing}
				{#key `${file.before.id} ${file.id}`}
					<CompareSlider before={file.before} after={file.artifact} {client} cover onopen={() => onopen(file)} onratio={measure} {onmissing} />
				{/key}
			{:else}
				<button type="button" class="open" aria-label="{file.kind === 'recording' ? 'Play' : 'Open'} {file.title}" disabled={missing} onclick={() => onopen(file)}>
					<FileFrame {file} {client} {missing} large onratio={measure} {onmissing} />
				</button>
			{/if}
		</div>
	</div>
	<figcaption>
		<button type="button" class="name" aria-label="{fileKindWords(file)}: {file.title}" disabled={missing} onclick={() => onopen(file)}>{file.title}</button>
		{#if note}<div class="note"><Markdown source={note} class="report-md" /></div>{/if}
	</figcaption>
</figure>

<style>
	.lead { display: grid; gap: 0.65rem; min-width: 0; }
	.stage { display: grid; place-items: center start; width: 100%; aspect-ratio: 16 / 9; min-width: 0; }
	.picture { position: relative; max-width: 100%; max-height: 100%; height: 100%; border-radius: 0.875rem; }
	.picture::after { content: ''; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px var(--chat-border); pointer-events: none; }
	/* Wider than the stage: the width decides. */
	.picture { width: min(100%, calc(100cqw * 9 / 16 * var(--shape))); height: auto; }
	.open { position: absolute; inset: 0; border-radius: inherit; }
	.open:not(:disabled) { cursor: zoom-in; }
	.open:focus-visible, .name:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 3px; }
	figcaption { display: grid; justify-items: start; align-content: start; gap: 0.15rem; min-width: 0; }
	.name { text-align: left; font-weight: 650; line-height: 1.4; border-radius: 0.25rem; overflow-wrap: anywhere; }
	.name:hover:not(:disabled) { text-decoration: underline; text-underline-offset: 3px; }
	.note { max-width: 42rem; color: var(--chat-fg-muted); display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
	.note :global(.md) { font-size: 0.9375rem; line-height: 1.45; }
	.note :global(.md > *) { margin-block: 0; }
	/* An upright picture leaves room beside it, so its name stands there. */
	.upright { grid-template-columns: auto minmax(0, 1fr); gap: 1.25rem; }
	.upright .stage { width: auto; aspect-ratio: auto; height: 28rem; }
	.upright .picture { width: auto; height: 100%; }
	.upright figcaption { align-content: center; }
	@container task-files (max-width: 30rem) {
		.upright { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1rem; }
		.upright .stage { height: 22rem; width: 100%; }
		.upright .picture { max-width: 100%; }
	}
</style>
