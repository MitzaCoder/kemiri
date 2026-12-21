/**
 * The request log: a row per model request with what woke the agent and what changed in its prompt, read back from the
 * transcripts for requests made before the log, summed by `cache.stats`; and the pure parts (wakes, fingerprints, the
 * one-hour cache what-if).
 */
import { afterEach, describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Models, TranscriptContext } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { CHECK_IN_PREFIX, type ModelRef } from "@kemiri/protocol";
import { cacheStats, longCacheWhatIf, wakeGroups } from "../src/cache-stats.ts";
import { FileCredentialStore } from "../src/credentials.ts";
import { requestBilling } from "../src/request-billing.ts";
import { createHarnessModels } from "../src/models.ts";
import { diffFingerprints, fingerprintRequest } from "../src/prompt-fingerprint.ts";
import { RequestLog, requestTail, wakeOf } from "../src/request-log.ts";
import { REQUEST_LOG_FILE, RequestLogStore, thinPoints, type RequestRow } from "../src/request-log-store.ts";
import { createSetup, errorOf, TestClient, type TestSetup } from "./support.ts";

const cleanups: (() => Promise<void>)[] = [];
const clients: TestClient[] = [];
const FAUX: ModelRef = { provider: "faux", modelId: "faux-1" };
const SMALL: ModelRef = { provider: "small", modelId: "small-1" };

async function setup(options?: Parameters<typeof createSetup>[0]): Promise<TestSetup> {
	const created = await createSetup(options);
	cleanups.push(created.cleanup);
	return created;
}

async function connect(test: TestSetup): Promise<TestClient> {
	const client = await TestClient.open(test.server);
	clients.push(client);
	await client.hello();
	return client;
}

