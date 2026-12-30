/** task-workers: the facts of every worker on a task, and the one place that counts the workers of a request's parts. */
import type { Board, BoardLivePulse, BoardTask, BoardTaskWorker, BoardTaskWorkerState, BoardWorkerCounts, BoardWorkerQuiet, BoardWorkerWait, WorkerSummary } from "@kemiri/protocol";
import type { BoardState } from "./board.ts";
import { activityRunStart, type TaskActivitySource } from "./task-activity.ts";

/** Ended workers kept in a task's list; its counts still include every one. */
export const ENDED_WORKERS_SHOWN = 5;

export type WorkerRecordFacts = Pick<WorkerSummary, "model" | "thinkingLevel" | "status"> & { taskId?: string | null };
/** What is only known while a run goes on. At most one of quiet and waiting is set. */
export type WorkerMoment = { pulse?: BoardLivePulse; quiet?: BoardWorkerQuiet; waiting?: BoardWorkerWait };

type WorkerRun = { workerId: string; taskId: string; source: TaskActivitySource; settled: boolean };
type TaskRuns = {
 /** The newest run of each worker on the task itself, for its list. */
 own: WorkerRun[];
 /** The same over the task and its parts, each worker once, for its counts. */
 all: WorkerRun[];
};

const workerIdOf = ({ actor }: TaskActivitySource): string => `${actor.threadId}:${actor.conversationId}`;
const isLive = (run: WorkerRun): boolean => run.source.state === "running" && !run.settled;

/** A run that goes on speaks for its worker, then the one that began or ended last. */
function newestPerWorker(runs: readonly WorkerRun[]): WorkerRun[] {
 const newest = new Map<string, WorkerRun>();
 for (const run of runs) {
  const other = newest.get(run.workerId);
  if (!other || (isLive(run) !== isLive(other) ? isLive(run) : run.source.since > other.source.since)) newest.set(run.workerId, run);
 }
 return [...newest.values()];
}

/** Read once per stored board version. A tick for one worker only looks its task and that task's parents up here. */
export class TaskWorkerRuns {
 readonly #tasks = new Map<string, TaskRuns>();
 readonly #parents = new Map<string, string>();

 constructor(state: Readonly<Pick<BoardState, "tasks" | "taskActivity">>) {
  const tasks = new Map(state.tasks.map(task => [task.id, task]));
  const collected = new Map<string, WorkerRun[]>();
  for (const task of state.tasks) if (task.parent != null && tasks.has(task.parent)) this.#parents.set(task.id, task.parent);
  for (const task of state.tasks) {
   const settled = task.status === "done" || task.status === "dropped";
   // A worker that moved on did not finish here. An unknown source belongs to a transcript that cannot be read.
   const own = newestPerWorker(Object.values(state.taskActivity?.[task.id]?.sources ?? {}).flatMap(source =>
    source.actor.kind !== "worker" || source.state === "unknown" || source.movedTo ? [] : [{ workerId: workerIdOf(source), taskId: task.id, source, settled }]));
   if (!own.length) continue;
   this.#tasks.set(task.id, { own, all: own });
   for (const id of this.#lineage(task.id, tasks)) {
    const runs = collected.get(id);
    if (runs) runs.push(...own);
    else collected.set(id, [...own]);
   }
  }
  for (const [id, runs] of collected) this.#tasks.set(id, { own: this.#tasks.get(id)?.own ?? [], all: newestPerWorker(runs) });
 }

 /** The task and its parents, up to a dropped part: its work does not count for the request. */
 #lineage(taskId: string, tasks: ReadonlyMap<string, Pick<BoardTask, "status">>): string[] {
  const lineage: string[] = [];
  for (let id: string | undefined = taskId; id !== undefined && !lineage.includes(id); id = this.#parents.get(id)) {
   lineage.push(id);
   if (tasks.get(id)?.status === "dropped") break;
  }
  return lineage;
 }

 of(taskId: string): TaskRuns | undefined { return this.#tasks.get(taskId); }
}

