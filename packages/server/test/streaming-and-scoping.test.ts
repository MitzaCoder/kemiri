import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { applyImmutable } from "@earendil-works/chord/delta";
import type { Op } from "@earendil-works/chord/delta";
import { LiveDoc, type ConversationView as DurableView, type TaskId } from "@earendil-works/pi-durable";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import type { ChordOp, ConversationView } from "@kemiri/protocol";
import { openBoard, saveTask } from "../src/board.ts";
import { ProviderOutageDoc } from "../src/provider-outage.ts";
import { RequestLogStore } from "../src/request-log-store.ts";
import { activityTracking } from "../src/task-activity.ts";
import { WatchWindow } from "../src/window.ts";
import { wireEntry } from "../src/wire.ts";
import { MAX_WORKER_SUMMARY_REPORT_CHARS, WorkersDoc } from "../src/workers.ts";
import { createSetup, errorOf, TestClient } from "./support.ts";

const cleanups: (() => Promise<void>)[] = [];
const clients: TestClient[] = [];

afterEach(async () => {
	for (const client of clients.splice(0)) client.close();
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function openClient(server: Awaited<ReturnType<typeof createSetup>>["server"], features?: readonly string[]): Promise<TestClient> {
	const client = await TestClient.open(server);
	clients.push(client);
	const hello = features
		? await client.request({ type: "hello", protocolVersion: 1, client: { name: "test", version: "1", features: [...features] } })
		: await client.hello();
	if (hello.type !== "hello") throw errorOf(hello);
	return client;
}

describe("per-token streaming watch efficiency", () => {
	it("skips warmStretches, ProviderOutageDoc snapshots, and entry rewiring on streamed token commits and scopes onWarmChange", async () => {
		const setup = await createSetup({ terminals: false });
		const projectDir2 = await mkdtemp(join(tmpdir(), "stream-p2-"));
		cleanups.push(setup.cleanup, () => rm(projectDir2, { recursive: true, force: true }));

		const client1 = await openClient(setup.server);
		const client2 = await openClient(setup.server);
		const added1 = await client1.request({ type: "projects.add", path: setup.projectDir });
		const added2 = await client1.request({ type: "projects.add", path: projectDir2 });
		if (added1.type !== "projects.add" || added2.type !== "projects.add") throw new Error("project add failed");
		const p1 = added1.project.id;
		const p2 = added2.project.id;

		const { runtime: r1 } = await setup.server.manager.open(p1);
		await setup.server.manager.open(p2);

		await r1.harness.commit(async tx => {
			for (let i = 0; i < 20; i++) {
				await tx.appendEntry(r1.conversation.id, {
					kind: "pi.assistant",
					model: [fauxAssistantMessage(`Entry ${i}`)],
				});
			}
		}, BACKGROUND_CONTEXT);

		const watch1 = await client1.request({ type: "conversation.watch", projectId: p1 });
		const watch2 = await client2.request({ type: "conversation.watch", projectId: p2 });
		if (watch1.type !== "conversation.watch" || watch2.type !== "conversation.watch") throw new Error("watch failed");

		const warmSpy = spyOn(setup.server.requestLog!.store, "warmStretches");
		const snapshotSpy = spyOn(r1.harness, "snapshot");
		const extSpy = spyOn(setup.server.manager.wireImages, "externalize");
		warmSpy.mockClear();
		snapshotSpy.mockClear();
		extSpy.mockClear();

		let replicated: ConversationView = watch1.view;
		let appliedCount = client1.messages.filter(m => m.type === "conversation.view").length;

		let text = "";
		for (let i = 0; i < 15; i++) {
			text += `chunk_${i} `;
			await r1.harness.commit(async tx => {
				const live = await tx.doc(LiveDoc, r1.conversation.id);
				live.generation = {
					attempt: 1,
					message: fauxAssistantMessage(text) as never,
				};
			}, BACKGROUND_CONTEXT);
			const nextView = await client1.waitFor(
				m => m.type === "conversation.view" && client1.messages.filter(x => x.type === "conversation.view").length > appliedCount,
			);
			const viewEvents = client1.messages.filter((m): m is Extract<typeof m, { type: "conversation.view" }> => m.type === "conversation.view");
			for (const event of viewEvents.slice(appliedCount)) {
				replicated = applyImmutable(replicated as never, event.ops as unknown as Op[]) as unknown as ConversationView;
			}
			appliedCount = viewEvents.length;
			expect(nextView.type).toBe("conversation.view");
		}

		expect(warmSpy).toHaveBeenCalledTimes(0);
		expect(snapshotSpy.mock.calls.filter(([doc]) => Object.is(doc, ProviderOutageDoc))).toHaveLength(0);
		expect(extSpy).toHaveBeenCalledTimes(0);
		expect((replicated.docs["pi.live"] as { generation?: { message?: { content?: Array<{ text?: string }> } } }).generation?.message?.content?.[0]?.text).toBe(text);

		// Saving a warm stretch on p1 must wake only p1's watch, not p2's watch.
		warmSpy.mockClear();
		setup.server.requestLog!.store.saveWarmStretch(p1, Number(r1.conversation.id), {
			id: "warm-1", anchorEntryId: 1, startedAt: 1000, lastAt: 2000, attempts: 1, refreshes: 1, cachedTokens: 500, cost: 0.01,
		});
		const warmUpdate = await client1.waitFor(
			m => m.type === "conversation.view" && client1.messages.filter(x => x.type === "conversation.view").length > appliedCount,
		);
		expect(warmUpdate.type).toBe("conversation.view");
		await Bun.sleep(40);
		expect(warmSpy).toHaveBeenCalledTimes(1);
		expect(warmSpy.mock.calls[0]).toEqual([p1, Number(r1.conversation.id)]);
		expect(client2.messages.filter(m => m.type === "conversation.view")).toHaveLength(0);

		// A ProviderOutageDoc commit on p1 refreshes outage only once.
		snapshotSpy.mockClear();
		await r1.harness.commit(async tx => {
			const doc = await tx.doc(ProviderOutageDoc, r1.conversation.id);
			doc.outage = { taskId: 1, provider: "faux", label: "Faux", startedAt: 1000, tries: 1, error: "network offline", retryAt: 5000 };
		}, BACKGROUND_CONTEXT);
		await Bun.sleep(40);
		expect(snapshotSpy.mock.calls.filter(([doc]) => Object.is(doc, ProviderOutageDoc))).toHaveLength(1);
	});

	it("forwards pure doc ops directly in WatchWindow without diffing entries and falls back cleanly on outage overlays", () => {
		const entries = Array.from({ length: 10 }, (_, i) => ({
			id: i + 1,
			conversationId: 1,
			kind: "pi.assistant",
			model: [fauxAssistantMessage(`msg ${i}`)],
		}));
		const wired = entries.map(e => wireEntry(e as never));
		const conversation = { id: 1 };
		const docs0 = { "pi.live": { run: { taskId: 7, first: 1, inputs: [], turns: 0 }, generation: { taskId: 7, message: { content: [{ type: "text", text: "Hello" }] } } } };
		const raw0 = { conversation, entries, docs: docs0 } as unknown as DurableView;

		const win = new WatchWindow();
		let replicated = win.initial(raw0, undefined, [], undefined, wired);

		const appendOp: ChordOp = ["a", ["docs", "pi.live", "generation", "message", "content", 0, "text"], " world"];
		const docs1 = applyImmutable({ docs: docs0 }, [appendOp as unknown as Op]).docs;
		const raw1 = { conversation, entries, docs: docs1 } as unknown as DurableView;
		const update1 = win.update(raw1, undefined, replicated.keepWarm, undefined, wired, [appendOp]);
		expect(update1.ops).toEqual([appendOp]);
		replicated = applyImmutable(replicated as never, update1.ops as unknown as Op[]) as unknown as ConversationView;
		expect(replicated).toEqual(update1.value);

		// With an outage overlay active, WatchWindow falls back to diffRevisions so providerOutage is patched cleanly.
		const outage = { taskId: 7, provider: "faux", label: "Faux", startedAt: 1000, tries: 1, error: "offline", retryAt: 9000 };
		const update2 = win.update(raw1, undefined, replicated.keepWarm, outage, wired);
		replicated = applyImmutable(replicated as never, update2.ops as unknown as Op[]) as unknown as ConversationView;
		expect((replicated.docs["pi.live"] as { providerOutage?: { label: string } }).providerOutage?.label).toBe("Faux");
		expect(replicated).toEqual(update2.value);
	});
});

describe("project-scoped broadcasts, worker lastReport cap, and overview caching", () => {
	it("sends board, worker, thread, and schedule pushes only to connections watching that project while keeping project.state global", async () => {
		const setup = await createSetup({ terminals: false });
		const projectDirB = await mkdtemp(join(tmpdir(), "scope-b-"));
		cleanups.push(setup.cleanup, () => rm(projectDirB, { recursive: true, force: true }));

		const admin = await openClient(setup.server);
		const addedA = await admin.request({ type: "projects.add", path: setup.projectDir });
		const addedB = await admin.request({ type: "projects.add", path: projectDirB });
		if (addedA.type !== "projects.add" || addedB.type !== "projects.add") throw new Error("add failed");
		const projectA = addedA.project.id;
		const projectB = addedB.project.id;
		await admin.request({
			type: "projects.configure",
			projectId: projectB,
			coordinatorModel: { provider: "faux", modelId: "faux-1" },
			workerModels: [{ provider: "faux", modelId: "faux-1", thinkingLevel: null }],
		});

		await setup.server.manager.open(projectA);
		const { runtime: runtimeB } = await setup.server.manager.open(projectB);

		const features = ["board-delta", "attention-later", "coordinator-messages", "request-attention"];
		const clientA = await openClient(setup.server, features);
		await clientA.request({ type: "board.get", projectId: projectA });
		await clientA.request({ type: "workers.list", projectId: projectA });
		await clientA.request({ type: "threads.list", projectId: projectA });
		await clientA.request({ type: "schedules.list", projectId: projectA });

		const clientB = await openClient(setup.server, features);
		await clientB.request({ type: "board.get", projectId: projectB });
		await clientB.request({ type: "workers.list", projectId: projectB });
		await clientB.request({ type: "threads.list", projectId: projectB });
		await clientB.request({ type: "schedules.list", projectId: projectB });
		await Bun.sleep(40);

		const startA = clientA.messages.length;
		const startB = clientB.messages.length;

		// Mutate Project B across board, workers, threads, and schedules.
		const longReport = `Header\n${"R".repeat(MAX_WORKER_SUMMARY_REPORT_CHARS * 4)}`;
		await runtimeB.harness.commit(async tx => {
			const board = await openBoard(tx, runtimeB.conversation.id);
			saveTask(board, {
				task: { title: "B task", description: "", acceptance: null, status: "in_progress", blockedBy: [], blockedReason: null, writeScopes: [] },
				author: "coordinator", now: new Date().toISOString(),
			});
			const workers = await tx.doc(WorkersDoc, runtimeB.conversation.id);
			workers.workers.fern = {
				id: "fern", title: "Big report worker", status: "done",
				model: { provider: "faux", modelId: "faux-1" }, thinkingLevel: null,
				isolation: "shared", workspacePath: null, conversationId: 99,
				taskId: "T1", spawnedByCallId: null,
				createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:01:00.000Z",
				lastReport: longReport, failure: null, anchorTaskId: 1,
			};
		}, BACKGROUND_CONTEXT);
		await runtimeB.threads.create({ title: "Area B", area: "Own B" }, "area-b");
		await setup.server.manager.saveSchedule(projectB, {
			title: "Daily B",
			brief: "Check B",
			enabled: true,
			spec: { kind: "daily", time: "09:00" },
			model: null,
			thinkingLevel: null,
			isolation: "shared",
			onReport: "review",
		});

		await clientB.waitFor(m => m.type === "board.delta" && m.projectId === projectB);
		const workersPushB = await clientB.waitFor(m => m.type === "workers.state" && m.projectId === projectB && m.workers.some(w => w.id === "fern"));
		await clientB.waitFor(m => m.type === "threads.state" && m.projectId === projectB && m.threads.some(t => t.title === "Area B"));
		await clientB.waitFor(m => m.type === "schedules.state" && m.projectId === projectB && m.schedules.length === 1);
		await Bun.sleep(50);

		// Client A receives zero project-B board/workers/threads/schedules pushes.
		const receivedByA = clientA.messages.slice(startA);
		expect(receivedByA.filter(m => m.type === "board.state" || m.type === "board.delta")).toHaveLength(0);
		expect(receivedByA.filter(m => m.type === "workers.state")).toHaveLength(0);
		expect(receivedByA.filter(m => m.type === "threads.state" || m.type === "threads.message")).toHaveLength(0);
		expect(receivedByA.filter(m => m.type === "schedules.state")).toHaveLength(0);
		// Sidebar summary (project.state) still reaches Client A.
		expect(receivedByA.some(m => m.type === "project.state" && m.project.id === projectB)).toBe(true);

		// Client B's workers.state caps lastReport while preserving full durable record.lastReport.
		expect(workersPushB.type).toBe("workers.state");
		if (workersPushB.type === "workers.state") {
			const fern = workersPushB.workers.find(w => w.id === "fern")!;
			expect(fern.lastReport!.length).toBe(MAX_WORKER_SUMMARY_REPORT_CHARS);
			expect(fern.lastReport!.endsWith("…")).toBe(true);
		}
		const durableWorker = (await runtimeB.workers.state()).workers.fern!;
		expect(durableWorker.lastReport).toBe(longReport);
		expect(clientB.messages.slice(startB).length).toBeGreaterThan(0);
	});

	it("pushes board updates to connections that opened an artifact trail from the cross-project library", async () => {
		const setup = await createSetup({ terminals: false });
		const projectDirB = await mkdtemp(join(tmpdir(), "scoping-studio-b-"));
		cleanups.push(setup.cleanup, () => rm(projectDirB, { recursive: true, force: true }));

		const admin = await openClient(setup.server);
		const addedA = await admin.request({ type: "projects.add", path: setup.projectDir });
		const addedB = await admin.request({ type: "projects.add", path: projectDirB });
		if (addedA.type !== "projects.add" || addedB.type !== "projects.add") throw new Error("add failed");
		const projectA = addedA.project.id;
		const projectB = addedB.project.id;
		await setup.server.manager.open(projectA);
		const { runtime: runtimeB } = await setup.server.manager.open(projectB);

		const notePath = join(projectDirB, "notes.md");
		await Bun.write(notePath, "# Studio note\n");
		const saved = await setup.server.manager.artifacts.save({
			projectId: projectB,
			sourcePath: notePath,
			title: "Studio note",
			threadId: "main",
			workerId: null,
			taskId: null,
		});

		const features = ["board-delta", "artifact-library", "attention-later", "request-attention"];
		const studioClient = await openClient(setup.server, features);
		// Open the cross-project library, then open Project B's artifact in Studio without ever calling board.get for B.
		const library = await studioClient.request({ type: "artifacts.library" });
		expect(library.type).toBe("artifacts.library");
		const trail = await studioClient.request({ type: "artifacts.trail", projectId: projectB, artifactId: saved.id });
		expect(trail.type).toBe("artifacts.trail");

		// Mutate Project A and Project B boards; Studio receives B's board push and not A's.
		const { runtime: runtimeA } = await setup.server.manager.open(projectA);
		await runtimeA.harness.commit(async tx => {
			const board = await openBoard(tx, runtimeA.conversation.id);
			saveTask(board, {
				task: { title: "Unrelated A task", description: "", acceptance: null, status: "todo", blockedBy: [], blockedReason: null, writeScopes: [] },
				author: "coordinator", now: new Date().toISOString(),
			});
		}, BACKGROUND_CONTEXT);
		await runtimeB.harness.commit(async tx => {
			const board = await openBoard(tx, runtimeB.conversation.id);
			saveTask(board, {
				task: { title: "Studio B task", description: "", acceptance: null, status: "done", blockedBy: [], blockedReason: null, writeScopes: [] },
				author: "user", now: new Date().toISOString(),
			});
		}, BACKGROUND_CONTEXT);

		const pushB = await studioClient.waitFor(m => (m.type === "board.state" || m.type === "board.delta") && m.projectId === projectB);
		expect(pushB.type === "board.state" || pushB.type === "board.delta").toBe(true);
		if (pushB.type === "board.state" || pushB.type === "board.delta") expect(pushB.projectId).toBe(projectB);
		await Bun.sleep(50);
		expect(studioClient.messages.some(m => (m.type === "board.state" || m.type === "board.delta") && m.projectId === projectA)).toBe(false);
	});

	it("does not run coordinatorOverview or overviewUsage on TaskLiveWatch live-only ticks", async () => {
		const setup = await createSetup({ terminals: false });
		cleanups.push(setup.cleanup);

		const client = await openClient(setup.server, ["board-delta", "attention-later"]);
		const added = await client.request({ type: "projects.add", path: setup.projectDir });
		if (added.type !== "projects.add") throw errorOf(added);
		const projectId = added.project.id;
		const { runtime } = await setup.server.manager.open(projectId);

		await runtime.harness.commit(async tx => {
			const board = await openBoard(tx, runtime.conversation.id);
			saveTask(board, {
				task: { title: "Live task", description: "", acceptance: null, status: "in_progress", blockedBy: [], blockedReason: null, writeScopes: [] },
				author: "coordinator", now: new Date().toISOString(),
			});
			const entry = await tx.appendEntry(runtime.conversation.id, { kind: "pi.assistant", model: [fauxAssistantMessage("init")] });
			const live = await tx.doc(LiveDoc, runtime.conversation.id);
			live.run = { first: entry.id, taskId: 1 as TaskId, inputs: [], turns: 0 };
			const actor = { id: `main:${runtime.conversation.id}:${entry.id}`, kind: "worker" as const, name: "moss", threadId: "main", conversationId: runtime.conversation.id, runId: String(entry.id) };
			activityTracking(board, "T1").sources[actor.id] = { actor, title: "Live task", state: "running", since: new Date().toISOString() };
		}, BACKGROUND_CONTEXT);

		await client.request({ type: "board.get", projectId });
		await client.request({ type: "overview.get", projectId, coordinatorId: null, subscribe: true });
		await Bun.sleep(60);

		const overviewSpy = spyOn(setup.server.manager, "coordinatorOverview");
		const usageSpy = spyOn(setup.server.requestLog!.store, "overviewUsage");
		overviewSpy.mockClear();
		usageSpy.mockClear();

		// Trigger a TaskLiveWatch live-only push (2s interval).
		await runtime.harness.commit(async tx => {
			const live = await tx.doc(LiveDoc, runtime.conversation.id);
			live.generation = { attempt: 1, message: fauxAssistantMessage("streaming live") as never };
		}, BACKGROUND_CONTEXT);

		const delta = await client.waitFor(m => m.type === "board.delta" && m.projectId === projectId && (m.taskLive?.length ?? 0) > 0, 5_000);
		expect(delta.type).toBe("board.delta");
		await Bun.sleep(100);
		expect(overviewSpy).toHaveBeenCalledTimes(0);
		expect(usageSpy).toHaveBeenCalledTimes(0);
	});

	it("caches RequestLogStore.overviewUsage SQLite aggregations until a new request is inserted or pruned", async () => {
		const dir = await mkdtemp(join(tmpdir(), "overview-cache-"));
		cleanups.push(() => rm(dir, { recursive: true, force: true }));
		const now = 1_700_000_000_000;
		const store = RequestLogStore.open(join(dir, "request-log.sqlite"), { now });
		cleanups.push(async () => store.close());

		const makeRow = (at: number, stopReason: string, projectId = "p1") => ({
			at, projectId, conversationId: 1, kind: "worker" as const,
			threadId: "main", workerId: "w1", taskId: "T1", scheduleId: null,
			provider: "faux", model: "faux-1", stopReason,
			input: 100, cacheRead: 0, cacheWrite: 0, cacheWrite1h: null, output: 50,
			cost: 0.02, costInput: 0.01, costCacheRead: 0, costCacheWrite: 0, costOutput: 0.01,
			promptTokens: 100, idleMs: null, missTokens: 0, missCost: 0, missReason: null,
			wake: null, retention: null, changes: null, source: "live" as const, durationMs: 100,
		});
		store.insert(makeRow(now, "stop", "p1"));

		const origQuery = Database.prototype.query;
		let sqlCalls = 0;
		Database.prototype.query = function (this: Database, ...args: unknown[]) {
			sqlCalls += 1;
			return origQuery.apply(this, args as Parameters<typeof origQuery>);
		} as typeof Database.prototype.query;
		try {
			const from = now - 6 * 86_400_000;
			sqlCalls = 0;
			const first = store.overviewUsage("p1", from, now + 1000, () => "main", ["main"]);
			expect(sqlCalls).toBe(4);
			expect(first.weekByTask.get("T1")?.apiValue).toBeCloseTo(0.02);

			// Repeated calls (e.g. multiple subscribed clients) hit the cache with 0 SQLite queries.
			sqlCalls = 0;
			const second = store.overviewUsage("p1", from, now + 2000, () => "main", ["main"]);
			const third = store.overviewUsage("p1", from, now + 3000, () => "main", ["main"]);
			expect(sqlCalls).toBe(0);
			expect(second.weekByTask.get("T1")?.apiValue).toBeCloseTo(0.02);
			expect(third.modelRequestsByCoordinator.get("main")).toBeUndefined();

			// Insert on a different project does not invalidate p1.
			store.insert(makeRow(now + 3500, "error", "p2"));
			sqlCalls = 0;
			store.overviewUsage("p1", from, now + 4000, () => "main", ["main"]);
			expect(sqlCalls).toBe(0);

			// Insert on p1 invalidates p1 immediately.
			store.insert(makeRow(now + 4500, "error", "p1"));
			sqlCalls = 0;
			const fourth = store.overviewUsage("p1", from, now + 5000, () => "main", ["main"]);
			expect(sqlCalls).toBe(4);
			expect(fourth.modelRequestsByCoordinator.get("main")?.errors).toBe(1);
		} finally {
			Database.prototype.query = origQuery;
		}
	});
});