afterEach(async () => {
	for (const client of clients.splice(0)) client.close();
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function until(check: () => boolean | Promise<boolean>, timeoutMs = 20_000): Promise<void> {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		if (await check()) return;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error("timed out waiting for a condition");
}

async function addProject(client: TestClient, path: string, model: ModelRef = FAUX): Promise<string> {
	const added = await client.request({ type: "projects.add", path });
	if (added.type !== "projects.add") throw errorOf(added);
	await configure(client, added.project.id, model);
	return added.project.id;
}

async function configure(client: TestClient, projectId: string, model: ModelRef): Promise<void> {
	const response = await client.request({
		type: "projects.configure",
		projectId,
		coordinatorModel: model,
		coordinatorThinkingLevel: "low",
		workerModels: [FAUX],
	});
	if (response.type !== "projects.configure") throw errorOf(response);
}

async function answers(client: TestClient, projectId: string): Promise<number> {
	const response = await client.request({ type: "conversation.page", projectId, order: "ascending", limit: 500 });
	if (response.type !== "conversation.page") throw errorOf(response);
	return response.entries.filter((entry) => entry.kind === "pi.assistant").length;
}

async function ask(client: TestClient, projectId: string, content: string): Promise<void> {
	const before = await answers(client, projectId);
	await client.request({ type: "conversation.submit", projectId, requestId: `ask-${crypto.randomUUID()}`, content });
	await until(async () => (await answers(client, projectId)) > before);
}

async function logged(test: TestSetup, count: number): Promise<RequestRow[]> {
	const log = test.server.requestLog;
	if (log === undefined) throw new Error("no request log");
	await until(async () => {
		await log.flush();
		return log.store.rows({ from: 0, to: Date.now() + 1 }).length >= count;
	});
	return log.store.rows({ from: 0, to: Date.now() + 1 });
}

function lastText(request: TranscriptContext): string {
	const last = request.messages.findLast((message) => message.role !== "system");
	const content = last?.content;
	if (typeof content === "string") return content;
	return Array.isArray(content) ? content.map((block) => ("text" in block ? block.text : "")).join("") : "";
}

describe("request log", () => {
	it("logs each turn's request with what woke it and what changed in its prompt", async () => {
		// A window large enough that the switch below does not compact first, which would start the context over.
		const small = fauxProvider({ provider: "small", api: "small", models: [{ id: "small-1", contextWindow: 400_000 }] });
		const test = await setup({ configureModels: (models) => models.setProvider(small.provider) });
		const client = await connect(test);
		test.faux.setResponses(Array.from({ length: 10 }, () => () => fauxAssistantMessage("Noted.")));
		small.setResponses(Array.from({ length: 10 }, () => () => fauxAssistantMessage("Noted.")));
		const projectId = await addProject(client, test.projectDir);

		await ask(client, projectId, "First.");
		await ask(client, projectId, "Second.");
		let rows = await logged(test, 2);
		// Coordinators ask for the one-hour cache by default (`longPromptCache: "coordinators"`).
		expect(rows.map((row) => [row.kind, row.threadId, row.wake, row.source, row.retention])).toEqual([
			["main", "main", "user", "live", "long"],
			["main", "main", "user", "live", "long"],
		]);
		// The first request has nothing to compare with; the second only added messages after the first's.
		expect(rows[0]?.changes).toBeNull();
		expect(rows[1]?.changes).toEqual([]);
		expect(rows[1]?.idleMs).toBeGreaterThanOrEqual(0);
		expect(rows[1]?.cacheRead).toBeGreaterThan(0);

		// An AGENTS.md written now reaches the next request as an instruction update.
		await writeFile(join(test.projectDir, "AGENTS.md"), "# Rules\n\nAnswer briefly.\n");
		await ask(client, projectId, "Third.");
		rows = await logged(test, 3);
		expect(rows[2]?.changes?.some((change) => change.startsWith("update:"))).toBe(true);

		// Another model has nothing cached: a miss, put down to the switch.
		await configure(client, projectId, SMALL);
		await ask(client, projectId, "Fourth.");
		rows = await logged(test, 4);
		expect(rows[3]).toMatchObject({ provider: "small", model: "small-1", missReason: "model_switch" });
		expect(rows[3]?.missTokens).toBeGreaterThan(1024);

		const stats = await client.request({ type: "cache.stats", id: "stats", days: 1 } as never);
		if (stats.type !== "cache.stats") throw errorOf(stats);
		expect(stats.stats.totals.requests).toBe(4);
		expect(stats.stats.totals.misses).toBe(1);
		expect(stats.stats.byReason.map((group) => group.key)).toEqual(["model_switch"]);
		expect(stats.stats.byKind.map((group) => group.key)).toEqual(["main"]);
		expect(stats.stats.byWake).toMatchObject([{ wake: "user", wakes: 4 }]);
		expect(stats.stats.misses).toHaveLength(1);
		expect(stats.stats.misses[0]).toMatchObject({ reason: "model_switch", wake: "user", source: "live" });
	}, 30_000);

	it("names a worker's requests and the turn going on after a tool call", async () => {
		const test = await setup();
		const client = await connect(test);
		const BRIEF = "Write a short note about the release.";
		test.faux.setResponses(
			Array.from({ length: 20 }, () => (request: TranscriptContext) => {
				const text = lastText(request);
				if (text.includes(BRIEF)) return fauxAssistantMessage("## Report\nOutcome: done");
				if (text.includes("Delegate the note.")) {
					return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "writer", task: BRIEF })], { stopReason: "toolUse" });
				}
				return fauxAssistantMessage("Noted.");
			}),
		);
		const projectId = await addProject(client, test.projectDir);
		await ask(client, projectId, "Delegate the note.");
		await until(async () => {
			const rows = await logged(test, 1);
			return rows.some((row) => row.kind === "worker") && rows.filter((row) => row.kind === "main").length >= 2;
		});
		const rows = await logged(test, 3);
		expect(rows.find((row) => row.kind === "worker")).toMatchObject({ workerId: "writer", threadId: "main", wake: "brief" });
		expect(rows.filter((row) => row.kind === "main").map((row) => row.wake).slice(0, 2)).toEqual(["user", "continue"]);
		// By default only coordinators ask for the one-hour cache.
		expect(rows.find((row) => row.kind === "worker")?.retention).toBe("short");
		expect(rows.filter((row) => row.kind === "main").every((row) => row.retention === "long")).toBe(true);
	}, 30_000);

	it("asks for the one-hour cache as the project's setting says, from the next request on", async () => {
		const test = await setup();
		const client = await connect(test);
		const BRIEF = "Write a short note about the release.";
		test.faux.setResponses(
			Array.from({ length: 20 }, () => (request: TranscriptContext) => {
				const text = lastText(request);
				if (text.includes(BRIEF)) return fauxAssistantMessage("## Report\nOutcome: done");
				if (text.includes("Delegate the note.")) {
					return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "writer", task: BRIEF })], { stopReason: "toolUse" });
				}
				return fauxAssistantMessage("Noted.");
			}),
		);
		const projectId = await addProject(client, test.projectDir);
		const set = async (longPromptCache: "off" | "coordinators" | "all" | null) => {
			const response = await client.request({ type: "projects.configure", projectId, longPromptCache });
			if (response.type !== "projects.configure") throw errorOf(response);
			return response.project.longPromptCache;
		};
		expect(await set("all")).toBe("all");
		await ask(client, projectId, "Delegate the note.");
		await until(async () => (await logged(test, 1)).some((row) => row.kind === "worker"));
		let rows = await logged(test, 2);
		expect(rows.find((row) => row.kind === "worker")?.retention).toBe("long");

		expect(await set("off")).toBe("off");
		const before = rows.filter((row) => row.kind === "main").length;
		await ask(client, projectId, "Anything else?");
		await until(async () => (await logged(test, 1)).filter((row) => row.kind === "main").length > before);
		rows = await logged(test, 1);
		expect(rows.filter((row) => row.kind === "main").at(-1)?.retention).toBe("short");
		expect(await set(null)).toBe("coordinators");
	}, 30_000);

	it("reads the requests made before the log back from the transcripts, and the live log goes on from them", async () => {
		const test = await setup();
		const client = await connect(test);
		test.faux.setResponses(Array.from({ length: 10 }, () => () => fauxAssistantMessage("Noted.")));
		const projectId = await addProject(client, test.projectDir);
		await ask(client, projectId, "First.");
		await ask(client, projectId, "Second.");
		const live = await logged(test, 2);
		client.close();

		// As if the log had never been there: the next start reads both requests back.
		await test.server.stop();
		await rm(join(test.dataDir, REQUEST_LOG_FILE), { force: true });
		await test.restart();
		await test.server.requestLogBackfill;
		const back = await logged(test, 2);
		const comparable = ({ firstTokenMs: _first, streamEndMs: _end, ...row }: RequestRow): RequestRow => ({ ...row, changes: null, retention: null, source: "backfill", billing: null });
		expect(back).toEqual(live.map(comparable));
		const rollup = () => {
			using db = new Database(join(test.dataDir, REQUEST_LOG_FILE), { readonly: true });
			return db.query("SELECT SUM(requests) AS requests, SUM(cost) AS cost FROM usage_rollup").get();
		};
		const backfilled = rollup();
		expect(backfilled).toEqual({ requests: 2, cost: live[0]!.cost + live[1]!.cost });

		// Read once: another restart reads nothing again, and a new request follows on from the last row.
		await test.restart();
		await test.server.requestLogBackfill;
		expect(rollup()).toEqual(backfilled);
		const again = await connect(test);
		await ask(again, projectId, "Third.");
		const rows = await logged(test, 3);
		expect(rows).toHaveLength(3);
		expect(rows[2]).toMatchObject({ source: "live", wake: "user" });
		expect(rows[2]?.idleMs).toBeGreaterThanOrEqual(0);
	}, 30_000);

	it("keeps answering when the log cannot write", async () => {
		const logs: string[] = [];
		const test = await setup({ log: (message) => logs.push(message) });
		const client = await connect(test);
		test.faux.setResponses(Array.from({ length: 10 }, () => () => fauxAssistantMessage("Noted.")));
		const projectId = await addProject(client, test.projectDir);
		test.server.requestLog?.store.close();
		await ask(client, projectId, "Still there?");
		await test.server.requestLog?.flush();
		expect(logs.some((line) => line.startsWith("request log: could not record a request"))).toBe(true);
	}, 30_000);
});

