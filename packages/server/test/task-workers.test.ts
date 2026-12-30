/** task-workers: one row per worker of a task, one count for a request, and quiet times that begin and end by themselves. */
import type { Harness, LiveState } from "@earendil-works/pi-durable";
import type { Board, BoardTask, BoardTaskWorker } from "@kemiri/protocol";
import { describe, expect, it } from "bun:test";
import { applyBoardDelta } from "../../client/src/board-delta.ts";
import { boardChanges } from "../src/board-delta.ts";
import { boardView, emptyBoardState, normalizeBoard, saveTask, type BoardState } from "../src/board.ts";
import type { RunningCommand } from "../src/command-meter.ts";
import { activityTracking, endActivitySource, setActivityPhase, type TaskActivitySource } from "../src/task-activity.ts";
import { TaskLiveWatch, type WorkerFactSources } from "../src/task-live-watch.ts";
import { ENDED_WORKERS_SHOWN, taskWorkerFacts, TaskWorkerRuns, type WorkerMoment, type WorkerRecordFacts } from "../src/task-workers.ts";
import { workerQuiet } from "../src/worker-waits.ts";

const START = Date.UTC(2026, 5, 1, 12);
const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString();
const model = { provider: "faux", modelId: "faux-1" };

function sampleBoard() {
 const state = normalizeBoard(emptyBoardState());
 state.taskActivityEnabled = state.taskStateEnabled = state.taskLiveEnabled = true;
 const add = (title: string, parent?: string) => { const { after } = saveTask(state, { task: { title, description: "", acceptance: null, status: "in_progress",
  blockedBy: [], blockedReason: null, writeScopes: [], ...(parent ? { parent } : {}) }, author: "coordinator", now: at(0) }); return state.tasks.find(task => task.id === after.id)!; };
 const settle = (id: string, status: "done" | "dropped") => { const task = state.tasks.find(task => task.id === id)!; task.status = status; task.settledAt = at(30); };
 const run = (taskId: string, name: string, conversationId: number, minutes: number, change: Partial<TaskActivitySource> = {}, runId = "1") => {
  const id = `main:${conversationId}:${runId}`;
  const source: TaskActivitySource = { actor: { id, kind: "worker", name, threadId: "main", conversationId, runId }, state: "running", since: at(minutes), title: `Job of ${name}`, ...change };
  activityTracking(state, taskId).sources[id] = source;
  return source;
 };
 return { state, add, settle, run };
}

function factsOf(state: BoardState, moments: Record<string, WorkerMoment> = {}, records: Record<number, WorkerRecordFacts> = {}) {
 const board = boardView(state, START, true);
 return taskWorkerFacts(board, new TaskWorkerRuns(state), new Map(), { recordOf: id => records[id], momentOf: source => moments[source.actor.name] });
}
const names = (workers: BoardTaskWorker[] | undefined) => workers?.map(({ name, state }) => `${name} ${state}`);

