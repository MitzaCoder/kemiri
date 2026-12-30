<script lang="ts">
	import DownloadIcon from '@lucide/svelte/icons/download';
	import MaximizeIcon from '@lucide/svelte/icons/maximize';
	import XIcon from '@lucide/svelte/icons/x';
	import ZoomInIcon from '@lucide/svelte/icons/zoom-in';
	import ZoomOutIcon from '@lucide/svelte/icons/zoom-out';
	import type { HarnessClient } from '@kemiri/client';
	import type { Artifact } from '@kemiri/protocol';
	import { Dialog as DialogPrimitive } from 'bits-ui';
	import { onMount, tick, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { ZOOM_FIT, ZOOM_MAX, ZOOM_MIN, type Zoom } from '#lib/artifacts.js';
	import { downloadArtifact, useArtifactFeed } from '#lib/artifacts.svelte.js';
	import { artifactVersions, selectedArtifactVersion } from '#lib/artifact-versions.js';
	import { exactTime, relativeTime } from '#lib/relative-time.js';
	import { flightTransform, loadsFull, MEDIA_MOTION, projectTags, stepIndex, tagsOf, tagsOfOtherHalf, type Rect } from '#lib/media-gallery.js';
	import { fileKindWords, type TaskFile } from '#lib/task-files.js';
	import CompareSlider from './CompareSlider.svelte';
	import MediaCaption from './MediaCaption.svelte';
	import MediaCarousel from './MediaCarousel.svelte';
	import MediaStrip from './MediaStrip.svelte';
	import MediaVideoSlide from './MediaVideoSlide.svelte';
	import MediaZoomImage from './MediaZoomImage.svelte';
	import type ZoomPane from './ZoomPane.svelte';

	/**
	 * A task's pictures and recordings full screen (docs/DESIGN.md "Artifact tags and the picture viewer"): one per screen
	 * width, an image zoomed and panned (`ZoomPane`), a recording playing, a pair compared or each half alone, the caption
	 * with the details and tags, and the thumbnail strip. It opens with a shared-element flight: the picture grows from
	 * where it was (`originRect`) to its fitted place, and goes back there on close: Escape, the close button, a click
	 * beside the image, or a swipe down at fit. With reduced motion it only fades.
	 */
	let { files: latestFiles, startId, client, projectId, partLabel, onupdatetags, originRect, onmissing, onclose }: {
		files: readonly TaskFile[];
		startId: string;
		client: HarnessClient;
		projectId: string;
		partLabel?: (artifact: Artifact) => string | undefined;
		/** Given only when the backend can change tags. */
		onupdatetags?: (artifact: Artifact, tags: string[]) => Promise<void>;
		/** Where the file's picture is on screen behind the viewer, if it is. */
		originRect: (fileId: string) => Rect | undefined;
		onmissing: (artifact: Artifact) => void;
		onclose: () => void;
	} = $props();

	/** What was shown when a change began. Both halves of a pair change one after the other, and it stays a pair meanwhile. */
	let heldFiles = $state.raw<readonly TaskFile[]>();
	const files = $derived(heldFiles ?? latestFiles);

	type PairView = 'before' | 'compare' | 'after';
	const pairViews: { view: PairView; label: string }[] = [{ view: 'before', label: 'Before' }, { view: 'compare', label: 'Compare' }, { view: 'after', label: 'After' }];

	const reduced = new MediaQuery('(prefers-reduced-motion: reduce)');
	let content = $state<HTMLElement | null>(null);
	let carousel = $state<MediaCarousel | null>(null);
	let zooms = $state<Record<number, Zoom | undefined>>({});
	let panes: Record<number, ZoomPane | null> = {};
	let pull = $state(0);
	let revealed = $state(false);
	let closing = $state(false);
	let flownIn = false;
	// svelte-ignore state_referenced_locally
	let index = $state(Math.max(0, files.findIndex(file => file.id === startId)));
	// svelte-ignore state_referenced_locally
	/** The picture in view: of a pair, the half that stands alone, else the after. */
	let currentId = startId;
	let pairView = $state<Record<string, PairView | undefined>>({});
	// A file that joins or leaves the list does not move the reader to another one, not even for one frame.
	$effect.pre(() => {
		const at = files.findIndex(file => file.id === currentId || file.before?.id === currentId);
		// A picture that became the before of a pair is still the one in view.
		const file = files[at];
		untrack(() => { if (file?.before?.id === currentId) pairView[file.id] = 'before'; if (at >= 0 && at !== index) index = at; else if (at < 0) index = Math.min(index, files.length - 1); });
	});
	const viewOf = (file: TaskFile): PairView | undefined => file.before && (pairView[file.id] ?? 'compare');
	/** Shapes of the compared pictures, so the slider is as large as they are. */
	let ratios = $state<Record<string, number | undefined>>({});
	let selectedVersions = $state<Record<string, number | undefined>>({});
	/** The artifact itself, or the half of a pair that stands alone. */
	const rootOf = (file: TaskFile): Artifact => viewOf(file) === 'before' ? file.before! : file.artifact;
	const shownOf = (file: TaskFile): Artifact => viewOf(file) === 'compare' ? file.artifact : selectedArtifactVersion(rootOf(file), selectedVersions[rootOf(file).id]);

	const file = $derived(files[index]);
	const latestCurrent = $derived(file && rootOf(file));
	const current = $derived(file && shownOf(file));
	$effect(() => { currentId = latestCurrent?.id ?? currentId; });
	const inCompare = $derived(!!file && viewOf(file) === 'compare');
	const versions = $derived(latestCurrent === undefined || inCompare ? [] : artifactVersions(latestCurrent));
	const versionIndex = $derived(versions.findIndex((snapshot) => snapshot.id === current?.id));
	const viewingLatest = $derived(current?.version === latestCurrent?.version);
	const keys = $derived(files.map(file => file.id));
	const labels = $derived(files.map((file, at) => `${fileKindWords(file)} ${at + 1} of ${files.length}: ${file.title}`));

	function selectVersion(version: number | undefined): void {
		if (latestCurrent !== undefined) selectedVersions[latestCurrent.id] = version;
	}

	let detailsOpen = $state(false);
	let busy = $state(false);
	let problem = $state<string>();
	let tagsWanted = $state(false);
	const projectFeed = useArtifactFeed(() => (tagsWanted ? { client, projectId, limit: 100 } : undefined));
	const taskTags = $derived(projectTags(files.flatMap(file => file.before ? [file.artifact, file.before] : [file.artifact])));
	$effect(() => { void index; problem = undefined; });
	async function change(action: () => Promise<unknown>): Promise<void> {
		busy = true;
		problem = undefined;
		heldFiles = files;
		try { await action(); }
		catch (error) { problem = error instanceof Error ? error.message : String(error); }
		finally { busy = false; heldFiles = undefined; }
	}
	async function changeTags(artifact: Artifact, tags: string[]): Promise<void> {
		const other = file?.before && (artifact.id === file.before.id ? file.artifact : file.before);
		const otherTags = other && tagsOfOtherHalf(other, tagsOf(artifact), tags);
		await onupdatetags?.(artifact, tags);
		if (other && otherTags && otherTags.join() !== tagsOf(other).join()) await onupdatetags?.(other, otherTags);
	}
	async function remove(artifact: Artifact): Promise<void> {
		await client.deleteArtifact(artifact.projectId, artifact.id);
		// The button that was pressed is gone with the file.
		content?.focus({ preventScroll: true });
	}
	const zoom = $derived(zooms[index] ?? ZOOM_FIT);
	const zoomable = $derived(current?.kind === 'image' && !inCompare);

	function rectOf(element: Element): Rect {
		const box = element.getBoundingClientRect();
		return { left: box.left, top: box.top, width: box.width, height: box.height };
	}

	/** What flies: the element to animate and the picture's rectangle in it, for the slide in view. */
	function flightTarget(): { element: HTMLElement; picture: Rect; frame: Rect } | undefined {
		const slide = content?.querySelector<HTMLElement>(`[data-slide="${index}"]`);
		if (slide === null || slide === undefined) return undefined;
		const pane = slide.querySelector<HTMLElement>('[data-zoom-pane]');
		const image = slide.querySelector<HTMLElement>('[data-zoom-image]');
		if (pane !== null && image !== null) return { element: pane, picture: rectOf(image), frame: rectOf(pane) };
		const other = slide.querySelector<HTMLElement>('[data-artifact-video], [data-compare]');
		if (other === null) return undefined;
		const box = rectOf(other);
		return { element: other, picture: box, frame: box };
	}

	function css(transform: { x: number; y: number; scaleX: number; scaleY: number }): string {
		return `translate(${transform.x}px, ${transform.y}px) scale(${transform.scaleX}, ${transform.scaleY})`;
	}

	async function flyIn(): Promise<void> {
		if (flownIn || current === undefined) return;
		flownIn = true;
		await tick();
		const from = originRect(file!.id);
		const target = flightTarget();
		if (reduced.current || from === undefined || target === undefined) {
			revealed = true;
			return;
		}
		const start = flightTransform(from, target.picture, target.frame);
		target.element.animate(
			[
				{ transformOrigin: '0 0', transform: css(start) },
				{ transformOrigin: '0 0', transform: 'translate(0px, 0px) scale(1, 1)' }
			],
			{ duration: MEDIA_MOTION.viewerOpenMs, easing: MEDIA_MOTION.easing }
		);
		revealed = true;
	}

	async function close(): Promise<void> {
		if (closing) return;
		closing = true;
		await tick();
		const item = current;
		const from = item === undefined ? undefined : originRect(file!.id);
		const target = flightTarget();
		if (reduced.current || from === undefined || target === undefined) {
			setTimeout(onclose, reduced.current ? 0 : 160);
			return;
		}
		const end = flightTransform(from, target.picture, target.frame);
		const flight = target.element.animate(
			[
				{ transformOrigin: '0 0', transform: 'translate(0px, 0px) scale(1, 1)' },
				{ transformOrigin: '0 0', transform: css(end) }
			],
			{ duration: MEDIA_MOTION.viewerCloseMs, easing: MEDIA_MOTION.easing, fill: 'forwards' }
		);
		flight.finished.then(onclose, onclose);
	}

	onMount(() => {
		// An image flies once it is measured; anything else, or an image that is slow, as soon as it is on screen.
		const timer = setTimeout(() => void flyIn(), 450);
		if (current?.kind !== 'image') void flyIn();
		return () => clearTimeout(timer);
	});

	$effect(() => {
		// The dialog itself holds the focus: its keys are the window handler's.
		if (revealed) content?.focus({ preventScroll: true });
	});

	/** ←/→, Home and End change slide from anywhere in the viewer, unless a control that uses the key took it. */
	function onwindowkeydown(event: KeyboardEvent): void {
		if (closing || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
		const target = event.target as HTMLElement | null;
		if (target?.closest('input, textarea, select, [role="slider"], [role="menu"], [data-artifact-video], [contenteditable="true"]')) return;
		// A focused button takes Enter and Space; arrows are still ours.
		const next = stepIndex(index, files.length, event.key);
		if (next === undefined || event.key === 'PageUp' || event.key === 'PageDown') return;
		event.preventDefault();
		if (next !== index) carousel?.goTo(next);
	}

	async function download(): Promise<void> {
		if (current !== undefined) await downloadArtifact(client, current).catch(() => undefined);
	}

	const percent = $derived(Math.round(zoom.scale * 100));
</script>

<svelte:window onkeydown={onwindowkeydown} />

<DialogPrimitive.Root open={true} onOpenChange={(open) => !open && void close()}>
	<DialogPrimitive.Portal>
		<DialogPrimitive.Content
			bind:ref={content}
			class="media-viewer fixed inset-0 z-[70] flex flex-col text-white outline-none {closing ? 'closing' : ''} {revealed ? 'revealed' : ''}"
			style="--pull: {pull}"
			data-media-viewer
			onEscapeKeydown={(event) => {
				event.preventDefault();
				void close();
			}}
			onInteractOutside={(event) => event.preventDefault()}
			onOpenAutoFocus={(event) => event.preventDefault()}
		>
			<div class="backdrop" aria-hidden="true"></div>
			<DialogPrimitive.Description class="sr-only">
				Pictures and recordings of the task: swipe or use the arrow keys to move, swipe down or press Escape to close.
			</DialogPrimitive.Description>
			<div class="chrome bar relative z-10 flex items-center gap-1 px-2 py-2 sm:px-3" style="padding-top: max(0.5rem, env(safe-area-inset-top))">
				<DialogPrimitive.Title class="min-w-0 flex-1 truncate px-2 text-sm font-medium">
					{#if files.length > 1}<span class="font-normal tabular-nums opacity-70">{index + 1} of {files.length}</span>{/if}<span class="sr-only">{file?.title}</span>
				</DialogPrimitive.Title>
				{#if file?.before}
					{@const shownFile = file}
					<div class="pair-views" role="group" aria-label="Show">
						{#each pairViews as { view, label } (view)}
							<button type="button" class="bar-text" aria-pressed={viewOf(shownFile) === view} onclick={() => { pairView[shownFile.id] = view; }} data-pair-view={view}>{label}</button>
						{/each}
					</div>
				{/if}
				{#if zoomable}
					<span class="hidden w-12 text-center font-mono text-xs tabular-nums opacity-70 sm:inline" aria-live="polite">{percent}%</span>
					<button type="button" class="bar-button" onclick={() => panes[index]?.step(1 / 1.5)} disabled={zoom.scale <= ZOOM_MIN} aria-label="Zoom out" title="Zoom out (−)">
						<ZoomOutIcon class="size-4" />
					</button>
					<button type="button" class="bar-button" onclick={() => panes[index]?.step(1.5)} disabled={zoom.scale >= ZOOM_MAX} aria-label="Zoom in" title="Zoom in (+)">
						<ZoomInIcon class="size-4" />
					</button>
					<button type="button" class="bar-button" onclick={() => panes[index]?.reset()} disabled={zoom.scale <= ZOOM_MIN} aria-label="Fit" title="Fit (0)">
						<MaximizeIcon class="size-4" />
					</button>
				{/if}
				<button type="button" class="bar-button" onclick={() => void download()} aria-label="Download" title="Download">
					<DownloadIcon class="size-4" />
				</button>
				<button type="button" class="bar-button" onclick={() => void close()} aria-label="Close" title="Close (Esc)" data-viewer-close>
					<XIcon class="size-4" />
				</button>
			</div>

			{#if current !== undefined && versions.length > 1}
				<div class="chrome relative flex items-center justify-center gap-2 pb-1 text-xs" data-artifact-versions>
					<button type="button" class="bar-button w-9" aria-label="Previous version" disabled={versionIndex <= 0} onclick={() => selectVersion(versions[versionIndex - 1]?.version)}>←</button>
					<span aria-live="polite" title={exactTime(current.createdAt)}>v{current.version ?? 1} of {latestCurrent?.versionCount ?? versions.length} · {relativeTime(current.createdAt, Date.now())}</span>
					<button type="button" class="bar-button w-9" aria-label="Next version" disabled={versionIndex >= versions.length - 1} onclick={() => selectVersion(versions[versionIndex + 1]?.version)}>→</button>
				</div>
			{/if}

			<div class="deck relative min-h-0 flex-1">
				<MediaCarousel bind:this={carousel} bind:index count={files.length} {keys} {labels} label="Pictures and recordings">
					{#snippet slide(at, active)}
						{@const shown = files[at]}
						{#if shown !== undefined && loadsFull(at - index)}
							{@const item = shownOf(shown)}
							<div class="vstage" data-slide-stage>
								{#if item.kind === 'video'}
									<div class="video-stage">
										<MediaVideoSlide artifact={item} {client} {active} near autoplay={shown.id === startId} />
									</div>
								{:else if shown.before && viewOf(shown) === 'compare'}
									<div class="compare-stage"><div class="compare-frame" style:--ratio={ratios[shown.id] ?? 16 / 9}><CompareSlider before={shown.before} after={shown.artifact} {client} onratio={ratio => (ratios[shown.id] = ratio)} {onmissing} /></div></div>
								{:else}
									{#key item.id}
										<MediaZoomImage
											artifact={item}
											{client}
											near
											{active}
											bind:pull
											onzoom={(next) => (zooms[at] = next)}
											onpane={(next) => (panes[at] = next)}
											onready={() => at === index && void flyIn()}
											ondismiss={() => void close()}
										/>
									{/key}
								{/if}
							</div>
						{/if}
					{/snippet}
				</MediaCarousel>
			</div>

			<div class="chrome foot flex flex-col gap-1 px-3 pt-2 sm:px-4" style="padding-bottom: max(0.5rem, env(safe-area-inset-bottom))">
				{#if file !== undefined && current !== undefined && latestCurrent !== undefined}
					{@const root = latestCurrent}
					<div class="caption-box min-h-0 overflow-y-auto overscroll-contain">
						<MediaCaption {file} artifact={current} half={file.before && (viewOf(file) === 'before' ? 'before' : 'after')} {client} partName={partLabel?.(file.artifact)} {taskTags} projectTags={projectTags(projectFeed.current?.artifacts ?? [])}
							canEditTags={onupdatetags !== undefined && viewingLatest} {busy} {problem} bind:detailsOpen
							onedit={tags => void change(() => changeTags(root, tags))} onstartedit={() => (tagsWanted = true)}
							ondelete={() => void change(() => remove(root))} ondiscuss={onclose} />
					</div>
				{/if}
				{#if files.length > 1}
					<div class="mx-auto w-full max-w-[60rem]"><MediaStrip {files} {index} {client} onselect={(at) => (index = at)} /></div>
				{/if}
			</div>
		</DialogPrimitive.Content>
	</DialogPrimitive.Portal>
</DialogPrimitive.Root>

<style>
	:global(.media-viewer) {
		/* Always dark, whatever the theme: the app's tokens are redefined for what is inside. */
		--chat-fg: #f4f4f5;
		--chat-fg-muted: rgb(255 255 255 / 0.74);
		--chat-fg-subtle: rgb(255 255 255 / 0.56);
		--chat-border: rgb(255 255 255 / 0.16);
		--chat-border-strong: rgb(255 255 255 / 0.3);
		--chat-surface: rgb(255 255 255 / 0.08);
		--chat-surface-2: rgb(255 255 255 / 0.12);
	}
	:global(.media-viewer:not(.revealed)) {
		visibility: hidden;
	}
	.backdrop {
		position: absolute;
		inset: 0;
		background: rgb(8 8 10 / calc(1 - min(var(--pull), 300) / 300 * 0.5));
		animation: viewer-in 180ms ease-out;
		transition: background-color 120ms linear;
	}
	:global(.media-viewer.closing) .backdrop {
		opacity: 0;
		transition: opacity 200ms ease-in;
	}
	@keyframes viewer-in {
		from {
			opacity: 0;
		}
	}
	.chrome {
		position: relative;
		z-index: 1;
		opacity: calc(1 - min(var(--pull), 140) / 140);
	}
	:global(.media-viewer.closing) .chrome {
		opacity: 0;
		transition: opacity 200ms ease;
	}
	.bar {
		background: linear-gradient(to bottom, rgb(0 0 0 / 0.5), transparent);
	}
	.foot {
		background: linear-gradient(to top, rgb(0 0 0 / 0.5), transparent);
		max-height: 60dvh;
	}
	.caption-box {
		max-height: 40dvh;
	}
	.pair-views { display: flex; border-radius: 9999px; background: rgb(255 255 255 / 0.12); }
	.bar-button,
	.bar-text {
		display: inline-grid;
		place-items: center;
		height: 2.25rem;
		border-radius: 9999px;
		transition: background-color 120ms;
	}
	.bar-button {
		width: 2.25rem;
	}
	.bar-text {
		grid-auto-flow: column;
		gap: 0.375rem;
		padding: 0 0.75rem;
		font-size: 0.75rem;
		font-weight: 600;
	}
	.bar-text[aria-pressed='true'] {
		background: white;
		color: #18181b;
	}
	.bar-button:hover:not(:disabled),
	.bar-text:hover,
	.bar-button:focus-visible,
	.bar-text:focus-visible {
		background: rgb(255 255 255 / 0.16);
		outline: none;
	}
	.bar-text[aria-pressed='true']:hover,
	.bar-text[aria-pressed='true']:focus-visible {
		background: white;
	}
	.bar-button:focus-visible,
	.bar-text:focus-visible {
		outline: 2px solid var(--accent-2);
		outline-offset: 1px;
	}
	.bar-button:disabled {
		opacity: 0.35;
	}
	.vstage {
		container-type: size;
		position: absolute;
		inset: 0;
	}
	.video-stage {
		position: absolute;
		inset: 0;
		container-type: size;
		display: grid;
		place-items: center;
		padding: 0.5rem;
	}
	.compare-stage {
		position: absolute;
		inset: 0.5rem;
		container-type: size;
		display: grid;
		place-items: center;
	}
	.compare-frame {
		position: relative;
		width: min(100cqw, 100cqh * var(--ratio));
		aspect-ratio: var(--ratio);
		border-radius: 0.5rem;
		overflow: hidden;
	}
</style>
