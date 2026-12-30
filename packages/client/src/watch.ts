/**
 * A live conversation view: the initial window from `conversation.watch`, every following Chord op applied with
 * `applyImmutable`, older entries paged in on demand, and the whole thing reattached with `from` after a reconnect.
 */
import { applyImmutable } from "@earendil-works/chord/delta";
import type { Op } from "@earendil-works/chord/delta";
import type {
	ChordOp,
	ConversationPageResponse,
	ConversationView,
	ConversationWatchResponse,
	EntryRecord,
	WatchEndReason,
} from "@kemiri/protocol";
import { backoffDelay, canRetry, type BackoffOptions } from "./backoff.ts";
import { ClientError, errorMessage } from "./errors.ts";

/** `resuming`: paused, or continued and waiting for what came meanwhile. The kept transcript is still shown. */
export type WatchStatus = "connecting" | "live" | "resuming" | "reconnecting" | "ended" | "stopped";

/** Default cap on entries kept in memory during live growth; older entries can be paged back in on demand. */
export const DEFAULT_MAX_WATCH_ENTRIES = 500;

export type ConversationWatchOptions = {
	/** Window floor requested from the server. Defaults to the server's 50. */
	min?: number;
	/** Window ceiling requested from the server. Defaults to twice `min`. */
	max?: number;
	/** Maximum entries retained in memory during live growth. Defaults to 500 (or `max` if larger). */
	maxEntries?: number;
	/** Page size for "load earlier". Default 50. */
	earlierPageSize?: number;
	/** Backoff for reattaching after a drop or a failed watch. */
	retry?: BackoffOptions;
};

export type ClientConnectionStatus = "idle" | "connecting" | "ready" | "reconnecting" | "closed";

/** The slice of client state a watch needs, without importing the client class. */
export type WatchClientState = {
	status: ClientConnectionStatus;
	attempt: number;
	error?: string;
};

/** What a watch needs from its client. Implemented by `HarnessClient`. */
export type WatchHost = {
	readonly projectId: string;
	/** Set for a worker's conversation; absent for the coordinator's. */
	readonly workerId?: string;
	/** Set for a background thread's conversation (or a worker of one); absent for main. */
	readonly threadId?: string;
	state(): WatchClientState;
	subscribe(listener: (state: WatchClientState) => void): () => void;
	startWatch(projectId: string, from: number | undefined, options: ConversationWatchOptions): Promise<ConversationWatchResponse>;
	pageEarlier(
		projectId: string,
		options: { limit: number; before?: number; cursor?: Record<string, unknown> },
	): Promise<ConversationPageResponse>;
	unwatch(watchId: string): void;
	remove(watch: ConversationWatch): void;
};

export class ConversationWatch {
	readonly projectId: string;
	/** The worker whose conversation this watches; undefined for the coordinator's. */
	readonly workerId: string | undefined;
	/** The background thread this watches in; undefined for main. */
	readonly threadId: string | undefined;

	readonly #host: WatchHost;
	readonly #options: ConversationWatchOptions;
	readonly #maxEntries: number;
	readonly #listeners = new Set<(watch: ConversationWatch) => void>();
	#unsubscribeClient: (() => void) | undefined;
	#serverWatchId: string | undefined;
	#view: ConversationView | undefined;
	#entries: EntryRecord[] = [];
	#status: WatchStatus = "connecting";
	#error: string | undefined;
	#stopped = false;
	#paused = false;
	#attaching = false;
	#retryAttempt = 0;
	#retryTimer: ReturnType<typeof setTimeout> | undefined;
	#initializedEarlier = false;
	#hasMore = false;
	#loadingEarlier = false;
	#earlierError: string | undefined;
	#earlierCursor: Record<string, unknown> | undefined;
	/** Counts how often the entries were started afresh; an older page asked before that no longer joins them. */
	#restarts = 0;

	constructor(host: WatchHost, options: ConversationWatchOptions = {}) {
		this.#host = host;
		this.projectId = host.projectId;
		this.workerId = host.workerId;
		this.threadId = host.threadId;
		this.#options = options;
		this.#maxEntries = resolveMaxEntries(options);
		this.#unsubscribeClient = host.subscribe((state) => this.#onClientState(state));
		void this.#attach();
	}

	get view(): ConversationView | undefined {
		return this.#view;
	}

	/** Retained entries, oldest first: the live window (bounded during live growth) plus anything paged in. */
	get entries(): readonly EntryRecord[] {
		return this.#entries;
	}

