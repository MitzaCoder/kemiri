import { ChatFileStore } from '../src/chat-files.ts';
import { createHarnessModels } from "../src/models.ts";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { cacheWarmAuthFingerprint, cacheWarmHeaders } from "../src/cache-warm-transport.ts";
import { CoordinatorCacheWarm } from "../src/cache-keep-warm.ts";
import type { Conversation, ConversationView as DurableView } from "@earendil-works/pi-durable";
import { describe, expect, it } from "bun:test";
import { CacheWarmSchedule, cacheWarmInterval, type CacheWarmClock } from "../src/cache-warm-schedule.ts";
import { refreshAnthropicCache, supportsCacheWarm, zeroOutputPayload } from "../src/cache-warm-transport.ts";
import { cacheStats, longCacheWhatIf, wakeGroups } from "../src/cache-stats.ts";
import { RequestLogStore, type RequestRow } from "../src/request-log-store.ts";
import { RequestLog } from "../src/request-log.ts";
import type { Context, Model, Models } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { Type } from "typebox";
import { createSetup, TestClient } from "./support.ts";

class Clock implements CacheWarmClock {
	at = 0; timers = new Map<number, { at: number; callback: () => void }>(); sequence = 0;
	now = () => this.at;
	set = (callback: () => void, delay: number) => { const id = ++this.sequence; this.timers.set(id, { at: this.at + delay, callback }); return id; };
	clear = (id: unknown) => { this.timers.delete(id as number); };
	async advance(ms: number) {
		const end = this.at + ms;
		while (true) { const next = [...this.timers].sort((a,b) => a[1].at-b[1].at)[0]; if (!next || next[1].at > end) break;
			this.at = next[1].at; this.timers.delete(next[0]); next[1].callback(); await Promise.resolve(); await Promise.resolve(); }
		this.at = end;
	}
}
function scenario(ttlMs = 3_600_000, hours = 8, ping?: (signal: AbortSignal) => Promise<boolean>) {
	const clock = new Clock(); let calls = 0; const stops: string[] = [];
	const schedule = new CacheWarmSchedule({ clock, realAt: 0, ttlMs, hours,
		ping: async signal => { calls++; return ping ? ping(signal) : true; }, onStop: reason => stops.push(reason) });
	return { clock, schedule, stops, calls: () => calls };
}
describe("cache keep-warm schedule", () => {
	it("uses the actual cache lifetime", async () => {
		expect(cacheWarmInterval(3_600_000)).toBe(3_000_000); expect(cacheWarmInterval(300_000)).toBe(240_000);
		for (const ttl of [300_000, 3_600_000]) { const s = scenario(ttl); s.schedule.resume(); await s.clock.advance(cacheWarmInterval(ttl)-1); expect(s.calls()).toBe(0); await s.clock.advance(1); expect(s.calls()).toBe(1); }
	});
	it("caps idle from the real request, not from pings", async () => { const s = scenario(3_600_000, 8); s.schedule.resume(); await s.clock.advance(8*3_600_000); expect(s.calls()).toBe(9); expect(s.stops).toEqual(["Idle limit reached"]); });
	it("pauses during a turn and resumes only while warm", async () => { const s = scenario(); s.schedule.resume(); s.schedule.pause(); await s.clock.advance(3_100_000); expect(s.calls()).toBe(0); s.schedule.resume(); await s.clock.advance(0); expect(s.calls()).toBe(1); });
	it("does not catch up a cold cache", async () => { const s = scenario(); await s.clock.advance(4_000_000); s.schedule.resume(); expect(s.calls()).toBe(0); expect(s.stops).toEqual(["Cache expired"]); });
	it("stops at the first cold read or failure", async () => { for (const ping of [async () => false, async () => { throw new Error("429"); }]) { const s = scenario(300_000, 8, ping); s.schedule.resume(); await s.clock.advance(2_000_000); expect(s.calls()).toBe(1); expect(s.stops).toHaveLength(1); } });
	for (const reason of ["Turn started", "Compaction", "Reset", "Model switched", "System prompt changed", "Setting off"]) {
		it(`invalidates and aborts maintenance: ${reason}`, async () => { let signal: AbortSignal | undefined; const s = scenario(300_000, 8, async abort => { signal = abort; return new Promise(() => {}); }); s.schedule.resume(); await s.clock.advance(240_000); s.schedule.stop(reason); expect(signal?.aborted).toBe(true); await s.clock.advance(3_000_000); expect(s.calls()).toBe(1); });
	}
	it("a new process starts unarmed, without catch-up", async () => { const s = scenario(); await s.clock.advance(3_500_000); expect(s.calls()).toBe(0); expect(s.clock.timers.size).toBe(0); });
});

