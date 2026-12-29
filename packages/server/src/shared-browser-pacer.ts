/**
 * Pacing and quality for one viewer of one tab.
 *
 * Pictures are sent while fewer than `window` are unacknowledged (and fewer than `windowBytes` are in flight, except
 * that one is always allowed). A picture that arrives while the window is full replaces the one that was waiting, so a
 * slow viewer never makes the server queue. The pacer measures how fast acks come back and moves along a ladder of
 * quality and frame-rate steps: down when pictures keep being held back and the link is the cause, up again after
 * a calm stretch. Nothing here sends anything, and a still page produces no pictures at all.
 */
import { BROWSER_PICTURE_WINDOW, BROWSER_WINDOW_BYTES } from "@kemiri/protocol";

export type StreamTier = { quality: number; maxFps: number; maxWidth: number };

/** From sharpest to lightest. The first step is where a viewer starts. */
export const STREAM_TIERS: readonly StreamTier[] = [
	{ quality: 70, maxFps: 30, maxWidth: 1024 },
	{ quality: 55, maxFps: 24, maxWidth: 1024 },
	{ quality: 45, maxFps: 16, maxWidth: 896 },
	{ quality: 35, maxFps: 10, maxWidth: 768 },
	{ quality: 25, maxFps: 6, maxWidth: 640 },
];

const EVALUATE_EVERY_MS = 1_000;
const DOWN_AFTER_WINDOWS = 2;
const UP_AFTER_WINDOWS = 6;
/**
 * What a picture waits in the pipe, in ms: the bytes in flight divided by the rate the acks show. Above `TOO_LONG` the
 * picture the owner sees is old, so quality and rate step down. Below `CALM` for a while there is room to step up again
 * (a sharper step costs about a third more bytes, which stays under `TOO_LONG`).
 */
const TOO_LONG_MS = 250;
const CALM_MS = 100;

export type PacerStats = {
	tier: number;
	quality: number;
	maxFps: number;
	/** Delivered bytes per second over the last few seconds, from acks. */
	throughputBytesPerSecond: number;
	/** Round trip from sending a picture to its ack, in ms. */
	roundTripMedianMs: number;
	roundTripP95Ms: number;
	sent: number;
	held: number;
	bytes: number;
};

const percentile = (values: number[], fraction: number): number => {
	if (values.length === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))]!;
};

export class FramePacer {
	readonly #window: number;
	readonly #windowBytes: number;
	readonly #now: () => number;
	readonly #inFlight = new Map<number, { bytes: number; sentAt: number }>();
	#bytesInFlight = 0;
	#tier = 0;
	#fast = false;
	#quickAcks = 0;
	#slowAcks = 0;
	#lastSentAt = -Infinity;
	#windowStart: number;
	#windowHeld = 0;
	#windowSent = 0;
	#windowSentBytes = 0;
	#windowSentBytesAverage = 100_000;
	#windowAckedBytes = 0;
	#windowRoundTrips: number[] = [];
	#slowWindows = 0;
	#windowInFlightSum = 0;
	/** Time in the window with at least one picture in flight: the rate is read over this, not over the whole window. */
	#windowBusyMs = 0;
	#lastEventAt: number;
	#calmWindows = 0;
	readonly #recent: { at: number; bytes: number }[] = [];
	readonly #roundTrips: number[] = [];
	#totals = { sent: 0, held: 0, bytes: 0 };

	constructor(options: { window?: number; windowBytes?: number; now?: () => number; startTier?: number } = {}) {
		this.#window = options.window ?? BROWSER_PICTURE_WINDOW;
		this.#windowBytes = options.windowBytes ?? BROWSER_WINDOW_BYTES;
		this.#now = options.now ?? Date.now;
		this.#tier = Math.min(STREAM_TIERS.length - 1, Math.max(0, options.startTier ?? 0));
		this.#windowStart = this.#now();
		this.#lastEventAt = this.#windowStart;
	}

