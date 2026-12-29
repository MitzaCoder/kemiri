import { expect, it } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { LiveDoc, type EntryRecord, type JsonObject, type TaskId } from "@earendil-works/pi-durable";
import { PROTOCOL_SCHEMAS, type BoardActivityActor, type BoardTask, type BoardTimelineFact } from "@kemiri/protocol";
import { Value } from "typebox/value";
import { foldTaskLiveIn, openBoard, type TaskHistoryState } from "../src/board.ts";
import { CommandTimeGroups } from "../src/command-time-group.ts";
import { RunTimes, runTimeLine, wholePercentages } from "../src/run-time-split.ts";
import { activityTracking, endActivitySource } from "../src/task-activity.ts";
import { recordTimelineRun, workerTimeLine } from "../src/task-timeline.ts";
import { createSetup, TestClient } from "./support.ts";

const START = Date.parse("2026-05-14T09:00:00.000Z");
const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString();
type Row = Pick<EntryRecord, "model">;

/** A model request, by the minutes at which it started and ended. */
function model(from: number, to: number | undefined, calls: ReturnType<typeof fauxToolCall>[] = [], stopReason: "toolUse" | "stop" | "aborted" = "toolUse"): Row {
 return { model: [{ ...fauxAssistantMessage(calls, { stopReason }), timestamp: START + from * 60_000, ...(to === undefined ? {} : { durationMs: (to - from) * 60_000 }) }] };
}
function result(call: ReturnType<typeof fauxToolCall>, from: number, to: number, details?: JsonObject, timed = true): Row {
 return { model: [{ role: "toolResult", toolCallId: call.id, toolName: call.name, isError: false, content: [], timestamp: START + to * 60_000,
  ...(timed ? { durationMs: (to - from) * 60_000 } : {}), ...(details ? { details } : {}) }] };
}
const bash = (command: string) => fauxToolCall("bash", { command });
function split(rows: Row[], to: number) {
 const times = new RunTimes();
 for (const row of rows) times.add(row);
 return times.split(at(0), at(to));
}
const minutes = (ms: object) => Object.fromEntries(Object.entries(ms).map(([group, value]) => [group, value / 60_000]));

it("counts the clock once when tools overlap, for the longest of them", () => {
 const film = bash("agent-browser open http://localhost:5173 && agent-browser screenshot"), tests = bash("bun test"), read = fauxToolCall("read", { path: "a.ts" });
 const run = split([model(0, 2, [film, tests, read]), result(tests, 2, 5), result(read, 2, 3), result(film, 2, 12), model(12, 14, [], "stop")], 15)!;
 expect(minutes(run.ms)).toEqual({ model: 4, browser: 10, other: 1 });
 expect(run.line).toBe("15 min: 67% browser, 27% model, 6% other");
 expect(Value.Check(PROTOCOL_SCHEMAS.BoardRunTimeSplit!, run)).toBe(true);
});

it("counts the model first and never counts a step outside the run", () => {
 const tests = bash("cargo test");
 expect(minutes(split([model(-3, 1, [tests]), result(tests, 0, 6), model(5, 8, [], "stop")], 7)!.ms)).toEqual({ model: 3, checks: 4 });
});

it("rounds so that the shown numbers add up, and hides small parts in other", () => {
 expect(wholePercentages([1, 1, 1])).toEqual([34, 33, 33]);
 expect(wholePercentages([0, 0])).toEqual([0, 0]);
 for (let seed = 1; seed < 60; seed++) {
  const parts = [seed * 7919 % 613, seed * 104729 % 827, seed * 1299709 % 409, seed * 31 % 97, seed];
  expect(wholePercentages(parts).reduce((sum, part) => sum + part, 0)).toBe(100);
 }
 const minute = 60_000;
 const line = runTimeLine({ model: 13 * minute, browser: 34 * minute, checks: 15 * minute, waiting: 2 * minute, commands: 3 * minute, other: minute });
 expect(line).toBe("68 min: 50% browser, 22% checks, 19% model, 9% other");
 expect(runTimeLine({ model: 100 * minute })).toBe("100 min: 100% model");
});

it("leaves out very short runs and runs with a step of unknown length", () => {
 const tests = bash("bun test");
 expect(split([model(0, 1, [], "stop")], 1.9)).toBeUndefined();
 expect(split([], 30)).toBeUndefined();
 expect(split([model(0, undefined, [tests]), result(tests, 1, 9)], 10)).toBeUndefined();
 expect(split([model(0, 1, [tests]), result(tests, 1, 9, undefined, false)], 10)).toBeUndefined();
 // A vendor's own program reports one long request.
 const vendor = model(0, 10, [], "stop");
 expect(split([{ model: vendor.model!.map(message => ({ ...message, api: "official-agent" })) as Row["model"] }], 10)).toBeUndefined();
 // Stopping a run cuts its last request short. The rest is still known.
 expect(minutes(split([model(0, 1, [tests]), result(tests, 1, 9), model(9, undefined, [], "aborted")], 10)!.ms)).toEqual({ model: 1, checks: 8, other: 1 });
});

