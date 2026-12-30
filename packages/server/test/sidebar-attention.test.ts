import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Board, WorkerSummary, ProjectAttention, ThreadSummary } from "@kemiri/protocol";
import { actionableFailures, boardAttention, needsYouFailures, needsYouRows, projectFailureAttention, projectNeedsYouCount, EMPTY_ATTENTION, ProjectAttentionStore } from "../src/sidebar-attention.ts";
import { createSetup, TestClient, type TestSetup } from "./support.ts";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { BoardDoc, askQuestion, boardView, emptyBoardState, saveTask, settleQuestion, writeReport } from "../src/board.ts";
import { WorkersDoc, type WorkerRecord } from "../src/workers.ts";
import { readStoredAttention } from "../src/sidebar-attention-migration.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

test("launcher total counts the sidebar categories, not active or quiet work", () => {
	const attention = { ...EMPTY_ATTENTION, questions: 2, warnings: 1, stepsTasks: 3, reviewTasks: 4,
		failedWorkers: 2, failedThreads: 1, failedCoordinators: 1, waitingTasks: 20, runningWorkers: 10, laterItems: 5 };
	expect(projectNeedsYouCount("open", false, undefined, attention)).toBe(14);
	expect(projectNeedsYouCount("failed", false, undefined, attention)).toBe(15);
	expect(projectNeedsYouCount("failed", true, undefined, attention)).toBe(0);
});

test("questions and warnings are separate, and a question on a reviewed task is one item; only review and dated waits count", () => {
	const summary = boardAttention({
		questions: [
			{ status: "open", taskId: "T1" }, { status: "open", kind: "warning", taskId: "T2" },
			{ status: "answered" }, { status: "withdrawn", kind: "warning" },
		],
		tasks: [
			{ id: "T1", status: "review" }, { id: "T2", status: "blocked" },
			{ status: "waiting", waiting: { until: "2026-11-20T08:00:00Z" } },
			{ status: "waiting", waiting: { until: "2026-11-16T08:00:00Z" } }, { status: "waiting" },
			{ status: "done", waiting: { until: "2026-11-10T08:00:00Z" } },
		],
	} as Board);
	expect(summary).toEqual({ questions: 1, warnings: 1, reviewTasks: 0, waitingTasks: 3, nextReturnAt: "2026-11-16T08:00:00Z", questionTaskId: "T1", warningTaskId: "T2", reviewTaskId: null, stepsTasks: 0, stepsTaskId: null });
});

test("steps count once instead of review, using the board’s attention precedence and order", () => {
	const state = { ...emptyBoardState(), taskStateEnabled: true };
	const now = "2026-11-16T08:00:00.000Z";
	const add = (status: "todo" | "review" | "done", steps: string) => {
		const { after: task } = saveTask(state, {
			author: "user", now, task: { title: "Print the sign", status, description: "", acceptance: null, blockedBy: [], blockedReason: null, writeScopes: [] },
		});
		writeReport(state, { taskId: task.id, now, by: { author: "coordinator", threadId: "main", workerId: null }, sections: { steps } });
		return task.id;
	};
	const first = add("review", "1. Print the sign.");
	add("todo", "1. Put the sign at the till.");
	const review = add("review", "");
	add("done", "1. Old steps should not count.");
	const questionTask = add("review", "1. Wait for the answer first.");
	state.questions.push({ id: "Q1", kind: "question", status: "open", taskId: questionTask, askedAt: now, answeredAt: null, answer: null, revision: 1, text: "Which sign?", options: [] });
	const board = boardView(state, Date.parse(now), false);
	const attention = boardAttention(board);
	expect(attention).toMatchObject({ stepsTasks: 2, stepsTaskId: first, reviewTasks: 1, reviewTaskId: review, questions: 1 });
	expect(attention.stepsTasks! + attention.reviewTasks + attention.questions).toBe(board.tasks.filter(task => task.state?.group === "needs_you").length);
});

