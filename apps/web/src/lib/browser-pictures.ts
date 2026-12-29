import type { BrowserWatch, BrowserWatchOptions, HarnessClient } from '@kemiri/client';
import type { BrowserPicture } from '@kemiri/protocol';

type Draw = BrowserWatchOptions['onPicture'];

/** A connection has one picture sequence per tab. The panel and cards share its ack. */
export class BrowserPictures {
	readonly #streams = new Map<number, { watch: BrowserWatch; views: Set<Draw>; latest?: BrowserPicture }>();
	constructor(private client: Pick<HarnessClient, 'watchBrowserTab'>) {}

	join(tabId: number, draw: Draw) {
		let stream = this.#streams.get(tabId);
		if (!stream) {
			const views = new Set<Draw>();
			const watch = this.client.watchBrowserTab(tabId, {
				// Use the panel's maximum even when a card opens first. Resizing is local.
				maxWidth: typeof window === 'undefined' ? 1024 : Math.min(3840, Math.max(160, Math.ceil(window.innerWidth * window.devicePixelRatio))),
				onPicture: async picture => {
					stream!.latest = picture;
					await Promise.allSettled([...views].map(async view => view(picture)));
				}
			});
			stream = { watch, views };
			watch.onState(state => { if (state.status !== 'watching' || state.stream?.state === 'starting' || state.stream?.state === 'private') delete stream!.latest; });
			this.#streams.set(tabId, stream);
		}
		const shared = stream;
		shared.views.add(draw);
		// A still page won't send another frame just because the panel opened.
		if (shared.latest) void Promise.resolve(draw(shared.latest)).catch(() => undefined);
		return {
			watch: shared.watch,
			leave: () => {
				if (!shared.views.delete(draw) || shared.views.size) return;
				this.#streams.delete(tabId);
				void shared.watch.stop();
			}
		};
	}
}
