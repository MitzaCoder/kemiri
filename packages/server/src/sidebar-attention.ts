/** Compact summaries from the watches the runtime already owns, not a board watch per client/project. */
import { ProjectAttentionSchema, type ProjectAttention, type ProjectActivity, type Board, type WorkerSummary, type ThreadSummary, type AttentionFailure, type BoardQuestion, MAIN_THREAD_ID } from "@kemiri/protocol";
import { Value } from "typebox/value";
import { join } from "node:path";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { attentionTaskOpen, ownerQuestionOpen, taskLater } from "./attention-later.ts";
import { requestAttention, topRequest } from "./request-attention.ts";

export const EMPTY_ATTENTION: ProjectAttention = {
	questions: 0, warnings: 0, reviewTasks: 0, waitingTasks: 0, nextReturnAt: null,
	failedWorkers: 0, failedThreads: 0, runningWorkers: 0, failedCoordinators: 0, failedCoordinatorId: null, failedTaskIds: [],
	questionTaskId: null, warningTaskId: null, reviewTaskId: null, failedWorkerTaskId: null, failedThreadId: null,
	stepsTasks: 0, stepsTaskId: null,
};

/** Each row of the Needs you list is in exactly one category, so the sum is the number of rows. Archived projects have none. */
export function projectNeedsYouCount(state: string, archived: boolean | undefined, activity: ProjectActivity | undefined, attention: ProjectAttention | undefined): number {
	if (archived) return 0;
	return (attention?.questions ?? activity?.openQuestions ?? 0) + (attention?.warnings ?? 0) +
		Number(state === "failed") + (attention?.failedCoordinators ?? Number(state !== "failed" && activity?.coordinator === "failed")) +
		(attention?.failedWorkers ?? 0) + (attention?.failedThreads ?? 0) + (attention?.stepsTasks ?? 0) + (attention?.reviewTasks ?? 0);
}

/**
 * One entry for each row of the Needs you list, so no number adds up the separate needs of one request. The clients list
 * the same rows; `fixtures/needs-you.json` pins the rule for the server, the web and Android.
 */
export type NeedsYouRow = {
	/** The most urgent need of the request, or what the taskless item is. */
	kind: "failed" | "question" | "warning" | "steps" | "review";
	/** Where a link goes: the part with the need, not always the request itself. */
	taskId: string | null;
	requestId?: string;
	/** Whose list shows the row: the owner of the request, or the asker of a question without an open request. */
	threadId: string | null;
};

const questionsKind = (questions: readonly BoardQuestion[]) => questions.length > 0 && questions.every(question => question.kind === "warning") ? "warning" as const : "question" as const;

export function needsYouRows(board: Pick<Board, "questions" | "tasks">): NeedsYouRow[] {
	const waiting = board.questions.filter(question => !question.postponed && ownerQuestionOpen(question));
	// A board without lifted request states (the feature is off) still counts requests.
	const { needsByRequest, requestsByPart } = requestAttention(board.tasks, waiting);
	const tasksById = new Map(board.tasks.map(task => [task.id, task]));
	const questionsByRequest = new Map<string, BoardQuestion[]>();
	const loose: NeedsYouRow[] = [];
	for (const question of waiting) {
		const task = question.taskId == null ? undefined : tasksById.get(question.taskId);
		const request = task && (requestsByPart.get(task.id) ?? (task.parent == null ? task : undefined));
		if (request && attentionTaskOpen(request)) questionsByRequest.set(request.id, [...questionsByRequest.get(request.id) ?? [], question]);
		else loose.push({ kind: questionsKind([question]), taskId: question.taskId, threadId: question.threadId ?? null });
	}
	const rows: NeedsYouRow[] = [];
	for (const task of board.tasks) {
		if (task.parent != null || !attentionTaskOpen(task) || task.state?.group === "later") continue;
		const need = needsByRequest.get(task.id);
		const state = task.state?.fromPartId ? task.state : need?.state ?? task.state;
		const asked = questionsByRequest.get(task.id) ?? [];
		const row = { requestId: task.id, threadId: task.ownerThreadId ?? null };
		// Without derived states, a question comes before the stored status.
		if (!task.state && asked.length) rows.push({ ...row, taskId: asked[0]!.taskId, kind: questionsKind(asked) });
		else if (state?.group === "needs_you") {
			const taskId = state.fromPartId ?? need?.task.id ?? task.id;
			rows.push({ ...row, taskId, kind: state.kind === "failed" ? "failed" : state.kind === "steps_needed" ? "steps" : state.kind === "review" ? "review"
				: questionsKind(asked.filter(question => state.refs.includes(question.id))) });
		}
	}
	return [...rows, ...loose];
}

/** Failed requests are counted with the other failures, in `needsYouFailures`. */
export function rowAttention(rows: readonly NeedsYouRow[]) {
	const of = (kind: NeedsYouRow["kind"]) => rows.filter(row => row.kind === kind);
	const [questions, warnings, steps, reviews] = [of("question"), of("warning"), of("steps"), of("review")];
	return {
		questions: questions.length, questionTaskId: questions[0]?.taskId ?? null,
		warnings: warnings.length, warningTaskId: warnings[0]?.taskId ?? null,
		stepsTasks: steps.length, stepsTaskId: steps[0]?.taskId ?? null,
		reviewTasks: reviews.length, reviewTaskId: reviews[0]?.taskId ?? null,
	};
}