test("failed workers and jobs only count on open tasks or without a task", () => {
	const tasks = [
		{ id: "T1", status: "done" }, { id: "T2", status: "dropped" },
		{ id: "T3", status: "todo", archived: true },
		{ id: "T4", status: "blocked", state: { kind: "failed", group: "needs_you" }, ownerThreadId: "shop" },
		{ id: "T5", status: "blocked" },
	] as Board["tasks"];
	const worker = (id: string, taskId: string | null, status = "failed") =>
		({ id, title: id, status, taskId, updatedAt: "1", conversationId: 1 } as WorkerSummary);
	const job = (id: string, taskId: string | null, archived = false) =>
		({ id, title: id, status: "failed", kind: "job", archived, taskId, updatedAt: "1", conversationId: 1 } as ThreadSummary);
	const workers = [worker("closed", "T1"), worker("dropped", "T2"), worker("archived-task", "T3"), worker("missing-task", "T6"),
		worker("open", "T4"), worker("loose", null), worker("released", null, "done"), worker("running", null, "running")];
	const threads = [job("closed-job", "T1"), job("open-job", "T4"), job("another-job", "T5"), job("archived-job", null, true), job("loose-job", null),
		{ id: "shop", kind: "coordinator", status: "idle" } as ThreadSummary];
	const failures = actionableFailures(tasks, workers, threads);
	expect(failures.map(row => row.failure.title)).toEqual(["open", "loose", "open-job", "another-job", "loose-job"]);
	const rows = needsYouRows({ tasks, questions: [] });
	expect(needsYouFailures([], failures).own.map(row => row.failure.title)).toEqual(["open", "loose", "another-job", "loose-job"]);
	expect(needsYouFailures(rows, failures).own.map(row => row.failure.title)).toEqual(["loose", "another-job", "loose-job"]);
	expect(failures.find(row => row.failure.title === "open")?.coordinatorId).toBe("shop");
	expect(projectFailureAttention(workers, failures, rows)).toMatchObject({ runningWorkers: 1, failedWorkers: 2, failedWorkerTaskId: "T4", failedThreads: 2, failedThreadId: "another-job" });
	const loose = failures.find(row => row.failure.title === "loose")!;
	const acknowledged = { [loose.sourceKey]: loose.failure.id };
	expect(actionableFailures(tasks, workers, threads, acknowledged).some(row => row.failure.title === "loose")).toBe(false);
	const later = { ...worker("loose", null), updatedAt: "2" };
	expect(actionableFailures(tasks, [later], [], acknowledged)).toHaveLength(1);
});

test("summary store deduplicates, serializes and clears stale running counts on restart", async () => {
	const root = await mkdtemp(join(tmpdir(), "sidebar-attention-"));
	cleanups.push(() => rm(root, { recursive: true, force: true }));
	const store = new ProjectAttentionStore(() => root);
	expect(await store.read("p")).toBeUndefined();
	expect(store.update("p", { ...EMPTY_ATTENTION, questions: 1, runningWorkers: 3 })).toBe(true);
	expect(store.update("p", { questions: 1 })).toBe(false);
	store.update("p", { reviewTasks: 2 });
	await store.flush();
	expect(await new ProjectAttentionStore(() => root).read("p")).toEqual({ ...EMPTY_ATTENTION, questions: 1, runningWorkers: 0, reviewTasks: 2 });
	await Bun.write(join(root, "attention.json"), '{"questions":-1}');
	expect(await new ProjectAttentionStore(() => root).read("p")).toBeUndefined();
});

async function setup(): Promise<{ test: TestSetup; client: TestClient; id: string }> {
	const test = await createSetup({ boardEditDebounceMs: 60_000 });
	cleanups.push(() => test.cleanup());
	const client = await TestClient.open(test.server);
	cleanups.push(async () => client.close());
	await client.request({ type: "hello", protocolVersion: 1 });
	const added = await client.request({ type: "projects.add", path: test.projectDir });
	if (added.type !== "projects.add") throw Error(JSON.stringify(added));
	return { test, client, id: added.project.id };
}

async function waitAttention(client: TestClient, id: string, accept: (summary: ProjectAttention) => boolean) {
	return client.waitFor((message) => message.type === "project.state" && message.project.id === id && message.project.attention !== undefined && accept(message.project.attention));
}