it("preserves the exact prefix, breakpoints, thinking and tools, changing only stream and output limit", async () => {
	const payload = { model: "claude-test", system: [{ type: "text", text: "Stable", cache_control: { type: "ephemeral", ttl: "1h" } }],
		tools: [{ name: "bash", input_schema: { type: "object" } }], messages: [{ role: "user", content: [{ type: "text", text: "Real user", cache_control: { type: "ephemeral", ttl: "1h" } }] }],
		thinking: { type: "adaptive" }, output_config: { effort: "high" }, tool_choice: { type: "auto" }, stream: true, max_tokens: 8192 };
	const model = { provider: "anthropic", api: "anthropic-messages" } as Model<string>;
	let sent: unknown; let optionsSeen: unknown;
	const models = { streamSimple: (_model: unknown, context: unknown, options: { fetch: typeof fetch }) => {
		optionsSeen = context;
		return { result: async () => { const response = await options.fetch("http://fake.invalid", { method: "POST", headers: { authorization: "fake-only" }, body: "pi forces streaming" }); expect(await response.text()).toContain("message_start"); return { usage: { cacheRead: 100 }, stopReason: "length" }; } };
	} } as unknown as Models;
	const context = { messages: [{ role: "user" as const, content: "Real user", timestamp: 1 }] };
	await refreshAnthropicCache({ models, model, context, payload, signal: new AbortController().signal, admit: () => true,
		requestOptions: { fetch: (async (_url: unknown, init?: RequestInit) => { sent = JSON.parse(init?.body as string); expect(new Headers(init?.headers).get("authorization")).toBe("fake-only"); return Response.json({ id: "fake", model: "claude-test", stop_reason: "max_tokens", usage: { cache_read_input_tokens: 100, output_tokens: 0 } }); }) as typeof fetch } });
	expect(sent).toEqual({ ...payload, stream: false, max_tokens: 0 }); expect(optionsSeen).toBe(context); expect(payload.max_tokens).toBe(8192);
});
it("never pings Codex or an API/provider mismatch; refuses incompatible zero-output shapes", () => {
	expect(supportsCacheWarm({ provider: "openai-codex", api: "openai-codex-responses" })).toBe(false);
	expect(supportsCacheWarm({ provider: "anthropic", api: "openai-responses" })).toBe(false);
	expect(supportsCacheWarm({ provider: "other", api: "anthropic-messages" })).toBe(false);
	for (const payload of [{ thread: { type: "continue" }, messages: [] }, { thinking: { type: "enabled" } }, { tool_choice: { type: "any" } }, { output_config: { format: {} } }]) expect(zeroOutputPayload(payload)).toBeUndefined();
});

it("keeps refresh spend separate from requests, misses, wakes and what-if", () => {
	const row: RequestRow = { projectId: "p", conversationId: 1, kind: "main", threadId: "main", workerId: null, taskId: null, scheduleId: null,
		at: 1, provider: "anthropic", model: "test", stopReason: "length", input: 2, cacheRead: 100, cacheWrite: 0, cacheWrite1h: 0,
		output: 0, cost: .04, costInput: 0, costOutput: 0, costCacheRead: .04, costCacheWrite: 0, promptTokens: 102,
		idleMs: 100, missTokens: 0, missCost: 0, missReason: null, wake: null, retention: "long", changes: null, source: "keepWarm", durationMs: 10 };
	const stats = cacheStats({ rows: [row], from: 0, to: 100, liveSince: 0, projectNames: new Map() });
	expect(stats.totals.requests).toBe(0); expect(stats.totals.misses).toBe(0); expect(stats.totals.cost).toBe(.04);
	expect(stats.keepWarm).toEqual({ refreshes: 1, cachedTokens: 100, cost: .04, failedWriteCost: 0 });
	expect(wakeGroups([row])).toEqual([]); expect(longCacheWhatIf([row], undefined).requests).toBe(0);
	const store = RequestLogStore.open(":memory:");
	try { store.recordWarm(row, { id: "stretch", anchorEntryId: 12, startedAt: 0, lastAt: 1, attempts: 1, refreshes: 1, cachedTokens: 100, cost: .04 });
		expect(store.warmStretches("p",1)[0]?.anchorEntryId).toBe(12); expect(store.previousRequest("p",1)).toBeUndefined(); expect(store.lastRequestAt("p",1)).toBeUndefined();
	} finally { store.close(); }
});