describe("observing requests", () => {
	it("sees the provider payload of a tagged request, keeps the caller's own hook, and leaves other requests alone", async () => {
		const dir = await mkdtemp(join(tmpdir(), "request-log-"));
		cleanups.push(() => rm(dir, { recursive: true, force: true }));
		const credentials = new FileCredentialStore(join(dir, "credentials.json"));
		await credentials.modify("synthetic", async () => ({ type: "api_key", key: "fixture-key" }));
		await credentials.modify("opencode-go", async () => ({ type: "api_key", key: "fixture-plan-key" }));
		const log = new RequestLog({ store: RequestLogStore.open(join(dir, REQUEST_LOG_FILE)), log: () => undefined,
			billingFor: (provider) => requestBilling(credentials, models, provider),
		});
		const extension = log.extension("p", async () => ({ kind: "main", threadId: "main", workerId: null, taskId: null, scheduleId: null }));
		const beforeRequest = (extension.hooks?.[0] as { handlers: { beforeRequest: (request: unknown, api: unknown) => unknown } })
			.handlers.beforeRequest;
		const answer = (at: number, provider: string) => ({
			role: "assistant",
			provider,
			model: "m",
			timestamp: at,
			stopReason: "stop",
			content: [],
			usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 50_000, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		});
		const sent: unknown[] = [];
		let calls = 0;
		const models = {
			streamSimple: (model: { provider: string }, _context: unknown, options?: { onPayload?: (payload: unknown, model: unknown) => unknown }) => {
				calls += 1;
				const payload = { system: [{ type: "text", text: calls === 1 ? "one" : "two" }], messages: [] };
				const stream = {
					push(_event: unknown) {},
					result: () => result,
				};
				const result = Promise.resolve(options?.onPayload?.(payload, {})).then(() => {
					stream.push({ type: "start" });
					stream.push({ type: "text_delta", delta: "" });
					if (calls === 1) stream.push({ type: "thinking_delta", delta: "thinking" });
					return answer(calls * 1000, model.provider);
				});
				return stream;
			},
		} as unknown as Models;
		const observed = log.observeModels(models);
		const initialMessages: object[] = [{ role: "user", content: "Hi", timestamp: 1 }];
		const request = async (tagged: boolean, provider = "synthetic", cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, transcript = initialMessages) => {
			const messages = transcript.map((message) => ({ ...message }));
			if (tagged) await beforeRequest({ messages }, { conversationId: 1 });
			const stream = (observed.streamSimple as unknown as (...args: unknown[]) => { result(): Promise<unknown> })({ provider, cost }, { messages }, {
				onPayload: (payload: unknown) => {
					sent.push(payload);
					return undefined;
				},
			});
			await stream.result();
		};
		await request(true);
		await log.flush();
		await request(false);
		await credentials.modify("synthetic", async () => ({ type: "oauth", access: "fixture-access", refresh: "fixture-refresh", expires: 42 }));
		await request(true, "synthetic", { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 });
		const toolUpdate = [...initialMessages, answer(3000, "synthetic"), { role: "user", content: "Next", timestamp: 3001 }, {
			role: "system", content: "", timestamp: 3002,
			toolsRemoved: [{ name: "read" }, { name: "old_tool" }],
			toolsAdded: [{ name: "read", description: "New description" }, { name: "new_tool", description: "New tool" }],
		}];
		await request(true, "opencode-go", undefined, toolUpdate);
		await request(true, "opencode-go", undefined, toolUpdate);
		await log.flush();
		expect(sent).toHaveLength(5);
		expect(log.store.inspectorRows("p", 1).some(row => row.recordingId !== undefined)).toBe(false);
		const rows = log.store.rows({ from: 0, to: 10_000 });
		expect(rows[0]?.firstTokenMs).toBeNumber();
		expect(rows[0]?.streamEndMs).toBeNumber();
		expect(rows[1]?.firstTokenMs).toBeUndefined();
		expect(rows.map((row) => row.at)).toEqual([1000, 3000, 4000, 5000]);
		expect(rows.map((row) => [row.billing, row.priced])).toEqual([["api_key", false], ["subscription", true], ["plan_key", false], ["plan_key", false]]);
		expect(rows[1]?.changes).toEqual(["wire:system[0]"]);
		expect(rows[2]?.changes).toEqual(["update:tools", "tool:read", "tool+:new_tool", "tool-:old_tool"]);
		expect(rows[3]?.changes).toEqual(["update:tools"]);
		await log.close();
	});
});