test("board review/wait changes push without a conversation/board subscription; survive restart closed", async () => {
	const { test, client, id } = await setup();
	const save = await client.request({ type: "board.task.save", projectId: id, task: { title: "Check contrast", description: "", acceptance: null, refs: [], status: "review", blockedBy: [], blockedReason: null, writeScopes: [] } });
	expect(save.type).toBe("board.task.save");
	const review = await waitAttention(client, id, (summary) => summary.reviewTasks === 1);
	expect(review.type).toBe("project.state");
	const board = await client.request({ type: "board.get", projectId: id });
	if (board.type !== "board.get") throw Error(JSON.stringify(board));
	const task = board.board.tasks[0]!;
	await client.request({ type: "board.task.save", projectId: id, taskId: task.id, expectedRevision: task.revision, task: { ...task, status: "waiting", waitingFor: "Release", waitUntil: "2099-11-16T08:00:00Z" } });
	await waitAttention(client, id, (summary) => summary.reviewTasks === 0 && summary.waitingTasks === 1);
	await test.restart();
	const next = await TestClient.open(test.server);
	cleanups.push(async () => next.close());
	await next.request({ type: "hello", protocolVersion: 1 });
	const list = await next.request({ type: "projects.list" });
	if (list.type !== "projects.list") throw Error(JSON.stringify(list));
	expect(list.projects[0]?.state).toBe("closed");
	expect(list.projects[0]?.attention?.waitingTasks).toBe(1);
	expect(list.projects[0]?.attention?.nextReturnAt).toBe("2099-11-16T08:00:00.000Z");
});


test("question/warning and answer pushes are separate without board subscriptions", async () => {
    const { test, client, id } = await setup();
    const { runtime } = await test.server.manager.open(id);
    await runtime.harness.commit(async (tx) => {
        const board = await tx.doc(BoardDoc, runtime.conversation.id);
        askQuestion(board, { text: "Which rollout?", options: [], taskId: null, now: new Date().toISOString() });
        askQuestion(board, { text: "Watch quota", options: [], taskId: null, kind: "warning", now: new Date().toISOString() });
    }, BACKGROUND_CONTEXT);
    await waitAttention(client, id, (summary) => summary.questions === 1 && summary.warnings === 1);
    await runtime.harness.commit(async (tx) => {
        const board = await tx.doc(BoardDoc, runtime.conversation.id);
        settleQuestion(board, { questionId: "Q1", answer: "Pilot", now: new Date().toISOString() });
    }, BACKGROUND_CONTEXT);
    await waitAttention(client, id, (summary) => summary.questions === 0 && summary.warnings === 1);
});

test("worker failure reaches projects subscription without a worker watch", async () => {
    const { test, client, id } = await setup();
    const model = { provider: "faux", modelId: "faux-1" };
    await client.request({ type: "projects.configure", projectId: id, coordinatorModel: model, workerModels: [model] });
    test.faux.setResponses(Array.from({ length: 30 }, () => async (context) => {
        const last = context.messages.findLast((message) => message.role !== "system");
        const text = JSON.stringify(last?.content);
        if (text.includes("WORKER_FAIL")) throw Error("Test worker failure");
        if (last?.role !== "toolResult" && text.includes("Delegate")) return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "broken", task: "WORKER_FAIL", isolation: "shared", model })], { stopReason: "toolUse" });
        return fauxAssistantMessage("Noted.");
    }));
    await client.request({ type: "conversation.submit", projectId: id, requestId: "delegate", content: "Delegate" });
    await waitAttention(client, id, (summary) => summary.failedWorkers === 1 && summary.runningWorkers === 0);
});