	get tier(): StreamTier {
		const tier = STREAM_TIERS[this.#tier]!;
		return this.#fast && this.#tier === 0 ? { ...tier, maxFps: 60 } : tier;
	}
	get tierIndex(): number { return this.#tier; }
	get inFlight(): number { return this.#inFlight.size; }

	/** Whether the window has room for another picture. One is always allowed when nothing is in flight. */
	canSend(): boolean {
		if (this.#inFlight.size === 0) return true;
		return this.#inFlight.size < this.#window && this.#bytesInFlight < this.#windowBytes;
	}

	/** Milliseconds to wait before the frame-rate cap allows the next picture. */
	waitMs(): number {
		// Do not defer a 60 Hz frame another tick just because it arrived a little early.
		const fps = this.tier.maxFps;
		const delay = this.#lastSentAt + 1000 / fps - this.#now();
		return fps === 60 && delay <= 3 ? 0 : Math.max(0, delay);
	}

	/** A picture was ready but could not be sent (window full or rate cap): the viewer is the bottleneck. */
	held(): void { this.#windowHeld++; this.#totals.held++; }

	#account(now: number): void {
		if (this.#inFlight.size > 0) this.#windowBusyMs += now - this.#lastEventAt;
		this.#lastEventAt = now;
	}

	sent(seq: number, bytes: number): void {
		const now = this.#now();
		this.#account(now);
		this.#inFlight.set(seq, { bytes, sentAt: now });
		this.#bytesInFlight += bytes;
		this.#lastSentAt = now;
		this.#windowSent++;
		this.#windowSentBytes += bytes;
		this.#windowInFlightSum += this.#bytesInFlight;
		this.#totals.sent++;
		this.#totals.bytes += bytes;
	}

	/** An ack arrived. Returns the round trip in ms, or undefined for an unknown sequence number. */
	acked(seq: number): number | undefined {
		const entry = this.#inFlight.get(seq);
		if (!entry) return undefined;
		const now = this.#now();
		this.#account(now);
		this.#inFlight.delete(seq);
		this.#bytesInFlight -= entry.bytes;
		const roundTrip = now - entry.sentAt;
		// Three pictures cover 50 ms at 60 Hz. Start conservatively and leave
		// headroom for jitter. A mobile round trip cannot fill that rate.
		this.#quickAcks = roundTrip < 45 ? this.#quickAcks + 1 : 0;
		this.#slowAcks = roundTrip >= 60 ? this.#slowAcks + 1 : 0;
		if (this.#quickAcks >= 3) this.#fast = true;
		if (this.#slowAcks >= 2) this.#fast = false;
		this.#windowAckedBytes += entry.bytes;
		this.#windowRoundTrips.push(roundTrip);
		this.#roundTrips.push(roundTrip);
		if (this.#roundTrips.length > 200) this.#roundTrips.shift();
		this.#recent.push({ at: now, bytes: entry.bytes });
		while (this.#recent.length > 0 && now - this.#recent[0]!.at > 3_000) this.#recent.shift();
		return roundTrip;
	}

	/** Forget everything in flight, for example after a reconnect. */
	reset(): void { this.#fast = false; this.#quickAcks = this.#slowAcks = 0; this.#inFlight.clear(); this.#bytesInFlight = 0; }

	/**
	 * Judge the last second. Returns the new tier when it changed. Call about once a second; calls closer together do
	 * nothing.
	 */
	evaluate(): StreamTier | undefined {
		const now = this.#now();
		if (now - this.#windowStart < EVALUATE_EVERY_MS) return undefined;
		this.#account(now);
		const sent = this.#windowSent;
		const delivered = this.#windowAckedBytes * 1000 / Math.max(1, this.#windowBusyMs);
		const averageBytes = sent > 0 ? this.#windowSentBytes / sent : this.#windowSentBytesAverage;
		const inFlight = sent > 0 ? this.#windowInFlightSum / sent : 0;
		this.#windowSentBytesAverage = averageBytes;
		this.#windowStart = now;
		this.#windowHeld = 0; this.#windowSent = 0; this.#windowSentBytes = 0; this.#windowAckedBytes = 0; this.#windowRoundTrips = []; this.#windowInFlightSum = 0; this.#windowBusyMs = 0;
		// A still page sends nothing, so there is nothing to judge.
		if (sent === 0) return undefined;
		// Nothing came back in the whole window, or the pipe holds more than the viewer can drain in `TOO_LONG_MS`.
		const waitMs = delivered > 0 ? inFlight / delivered * 1000 : Infinity;
		if (waitMs > TOO_LONG_MS) { this.#slowWindows++; this.#calmWindows = 0; }
		else if (waitMs < CALM_MS) { this.#calmWindows++; this.#slowWindows = 0; }
		else { this.#slowWindows = 0; this.#calmWindows = 0; }
		if (this.#slowWindows >= DOWN_AFTER_WINDOWS && this.#tier < STREAM_TIERS.length - 1) {
			// The acks say how many pictures a second the link carries at this size. Far below the cap: skip a step.
			const carried = delivered / Math.max(1, averageBytes);
			this.#tier = Math.min(STREAM_TIERS.length - 1, this.#tier + (carried < this.tier.maxFps * 0.25 ? 2 : 1));
			this.#slowWindows = 0;
			return this.tier;
		}
		if (this.#calmWindows >= UP_AFTER_WINDOWS && this.#tier > 0) { this.#tier--; this.#calmWindows = 0; return this.tier; }
		return undefined;
	}

	stats(): PacerStats {
		const now = this.#now();
		const recent = this.#recent.filter(entry => now - entry.at <= 3_000);
		const span = recent.length > 1 ? Math.max(1, recent[recent.length - 1]!.at - recent[0]!.at) / 1000 : 0;
		const bytes = recent.slice(1).reduce((sum, entry) => sum + entry.bytes, 0);
		return {
			tier: this.#tier, quality: this.tier.quality, maxFps: this.tier.maxFps,
			throughputBytesPerSecond: span > 0 ? Math.round(bytes / span) : 0,
			roundTripMedianMs: Math.round(percentile(this.#roundTrips, 0.5)),
			roundTripP95Ms: Math.round(percentile(this.#roundTrips, 0.95)),
			...this.#totals,
		};
	}
}