it("the coordinator watch stops real scheduling on turn, compaction, reset, model and instructions changes without a transcript write", async () => {
    for (const change of ["turn", "queue", "compaction", "reset", "model", "system", "disable", "cold", "pause"]) {
        const clock = new Clock();
        const store = RequestLogStore.open(":memory:");
        const warming = new CoordinatorCacheWarm(store, clock);
        let enabled = true;
        let callback: (call: { kind: "value"; value: DurableView; ops: []; retired: false }) => Promise<void> = async () => {};
        const view = { conversation: { id: 1 }, entries: [{ id: 2, conversationId: 1, kind: "pi.assistant" }], docs: { "pi.agent": { model: "claude" }, "pi.live": {} } } as unknown as DurableView;
        let close: () => void = () => {};
        const closed = new Promise<void>(resolve => { close = resolve; });
        const conversation = { watch: async () => ({ value: view, start: (f: typeof callback) => { callback = f; }, stop: async () => { close(); }, closed }) } as unknown as Conversation;
        warming.register("p", { settings: () => ({ keepPromptCacheWarm: enabled, promptCacheWarmHours: 8 }), conversation: async () => conversation });
        let sent = 0;
        const models = { streamSimple: (_model: unknown, _context: unknown, options: { fetch: typeof fetch }) => ({ result: async () => {
            await options.fetch("http://fake.invalid", { method: "POST" }); sent++;
            return { usage: { input: 0, output: 0, cacheRead: change === "cold" ? 0 : 100, cacheWrite: 0,
                cost: { input: 0, output: 0, cacheRead: .04, cacheWrite: 0, total: .04 } }, stopReason: "length" };
        } }) } as unknown as Models;
        const row = { projectId: "p", conversationId: 1, kind: "main", at: 0, cacheRead: 0, cacheWrite: 100, cacheWrite1h: 100,
            provider: "anthropic", model: "test", stopReason: "stop" } as RequestRow;
        await warming.real({ row, models, model: { provider: "anthropic", api: "anthropic-messages" } as Model<string>, context: { messages: [] }, payload: { messages: [], thinking: { type: "adaptive" } },
            options: { fetch: (async () => Response.json({ id: "fake", usage: { cache_read_input_tokens: 100 }, stop_reason: "max_tokens" })) as unknown as typeof fetch } });
        await clock.advance(3_000_000);
        for (let n = 0; n < 10; n++) await Promise.resolve();
        expect(sent).toBe(1);
        expect(store.rows({ from: 0, to: clock.at+1 })[0]?.source).toBe("keepWarm");
        const before = JSON.stringify(view.entries);
        if (change === "disable") enabled = false;
        if (change === "pause") warming.skipWhileUsagePaused(provider => provider === "anthropic");
        if (change === "queue") (view.docs as Record<string,unknown>)["pi.inbox"] = { items: [{ id: 1, mode: "followUp" }] };
        if (change === "turn") (view.docs as Record<string,unknown>)["pi.live"] = { run: 1 };
        if (change === "model") (view.docs as Record<string,unknown>)["pi.agent"] = { model: "codex" };
        if (["compaction", "reset", "system"].includes(change)) (view.entries as unknown as unknown[]).push({ id: 3, kind: `pi.${change}` });
        await callback({ kind: "value", value: view, ops: [], retired: false });
        await clock.advance(8 * 3_600_000);
        expect(sent).toBe(1);
        if (["turn", "disable", "model", "cold", "pause"].includes(change)) expect(JSON.stringify(view.entries)).toBe(before);
        if (change === "pause") expect(store.warmStretches("p", 1).at(-1)?.stopped).toBe("Subscription requests paused");
        warming.close(); store.close();
    }
});


