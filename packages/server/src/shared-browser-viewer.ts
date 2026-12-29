/**
 * One client watching one tab. It owns its own DevTools session on the tab, so its picture size, quality and rate do not
 * affect anyone else, and it paces itself with a `FramePacer`: a window of unacknowledged pictures, the newest picture
 * replacing one that is waiting, quality and frame rate adapted to what the acks show.
 */
import { encodeBrowserPicture } from "@kemiri/protocol";
import type { CdpConnection, CdpEvent } from "./shared-browser-cdp.ts";
import { FramePacer, type PacerStats, type StreamTier } from "./shared-browser-pacer.ts";

type Waiting = { jpeg: Uint8Array; width: number; height: number; capturedAt: number; chromiumAck?: number };

export class TabViewer {
	readonly pacer: FramePacer;
	readonly #sequence: { last: number };
	#lastCast?: { hash: bigint; width: number; height: number };
	#sessionId: string | undefined;
	#waiting: Waiting | undefined;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#evaluate: ReturnType<typeof setInterval> | undefined;
	#closed = false;
	#paused = false;
	#stillTimer?: ReturnType<typeof setTimeout>;
	#revision = 0;
	#needsStill = false;
	#wrongSize?: ReturnType<typeof setTimeout>;
	#off: (() => void) | undefined;
	#maxWidth: number;
	#size = { width: 0, height: 0 };

	constructor(readonly options: {
		tabId: number;
		cdp: CdpConnection;
		targetId: string;
		maxWidth: number;
		/** The page's size in CSS pixels. Every picture carries it, whatever size the picture is, and input coordinates are in these units. */
		pageSize: () => { width: number; height: number };
		/** Send one binary frame; false when the socket is gone. */
		send: (frame: Uint8Array) => boolean;
		pacer?: FramePacer;
		sequence?: { last: number };
		onDrawn?: () => void;
		onStale?: () => void;
		onEnded?: () => void;
		captureStill?: (scale: number, current: () => boolean) => Promise<Uint8Array | undefined>;
		onWrongSize?: (width: number, height: number) => Promise<void>;
	}) {
		this.#sequence = options.sequence ?? { last: 0 };
		this.pacer = options.pacer ?? new FramePacer();
		this.#maxWidth = options.maxWidth;
	}