it("does not count waiting for the owner as work", () => {
 const admin = fauxToolCall("sudo", { argv: ["true"], reason: "Demo" });
 const run = split([model(0, 2, [admin]), result(admin, 2, 10, { ownerWaitMs: 6 * 60_000 }), model(10, 14, [], "stop")], 14)!;
 expect(minutes(run.ms)).toEqual({ model: 6, other: 2 });
 expect(run.ownerWaitMs).toBe(6 * 60_000);
 expect(run.line).toBe("8 min: 75% model, 25% other · plus 6 min waiting for an answer");
 expect(split([model(0, 2, [admin]), result(admin, 2, 10)], 14)).toBeUndefined();
});

it("gives a script's clock to one group only when that group leads", () => {
 const script = fauxToolCall("codemode", { code: "demo" });
 const of = (...calls: JsonObject[]) => minutes(split([model(0, 1, [script]), result(script, 1, 5, { calls })], 5)!.ms);
 const check = { name: "bash", args: '{"command":"bun run typecheck && bun test --filter a-very-long-na', durationMs: 90_000, status: "ok" };
 const browser = { name: "bash", args: '{"command":"agent-browser open http://localhost"}', durationMs: 80_000, status: "ok" };
 const read = { name: "read", args: '{"path":"a.ts"}', durationMs: 20, status: "ok" };
 expect(of(check, read)).toEqual({ model: 1, checks: 4 });
 expect(of(check, browser)).toEqual({ model: 1, commands: 4 });
 expect(of(read)).toEqual({ model: 1, other: 4 });
 expect(split([model(0, 1, [script]), result(script, 1, 5, { calls: [{ name: "sudo", args: "{}", durationMs: 200_000, status: "ok" }] })], 5)).toBeUndefined();
});

const MINUTE = 60_000;
it.each([
 ["checks", "bun test"], ["checks", "cd app && npm run -s check:types 2>&1 | tail -5"], ["checks", "timeout 600 ./gradlew assembleDebug"],
 ["checks", "python3 -m pytest -q"], ["checks", "bunx tsc --noEmit"], ["checks", "FOO=1 node scripts/check-rides.ts"], ["checks", "bash -c 'cargo clippy'"],
 ["checks", "go vet ./... ; git status"], ["checks", "npx playwright test"], ["checks", "for s in 1 2; do SEED=$s bash ./build.sh & done; wait"],
 ["checks", "npm run check > check.log 2>&1 & until grep -q done check.log; do sleep 5; done"],
 ["browser", "AB=/tmp/demo/agent-browser; $AB open http://localhost; $AB screenshot a.png"], ["browser", "ab() { timeout 60 /tmp/demo/agent-browser \"$@\"; }\nab open http://localhost"],
 ["browser", "out=\"$(ab eval 'document.title')\"; echo \"$out\""], ["browser", "agent-browser open http://localhost && ffmpeg -i a.webm b.mp4"],
 ["waiting", "sleep 120; tail -3 check.log"], ["waiting", "while ! grep -q DONE a.log; do sleep 3; done; cat a.log"], ["waiting", "for i in $(seq 40); do [ -f done ] && break; sleep 5; done"],
 ["waiting", "sleep 55 && bun test"],
 ["commands", "npm run typecheck && agent-browser open http://localhost"], ["commands", "jj log"], ["commands", "bun install"], ["commands", "ab -n 100 http://localhost/"],
 ["commands", "echo 'bun test'; grep agent-browser notes.md"], ["commands", "cat > notes.md <<'E'\nbun test\nagent-browser open\nE"], ["commands", "echo unfinished 'quote"], ["commands", ""],
] as const)("sorts as %s: %s", (group, command) => {
 expect(new CommandTimeGroups().group(command, MINUTE)).toBe(group);
});

it("reads the scripts that the run wrote before it ran them", () => {
 const groups = new CommandTimeGroups();
 expect(groups.group("bash film.sh", MINUTE)).toBe("commands");
 expect(groups.group("cat > lib.mjs <<'E'\nexport const run = 'agent-browser';\nE\ncat > film.sh <<'E'\nAB=/tmp/demo/agent-browser\n$AB record start a.webm\nE\nbash film.sh", MINUTE)).toBe("browser");
 expect(groups.group("cd /tmp/demo && ./film.sh", MINUTE)).toBe("browser");
 groups.wroteFile("/tmp/demo/shots.mjs", "import { run } from './lib.mjs';");
 expect(groups.group("node /tmp/demo/shots.mjs", MINUTE)).toBe("browser");
 groups.wroteFile("all.sh", "npm run lint\nnpm test");
 expect(groups.group("sh all.sh", MINUTE)).toBe("checks");
 expect(new CommandTimeGroups().group("node shots.mjs", MINUTE)).toBe("commands");
});