it("restores a still-live schedule from its private snapshot, without a startup burst or changing the idle cap", async () => {
    const clock = new Clock(); const store = RequestLogStore.open(":memory:");
    const entries = [{ id: 2, kind: "pi.assistant" }]; let sent = 0;
    const model = { id: "test", provider: "anthropic", api: "anthropic-messages" } as Model<string>;
    const models = { getModel: () => model, streamSimple: () => ({ result: async () => { sent++; return { usage: { input: 0, output: 0, cacheRead: 100, cacheWrite: 0,
        cost: { input: 0, output: 0, cacheRead: .04, cacheWrite: 0, total: .04 } }, stopReason: "length" }; } }) } as unknown as Models;
    const project = { settings: () => ({ keepPromptCacheWarm: true, promptCacheWarmHours: 8 }),
        conversation: async () => ({ watch: async () => ({ value: { conversation: { id: 1 }, entries, docs: { "pi.agent": {}, "pi.live": {} } },
            start: () => {}, stop: async () => {}, closed: new Promise(() => {}) }) } as unknown as Conversation) };
    const first = new CoordinatorCacheWarm(store, clock); first.useModels(models); first.register("p", project);
    await first.real({ models, model, row: { projectId: "p", conversationId: 1, kind: "main", provider: "anthropic", model: "test", at: 0,
        stopReason: "stop", cacheRead: 0, cacheWrite: 100, cacheWrite1h: 100 } as RequestRow, context: { messages: [] }, options: {}, payload: { messages: [] } });
    await clock.advance(3_000_000); for (let n=0;n<10;n++) await Promise.resolve(); expect(sent).toBe(1);
    first.unregister("p", true);
    expect(store.warmSnapshots("p")).toHaveLength(1);
    // A snapshot from before the fix tracked the next rendered prompt separately. That rendering can change
    // across a restart without changing any of the retained conversation entries.
    const saved = store.warmSnapshots("p")[0] as object;
    store.saveWarmSnapshot("p", 1, { ...saved, prefixRevision: "old-system-and-tools" });
    await clock.advance(3_200_000);
    const restarted = new CoordinatorCacheWarm(store, clock); restarted.useModels(models); restarted.register("p", project);
    await restarted.restore("p"); expect(sent).toBe(1);
    await clock.advance(29_999); expect(sent).toBe(1);
    await clock.advance(30_002); for(let n=0;n<10;n++) await Promise.resolve(); expect(sent).toBe(2);
    expect(store.warmStretches("p",1)).toHaveLength(1);
    expect(store.warmStretches("p",1)[0]?.refreshes).toBe(2);
    restarted.unregister("p", true);
    entries.push({ id: 3, kind: "pi.compaction" });
    const changed = new CoordinatorCacheWarm(store, clock); changed.useModels(models); changed.register("p", project);
    await changed.restore("p"); await clock.advance(4_000_000); expect(sent).toBe(2); expect(store.warmSnapshots("p")).toHaveLength(0);
    changed.close(); store.close();
});


