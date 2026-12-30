import { TaskWatcherRun } from "./task-watcher-live.ts";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { type ConversationId, type EntryId, type Harness, type LiveState } from "@earendil-works/pi-durable";
import type { Board, BoardLivePulse, BoardTask, BoardWorkerWait } from "@kemiri/protocol";
import type { TaskArtifactSave } from "./artifacts.ts";
import type { BoardState } from "./board.ts";
import { liveRunFacts, mergeLiveLines, runningLiveSources } from "./task-live.ts";
import { TaskLiveRun } from "./task-live-run.ts";
import type { TaskActivitySource } from "./task-activity.ts";
import { taskWorkerFacts, TaskWorkerRuns, type TaskWorkerFacts, type WorkerMoment, type WorkerRecordFacts } from "./task-workers.ts";
import { workerQuiet, type QuietAfter, type WorkerOutput } from "./worker-waits.ts";
import type { RunningCommand } from "./command-meter.ts";

const LIVE_PUSH_INTERVAL_MS = 2_000;
/** A pause before the next try is only worth a "waiting" when it lasts this long. */
const RETRY_WAIT_SHOWN_MS = 10_000;

/** task-workers: what the server knows about workers outside the board. All are lookups in memory. */
export type WorkerFactSources = {
 now(): number;
 recordOf(conversationId: number): (WorkerRecordFacts & { officialAgent?: boolean }) | undefined;
 runningCommands(conversationId: number): readonly RunningCommand[];
 waitOf(conversationId: number): BoardWorkerWait | undefined;
 quietAfter?: QuietAfter;
};
type TaskPatch = Pick<BoardTask, "live" | "workers" | "workerCounts">;
/** Project-local read side. Board state selects which conversations need live observation. */
type RunWatch = {
 runId?: string | undefined;
 run?: TaskLiveRun | undefined;
 watcher?: TaskWatcherRun | undefined;
 publishedPulse?: BoardLivePulse | undefined;
 live?: Readonly<LiveState> | undefined;
 tailId?: EntryId | undefined;
 /** The last change of the run's live state or transcript, streamed output included. */
 lastChangeAt: number;
 /** Shown as quiet, so its next sign of life has to be sent. */
 shownQuiet?: boolean;
 stop: Promise<() => Promise<void>>;
};

export function patchTasks(board: Board, patches: ReadonlyMap<string, TaskPatch>): Board {
 return { ...board, tasks: board.tasks.map(task => {
  const patch = patches.get(task.id);
  return patch ? { ...task, ...patch } : task;
 }) };
}

export class TaskLiveWatch {
 readonly #watches = new Map<number, RunWatch>();
 #stopped = false;
 #timer: ReturnType<typeof setTimeout> | undefined;
 #saves: readonly TaskArtifactSave[] = [];
 #readingSaves = false;
 #savesDirty = true;
 constructor(readonly harness: Harness, readonly publish: () => void, readonly log: (error: unknown) => void,
  readonly readSaves?: () => Promise<readonly TaskArtifactSave[]>,
  readonly onSteps?: (conversationId: number, runId: string, run: TaskWatcherRun) => Promise<void>,
  readonly workers?: WorkerFactSources,
  /** Whether a client follows this board. Without one nothing is built or sent, and reads stay current. */
  readonly watched: () => boolean = () => true) {}

 sync(state: Readonly<BoardState>): void {
  const conversations = new Set(state.tasks.flatMap(task => task.status === "done" || task.status === "dropped" ? [] :
   runningLiveSources(state.taskActivity?.[task.id]).map(source => source.actor.conversationId)));
  for (const [id, watch] of this.#watches) if (!conversations.has(id)) {
   this.#watches.delete(id);
   void watch.stop.then(stop => stop()).catch(this.log);
  }
  for (const id of conversations) if (!this.#watches.has(id)) {
   const watch: RunWatch = { stop: Promise.resolve(async () => {}), lastChangeAt: this.#now() };
   this.#watches.set(id, watch);
   watch.stop = this.#watch(id as ConversationId);
  }
  this.#refreshSaves();
 }

 #requestPush(): void {
  if (this.#stopped) return;
  this.#timer ??= setTimeout(() => {
   this.#timer = undefined;
   for (const watch of this.#watches.values()) watch.publishedPulse = watch.run?.pulse;
   if (this.watched()) this.publish();
  }, LIVE_PUSH_INTERVAL_MS);
  this.#timer.unref?.();
 }

 #now(): number { return this.workers?.now() ?? Date.now(); }

