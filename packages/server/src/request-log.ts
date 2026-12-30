import { internalRequest } from "./internal-request.ts";
import { matchesModelScope } from "./limit-ledger.ts";
import { stateKind } from "./state-identity.ts";
import { cacheWarmAuthFingerprint, cacheWarmHeaders, supportsCacheWarm } from "./cache-warm-transport.ts";
import { CoordinatorCacheWarm, type WarmRequest } from "./cache-keep-warm.ts";
import type { CacheWarmClock } from "./cache-warm-schedule.ts";
/**
 * The request log: one row per model request of every conversation (main, threads, workers), with its tokens and cost,
 * the prompt cache miss it paid for (the protocol's `CacheMissTracker` rules), what woke the agent, the cache retention,
 * and what changed in the prompt since the conversation's previous request (`prompt-fingerprint.ts`). Rows go to
 * `request-log.sqlite` in the data directory (`request-log-store.ts`); `cache.stats` and `bun run cache-report` read it.
 *
 * What it sees, and how:
 * - pi-durable's generation task runs a `beforeRequest` hook (this module's extension) with the conversation and task,
 *   right before it calls `Models.streamSimple` with the same message objects. The hook tags the last message; the
 *   wrapped `Models` finds the tag, so it knows the request is a turn of that conversation. Requests without a tag
 *   are not logged as conversation turns. Internal requests use separate rows tagged by purpose.
 * - The wrapped `streamSimple` sees the messages (instructions as named sections, tool definitions, the transcript),
 *   the options (`cacheRetention`), the provider payload through `onPayload`, and the final message with its usage.
 * - Everything is worked out after the response, one request at a time, off the request's path: a failure is logged and
 *   dropped, and never reaches the request.
 */
import {
	BOARD_PREFIX,
	CacheMissTracker,
	CHECK_IN_PREFIX,
	type ConversationKind,
	type PreviousRequest,
	THREAD_FINISHED_PREFIX,
	THREAD_MESSAGE_PREFIX,
	type WakeReason,
	WORKER_REPORT_PREFIX,
} from "@kemiri/protocol";
import type { Models } from "@earendil-works/pi-ai";
import { defineExtension, type Extension, GenerationTask, hook } from "@earendil-works/pi-durable";
import { errorMessage } from "./errors.ts";
import {
	diffFingerprints,
	fingerprintRequest,
	messageText,
	type PromptFingerprint,
	startsOver,
} from "./prompt-fingerprint.ts";
import { hasCatalogPrice } from "./request-billing.ts";
import { type ConversationIdentity, REQUEST_LOG_KEEP_DAYS, type DrainRunSpend, type RequestBilling, type RequestLogStore, type RequestRow, type InternalUsagePurpose } from "./request-log-store.ts";

export const REQUEST_LOG_EXTENSION_NAME = stateKind("request-log");

const UNKNOWN_IDENTITY: ConversationIdentity = {
	kind: "other",
	threadId: null,
	workerId: null,
	taskId: null,
	scheduleId: null,
};

/** What came into a conversation since its previous request, as far as the wake goes. */
export type RequestTail = {
	/** Tool results: the turn going on after its tool calls. */
	toolResults: number;
	/** The text of each user message, oldest first. */
	userTexts: string[];
	/** The conversation had no answer before: this is its first turn. */
	firstTurn: boolean;
	/** The previous request sent the very same messages: this one asks again after it failed. */
	repeated: boolean;
};

/**
 * What woke the agent for a request, from what came in since the previous one and which conversation it is. Nothing new
 * after an answer is a retry too: the failed answer is in the transcript, and the model is asked again after it.
 */
export function wakeOf(tail: RequestTail, identity: Pick<ConversationIdentity, "kind" | "scheduleId">): WakeReason {
	if (tail.repeated) return "retry";
	if (tail.toolResults > 0) return "continue";
	const text = tail.userTexts.at(-1);
	if (text === undefined) return tail.firstTurn ? "unknown" : "retry";
	if (text.startsWith(CHECK_IN_PREFIX)) return "check_in";
	if (text.startsWith(WORKER_REPORT_PREFIX)) return "worker_report";
	if (text.startsWith(THREAD_FINISHED_PREFIX)) return "thread_finished";
	if (text.startsWith(THREAD_MESSAGE_PREFIX)) return "thread_message";
	if (text.startsWith(BOARD_PREFIX)) return "board";
	const started = identity.scheduleId !== null ? "schedule" : "brief";
	if (identity.kind === "worker") return tail.firstTurn ? started : "coordinator";
	if (identity.kind === "thread" && tail.firstTurn) return started;
	return "user";
}