it.each(["api_key", "oauth"] as const)("adapts the real pi-ai Anthropic %s auth/build/parser stack with fake HTTP only", async authType => {
    const credentials = new InMemoryCredentialStore();
    await credentials.modify("anthropic", async () => authType === "oauth"
        ? { type: "oauth", access: "sk-ant-oat-fake-test-only", refresh: "fake-refresh-only", expires: Date.now() + 3_600_000 }
        : { type: "api_key", key: "fake-test-only" });
    const models = createHarnessModels({ credentials });
    const model = models.getModels("anthropic")[0]!;
    const context = { messages: [{ role: "system" as const, content: "Exact stable system", timestamp: 0 }, { role: "user" as const, content: "Real input", timestamp: 1 }] };
    let original: Record<string,unknown> = {}; let fingerprint = ""; let cacheHeaders: Record<string,string> = {};
    const event = (type: string, payload: unknown) => `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
    const requestOptions = { sessionId: `cache-warm-unit-test-${authType}`, cacheRetention: "long" as const, reasoning: "low" as const, maxRetries: 0, timeoutMs: 5_000 };
    const first = await models.streamSimple(model, context, { ...requestOptions,
        fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = new Request(input, init); original = JSON.parse(await request.text()); fingerprint = cacheWarmAuthFingerprint(request.headers); cacheHeaders = cacheWarmHeaders(request.headers);
            expect(request.headers.get("user-agent")).toBe("claude-cli/2.1.322");
            expect(request.headers.get("x-api-key")).toBe(authType === "api_key" ? "fake-test-only" : null);
            expect(request.headers.get("authorization")).toBe(authType === "oauth" ? "Bearer sk-ant-oat-fake-test-only" : null);
            if (authType === "oauth") expect(request.headers.get("anthropic-beta")).toContain("oauth-2025-04-20");
            expect(request.headers.get("anthropic-beta")).toContain("message-threads-2026-08-12");
            return new Response(event("message_start", { type: "message_start", message: { id: "fake-real", model: model.id, role: "assistant", content: [],
                usage: { input_tokens: 2, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 100, cache_creation: { ephemeral_1h_input_tokens: 100 } } } }) +
                event("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 0 } }) + event("message_stop", { type: "message_stop" }), { headers: { "content-type": "text/event-stream" } });
        }) as typeof fetch }).result();
    expect(first.stopReason).toBe("stop"); expect(first.usage.cacheWrite).toBe(100);
    const response = await refreshAnthropicCache({ models, model, context, requestOptions: { ...requestOptions,
        fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = new Request(input, init); const body = JSON.parse(await request.text());
            const { thread: _thread, ...fullOriginal } = original;
            expect(original.thread).toEqual({ type: "create" });
            expect(body).toEqual({ ...fullOriginal, stream: false, max_tokens: 0 });
            expect(body.thread).toBeUndefined();
            expect(request.headers.get("user-agent")).toBe("claude-cli/2.1.322");
            expect(cacheWarmAuthFingerprint(request.headers)).toBe(fingerprint);
            const outdatedHeaders = new Headers(request.headers);
            outdatedHeaders.set("user-agent", "claude-cli/2.1.280");
            expect(cacheWarmAuthFingerprint(outdatedHeaders)).not.toBe(fingerprint);
            return Response.json({ id: "fake-maintenance", model: model.id, role: "assistant", type: "message", content: [], stop_reason: "max_tokens",
                usage: { input_tokens: 2, output_tokens: 0, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 } });
        }) as typeof fetch }, payload: original, authFingerprint: fingerprint, cacheHeaders, signal: new AbortController().signal, admit: () => true });
    expect(response.errorMessage).toBeUndefined(); expect(response.stopReason).toBe("length"); expect(response.content).toEqual([]); expect(response.usage.cacheRead).toBe(100); expect(response.usage.cacheWrite).toBe(0); expect(response.usage.output).toBe(0);
    expect(response.usage.cost.cacheRead).toBeGreaterThan(0);
    let continued: unknown;
    await models.streamSimple(model, { messages: [...context.messages, first, { role: "user", content: "Next input", timestamp: 2 }] }, {
        ...requestOptions,
        fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
            continued = JSON.parse(await new Request(input, init).text()).thread;
            throw new Error("Captured locally; never send");
        }) as unknown as typeof fetch,
        maxRetries: 0,
    }).result();
    expect(continued).toEqual({ type: "continue", previous_message_id: "fake-real" });
});


it.each(["read", "write", "error"] as const)("replays the full Anthropic continuation prefix and logs a ping with a cache %s outcome", async outcome => {
	const clock = new Clock();
	clock.at = Date.now();
	const store = RequestLogStore.open(":memory:");
	const log = new RequestLog({ store, warmClock: clock, inspectorEnabled: () => true });
	try {
		const credentials = new InMemoryCredentialStore();
		await credentials.modify("anthropic", async () => ({ type: "api_key", key: "fake-test-only" }));
		const models = log.observeModels(createHarnessModels({ credentials }));
		const model = models.getModels("anthropic")[0]!;
		const extension = log.extension("p", async () => ({ kind: "main", threadId: "main", workerId: null, taskId: null, scheduleId: null }));
		const beforeRequest = (extension.hooks?.[0] as { handlers: { beforeRequest: (request: Context, api: { conversationId: number }) => Promise<void> } }).handlers.beforeRequest;
		const view = { docs: {}, entries: [{ kind: "pi.assistant", id: 2 }] };
		log.warming.register("p", { settings: () => ({ keepPromptCacheWarm: true, promptCacheWarmHours: 8 }),
			conversation: async () => ({ watch: async () => ({ value: view, start: () => {}, stop: async () => {}, closed: new Promise(() => {}) }) }) as unknown as Conversation });
		const wireBodies: Record<string, unknown>[] = [];
		const fullBodies: Record<string, unknown>[] = [];
		const event = (type: string, payload: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`;
		const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const body = await new Request(input, init).json() as Record<string, unknown>;
			wireBodies.push(body);
			if (body.max_tokens === 0) {
				if (outcome === "error") return Response.json({ error: { type: "invalid_request_error", message: "Fixture rejection" } }, { status: 400 });
				return Response.json({ id: "ping", model: model.id, stop_reason: "max_tokens",
					usage: { input_tokens: 2, output_tokens: 0, cache_read_input_tokens: 180, cache_creation_input_tokens: outcome === "write" ? 20 : 0 } });
			}
			const usage = { input_tokens: 2, output_tokens: 0, cache_read_input_tokens: 100, cache_creation_input_tokens: 100, cache_creation: { ephemeral_1h_input_tokens: 100 } };
			return new Response(event("message_start", { message: { id: `real-${wireBodies.length}`, model: model.id, role: "assistant", content: [], usage } }) +
				event("message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: 0 } }) + event("message_stop", {}),
				{ headers: { "content-type": "text/event-stream" } });
		}) as typeof globalThis.fetch;
		const options = { sessionId: `keep-warm-continue-${outcome}`, cacheRetention: "long" as const, reasoning: "low" as const, maxRetries: 0, fetch,
			onPayload: (body: unknown) => {
				const { betas, ...fullBody } = body as Record<string, unknown>;
				const sent = { ...fullBody, max_tokens: 2048 };
				fullBodies.push(structuredClone(sent));
				return { ...sent, betas };
			} };
		const context: Context = { systemPrompt: "Stable fixture instructions", tools: [{ name: "lookup", description: "Look up a fixture", parameters: Type.Object({}) }],
			messages: [{ role: "user", content: "First input", timestamp: 1 }] };
		await beforeRequest(context, { conversationId: 1 });
		const first = await models.streamSimple(model, context, options).result();
		expect(first.stopReason).toBe("stop");
		await log.flush();
		const continued: Context = { ...context, messages: [...context.messages, first, { role: "user", content: "Next input", timestamp: 2 }] };
		await beforeRequest(continued, { conversationId: 1 });
		const second = await models.streamSimple(model, continued, options).result();
		expect(second.stopReason).toBe("stop");
		await log.flush();
		const inspected = store.inspectorRows("p", 1);
		expect(inspected).toHaveLength(2);
		for (const [index, row] of inspected.entries()) {
			const wire = await store.recordings.wire({ projectId: "p", conversationId: 1 }, row.recordingId!, new ChatFileStore("unused"), true);
			expect(wire.match).toBe(true);
			expect(wire.http).toBe(index === 0);
			expect(JSON.parse(wire.text)).toEqual(index === 0 ? wireBodies[0] : fullBodies[1]);
			expect(wire.marks.length).toBeGreaterThan(0);
		}
		expect(wireBodies[0]).toEqual({ ...fullBodies[0], thread: { type: "create" } });
		expect(wireBodies[1]?.thread).toEqual({ type: "continue", previous_message_id: "real-1" });
		expect(wireBodies[1]?.system).toBeUndefined();
		expect(wireBodies[1]?.tools).toBeUndefined();
		expect(wireBodies[1]?.messages).toEqual((fullBodies[1]?.messages as unknown[]).slice(1));
		expect(store.rows({ from: 0, to: Date.now() + 1 })[1]?.changes).toEqual([]);
		await clock.advance(3_010_000);
		await Bun.sleep(0);
		expect(wireBodies).toHaveLength(3);
		expect(wireBodies[2]).toEqual({ ...fullBodies[1], max_tokens: 0, stream: false });
		expect(JSON.stringify(wireBodies[2])).toContain('"cache_control":{"type":"ephemeral","ttl":"1h"}');
		const rows = store.rows({ from: 0, to: clock.at + 1 });
		expect(rows.map(row => row.source)).toEqual(["live", "live", "keepWarm"]);
		expect(rows[2]).toMatchObject({ cacheRead: outcome === "error" ? 0 : 180, cacheWrite: outcome === "write" ? 20 : 0,
			stopReason: outcome === "error" ? "error" : "length", missTokens: 0 });
		expect(store.warmStretches("p", 1)[0]).toMatchObject({ attempts: 1, refreshes: outcome === "read" ? 1 : 0 });
	} finally {
		await log.close();
	}
});

