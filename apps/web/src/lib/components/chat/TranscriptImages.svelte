<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { blobCache, loadImageOnce, type ImageEntry } from '#lib/chat/attachment-images.js';
	import { attachmentRead } from '#lib/chat/file-scope.js';
	import { dataUrl } from '#lib/chat/images.js';
	import type { TranscriptImage } from '#lib/transcript.js';
	import ImageStrip from './ImageStrip.svelte';

	/**
	 * Renders transcript images (both legacy inline base64 and attachment-referenced URLs) using the chat's
	 * `ImageStrip` and lightbox. Referenced images fetch on demand through the backend's authenticated attachment
	 * endpoint only while mounted.
	 */
	let {
		images,
		size = 'large',
		align = 'end'
	}: {
		images: readonly TranscriptImage[];
		size?: 'small' | 'large';
		align?: 'start' | 'end';
	} = $props();

	const getReader = attachmentRead();
	let resolved = $state<Record<string, ImageEntry>>({});
	let destroyed = false;
	onDestroy(() => { destroyed = true; });

	$effect(() => {
		const reader = getReader?.();
		const list = images;
		for (const image of list) {
			if (!('url' in image)) continue;
			const cacheKey = reader ? `${reader.backendId}:${image.url}` : image.url;
			const cached = blobCache.get(cacheKey);
			const current = untrack(() => resolved[cacheKey]);
			if (cached !== undefined) {
				if (current?.src !== cached) resolved = { ...untrack(() => resolved), [cacheKey]: { src: cached, status: 'ready' } };
				continue;
			}
			if (!reader) {
				if (current?.status !== 'failed') resolved = { ...untrack(() => resolved), [cacheKey]: { status: 'failed' } };
				continue;
			}
			const load = loadImageOnce(current, cacheKey, image.url, image.mimeType, (path) => reader.read(path));
			if (!load) continue;
			resolved = { ...untrack(() => resolved), [cacheKey]: { status: 'loading' } };
			void load.then(
				(src) => {
					if (destroyed) return;
					resolved = { ...untrack(() => resolved), [cacheKey]: { src, status: 'ready' } };
				},
				() => {
					if (destroyed) return;
					resolved = { ...untrack(() => resolved), [cacheKey]: { status: 'failed' } };
				},
			);
		}
	});

	const items = $derived.by(() => {
		const reader = getReader?.();
		return images.map((image, index) => {
			const label = image.name ?? `Image ${index + 1} of ${images.length}`;
			if ('data' in image) {
				return { key: `inline-${index}`, src: dataUrl(image), label, status: 'ready' as const };
			}
			const cacheKey = reader ? `${reader.backendId}:${image.url}` : image.url;
			const cached = blobCache.get(cacheKey);
			if (cached !== undefined) {
				return { key: `${index}:${image.url}`, src: cached, label, status: 'ready' as const };
			}
			const entry = resolved[cacheKey];
			return {
				key: `${index}:${image.url}`,
				src: entry?.src,
				label,
				status: entry?.status ?? (reader ? ('loading' as const) : ('failed' as const)),
			};
		});
	});
</script>

<ImageStrip {size} {align} images={items} />
