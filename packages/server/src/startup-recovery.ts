/**
 * Startup crash recovery for interrupted durable turns.
 *
 * When a server process is killed mid-turn, pi-durable's `Harness.open()` resets surviving `running` tasks back to
 * `pending` and increments `restarts`, while `waiting` generation tasks keep waiting on their children. Left unchecked:
 *   - a crashed turn can replay indefinitely or hang across restarts;
 *   - `harness.resume()` running synchronously inside `open()` lets broken replays contend with or block
 *     `conversation.watch` and `conversation.submit`;
 *   - a `submissions` row whose turn is gone stays stuck in `placed`, and `work.json` keeps a stale `busySince`.
 *
 * This module inspects live tasks once before `harness.resume()`:
 *   1. Tasks from a killed turn at or past `restartCap` are marked `abortRequested` immediately (fast SQLite commit,
 *      no tool execution) and aborted cleanly once resumed, leaving a plain transcript note.
 *   2. Tasks from a killed turn below `restartCap` run under a bounded `timeoutMs` of quiet: any stored progress by the
 *      turn's tasks or in its conversation starts the limit again, so a slow replayed answer is left to finish. When
 *      the turn has been quiet for the whole limit, it and its owning generation are aborted cleanly with the same
 *      plain note.
 *   3. Any `placed` submission whose turn is already gone (and any stale `pi.live.run` pointing at a non-live task) is
 *      cleared before watches attach.
 *   4. Actual resumption (`harness.resume()`) is deferred to the next turn of the event loop so `conversation.watch`
 *      and `conversation.submit` answer immediately with stored state and stream recovery updates as they land.
 */
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context";
import {
	DEFAULT_RESTART_LIMIT,
	InboxDoc,
	LiveDoc,
	ROOT_CONVERSATION_ID,
	type CommitChange,
	type CommitObservation,
	type ConversationId,
	type Harness,
	type LiveState,
	type SubmissionId,
	type SubmissionRecord,
	type TaskId,
	type TaskRecord,
} from "@earendil-works/pi-durable";
import { errorMessage } from "./errors.ts";
import { serverSettings } from "./server-settings.ts";

/** Display-only transcript entry written when startup recovery aborts an interrupted turn. */
export const RECOVERY_NOTE_ENTRY = "kemiri.recovery-note";
/** Plain transcript note left when startup recovery stops a replayed turn. */
export const RECOVERY_ABORT_NOTE = "This step was interrupted by a restart and was stopped";
/** Default restart count at which a killed turn is aborted cleanly instead of replayed again. */
export const DEFAULT_STARTUP_REPLAY_RESTART_CAP = 3;
/**
 * Default time a replayed killed turn may stay quiet (no stored progress) before startup recovery aborts it. A model
 * can think or write for minutes without committing anything, so this is minutes, not seconds.
 */
export const DEFAULT_STARTUP_REPLAY_TIMEOUT_MS = 300_000;
/** The quiet limit, from `KEMIRI_STARTUP_REPLAY_TIMEOUT_MS` (a whole number of milliseconds above zero) or the default. */
export function startupReplayTimeoutMs(env: Record<string, string | undefined> = serverSettings): number {
	const value = env.KEMIRI_STARTUP_REPLAY_TIMEOUT_MS;
	return value !== undefined && /^[1-9]\d{0,9}$/.test(value) ? Number(value) : DEFAULT_STARTUP_REPLAY_TIMEOUT_MS;
}
/** Grace period when waiting for a timed-out task's abort invocation to unwind. */
const ABORT_JOIN_GRACE_MS = 5_000;

export type StartupRecoveryConfig = {
	restartCap?: number;
	timeoutMs?: number;
};

export type StartupRecoveryOptions = {
	harness: Harness;
	conversationIds: () => readonly number[];
	restartCap?: number;
	timeoutMs?: number;
	onMainIdleAfterAbort?: () => void;
	log: (message: string) => void;
};

type AbortReason = "restart_cap" | "timeout";

type TurnGroup = {
	conversationId: ConversationId;
	generationTaskId: TaskId | undefined;
	/** Ordered root-first (`pi.generation`, then `pi.tool`). */
	orderedTaskIds: TaskId[];
	allTaskIds: TaskId[];
	remainingTaskIds: Set<TaskId>;
	replayedTaskIds: Set<TaskId>;
	reason?: AbortReason;
	timer?: ReturnType<typeof setTimeout>;
	finalized?: boolean;
};