 /** Something outside the transcript changed for this worker: what it waits for, or its record. */
 workerChanged(conversationId: number): void { if (this.#watches.has(conversationId)) this.#requestPush(); }
 recordsChanged(): void {
  this.#runs = undefined;
  this.#requestPush();
 }

 #runs: { state: Readonly<BoardState>; runs: TaskWorkerRuns; ended: Map<string, TaskWorkerFacts> } | undefined;
 #workerFacts(board: Board, state: Readonly<BoardState>): Map<string, TaskWorkerFacts> {
  const { workers } = this;
  if (!workers) return new Map();
  if (this.#runs?.state !== state) this.#runs = { state, runs: new TaskWorkerRuns(state), ended: new Map() };
  const now = workers.now();
  const moments = new Map<string, WorkerMoment | undefined>();
  let checkAt = Infinity;
  const momentOf = (source: TaskActivitySource): WorkerMoment | undefined => {
   const { id } = source.actor;
   if (!moments.has(id)) {
    const { quietCheckAt, ...moment } = this.#momentOf(source, workers, now);
    if (quietCheckAt !== undefined) checkAt = Math.min(checkAt, quietCheckAt);
    moments.set(id, moment);
   }
   return moments.get(id);
  };
  const facts = taskWorkerFacts(board, this.#runs.runs, this.#runs.ended, { recordOf: workers.recordOf, momentOf });
  this.#armQuietCheck(checkAt - now);
  return facts;
 }

 #momentOf(source: TaskActivitySource, workers: WorkerFactSources, now: number): WorkerMoment & { quietCheckAt?: number } {
  const { conversationId, runId } = source.actor;
  const watch = this.#watches.get(conversationId);
  if (!watch?.run || watch.runId !== runId) return {};
  watch.shownQuiet = false;
  const pulse = watch.publishedPulse && { pulse: watch.publishedPulse };
  const retry = watch.live?.generation?.retry;
  const waiting = workers.waitOf(conversationId) ?? (retry && retry.at - retry.from >= RETRY_WAIT_SHOWN_MS
   ? { kind: "provider", text: "the model provider to answer again", since: new Date(retry.from).toISOString(), until: new Date(retry.at).toISOString() } : undefined);
  if (waiting) return { ...pulse, waiting };
  const { quiet, checkAt } = workerQuiet(this.#outputOf(watch, conversationId, workers), watch.lastChangeAt, now, workers.quietAfter);
  watch.shownQuiet = quiet !== undefined;
  return { ...pulse, ...(quiet ? { quiet } : {}), ...(checkAt === undefined ? {} : { quietCheckAt: checkAt }) };
 }

 #outputOf(watch: RunWatch, conversationId: number, workers: WorkerFactSources): WorkerOutput | undefined {
  const { live, run } = watch;
  // A script's own slot runs as long as its nested calls. Any other tool may work without a word.
  const steps = [...live?.tools ?? [], ...live?.nestedTools ?? []].filter(slot => slot.status !== "done" && slot.status !== "pending" && slot.name !== "codemode");
  if (steps.length) return steps.every(slot => slot.name === "bash" || slot.name === "powershell") ? { kind: "command", commands: workers.runningCommands(conversationId) } : undefined;
  if (live?.tools?.some(slot => slot.status !== "done")) return undefined;
  if (!live?.generation || live.generation.retry || live.compactions?.length || run?.runsVendorStep) return undefined;
  return { kind: workers.recordOf(conversationId)?.officialAgent ? "agent" : "model" };
 }

 #quietCheck: { timer: ReturnType<typeof setTimeout>; at: number } | undefined;
 /** One timer for the board, at the first moment a worker could be quiet. Every tick and read sets it again. */
 #armQuietCheck(delay: number): void {
  if (this.#stopped || !Number.isFinite(delay)) return;
  const at = performance.now() + delay;
  if (this.#quietCheck && this.#quietCheck.at <= at) return;
  if (this.#quietCheck) clearTimeout(this.#quietCheck.timer);
  const timer = setTimeout(() => {
   this.#quietCheck = undefined;
   if (this.watched()) this.publish();
  }, delay);
  timer.unref?.();
  this.#quietCheck = { timer, at };
 }

 savesChanged(): void { this.#savesDirty = true; this.#refreshSaves(); }
 #refreshSaves(): void {
  if (this.#stopped || !this.readSaves || !this.#watches.size || !this.#savesDirty || this.#readingSaves) return;
  this.#readingSaves = true;
  this.#savesDirty = false;
  void this.readSaves().then(saves => { this.#saves = saves; this.#requestPush(); }).catch(this.log).finally(() => {
   this.#readingSaves = false;
   this.#refreshSaves();
  });
 }

 async #watch(conversationId: ConversationId): Promise<() => Promise<void>> {
  let watch: Awaited<ReturnType<NonNullable<Awaited<ReturnType<Harness["conversation"]>>>["watch"]>> | undefined;
  try {
   const owner = this.#watches.get(conversationId);
   if (!owner || this.#stopped) return async () => {};
   const conversation = await this.harness.conversation(conversationId, BACKGROUND_CONTEXT);
   if (!conversation || this.#stopped || this.#watches.get(conversationId) !== owner) return async () => {};
   watch = await conversation.watch(BACKGROUND_CONTEXT, { min: 1, max: 1 });
   if (this.#stopped || this.#watches.get(conversationId) !== owner) {
    await watch.stop().catch(() => undefined);
    return async () => {};
   }
   let signature: string | undefined;
   let lastEntry: EntryId | undefined;
   const update = async (view: NonNullable<typeof watch>["value"]) => {
    const live = view.docs["pi.live"] as Readonly<LiveState> | undefined;
    if (this.#stopped || this.#watches.get(conversationId) !== owner) return;
    const tailId = view.entries.at(-1)?.id;
    if (owner.live !== live || owner.tailId !== tailId) {
     owner.live = live;
     owner.tailId = tailId;
     owner.lastChangeAt = this.#now();
     if (owner.shownQuiet) this.#requestPush();
    }
    const active = live?.run && !live.run.afterRun ? live.run : undefined;
    const runId = active ? String(active.first ?? active.taskId) : undefined;
    const writing = live?.generation?.message?.content.some(part => part.type === "text" && !!part.text);
    const next = JSON.stringify([runId, tailId, Boolean(live?.generation), Boolean(live?.generation?.retry), Boolean(writing),
     live?.tools?.map(slot => [slot.callId, slot.taskId, slot.status]), live?.nestedTools?.map(slot => [slot.callId, slot.taskId, slot.status])]);
    if (signature === next) return;
    signature = next;
    const observedAt = new Date().toISOString();
    if (runId !== owner.runId) {
     owner.publishedPulse = undefined;
     owner.run = runId ? new TaskLiveRun() : undefined;
     owner.runId = runId;
     owner.watcher = runId && this.onSteps ? new TaskWatcherRun() : undefined;
     lastEntry = undefined;
    }
    const run = owner.run;
    const previousEntry = lastEntry;
    if (run && active?.first !== undefined && tailId !== undefined && tailId !== lastEntry) {
     let cursor: Parameters<typeof conversation.entries>[2];
     do {
      const page = await conversation.entries({ minEntryId: lastEntry === undefined ? active.first : (lastEntry + 1) as EntryId, maxEntryId: tailId, order: "ascending" }, 200, cursor, BACKGROUND_CONTEXT);
      for (const entry of page.items) { run.add(entry); owner.watcher?.add(entry); lastEntry = entry.id; }
      cursor = page.next;
     } while (cursor !== undefined);
    }
    if (owner.watcher && runId && lastEntry !== previousEntry) await this.onSteps?.(conversationId, runId, owner.watcher);
    run?.updatePulse(live ?? null, observedAt);
    if (!this.#stopped && this.#watches.get(conversationId) === owner) this.#requestPush();
   };
   await update(watch.value).catch(this.log);
   if (this.#stopped || this.#watches.get(conversationId) !== owner) {
    await watch.stop().catch(() => undefined);
    return async () => {};
   }
   const handle = watch;
   handle.start(async event => { if (event.kind === "failed") this.log(event.error); else await update(event.value).catch(this.log); });
   return async () => { await handle.stop(); };
  } catch (error) {
   await watch?.stop().catch(() => undefined);
   this.log(error);
   return async () => {};
  }
 }

 project(board: Board, state: Readonly<BoardState>): Board { return patchTasks(board, this.patches(board, state)); }

 /** What the live view adds to each task. The board stays as it is, so one copy serves many ticks. */
 patches(board: Board, state: Readonly<BoardState>): Map<string, TaskPatch> {
  const patches = new Map<string, TaskPatch>(this.#workerFacts(board, state));
  for (const task of board.tasks) {
   if (!task.live) continue;
   const live = { ...task.live };
   const sources = runningLiveSources(state.taskActivity?.[task.id]);
   const primary = sources.find(source => source.actor.id === task.activity?.actor?.id) ?? sources[0];
   for (const source of sources) {
    const watch = this.#watches.get(source.actor.conversationId);
    const run = watch && watch.runId === source.actor.runId ? watch.run : undefined;
    const facts = liveRunFacts(task.id, source, run, this.#saves.filter(save => save.taskId === task.id && save.conversationId === source.actor.conversationId && save.runId === source.actor.runId));
    live.lines = mergeLiveLines(live.lines, facts.lines);
    if (source === primary) {
     if (run && watch?.publishedPulse) live.pulse = watch.publishedPulse;
     if (facts.counters) live.counters = facts.counters;
    }
   }
   patches.set(task.id, { live, ...patches.get(task.id) });
  }
  return patches;
 }

 async stop(): Promise<void> {
  this.#stopped = true;
  if (this.#timer) clearTimeout(this.#timer);
  if (this.#quietCheck) clearTimeout(this.#quietCheck.timer);
  const watches = [...this.#watches.values()];
  this.#watches.clear();
  await Promise.all(watches.map(watch => watch.stop.then(stop => stop()).catch(this.log)));
 }
}