describe("the workers of a task", () => {
 it("lists two workers on one task with their own plan and state, the oldest run first", () => {
  const { state, add, run } = sampleBoard();
  const task = add("Order ahead");
  run(task.id, "web", 11, 5, { livePlan: [{ text: "Draw the grid", status: "done" }, { text: "Test it", status: "doing" }] });
  run(task.id, "server", 10, 2, { livePlan: [{ text: "Save the times", status: "doing" }] });
  const quiet = { kind: "command", text: "Its command has printed nothing", since: at(6) };
  const workers = factsOf(state, { web: { quiet, pulse: { label: "Running tests", since: at(5) } } }, { 11: { model, thinkingLevel: "high", status: "running" } }).get(task.id)?.workers;
  expect(names(workers)).toEqual(["server working", "web quiet"]);
  expect(workers?.[1]).toEqual({ id: "main:11", name: "web", threadId: "main", conversationId: 11, title: "Job of web", model, thinkingLevel: "high",
   runStartedAt: at(5), state: "quiet", quiet, pulse: { label: "Running tests", since: at(5) }, plan: [{ text: "Draw the grid", status: "done" }, { text: "Test it", status: "doing" }] });
 });

 it("keeps one row and the start of the run through a phase, an end, a stop and a restart", () => {
  const { state, add, run } = sampleBoard();
  const task = add("Order ahead");
  const source = run(task.id, "web", 11, 5);
  const tracking = activityTracking(state, task.id);
  setActivityPhase(tracking, source.actor.id, "testing", at(9));
  expect(factsOf(state).get(task.id)?.workers).toEqual([expect.objectContaining({ runStartedAt: at(5), phase: "testing", state: "working" })]);
  endActivitySource(tracking, source.actor.id, at(12));
  const records = { 11: { model, thinkingLevel: null, status: "stopped" as const, taskId: task.id } };
  expect(factsOf(state, {}, records).get(task.id)?.workers).toEqual([expect.objectContaining({ id: "main:11", runStartedAt: at(5), endedAt: at(12), state: "stopped" })]);
  expect(factsOf(state).get(task.id)?.workers?.[0]?.state).toBe("finished");
  run(task.id, "web", 11, 20, {}, "2");
  const restarted = factsOf(state).get(task.id);
  expect(restarted?.workers).toEqual([expect.objectContaining({ id: "main:11", runStartedAt: at(20), state: "working" })]);
  expect(restarted?.workerCounts?.total).toBe(1);
 });

 it("shows a failure on an open task, and limits the ended workers but not their count", () => {
  const { state, add, run, settle } = sampleBoard();
  const task = add("Order ahead");
  for (let index = 0; index < 8; index++) run(task.id, `helper-${index}`, 20 + index, index, { state: "ended" });
  run(task.id, "web", 11, 9, { state: "failed", failure: "The model did not answer" });
  const facts = factsOf(state).get(task.id);
  expect(names(facts?.workers)?.[0]).toBe("web failed");
  expect(facts?.workers?.[0]?.failure).toBe("The model did not answer");
  expect(facts?.workers).toHaveLength(1 + ENDED_WORKERS_SHOWN);
  expect(facts?.workerCounts).toEqual({ working: 0, quiet: 0, waiting: 0, failed: 1, finished: 8, stopped: 0, active: 0, total: 9 });
  settle(task.id, "done");
  expect(factsOf(state).get(task.id)).toEqual({ workerCounts: { working: 0, quiet: 0, waiting: 0, failed: 0, finished: 9, stopped: 0, active: 0, total: 9 } });
 });
});

describe("the workers of a request", () => {
 it("counts every part at any depth once, and leaves out moved runs, dropped parts and coordinators", () => {
  const { state, add, run, settle } = sampleBoard();
  const request = add("Order ahead");
  const [web, android, done, dropped] = ["Web", "Android", "Server", "Fax"].map(title => add(title, request.id)) as [BoardTask, BoardTask, BoardTask, BoardTask];
  const nested = add("Large text", android.id);
  run(web.id, "web", 11, 1);
  run(web.id, "tester", 12, 2);
  run(android.id, "android", 13, 3);
  run(nested.id, "text", 14, 4);
  // The same worker did the server part first, so it is one worker of the request.
  run(done.id, "web", 11, 0, { state: "ended" }, "0");
  run(done.id, "server", 15, 0, { state: "failed" });
  run(android.id, "text", 14, 3, { state: "ended", movedTo: nested.id }, "0");
  run(dropped.id, "fax", 16, 0, { state: "ended" });
  const coordinator = run(request.id, "Coordinator", 1, 0);
  coordinator.actor.kind = "coordinator";
  settle(done.id, "done");
  settle(dropped.id, "dropped");
  const wait = { kind: "usage_limit", text: "the usage limit to end", since: at(4) };
  const facts = factsOf(state, { tester: { quiet: { kind: "model", text: "Its model has sent nothing", since: at(3) } }, text: { waiting: wait } });
  expect(facts.get(request.id)).toEqual({ workerCounts: { working: 2, quiet: 1, waiting: 1, failed: 0, finished: 1, stopped: 0, active: 4, total: 5 } });
  expect(facts.get(android.id)?.workerCounts).toMatchObject({ active: 2, total: 2 });
  expect(names(facts.get(android.id)?.workers)).toEqual(["android working"]);
  expect(facts.get(dropped.id)?.workerCounts?.total).toBe(1);
 });
});

