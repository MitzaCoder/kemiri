import type { CacheWarmStretch } from "@kemiri/protocol";
import type { Context, Model, Models, ModelsSimpleStreamOptions, Usage } from "@earendil-works/pi-ai";
import type { Conversation, EntryId } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { CacheWarmSchedule, type CacheWarmClock } from "./cache-warm-schedule.ts";
import { refreshAnthropicCache, supportsCacheWarm, zeroOutputPayload, type CacheWarmPayload } from "./cache-warm-transport.ts";
import { hasCatalogPrice } from "./request-billing.ts";
import { isKeepWarmSuccess, type RequestBilling, type RequestLogStore, type RequestRow } from "./request-log-store.ts";

/** Keep-warm watches only docs (`pi.agent`, `pi.live`, `pi.inbox`) and the newest entry tail, never full history. */
const WARM_WATCH_WINDOW = { min: 1, max: 4 } as const;
const HEAD_ENTRY_KINDS = new Set(["pi.compaction", "pi.reset", "pi.system"]);

type WarmProject = {
	settings: () => { keepPromptCacheWarm: boolean; promptCacheWarmHours: number; archived?: boolean };
	conversation: (id: number) => Promise<Conversation | undefined>;
};
type Armed = { schedule: CacheWarmSchedule; stopWatch: () => Promise<void>; persist: () => void; preserveSnapshot: boolean };
type WarmSnapshot = {
    request: Omit<WarmRequest, "models">; summary: CacheWarmStretch; agent: string; head?: number; ttlMs: number;
};
export type WarmRequest = {
	row: RequestRow; model: Model<string>; context: Context; options: ModelsSimpleStreamOptions;
	payload: unknown; models: Models; authFingerprint?: string; cacheHeaders?: Record<string, string>;
};
/** Owns only private request snapshots and timers. Durable history belongs to the request log. */
export class CoordinatorCacheWarm {
	readonly #store: RequestLogStore;
	readonly #clock: CacheWarmClock | undefined;
	readonly #billingFor: (provider: string) => Promise<RequestBilling | null>;
	readonly #projects = new Map<string, WarmProject>();
	readonly #armed = new Map<string, Armed>();
	readonly #revision = new Map<string, number>();
	readonly #ttl = new Map<string, number>();
	#models: Models | undefined;
	#isUsagePaused: (provider: string) => boolean = () => false;
	constructor(store: RequestLogStore, clock?: CacheWarmClock, billingFor = async (_provider: string): Promise<RequestBilling | null> => null) {
		this.#store = store;
		this.#clock = clock;
		this.#billingFor = billingFor;
	}
	useModels(models: Models): void { this.#models = models; }
	skipWhileUsagePaused(isPaused: (provider: string) => boolean): void { this.#isUsagePaused = isPaused; }
	/** Synchronous eligibility check so request-log skips header/payload capture when keep-warm cannot use it. */
	wantsWarm(projectId: string, kind: RequestRow["kind"], model: Pick<Model<string>, "provider" | "api">): boolean {
		if ((kind !== "main" && kind !== "thread") || !supportsCacheWarm(model)) return false;
		const project = this.#projects.get(projectId);
		if (project === undefined) return false;
		const settings = project.settings();
		return settings.keepPromptCacheWarm && !settings.archived;
	}
	isArmed(projectId: string, conversationId: number): boolean {
		return this.#armed.has(`${projectId}:${conversationId}`);
	}
	async restore(projectId: string): Promise<void> {
		if (this.#models === undefined) return;
		for (const saved of this.#store.warmSnapshots(projectId) as WarmSnapshot[]) {
			const model = this.#models.getModel(saved.request.row.provider, saved.request.row.model);
			if (model === undefined || !supportsCacheWarm(model)) { this.#store.deleteWarmSnapshots(projectId, saved.request.row.conversationId); continue; }
			const latest = this.#store.warmStretch(projectId, saved.request.row.conversationId, saved.summary.id);
			let summary = saved.summary;
			if (latest !== undefined && latest.attempts > saved.summary.attempts) {
				if (latest.stopped === "Server restarted" || latest.stopped === "Server stopped") {
					const { stopped: _stopped, ...resumed } = latest;
					summary = resumed;
				} else {
					summary = latest;
				}
			}
			await this.real({ ...saved.request, model, models: this.#models }, { ...saved, summary });
		}
	}
	register(projectId: string, project: WarmProject): void { this.#projects.set(projectId, project); }
	invalidate(projectId: string, reason: string, conversationId?: number, preserveSnapshot = false): void {
		if (!preserveSnapshot) { try { this.#store.deleteWarmSnapshots(projectId, conversationId); } catch {} }
		for (const key of this.#revision.keys()) {
            if (key.startsWith(`${projectId}:`) && (conversationId === undefined || key === `${projectId}:${conversationId}`))
                this.#revision.set(key, (this.#revision.get(key) ?? 0) + 1);
        }
        for (const [key, armed] of this.#armed) {
			if (!key.startsWith(`${projectId}:`) || (conversationId !== undefined && key !== `${projectId}:${conversationId}`)) continue;
			this.#revision.set(key, (this.#revision.get(key) ?? 0) + 1);
			armed.preserveSnapshot = preserveSnapshot;
			if (preserveSnapshot) { try { armed.persist(); } catch {} }
			armed.schedule.stop(reason);
			void armed.stopWatch();
			this.#armed.delete(key);
		}
	}
	close(): void { for (const project of this.#projects.keys()) this.unregister(project, true); }
	unregister(projectId: string, preserveSnapshot = false): void { this.invalidate(projectId, preserveSnapshot ? "Server stopped" : "Project closed", undefined, preserveSnapshot); this.#projects.delete(projectId); }
	async real(request: WarmRequest, restored?: WarmSnapshot): Promise<void> {
		const { row } = request;
		const key = `${row.projectId}:${row.conversationId}`;
		this.invalidate(row.projectId, "Conversation resumed", row.conversationId);
		const revision = (this.#revision.get(key) ?? 0) + 1;
		this.#revision.set(key, revision);
		if (row.cacheWrite > 0) this.#ttl.set(key, (row.cacheWrite1h ?? 0) > 0 ? 3_600_000 : 300_000);
		const project = this.#projects.get(row.projectId);
		if (project === undefined || !project.settings().keepPromptCacheWarm || project.settings().archived ||
			(row.kind !== "main" && row.kind !== "thread") || !supportsCacheWarm(request.model) ||
			(row.stopReason !== "stop" && row.stopReason !== "length") || row.cacheRead + row.cacheWrite <= 0 ||
			typeof request.payload !== "object" || request.payload === null) return;
		const payload = request.payload as CacheWarmPayload;
		if (zeroOutputPayload(payload) === undefined) return;
		const conversation = await project.conversation(row.conversationId);
		if (conversation === undefined || this.#revision.get(key) !== revision) return;
		const watch = await conversation.watch(BACKGROUND_CONTEXT, WARM_WATCH_WINDOW);
		let armed = false;
		try {
		if (this.#revision.get(key) !== revision) { await watch.stop(); return; }
		let view = watch.value;
		const initialAgent = JSON.stringify(view.docs["pi.agent"]);
		const headOf = (entries: readonly { id: unknown; kind: string }[]) =>
			entries.filter(entry => HEAD_ENTRY_KINDS.has(entry.kind)).at(-1)?.id;
		const initialHead = headOf(view.entries);
		let offlineHeadChanged = false;
		if (
			restored !== undefined &&
			restored.head === initialHead &&
			restored.summary.anchorEntryId > 0 &&
			Number(view.entries.at(-1)?.id ?? 0) > restored.summary.anchorEntryId &&
			typeof conversation.entries === "function"
		) {
			let cursor: Parameters<Conversation["entries"]>[2];
			do {
				const page = await conversation.entries(
					{ minEntryId: (restored.summary.anchorEntryId + 1) as EntryId },
					100,
					cursor,
					BACKGROUND_CONTEXT,
				);
				if (page.items.some(entry => HEAD_ENTRY_KINDS.has(entry.kind))) {
					offlineHeadChanged = true;
					break;
				}
				cursor = page.next;
			} while (cursor !== undefined);
			if (this.#revision.get(key) !== revision) { await watch.stop(); return; }
		}
		// Only the committed conversation prefix matters. Rendered prompt updates are appended on the next turn,
		// which invalidates this snapshot before sending a request.
		if (restored !== undefined && (restored.agent !== initialAgent || restored.head !== initialHead || offlineHeadChanged)) {
			if (restored.summary.attempts > 0) this.#store.saveWarmStretch(row.projectId, row.conversationId, { ...restored.summary, stopped: "Prompt or model changed while offline" });
			await watch.stop(); return;
		}
		const summary: CacheWarmStretch = restored?.summary ?? { id: crypto.randomUUID(), anchorEntryId: 0, startedAt: row.at, lastAt: row.at,
			refreshes: 0, attempts: 0, cachedTokens: 0, cost: 0 };
		const valid = () => this.#revision.get(key) === revision && project.settings().keepPromptCacheWarm && !project.settings().archived;
		const idle = () => !(watch.value.docs["pi.live"] as { run?: unknown } | undefined)?.run &&
			!((watch.value.docs["pi.inbox"] as { items?: unknown[] } | undefined)?.items?.length);
		const save = () => { if (summary.attempts > 0) this.#store.saveWarmStretch(row.projectId, row.conversationId, summary); };
        // Explicit allow-list: neither credentials nor provider callbacks/signals are persisted.
        const options: Record<string, unknown> = {};
        for (const name of ["reasoning", "thinkingBudgets", "cacheRetention", "sessionId", "identity", "temperature", "topP", "maxTokens"])
            if (name in request.options) options[name] = (request.options as Record<string, unknown>)[name];
        const ttlMs = restored?.ttlMs ?? this.#ttl.get(key) ?? this.#store.previousRequest(row.projectId, row.conversationId)?.cacheTtlMs ?? 300_000;
        const { headers: _modelHeaders, ...snapshotModel } = request.model;
        const persist = () => this.#store.saveWarmSnapshot(row.projectId, row.conversationId, {
            request: { row, model: snapshotModel, context: request.context, options, payload, ...(request.authFingerprint === undefined ? {} : { authFingerprint: request.authFingerprint }), ...(request.cacheHeaders === undefined ? {} : { cacheHeaders: request.cacheHeaders }) },
            summary, agent: initialAgent, ...(initialHead === undefined ? {} : { head: Number(initialHead) }),
            ttlMs,
        } satisfies WarmSnapshot);
		const schedule = new CacheWarmSchedule({ ...(this.#clock === undefined ? {} : { clock: this.#clock }), realAt: row.at, ttlMs, ...(restored === undefined ? {} : { touchAt: summary.lastReadAt ?? row.at, resumeDelayMs: 30_000 + Math.floor(Math.random() * 30_000) }),
			hours: project.settings().promptCacheWarmHours,
			onStop: reason => { summary.stopped ??= reason; try { save(); if (!this.#armed.get(key)?.preserveSnapshot) this.#store.deleteWarmSnapshots(row.projectId, row.conversationId); } catch {} this.#armed.delete(key); void watch.stop().catch(() => undefined); },
			ping: async signal => {
				if (this.#isUsagePaused(row.provider)) { schedule.stop("Subscription requests paused"); return false; }
				if (!valid() || !idle()) { schedule.stop("Conversation changed"); return false; }
				this.#store.checkWritable(); // Preflight the log before spending; a broken log disarms maintenance.
				if (await project.conversation(row.conversationId) === undefined) { schedule.stop("Conversation unavailable"); return false; }
				if (!valid() || !idle() || signal.aborted) return false;
				const at = this.#clock?.now() ?? Date.now();
				const response = await refreshAnthropicCache({ models: request.models, model: request.model, context: request.context,
					requestOptions: request.options, payload, ...(request.authFingerprint === undefined ? {} : { authFingerprint: request.authFingerprint }), ...(request.cacheHeaders === undefined ? {} : { cacheHeaders: request.cacheHeaders }), signal, admit: () => valid() && idle() && !this.#isUsagePaused(row.provider) }).catch(() => undefined);
				const stopReason = response?.stopReason ?? "error";
				const usage: Usage = response?.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
					cost: { total: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
				summary.attempts += 1;
				summary.lastAt = at;
				summary.cachedTokens += usage.cacheRead;
				summary.cost += usage.cost.total;
				const failed = stopReason === "error" || stopReason === "aborted";
				const warm = isKeepWarmSuccess({ ...usage, stopReason });
				if (warm) { summary.refreshes += 1; summary.lastReadAt = at; }
				else summary.stopped ??= failed ? "Cache refresh stopped: provider request failed" : usage.cacheRead <= 0 ? "Cache refresh stopped: no cache read" : "Cache refresh stopped: unexpected cache write";
				const billing = await this.#billingFor(row.provider);
				const periodId = billing === "subscription" || billing === "plan_key" ? this.#store.ledger.bindingPeriodId(row.provider, at) : null;
				this.#store.recordWarm({ ...row, at, billing, periodId, priced: hasCatalogPrice(request.model), input: usage.input, output: usage.output, cacheRead: usage.cacheRead,
					cacheWrite: usage.cacheWrite, cacheWrite1h: usage.cacheWrite1h ?? null, cost: usage.cost.total,
					costInput: usage.cost.input, costOutput: usage.cost.output, costCacheRead: usage.cost.cacheRead, costCacheWrite: usage.cost.cacheWrite,
					promptTokens: usage.input + usage.cacheRead + usage.cacheWrite, source: "keepWarm", wake: null, changes: null,
					missTokens: 0, missCost: 0, missReason: null, idleMs: at - row.at, stopReason,
					durationMs: (this.#clock?.now() ?? Date.now()) - at }, summary);
				return warm;
			},
		});
		this.#armed.set(key, { schedule, stopWatch: async () => { await watch.stop(); }, persist, preserveSnapshot: false });
		armed = true;
		let reachedIdle = false;
		const update = () => {
			if (!valid()) return schedule.stop("Setting changed");
			if ((view.docs["pi.live"] as { compactions?: unknown[] } | undefined)?.compactions?.length) {
				this.invalidate(row.projectId, "Compaction started", row.conversationId); return;
			}
			const head = headOf(view.entries);
			if (initialHead !== head || JSON.stringify(view.docs["pi.agent"]) !== initialAgent) {
				this.invalidate(row.projectId, "Prompt or model changed", row.conversationId); return;
			}
			if (!idle()) {
				if (reachedIdle || summary.attempts > 0) this.invalidate(row.projectId, "Conversation resumed", row.conversationId);
				else schedule.pause();
			} else {
				reachedIdle = true;
				summary.anchorEntryId = Number(view.entries.at(-1)?.id ?? 0);
				schedule.resume();
			}
		};
		watch.start(async call => {
			if (call.kind === "failed") { schedule.stop("Conversation watch failed"); throw call.error; }
			view = call.value; update();
		});
		void watch.closed.then(() => { schedule.stop("Conversation closed"); if (this.#armed.get(key)?.schedule === schedule) this.#armed.delete(key); });
		try { this.#store.checkWritable(); update(); } catch { this.invalidate(row.projectId, "Request log unavailable", row.conversationId); }
		} catch (error) {
			if (!armed) await watch.stop().catch(() => undefined);
			throw error;
		}
	}
}