type AssistantLike = {
	provider?: unknown;
	model?: unknown;
	timestamp?: unknown;
	stopReason?: unknown;
	durationMs?: unknown;
	usage?: {
		reasoning?: number;
		tokenCountsReported?: boolean;
		input?: unknown;
		output?: unknown;
		cacheRead?: unknown;
		cacheWrite?: unknown;
		cacheWrite1h?: unknown;
		cost?: { input?: unknown; output?: unknown; cacheRead?: unknown; cacheWrite?: unknown; total?: unknown };
	};
};

function count(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * One conversation's requests in order, turned into rows: the cache miss tracker, the previous request's time, and
 * who the conversation is. The live log and the read-back from transcripts both feed one.
 */
export class ConversationRequests {
	readonly projectId: string;
	readonly conversationId: number;
	identity: ConversationIdentity;
	readonly #tracker: CacheMissTracker;
	#lastAt: number | undefined;

	constructor(options: {
		projectId: string;
		conversationId: number;
		identity: ConversationIdentity;
		cacheReadPerToken?: (provider: string, model: string) => number | undefined;
	}) {
		this.projectId = options.projectId;
		this.conversationId = options.conversationId;
		this.identity = options.identity;
		this.#tracker = new CacheMissTracker(
			options.cacheReadPerToken === undefined ? {} : { cacheReadPerToken: options.cacheReadPerToken },
		);
	}

	/** Go on from a request logged earlier (by another process). */
	seed(previous: PreviousRequest | undefined, lastAt: number | undefined): void {
		if (previous !== undefined) this.#tracker.seed(previous);
		this.#lastAt = lastAt;
	}

	get hasPrevious(): boolean {
		return this.#lastAt !== undefined;
	}

	/** A summary or a reset: the next request starts a new context. */
	restart(): void {
		this.#tracker.reset();
	}

	touch(at: number): void { this.#tracker.touch(at); }
	instructionsChanged(): void {
		this.#tracker.instructionsChanged();
	}

	/** One response: its row, and it becomes the previous request. */
	request(
		message: AssistantLike,
		extra: Pick<RequestRow, "wake" | "retention" | "changes" | "source">,
	): RequestRow {
		const miss = this.#tracker.observe({ role: "assistant", ...message });
		const usage = message.usage ?? {};
		const cost = usage.cost ?? {};
		const at = count(message.timestamp);
		const input = count(usage.input);
		const cacheRead = count(usage.cacheRead);
		const cacheWrite = count(usage.cacheWrite);
		const row: RequestRow = {
			...this.identity,
			...(usage.tokenCountsReported === undefined ? {} : { tokenCountsReported: usage.tokenCountsReported }),
			at,
			projectId: this.projectId,
			conversationId: this.conversationId,
			provider: typeof message.provider === "string" ? message.provider : "",
			model: typeof message.model === "string" ? message.model : "",
			stopReason: typeof message.stopReason === "string" ? message.stopReason : null,
			input,
			cacheRead,
			cacheWrite,
			cacheWrite1h: typeof usage.cacheWrite1h === "number" ? usage.cacheWrite1h : null,
			output: count(usage.output),
			...(usage.reasoning === undefined ? {} : { reasoning: usage.reasoning }),
			cost: count(cost.total),
			costInput: count(cost.input),
			costCacheRead: count(cost.cacheRead),
			costCacheWrite: count(cost.cacheWrite),
			costOutput: count(cost.output),
			promptTokens: input + cacheRead + cacheWrite,
			idleMs: this.#lastAt === undefined ? null : Math.max(0, at - this.#lastAt),
			missTokens: miss?.missedTokens ?? 0,
			missCost: miss?.missedCost ?? 0,
			missReason: miss?.reason ?? null,
			wake: extra.wake,
			retention: extra.retention,
			changes: extra.changes,
			source: extra.source,
			durationMs: typeof message.durationMs === "number" ? Math.round(message.durationMs) : null,
		};
		this.#lastAt = at;
		return row;
	}
}

type RequestTag = { projectId: string; conversationId: number; identity: ConversationIdentity };

type PendingRequest = {
	streamTiming?: { firstTokenMs: number; streamEndMs: number };
	recorded?: () => void;
	captureWarm: boolean;
	captureInspector: boolean;
	http?: string | Uint8Array;
	warm: Omit<WarmRequest, "row" | "payload">;
	tag: RequestTag;
	messages: readonly unknown[];
	payload: unknown;
	message: AssistantLike;
	retention: string;
};

type LiveConversation = {
	requests: ConversationRequests;
	fingerprint: PromptFingerprint | undefined;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toolNames(declarations: unknown): string[] {
	if (!Array.isArray(declarations)) return [];
	return declarations.flatMap((tool) => isRecord(tool) && typeof tool.name === "string" ? [tool.name] : []);
}

/** What came in since the last answer in the messages a request sends, and the prompt updates among them. */
export function requestTail(messages: readonly unknown[]): RequestTail & { updates: string[]; toolChanges: string[]; systemUpdates: number } {
	let lastAssistant = -1;
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const message = messages[index];
		if (isRecord(message) && message.role === "assistant") {
			lastAssistant = index;
			break;
		}
	}
	const tail = { toolResults: 0, userTexts: [] as string[], firstTurn: lastAssistant < 0, repeated: false,
		updates: [] as string[], toolChanges: [] as string[], systemUpdates: 0 };
	// Before the first answer, the leading system message is the prompt itself, not an update.
	const start = lastAssistant < 0 ? 1 : lastAssistant + 1;
	for (let index = start; index < messages.length; index += 1) {
		const message = messages[index];
		if (!isRecord(message)) continue;
		if (message.role === "toolResult") tail.toolResults += 1;
		else if (message.role === "user") tail.userTexts.push(messageText(message.content));
		else if (message.role === "system") {
			tail.systemUpdates += 1;
			if (isRecord(message.sections)) tail.updates.push(...Object.keys(message.sections));
			const added = toolNames(message.toolsAdded);
			const removed = toolNames(message.toolsRemoved);
			if (added.length > 0 || removed.length > 0) tail.updates.push("tools");
			// A replacement removes and adds the same name in one entry. Log names only, never declarations.
			for (const name of added) tail.toolChanges.push(`${removed.includes(name) ? "tool" : "tool+"}:${name}`);
			for (const name of removed) if (!added.includes(name)) tail.toolChanges.push(`tool-:${name}`);
		}
	}
	tail.updates = [...new Set(tail.updates)];
	return tail;
}

export type RequestLogOptions = {
	inspectorEnabled?: () => boolean;
	store: RequestLogStore;
	billingFor?: (provider: string) => Promise<RequestBilling | null>;
	log?: (message: string) => void;
	now?: () => number;
	warmClock?: CacheWarmClock;
	/** The cache-read price per token of a model, for a request that read nothing. */
	cacheReadPerToken?: (provider: string, model: string) => number | undefined;
};

/** Conversations whose fingerprint stays in memory; others are read back from the store when they send again. */
const LIVE_CONVERSATIONS = 64;

export class RequestLog {
	readonly store: RequestLogStore;
	readonly #inspectorEnabled: () => boolean;
	readonly warming: CoordinatorCacheWarm;
	readonly #log: (message: string) => void;
	readonly #now: () => number;
	// A rate-limit header may arrive before the request (and its log write) finishes.
	readonly #pendingSpenders = new Set<{ provider: string; at: number; run: DrainRunSpend }>();
	readonly #recentStarts = new Map<string, { model: string; at: number }[]>();
	readonly #billingFor: NonNullable<RequestLogOptions["billingFor"]>;
	readonly #cacheReadPerToken: RequestLogOptions["cacheReadPerToken"];
	/** The last message object of each request the hook saw, to the conversation that sends it. */
	readonly #tags = new WeakMap<object, RequestTag>();
	readonly #identify = new Map<string, (conversationId: number) => Promise<ConversationIdentity>>();
	readonly #identities = new Map<string, Promise<ConversationIdentity>>();
	readonly #conversations = new Map<string, LiveConversation>();
	/** Each project's read-back from its transcripts; live rows wait for it so they go on from its last row. */
	readonly #backfills = new Map<string, Promise<unknown>>();
	#queue: Promise<void> = Promise.resolve();
	#failures = 0;
	#closed = false;

	constructor(options: RequestLogOptions) {
		this.store = options.store;
		this.#inspectorEnabled = options.inspectorEnabled ?? (() => false);
		this.store.markWarmRestarted();
		this.#log = options.log ?? ((message) => console.log(message));
		this.#billingFor = async (provider) => {
			try { return await options.billingFor?.(provider) ?? null; }
			catch { return null; } // A failed credential lookup must not lose the usage row.
		};
		this.warming = new CoordinatorCacheWarm(options.store, options.warmClock, this.#billingFor);
		this.#now = options.now ?? Date.now;
		this.#cacheReadPerToken = options.cacheReadPerToken;
	}

	noteRequestStart(provider: string, model: string, at: number): void {
		const starts = this.#recentStarts.get(provider) ?? [];
		const oldest = at - 30 * 60_000;
		while (starts[0] && starts[0].at < oldest) starts.shift();
		starts.push({ model, at });
		this.#recentStarts.set(provider, starts);
	}

	forgetRequestStarts(provider: string): void {
		this.#recentStarts.delete(provider);
		for (const start of this.#pendingSpenders) if (start.provider === provider) this.#pendingSpenders.delete(start);
	}

	drainRunSpend(provider: string, from: number, through: number, scope?: string): DrainRunSpend[] {
		const runs = new Map<string, DrainRunSpend>();
		const add = (row: DrainRunSpend) => {
			const key = JSON.stringify([row.projectId, row.conversationId, row.kind, row.model]);
			const run = runs.get(key);
			if (run) { run.requests += row.requests; run.apiValue += row.apiValue; }
			else runs.set(key, { ...row });
		};
		for (const row of this.store.drainRunSpend(provider, from, through, scope)) add(row);
		for (const start of this.#pendingSpenders) if (start.provider === provider && start.at >= from && start.at <= through &&
			(scope === undefined || matchesModelScope(scope, start.run.model))) add(start.run);
		return [...runs.values()].sort((a, b) => b.apiValue - a.apiValue || b.requests - a.requests);
	}

	hasLocalSubscriptionRequests(provider: string, from: number, through: number, scope?: string): boolean {
		return this.#recentStarts.get(provider)?.some(start => start.at >= from && start.at <= through &&
			(scope === undefined || matchesModelScope(scope, start.model))) === true ||
			this.store.hasSubscriptionRequests(provider, from, through, scope);
	}

	/** The extension that tags each turn's request with its conversation; one per project, installed in its registry. */
	extension(projectId: string, identify: (conversationId: number) => Promise<ConversationIdentity>): Extension {
		this.#identify.set(projectId, identify);
		return defineExtension({
			name: REQUEST_LOG_EXTENSION_NAME,
			hooks: [
				hook(GenerationTask, {
					beforeRequest: async (request, api) => {
						try {
							const last = request.messages.at(-1);
							if (typeof last === "object" && last !== null) {
								const conversationId = Number(api.conversationId);
								this.warming.invalidate(projectId, "Conversation resumed", conversationId);
								// Capture attribution before the request, not when the write queue reaches it.
								const identity = await this.#identity(projectId, conversationId);
								this.#tags.set(last, { projectId, conversationId, identity });
							}
						} catch {
							// Never in the way of the request.
						}
						return undefined;
					},
				}),
			],
		});
	}

	/** Live rows of `projectId` wait for this (its read-back from transcripts) before they are written. */
	waitFor(projectId: string, backfill: Promise<unknown>): void {
		this.#backfills.set(
			projectId,
			backfill.catch(() => undefined),
		);
	}

	/** The same models, with every tagged turn request logged once it ends. */
	observeModels(models: Models): Models {
		this.warming.useModels(models);
		const wrapStream = (value: (...args: unknown[]) => unknown) =>
			(model: unknown, context: unknown, options?: Record<string, unknown>) => {
				let tag: RequestTag | undefined;
				let messages: readonly unknown[] | undefined;
				try {
					messages = (context as { messages?: unknown[] } | undefined)?.messages;
					const last = messages?.at(-1);
					tag = typeof last === "object" && last !== null ? this.#tags.get(last) : undefined;
				} catch {
					tag = undefined;
				}
				if (tag === undefined || messages === undefined || this.#closed) return value.call(models, model, context, options);
				// The list as sent: a later change to the caller's array is not this request's.
				const sent = [...messages];
				let payload: unknown;
				let http: string | Uint8Array | undefined;
				const captureInspector = this.#inspectorEnabled();
				let authFingerprint: string | undefined;
				let cacheHeaders: Record<string, string> | undefined;
				const sentModel = model as WarmRequest["model"];
				const isAnthropic = supportsCacheWarm(sentModel);
				const captureWarm = this.warming.wantsWarm(tag.projectId, tag.identity.kind, sentModel);
				const transport = (options?.fetch as typeof fetch | undefined) ?? globalThis.fetch;
				const captureFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
					if (captureInspector && init?.method?.toUpperCase() === "POST") {
						if (typeof init.body === "string") http = init.body;
						else if (init.body instanceof Uint8Array && new Headers(init.headers).get("content-encoding") === "zstd") http = init.body;
					}
					if (captureWarm) {
						const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
						authFingerprint = cacheWarmAuthFingerprint(headers);
						cacheHeaders = cacheWarmHeaders(headers);
					}
					return transport(input, init);
				}) as typeof fetch;
				const given = options?.onPayload as ((payload: unknown, model: unknown) => unknown) | undefined;
				const observed = {
					...options,
					...(captureWarm || captureInspector ? { fetch: captureFetch } : {}),
					onPayload: async (body: unknown, bodyModel: unknown) => {
						http = undefined;
						const replaced = await given?.(body, bodyModel);
						const sentBody = replaced ?? body;
						if (isAnthropic && isRecord(sentBody)) {
							// The SDK moves betas to a header, which captureFetch records when keep-warm is on.
							// Shallowly omit betas without deep-copying: pi-ai thread preparation does not mutate sentBody.
							const { betas: _betas, ...fullBody } = sentBody;
							payload = fullBody;
						} else payload = sentBody;
						return replaced;
					},
				};
				const start = { provider: sentModel.provider, at: this.#now(), run: {
					...tag.identity, projectId: tag.projectId, conversationId: tag.conversationId, model: sentModel.id, requests: 1, apiValue: 0,
				} };
				this.#pendingSpenders.add(start);
				const recorded = () => { this.#pendingSpenders.delete(start); };
				// Observe pi-ai's outer stream at delivery, not when a possibly slow consumer drains it.
				// The telemetry first chunk can be a start event, before any tokens arrive.
				const began = performance.now();
				let firstTokenMs: number | undefined;
				let stream: { result?: () => Promise<unknown>; push?: (event: { type: string; delta?: string }) => void };
				try { stream = value.call(models, model, context, observed) as typeof stream; }
				catch (error) { recorded(); throw error; }
				const retention = typeof options?.cacheRetention === "string" ? options.cacheRetention : "short";
				const by = tag;
				// Maintenance replaces pi-ai's entire body, so it does not need a second copy of the transcript.
				try {
					if (!stream.result) recorded();
					if (stream.push && Object.isExtensible(stream)) {
						const push = stream.push.bind(stream);
						stream.push = event => {
							if (event.delta && (event.type === "text_delta" || event.type === "thinking_delta" || event.type === "toolcall_delta")) {
								firstTokenMs = Math.round(performance.now() - began);
								stream.push = push;
							}
							push(event);
						};
					}
					void stream
						.result?.()
						.then((message) => this.#enqueue({
							...(firstTokenMs === undefined ? {} : { streamTiming: { firstTokenMs, streamEndMs: Math.round(performance.now() - began) } }),
							recorded, captureWarm, captureInspector, http, tag: by, messages: sent, payload, message: message as AssistantLike, retention, warm: { models, model: sentModel, context: { messages: [] }, ...(authFingerprint === undefined ? {} : { authFingerprint }), ...(cacheHeaders === undefined ? {} : { cacheHeaders }), options: { ...options } as WarmRequest["options"] } }))
						.catch(recorded);
				} catch {
					recorded();
				}
				return stream;
			};
		return new Proxy(models, {
			get(target, property, receiver) {
				const value = Reflect.get(target, property, receiver) as unknown;
				if (typeof value !== "function") return value;
				if (property === "streamSimple") return wrapStream(value as (...args: unknown[]) => unknown);
				return (value as (...args: unknown[]) => unknown).bind(target);
			},
		});
	}

	/** Keep maintenance usage separate from turns, even when it serves one conversation. */
	observeInternalModels(
		models: Models,
		project: string,
		purpose: InternalUsagePurpose,
		conversation: number | ((session: string) => Promise<number>) = 0,
	): Models {
		const complete: Models["completeSimple"] = async (model, context, options) => {
			const scope = internalRequest.getStore();
			const projectId = scope?.projectId ?? project;
			const capture = this.#inspectorEnabled();
			// Memory agents append to the same array between rounds. Snapshot before awaiting.
			const messages = capture
				? [
						...(context.systemPrompt || context.tools
							? [{ role: "system", content: context.systemPrompt, toolsAdded: context.tools }]
							: []),
						...context.messages,
					]
				: [];
			let payload: unknown;
			const answer = await models.completeSimple(
				model,
				context,
				!capture
					? options
					: {
							...options,
							onPayload: async (body, ref) => {
								const replacement = await options?.onPayload?.(body, ref);
								payload = replacement ?? body;
								return replacement;
							},
						},
			);
			if (!this.#closed)
				this.#queue = this.#queue.then(async () => {
					await new Promise((resolve) => setTimeout(resolve, 0));
					try {
						const conversationId =
							scope?.conversationId ??
							(typeof conversation === "number"
								? conversation
								: options?.sessionId
									? await conversation(options.sessionId).catch(() => 0)
									: 0);
						const requests = new ConversationRequests({ projectId, conversationId, identity: UNKNOWN_IDENTITY });
						const retention = options?.cacheRetention ?? "none";
						const row = requests.request(answer, { wake: null, retention, changes: null, source: "live" });
						const requestId = await this.#writeLiveRow({ ...row, purpose, priced: hasCatalogPrice(model) });
						if (capture && this.#inspectorEnabled() && !this.store.isDeletedProject(projectId)) {
							try {
								this.store.recordings.save(requestId, { messages, payload, retention, internal: true });
							} catch {
								this.#log("Inspector could not record an internal request. Usage was saved.");
							}
						}
					} catch (error) {
						this.#log(`request log: internal usage could not be recorded: ${errorMessage(error)}`);
					}
				});
			return answer;
		};
		return new Proxy(models, {
			get(target, property, receiver) {
				if (property === "completeSimple") return complete;
				const value = Reflect.get(target, property, receiver) as unknown;
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
	}

	/** Everything about a deleted project but its costs and times; see `RequestLogStore.forgetProject`. */
	async forgetProject(projectId: string): Promise<void> {
		this.warming.unregister(projectId);
		await this.store.forgetProject(projectId);
		await this.flush();
		await this.store.forgetProject(projectId);
		for (const map of [this.#identities, this.#conversations]) for (const key of map.keys()) if (key.startsWith(`${projectId}:`)) map.delete(key);
		this.#identify.delete(projectId);
		this.#backfills.delete(projectId);
	}

	warmStretches(projectId: string, conversationId: number) {
		try { return this.store.warmStretches(projectId, conversationId); } catch { return []; }
	}

	/** Resolves once every request handed over so far is written (tests, shutdown). */
	async flush(): Promise<void> {
		await this.#queue;
	}

	async close(): Promise<void> {
		this.#closed = true;
		this.warming.close();
		await this.flush();
		this.store.close();
	}

	/** Synchronously stop warming and close the SQLite handle if graceful close timed out. */
	forceClose(): void {
		this.#closed = true;
		this.warming.close();
		this.store.close();
	}

	/** Forget rows older than the kept days. */
	prune(): void {
		try {
			const removed = this.store.prune(this.#now(), REQUEST_LOG_KEEP_DAYS);
			if (removed > 0) this.#log(`request log: removed ${removed} rows older than ${REQUEST_LOG_KEEP_DAYS} days`);
		} catch (error) {
			this.#log(`request log: prune failed: ${errorMessage(error)}`);
		}
	}

	#enqueue(request: PendingRequest): void {
		this.#queue = this.#queue.then(async () => {
			// Yield first: the request's own bookkeeping goes before the log's hashing.
			await new Promise((resolve) => setTimeout(resolve, 0));
			try {
				await this.#record(request);
			} catch (error) {
				this.#failures += 1;
				// One line per failure would flood the journal if the database broke; the first few say enough.
				if (this.#failures <= 5 || this.#failures % 100 === 0) {
					this.#log(`request log: could not record a request (${this.#failures} so far): ${errorMessage(error)}`);
				}
			} finally { request.recorded?.(); }
		});
	}

	/** Call when a conversation changes board tasks; prompt and cache history still belong to it. */
	invalidateIdentity(projectId: string, conversationId: number): void {
		this.#identities.delete(`${projectId}:${conversationId}`);
	}

	async #identity(projectId: string, conversationId: number): Promise<ConversationIdentity> {
		const key = `${projectId}:${conversationId}`;
		const known = this.#identities.get(key);
		if (known !== undefined) return known;
		const identify = this.#identify.get(projectId);
		if (!identify) return UNKNOWN_IDENTITY;
		const pending = identify(conversationId).catch(error => {
			this.#log(`request log: could not tell which conversation ${projectId}/${conversationId} is: ${errorMessage(error)}`);
			return UNKNOWN_IDENTITY;
		});
		this.#identities.set(key, pending);
		const identity = await pending;
		// A worker not yet in the list right after its spawn reads as unknown; ask again next time.
		if (identity.kind === "other" && this.#identities.get(key) === pending) this.#identities.delete(key);
		return identity;
	}

	#conversation(projectId: string, conversationId: number, identity: ConversationIdentity): LiveConversation {
		const key = `${projectId}:${conversationId}`;
		let live = this.#conversations.get(key);
		if (live !== undefined) {
			// Most recently used last, so the oldest goes first.
			this.#conversations.delete(key);
			this.#conversations.set(key, live);
			live.requests.identity = identity;
			return live;
		}
		const requests = new ConversationRequests({
			projectId,
			conversationId,
			identity,
			...(this.#cacheReadPerToken === undefined ? {} : { cacheReadPerToken: this.#cacheReadPerToken }),
		});
		requests.seed(this.store.previousRequest(projectId, conversationId), this.store.lastRequestAt(projectId, conversationId));
		live = { requests, fingerprint: this.store.promptState(projectId, conversationId) };
		this.#conversations.set(key, live);
		while (this.#conversations.size > LIVE_CONVERSATIONS) {
			const oldest = this.#conversations.keys().next().value;
			if (oldest === undefined) break;
			this.#conversations.delete(oldest);
		}
		return live;
	}

	async #record(request: PendingRequest): Promise<void> {
		const { projectId, conversationId, identity } = request.tag;
		await this.#backfills.get(projectId);
		const live = this.#conversation(projectId, conversationId, identity);
		const fingerprint = fingerprintRequest(request.messages, request.payload, supportsCacheWarm(request.warm.model));
		const previous = live.fingerprint;
		const tail = requestTail(request.messages);
		const restarted = previous !== undefined && startsOver(previous, fingerprint);
		if (restarted) live.requests.restart();
		if (tail.systemUpdates > 0) live.requests.instructionsChanged();
		const sameMessages =
			previous !== undefined &&
			!restarted &&
			previous.messages.length === fingerprint.messages.length &&
			previous.messages.every((hash, index) => hash === fingerprint.messages[index]);
		const wake = wakeOf({ ...tail, repeated: sameMessages }, identity);
		for (const stretch of this.store.warmStretches(projectId, conversationId)) {
			if (stretch.lastReadAt !== undefined && stretch.lastReadAt < count(request.message.timestamp)) live.requests.touch(stretch.lastReadAt);
		}
		const changes = previous === undefined ? null : diffFingerprints(previous, fingerprint, tail.updates);
		if (!sameMessages) changes?.push(...tail.toolChanges);
		const row = live.requests.request(request.message, {
			wake,
			retention: request.retention,
			changes,
			source: "live",
		});
		const requestId = await this.#writeLiveRow({ ...row, ...request.streamTiming, priced: request.message.usage?.tokenCountsReported !== false && hasCatalogPrice(request.warm.model) }, request.recorded);
		if (request.captureInspector && this.#inspectorEnabled() && isRecord(request.payload) && !this.store.isDeletedProject(projectId)) {
			try { this.store.recordings.save(requestId, request); }
			catch { this.#log("Inspector could not record a provider body. Usage was saved."); }
		}
		live.fingerprint = fingerprint;
		this.store.savePromptState(projectId, conversationId, fingerprint, row.at);
		await this.warming.real({ ...request.warm, row, payload: request.captureWarm ? request.payload : undefined });
	}
	async #writeLiveRow(row: RequestRow, recorded?: () => void): Promise<number> {
		const billing = await this.#billingFor(row.provider);
		const id = this.store.insert({ ...row, billing });
		recorded?.();
		return id;
	}
}

export type { ConversationIdentity, RequestRow } from "./request-log-store.ts";
export type { ConversationKind };
