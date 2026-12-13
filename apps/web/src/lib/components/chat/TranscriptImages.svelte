<script module lang="ts">
	/** Bounded in-memory blob URL cache for authenticated attachment images so scrolling never re-fetches. */
	const MAX_CACHED_IMAGES = 64;
	const blobCache = new Map<string, string>();
	const inFlight = new Map<string, Promise<string>>();

	function rememberBlobUrl(key: string, url: string): void {
		blobCache.delete(key);
		blobCache.set(key, url);
		while (blobCache.size > MAX_CACHED_IMAGES) {
			const oldest = blobCache.keys().next().value;
			if (oldest === undefined) break;
			const oldUrl = blobCache.get(oldest);
			blobCache.delete(oldest);
			if (oldUrl !== undefined) URL.revokeObjectURL(oldUrl);
		}
	}

	async function loadAttachmentUrl(
		key: string,
		url: string,
		mimeType: string,
		read: (path: string) => Promise<Response>,
	): Promise<string> {
		const cached = blobCache.get(key);
		if (cached !== undefined) {
			rememberBlobUrl(key, cached);
			return cached;
		}
		const pending = inFlight.get(key);
		if (pending !== undefined) return pending;
		const promise = (async () => {
			const response = await read(url);
			const bytes = await response.arrayBuffer();
			const objectUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
			rememberBlobUrl(key, objectUrl);
			return objectUrl;
		})();
		inFlight.set(key, promise);
		try {
			return await promise;
		} finally {
			if (inFlight.get(key) === promise) inFlight.delete(key);
		}
	}
</script>

<script lang="ts">
	import { untrack } from 'svelte';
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
	let resolved = $state<Record<string, { src?: string; status: 'loading' | 'ready' | 'failed' }>>({});

	$effect(() => {
		const reader = getReader?.();
		const list = images;
		let cancelled = false;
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
			if (current === undefined) {
				resolved = { ...untrack(() => resolved), [cacheKey]: { status: 'loading' } };
			}
			void loadAttachmentUrl(cacheKey, image.url, image.mimeType, (path) => reader.read(path)).then(
				(src) => {
					if (cancelled) return;
					resolved = { ...untrack(() => resolved), [cacheKey]: { src, status: 'ready' } };
				},
				() => {
					if (cancelled) return;
					resolved = { ...untrack(() => resolved), [cacheKey]: { status: 'failed' } };
				},
			);
		}
		return () => {
			cancelled = true;
		};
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