describe("wakes", () => {
	const main = { kind: "main", scheduleId: null } as const;
	const worker = { kind: "worker", scheduleId: null } as const;
	const tail = (userTexts: string[], extra: Partial<Parameters<typeof wakeOf>[0]> = {}) => ({
		toolResults: 0,
		userTexts,
		firstTurn: false,
		repeated: false,
		...extra,
	});

	it("tells what woke the agent from the input's prefix and the conversation", () => {
		expect(wakeOf(tail(["Hello"]), main)).toBe("user");
		expect(wakeOf(tail([`${CHECK_IN_PREFIX}\n1 worker`]), main)).toBe("check_in");
		expect(wakeOf(tail(["[worker writer reported]\ndone"]), main)).toBe("worker_report");
		expect(wakeOf(tail(['[thread t1 finished] "x"']), main)).toBe("thread_finished");
		expect(wakeOf(tail(["[from main] hi"]), { kind: "thread", scheduleId: null })).toBe("thread_message");
		expect(wakeOf(tail(["[board] The user changed the board:"]), main)).toBe("board");
		expect(wakeOf(tail(["Do it"], { firstTurn: true }), worker)).toBe("brief");
		expect(wakeOf(tail(["Do it"], { firstTurn: true }), { kind: "worker", scheduleId: "nightly" })).toBe("schedule");
		expect(wakeOf(tail(["Also this"]), worker)).toBe("coordinator");
		expect(wakeOf(tail(["Hi"], { toolResults: 2 }), main)).toBe("continue");
		expect(wakeOf(tail([]), main)).toBe("retry");
		expect(wakeOf(tail(["Hello"], { repeated: true }), main)).toBe("retry");
	});

	it("reads what came in after the last answer", () => {
		const messages = [
			{ role: "system", content: "", sections: { context: "x" } },
			{ role: "user", content: "Hello" },
			{ role: "assistant", content: [] },
			{ role: "system", content: "", sections: { skills: "y" } },
			{ role: "user", content: [{ type: "text", text: "[check-in]\nall fine" }] },
		];
		expect(requestTail(messages)).toMatchObject({
			toolResults: 0,
			userTexts: ["[check-in]\nall fine"],
			firstTurn: false,
			updates: ["skills"],
			systemUpdates: 1,
		});
		expect(requestTail(messages.slice(0, 2))).toMatchObject({ firstTurn: true, systemUpdates: 0, userTexts: ["Hello"] });
	});
});

