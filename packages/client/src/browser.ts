/**
 * Watching one tab of the shared browser through the client. The handle outlives the socket: after a dropped
 * connection, or a Chromium restart on the backend, it watches the same tab again by itself. The consumer draws each
 * picture and returns (or resolves) when it has drawn it; that is the ack the server paces on.
 */
import { type BrowserWatchStateEvent, type BrowserPicture, type BrowserWatchEndedEvent } from "@kemiri/protocol";
import { ClientError, errorMessage } from "./errors.ts";

export type BrowserWatchStatus = "attaching" | "watching" | "reconnecting" | "ended" | "failed" | "stopped";

export type BrowserWatchState = {
	status: BrowserWatchStatus;
	stream?: BrowserWatchStateEvent;
	/** The page's size in CSS pixels, once known. */
	width?: number;
	height?: number;
	error?: string;
	/** Why it ended, when status is `ended`. */
	endedReason?: BrowserWatchEndedEvent["reason"];
};

export type BrowserWatchOptions = {
	/** The widest picture the viewer shows; the server scales to it. */
	maxWidth?: number;
	/** Draw a picture. Return a promise to hold the ack until it is drawn. */
	onPicture: (picture: BrowserPicture) => void | Promise<void>;
};

export type BrowserWatchHostApi = {
	isReady(): boolean;
	subscribe(listener: (ready: boolean) => void): () => void;
	watch(tabId: number, maxWidth: number | undefined): Promise<{ width: number; height: number }>;
	unwatch(tabId: number): Promise<void>;
	sendAck(tabId: number, seq: number): boolean;
	release(watch: BrowserWatch): void;
};

const FINAL = new Set(["unknown_request", "bad_request", "not_found", "permission_denied", "auth_required", "auth_invalid", "auth_revoked"]);
const RETRY_MS = [500, 1_000, 2_000, 4_000, 8_000];

export class BrowserWatch {
	readonly #host: BrowserWatchHostApi;
	// Sequences start over on a new socket. Even a high sequence from a previous
	// connection is invalid by the time its async decode completes.
	#received = new WeakSet<BrowserPicture>();
	readonly #listeners = new Set<(state: BrowserWatchState) => void>();
	#state: BrowserWatchState = { status: "attaching" };
	#unsubscribe: (() => void) | undefined;
	#watching = false;
	#attaching = false;
	#stopped = false;
	#retry = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;

	readonly tabId: number;
	readonly options: BrowserWatchOptions;

	constructor(host: BrowserWatchHostApi, tabId: number, options: BrowserWatchOptions) {
		this.#host = host;
		this.tabId = tabId;
		this.options = options;
	}

	get state(): BrowserWatchState { return this.#state; }
	onState(listener: (state: BrowserWatchState) => void): () => void { this.#listeners.add(listener); return () => this.#listeners.delete(listener); }

	/** @internal */
	start(): void {
		this.#unsubscribe = this.#host.subscribe(ready => {
			if (this.#stopped) return;
			if (ready && !this.#watching) { this.#clear(); this.#retry = 0; void this.#attach(); }
			else if (!ready && (this.#watching || this.#attaching)) { this.#watching = false; this.#set({ ...this.#state, status: "reconnecting" }); }
		});
	}

	/** Watch again after the server said the stream ended for a reason that may pass (Chromium restarted). */
	#scheduleRetry(): void {
		if (this.#stopped || this.#timer !== undefined) return;
		const delay = RETRY_MS[Math.min(this.#retry++, RETRY_MS.length - 1)]!;
		this.#timer = setTimeout(() => { this.#timer = undefined; if (!this.#stopped && this.#host.isReady()) void this.#attach(); }, delay);
	}

	async #attach(): Promise<void> {
		if (this.#attaching || this.#stopped) return;
		this.#attaching = true;
		try {
			const response = await this.#host.watch(this.tabId, this.options.maxWidth);
			if (this.#stopped) return;
			this.#watching = true;
			this.#retry = 0;
			this.#set({ stream: this.#state.stream, status: "watching", width: response.width, height: response.height });
		} catch (error) {
			if (this.#stopped) return;
			const code = error instanceof ClientError ? error.code : undefined;
			if (code !== undefined && FINAL.has(code)) {
				this.#set({ status: "failed", error: errorMessage(error) });
			} else {
				// A tab that is not open yet (Chromium is starting again) or a socket that dropped: try again.
				this.#set({ status: "reconnecting", error: errorMessage(error) });
				this.#scheduleRetry();
			}
		} finally { this.#attaching = false; }
	}

	/** @internal */
	receiveState(stream: BrowserWatchStateEvent): void {
		if (this.#stopped) return;
		this.#set({ ...this.#state, stream });
	}

	/** Recheck just before painting, including after an asynchronous decode. */
	isCurrent(picture: BrowserPicture): boolean {
		const { stream, status } = this.#state;
		return this.#received.has(picture) && !this.#stopped && status !== "reconnecting" && picture.tabId === this.tabId && (!stream ||
			stream.state !== "private" && picture.seq >= stream.firstSeq);
	}

	/** @internal */
	receive(picture: BrowserPicture): void {
		this.#received.add(picture);
		if (!this.isCurrent(picture)) return;
		const drawn = (): void => { if (this.isCurrent(picture)) this.#host.sendAck(picture.tabId, picture.seq); };
		try {
			const result = this.options.onPicture(picture);
			if (result && typeof (result as Promise<void>).then === "function") void (result as Promise<void>).then(drawn, drawn); else drawn();
		} catch { drawn(); }
	}

	/** @internal */
	receiveEnded(event: BrowserWatchEndedEvent): void {
		if (this.#stopped) return;
		this.#watching = false;
		if (event.reason === "restarted") { this.#set({ ...this.#state, status: "reconnecting" }); this.#scheduleRetry(); return; }
		this.#set({ status: "ended", endedReason: event.reason });
		this.#finish();
	}

	/** Stop watching. */
	async stop(): Promise<void> {
		if (this.#stopped) return;
		this.#stopped = true;
		this.#clear();
		this.#unsubscribe?.();
		this.#set({ ...this.#state, status: "stopped" });
		this.#host.release(this);
		// Send before a replacement watch can start. A late unwatch would stop the replacement.
		if (this.#watching || this.#attaching) await this.#host.unwatch(this.tabId).catch(() => undefined);
		this.#watching = false;
	}

	#finish(): void { this.#stopped = true; this.#clear(); this.#unsubscribe?.(); this.#host.release(this); }
	#clear(): void { if (this.#timer !== undefined) clearTimeout(this.#timer); this.#timer = undefined; }
	#set(state: BrowserWatchState): void {
		if (state.status === "reconnecting") { this.#received = new WeakSet(); delete state.stream; }
		this.#state = state;
		for (const listener of this.#listeners) { try { listener(state); } catch { /* A consumer's listener must not break the stream. */ } }
	}
}