export function boardAttention(board: Pick<Board, "questions" | "tasks">, withLater = [...board.tasks, ...board.questions].some(row => row.later !== undefined)) {
	const waiting = board.tasks.filter((task) => task.status === "waiting" && !task.state?.liveWorkSince);
	const dates = waiting.flatMap((task) => task.waiting?.until && Number.isFinite(Date.parse(task.waiting.until)) ? [task.waiting.until] : []);
	dates.sort((left, right) => Date.parse(left) - Date.parse(right));
	const laterDates = [...board.tasks, ...board.questions].flatMap(row => row.later ? [row.later.until] : []).sort();
	return {
		...(withLater ? { laterItems: laterDates.length, nextLaterAt: laterDates[0] ?? null } : {}),
		...rowAttention(needsYouRows(board)), waitingTasks: waiting.length, nextReturnAt: dates[0] ?? null,
	};
}

type FailureThread = { occurredAt?: string } & Pick<ThreadSummary, "id" | "title" | "conversationId" | "status" | "updatedAt" | "archived" | "kind" | "taskId" | "parentThreadId">;
export type FailureAttention = {
	failure: AttentionFailure; sourceKey: string; coordinatorId: string;
	/** The task itself reads Failed, so its request's row stands for this run. */
	failedTaskRow: boolean;
	requestId?: string;
};

/** The same incident records feed the coordinator list, sidebar and Tasks panel. */
export function actionableFailures(
	tasks: readonly Board["tasks"][number][], workers: readonly WorkerSummary[], threads: readonly FailureThread[],
	acknowledged: Readonly<Record<string, string>> = {},
 withLater = false,
): FailureAttention[] {
	const taskById = new Map(tasks.map(task => [task.id, task]));
	const threadById = new Map(threads.map(thread => [thread.id, thread]));
	const failures: FailureAttention[] = [];
	const coordinatorOf = (threadId: string): string => {
		const thread = threadById.get(threadId);
		const coordinator = thread?.kind === "coordinator" ? thread.id : thread?.parentThreadId ?? MAIN_THREAD_ID;
		return threadById.get(coordinator)?.archived ? MAIN_THREAD_ID : coordinator;
	};
	function add(kind: AttentionFailure["kind"], source: Pick<WorkerSummary, "id" | "title" | "taskId" | "updatedAt" | "conversationId">, threadId: string, occurredAt = source.updatedAt) {
		const task = source.taskId == null ? undefined : taskById.get(source.taskId);
		if (source.taskId != null && (!task || task.archived || task.status === "done" || task.status === "dropped")) return;
		const sourceKey = JSON.stringify([kind, threadId, source.id]);
		const id = JSON.stringify([sourceKey, source.conversationId, source.updatedAt]);
		if (acknowledged[sourceKey] === id) return;
  const later = withLater && task && taskLater({ tasks: [...tasks] }, task);
  if (later && Date.parse(occurredAt) <= Date.parse(later.since) && task.state?.group === "later") return;
		const failedTaskRow = task?.state?.kind === "failed";
		const request = task && topRequest(task, taskById);
		failures.push({ sourceKey, failedTaskRow, ...(request ? { requestId: request.id } : {}),
			coordinatorId: failedTaskRow ? coordinatorOf((request ?? task).ownerThreadId ?? MAIN_THREAD_ID) : coordinatorOf(threadId),
			failure: { id, kind, title: source.title || source.id, threadId,
				...(kind === "worker" ? { workerId: source.id } : {}), ...(task ? { taskId: task.id } : {}) },
		});
	}
	for (const worker of workers) {
		if (worker.status === "failed") add("worker", worker, worker.threadId ?? MAIN_THREAD_ID);
	}
	for (const thread of threads) {
		if (!thread.archived && thread.status === "failed") add(thread.kind === "coordinator" ? "coordinator" : "job", thread, thread.id, thread.occurredAt);
	}
	return failures;
}

/**
 * Every failure row of the list: failed requests, each standing for its failed runs, and `own`, the runs no failed
 * request shows. A blocked task reads Failed without any failed run.
 */
export function needsYouFailures(rows: readonly NeedsYouRow[], failures: readonly FailureAttention[]) {
	const requests = rows.filter(row => row.kind === "failed").map(row => ({ row, run: failures.find(({ failure }) => failure.taskId === row.taskId)?.failure }));
	const shown = new Set(requests.map(({ row }) => row.requestId));
	const shownTasks = new Set(requests.map(({ row }) => row.taskId));
	const listedTasks = new Set<string>();
	const own = failures.filter(({ failedTaskRow, failure, requestId }) => {
		if (failure.taskId === undefined) return true;
		if (shownTasks.has(failure.taskId) || (failedTaskRow && shown.has(requestId))) return false;
		if (!failedTaskRow) return true;
		if (listedTasks.has(failure.taskId)) return false;
		listedTasks.add(failure.taskId);
		return true;
	});
	return { requests, own };
}