function stateOf(run: WorkerRun, record: WorkerRecordFacts | undefined, moment: WorkerMoment | undefined): BoardTaskWorkerState {
 if (isLive(run)) return moment?.waiting ? "waiting" : moment?.quiet ? "quiet" : "working";
 // A settled task has nothing to alarm about: an earlier failure on it was dealt with.
 if (run.source.state === "failed" && !run.settled) return "failed";
 return record?.status === "stopped" && record.taskId === run.taskId ? "stopped" : "finished";
}

type WorkerLookups = {
 recordOf(conversationId: number): WorkerRecordFacts | undefined;
 momentOf(source: TaskActivitySource): WorkerMoment | undefined;
};

function workerRow(run: WorkerRun, { recordOf, momentOf }: WorkerLookups): BoardTaskWorker {
 const { source } = run;
 const { name, threadId, conversationId } = source.actor;
 const record = recordOf(conversationId);
 const live = isLive(run);
 const moment = live ? momentOf(source) : undefined;
 const state = stateOf(run, record, moment);
 const runStartedAt = activityRunStart(source);
 return {
  id: run.workerId, name, threadId, conversationId, title: source.title,
  ...(record ? { model: record.model } : {}),
  ...(record?.thinkingLevel ? { thinkingLevel: record.thinkingLevel } : {}),
  ...(runStartedAt ? { runStartedAt } : {}),
  ...(live ? {} : { endedAt: source.since }),
  state,
  ...(state === "quiet" ? { quiet: moment!.quiet } : {}),
  ...(state === "waiting" ? { waiting: moment!.waiting } : {}),
  ...(state === "failed" && source.failure ? { failure: source.failure } : {}),
  ...(live && source.phase ? { phase: source.phase } : {}),
  ...(moment?.pulse ? { pulse: moment.pulse } : {}),
  ...(live && source.livePlan ? { plan: source.livePlan } : {}),
 };
}

const isActive = (state: BoardTaskWorkerState): boolean => state === "working" || state === "quiet" || state === "waiting";
const rank = ({ state }: BoardTaskWorker): number => isActive(state) ? 0 : state === "failed" ? 1 : 2;
const byTime = (left = "", right = ""): number => left < right ? -1 : left > right ? 1 : 0;

function listWorkers(runs: readonly WorkerRun[], lookups: WorkerLookups): BoardTaskWorker[] {
 const rows = runs.map(run => workerRow(run, lookups)).sort((a, b) => rank(a) - rank(b) ||
  (rank(a) === 0 ? byTime(a.runStartedAt, b.runStartedAt) : byTime(b.endedAt, a.endedAt)) || byTime(a.id, b.id));
 let ended = 0;
 return rows.filter(row => rank(row) !== 2 || ++ended <= ENDED_WORKERS_SHOWN);
}

function countWorkers(runs: readonly WorkerRun[], { recordOf, momentOf }: WorkerLookups): BoardWorkerCounts {
 const counts: BoardWorkerCounts = { working: 0, quiet: 0, waiting: 0, failed: 0, finished: 0, stopped: 0, active: 0, total: runs.length };
 for (const run of runs) {
  const state = stateOf(run, recordOf(run.source.actor.conversationId), isLive(run) ? momentOf(run.source) : undefined);
  counts[state] += 1;
  if (isActive(state)) counts.active += 1;
 }
 return counts;
}

export type TaskWorkerFacts = Pick<BoardTask, "workers" | "workerCounts">;

/** Facts per task of this board. `ended` keeps those of tasks where nobody works, which cannot change between versions. */
export function taskWorkerFacts(board: Board, runs: TaskWorkerRuns, ended: Map<string, TaskWorkerFacts>, lookups: WorkerLookups): Map<string, TaskWorkerFacts> {
 const facts = new Map<string, TaskWorkerFacts>();
 for (const task of board.tasks) {
  const known = ended.get(task.id);
  if (known) { facts.set(task.id, known); continue; }
  const own = runs.of(task.id);
  if (!own) continue;
  const open = task.status !== "done" && task.status !== "dropped";
  const workers = open ? listWorkers(own.own, lookups) : [];
  const fact = { ...(workers.length ? { workers } : {}), workerCounts: countWorkers(own.all, lookups) };
  facts.set(task.id, fact);
  if (!own.all.some(isLive)) ended.set(task.id, fact);
 }
 return facts;
}