test("closed work drops out of both live counts and the rebuilt cache; dismissing preserves worker history", async () => {
	const { test, client, id } = await setup();
	const { runtime } = await test.server.manager.open(id);
	const taskInput = { title: "Print price cards", description: "", acceptance: null, refs: [], blockedBy: [], blockedReason: null, writeScopes: [] };
	const task = await runtime.board.saveTask({ task: { ...taskInput, status: "todo" } }, "user");
	const model = { provider: "faux", modelId: "faux-1" };
	const now = new Date().toISOString();
	await runtime.harness.commit(async tx => {
		const doc = await tx.doc(WorkersDoc, runtime.conversation.id);
		for (const [workerId, taskId] of [["print", task.id], ["check-labels", null]] as const) {
			doc.workers[workerId] = { id: workerId, title: workerId, status: "failed", taskId, model, thinkingLevel: null,
				conversationId: runtime.conversation.id, anchorTaskId: 0, isolation: "shared", workspacePath: null,
				spawnedByCallId: null, createdAt: now, updatedAt: now, lastReport: null, failure: "Synthetic failure" } satisfies WorkerRecord;
		}
	}, BACKGROUND_CONTEXT);
	await waitAttention(client, id, attention => attention.failedWorkers === 2);
	for (const [workerId, taskId] of [["print", task.id], ["check-labels", null]] as const) await test.server.notifications.deliver({
		kind: "worker_failed", title: "Synthetic failure", body: "Check the sample", projectId: id, workerId,
		alertTaskId: taskId, key: `failure:${workerId}`,
	});
	const close = await client.request({ type: "board.task.save", projectId: id, taskId: task.id, expectedRevision: task.revision, task: { ...taskInput, status: "done" } });
	expect(close.type).toBe("board.task.save");
	await waitAttention(client, id, attention => attention.failedWorkers === 1);
	expect((await test.server.notifications.recent(0))?.events).toContainEqual(expect.objectContaining({ type: "alert", resolved: true, alert: expect.objectContaining({ key: "failure:print" }) }));
	expect((await test.server.notifications.recent(0))?.events).toContainEqual(expect.objectContaining({ type: "alert", resolved: false, alert: expect.objectContaining({ key: "failure:check-labels" }) }));
	const list = await client.request({ type: "threads.list", projectId: id });
	if (list.type !== "threads.list") throw Error(JSON.stringify(list));
	const main = list.threads.find(thread => thread.main)!;
	expect(main.attention?.failed).toBe(1);
	expect(main.attentionFailures).toMatchObject([{ kind: "worker", workerId: "check-labels", threadId: "main" }]);
	const dismiss = await client.request({ type: "threads.acknowledgeFailure", projectId: id, failureId: main.attentionFailures![0]!.id });
	expect(dismiss.type).toBe("threads.acknowledgeFailure");
	await waitAttention(client, id, attention => attention.failedWorkers === 0);
	expect((await test.server.notifications.recent(0))?.events).toContainEqual(expect.objectContaining({ type: "alert", resolved: true, alert: expect.objectContaining({ key: "failure:check-labels" }) }));
	expect(await client.request({ type: "threads.list", projectId: id })).toMatchObject({ threads: [{ attention: { failed: 0 }, attentionFailures: [] }] });
	expect(await client.request({ type: "workers.list", projectId: id })).toMatchObject({ workers: [
		{ id: "check-labels", status: "failed" }, { id: "print", status: "failed" },
	] });
	await test.server.stop();
	const projectDir = join(test.dataDir, "projects", id);
	await Bun.write(join(projectDir, "attention.json"), JSON.stringify({ ...EMPTY_ATTENTION, failedCoordinators: undefined, failedWorkers: 2 }));
	await test.restart();
	const reopened = await TestClient.open(test.server);
	cleanups.push(async () => reopened.close());
	await reopened.hello();
	expect(await reopened.request({ type: "projects.list" })).toMatchObject({ projects: [{ state: "closed", attention: { failedWorkers: 0 } }] });
});