describe("prompt fingerprints", () => {
	const system = (sections: Record<string, string>, tools: string[]) => ({
		role: "system",
		content: "",
		sections,
		toolsAdded: tools.map((name) => ({ name, description: `${name} tool`, parameters: {} })),
		timestamp: 1,
	});
	const user = (text: string, timestamp = 2) => ({ role: "user", content: text, timestamp });

	it("names the section, tool and message that changed, and ignores what only moves", () => {
		const before = fingerprintRequest([system({ context: "a", skills: "b" }, ["read", "bash"]), user("Hi"), user("Next")]);
		// Timestamps are not sent, so a new one changes nothing.
		const same = fingerprintRequest([system({ context: "a", skills: "b" }, ["read", "bash"]), user("Hi", 99), user("Next"), user("More")]);
		expect(diffFingerprints(before, same)).toEqual([]);

		const changed = fingerprintRequest([system({ context: "A", memory: "m" }, ["bash", "write"]), user("Hi"), user("Edited")]);
		expect(diffFingerprints(before, changed, ["skills"])).toEqual([
			"section:context",
			"section+:memory",
			"section-:skills",
			"tool+:write",
			"tool-:read",
			"history:2/2",
			"update:skills",
		]);
		const reordered = fingerprintRequest([system({ context: "a", skills: "b" }, ["bash", "read"]), user("Hi"), user("Next")]);
		expect(diffFingerprints(before, reordered)).toEqual(["tools-order"]);
		const summarized = fingerprintRequest([system({ context: "a", skills: "b" }, ["read", "bash"]), user("The summary")]);
		expect(diffFingerprints(before, summarized)).toEqual(["restart"]);
	});

	it("compares the provider payload part by part without the moving cache markers", () => {
		const payload = (messages: unknown[], system = "S") => ({
			model: "m",
			system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
			messages,
		});
		const one = { role: "user", content: [{ type: "text", text: "a", cache_control: { type: "ephemeral" } }] };
		const oneClean = { role: "user", content: [{ type: "text", text: "a" }] };
		const two = { role: "user", content: "b" };
		const before = fingerprintRequest([user("a")], payload([one]));
		expect(diffFingerprints(before, fingerprintRequest([user("a"), user("b")], payload([oneClean, two])))).toEqual([]);
		expect(diffFingerprints(before, fingerprintRequest([user("a"), user("b")], payload([oneClean, two], "T")))).toEqual([
			"wire:system[0]",
		]);
	});
});