it("sorts very long commands quickly", () => {
 const groups = new CommandTimeGroups();
 const started = performance.now();
 for (const text of ["x".repeat(400_000), "a << ".repeat(60_000), "cat <<E\n".repeat(20_000), "$(".repeat(50_000), "1".repeat(300_000) + ">"]) groups.group(text, MINUTE);
 expect(performance.now() - started).toBeLessThan(2_000);
});

it("keeps the split on the run's row when the report arrives later", () => {
 const task = { id: "T1" } as BoardTask;
 const history = {} as TaskHistoryState;
 const actor: BoardActivityActor = { id: "main:2:10", kind: "worker", name: "fern", threadId: "main", conversationId: 2, runId: "10" };
 const timeSplit = { line: "5 min: 100% model", ms: { model: 300_000 } };
 recordTimelineRun(history, task, actor, "running", at(0), "Bake");
 recordTimelineRun(history, task, actor, "reported", at(5), "", { lines: [] }, undefined, timeSplit);
 recordTimelineRun(history, task, actor, "reported", at(6), "Done");
 expect(history.timelineEntries).toHaveLength(1);
 expect(history.timelineEntries![0]).toMatchObject({ detail: "Done", timeSplit });
 expect(workerTimeLine(history, 2)).toBe(timeSplit.line);
 expect(workerTimeLine(history, 3)).toBeUndefined();
 // The next run starts without the line of the last one.
 recordTimelineRun(history, task, { ...actor, id: "main:2:20", runId: "20" }, "running", at(9), "Bake more");
 expect(history.timelineEntries![1]).not.toHaveProperty("timeSplit");
 expect(workerTimeLine(history, 2)).toBeUndefined();
});

it("stores the split with a finished worker run, also without progress lines", async () => {
 const setup = await createSetup();
 const client = await TestClient.open(setup.server);
 try {
  await client.hello();
  const added = await client.request({ type: "projects.add", path: setup.projectDir });
  if (added.type !== "projects.add") throw new Error("Could not add the project");
  const { runtime } = await setup.server.manager.open(added.project.id);
  const task = await runtime.board.saveTask({ task: { title: "Bake", description: "", acceptance: null, status: "in_progress", blockedBy: [], blockedReason: null, writeScopes: [] } }, "user");
  const conversation = await runtime.harness.createConversation({ ownership: { kind: "ownerless" } }, BACKGROUND_CONTEXT);
  const tests = bash("bun test");
  const row = async () => (await runtime.board.timeline(task.id, ["worker"], true)).groups!.flatMap(group => group.entries).at(-1) as BoardTimelineFact;
  const actor = await runtime.harness.commit(async tx => {
   const { id: first } = await tx.appendEntry(conversation.id, { kind: "pi.user", model: [{ role: "user", content: "Bake", timestamp: START }] });
   await tx.appendEntry(conversation.id, { kind: "pi.assistant", model: model(0, 1, [tests]).model! });
   await tx.appendEntry(conversation.id, { kind: "pi.tool-result", model: result(tests, 1, 9).model! });
   const actor: BoardActivityActor = { id: `main:${conversation.id}:${first}`, kind: "worker", name: "fern", threadId: "main", conversationId: conversation.id, runId: String(first) };
   (await tx.doc(LiveDoc, conversation.id)).run = { first, taskId: 1 as TaskId, inputs: [], turns: 0 };
   const board = await openBoard(tx, runtime.conversation.id);
   activityTracking(board, task.id).sources[actor.id] = { actor, state: "running", since: at(0), liveStartedAt: at(0), title: "Bake" };
   return actor;
  }, BACKGROUND_CONTEXT);
  const fold = () => runtime.harness.commit(async tx => {
   const board = await openBoard(tx, runtime.conversation.id);
   endActivitySource(activityTracking(board, task.id), actor.id, at(10));
   return foldTaskLiveIn(tx, runtime.conversation.id, board, task.id, actor.id, "reported", at(10));
  }, BACKGROUND_CONTEXT);
  expect(await fold()).toBe(true);
  expect(await fold()).toBe(false);
  expect(await row()).toMatchObject({ label: "fern worked 10 minutes: 1 step", timeSplit: { line: "10 min: 80% checks, 10% model, 10% other", ms: { model: MINUTE, checks: 8 * MINUTE, other: MINUTE } } });
 } finally { client.close(); await setup.cleanup(); }
}, 20_000);