it("disarms when a background job finishes and refuses to arm or restore it after that", async () => {
	const test = await createSetup({ log: () => {} });
	const client = await TestClient.open(test.server);
	try {
		await client.hello();
		const added = await client.request({ type: "projects.add", path: test.projectDir });
		if (added.type !== "projects.add") throw new Error("Fixture project was not added");
		const projectId = added.project.id;
		const fauxModel = { provider: "faux", modelId: "faux-1" };
		const configured = await client.request({ type: "projects.configure", projectId, coordinatorModel: fauxModel, workerModels: [fauxModel] });
		expect(configured.type).toBe("projects.configure");
		const { runtime } = await test.server.manager.open(projectId);
		test.faux.setResponses(Array.from({ length: 8 }, () => () => fauxAssistantMessage("Checked the fixture.")));
		const task = await runtime.board.saveTask({ task: { title: "Check fixture", description: "", acceptance: null,
			status: "todo", blockedBy: [], blockedReason: null, writeScopes: [] } }, "user");
		const started = await runtime.threads.start({ title: "Fixture job", brief: "Check the fixture.", model: null,
			thinkingLevel: null, onFinish: "record", startedBy: "main", scheduleId: null, taskId: task.id, key: "fixture-job" });
		if (!started.ok) throw new Error(started.message);
		for (let tries = 0; tries < 100; tries++) {
			const record = await runtime.threads.record(started.record.id);
			if (record?.status === "failed") throw new Error(record.failure ?? "Fixture job failed");
			if (record?.status === "idle") break;
			await Bun.sleep(10);
		}
		expect((await runtime.threads.record(started.record.id))?.status).toBe("idle");
		const log = test.server.requestLog!;
		await log.flush();
		const model = { id: "fixture", provider: "anthropic", api: "anthropic-messages" } as Model<string>;
		const models = { getModel: () => model } as unknown as Models;
		const request = { models, model, context: { messages: [] }, options: {}, payload: { messages: [] }, row: {
			projectId, conversationId: started.record.conversationId, kind: "thread", provider: model.provider, model: model.id,
			at: Date.now(), stopReason: "stop", cacheRead: 0, cacheWrite: 100, cacheWrite1h: 100 } as RequestRow };
		await log.warming.real(request);
		expect(log.warming.isArmed(projectId, request.row.conversationId)).toBe(true);
		expect(log.store.warmSnapshots(projectId)).toHaveLength(0);
		// Capture a shutdown snapshot before finishing so we can also test restore refusing a finished job.
		log.warming.invalidate(projectId, "Server stopped", request.row.conversationId, true);
		const snapshots = log.store.warmSnapshots(projectId);
		expect(snapshots).toHaveLength(1);
		await log.warming.real(request);
		expect(log.warming.isArmed(projectId, request.row.conversationId)).toBe(true);
		await runtime.threads.finish(started.record, "Fixture checked.", "finish-fixture-job");
		expect(log.warming.isArmed(projectId, request.row.conversationId)).toBe(false);
		expect(log.store.warmSnapshots(projectId)).toHaveLength(0);
		// A final response still in the log queue cannot start another stretch.
		await log.warming.real(request);
		expect(log.warming.isArmed(projectId, request.row.conversationId)).toBe(false);
		expect(log.store.warmSnapshots(projectId)).toHaveLength(0);
		log.store.saveWarmSnapshot(projectId, request.row.conversationId, snapshots[0]);
		log.warming.useModels(models);
		await log.warming.restore(projectId);
		expect(log.warming.isArmed(projectId, request.row.conversationId)).toBe(false);
		expect(log.store.warmSnapshots(projectId)).toHaveLength(0);
	} finally {
		client.close();
		await test.cleanup();
	}
});