describe("cache stats", () => {
	const row = (overrides: Partial<RequestRow>): RequestRow => ({
		at: 0,
		projectId: "p",
		conversationId: 1,
		kind: "main",
		threadId: "main",
		workerId: null,
		taskId: null,
		scheduleId: null,
		provider: "anthropic",
		model: "claude-opus-4-5",
		stopReason: "stop",
		input: 10,
		cacheRead: 0,
		cacheWrite: 0,
		cacheWrite1h: 0,
		output: 100,
		cost: 0.01,
		costInput: 0,
		costCacheRead: 0,
		costCacheWrite: 0,
		costOutput: 0,
		promptTokens: 0,
		idleMs: null,
		missTokens: 0,
		missCost: 0,
		missReason: null,
		wake: "user",
		retention: "short",
		changes: [],
		source: "live",
		durationMs: null,
		...overrides,
	});

	it("finds exact subscription activity and ranks spenders from minute rollups", () => {
		const store = RequestLogStore.open(":memory:");
		try {
			const worker = { kind: "worker" as const, conversationId: 2, workerId: "writer", cost: .25, billing: "subscription" as const };
			store.insert(row({ ...worker, at: 61_000 }));
			store.insert(row({ ...worker, at: 62_000 }));
			store.insert(row({ kind: "thread", conversationId: 3, threadId: "nightly", scheduleId: "schedule", billing: "subscription", at: 63_000, cost: .75 }));
			store.insert(row({ at: 64_000, billing: "api_key", cost: 8 }));
			store.insert(row({ at: 33_000, billing: "subscription", cost: 5 }));
			expect(store.hasSubscriptionRequests("anthropic", 61_000, 63_000, "opus")).toBe(true);
			expect(store.hasSubscriptionRequests("anthropic", 61_000, 63_000, "sonnet")).toBe(false);
			expect(store.hasSubscriptionRequests("anthropic", 63_001, 65_000)).toBe(false);
			expect(store.subscriptionSpendersSince("anthropic", 61_500)).toEqual([
				{ projectId: "p", taskId: null, workerId: null, threadId: "nightly", role: "scheduled", model: "claude-opus-4-5", requests: 1, apiValue: .75 },
				{ projectId: "p", taskId: null, workerId: "writer", threadId: "main", role: "worker", model: "claude-opus-4-5", requests: 2, apiValue: .5 },
			]);
		} finally { store.close(); }
	});

	it("totals retained requests by worker conversation, not by a reused worker name or task", () => {
		const store = RequestLogStore.open(":memory:");
		try {
			const worker = { kind: "worker" as const, conversationId: 2, workerId: "reader", priced: true };
			store.insert(row({ ...worker, at: 1, taskId: "T1", cost: 0.25 }));
			store.insert(row({ ...worker, at: 2, taskId: "T2", cost: 0.5 }));
			store.insert(row({ ...worker, at: 3, priced: false, cost: 0 }));
			store.insert(row({ ...worker, at: 4, conversationId: 3 }));
			store.insert(row({ ...worker, at: 5, projectId: "other" }));
			store.insert(row({ ...worker, at: 6, purpose: "report_audit" }));
			expect(store.workerRequestTotals("p", 2)).toEqual({ requests: 3, cost: 0.75, unpriced: 1 });
			expect(store.workerRequestTotals("p", 4)).toEqual({ requests: 0, cost: 0, unpriced: 0 });
		} finally {
			store.close();
		}
	});

	it("refreshes the project fit after inserts and withholds estimates for narrow or inverted trends", () => {
		const store = RequestLogStore.open(":memory:");
		try {
			const latest = () => store.conversationActivity("p", 1, 100_000).modelSpeeds!;
			expect(latest()).toEqual([]);
			for (let i = 0; i < 10; i++) {
				store.insert(row({ at: i, input: 1000 + i, firstTokenMs: 200 + i, streamEndMs: 1000 }));
				store.insert(row({ at: i, model: "inverse", input: 500 * i, firstTokenMs: 800 - i * 50, streamEndMs: 1000 }));
			}
			const models = latest();
			expect(models.find(m => m.model === "inverse")!.ranges[0]).toMatchObject({ prompt: null, latencyMs: 775, latencySamples: 2, unavailable: "No reliable timing trend" });
			expect(models.find(m => m.model !== "inverse")!.ranges[0]).toMatchObject({ prompt: null, latencyMs: 204.5, latencySource: "all", unavailable: "Need more varied prompt sizes" });
		} finally { store.close(); }
	});

	it("fits latency and uncached prompt speed independently of generation and trims queue stalls", () => {
		const store = RequestLogStore.open(":memory:");
		try {
			const now = 40 * 86_400_000;
			for (let i = 0; i < 12; i++) {
				const firstTokenMs = i === 6 ? 90_000 : 200 + i * 500;
				store.insert(row({ at: now - 1000 - i, input: 0, cacheWrite: i * 1000, cacheRead: 99_000,
					firstTokenMs, streamEndMs: firstTokenMs + 2000, reasoning: 50, conversationId: 2 }));
			}
			const timed = { at: now - 100, firstTokenMs: 120, streamEndMs: 1000 };
			store.insert(row({ ...timed, stopReason: "error" }));
			store.insert(row({ ...timed, projectId: "other" }));
			store.insert(row({ ...timed, provider: "other", output: 1, at: now - 2 * 86_400_000 }));
			const speeds = store.conversationActivity("p", 1, now).modelSpeeds!;
			expect(speeds).toHaveLength(2);
			const hourly = speeds[0]!.ranges[0]!;
			expect(hourly.buckets).toHaveLength(24);
			expect(hourly.buckets.at(-1)).toMatchObject({ generation: 50, generationSamples: 12, prompt: 2000, latencyMs: 200, promptSamples: 11 });
			expect(speeds[1]!.ranges[0]!.latencyMs).toBeNull();
			expect(speeds[1]!.ranges[1]).toMatchObject({ generation: null, prompt: null, latencyMs: 120, latencySource: "small" });
		} finally { store.close(); }
	});

	it("reads a conversation's days, busiest day, longest quiet stretch and context over time in one pass", () => {
		const store = RequestLogStore.open(":memory:");
		try {
			const day = 24 * 60 * 60 * 1000;
			const now = new Date(2026, 11, 17, 12, 0, 0).getTime();
			const mine = { conversationId: 1, projectId: "p" };
			store.insert(row({ ...mine, at: now - 40 * day, promptTokens: 1 }));
			store.insert(row({ ...mine, at: now - 3 * day, promptTokens: 100 }));
			store.insert(row({ ...mine, at: now - 3 * day + 1000, promptTokens: 300 }));
			store.insert(row({ ...mine, at: now - 3 * day + 2000, promptTokens: 50 }));
			store.insert(row({ ...mine, at: now - 1000, promptTokens: 80 }));
			store.insert(row({ ...mine, at: now - 500, source: "keepWarm", promptTokens: 999 }));
			store.insert(row({ ...mine, at: now - 400, purpose: "report_audit", promptTokens: 999 }));
			store.insert(row({ conversationId: 2, projectId: "p", at: now - 300, promptTokens: 999 }));
			const activity = store.conversationActivity("p", 1, now);
			expect(activity.days).toHaveLength(30);
			expect(activity.days.at(-1)).toEqual({ day: "2026-12-17", requests: 1 });
			expect(activity.days.find((entry) => entry.requests === 3)?.requests).toBe(3);
			expect(activity.days.reduce((sum, entry) => sum + entry.requests, 0)).toBe(4);
			expect(activity.busiest?.requests).toBe(3);
			// The 40-day-old request to the one three days ago is the longest gap.
			expect(activity.longestQuietMs).toBe(37 * day);
			expect(activity.contextOverTime.map((point) => point.tokens)).toEqual([100, 300, 50, 80]);
			expect(store.conversationActivity("p", 9, now)).toMatchObject({ busiest: null, longestQuietMs: null, contextOverTime: [] });
		} finally { store.close(); }
	});

	it("thins a long climb to at most the limit, keeping each slice's peak so the drops still show", () => {
		const points = Array.from({ length: 1000 }, (_, index) => ({ at: index, tokens: (index % 100) * 10 }));
		const thinned = thinPoints(points, 0, 1000, 120);
		expect(thinned.length).toBeLessThanOrEqual(120);
		expect(Math.max(...thinned.map((point) => point.tokens))).toBe(990);
		expect(Math.min(...thinned.map((point) => point.tokens))).toBeLessThan(500);
		expect(thinPoints(points.slice(0, 5), 0, 1000, 120)).toHaveLength(5);
	});

	it("prices a one-hour cache with pi-ai's rates: idle misses within the hour saved, every write dearer", () => {
		const models = createHarnessModels({ credentials: { read: async () => undefined } as never });
		const rows = [
			row({ at: 0, cacheWrite: 100_000 }),
			// Ten minutes idle: 100k re-billed; a one-hour cache reads them instead and writes only the new 1k.
			row({ at: 600_000, cacheWrite: 101_000, idleMs: 600_000, missTokens: 100_000, missCost: 0.575, missReason: "idle" }),
			// Two hours idle: missed either way.
			row({ at: 7_800_000, cacheWrite: 102_000, idleMs: 7_200_000, missTokens: 101_000, missCost: 0.58, missReason: "idle" }),
			// Not a model with the longer cache.
			row({ provider: "openai-codex", model: "gpt-6.1-sol", cacheWrite: 0, cacheRead: 50_000 }),
		];
		const whatIf = longCacheWhatIf(rows, models);
		expect(whatIf).toMatchObject({ requests: 3, missesAvoided: 1, stillMissed: 1 });
		expect(whatIf.saved).toBeCloseTo(0.575, 6);
		// claude-opus-4-5 writes at $6.25/M for five minutes and twice the $5/M input for an hour: $3.75/M more.
		expect(whatIf.extraWriteCost).toBeCloseTo((3.75 * (100_000 + 1_000 + 102_000)) / 1_000_000, 6);
		expect(whatIf.net).toBeCloseTo(whatIf.saved - whatIf.extraWriteCost, 9);
	});

	it("leaves requests that had the one-hour cache out of its what-if, and only counts them", () => {
		const models = createHarnessModels({ credentials: { read: async () => undefined } as never });
		const rows = [
			// Asked for it (live), or wrote to it (read back, no retention): already on.
			row({ at: 0, cacheWrite: 100_000, cacheWrite1h: 100_000, retention: "long" }),
			row({ at: 1_200_000, cacheWrite: 101_000, cacheWrite1h: 101_000, retention: null, idleMs: 1_200_000, missTokens: 100_000, missCost: 0.5, missReason: "unexplained" }),
			// A worker still on five minutes, idle for ten.
			row({ conversationId: 2, kind: "worker", at: 0, cacheWrite: 50_000 }),
			row({ conversationId: 2, kind: "worker", at: 600_000, cacheWrite: 50_500, idleMs: 600_000, missTokens: 50_000, missCost: 0.3, missReason: "idle" }),
			// Codex asked for it too, but has no such cache: neither counted nor priced.
			row({ provider: "openai-codex", model: "gpt-6.1-sol", retention: "long", cacheRead: 50_000 }),
		];
		const whatIf = longCacheWhatIf(rows, models);
		expect(whatIf).toMatchObject({ alreadyLong: 2, requests: 2, missesAvoided: 1 });
		expect(whatIf.saved).toBeCloseTo(0.3, 6);
	});

	it("puts every request of a turn on the wake that started it", () => {
		const rows = [
			row({ at: 1, wake: "check_in", cost: 1, missTokens: 5000, missCost: 0.8, missReason: "idle" }),
			row({ at: 2, wake: "continue", cost: 0.5 }),
			row({ at: 3, wake: "user", cost: 0.25 }),
			row({ at: 4, wake: "continue", cost: 0.25 }),
			row({ at: 5, wake: "check_in", cost: 1 }),
		];
		expect(wakeGroups(rows)).toEqual([
			{ wake: "check_in", wakes: 2, turnCost: 2.5, misses: 1, missedCost: 0.8 },
			{ wake: "user", wakes: 1, turnCost: 0.5, misses: 0, missedCost: 0 },
		]);
		const stats = cacheStats({ rows, from: 0, to: 10, liveSince: null, projectNames: new Map([["p", "Project"]]) });
		expect(stats.totals).toMatchObject({ requests: 5, misses: 1, missedTokens: 5000 });
		expect(stats.byProject).toMatchObject([{ key: "p", label: "Project", requests: 5 }]);
		expect(stats.conversations).toHaveLength(1);
		expect(stats.days).toHaveLength(1);
	});
});