describe("quiet", () => {
 const command = (change: Partial<RunningCommand> = {}): RunningCommand => ({ startedAt: START, reportsOutput: true, ...change });
 it("needs every command to be silent, and says when to look again", () => {
  const now = START + 10 * 60_000;
  expect(workerQuiet({ kind: "command", commands: [command()] }, START, now).quiet).toEqual({ kind: "command", text: "Its command has printed nothing", since: at(0) });
  // A long build that prints is work, also beside a silent command.
  expect(workerQuiet({ kind: "command", commands: [command(), command({ lastOutputAt: now - 1_000 })] }, START, now)).toEqual({ checkAt: now + 119_000 });
  expect(workerQuiet({ kind: "command", commands: [command(), command({ lastOutputAt: START + 60_000 })] }, START, now).quiet)
   .toEqual({ kind: "command", text: "Its commands have printed nothing", since: at(1) });
  // Nobody can tell whether a command without streamed output is silent.
  expect(workerQuiet({ kind: "command", commands: [command({ reportsOutput: false })] }, START, now)).toEqual({});
  expect(workerQuiet(undefined, START, now)).toEqual({});
 });
 it("gives a model five minutes", () => {
  expect(workerQuiet({ kind: "model" }, START, START + 4 * 60_000)).toEqual({ checkAt: START + 5 * 60_000 });
  expect(workerQuiet({ kind: "agent" }, START, START + 5 * 60_000).quiet?.text).toBe("Its agent program has reported nothing");
 });
});

/** Four workers, each with a silent command, on a board of `extra` more tasks. */
async function liveBoard(options: { quietAfter?: { command: number; model: number }; watched?: () => boolean; extra?: number } = {}) {
 const { state, add, run } = sampleBoard();
 const request = add("Order ahead");
 const started = Date.now();
 const live = new Map<number, LiveState>();
 const emit = new Map<number, () => Promise<void>>();
 const commands = new Map<number, RunningCommand[]>();
 for (let index = 0; index < 4; index++) {
  const conversationId = 10 + index;
  run(request.id, `worker-${index}`, conversationId, index, { livePlan: ["Read how the basket works today", "Draw the times as a grid", "Keep the chosen time while paying", "Test with the keyboard", "Take pictures and hand over"]
   .map((text, step) => ({ text, status: step === 0 ? "done" as const : step === 1 ? "doing" as const : "todo" as const, ...(step === 0 ? { doneAt: at(1) } : {}) })) });
  live.set(conversationId, { run: { taskId: 7, first: 1, inputs: [], turns: 1 }, tools: [{ callId: "c1", taskId: 8, name: "bash", status: "running" }] } as unknown as LiveState);
  commands.set(conversationId, [{ startedAt: started, reportsOutput: true }]);
 }
 for (let index = 0; index < (options.extra ?? 0); index++) add(`Another task ${index}`).description = "A synthetic description of another task. ".repeat(20);
 const harness = { conversation: async (id: number) => ({ entries: async () => ({ items: [] }), watch: async () => {
  const value = () => ({ docs: { "pi.live": live.get(id) }, entries: [{ id: 1 }] });
  return { value: value(), start(listener: (event: unknown) => Promise<void>) { emit.set(id, () => listener({ kind: "changed", value: value() })); }, stop: async () => {} };
 } }) } as unknown as Harness;
 const workers: WorkerFactSources = { now: Date.now, recordOf: () => ({ model, thinkingLevel: "high", status: "running" }), runningCommands: id => commands.get(id) ?? [], waitOf: () => undefined,
  ...(options.quietAfter ? { quietAfter: options.quietAfter } : {}) };
 const base = boardView(state, START, false);
 const pushes: Board[] = [];
 const watch = new TaskLiveWatch(harness, () => { pushes.push(watch.project(base, state)); }, error => { throw error; }, undefined, undefined, workers, options.watched);
 watch.sync(state);
 while (emit.size < 4) await Bun.sleep(1);
 const change = async (id: number, next: Partial<LiveState>) => { live.set(id, { ...live.get(id)!, ...next }); await emit.get(id)!(); };
 return { watch, state, base, pushes, request, change, commands, read: () => watch.project(base, state) };
}
const until = async (check: () => boolean) => { for (const end = Date.now() + 5_000; !check();) { if (Date.now() > end) throw new Error("Timed out"); await Bun.sleep(5); } };
const statesIn = (board: Board | undefined) => board?.tasks[0]?.workers?.map(worker => worker.state);

