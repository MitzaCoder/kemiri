/** Bounded in-memory blob URL cache for authenticated attachment images so scrolling never re-fetches. */
const MAX_CACHED_IMAGES = 64;
export const blobCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string>>();

export type ImageEntry = { src?: string; status: 'loading' | 'ready' | 'failed' };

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

/** Keys are `<computer>:/attachments/<project>/…`. */
export function forgetAttachmentImages(backendId: string, gone: (projectId: string) => boolean): void {
	const prefix = `${backendId}:/attachments/`;
	for (const [key, url] of blobCache) {
		if (!key.startsWith(prefix) || !gone(key.slice(prefix.length).split('/')[0]!)) continue;
		blobCache.delete(key);
		URL.revokeObjectURL(url);
	}
}

export async function loadAttachmentUrl(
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

/**
 * Start one load for an image the component has not tried yet. The transcript is rebuilt on every streamed token,
 * so the same list is offered again and again: an image that is loading or has failed is left alone until the
 * component is created again.
 */
export function loadImageOnce(
	current: ImageEntry | undefined,
	key: string,
	url: string,
	mimeType: string,
	read: (path: string) => Promise<Response>,
): Promise<string> | undefined {
	if (current?.status === 'loading' || current?.status === 'failed') return undefined;
	return loadAttachmentUrl(key, url, mimeType, read);
}
