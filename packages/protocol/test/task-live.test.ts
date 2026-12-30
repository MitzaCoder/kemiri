import { expect, it } from "bun:test";
import { Value } from "typebox/value";
import { HARNESS_FEATURES, LEGACY_HARNESS_FEATURES, ServerMessageSchema } from "../src/index.ts";
import { BoardTaskLiveSchema } from "../src/board.ts";

it("advertises task-live explicitly and accepts future line kinds on the wire", () => {
 expect(HARNESS_FEATURES).toContain("task-live");
 expect(LEGACY_HARNESS_FEATURES).not.toContain("task-live");
 const line = { id: "line-1", at: "2026-06-01T12:00:00.000Z", kind: "fact", text: "A future fact", actor: { id: "main:1:run", kind: "worker", name: "fern", threadId: "main", conversationId: 1, runId: "run" } };
 expect(Value.Check(BoardTaskLiveSchema, { lines: [line] })).toBe(true);
 expect(Value.Check(BoardTaskLiveSchema, { lines: Array(31).fill(line) })).toBe(false);
 expect(Value.Check(ServerMessageSchema, { type: "board.task.timeline", id: "read", projectId: "demo", taskId: "T1", entries: [{ at: line.at, kind: "worker", label: "fern worked", live: { lines: [line] } }], feedback: [] })).toBe(true);
});


it("accepts a bounded plan and keeps it optional for earlier backends", () => {
 const plan = [{ text: "Read the receipt", status: "done" }, { text: "Check balances", status: "doing" }, { text: "Run tests", status: "todo" }];
 expect(Value.Check(BoardTaskLiveSchema, { lines: [] })).toBe(true);
 expect(Value.Check(BoardTaskLiveSchema, { lines: [], plan })).toBe(true);
 expect(Value.Check(BoardTaskLiveSchema, { lines: [], plan: plan.slice(0, 1) })).toBe(true);
 expect(Value.Check(BoardTaskLiveSchema, { lines: [], plan: [] })).toBe(false);
 expect(Value.Check(BoardTaskLiveSchema, { lines: [], plan: [{ text: "x".repeat(81), status: "todo" }, ...plan] })).toBe(false);
});

it("advertises task-workers on its own, so an older app or server keeps today's board", () => {
 expect(HARNESS_FEATURES).toContain("task-workers");
 expect(LEGACY_HARNESS_FEATURES).not.toContain("task-workers");
 const worker = { id: "main:4", name: "fern", threadId: "main", conversationId: 4, title: "Check the receipts", state: "quiet",
  quiet: { kind: "a later reason", text: "Its command has printed nothing", since: "2026-06-01T12:00:00.000Z" } };
 const delta = { type: "board.delta", projectId: "demo", baseSequence: 1, sequence: 2, updatedAt: null, taskWorkers: [{ taskId: "T1", workers: { upsert: [worker] },
  workerCounts: { working: 0, quiet: 1, waiting: 0, failed: 0, finished: 0, stopped: 0, active: 1, total: 1 } }] };
 expect(Value.Check(ServerMessageSchema, delta)).toBe(true);
 expect(Value.Check(ServerMessageSchema, { ...delta, taskWorkers: [{ taskId: "T1", workers: { upsert: [{ ...worker, state: "stuck" }] } }] })).toBe(false);
});