describe("the live watch", () => {
 it("sends quiet and its end by itself, only for the worker that changed", async () => {
  const s = await liveBoard({ quietAfter: { command: 2_400, model: 60_000 }, extra: 300 });
  try {
   for (const id of [11, 12, 13]) s.commands.set(id, [{ startedAt: Date.now() + 60_000, reportsOutput: true }]);
   await until(() => s.pushes.length === 1);
   expect(statesIn(s.pushes[0])).toEqual(["working", "working", "working", "working"]);
   await until(() => s.pushes.length === 2);
   expect(statesIn(s.pushes[1])).toEqual(["quiet", "working", "working", "working"]);
   expect(s.pushes[1]?.tasks[0]?.workerCounts).toMatchObject({ working: 3, quiet: 1, active: 4 });
   expect(s.pushes[1]?.tasks[0]?.workers?.[0]?.quiet?.text).toBe("Its command has printed nothing");
   const delta = boardChanges(s.pushes[0]!, s.pushes[1]!)!;
   expect(Object.keys(delta)).toEqual(["taskWorkers"]);
   expect(delta.taskWorkers?.[0]?.workers?.upsert?.map(worker => worker.name)).toEqual(["worker-0"]);
   expect(applyBoardDelta(s.pushes[0]!, { type: "board.delta", projectId: "p", baseSequence: 1, sequence: 2, updatedAt: s.base.updatedAt, ...delta })).toEqual(s.pushes[1]!);
   const bytes = Buffer.byteLength(JSON.stringify(delta));
   console.log(`Quiet push for one of 4 workers: ${bytes} bytes; full board ${Buffer.byteLength(JSON.stringify(s.pushes[1]))}`);
   expect(bytes).toBeLessThan(1_800);
   // Other rows keep their identity, so a tick does not compare or copy them.
   expect(s.pushes[1]?.tasks.slice(1).every((task, index) => task === s.base.tasks[index + 1])).toBe(true);

   s.commands.set(10, [{ startedAt: Date.now() - 5_000, reportsOutput: true, lastOutputAt: Date.now() }]);
   await s.change(10, { tools: [{ callId: "c1", taskId: 8, name: "bash", status: "running", output: "1 test passed" }] as unknown as LiveState["tools"] });
   await until(() => s.pushes.length === 3);
   expect(statesIn(s.pushes[2])?.[0]).toBe("working");
   expect(s.pushes[2]?.tasks[0]?.workers?.[0]?.quiet).toBeUndefined();
  } finally { await s.watch.stop(); }
 }, 20_000);

 it("does not send streamed output, and builds nothing while nobody watches", async () => {
  let watched = true;
  const s = await liveBoard({ quietAfter: { command: 2_600, model: 60_000 }, watched: () => watched });
  try {
   await until(() => s.pushes.length === 1);
   for (let line = 0; line < 50; line++) await s.change(10, { tools: [{ callId: "c1", taskId: 8, name: "bash", status: "running", output: `line ${line}` }] as unknown as LiveState["tools"] });
   watched = false;
   await Bun.sleep(3_000);
   expect(s.pushes).toHaveLength(1);
   // A client that comes later reads the current state.
   expect(statesIn(s.read())).toEqual(["quiet", "quiet", "quiet", "quiet"]);
  } finally { await s.watch.stop(); }
 }, 20_000);

 it("does not call a worker quiet while another tool or a script runs, and names a silent model", async () => {
  const s = await liveBoard({ quietAfter: { command: 0, model: 0 } });
  try {
   s.commands.clear();
   await s.change(10, { tools: [{ callId: "c1", taskId: 8, name: "browser_open", status: "running" }] as unknown as LiveState["tools"] });
   await s.change(11, { tools: [{ callId: "c1", taskId: 8, name: "codemode", status: "running" }] as unknown as LiveState["tools"] });
   await s.change(12, { tools: undefined, generation: { attempt: 1 } } as Partial<LiveState>);
   await s.change(13, { tools: undefined, generation: { attempt: 2, retry: { from: START, at: START + 60_000, error: "overloaded" } } } as Partial<LiveState>);
   const workers = s.read().tasks[0]?.workers;
   expect(workers?.map(worker => worker.state)).toEqual(["working", "working", "quiet", "waiting"]);
   expect(workers?.[2]?.quiet).toMatchObject({ kind: "model", text: "Its model has sent nothing" });
   expect(workers?.[3]?.waiting).toEqual({ kind: "provider", text: "the model provider to answer again", since: at(0), until: at(1) });
  } finally { await s.watch.stop(); }
 });
});