export function projectFailureAttention(workers: readonly Pick<WorkerSummary, "status">[], failures: readonly FailureAttention[], rows: readonly NeedsYouRow[]) {
	const { requests, own } = needsYouFailures(rows, failures);
	const all = [
		...requests.map(({ row, run }) => ({ kind: run?.kind ?? "worker" as const, taskId: row.taskId, threadId: run?.threadId ?? null })),
		...own.map(({ failure }) => ({ kind: failure.kind, taskId: failure.taskId ?? null, threadId: failure.threadId })),
	];
	const of = (kind: AttentionFailure["kind"]) => all.filter(row => row.kind === kind);
	const [failedWorkers, failedJobs, failedCoordinators] = [of("worker"), of("job"), of("coordinator")];
	return {
		runningWorkers: workers.filter(worker => worker.status === "running").length,
		failedWorkers: failedWorkers.length, failedWorkerTaskId: failedWorkers[0]?.taskId ?? null,
		failedThreads: failedJobs.length, failedThreadId: failedJobs[0]?.threadId ?? null,
		failedCoordinators: failedCoordinators.length, failedCoordinatorId: failedCoordinators[0]?.threadId ?? null,
		failedTaskIds: [...requests.flatMap(({ row }) => row.taskId ?? []), ...own.flatMap(({ failedTaskRow, failure }) => failedTaskRow && failure.taskId ? [failure.taskId] : [])],
	};
}

/** Small independent file: lists can read it without starting a Harness; writes serialize per project. */
export class ProjectAttentionStore {
	readonly #pendingLater = new Map<string, string>();
 readonly #legacy = new Map<string, ProjectAttention>();
 readonly #cache = new Map<string, ProjectAttention | undefined>();
	readonly #writes = new Map<string, Promise<void>>();
	constructor(readonly projectDir: (id: string) => string, readonly onError: (error: unknown) => void = () => undefined) {}
	async read(id: string): Promise<ProjectAttention | undefined> {
		if (this.#cache.has(id)) return this.#cache.get(id);
		let attention: ProjectAttention | undefined;
		try {
			const stored = await readJsonFile(join(this.projectDir(id), "attention.json"));
			if (Value.Check(ProjectAttentionSchema, stored) && "needsYouRowCounts" in stored && stored.needsYouRowCounts === true) {
				const { needsYouRowCounts: _, legacyLaterAttention, pendingLaterAt, ...summary } = stored as ProjectAttention & { needsYouRowCounts: true; legacyLaterAttention?: unknown; pendingLaterAt?: unknown };
    if (typeof pendingLaterAt === "string" && Number.isFinite(Date.parse(pendingLaterAt))) this.#pendingLater.set(id, pendingLaterAt);
    if (Value.Check(ProjectAttentionSchema, legacyLaterAttention)) this.#legacy.set(id, { ...legacyLaterAttention, runningWorkers: 0 });
				attention = { ...summary, runningWorkers: 0 };
			}
		} catch { /* Missing/corrupt summaries fall back to activity, not a broken project list. */ }
		// A watch may have published while the file was being read.
		if (!this.#cache.has(id)) this.#cache.set(id, attention);
		return this.#cache.get(id);
	}
	legacy(id: string): ProjectAttention | undefined { return this.#legacy.get(id); }
 pendingLaterAt(id: string): string | undefined { return this.#pendingLater.get(id); }
 update(id: string, patch: Partial<ProjectAttention>, legacyPatch?: Partial<ProjectAttention>, pendingLaterAt?: string | null): boolean {
		const previous = this.#cache.get(id);
		const next = { ...(previous ?? EMPTY_ATTENTION), ...patch };
		const previousLegacy = this.#legacy.get(id);
  const previousPending = this.#pendingLater.get(id);
  const pending = pendingLaterAt === undefined ? previousPending : pendingLaterAt;
  if (pending) this.#pendingLater.set(id, pending); else this.#pendingLater.delete(id);
  const legacyLaterAttention = next.laterItems || next.nextLaterAt ? { ...(previousLegacy ?? previous ?? EMPTY_ATTENTION), ...legacyPatch } : undefined;
  if (legacyLaterAttention) this.#legacy.set(id, legacyLaterAttention);
  else this.#legacy.delete(id);
  if (JSON.stringify(previous) === JSON.stringify(next) && JSON.stringify(previousLegacy) === JSON.stringify(legacyLaterAttention) && previousPending === (pending ?? undefined)) return false;
		this.#cache.set(id, next);
		const write = (this.#writes.get(id) ?? Promise.resolve()).catch(() => undefined)
			.then(() => writeJsonFile(join(this.projectDir(id), "attention.json"), { ...next, needsYouRowCounts: true, ...(legacyLaterAttention ? { legacyLaterAttention } : {}), ...(pending ? { pendingLaterAt: pending } : {}) }, 0o600))
			.catch(this.onError);
		this.#writes.set(id, write);
		return true;
	}
	async flush(): Promise<void> { await Promise.all(this.#writes.values()); }
}