type AnyTaskRecord = TaskRecord<unknown, unknown, unknown>;

function isTurnTask(record: AnyTaskRecord): boolean {
	return (
		(record.kind === "pi.generation" || record.kind === "pi.tool") &&
		record.state.status !== "terminal" &&
		record.state.status !== "completing"
	);
}

/** A generation intentionally waiting on Kemiri's provider admission gate is not a crashed provider request. */
function isAdmissionWait(record: AnyTaskRecord): boolean {
	if (record.kind !== "pi.generation") return false;
	const checkpoint = (record.state as { checkpoint?: { phase?: unknown; admission?: unknown } }).checkpoint;
	return checkpoint?.phase === "request" && checkpoint.admission !== undefined;
}

function effectiveRestarts(record: AnyTaskRecord): number {
	return isAdmissionWait(record) ? 0 : (record.restarts ?? 0);
}

function groupTurnTasks(records: readonly AnyTaskRecord[]): AnyTaskRecord[][] {
	const turnTasks = records.filter(isTurnTask);
	if (turnTasks.length === 0) return [];
	const byId = new Map(turnTasks.map((record) => [record.id, record]));
	const parent = new Map<TaskId, TaskId>();
	for (const record of turnTasks) parent.set(record.id, record.id);
	const find = (id: TaskId): TaskId => {
		let root = id;
		while (parent.get(root) !== root) root = parent.get(root)!;
		let cur = id;
		while (cur !== root) {
			const next = parent.get(cur)!;
			parent.set(cur, root);
			cur = next;
		}
		return root;
	};
	const union = (a: TaskId, b: TaskId): void => {
		const ra = find(a);
		const rb = find(b);
		if (ra !== rb) parent.set(rb, ra);
	};

	for (const record of turnTasks) {
		if (record.owner !== undefined && byId.has(record.owner)) union(record.owner, record.id);
		if (record.state.status === "waiting") {
			for (const dep of record.state.on) {
				if (byId.has(dep)) union(record.id, dep);
			}
		}
	}

	const buckets = new Map<TaskId, AnyTaskRecord[]>();
	for (const record of turnTasks) {
		const root = find(record.id);
		let list = buckets.get(root);
		if (list === undefined) {
			list = [];
			buckets.set(root, list);
		}
		list.push(record);
	}

	return [...buckets.values()].map((group) =>
		group.sort((left, right) => {
			if (left.kind !== right.kind) return left.kind === "pi.generation" ? -1 : 1;
			return left.id - right.id;
		}),
	);
}

export class StartupRecovery {
	readonly #harness: Harness;
	readonly #conversationIds: () => readonly number[];
	readonly #restartCap: number;
	readonly #timeoutMs: number;
	readonly #onMainIdleAfterAbort: (() => void) | undefined;
	readonly #log: (message: string) => void;

	readonly #timedGroups = new Set<TurnGroup>();
	readonly #pendingAbortNotes = new Set<TurnGroup>();
	#observation: CommitObservation | undefined;
	#resumeTimer: ReturnType<typeof setTimeout> | undefined;
	#requiredRestartLimit: number | undefined;
	#abortingMainRunTaskId: TaskId | undefined;
	#stopped = false;

	constructor(options: StartupRecoveryOptions) {
		this.#harness = options.harness;
		this.#conversationIds = options.conversationIds;
		this.#restartCap = Math.max(1, Math.floor(options.restartCap ?? DEFAULT_STARTUP_REPLAY_RESTART_CAP));
		this.#timeoutMs = Math.max(1, Math.floor(options.timeoutMs ?? startupReplayTimeoutMs()));
		this.#onMainIdleAfterAbort = options.onMainIdleAfterAbort;
		this.#log = options.log;
	}

	/**
	 * Elevated `restartLimit` for pi-durable when a store already accumulated `restarts >= DEFAULT_RESTART_LIMIT` on a
	 * task being aborted at startup, so its abort handler runs cleanly instead of faulting.
	 */
	get requiredRestartLimit(): number | undefined {
		return this.#requiredRestartLimit;
	}

	/** The root conversation's run task ID if startup recovery already marked it for abort before resume. */
	get abortingMainRunTaskId(): TaskId | undefined {
		return this.#abortingMainRunTaskId;
	}