test("acknowledging General's failed reply clears attention without changing its transcript status", async () => {
	const { test, client, id } = await setup();
	await client.request({ type: "projects.configure", projectId: id, coordinatorModel: { provider: "faux", modelId: "faux-1" } });
	test.faux.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: "Synthetic provider error" })]);
	await client.request({ type: "conversation.submit", projectId: id, requestId: "error", content: "Try the sample reply" });
	await waitAttention(client, id, attention => attention.failedCoordinators === 1);
	const list = await client.request({ type: "threads.list", projectId: id });
	if (list.type !== "threads.list") throw Error(JSON.stringify(list));
	const failed = list.threads[0]?.attentionFailures?.[0];
	expect(failed).toMatchObject({ kind: "coordinator", threadId: "main" });
	await client.request({ type: "threads.acknowledgeFailure", projectId: id, failureId: failed!.id });
	expect((await test.server.notifications.recent(0))?.events).toContainEqual(expect.objectContaining({ type: "alert", resolved: true, alert: expect.objectContaining({ kind: "coordinator_failed" }) }));
	expect(await client.request({ type: "threads.list", projectId: id })).toMatchObject({
		threads: [{ status: "failed", attention: { failed: 0 }, attentionFailures: [] }],
	});
});

test("one-time upgrade reads closed durable boards without opening a Harness", async () => {
    const { test, client, id } = await setup();
    await client.request({ type: "board.task.save", projectId: id, task: { title: "Review", description: "", acceptance: null, refs: [], status: "review", blockedBy: [], blockedReason: null, writeScopes: [] } });
    await waitAttention(client, id, (summary) => summary.reviewTasks === 1);
    await test.server.stop();
    const file = join(test.dataDir, "projects", id, "attention.json");
    await rm(file);
    expect((await readStoredAttention(join(test.dataDir, "projects", id, "session.sqlite"))).reviewTasks).toBe(1);
    await test.restart();
    const next = await TestClient.open(test.server);
    cleanups.push(async () => next.close());
    await next.hello();
    const list = await next.request({ type: "projects.list" });
    if (list.type !== "projects.list") throw Error(JSON.stringify(list));
    expect(list.projects[0]?.state).toBe("closed");
    expect(list.projects[0]?.attention?.reviewTasks).toBe(1);
});

test("backfills steps in a saved pre-steps project summary without opening the project", async () => {
	const { test, client, id } = await setup();
	const saved = await client.request({ type: "board.task.save", projectId: id, task: { title: "Print the sign", description: "", acceptance: null, status: "review", blockedBy: [], blockedReason: null, writeScopes: [] } });
	if (saved.type !== "board.task.save") throw Error(JSON.stringify(saved));
	const { runtime } = await test.server.manager.open(id);
	await runtime.harness.commit(async tx => {
		const board = await tx.doc(BoardDoc, runtime.conversation.id);
		writeReport(board, { taskId: saved.task.id, now: new Date().toISOString(), by: { author: "coordinator", threadId: "main", workerId: null }, sections: { steps: "1. Print the sign." } });
	}, BACKGROUND_CONTEXT);
	await waitAttention(client, id, summary => summary.stepsTasks === 1 && summary.reviewTasks === 0);
	await test.server.stop();
	const { stepsTasks, stepsTaskId, ...old } = EMPTY_ATTENTION;
	await Bun.write(join(test.dataDir, "projects", id, "attention.json"), JSON.stringify({ ...old, reviewTasks: 1, reviewTaskId: saved.task.id }));
	await test.restart();
	const next = await TestClient.open(test.server);
	cleanups.push(async () => next.close());
	await next.hello();
	const list = await next.request({ type: "projects.list" });
	if (list.type !== "projects.list") throw Error(JSON.stringify(list));
	expect(list.projects[0]).toMatchObject({ state: "closed", attention: { stepsTasks: 1, stepsTaskId: saved.task.id, reviewTasks: 0, reviewTaskId: null } });
});