	/** Entry just before the oldest entry the server window knows about. */
	get before(): number | null | undefined {
		return this.#view?.before;
	}

	get status(): WatchStatus {
		return this.#status;
	}

	get error(): string | undefined {
		return this.#error;
	}

	/** A page failure, separate from live-watch errors; retained until the reader retries. */
	get earlierError(): string | undefined {
		return this.#earlierError;
	}

	get loadingEarlier(): boolean {
		return this.#loadingEarlier;
	}

	get canLoadEarlier(): boolean {
		return this.#hasMore && !this.#loadingEarlier && !this.#stopped;
	}

	subscribe(listener: (watch: ConversationWatch) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	/** Keep the reading anchor when live updates arrive during history navigation. */
	retainHistory = false;

	/** Fetch one page older than the oldest entry known, and merge it in. */
	async loadEarlier(limit = this.#options.earlierPageSize ?? 50): Promise<boolean> {
		if (this.#stopped || this.#loadingEarlier || !this.#hasMore) return false;
		this.#loadingEarlier = true;
		this.#earlierError = undefined;
		this.#emit();
		try {
			const earliest = this.#entries[0]?.id;
			const restarts = this.#restarts;
			const response = await this.#host.pageEarlier(this.projectId, {
				limit,
				...(this.#earlierCursor === undefined ? {} : { cursor: this.#earlierCursor }),
				...(this.#earlierCursor === undefined && earliest !== undefined ? { before: earliest } : {}),
			});
			if (restarts !== this.#restarts) return false;
			this.#merge(response.entries, false);
			this.#earlierCursor = response.next;
			this.#hasMore = response.next !== undefined && response.entries.length > 0;
			return response.entries.length > 0;
		} catch (error) {
			this.#earlierError = errorMessage(error);
			this.#earlierCursor = undefined;
			return false;
		} finally {
			this.#loadingEarlier = false;
			this.#emit();
		}
	}

	/** Release the server-side watch but keep the transcript, so a hidden chat uses no data until `resume`. */
	pause(): void {
		if (this.#stopped || this.#paused) return;
		this.#paused = true;
		this.#clearRetry();
		const watchId = this.#serverWatchId;
		this.#serverWatchId = undefined;
		if (watchId !== undefined) this.#host.unwatch(watchId);
		if (this.#view !== undefined && this.#status !== "ended") this.#status = "resuming";
		this.#emit();
	}

	/** Continue after `pause`: the kept transcript stays and only what came after its last entry is asked for. */
	resume(): void {
		if (this.#stopped || !this.#paused) return;
		this.#paused = false;
		if (this.#status === "ended") return;
		this.#retryAttempt = 0;
		if (this.#host.state().status === "ready") {
			void this.#attach();
			return;
		}
		if (this.#view !== undefined) this.#status = "reconnecting";
		this.#emit();
	}

	/** Stop watching and release the server-side watch. */
	stop(): void {
		if (this.#stopped) return;
		this.#stopped = true;
		this.#status = "stopped";
		this.#clearRetry();
		this.#unsubscribeClient?.();
		this.#unsubscribeClient = undefined;
		this.#host.remove(this);
		const watchId = this.#serverWatchId;
		this.#serverWatchId = undefined;
		if (watchId !== undefined) this.#host.unwatch(watchId);
		this.#emit();
	}

	/** Whether a server watch ID is the one this view is currently attached to. */
	matchesServerWatch(watchId: string): boolean {
		return this.#serverWatchId === watchId;
	}

	/** Called by the client when a `conversation.view` event names this watch. */
	applyOps(ops: readonly ChordOp[]): void {
		if (this.#view === undefined) return;
		try {
			const previousEntries = this.#view.entries;
			this.#view = applyImmutable(this.#view as never, ops as unknown as Op[]) as unknown as ConversationView;
			// Streaming tokens only touch `docs`; skip merging when `applyImmutable` kept `entries` intact.
			if (this.#view.entries !== previousEntries) {
				this.#merge(this.#view.entries, !this.retainHistory);
			}
			this.#error = undefined;
			this.#emit();
		} catch (error) {
			this.#error = `Could not apply a view update: ${errorMessage(error)}`;
			this.#status = "reconnecting";
			const stale = this.#serverWatchId;
			this.#serverWatchId = undefined;
			if (stale !== undefined) this.#host.unwatch(stale);
			this.#emit();
			this.#scheduleRetry();
		}
	}

	/** Called by the client when the server ends this watch (for example its session closed). */
	handleEnded(watchId: string, reason: WatchEndReason, message?: string): void {
		if (watchId !== this.#serverWatchId) return;
		this.#serverWatchId = undefined;
		if (this.#stopped) return;
		this.#status = "reconnecting";
		this.#error = message ?? `The server ended this view (${reason})`;
		this.#emit();
		this.#scheduleRetry();
	}

	#onClientState(state: WatchClientState): void {
		if (this.#stopped || this.#paused) return;
		if (state.status === "ready") {
			if (this.#status !== "ended" && this.#serverWatchId === undefined) void this.#attach();
			return;
		}
		if (state.status === "reconnecting" || state.status === "closed") {
			this.#serverWatchId = undefined;
			this.#clearRetry();
			if (state.status === "closed") this.#retryAttempt = 0;
			if (this.#status === "live") {
				this.#status = "reconnecting";
				this.#emit();
			}
		}
	}

	async #attach(): Promise<void> {
		if (this.#stopped || this.#paused || this.#attaching || this.#serverWatchId !== undefined) return;
		if (this.#host.state().status === "closed") return;
		this.#attaching = true;
		let reattachWhenDone = false;
		if (this.#status !== "resuming") this.#status = this.#retryAttempt === 0 ? "connecting" : "reconnecting";
		this.#emit();
		const from = this.#resumeFrom();
		try {
			const response = await this.#host.startWatch(this.projectId, from, this.#options);
			if (this.#stopped || this.#paused) {
				this.#host.unwatch(response.watchId);
				return;
			}
			this.#serverWatchId = response.watchId;
			this.#view = response.view;
			// After a long absence the server answers with its newest entries instead of everything since `from`. Joining
			// those to the kept ones would hide the entries between them, so start again from the new window.
			const first = response.view.entries[0]?.id;
			if (from !== undefined && first !== undefined && first > from) {
				this.#entries = [];
				this.#initializedEarlier = false;
				this.#earlierError = undefined;
				this.#restarts += 1;
			}
			if (!this.#initializedEarlier) {
				this.#initializedEarlier = true;
				this.#hasMore = response.view.before !== undefined && response.view.before !== null;
			}
			this.#merge(response.view.entries, !this.retainHistory);
			this.#status = "live";
			this.#error = undefined;
			this.#retryAttempt = 0;
			this.#earlierCursor = undefined;
			this.#clearRetry();
			this.#emit();
		} catch (error) {
			if (this.#stopped || this.#paused) return;
			this.#serverWatchId = undefined;
			this.#error = errorMessage(error);
			if (isPermanent(error)) {
				this.#clearRetry();
				this.#status = "ended";
				this.#emit();
				return;
			}
			// A closed client must stay closed until an explicit connect() makes it ready again.
			if ((error instanceof ClientError && error.code === "closed") || this.#host.state().status === "closed") {
				this.#clearRetry();
				this.#retryAttempt = 0;
				if (this.#host.state().status === "ready") {
					reattachWhenDone = true;
					return;
				}
				this.#status = "reconnecting";
				this.#emit();
				return;
			}
			this.#status = "reconnecting";
			this.#emit();
			this.#scheduleRetry();
		} finally {
			this.#attaching = false;
			if (
				reattachWhenDone &&
				!this.#stopped &&
				!this.#paused &&
				this.#serverWatchId === undefined &&
				this.#status !== "ended" &&
				this.#host.state().status === "ready"
			) {
				void this.#attach();
			}
		}
	}

	/** Where the next attach starts: the newest entry of the last server window, so new commits are not missed. */
	#resumeFrom(): number | undefined {
		const entries = this.#view?.entries;
		if (entries === undefined || entries.length === 0) return undefined;
		return entries[entries.length - 1]?.id;
	}

	#scheduleRetry(): void {
		if (this.#stopped || this.#retryTimer !== undefined || this.#host.state().status === "closed") return;
		const retry = this.#options.retry;
		if (!canRetry(this.#retryAttempt, retry)) {
			this.#status = "ended";
			this.#emit();
			return;
		}
		const delay = backoffDelay(this.#retryAttempt, retry);
		this.#retryAttempt += 1;
		this.#retryTimer = setTimeout(() => {
			this.#retryTimer = undefined;
			void this.#attach();
		}, delay);
	}

	#clearRetry(): void {
		if (this.#retryTimer === undefined) return;
		clearTimeout(this.#retryTimer);
		this.#retryTimer = undefined;
	}

	#merge(incoming: readonly EntryRecord[], trim: boolean): void {
		if (incoming.length === 0) return;
		let ordered = normalizeAscending(incoming);
		let trimmed = false;
		if (trim && ordered.length > this.#maxEntries) {
			ordered = ordered.slice(ordered.length - this.#maxEntries);
			trimmed = true;
		}
		const current = this.#entries;
		let merged: EntryRecord[];
		if (current.length === 0) {
			merged = ordered === incoming ? [...ordered] : ordered;
		} else if (ordered[0]!.id > current[current.length - 1]!.id) {
			merged = [...current, ...ordered];
		} else if (ordered[ordered.length - 1]!.id < current[0]!.id) {
			merged = [...ordered, ...current];
		} else {
			merged = mergeSortedEntries(current, ordered);
		}
		if (trim && merged.length > this.#maxEntries) {
			merged = merged.slice(merged.length - this.#maxEntries);
			trimmed = true;
		}
		if (trimmed) {
			this.#hasMore = true;
			this.#earlierCursor = undefined;
		}
		if (!sameEntries(current, merged)) {
			this.#entries = merged;
		}
	}

	#emit(): void {
		for (const listener of this.#listeners) {
			try {
				listener(this);
			} catch {
				// A consumer's listener must not break the watch.
			}
		}
	}
}

const PERMANENT_WATCH_CODES = new Set([
	"unknown_project",
	"unknown_worker",
	"unknown_thread",
	"bad_request",
	"unsupported_protocol",
	"unknown_model",
	"unknown_provider",
	"auth_required",
	"auth_invalid",
	"auth_expired",
	"auth_revoked",
	"permission_denied",
]);

/** Errors retrying cannot fix (a bad project/thread ID or an auth failure, for example). */
function isPermanent(error: unknown): boolean {
	return error instanceof ClientError && PERMANENT_WATCH_CODES.has(error.code);
}

function resolveMaxEntries(options: ConversationWatchOptions): number {
	if (options.maxEntries !== undefined && Number.isFinite(options.maxEntries) && options.maxEntries >= 1) {
		return Math.floor(options.maxEntries);
	}
	return Math.max(DEFAULT_MAX_WATCH_ENTRIES, options.max ?? 0);
}

/** Normalize an incoming slice to strictly ascending ID order (last entry wins on duplicate IDs) without sorting ordered inputs. */
function normalizeAscending(entries: readonly EntryRecord[]): EntryRecord[] {
	if (entries.length <= 1) return entries as EntryRecord[];
	let ascending = true;
	let descending = true;
	for (let i = 1; i < entries.length; i += 1) {
		const previous = entries[i - 1]!.id;
		const current = entries[i]!.id;
		if (current <= previous) ascending = false;
		if (current >= previous) descending = false;
		if (!ascending && !descending) break;
	}
	if (ascending) return entries as EntryRecord[];
	if (descending) {
		const reversed = new Array<EntryRecord>(entries.length);
		for (let i = 0; i < entries.length; i += 1) reversed[i] = entries[entries.length - 1 - i]!;
		return reversed;
	}
	const byId = new Map<number, EntryRecord>();
	for (const entry of entries) byId.set(entry.id, entry);
	return [...byId.values()].sort((left, right) => left.id - right.id);
}

/** Linear O(N + M) merge of two strictly ascending entry slices, with `incoming` replacing matching IDs. */
function mergeSortedEntries(current: readonly EntryRecord[], incoming: readonly EntryRecord[]): EntryRecord[] {
	const merged: EntryRecord[] = [];
	let i = 0;
	let j = 0;
	while (i < current.length && j < incoming.length) {
		const left = current[i]!;
		const right = incoming[j]!;
		if (left.id < right.id) {
			merged.push(left);
			i += 1;
		} else if (right.id < left.id) {
			merged.push(right);
			j += 1;
		} else {
			merged.push(right);
			i += 1;
			j += 1;
		}
	}
	while (i < current.length) merged.push(current[i++]!);
	while (j < incoming.length) merged.push(incoming[j++]!);
	return merged;
}

function sameEntries(left: readonly EntryRecord[], right: readonly EntryRecord[]): boolean {
	if (left.length !== right.length) return false;
	for (let i = 0; i < left.length; i += 1) {
		if (left[i] !== right[i]) return false;
	}
	return true;
}