	/**
	 * Fast pre-resume pass: inspect live tasks, mark cap-exceeded killed turns `abortRequested`, settle orphaned
	 * `placed` submissions and stale `pi.live.run`, and attach a commit observer without calling `harness.resume()`.
	 */
	async prepare(): Promise<void> {
		if (this.#stopped) return;
		const inspected = await this.#harness.inspect(BACKGROUND_CONTEXT);
		const liveRecords = inspected.tasks.map(({ record }) => record);
		const liveById = new Map(liveRecords.map((record) => [record.id, record]));

		// 1. Classify killed-turn task groups before scheduling resumes.
		for (const tasks of groupTurnTasks(liveRecords)) {
			const maxEffective = Math.max(0, ...tasks.map(effectiveRestarts));
			const maxRaw = Math.max(0, ...tasks.map((task) => task.restarts ?? 0));
			const allAborted = tasks.every((task) => task.abortRequested);
			if (allAborted) {
				if (maxRaw >= DEFAULT_RESTART_LIMIT) this.#raiseRestartLimit(maxRaw);
				continue;
			}
			if (maxEffective < 1) continue;

			const generation = tasks.find((task) => task.kind === "pi.generation");
			const conversationId = (generation ?? tasks[0]!).conversationId;
			const orderedTaskIds = tasks.map((task) => task.id);
			const group: TurnGroup = {
				conversationId,
				generationTaskId: generation?.id,
				orderedTaskIds,
				allTaskIds: [...orderedTaskIds],
				remainingTaskIds: new Set(orderedTaskIds),
				replayedTaskIds: new Set(tasks.filter((task) => effectiveRestarts(task) >= 1).map((task) => task.id)),
			};

			if (maxEffective >= this.#restartCap) {
				if (maxRaw >= DEFAULT_RESTART_LIMIT) this.#raiseRestartLimit(maxRaw);
				group.reason = "restart_cap";
				this.#log(
					`startup recovery: aborting interrupted turn in conversation ${conversationId} (restarts ${maxEffective} >= cap ${this.#restartCap})`,
				);
				// Scheduling is paused, so abortTask only commits abortRequested = true and returns immediately.
				for (const task of tasks) {
					if (!task.abortRequested) await this.#harness.abortTask(task.id, BACKGROUND_CONTEXT);
				}
				this.#pendingAbortNotes.add(group);
				if (conversationId === ROOT_CONVERSATION_ID && generation !== undefined) {
					this.#abortingMainRunTaskId = generation.id;
				}
			} else {
				this.#timedGroups.add(group);
			}
		}

		// 2. Clear any `placed` submissions whose turn is gone, and any stale `pi.live.run` pointing at a dead task.
		await this.#clearOrphanedPlacedSubmissions(inspected.submissions, liveById);

		// 3. Observe commits before open() returns so early resume() calls (e.g. from conversation.submit) are covered.
		this.#observation = this.#harness.observeCommits({
			advance: ({ changes }) => {
				if (this.#stopped) return;
				for (const change of changes) {
					this.#noteProgress(change);
					if (change.type !== "task") continue;
					const record = change.value;
					if (record.state.status === "terminal") {
						this.#onTaskTerminal(record.id);
					} else if (record.state.status === "running") {
						this.#onTaskRunning(record.id);
					}
				}
			},
			end: () => {
				this.stop();
			},
		});
	}

	/**
	 * Defer `harness.resume()` and startup timeout timers to the next macrotask so `open()`, `conversation.watch`, and
	 * `conversation.submit` answer immediately with stored state and receive streamed updates.
	 */
	scheduleStart(): void {
		if (this.#stopped || this.#resumeTimer !== undefined) return;
		this.#resumeTimer = setTimeout(() => {
			this.#resumeTimer = undefined;
			this.#startNow();
		}, 0);
		this.#resumeTimer.unref?.();
	}

	stop(): void {
		this.#stopped = true;
		if (this.#resumeTimer !== undefined) {
			clearTimeout(this.#resumeTimer);
			this.#resumeTimer = undefined;
		}
		for (const group of this.#timedGroups) {
			if (group.timer !== undefined) {
				clearTimeout(group.timer);
				group.timer = undefined;
			}
		}
		this.#timedGroups.clear();
		this.#pendingAbortNotes.clear();
		this.#observation?.detach();
		this.#observation = undefined;
	}

	#raiseRestartLimit(maxRestarts: number): void {
		const needed = Math.max(DEFAULT_RESTART_LIMIT, maxRestarts + 2);
		if (this.#requiredRestartLimit === undefined || needed > this.#requiredRestartLimit) {
			this.#requiredRestartLimit = needed;
		}
	}

	#startNow(): void {
		if (this.#stopped) return;
		for (const group of this.#timedGroups) this.#armTimeout(group);
		try {
			this.#harness.resume();
		} catch (error) {
			this.#log(`startup recovery: resume skipped: ${errorMessage(error)}`);
			return;
		}
		// In case an early submit() already resumed and completed a cap-aborted group before this timer fired.
		for (const group of [...this.#pendingAbortNotes]) {
			if (group.remainingTaskIds.size === 0) void this.#finalizeAbortedGroup(group);
		}
	}

	#armTimeout(group: TurnGroup): void {
		if (this.#stopped || group.timer !== undefined || group.replayedTaskIds.size === 0) return;
		group.timer = setTimeout(() => {
			group.timer = undefined;
			void this.#abortTimedOutGroup(group);
		}, this.#timeoutMs);
		group.timer.unref?.();
	}

	/** Stored work by a replayed turn's tasks, or a new entry in its conversation, restarts that turn's quiet limit. */
	#noteProgress(change: CommitChange): void {
		for (const group of this.#timedGroups) {
			if (group.timer === undefined) continue;
			const mine = change.type === "task" ? group.allTaskIds.includes(change.value.id) && change.value.state.status !== "terminal"
				: change.type === "entry" && change.value.conversationId === group.conversationId;
			if (!mine) continue;
			clearTimeout(group.timer);
			group.timer = undefined;
			this.#armTimeout(group);
		}
	}

	#onTaskRunning(taskId: TaskId): void {
		for (const group of this.#timedGroups) {
			if (group.replayedTaskIds.has(taskId) || group.remainingTaskIds.has(taskId)) {
				this.#armTimeout(group);
			}
		}
	}

	#onTaskTerminal(taskId: TaskId): void {
		for (const group of [...this.#timedGroups]) {
			group.remainingTaskIds.delete(taskId);
			group.replayedTaskIds.delete(taskId);
			if (group.replayedTaskIds.size === 0) {
				if (group.timer !== undefined) {
					clearTimeout(group.timer);
					group.timer = undefined;
				}
				this.#timedGroups.delete(group);
			}
		}
		for (const group of [...this.#pendingAbortNotes]) {
			group.remainingTaskIds.delete(taskId);
			if (group.remainingTaskIds.size === 0) {
				void this.#finalizeAbortedGroup(group);
			}
		}
	}

	async #abortTimedOutGroup(group: TurnGroup): Promise<void> {
		if (this.#stopped || !this.#timedGroups.has(group)) return;
		this.#timedGroups.delete(group);
		if (group.replayedTaskIds.size === 0) return;

		group.reason = "timeout";
		this.#pendingAbortNotes.add(group);
		this.#log(
			`startup recovery: aborting replayed turn in conversation ${group.conversationId} after ${this.#timeoutMs}ms`,
		);
		for (const id of group.orderedTaskIds) {
			if (this.#stopped || !group.remainingTaskIds.has(id)) continue;
			try {
				const abortContext = withAbortSignal(AbortSignal.timeout(ABORT_JOIN_GRACE_MS), BACKGROUND_CONTEXT);
				await this.#harness.abortTask(id, abortContext);
			} catch (error) {
				if (this.#stopped) return;
				this.#log(`startup recovery: abort of task ${id} did not settle cleanly: ${errorMessage(error)}`);
			}
		}
		if (this.#stopped) return;
		// Check whether all tasks reached terminal state during the abort calls.
		for (const id of [...group.remainingTaskIds]) {
			const record = await this.#harness.getTask(id, BACKGROUND_CONTEXT).catch(() => undefined);
			if (record === undefined || record.state.status === "terminal") group.remainingTaskIds.delete(id);
		}
		if (group.remainingTaskIds.size === 0) {
			await this.#finalizeAbortedGroup(group);
		}
	}

	async #finalizeAbortedGroup(group: TurnGroup): Promise<void> {
		if (this.#stopped || group.finalized) return;
		group.finalized = true;
		this.#pendingAbortNotes.delete(group);
		try {
			const outcome = await this.#harness.commit(async (tx) => {
				const live = await tx.doc(LiveDoc, group.conversationId);
				const inbox = await tx.doc(InboxDoc, group.conversationId);
				await tx.appendEntry(group.conversationId, {
					kind: RECOVERY_NOTE_ENTRY,
					data: {
						text: RECOVERY_ABORT_NOTE,
						reason: group.reason ?? "restart_cap",
						taskIds: group.allTaskIds,
					},
				});
				if (
					live.runFailure !== undefined &&
					group.generationTaskId !== undefined &&
					live.runFailure.taskId === group.generationTaskId &&
					live.runFailure.reason === "aborted" &&
					live.runFailure.detail === undefined
				) {
					live.runFailure.detail = RECOVERY_ABORT_NOTE;
				}
				return { idle: live.run === undefined, hasQueued: inbox.items.length > 0 };
			}, BACKGROUND_CONTEXT);

			if (this.#stopped) return;
			if (outcome.idle && group.conversationId === ROOT_CONVERSATION_ID) {
				this.#onMainIdleAfterAbort?.();
			}
			// If the user submitted a message while recovery was aborting the dead turn, start it now.
			if (outcome.idle && outcome.hasQueued) {
				const conversation = await this.#harness.conversation(group.conversationId, BACKGROUND_CONTEXT);
				await conversation?.submit({ type: "continue" }, BACKGROUND_CONTEXT).catch((error: unknown) => {
					this.#log(`startup recovery: could not start queued input in conversation ${group.conversationId}: ${errorMessage(error)}`);
				});
			}
		} catch (error) {
			if (!this.#stopped) {
				this.#log(`startup recovery: could not finalize aborted turn in conversation ${group.conversationId}: ${errorMessage(error)}`);
			}
		}
	}

	async #clearOrphanedPlacedSubmissions(
		submissions: readonly SubmissionRecord[],
		liveById: ReadonlyMap<TaskId, AnyTaskRecord>,
	): Promise<void> {
		const placed = submissions.filter((submission) => submission.status === "placed");
		const conversationIds = new Set<ConversationId>([
			ROOT_CONVERSATION_ID,
			...this.#conversationIds().map((id) => id as ConversationId),
			...placed.map((submission) => submission.conversationId),
		]);
		if (conversationIds.size === 0) return;

		await this.#harness.commit(async (tx) => {
			// Perform every read before the first write to satisfy pi-durable's ReadAfterWrite rule.
			const lives = new Map<ConversationId, LiveState>();
			for (const id of conversationIds) {
				if ((await tx.conversation(id)) === undefined) continue;
				lives.set(id, await tx.doc(LiveDoc, id));
			}

			const submissionIds = new Set<SubmissionId>(placed.map((submission) => submission.id));
			for (const live of lives.values()) {
				if (live.run !== undefined && !liveById.has(live.run.taskId)) {
					for (const inputId of live.run.inputs) submissionIds.add(inputId);
				}
			}
			const storedSubmissions = new Map<SubmissionId, SubmissionRecord | undefined>();
			for (const id of submissionIds) {
				storedSubmissions.set(id, await tx.submission(id));
			}

			const settled = new Set<SubmissionId>();
			let clearedRuns = 0;

			for (const [conversationId, live] of lives) {
				if (live.run === undefined || liveById.has(live.run.taskId)) continue;
				for (const inputId of live.run.inputs) {
					const record = storedSubmissions.get(inputId);
					if (record?.status === "placed" && !settled.has(inputId)) {
						tx.settleSubmission(inputId, { status: "unanswered", reason: "aborted" });
						settled.add(inputId);
					}
				}
				delete live.run;
				delete live.generation;
				delete live.tools;
				delete live.nestedTools;
				clearedRuns += 1;
				this.#log(`startup recovery: cleared stale pi.live.run in conversation ${conversationId}`);
			}

			for (const submission of placed) {
				if (settled.has(submission.id)) continue;
				const current = storedSubmissions.get(submission.id);
				if (current?.status !== "placed") continue;
				const live = lives.get(submission.conversationId);
				const ownedByLiveRun =
					live?.run !== undefined &&
					liveById.has(live.run.taskId) &&
					live.run.inputs.includes(submission.id);
				if (ownedByLiveRun) continue;
				tx.settleSubmission(submission.id, { status: "unanswered", reason: "aborted" });
				settled.add(submission.id);
			}

			if (settled.size > 0 || clearedRuns > 0) {
				this.#log(
					`startup recovery: settled ${settled.size} orphaned placed submission(s) and cleared ${clearedRuns} stale run(s)`,
				);
			}
		}, BACKGROUND_CONTEXT);
	}
}