test("refreshes old per-part counts for an unopened project", async () => {
 const { test, client, id } = await setup();
 const { runtime } = await test.server.manager.open(id);
 await runtime.harness.commit(async tx => {
  const board = await tx.doc(BoardDoc, runtime.conversation.id);
  const now = new Date().toISOString();
  const add = (title: string, parent?: string) => saveTask(board, { author: "user", now,
   task: { title, description: "", acceptance: null, status: "todo", blockedBy: [], blockedReason: null, writeScopes: [], ...(parent ? { parent } : {}) } }).after;
  const request = add("Pack the order");
  for (const title of ["Print labels", "Print inserts"]) {
   const part = add(title, request.id);
   writeReport(board, { taskId: part.id, now, by: { author: "coordinator", threadId: "main", workerId: null }, sections: { steps: "1. Approve the proof." } });
  }
 }, BACKGROUND_CONTEXT);
 await waitAttention(client, id, summary => summary.stepsTasks === 1);
 await test.server.stop();
 await Bun.write(join(test.dataDir, "projects", id, "attention.json"), JSON.stringify({ ...EMPTY_ATTENTION, stepsTasks: 2, stepsTaskId: "T2" }));
 await test.restart();
 const reopened = await TestClient.open(test.server);
 cleanups.push(async () => reopened.close());
 await reopened.hello();
 const list = await reopened.request({ type: "projects.list" });
 if (list.type !== "projects.list") throw Error(JSON.stringify(list));
 expect(list.projects[0]).toMatchObject({ state: "closed", attention: { stepsTasks: 1, stepsTaskId: "T2" } });
});

test("waiting date passes while server is off: compact deadline wakes just that project into review", async () => {
    let now = Date.parse("2026-11-15T08:00:00Z");
    const test = await createSetup({ now: () => now, boardEditDebounceMs: 60_000 });
    cleanups.push(() => test.cleanup());
    const client = await TestClient.open(test.server);
    cleanups.push(async () => client.close());
    await client.hello();
    const added = await client.request({ type: "projects.add", path: test.projectDir });
    if (added.type !== "projects.add") throw Error(JSON.stringify(added));
    const id = added.project.id;
    await client.request({ type: "board.task.save", projectId: id, task: { title: "Release", description: "", acceptance: null, refs: [], status: "waiting", waitingFor: "Release approval", waitUntil: "2026-11-16T08:00:00Z", blockedBy: [], blockedReason: null, writeScopes: [] } });
    await waitAttention(client, id, (summary) => summary.waitingTasks === 1);
    await test.server.stop();
    now = Date.parse("2026-11-17T08:00:00Z");
    await test.restart();
    const next = await TestClient.open(test.server);
    cleanups.push(async () => next.close());
    await next.hello();
    // The callback may beat the socket connection, so read the projects subscription's snapshot too.
    for (let attempt = 0; attempt < 100; attempt++) {
        const list = await next.request({ type: "projects.list" });
        if (list.type === "projects.list" && list.projects[0]?.attention?.reviewTasks === 1) {
            expect(list.projects[0]?.attention?.waitingTasks).toBe(0);
            return;
        }
        await Bun.sleep(20);
    }
    throw Error("Waiting task did not return to review");
});


test("failed background thread is pushed independently of main coordinator activity", async () => {
    const { test, client, id } = await setup();
    const model = { provider: "faux", modelId: "faux-1" };
    await client.request({ type: "projects.configure", projectId: id, coordinatorModel: model, workerModels: [model] });
    await client.request({ type: "board.task.save", projectId: id, task: { title: "Background work", description: "", acceptance: null, refs: [], status: "todo", blockedBy: [], blockedReason: null, writeScopes: [] } });
    test.faux.setResponses(Array.from({ length: 30 }, () => async (context) => {
        const last = context.messages.findLast((message) => message.role !== "system");
        const text = JSON.stringify(last?.content);
        if (text.includes("THREAD_FAIL")) throw Error("Test thread failure");
        if (last?.role !== "toolResult" && text.includes("Start background")) return fauxAssistantMessage([fauxToolCall("thread_start", { title: "Broken background", brief: "THREAD_FAIL", taskId: "T1", model })], { stopReason: "toolUse" });
        return fauxAssistantMessage("Noted.");
    }));
    await client.request({ type: "conversation.submit", projectId: id, requestId: "background", content: "Start background" });
    const failure = await waitAttention(client, id, (summary) => summary.failedThreads === 1);
    if (failure.type !== "project.state") throw Error("Wrong message");
    expect(failure.project.attention?.failedThreadId).not.toBeNull();
    expect(failure.project.attention?.failedWorkers).toBe(0);
});