describe("bounded Anthropic request capture and keep-warm work (T625)", () => {
	it("skips payload deep-copying and fetch wrapping for workers and projects with keep-warm off", async () => {
		const store = RequestLogStore.open(":memory:");
		const log = new RequestLog({ store });
		try {
			let keepWarm = false;
			log.warming.register("p", {
				settings: () => ({ keepPromptCacheWarm: keepWarm, promptCacheWarmHours: 8 }),
				conversation: async () => undefined,
			});

			for (const scenario of [
				{ kind: "main" as const, keepWarmEnabled: false, conversationId: 1 },
				{ kind: "worker" as const, keepWarmEnabled: true, conversationId: 2 },
			]) {
				keepWarm = scenario.keepWarmEnabled;
				const extension = log.extension("p", async () => ({
					kind: scenario.kind,
					threadId: "main",
					workerId: scenario.kind === "worker" ? "w1" : null,
					taskId: null,
					scheduleId: null,
				}));
				const beforeRequest = (extension.hooks?.[0] as {
					handlers: { beforeRequest: (request: Context, api: { conversationId: number }) => Promise<void> };
				}).handlers.beforeRequest;

				const callerFetch = (async () => new Response()) as unknown as typeof fetch;
				let observedFetch: unknown;
				let jsonParseCallsDuringOnPayload = 0;
				const fakeModels = {
					streamSimple: (_model: unknown, _context: unknown, options: { fetch?: unknown; onPayload?: (body: unknown, model: unknown) => Promise<unknown> }) => {
						observedFetch = options.fetch;
						return {
							result: async () => {
								const origParse = JSON.parse;
								JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
									jsonParseCallsDuringOnPayload += 1;
									return origParse(...args);
								}) as typeof JSON.parse;
								try {
									await options.onPayload?.(
										{ model: "claude-test", betas: ["b1"], messages: [{ role: "user", content: "hello" }], stream: true, max_tokens: 1024 },
										_model,
									);
								} finally {
									JSON.parse = origParse;
								}
								return {
									provider: "anthropic",
									model: "claude-test",
									stopReason: "stop",
									timestamp: Date.now(),
									usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 100, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
								};
							},
						};
					},
				} as unknown as Models;

				const observed = log.observeModels(fakeModels);
				const model = { id: "claude-test", provider: "anthropic", api: "anthropic-messages" } as Model<string>;
				const context: Context = { messages: [{ role: "user", content: "hello", timestamp: 1 }] };
				await beforeRequest(context, { conversationId: scenario.conversationId });
				await observed.streamSimple(model, context, { fetch: callerFetch }).result();
				await log.flush();

				expect(observedFetch).toBe(callerFetch);
				expect(jsonParseCallsDuringOnPayload).toBe(0);
			}
		} finally {
			await log.close();
		}
	});

	it("uses a small watch window, avoids structuredClone, and persists snapshots on shutdown rather than every turn or ping", async () => {
		const clock = new Clock();
		const store = RequestLogStore.open(":memory:");
		const warming = new CoordinatorCacheWarm(store, clock);
		const origSave = store.saveWarmSnapshot.bind(store);
		let snapshotWrites = 0;
		store.saveWarmSnapshot = ((projectId: string, conversationId: number, snapshot: unknown) => {
			snapshotWrites += 1;
			return origSave(projectId, conversationId, snapshot);
		}) as typeof store.saveWarmSnapshot;

		const origClone = globalThis.structuredClone;
		let structuredCloneCalls = 0;
		globalThis.structuredClone = ((...args: Parameters<typeof structuredClone>) => {
			structuredCloneCalls += 1;
			return origClone(...args);
		}) as typeof structuredClone;

		try {
			const watchWindows: unknown[] = [];
			const view = {
				conversation: { id: 1 },
				entries: [{ id: 2, conversationId: 1, kind: "pi.assistant" }],
				docs: { "pi.agent": { model: "claude" }, "pi.live": {} },
			} as unknown as DurableView;
			const conversation = {
				watch: async (_ctx: unknown, window?: unknown) => {
					watchWindows.push(window);
					return { value: view, start: () => {}, stop: async () => {}, closed: new Promise(() => {}) };
				},
			} as unknown as Conversation;

			const model = { id: "claude-test", provider: "anthropic", api: "anthropic-messages" } as Model<string>;
			let pings = 0;
			const models = {
				getModel: () => model,
				streamSimple: (_m: unknown, _c: unknown, options: { fetch?: typeof fetch }) => ({
					result: async () => {
						if (pings < 3) await options.fetch?.("http://fake.invalid", { method: "POST" });
						pings += 1;
						return {
							usage: {
								input: 0, output: 0, cacheRead: 100, cacheWrite: 0,
								cost: { input: 0, output: 0, cacheRead: 0.04, cacheWrite: 0, total: 0.04 },
							},
							stopReason: "length",
						};
					},
				}),
			} as unknown as Models;
			warming.useModels(models);
			const project = {
				settings: () => ({ keepPromptCacheWarm: true, promptCacheWarmHours: 8 }),
				conversation: async () => conversation,
			};
			warming.register("p", project);

			const row = {
				projectId: "p", conversationId: 1, kind: "main", at: 0, cacheRead: 0, cacheWrite: 100, cacheWrite1h: 0,
				provider: "anthropic", model: "claude-test", stopReason: "stop",
			} as RequestRow;
			await warming.real({
				row,
				models,
				model,
				context: { messages: [] },
				payload: { messages: [{ role: "user", content: "hi" }], thinking: { type: "adaptive" }, max_tokens: 4096, stream: true },
				options: { fetch: (async () => Response.json({ id: "fake", usage: { cache_read_input_tokens: 100 }, stop_reason: "max_tokens" })) as unknown as typeof fetch },
			});

			// Bounded watch window (not default 50..100 / undefined), zero structuredClone, zero snapshot writes on arming.
			expect(watchWindows[0]).toEqual({ min: 1, max: 4 });
			expect(structuredCloneCalls).toBe(0);
			expect(snapshotWrites).toBe(0);

			// Three 4-minute pings (5m TTL) do zero snapshot rewrites and zero structuredClones.
			for (let i = 1; i <= 3; i++) {
				await clock.advance(240_000);
				for (let n = 0; n < 10; n++) await Promise.resolve();
				expect(pings).toBe(i);
			}
			expect(snapshotWrites).toBe(0);
			expect(structuredCloneCalls).toBe(0);

			// Graceful shutdown persists the snapshot once; restart restores it with the accumulated refreshes.
			warming.unregister("p", true);
			expect(snapshotWrites).toBe(1);
			expect(store.warmSnapshots("p")).toHaveLength(1);

			const restarted = new CoordinatorCacheWarm(store, clock);
			restarted.useModels(models);
			restarted.register("p", project);
			await restarted.restore("p");
			await clock.advance(240_000);
			for (let n = 0; n < 10; n++) await Promise.resolve();
			expect(pings).toBe(4);
			expect(store.warmStretches("p", 1)[0]?.refreshes).toBe(4);
			restarted.close();
		} finally {
			globalThis.structuredClone = origClone;
			warming.close();
			store.close();
		}
	});
});