	get size(): { width: number; height: number } { return this.#size; }

	async start(): Promise<void> {
		const { cdp, targetId } = this.options;
		const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
		if (this.#closed) { await cdp.send("Target.detachFromTarget", { sessionId }).catch(() => undefined); return; }
		this.#sessionId = sessionId;
		this.#off = cdp.on(event => this.#event(event));
		await cdp.send("Page.enable", {}, sessionId);
		// A tab that is not in front draws nothing; the host already keeps agent tabs live, and this session joins that.
		await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId).catch(() => undefined);
		await this.#startScreencast();
		if (!this.#closed) this.#evaluate = setInterval(() => this.#judge(), 500);
	}

	async pauseCapture(): Promise<void> {
		if (this.#closed || !this.#sessionId) return;
		this.#paused = true;
		await this.options.cdp.send("Page.stopScreencast", {}, this.#sessionId).catch(() => undefined);
	}

	async resumeCapture(): Promise<void> {
		if (!this.#paused) return;
		this.#paused = false;
		await this.#startScreencast();
	}

	async #startScreencast(): Promise<void> {
		if (this.#closed || this.#paused || !this.#sessionId) return;
		const tier = this.pacer.tier;
		const maxWidth = Math.min(this.#maxWidth, tier.maxWidth);
		await this.options.cdp.send("Page.startScreencast", { format: "jpeg", quality: tier.quality, maxWidth, maxHeight: 4000, everyNthFrame: 1 }, this.#sessionId).catch(() => this.options.onStale?.());
	}

	async #retune(_tier: StreamTier): Promise<void> {
		if (this.#closed || !this.#sessionId) return;
		await this.options.cdp.send("Page.stopScreencast", {}, this.#sessionId).catch(() => undefined);
		await this.#startScreencast();
	}

	#judge(): void {
		const tier = this.pacer.evaluate();
		if (tier) void this.#retune(tier);
	}

	#event(event: CdpEvent): void {
		if (this.#closed) return;
		if (event.method === "Target.detachedFromTarget" && event.params.sessionId === this.#sessionId) { this.options.onStale?.(); return; }
		if (event.sessionId !== this.#sessionId || event.method !== "Page.screencastFrame") return;
		const { data, sessionId: ackId } = event.params as { data: string; sessionId: number };
		// captureScreenshot temporarily changes the compositor to the clip size, then emits
		// the original frame again. Neither is a page change. Relaying them would replace
		// the sharp overlay and make the phone ask for another screenshot forever.
		const { width, height } = this.options.pageSize();
		const { deviceWidth, deviceHeight } = event.params.metadata;
		// Wait out transient clips. A still page may send only one bad frame.
		if (deviceWidth === width && deviceHeight === height) {
			clearTimeout(this.#wrongSize);
			this.#wrongSize = undefined;
		} else this.#wrongSize ??= setTimeout(async () => {
			await this.options.onWrongSize?.(deviceWidth, deviceHeight);
			// The restored viewport may be still. Restart the cast to request its first frame again.
			if (this.#wrongSize) {
				this.#lastCast = undefined;
				await this.#retune(this.pacer.tier);
				if (this.#wrongSize && !this.#closed) this.#wrongSize = setTimeout(() => this.options.onStale?.(), 1000);
			}
		}, 500);
		const hash = Bun.hash(data);
		if (deviceWidth !== width || deviceHeight !== height ||
			(this.#lastCast?.hash === hash && this.#lastCast.width === width && this.#lastCast.height === height)) {
			void this.options.cdp.send("Page.screencastFrameAck", { sessionId: ackId }, this.#sessionId).catch(() => undefined);
			return;
		}
		this.#lastCast = { hash, width, height };
		this.#needsStill = true;
		this.activity();
		this.#offer({
			jpeg: Uint8Array.from(Buffer.from(data, "base64")),
			width, height,
			capturedAt: Date.now(), chromiumAck: ackId,
		});
	}

	navigated(): void {
		clearTimeout(this.#stillTimer);
		this.#revision++;
		this.#needsStill = false;
		this.#lastCast = undefined;
	}

	/** Only a quiet page gets a second, high-density picture. A live frame always wins. */
	activity(): void {
		clearTimeout(this.#stillTimer);
		const revision = ++this.#revision;
		const cast = this.#lastCast;
		const capture = this.options.captureStill;
		if (this.#closed || !this.#needsStill || !capture || !cast) return;
		const { width, height } = cast;
		const scale = Math.min(this.#maxWidth / width, 3, Math.sqrt(12_000_000 / (width * height)));
		if (scale * width <= Math.min(width, this.pacer.tier.maxWidth)) return;
		const current = () => !this.#closed && this.#revision === revision && this.options.pageSize().width === width && this.options.pageSize().height === height;
		this.#stillTimer = setTimeout(async () => {
			if (!current() || this.#waiting || this.pacer.inFlight) return;
			const capturedAt = Date.now();
			const jpeg = await capture(scale, current).catch(() => undefined);
			if (jpeg && current()) {
				this.#needsStill = false;
				this.#offer({ jpeg, width, height, capturedAt });
			}
		}, 550);
	}

	/** A picture is ready. Send it now when the window and the rate cap allow, otherwise keep only the newest. */
	#offer(picture: Waiting): void {
		// A picture arrives while the window is full: the viewer, not the page, is the limit.
		if (!this.pacer.canSend()) this.pacer.held();
		if (this.#waiting) this.#ackChromium(this.#waiting); // Replaced: Chromium is acknowledged so it keeps coalescing.
		this.#waiting = picture;
		this.#flush();
	}

	#ackChromium(picture: Waiting): void {
		if (picture.chromiumAck === undefined || !this.#sessionId) return;
		void this.options.cdp.send("Page.screencastFrameAck", { sessionId: picture.chromiumAck }, this.#sessionId).catch(() => undefined);
		delete picture.chromiumAck;
	}

	#flush(): void {
		const picture = this.#waiting;
		if (!picture || this.#closed) return;
		if (!this.pacer.canSend()) return; // an ack will call flush again
		const wait = this.pacer.waitMs();
		if (wait > 0) {
			if (this.#timer === undefined) { this.#timer = setTimeout(() => { this.#timer = undefined; this.#flush(); }, wait); }
			return;
		}
		this.#waiting = undefined;
		const seq = ++this.#sequence.last;
		const frame = encodeBrowserPicture({ tabId: this.options.tabId, seq, capturedAt: picture.capturedAt, width: picture.width, height: picture.height, jpeg: picture.jpeg });
		if (picture.width > 0) this.#size = { width: picture.width, height: picture.height };
		if (!this.options.send(frame)) { this.close(); this.options.onEnded?.(); return; }
		this.pacer.sent(seq, frame.length);
		this.#ackChromium(picture);
	}

	/** The client drew picture `seq`. */
	ack(seq: number): void {
		if (!this.#closed && this.pacer.acked(seq) !== undefined) { this.options.onDrawn?.(); this.#flush(); }
	}

	stats(): PacerStats { return this.pacer.stats(); }

	close(): void {
		if (this.#closed) return;
		this.#closed = true;
		clearTimeout(this.#timer);
		clearTimeout(this.#stillTimer);
		clearInterval(this.#evaluate);
		clearTimeout(this.#wrongSize);
		this.#off?.();
		const sessionId = this.#sessionId;
		if (sessionId && !this.options.cdp.closed) {
			void this.options.cdp.send("Page.stopScreencast", {}, sessionId).catch(() => undefined);
			void this.options.cdp.send("Target.detachFromTarget", { sessionId }).catch(() => undefined);
		}
	}
}
