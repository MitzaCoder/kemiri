import { firstUsable, modelMove, type ModelHealth, type ModelRoute } from "./worker-fallback.ts";
import { agentCodeLinkSource } from "./agent-code-links.ts";
import { recordOverviewLegacyWorker } from "./overview-records.ts";
import { PROVIDER_UNREACHABLE } from "./provider-outage.ts";
import type { AgentApps } from "./agent-apps.ts";
import type { ActiveApps } from "./app-tools.ts";
import { browserNoticeEntry, harnessEntry, OWNER_CHAT_ENTRY } from "./wire.ts";
import type { ChatFileStore } from "./chat-files.ts";
import { isInlineImageBlock, isTranscriptImageRef } from "./transcript-images.ts";
import { workerCommandIntent } from "./worker-command-intent.ts";
import { acpToolLabel, acpToolStep } from "./official-agents/acp-activity.ts";
import { recordAcpActivity } from "./official-agents/acp-recording.ts";
import { appendLiveFact, runningLiveSources } from "./task-live.ts";
import type { ArtifactStore, TaskArtifactSave } from "./artifacts.ts";
import { officialAgentWorkerTools } from "./official-agents/mcp-worker-tools.ts";
import { isWorkerOnlyModel, type OfficialAgentSessions } from "./official-agents/provider.ts";
import { browserOverrideNote } from "./browser-overrides.ts";
import { type WorkerBrowserAvailability, type WorkerBrowserService, type UnsavedProof, workerBrowserInstructions, unsavedProofList } from "./worker-browser.ts";
import { mcpRoleExtension } from "./mcp.ts";
import { agentModelNameSchema, MODEL_NAME_DESCRIPTION, modelRefText, modelSignInProblem, resolveAgentModel, splitModelThinking } from "./model-selection.ts";
import { recordTimelineRun, workerTimeLine } from "./task-timeline.ts";
import { activityRunStart, activityTracking, endActivitySource } from "./task-activity.ts";
import { noteTaskFact } from "./task-freshness.ts";
import { workerTaskProgress, workerTaskProgressTool } from "./worker-task-progress.ts";
import { stateKind } from "./state-identity.ts";
/**
 * Workers: background, restart-safe child conversations the project's coordinator delegates work to.
 *
 * This file builds on pi-durable's background subagent pattern (persistent children owned by a background anchor task,
 * answers delivered back to the parent by background reporter tasks). What differs is what the harness needs:
 *
 * - The worker is born from the coordinator's transcript: `worker_spawn` records the ID, task title, model, isolation
 *   and workspace in a durable document on the coordinator conversation, so a list survives restarts.
 * - A worker's tools run either in the project directory (`shared`) or in a `jj workspace` the server creates in the data
 *   directory (`workspace`), so its edits stay out of the project until the coordinator merges them.
 * - Only the worker's final answer (its report) enters the coordinator's context, never the worker's transcript.
 * - Request IDs derive from the tool call that started the message, so a rerun after a crash cannot send a message or
 *   post a report twice.
 *
 * Every coordinator thread of the project (main and its background threads, `threads.ts`) has its own workers: the list
 * lives on that thread's conversation and its reports go back to it, while the board and the worker model defaults stay
 * the project's, on main's conversation. A background thread's workers never run in the project checkout: `shared`
 * means the thread's own workspace, and `workspace` a jj workspace under the thread's directory.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage, ImageContent, Models, TextContent } from "@earendil-works/pi-ai";import {
 GenerationTask, hook,
	AssistantEntry,
	type Conversation,
	type ConversationId,
	configure,
	defineDoc,
	defineExtension,
	defineTask,
	defineTool,
	type EntryId,
	type EntryRecord,
	type Extension,
	type Harness,
	InboxDoc,
	type JsonObject,
	LiveDoc,
	type LiveState,
	section,
	type Task,
	type TaskId,
	type TaskRuntime,
	type ToolRegistration,
	type Tx,
} from "@earendil-works/pi-durable";
import {
	CHECK_IN_PREFIX,
	type ModelRef,
	type ScheduleOnReport,
	THINKING_LEVELS,
	type ThinkingLevel,
	type TranscriptImageRef,
	type WorkerDefaults,
	type WorkerIsolation,
	type WorkerModel,
	type WorkerStatus,
	type WorkerSummary,
} from "@kemiri/protocol";
import { type Static, Type } from "typebox";
import { mkdir } from "node:fs/promises";
import {
	BoardDoc,
	type BoardService,
	foldTaskLiveIn,
	type BoardState,
	type TaskHistoryState,
	HARNESS_WRITER,
	addTimelineEvent,
	inProgressMinutes,
 linksOfBoard,
 logLinkChanges,
	moveTaskForWorker,
 inferCoordinatorTaskFocusIn,
 taskIdsNamedInRun,
	openBoard,
	openTaskHistory,
	BUILDER_PHASE_RULE,
	PHASE_TASK_RULE,
	recordScheduledReport,
	recordScheduleProblem,
	scopesOverlap,
	snapshotStatusChanges,
	statusesOf,
	taskTime,
} from "./board.ts";
import { type CoordinatorPlace, Coordinators } from "./coordinators.ts";
import { ServerError, errorMessage } from "./errors.ts";
import { JjError, ensureJjWorkspace, jjRoot, jjWorkspaceRevision, keepJjWorkspaceCurrent, removeJjWorkspace, workspacePath } from "./jj.ts";
import type { TaskChangeObserver } from "./task-changes.ts";
import type { WorkerLessonStore } from "./worker-lessons.ts";
import {
	type Notifier,
	scheduleDoneNotification,
	scheduleFailureNotification,
	workerNotification,
} from "./notifications.ts";
import type { OutsideModelApprovals } from "./outside-model-approvals.ts";
import type { Project } from "./projects.ts";
import { formatRunStamp } from "./schedules.ts";
import type { MemoryStore } from "./memory.ts";
import type { RequestLogStore } from "./request-log-store.ts";
import { readWorkerBrief } from "./worker-brief.ts";
import type { RunningCommand } from "./command-meter.ts";
import { sendWaitNote, unreadWorkerMessages, workerWaitLine } from "./worker-waits.ts";

/** How many forgotten workers stay in the list as history. */
export const KEPT_DONE_WORKERS = 20;

/** An explicit passive answer to a queued request already covered by the previous report. */
export const NO_NEW_WORKER_REPORT = "Nothing new.";

export type WorkerRecord = ModelRoute & {
	pendingBrowserOverrides?: string[];
 activityRunId?: string;
	/** The newest message handed to the worker: an older message's stopped run must not undo the restart it caused. */
	lastMessageCallId?: string;
	/** Retire the prior official-agent grant when assigning a new job, not when correcting a live link. */
	bridgeGeneration?: string;
	id: string;
	title: string;
	conversationId: number;
	isolation: WorkerIsolation;
	workspacePath: string | null;
	model: ModelRef;
	thinkingLevel: ThinkingLevel | null;
	status: WorkerStatus;
	/** Missing on older records and on starts without an explicit agent choice. */
	modelNamedByAgent?: true;
	/** Original pick, even after fallback. */
	coordinatorModel?: ModelRef;
	/** The schedule that started this worker, when the harness started it rather than the coordinator. */
	scheduleId?: string | null;
	/** The board task the worker runs, when the coordinator named one; absent on workers started before the board. */
	taskId?: string | null;
	/** Retitled/reused workspaces require explicit trailers rather than single-task fallback. */
	workspaceReused?: boolean;
	spawnedByCallId: string | null;
	createdAt: string;
	updatedAt: string;
	lastReport: string | null;
	failure: string | null;
	/** The background task that owns the worker's conversation, so its work outlives the coordinator's turns. */
	anchorTaskId: number;
};

async function startWorkerOnTask(tx: Tx, mainId: ConversationId, board: BoardState, taskId: string,
	input: { id: string; title: string }, now: string, key: string, opened?: TaskHistoryState) {
	const before = statusesOf(board);
	const linksBefore = linksOfBoard(board);
	const moved = moveTaskForWorker(board, {
		key,
		taskId,
		move: { kind: "spawned", workerId: input.id },
		now,
	});
	await logLinkChanges(tx, mainId, board, linksBefore, { by: HARNESS_WRITER, at: now });
	// Only a fresh spawn needs the legacy start event. A move already records a run on the new task.
	await snapshotStatusChanges(tx, mainId, board, before, {
		by: HARNESS_WRITER,
		at: now,
		key,
	});
	const task = board.tasks.find((candidate) => candidate.id === taskId);
	if (opened && moved !== undefined && task !== undefined) {
		addTimelineEvent(opened, task, {
			at: now,
			kind: "worker",
			label: `Worker ${input.id} started`,
			detail: input.title,
			ref: input.id,
			by: HARNESS_WRITER,
		});
		if (!board.taskActivityEnabled) recordOverviewLegacyWorker(opened, task.id);
	}
	return moved?.notices ?? [];
}

/** Project-local actor identity survives name reuse and distinguishes resumed runs. */
export async function syncWorkerActivity(tx: Tx, service: WorkerService, worker: WorkerRecord, coordinatorId: number): Promise<void> {
 if (!worker.taskId) return;
 const board = await openBoard(tx, service.mainId as ConversationId);
 const tracking = activityTracking(board, worker.taskId);
 const threadId = service.coordinators.threadIdOf(coordinatorId) ?? "main";
 const previous = Object.values(tracking.sources).sort((a,b) => b.since.localeCompare(a.since)).find(s => s.actor.kind === "worker" && s.actor.threadId === threadId && s.actor.conversationId === worker.conversationId);
 if (worker.status === "running" && (!worker.activityRunId || (previous?.state !== "running" && previous?.actor.runId === worker.activityRunId))) worker.activityRunId = worker.updatedAt;
 const runId = worker.activityRunId ?? worker.createdAt;
 const id = `${threadId}:${worker.conversationId}:${runId}`;
 if (worker.status === "running") {
  for (const source of Object.values(tracking.sources)) if (source.actor.kind === "worker" && source.actor.threadId === threadId && source.actor.name === worker.id && source.actor.id !== id) {
   if (source.state === "failed" && source.actor.conversationId === worker.conversationId) source.state = "ended"; // Retry of this conversation, not reuse of a worker name.
   endActivitySource(tracking, source.actor.id, worker.updatedAt);
   await foldTaskLiveIn(tx, service.mainId as ConversationId, board, worker.taskId, source.actor.id, "reported", worker.updatedAt, "", await service.taskArtifactSaves());
  }
  if (tracking.sources[id]?.state !== "running") tracking.sources[id] = { actor: { id, kind: "worker", name: worker.id, threadId, conversationId: worker.conversationId, runId }, state: "running", title: worker.title, since: worker.updatedAt };
 } else if (worker.status === "failed") {
  const source = tracking.sources[id];
  if (source) appendLiveFact(board, worker.taskId, source, worker.updatedAt, "failure", `${worker.id} failed`);
  await foldTaskLiveIn(tx, service.mainId as ConversationId, board, worker.taskId, id, "failed", worker.updatedAt, worker.failure ?? "no reason given", await service.taskArtifactSaves());
  const startedAt = source && activityRunStart(source);
  tracking.sources[id] = { ...source, ...(startedAt ? { startedAt } : {}), actor: { id, kind: "worker", name: worker.id, threadId, conversationId: worker.conversationId, runId }, state: "failed", title: worker.title, since: worker.updatedAt, failure: worker.failure ?? "no reason given" };
  tracking.lastEndedAt = worker.updatedAt;
 } else {
  endActivitySource(tracking, id, worker.updatedAt);
  await foldTaskLiveIn(tx, service.mainId as ConversationId, board, worker.taskId, id, worker.status === "stopped" ? "stopped" : "reported", worker.updatedAt, "", await service.taskArtifactSaves());
 }
 const task = board.tasks.find(task => task.id === worker.taskId);
 if (task) {
  const history = await openTaskHistory(tx, service.mainId as ConversationId, task.id);
  const outcome = worker.status === "running" ? "running" : worker.status === "failed" ? "failed" : worker.status === "stopped" ? "stopped" : "reported";
  recordTimelineRun(history, task, { id, kind: "worker", name: worker.id, threadId, conversationId: worker.conversationId, runId }, outcome, worker.updatedAt,
   outcome === "failed" ? worker.failure ?? "no reason given" : outcome === "reported" ? reportGist(worker.lastReport ?? "") : worker.title);
 }
}

/** Read-only on subsequent requests in the same run; no transaction or document writes. */
export async function syncWorkerActivityRun(service: WorkerService, conversationId: number, runId: string, context: Context = BACKGROUND_CONTEXT): Promise<void> {
 const place = await service.workerOf(conversationId, context);
 const owner = place && service.coordinators.placeOfThread(place.threadId);
 if (!place?.record.taskId || !owner || place.record.activityRunId === runId) return;
 await service.harness.commit(async tx => {
  const doc = await tx.doc(WorkersDoc, owner.conversationId as ConversationId);
  const worker = doc.workers[place.record.id];
  if (!worker || worker.conversationId !== conversationId || worker.status === "stopped" || worker.status === "done" || worker.activityRunId === runId) return;
  worker.activityRunId = runId;
  worker.updatedAt = new Date().toISOString();
  await syncWorkerActivity(tx, service, { ...worker, status: "running" }, owner.conversationId);
 }, context);
}

export type WorkersState = {
	workers: Record<string, WorkerRecord>;
	/** The worker model the user last picked with a message; null until they pick one. */
	defaults: { model: ModelRef | null; thinkingLevel: ThinkingLevel | null };
	/** The live periodic check-in task, so two worker starts cannot create two timers. Null when none runs. */
	checkInTaskId: number | null;
};

/**
 * The project's workers, stored next to the coordinator conversation so they survive a restart and stay with it. Not a
 * system prompt section: it changes too often, and the coordinator reads it through `worker_list` instead.
 */
export const WorkersDoc = defineDoc<WorkersState>({
	kind: stateKind("workers"),
	version: 2,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	checkpointWhen: () => false,
	initial: () => ({ workers: {}, defaults: { model: null, thinkingLevel: null }, checkInTaskId: null }),
	// Version 1 had no check-in task: give existing projects none, so the next worker start creates one.
	migrate: (value) => ({ ...(value as WorkersState), checkInTaskId: (value as WorkersState).checkInTaskId ?? null }),
});

export function emptyWorkersState(): WorkersState {
	return WorkersDoc.definition.initial() as WorkersState;
}

/**
 * A worker saved by an earlier release can name an Antigravity `-high` alias, which the catalog no longer offers: its next
 * turn would fail. Move its record and its conversation to the base model with High thinking, keeping a level the worker
 * already had. Returns whether anything changed.
 */
export async function migrateLegacyWorkerModel(tx: Tx, worker: WorkerRecord): Promise<boolean> {
	const { model, thinkingLevel } = splitModelThinking(worker.model);
	if (model.modelId === worker.model.modelId) return false;
	worker.model = model;
	worker.thinkingLevel = worker.thinkingLevel ?? thinkingLevel ?? null;
	await configure(tx, worker.conversationId as ConversationId, { model });
	return true;
}

/** Cap wire `WorkerSummary.lastReport` (clamped to 4 lines in web/Android previews); full reports stay in the transcript. */
export const MAX_WORKER_SUMMARY_REPORT_CHARS = 1_000;

function summaryReport(report: string | null): string | null {
	if (report === null || report.length <= MAX_WORKER_SUMMARY_REPORT_CHARS) return report;
	return `${report.slice(0, MAX_WORKER_SUMMARY_REPORT_CHARS - 1).trimEnd()}…`;
}

export function workerSummary(record: WorkerRecord, threadId?: string): WorkerSummary {
	return {
		...(threadId === undefined ? {} : { threadId }),
		id: record.id,
		title: record.title,
		status: record.status,
		model: record.model,
		...(record.coordinatorModel ? { coordinatorModel: record.coordinatorModel } : {}),
		...(record.modelNote ? { modelNote: record.modelNote } : {}),
		thinkingLevel: record.thinkingLevel,
		isolation: record.isolation,
		workspacePath: record.workspacePath,
		conversationId: record.conversationId,
		scheduleId: record.scheduleId ?? null,
		taskId: record.taskId ?? null,
		spawnedByCallId: record.spawnedByCallId,
		createdAt: record.createdAt,
		updatedAt: record.updatedAt,
		lastReport: summaryReport(record.lastReport),
		failure: record.failure,
	};
}

function summariesOf(state: WorkersState | Readonly<WorkersState> | undefined, threadId?: string): WorkerSummary[] {
	if (state === undefined) return [];
	return Object.values(state.workers)
		.sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
		.map((record) => workerSummary(record, threadId));
}

function defaultsOf(state: WorkersState | Readonly<WorkersState> | undefined): WorkerDefaults {
	return state?.defaults ?? { model: null, thinkingLevel: null };
}

// --- workers that answer back ------------------------------------------------------------------------------------

/**
 * The anchor owns one worker conversation and finishes at once, so a worker survives the coordinator's turns, its Esc
 * and its idle waits; only `conversation.abort({ background: true })` reaches it.
 */
const WorkerAnchor = defineTask<null, { phase: "done" }, null>({
	name: stateKind("worker-anchor"),
	version: 1,
	initial: () => ({ phase: "done" }),
	phases: {
		done: (_anchor, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context),
	},
	abort: (_anchor, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});

type ReporterInput = {
	browserHandBack?: { taskId: string | null; sender?: string };
	workerId: string;
	/** The worker's conversation. */
	conversationId: number;
	/** The tool call that sent the message: request IDs derive from it, so a rerun cannot send it twice. */
	callId: string;
	message: string | (TextContent | ImageContent | TranscriptImageRef)[];
	/** Steer (false) or queue behind the current answer (true). */
	followUp: boolean;
	/**
	 * The scheduled run this message belongs to, when the harness started the worker instead of the coordinator. It
	 * decides what the report does to the coordinator (`record` never starts a turn) and that a `shared` run is
	 * forgotten once it reports.
	 */
	schedule?: { id: string; title?: string; onReport: ScheduleOnReport; isolation: WorkerIsolation };
};

type ReporterState =
	| { phase: "deliver" }
	| { phase: "proof"; answerId?: EntryId; text: string | null; notice: string }
	| { phase: "report"; answerId?: EntryId; text: string | null; status: WorkerStatus; failure: string | null }
	// Older notify checkpoints already committed their board changes and recorded/notify decision.
	| { phase: "notify"; answerId?: EntryId; text: string | null; status: WorkerStatus; failure: string | null; recorded: boolean; notify: boolean; decisionPending?: boolean; proofSuffix?: string };

/**
 * Delivers one message to one worker and reports its answer back.
 *
 * The worker's answer is the only thing that reaches the coordinator: the reporter appends it as a follow-up input, so
 * the coordinator reads a report instead of a whole transcript. Inputs use the sending call's request ID; reports use
 * the final answer entry's ID, since several steered inputs can share it. Admission and board changes are atomic.
 */
function createWorkerReporter(service: WorkerService): Task<ReporterInput, ReporterState, null, object> {
	return defineTask<ReporterInput, ReporterState, null>({
		name: stateKind("worker-reporter"),
		version: 1,
		initial: () => ({ phase: "deliver" }),
		phases: {
			deliver: async (reporter, runtime, context) => {
				const { workerId, conversationId, callId, message, followUp } = reporter.input;
				const initial = (await runtime.snapshot(WorkersDoc, runtime.conversationId, context))?.workers[workerId];
				if (initial === undefined || initial.status === "done" || initial.conversationId !== conversationId) {
					await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
					return;
				}
				await service.waitBrowser(conversationId);
				const submission = await service.withReportAdmission(conversationId, async () => {
					let forgotten = false;
					await runtime.commit(async (tx) => {
						const state = await tx.doc(WorkersDoc, runtime.conversationId);
						const worker = state.workers[workerId];
						forgotten = worker === undefined || worker.status === "done" || worker.conversationId !== conversationId;
						if (reporter.input.browserHandBack && (worker?.status === "stopped" || (worker?.taskId ?? null) !== reporter.input.browserHandBack.taskId)) forgotten = true;
						if (forgotten || worker === undefined) return;
						if (worker.status !== "running" && worker.taskId != null) {
							const board = await openBoard(tx, service.mainId as ConversationId);
							noteTaskFact(board, worker.taskId, { actor: "coordinator", kind: "worker_resume", reason: "worker resumed", at: new Date().toISOString() });
						}
						if (worker.status !== "running") worker.activityRunId = callId;
						worker.lastMessageCallId = callId;
						worker.status = "running";
						worker.updatedAt = new Date().toISOString();
						await syncWorkerActivity(tx, service, worker, runtime.conversationId);
					}, context);
					if (forgotten) return null;
					const worker = await runtime.conversation(conversationId as ConversationId, context);
					return worker?.submit(
						// Forwarded pasted images are TranscriptImageRef blocks hydrated in beforeRequest.
						{ type: "input", ...(reporter.input.browserHandBack ? { entry: browserNoticeEntry(reporter.input.browserHandBack.sender) } : {}), content: message as unknown as string | (TextContent | ImageContent)[], whenBusy: followUp ? "followUp" : "steer", requestId: `worker-message:${callId}` },
						context,
					);
				});
				if (submission === null) {
					await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
					return;
				}
				if (submission === undefined) {
					await runtime.commit(
						() => ({
							status: "running",
							checkpoint: {
								phase: "report",
								text: null,
								status: "failed",
								failure: "its conversation is gone",
							},
						}),
						context,
					);
					return;
				}
				const settled = await submission.wait(context);

				if (settled.status === "unanswered") {
					// A stop is the coordinator's own decision: it already knows, and nothing should be posted back.
					const stopped = settled.reason === "aborted";
					const worker = await service.workerOf(conversationId, context);
					const live = settled.reason === "model_error" && worker && service.isOfficialAgent(worker.record.model)
						? await runtime.snapshot(LiveDoc, conversationId as ConversationId, context) : undefined;
					await runtime.commit(
						() => ({
							status: "running",
							checkpoint: {
								phase: "report",
								text: null,
								status: stopped ? "stopped" : "failed",
								failure: stopped ? null : settled.detail === PROVIDER_UNREACHABLE ? PROVIDER_UNREACHABLE : live?.runFailure?.detail ?? settled.reason,
							},
						}),
						context,
					);
					return;
				}

				// The report is the answer's text; the rest of the worker's transcript stays in its conversation.
				const answered = settled.answer;
				const proof = await service.unsavedProof(conversationId);
				const notice = proof === undefined ? undefined : `Unsaved proof files in ${JSON.stringify(proof.directory)}: ${unsavedProofList(proof)} (${proof.names.length} of ${proof.total}). Save the ones you mean to keep with artifact_save paths, or say why not. This is the only proof reminder for this run.`;
				await runtime.commit(
					async (tx) => {
						const answer = answered === undefined ? undefined : await tx.entry(AssistantEntry, answered);
						const text = answerText(answer?.model?.[0] as AssistantMessage | undefined);
						return {
							status: "running",
							checkpoint: notice === undefined
								? { phase: "report", answerId: answered, text, status: "idle", failure: null }
								: { phase: "proof", answerId: answered, text, notice },
						};
					},
					context,
				);
			},
			proof: async (reporter, runtime, context) => {
				// The notice is checkpointed before submission. Its request ID deduplicates restart/reporter retries.
				const { conversationId, callId } = reporter.input;
				const { answerId, text, notice } = reporter.state.checkpoint;
				let nextAnswer = answerId;
				let answered = false;
				let stopped = false;
				try {
					const initial = await service.workerOf(conversationId, context);
					stopped = initial === undefined || initial.record.status === "stopped" || initial.record.status === "done";
					if (!stopped) {
						await service.waitBrowser(conversationId);
						const submission = await service.withReportAdmission(conversationId, async () => {
							const place = await service.workerOf(conversationId, context);
							stopped = place === undefined || place.record.status === "stopped" || place.record.status === "done";
							if (stopped) return undefined;
							const worker = await runtime.conversation(conversationId as ConversationId, context);
							return worker?.submit({ type: "input", content: notice, whenBusy: "followUp",
								requestId: `worker-proof:${conversationId}:${answerId ?? callId}` }, context);
						});
						const settled = await submission?.wait(context);
						if (settled?.status === "done") { nextAnswer = settled.answer; answered = true; }
						else if (settled?.status === "unanswered" && settled.reason === "aborted") stopped = true;
					}
				} catch (error) { service.log(`worker proof reminder: ${errorMessage(error)}`); }
				// Never re-enter the proof phase for the reminder's answer, even if files remain unsaved.
				await runtime.commit(async tx => {
					const answer = !answered || nextAnswer === undefined ? undefined : await tx.entry(AssistantEntry, nextAnswer);
					return { status: "running", checkpoint: {
						phase: "report", answerId: nextAnswer,
						text: stopped ? null : answered ? answerText(answer?.model?.[0] as AssistantMessage | undefined) : text,
						status: stopped ? "stopped" : "idle", failure: null,
					} };
				}, context);
			},
			report: async (reporter, runtime, context) => {
				// Keep the old phase boundary so reporters persisted by earlier releases can resume.
				const proof = await service.unsavedProof(reporter.input.conversationId);
				const checkpoint = reporter.state.checkpoint;
				const suffix = proof === undefined ? "" : `\n\nUnsaved proof files: ${unsavedProofList(proof)} (${proof.names.length} of ${proof.total}).`;
				await runtime.commit(() => ({
					status: "running",
					checkpoint: { ...checkpoint, text: checkpoint.text === null ? null : checkpoint.text + suffix,
						proofSuffix: checkpoint.text === null ? suffix : "",
						phase: "notify", recorded: false, notify: true, decisionPending: true },
				}), context);
			},
			notify: async (reporter, runtime, context) => {
				const { workerId, callId, schedule, conversationId } = reporter.input;
				const { text, status, failure } = reporter.state.checkpoint;
				// Bounded cleanup never delays the durable report or notifications.
				// After a stop, a newer message may already have restarted the worker; its browser and agent process are in use.
				const newest = (await service.workerOf(conversationId, context))?.record.lastMessageCallId;
				const restarted = status === "stopped" && newest !== undefined && newest !== callId;
				if ((status !== "idle" && !restarted) || schedule?.isolation === "shared") {
					void service.cleanupBrowser(conversationId, schedule?.isolation === "shared");
					void service.closeOfficialAgent(conversationId);
				}
				if (text !== null) {
					try {
						const worker = await service.workerOf(conversationId);
						if (worker?.record.workspacePath && worker.record.status !== "done" && worker.record.status !== "stopped") {
							await service.recordWorkspaceChanges(worker.record.workspacePath, worker.record, worker.threadId, undefined, callId);
						}
					} catch (error) { service.log(`worker report attribution: ${errorMessage(error)}`); }
				}
				const owner = (await service.coordinators.conversation(runtime.conversationId)) ?? service.coordinator;
				const body = text === null ? failureReport(workerId, failure) : reportText(workerId, text);
				const workerReport = body === null ? null : body + (reporter.state.checkpoint.proofSuffix ?? "");
				const scheduledRecord = schedule?.onReport === "record";
				let notify = false;
				let browserNote: string | undefined;
				let notificationTaskId: string | null = null;
				let lessonReport: { taskId: string | null; at: string } | undefined;
				await service.withReportAdmission(conversationId, () => runtime.commit(async (tx) => {
					// A steer can settle several submissions with one final answer. Their sending call IDs differ;
					// the answer entry does not. Recover it for checkpoints written before answerId was stored too.
					const sent = await tx.submissionByRequest(conversationId as ConversationId, `worker-message:${callId}`);
					const answerId = reporter.state.checkpoint.answerId ?? (sent?.status === "done" && "answer" in sent ? sent.answer : undefined);
					const requestId = answerId === undefined ? `worker-report:${callId}` : `worker-answer:${conversationId}:${answerId}`;
					const existing = await tx.submissionByRequest(runtime.conversationId, requestId);
					const legacy = await tx.submissionByRequest(runtime.conversationId, `worker-report:${callId}`);
					const terminal = { status: "terminal" as const, outcome: { status: "completed" as const, result: null } };
					if (existing !== undefined || legacy !== undefined) return terminal;
					const state = await tx.doc(WorkersDoc, runtime.conversationId);
					const worker = state.workers[workerId];
					if (text !== null && worker?.lastReport !== text) {
						lessonReport = { taskId: worker?.conversationId === conversationId ? worker.taskId ?? null : null, at: new Date().toISOString() };
					}
					const decisionPending = reporter.state.checkpoint.decisionPending === true;
					// A builder cannot release an isolated schedule worker by hand. Retire the
					// conversation on report but keep its checkout and path available for review.
					const forget = schedule !== undefined && (schedule.isolation === "shared" || await service.isDirectIn(tx, owner.id));
					// A legacy shared worker may already have retired in the report phase.
					const retiredBySchedule = !decisionPending && forget && reporter.state.checkpoint.notify;
					const forgotten = worker === undefined || worker.conversationId !== conversationId || (worker.status === "done" && !retiredBySchedule);
					const quiet = forgotten || (decisionPending
						? text !== null && (worker?.lastReport === text || text.trim() === NO_NEW_WORKER_REPORT)
						: !reporter.state.checkpoint.notify);
					const recorded = scheduledRecord || quiet || reporter.state.checkpoint.recorded;
					notify = !quiet && reporter.state.checkpoint.notify;
					if (notify) notificationTaskId = worker?.taskId ?? null;
					if (decisionPending && !forgotten && worker !== undefined) {
						// Reads come before the first write. A failure moves the worker's task to blocked; a report moves nothing,
						// the coordinator moves the task to review once it checked the work. A failed scheduled run opens (or
						// updates) its schedule's task. A stop moves nothing: the coordinator chose it.
						const taskId = worker.taskId ?? null;
						const scheduleId = worker.scheduleId ?? null;
						const moves = worker.status !== "stopped" && status === "failed";
						// A `record` run of a schedule has no coordinator turn to move its task: the harness puts the run in it.
						const recordsRun = scheduledRecord && scheduleId !== null && worker.status !== "stopped" && status === "idle" && text !== null && taskId !== null;
						// The board is the project's, on main's conversation, whichever thread's worker this is.
						const board =
							taskId !== null || (moves && scheduleId !== null) || recordsRun
								? await openBoard(tx, service.mainId as ConversationId)
								: undefined;
						const history =
							board !== undefined && taskId !== null ? await openTaskHistory(tx, service.mainId as ConversationId, taskId) : undefined;
						const now = new Date().toISOString();
						if (worker.pendingBrowserOverrides?.length) {
							browserNote = browserOverrideNote(workerId, worker.pendingBrowserOverrides);
							delete worker.pendingBrowserOverrides;
						}
						if (board !== undefined) {
							const key = requestId;
							const reason = `worker ${workerId} failed: ${failure ?? "no reason given"}`;
							const before = statusesOf(board);
							if (recordsRun && scheduleId !== null && taskId !== null && text !== null) {
								recordScheduledReport(board, { key, scheduleId, taskId, workerId, text, now });
							} else if (moves && taskId !== null) {
								moveTaskForWorker(board, { key, taskId, move: { kind: "failed", workerId, reason }, now });
							} else if (moves && scheduleId !== null) {
								recordScheduleProblem(board, { key, scheduleId, title: schedule?.title ?? scheduleId, reason, now, ownerThreadId: service.coordinators.threadIdOf(owner.id) });
							}
							await snapshotStatusChanges(tx, service.mainId as ConversationId, board, before, { by: HARNESS_WRITER, at: now, key });
							// The timeline says what became of the worker: a report, or the failure and its reason.
							const task = board.tasks.find((candidate) => candidate.id === taskId);
							if (history !== undefined && task !== undefined && worker.status !== "stopped") {
								if (status === "failed") {
									addTimelineEvent(
										history,
										task,
										{ at: now, kind: "worker", label: `Worker ${workerId} failed`, detail: failure ?? "no reason given", ref: workerId, by: HARNESS_WRITER },
										key,
									);
								} else if (text !== null) {
									if (addTimelineEvent(
										history,
										task,
										{ at: now, kind: "worker", label: `Worker ${workerId} reported`, detail: reportGist(text), ref: workerId, by: HARNESS_WRITER },
										key,
									) && !recordsRun) noteTaskFact(board, task.id, { actor: "worker", kind: "worker_report", reason: "worker reported; work advanced", at: now });
								}
								if (!board.taskActivityEnabled) recordOverviewLegacyWorker(history, task.id);
							}
							if (history !== undefined && task !== undefined && browserNote !== undefined) {
								// Only a line to read. A "worker" entry would be folded into the worker's run.
								addTimelineEvent(history, task, { at: now, kind: "milestone", label: browserNote, by: HARNESS_WRITER }, `${key}:browser`);
							}
						}
						// A stop that arrived while the answer was in flight wins over the answer.
						// And a message sent after the stop wins over the stopped run.
						const superseded = status === "stopped" && worker.lastMessageCallId !== undefined && worker.lastMessageCallId !== callId;
						if (worker.status !== "stopped" && !superseded) worker.status = status;
						worker.updatedAt = now;
						worker.failure = failure;
						if (text !== null) worker.lastReport = text;
						if (forget) {
							worker.status = "done";
							if (schedule?.isolation === "shared") worker.workspacePath = null;
							pruneDone(state);
						}
					}
					let timeLine: string | undefined;
					if (worker !== undefined && !forgotten) {
      const live = await tx.doc(LiveDoc, worker.conversationId as ConversationId);
      await syncWorkerActivity(tx, service, live.run && !live.run.afterRun && worker.status !== "stopped" && worker.status !== "done" ? { ...worker, status: "running", failure: null } : worker, runtime.conversationId);
      if (worker.taskId) timeLine = workerTimeLine(await openTaskHistory(tx, service.mainId as ConversationId, worker.taskId), conversationId);
     }
     // Admission, the timeline and task completion share one commit. A restart cannot replay one
					// without the others, and a second reporter for this answer finds the existing submission.
					const entry = harnessEntry(text === null ? "failure" : "report", workerId);
					const timed = workerReport === null || timeLine === undefined ? workerReport : `${workerReport}\n\n[Harness] Time: ${timeLine}`;
					const report = browserNote && timed !== null ? `${timed}\n\n[Harness] For information, nothing to do: ${browserNote}` : timed;
					if (report !== null && !await service.coordinators.queueWhileHeld?.(tx, owner.id, report, requestId, entry)) {
						await owner.admit(tx, recorded ? {
							type: "write", entry: { ...entry, model: [{ role: "user", content: report, timestamp: runtime.now() }] }, requestId,
						} : { type: "input", entry, content: report, whenBusy: "followUp", requestId });
					}
					return terminal;
				}, context));
				if (lessonReport !== undefined && text !== null) {
					service.captureLesson({ workerId, report: text, ...lessonReport,
						threadId: service.coordinators.threadIdOf(runtime.conversationId) ?? null });
				}
				if (notify) {
					const threadId = service.coordinators.threadIdOf(runtime.conversationId);
					service.notifyWorkerReport({ workerId, callId, text, status, failure, schedule, taskId: notificationTaskId,
						...(threadId === undefined ? {} : { threadId }),
					});
				}
			},
		},
		abort: (_reporter, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});
}

function answerText(message: AssistantMessage | undefined): string {
	return (message?.content ?? []).flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
}

/** What the coordinator reads when a worker answers: the report, clearly marked as coming from a worker. */
function reportText(workerId: string, text: string): string {
	const body = text.trim().length === 0 ? "(the worker answered with no text)" : text.trim();
	return `[worker ${workerId} reported]\n${body}`;
}

/** And when it could not: nothing for a stop, which the coordinator asked for. */
/** The start of a worker's report as a timeline line: its first sentences on one line, clipped. */
export function reportGist(text: string): string {
	const line = text.replace(/(^|\s)#{1,6}\s+/g, "$1").replace(/\s+/g, " ").trim();
	return line.length <= 200 ? line : `${line.slice(0, 199)}…`;
}

function failureReport(workerId: string, failure: string | null): string | null {
	if (failure === null) return null;
	return `[worker ${workerId} failed: ${failure}]`;
}

// --- model resolution --------------------------------------------------------------------------------------------

export type ResolvedWorkerModel = { model: ModelRef; thinkingLevel: ThinkingLevel | null };

export type ResolveWorkerModelResult =
	| { ok: true; route?: ModelRoute; value: ResolvedWorkerModel }
	| { ok: false; message: string };

export function projectWorkerModel(projectModels: readonly WorkerModel[], ref: ModelRef): WorkerModel | undefined {
	return projectModels.find((model) => model.provider === ref.provider && model.modelId === ref.modelId);
}

/** Running agent-named overrides across all of the project's worker lists and background jobs. */
export async function countRunningModelOverrides(
	service: WorkerService,
	projectModels: readonly WorkerModel[] = service.project.workerModels,
	context: Context = BACKGROUND_CONTEXT,
): Promise<number> {
	const jobs = await service.runningJobModelOverrides(context);
	let count = jobs.filter((model) => !projectWorkerModel(projectModels, model)).length;
	for (const place of service.coordinators.places()) {
		const workers = await service.runningWorkers(context, place.conversationId);
		count += workers.filter((worker) => worker.modelNamedByAgent === true && !projectWorkerModel(projectModels, worker.model)).length;
	}
	return count;
}

export const DELEGATED_MODEL_OVERRIDE_DESCRIPTION = "Leave model unset for ordered fallback. Pass it only when the owner named a model for this work. Ask the owner if unsure which model they meant.";

export function modelChoiceAdvice(model: ModelRef, order: readonly WorkerModel[]): string {
	const first = order[0];
	if (!first || projectWorkerModel([first], model)) return "";
	return `\nThe project starts with ${modelRefText(first)}. Keep this choice if the owner named it. Otherwise start again with model unset.`;
}

export const DELEGATED_THINKING_DESCRIPTION = "Leave out to use the chosen worker model's configured thinking level or its own default. Set a level only if the owner asked for it for this task; that request does not carry to the next task.";

/** Explicit starts keep only later fallbacks. Saved schedules and unlisted models stay pinned. */
export function resolveWorkerModel(options: {
	forThread?: boolean;
	explicit?: ModelRef | undefined;
	pinned?: boolean;
	health?: ModelHealth;
	explicitThinkingLevel?: ThinkingLevel | undefined;
	legacyDefaults?: WorkerDefaults | undefined;
	threadWorkerModel?: WorkerModel | undefined;
	projectModels: readonly WorkerModel[];
	models: Models;
}): ResolveWorkerModelResult {
	const available = (ref: ModelRef): boolean => {
		const { model } = splitModelThinking(ref);
		return options.models.getModel(model.provider, model.modelId) !== undefined;
	};
	const resolve = (ref: ModelRef): ResolvedWorkerModel => {
		const { model, thinkingLevel } = splitModelThinking(ref);
		return {
			model,
			thinkingLevel: options.explicitThinkingLevel ?? thinkingLevel ?? options.legacyDefaults?.thinkingLevel ??
				projectWorkerModel(options.projectModels, model)?.thinkingLevel ?? null,
		};
	};

	if (options.explicit !== undefined) {
		if (!available(options.explicit)) return { ok: false, message: `Unknown model ${modelRefText(options.explicit)}.` };
		const value = resolve(options.explicit);
		const listed = projectWorkerModel(options.projectModels, value.model);
		if (options.pinned || !listed) return { ok: true, value };
		const candidates = options.projectModels.filter(available);
		if (options.forThread && candidates.length === 1) return { ok: true, value };
		return { ok: true, value, route: { fallbacks: candidates.slice(candidates.indexOf(listed) + 1) } };
	}

	const fromThread = options.threadWorkerModel;
	if (fromThread !== undefined && !projectWorkerModel(options.projectModels, fromThread)) {
		if (!available(fromThread)) return { ok: false, message: `Worker model no longer available: ${fromThread.provider}/${fromThread.modelId}. Choose another model.` };
		const { model, thinkingLevel } = splitModelThinking(fromThread);
		return { ok: true, value: { model, thinkingLevel: options.explicitThinkingLevel ?? thinkingLevel ?? fromThread.thinkingLevel ?? null } };
	}

	const fromUser = options.legacyDefaults?.model;
	if (fromUser != null && !projectWorkerModel(options.projectModels, fromUser)) {
		if (!available(fromUser)) return { ok: false, message: `Worker model no longer available: ${fromUser.provider}/${fromUser.modelId}. Choose another model.` };
		return { ok: true, value: resolve(fromUser) };
	}

	const candidates = options.projectModels.filter(available);
	const chosen = firstUsable(candidates, options.health ?? (() => undefined));
	// With every login blocked, start on the first and let request admission wait.
	const first = chosen?.model ?? candidates[0];
	if (first) {
		// A thread with no alternative must report a failed turn to its parent.
		if (options.forThread && candidates.length === 1) return { ok: true, value: resolve(first) };
		const skipped = chosen?.skipped ?? [];
		return { ok: true, value: resolve(first), route: {
			fallbacks: chosen?.fallbacks ?? candidates.slice(1),
			...(skipped.length ? { modelNote: `Started on ${first.modelId}: ${skipped.join(", ")}.` } : {}),
		} };
	}

	return {
		ok: false,
		message:
			"No worker model is set or available. Pick the project's default worker model in the composer or in Settings → Workers, or name a model in worker_spawn or on the schedule.",
	};
}

// --- prompts -----------------------------------------------------------------------------------------------------

/** Prompt text on when a `codemode` script beats direct tool calls; shared by coordinator and worker, byte-stable. */
const CODEMODE_GUIDANCE = `A codemode script calls your tools as \`await tools.<name>(args)\` and only what it returns or prints reaches you. Write one to run independent calls together (\`Promise.allSettled\`), to keep only part of a large output (filter, count, extract), to repeat an operation over many items, or for a chain whose later steps follow mechanically from earlier ones. For a single call whose whole output you need, call the tool directly: a script that only wraps one call costs more and clutters the chat. Return only what you need, never raw dumps, e.g. \`const [a, b] = await Promise.allSettled([tools.read({ path: "a.ts" }), tools.bash({ command: "rg -c TODO src" })]); return { a: a.status, todos: b.value?.output };\`. \`tools.bash\` resolves with \`{ output, exitCode, ... }\` even on a non-zero exit, so check \`exitCode\` instead of expecting it to throw.`;

/** How to write task prose, for every coordinator and task worker; byte-stable. */
const WRITING_RULE = `Write task text for a person. Start with what is different for the reader, not what you did. Give each fact its own sentence or line. Use plain words and whole sentences with verbs and small words, about 20 words per line, no semicolon chains. The limit is on a line, not the number of lines. Keep steps and answers complete. Say what is not done as plainly as what is. Use names, not bare IDs. Don't repeat status, questions, decisions or files.
Leave the record to the page: no commit hashes, change IDs, check counts, file paths or worker names in prose. Use the \`Kemiri-Task: T…\` trailer, save files with \`artifact_save\` and \`taskId\`, and put checks in \`checks\` (name, result, count if known).`;

/** Examples name content on purpose: generic headings such as "Cause" would only be a new fixed form. */
const RESULTS_BLOCK_RULE = `Write Results in the shape the work needs, not as a form: short \`text\` paragraphs, a \`list\` for what is a list, a \`table\` only to compare. Add zero to four \`heading\` blocks of your own that name what stands under them. Don't repeat Summary. Say what held and what didn't. Use proof to say what a saved file shows and setup for test conditions. For example:
- A bug: "Why the list jumped", then "Your place now stays".
- A study: what to do now in a paragraph, then "Why one oven is enough".
- A new feature: "What customers see", then "What the counter gets".
- Work still going on: a paragraph or two on what works so far, no headings.`;

/** How main and background coordinators write reports and move tasks; byte-stable. */
function reportRules(builder = false) {
	return `Each task has a report the owner reads instead of the chat. Now is automatic; holding a task alone is not activity. Keep Results and Next current with \`board.write_report\`. Prefer \`blocks\` for new reports. Start with Summary in one or two sentences, then Results. Replace only the named sections; \`[]\` clears blocks. Plain sections still work for a short Next or a long numbered procedure. Save a short \`milestone\` only for meaningful changes. Nothing made up.

${WRITING_RULE}

${RESULTS_BLOCK_RULE}

Would the owner need this again? Put it on the task first:
- Summary takes one or two outcomes. Put each gap or leftover in Not done as a risk.
- Your steps is for manual actions: one numbered step block per action, starting with a verb. Keep exact values and commands in \`copyText\`. Clear Your steps when done; rewriting Next leaves it alone. Next is for one or two actions agents will take.
- A choice → \`ask\`. Ask the owner on the request. The first sentence is the question, and a choice can answer it. Give only what is needed to choose, in at most three short lines after the question; don't retell the task. Use \`choices\` with a short \`label\` and an \`effect\` saying what happens if picked. Set \`recommended\` on at most one choice and say why in a line. Use \`ask\` for other questions too, and kind \`warning\` for warnings.
- Detail longer than a screen, a big table or a diagram → a file on the task (\`artifact_save\` with \`taskId\`). Keep the conclusions in the report.
- Attach a \`sectionViews\` view only for a big table, diagram or visual comparison, after the conclusions are in blocks. Never put required facts only in the view.
- An answer to a task message → the full answer in the feedback note. Short status answers stay in the note only; longer answers also update the report.
A chat reply is a line or two naming the task; it may repeat what is on the task. Never leave required facts only in chat or a file.

A message starting with "[task T12, feedback F3] " is feedback F3 on that task. Don't copy it to the description. Use the \`board\` action \`feedback\`: a note can answer, change or leave a question unchanged. Settle questions sent back by the note before marking it handling or addressed. When done, give the answer or say what addressed it. If you withdrew a question, name it and say why in the feedback note.

A message starting with "[reports]" names stale sections or detail that is only in chat. Read the task with show_task. Rewrite only stale sections; file missing detail using the routes above, not in another chat reply. When you read a task earlier and write later, pass the eventSeq show_task gave you as coveredEventSeq, so anything that happened since stays marked.

Only the owner closes a request, a task with no parent. You close its parts: set a part done when you have checked it. Never send a part to review. Put any manual checks in \`steps\` on the request. When a task's work is done but it waits on something outside the owner's control that the owner named (a review, a release, a reply), move it to waiting with that waitingFor note.${builder ? "" : " A worker's report does not move its task: check the work, then move the task yourself."} When you keep screenshots or videos for a task with artifact_save, pass its taskId and tag them by platform and state, for example \`web, phone, dark\` (a before/after pair differs only in \`before\` and \`after\`).`;
}
const REPORT_RULES = reportRules();

/**
 * The "Show UI changes" rule (`project.uiProof`), as the paragraph plus its blank line, or "" when the setting is off.
 * Byte-stable: it depends only on the setting. The coordinator also puts it in worker briefs and keeps the demo recipe;
 * a worker only follows it.
 */
export function uiProofParagraph(project: Project, role: "coordinator" | "worker" | "builder"): string {
	if (project.uiProof === "off") return "";
	const videos = project.uiProof === "screenshots-and-videos";
	const coordinator = role !== "worker";
	const proof = `Any change a user can see in a UI (a web page, an app screen) is proven before ${coordinator ? "it goes to review" : "you report"}. For a bug, show it before and after: reproduce it first, then show it fixed. Use before/after screenshots${videos ? ", plus a short screen recording of the interaction" : ""}. Drive the real UI headless (a browser, or an emulator or device for an app). Save the proof with artifact_save and taskId, tagged by platform and state. Say what it shows in \`results\`, without listing the files. A change with nothing visible needs no proof, and backends and terminals are never recorded. An HTML artifact saved with artifact_save is its own proof: the owner opens it directly, so don't screenshot or record it. It shows in the chat by itself: save it with \`showInChat: false\` if it only feeds another page or is a template.`;
	if (role === "builder") return `${proof} Use the demo recipe in project memory or record one for next time.\n\n`;
	return `${
		coordinator
			? `${proof} Put this rule in every worker brief. The first time the project needs a demo, work out the recipe (how to start the app, test data, how to drive the UI, where artifacts may live) and keep it in project memory, so later workers reuse it.`
			: `${proof} If your brief or the project's memory gives a demo recipe, use it.`
	}\n\n`;
}

/** The prompt's paragraph on check-ins, shared by main and the background threads. */
function checkInsParagraph(project: Project): string {
	const cadence = project.checkIns.enabled
		? `While at least one worker runs, the harness wakes you every ${project.checkIns.intervalMinutes} minute${
				project.checkIns.intervalMinutes === 1 ? "" : "s"
			} with a message starting with "${CHECK_IN_PREFIX}" that carries this digest for every running worker. Treat it as a prompt to judge: steer a worker on a wrong path, stop one that is wasting time.`
		: "Periodic check-ins are turned off in this project's settings; use worker_peek yourself if you want to look in on a worker.";
	return `${cadence} When any harness input (including board notes, approvals, check-ins and worker reports) needs no answer, reply with exactly [quiet] and nothing else. Never use it for any message from the owner, a warning or a question.`;
}

/** Shared by main and background coordinators. */
const DELEGATED_MODEL_RULE = "Leave model unset: work starts on the project's first worker model and Kemiri moves down the list only on a usage limit, outage or overload. When the owner names a model for work in chat, on the task or in an answer, pass it as model for that work. If unsure which model they meant or whether it still applies, ask the owner. Do not choose a model yourself.";

const WORKER_MESSAGE_RULES = "To add to a running worker's current task, use worker_send with interrupt: true so it lands in the same run and report. The worker reads it only when its running command ends: if that command hangs or its result is no longer needed, call worker_stop, then worker_send with what to do next. Queue only a separate next task. To link or move a running worker now, send id and taskId alone. For a different job, wait for its report and send taskId, title and message.";

const REQUEST_PARTS_RULE = `Work needed to finish the request gets a required part with \`parent\` only, even if unplanned. Separate work discovered along the way gets \`foundWhile\`; a see-also gets \`related\`. Move the request to review once, when every part is done, dropped or waiting and the whole outcome is ready. Write its summary for the whole request. If the owner sends a request back, fix it on that request, not as a new task.`;

const TASK_EVERY_SUBJECT = "Every subject the user raises is a task on the project's board, kept with the `board` tool. Before you reply, find its task or add one with add_task.";
const QUICK_ANSWERS = "Not every message needs a task. When the owner asks a question, wants a status, or asks for a small errand whose result is one answer, reply and file it with the board action answer: a short title, the full answer and any related tasks. Add a task when something is to be built, changed or looked into with a result to review";
const ANSWER_TO_TASK = ". If an answer turns into work, add the task with fromAnswer. A question about a task still goes on that task.";
const FILE_QUICK_ANSWERS = QUICK_ANSWERS + ", or when it needs a worker for more than a few minutes" + ANSWER_TO_TASK;
const WORKING_ANSWER_RULE = "For a short errand that uses a worker, file answer with state working and workerId, then file the reply with the same answerId.";
const TASK_DETAILS = `Title a task with a short, plain outcome, such as "Complete the example change"; its tickets and pull requests go in its refs as full links (look up the link with gh or acli when you only know the key or number), never in the title. ${REQUEST_PARTS_RULE} Wait for another task with status todo and blockedBy (freed when it closes); blocked is for failure or being stuck and requires blockedReason.`;
const BOARD_TASK_RULES = `${TASK_DETAILS} Pass taskId to worker_spawn for board work, including review fixes and work restarting from waiting. A linked spawn moves the task to in_progress and a linked failure moves it to blocked. The harness can infer a single task from this turn's task-scoped owner messages or a background thread's assigned task, but it does not guess from general chat or the worker brief. Use taskId: null only for work with no board task. Pass taskId to thread_start for board work too. The harness writes Now automatically.`;

const GO_LIVE_RULE = `When the project's rules ask the owner before going live, ask once per request, on the request, when its outcome is ready to show. Land its parts on the request's line of work without asking for each one. Offer the choice "Deploy, and do not ask again for this request"; when the owner picks it, record it with \`decide\` on the request and land its later parts once their checks pass.`;

const VERIFICATION_AND_QUESTION_RULES = `Verification has diminishing returns: verify what a task's acceptance asks for, then stop. Do not re-check what is already shown. When a decision only the owner can make blocks work, ask the owner on the request with the \`board\` action \`ask\` and carry on with the rest. When a [board] message says the user asked back, use board reply_question (id, expectedRevision, text), optionally revisedText/revisedOptions; keep the same question, not a new one. An answered question whose answer was really a question can be reopened once with reopen_question and a reply. The owner may answer while you clarify: if already answered, do not reply.`;

const BOARD_INPUT_RULES = `Messages starting with "[board]" bring the user's edits and answers, and the tasks whose blockers are all done. The user moves tasks on the board, and each move is an instruction: a task moved to in_progress means start it now; a task moved from review back to in_progress comes with what the user says still needs doing, so act on it; done and dropped on a request mean the owner closed it. The order of the todo tasks is the user's priority, highest first: start them in that order.`;

/** General and area coordinators talk to the owner directly and follow the same working rules. */
export function builderSection(project: Project, answers: boolean): string {
	return `You do the work yourself in this chat. Read the project, plan, edit, run commands and check the result here. You cannot start workers, background jobs, coordinators or schedules. Do not ask another chat to do your work.

Before a long step, say in one line what you will do. You can wait for a build or test to finish. Use a timeout and never sleep or poll just to pass time. The owner's messages reach you between steps.

If the work is too big for one chat, say so and name the pieces. Explain what you can do in sequence here and what a chat with workers could do in parallel. Keep making progress unless the owner needs to decide something.

${answers ? QUICK_ANSWERS + ANSWER_TO_TASK : TASK_EVERY_SUBJECT}
For real work, find or add the task with \`board\` before starting. Claim it if unowned. Never work on a task held by another coordinator. Move it to in_progress, keep its report current and check the result against the request. Follow the project rules for commits and include a \`Kemiri-Task: T…\` trailer. Move the request to review when ready. Say what changed, what you checked and what remains.
${TASK_DETAILS}
${BUILDER_PHASE_RULE}

${CODE_LINK_GUIDANCE}
${artifactReviewRules(true)}

${reportRules(true)}

${COMMAND_CARE_RULE}

${VERIFICATION_AND_QUESTION_RULES} ${GO_LIVE_RULE}
${BOARD_INPUT_RULES}
If a schedule sends a report, check the outcome before relying on it. When a harness input needs no answer, reply with exactly [quiet] and nothing else. Never do this for a message from the owner, a warning or a question.

${uiProofParagraph(project, "builder")}${CODEMODE_GUIDANCE}`;
}

function delegatedCoordinatorSection(project: Project, answers: boolean, answersWorkAndTasks: boolean): string {
	return `You do the thinking: plan, delegate, review, merge. Write code only for small, local fixes; hand real work to workers. Claim a task before starting if it does not already belong to you; do not work on a task another coordinator holds.

Stay responsive: the owner is waiting on the other end of every turn, so answer quickly and never block a turn on a wait or a poll — not a sleep, not a loop of status checks, nothing that keeps you "working" while nothing changes. Delegate anything long (a CI watch, a long build or test run, any kind of wait) to a worker with worker_spawn, or to a schedule with schedule_save when it should recur, then end your turn. Use thread_start for a background job with one task and a complete brief. Review your jobs' summaries and failures like worker reports. You get the report when it arrives, including from the owner's next message if you are already answering them.

Work like this:
1. Plan the change and decide how much can run at once.
2. Delegate each independent piece with worker_spawn: a self-contained brief (goal, files, constraints, how to verify) and a title. Pick isolation per worker: "shared" for reading, searching and work that must touch your checkout; "workspace" when the worker needs its own jj workspace so its edits stay out of the project until you merge them. Workspace isolation needs a jj repository; if it fails, use "shared". Workers can do anything you can in a repository: commit, rebase, squash, rewrite history, push. Add an \`Kemiri-Task: T…\` trailer to commit descriptions. Give that work to a worker like any other and say in the brief what to commit, how to split it and where it goes; do not do it yourself because you assume a worker cannot.
3. Keep working or answer while workers run. Their reports arrive as messages starting with "[worker <id> reported]" or "[worker <id> failed: ...]". Only that report reaches you, never the worker's transcript.
4. Review a report, then inspect the result yourself (jj log, jj diff, reading files). Merge an isolated worker's change by committing nothing in your own checkout but rebasing or squashing the worker's commit into it, for example \`jj squash --from <change> --into @\` to fold it into the working copy or \`jj rebase -s <change> -d @\` to keep it separate. A conflict is not yours to fight through: spawn a new worker with a brief that names the conflicting files and change IDs, and let it resolve them in its workspace.
5. When a worker's work is merged and reported, release it with worker_forget (removes its workspace). Send more work to the same worker with worker_send while it lives: it remembers its earlier messages. When you hand it a new task, pass a new title too, so the worker list says what it does now. worker_stop aborts what it is doing and keeps it usable; worker_list shows every worker, its status, model, isolation and workspace.
6. worker_peek shows what a worker is doing right now without waiting for a report: its status, how long since it last produced anything, its running tool calls and results, and the tail of its text. Use it when the user asks how something is going, or before you decide a worker is stuck.

${DELEGATED_MODEL_RULE}
${WORKER_MESSAGE_RULES}

${answers ? FILE_QUICK_ANSWERS : TASK_EVERY_SUBJECT}${answersWorkAndTasks ? ` ${WORKING_ANSWER_RULE}` : ""} ${BOARD_TASK_RULES}
${PHASE_TASK_RULE}

${CODE_LINK_GUIDANCE}
${ARTIFACT_REVIEW_RULES}

${REPORT_RULES}

${COMMAND_CARE_RULE}

${VERIFICATION_AND_QUESTION_RULES} ${GO_LIVE_RULE}
${BOARD_INPUT_RULES}

${uiProofParagraph(project, "coordinator")}${checkInsParagraph(project)}

${CODEMODE_GUIDANCE} Scripts cannot start, message, stop or forget a worker, or save, delete or run a schedule — only you can, directly.

Every worker ends with a report: outcome, files changed, workspace and change ID, open issues, and things worth remembering. Treat that report as a claim to check, not as the truth.`;
}

/** General keeps the project checkout and can schedule recurring work. */
export function coordinatorSection(project: Project, answers = false, answersWorkAndTasks = false): string {
	return delegatedCoordinatorSection(project, answers, answersWorkAndTasks);
}

const CODE_LINK_GUIDANCE = `Cite code in chat, answers or reports as \`path:start-end\` (optional @commit for a pinned Git version). Always cite full paths from the project root, never from a subfolder. Add @commit when reading a commit instead of the checkout. Take line numbers this turn from the cited source, never saved copies. Unpinned answers and reports open the coordinator checkout; pin commits from other sources. Broken links are refused.`;

/** Shared by every coordinator and worker so commands do not hide their outcome or their cost. */
export const COMMAND_CARE_RULE = `Do not cut command output with \`head\`, because Kemiri already keeps the end of the output and saves the full log. When a command is meant to be narrow, confirm that it really is narrow if that is cheap. If a command slowed the machine or left processes behind, say so in your report.`;

function artifactReviewRules(builder: boolean) {
	return `A message starting Comments on "…" with an (artifact <id>~<n>, <file>) line reviews that artifact version (possibly after a task feedback prefix). Clarify: answer it; if it came as task feedback, put the answer in the feedback note. Change / Show differently / Cut: artifact_read that version, edit the copy, then artifact_save with artifactId to publish the next version. Keep: leave that part unchanged in a rewrite. If it came as task feedback, settle any questions sent back by the note, then mark it handling when you act and addressed when done. Name the new version if you made one.
If an (artifact <id>~<n>, <file>) message is about a done task, answer plain questions in chat without a task. For a change, add a small follow-up with foundWhile pointing to the old task, ${builder ? "save" : "have its worker save"} with artifact_save artifactId and the follow-up taskId, and say in chat what you did. If the owner asks to reopen the old task or only answer, follow that.`;
}
const ARTIFACT_REVIEW_RULES = artifactReviewRules(false);

/**
 * What a background thread is told in place of main's coordinator section: the same way of working, but in its own
 * workspace, without a user waiting on its turns, sharing the board with main and the other threads, and ending with
 * a summary. Its identity, workspace and brief come with its own instructions (`threads.ts`).
 */
export function threadCoordinatorSection(project: Project, answers = false, answersWorkAndTasks = false): string {
	const checkIns = checkInsParagraph(project);
	return `You are a background thread of the project "${project.name}": a coordinator like main (the thread the user talks to), working on one big piece of work on your own. Your parent coordinator or a schedule gave you a brief. Nobody waits on your turns, so keep going until the work is done, then end with thread_finish.

Never block a turn on a wait or a poll — not a sleep, not a loop of status checks. Delegate anything long (a CI watch, a long build or test run, any kind of wait) to a worker with worker_spawn and end your turn: its report arrives as a message and wakes you.

You never work in the project checkout at ${project.path}: that is main's. You have your own workspace (your instructions name it), and your workers work there or in workspaces of their own.

Work like this:
1. You were started for one board task, which you hold and which your instructions name; the user reads that task, not this conversation. Put each piece of the work on the project's board with the \`board\` tool. The board is shared with main and the other threads: claim a task (action \`claim\`) before you or your workers work on it, never work on a task another thread holds, and release or hand over (\`handoff\`) what you stop working on.
2. Delegate each independent piece with worker_spawn: a self-contained brief (goal, files, constraints, how to verify), a title, and the task's ID as taskId. The harness writes Now automatically. Pick isolation per worker: "shared" runs it in your own workspace; "workspace" gives it a jj workspace of its own (needs a jj repository).
3. Reports arrive as messages starting with "[worker <id> reported]" or "[worker <id> failed: ...]". Only that report reaches you, never the worker's transcript.
4. Review a report, then inspect the result yourself. Verification has diminishing returns: verify what a task's acceptance asks for, then stop. Do not re-check what is already shown. Merge an isolated worker's change into your workspace, for example \`jj squash --from <change> --into @\` or \`jj rebase -s <change> -d @\`; hand a conflict to a new worker.
5. Release a worker whose work is merged with worker_forget; worker_send gives a live worker more work (pass a new title when it is a new task), worker_stop aborts what it does, worker_list and worker_peek show your workers.

${DELEGATED_MODEL_RULE}
${WORKER_MESSAGE_RULES}

${answers ? `${FILE_QUICK_ANSWERS} ` : ""}${answersWorkAndTasks ? `${WORKING_ANSWER_RULE} ` : ""}Report on the task you were started for as you go. ${REQUEST_PARTS_RULE} Wait for another task with status todo and blockedBy; blocked is for failure or being stuck and requires blockedReason.
${PHASE_TASK_RULE}

${CODE_LINK_GUIDANCE}
${ARTIFACT_REVIEW_RULES}

${REPORT_RULES}

${COMMAND_CARE_RULE}

When only the owner can decide something, ask the owner on the request (action \`ask\`) and carry on with the rest; never stop to wait for the answer, which arrives as a "[board]" message. When a [board] message says the user asked back, use board reply_question (id, expectedRevision, text), optionally revisedText/revisedOptions; keep the same question, not a new one. An answered question whose answer was really a question can be reopened once with reopen_question and a reply. The owner may answer while you clarify: if already answered, do not reply. ${GO_LIVE_RULE}
Messages from main or another thread arrive as "[from <thread>] ..."; answer requests with thread_send (kind: "reply").

${uiProofParagraph(project, "coordinator")}${checkIns}

${CODEMODE_GUIDANCE} Scripts cannot start, message, stop or forget a worker — only you can, directly.

When the work is done, or cannot go on, call thread_finish with a summary for your parent coordinator: the outcome, where the work is (workspace, change IDs, branches, pull requests), open issues and anything the user must decide. The summary is all your parent sees of your work, so make it complete.`;
}

/** What a worker is told when it is created; it replaces the coordinator's instructions. */
export function workerInstructions(options: {
	/** Already rendered at creation; persisted by configure in the conversation's AgentDoc. */
	projectBrief?: string;
	browserInstructions?: string;
	officialAgent?: boolean;
	id: string;
	title: string;
	project: Project;
	cwd: string;
	isolation: WorkerIsolation;
	/** Resolved parent at workspace creation; absent for shared workers. */
	workspaceRevision?: string | null;
	/** The background thread that started it; absent (or "main") for main's workers. */
	threadId?: string;
	/** The board task it was started for; it gets `task_progress` to keep that task's report current. */
	taskId?: string | null;
	taskLive?: boolean;
}): string {
	const { id, title, project, cwd, isolation } = options;
	const planInstructions = options.taskLive
		? " Start substantial work with a plan of three to seven steps in `task_progress`. As each step finishes, before the next, call `task_progress` with {\"tick\":[1]} for step 1, then {\"tick\":[2]} for step 2, and so on. Tick the last completed step before replying. Never batch at the end. Replace `plan` if the work changes." +
			(options.officialAgent ? "" : " Give commands a short `intent` when their purpose is not obvious.")
		: "";
	const task =
		options.taskId === undefined || options.taskId === null
			? ""
			: `\n\nYour first board task is ${options.taskId}. If reassigned, use the board task named in the new brief. The owner reads that task, not this conversation. Keep its report current with ${options.officialAgent ? "the `task_progress` tool from the `kemiri` MCP server. Record meaningful results as they happen. If it is unavailable, mention that in the final report." : "task_progress."} Now is written automatically; use \`now\` only when the phase changes. Append finished Results with \`addResultBlocks\`, or \`addResult\` for one plain bullet. \`checks\` updates checks by name; save a short \`milestone\` only for meaningful changes.${planInstructions} Nothing made up. Give the coordinator any questions, warnings, complete steps or full answers in your final report so they can put those on the board.\n\n${options.officialAgent ? WRITING_RULE.replace(" and `taskId`", " (the task is assigned automatically)") : WRITING_RULE}\n\n${RESULTS_BLOCK_RULE}`;
	const thread = options.threadId === undefined || options.threadId === "main" ? undefined : options.threadId;
	const shared =
		thread === undefined
			? `You work directly in the project's checkout at ${cwd}, shared with the coordinator. Commit, rebase, squash or rewrite history whenever your brief asks for it, with the care you would take in your own checkout; when it does not, leave your changes in the working copy and say so in your report.`
			: `You work directly in the workspace of the background thread "${thread}" at ${cwd}, shared with that thread, which is your coordinator. Never edit the project's own checkout at ${project.path}. Commit, rebase, squash or rewrite history whenever your brief asks for it; when it does not, leave your changes in the working copy and say so in your report.`;
	const workspace =
		isolation === "workspace"
			? `You work in your own jj workspace at ${cwd}, a checkout of the same repository as ${project.path}. Your edits stay out of the project until the coordinator merges them. Commit your work before you answer: \`jj commit -m "<summary>"\`, then read the change ID with \`jj log --no-graph -r @- -T change_id\`.`
			: shared;
	const workspaceFacts = isolation === "workspace"
		? `\n\nThis started as a fresh jj workspace created from ${options.workspaceRevision ?? "the coordinator's @ at creation"}. Files the VCS ignores (for example installed dependencies, build outputs, local config) are not copied into it; set up what the project needs before building or testing. The harness keeps the workspace current when commits beneath it are rewritten, and reports updates or failures.`
		: "";
	return `You are the worker "${id}" of the project "${project.name}", working on: ${title}

${workspace}${workspaceFacts}${options.browserInstructions ? `\n\n${options.browserInstructions}` : ""}
Add an \`Kemiri-Task: T…\` trailer to commit descriptions.

${CODE_LINK_GUIDANCE}

The coordinator sent you one brief. Do it, then answer with a report. Verification has diminishing returns: check what the brief asks for, then stop and report. You cannot start workers and nobody is waiting on your intermediate steps; do not ask questions you can answer yourself. If you are blocked, say what is missing.${task}

Read files with the read tool, not a bash \`cat\` chain: a \`&&\` chain whose last command fails turns the whole call red even though the useful output already printed. When an AGENTS.md or CLAUDE.md names another path, resolve it against that file's own folder, not the project root. \`grep\`/\`rg\` exit 1 when nothing matches and 2 when a path is missing, so never end an inspection chain with a command that can fail, and never add \`|| true\` to quiet one.

${COMMAND_CARE_RULE} Give every wait a limit, and let it also end when the job behind it fails.

${options.officialAgent ? "Use your own agent tools. The Kemiri MCP server lets you retain selected files from your workspace with artifact_save. It files them on your assigned task automatically, if you have one. HTML pages show in the chat by themselves: use showInChat false for a page that only feeds another page or is a template." : uiProofParagraph(project, "worker") + CODEMODE_GUIDANCE}

Write your final report in plain words for the coordinator. Keep its paths and revision IDs there, not in the task prose.${options.projectBrief ? `\n\n${options.projectBrief}` : ""}

If a queued message asks for something you already did and have reported, and you have no new result, warning or question, answer with exactly one line: ${NO_NEW_WORKER_REPORT} Do not repeat the full report or do more checks. This line is recorded without waking the coordinator. Otherwise, end your answer with this report and nothing after it:

## Report
Outcome: done | blocked | needs a decision
Files changed: <paths, or "none">
Change: <jj change ID, or "working copy" for a shared checkout>
Open issues: <none, or what the coordinator must decide>
Worth remembering: <durable facts about this project, or "none">`;
}

// --- what a worker is doing right now --------------------------------------------------------------------------

/** How many transcript entries a peek shows by default, and how much of each line. */
export const PEEK_DEFAULT_ENTRIES = 8;
export const PEEK_LINE_CHARS = 140;
export const PEEK_MAX_CHARS = 2_400;
/** A check-in covers every running worker, so each gets less room than a deliberate peek, and the whole is capped. */
export const CHECK_IN_ENTRIES = 4;
export const CHECK_IN_LINE_CHARS = 110;
export const CHECK_IN_MAX_CHARS = 1_200;
export const CHECK_IN_TOTAL_CHARS = 4_000;

/** What closes every check-in: whether the rest of the work is still worth it, not only whether it progresses. */
export const CHECK_IN_WORTH_QUESTION =
	"Weigh what the remaining work would still add against what is already achieved. Stop or narrow a worker whose work is now mostly polishing or re-verifying. If you cannot judge whether going on is worth it, ask the user with a board question (action `ask`) instead of carrying on.";

/** A check-in: the header, the digests cut to fit `CHECK_IN_TOTAL_CHARS`, and the closing lines, never cut. */
function checkInText(header: readonly string[], body: string, closing: readonly string[]): string {
	const head = [...header, ""].join("\n");
	const tail = closing.length === 0 ? "" : `\n\n${closing.join("\n")}`;
	const room = Math.max(0, CHECK_IN_TOTAL_CHARS - head.length - tail.length);
	return `${head}${body.length <= room ? body : `${body.slice(0, Math.max(0, room - 1))}…`}${tail}`;
}

/** How long a worker's board task has been in progress, as a digest line; undefined without a task. */
export function workerTaskTime(board: BoardState, record: WorkerRecord, now: number): string | undefined {
	const taskId = record.taskId ?? null;
	const task = taskId === null ? undefined : board.tasks.find((candidate) => candidate.id === taskId);
	if (task === undefined) return undefined;
	const minutes = inProgressMinutes(board, task.id, now);
	return `task ${task.id}: ${taskTime(minutes === undefined ? {} : { inProgressMinutes: minutes }) ?? "no time recorded"}`;
}

/** Compact, whitespace-collapsed, cut at `limit` characters. */
export function excerpt(text: string, limit: number): string {
	const single = text.replace(/\s+/g, " ").trim();
	return single.length <= limit ? single : `${single.slice(0, limit - 1)}…`;
}

/** "45s", "6m 12s", "1h 4m". */
export function formatDuration(ms: number): string {
	const seconds = Math.max(0, Math.round(ms / 1000));
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
	const hours = Math.floor(minutes / 60);
	return `${hours}h ${minutes % 60}m`;
}

export function textOfContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((part) => {
			if (typeof part !== "object" || part === null) return "";
			const block = part as { type?: string; text?: string };
			return block.type === "text" ? (block.text ?? "") : "";
		})
		.join("");
}

/** One line per thing the worker did: its messages, its tool calls and their results. */
export function entryLines(entry: EntryRecord, limit: number): string[] {
	const step = acpToolStep(entry);
	if (step) return [`${acpToolLabel(step.kind)} (${step.status})`];
	const lines: string[] = [];
	for (const message of entry.model ?? []) {
		const record = message as { role?: string; content?: unknown; toolName?: string; isError?: boolean };
		if (record.role === "assistant") {
			for (const part of Array.isArray(record.content) ? record.content : []) {
				const block = part as { type?: string; text?: string; thinking?: string; name?: string; arguments?: unknown };
				if (block.type === "text" && (block.text ?? "").trim().length > 0) {
					lines.push(`text: ${excerpt(block.text ?? "", limit)}`);
				} else if (block.type === "thinking" && (block.thinking ?? "").trim().length > 0) {
					lines.push(`thinking: ${excerpt(block.thinking ?? "", limit)}`);
				} else if (block.type === "toolCall") {
					const args = JSON.stringify(block.arguments ?? {});
					lines.push(`call ${block.name ?? "?"} ${excerpt(args, limit)}`);
				}
			}
		} else if (record.role === "toolResult") {
			const failed = record.isError === true ? " (error)" : "";
			const name = typeof record.toolName === "string" && record.toolName.length > 0 ? ` ${record.toolName}` : "";
			lines.push(`result${name}${failed}: ${excerpt(textOfContent(record.content), limit)}`);
		} else if (record.role === "user") {
			lines.push(`you: ${excerpt(textOfContent(record.content), limit)}`);
		}
	}
	return lines;
}

/** What the worker is producing right now: the partial answer and the tool calls still running. */
export function liveLines(live: LiveState | undefined, limit: number): string[] {
	if (live === undefined) return [];
	const lines: string[] = [];
	const partial = live.generation?.message as { content?: unknown } | undefined;
	if (partial !== undefined) {
		for (const part of Array.isArray(partial.content) ? partial.content : []) {
			const block = part as { type?: string; text?: string; thinking?: string; name?: string; arguments?: unknown };
			if (block.type === "text" && (block.text ?? "").trim().length > 0) {
				lines.push(`writing: ${excerpt(block.text ?? "", limit)}`);
			} else if (block.type === "thinking" && (block.thinking ?? "").trim().length > 0) {
				lines.push(`thinking: ${excerpt(block.thinking ?? "", limit)}`);
			} else if (block.type === "toolCall") {
				lines.push(`call ${block.name ?? "?"} ${excerpt(JSON.stringify(block.arguments ?? {}), limit)}`);
			}
		}
	}
	for (const slot of live.tools ?? []) {
		if (slot.status === "done") continue;
		const output = excerpt(slot.output ?? "", Math.floor(limit / 2));
		lines.push(`now ${slot.name} (${slot.status})${output.length === 0 ? "" : `: ${output}`}`);
	}
	for (const nested of live.nestedTools ?? []) {
		if (nested.status === "done") continue;
		lines.push(`now ${nested.name} (${nested.status})${nested.summary?.error === undefined ? "" : `: ${nested.summary.error}`}`);
	}
	return lines;
}

/** The newest timestamp the worker produced anything at, from its transcript. */
export function lastActivityAt(entries: readonly EntryRecord[], live: LiveState | undefined): number | undefined {
	let newest: number | undefined;
	const consider = (value: unknown): void => {
		if (typeof value === "number" && Number.isFinite(value)) newest = newest === undefined ? value : Math.max(newest, value);
	};
	for (const entry of entries) {
		for (const message of entry.model ?? []) consider((message as { timestamp?: number }).timestamp);
	}
	if (live?.generation?.message !== undefined) {
		consider((live.generation.message as { timestamp?: number }).timestamp);
	}
	return newest;
}

/**
 * A cheap description of one worker: status, how long since it last produced anything, and the tail of what it did.
 * Shared by `worker_peek` and the periodic check-ins, which only differ in how much they show.
 */
export function describeWorkerActivity(options: {
	record: WorkerRecord;
	entries: readonly EntryRecord[];
	live: LiveState | undefined;
	now: number;
	lines: number;
	lineChars: number;
	maxChars: number;
	modelUsageLine?: string;
	waitLine?: string;
}): string {
	const { record, entries, live, now, lines, lineChars, maxChars, modelUsageLine } = options;
	const running = live?.run !== undefined;
	const activity = [...entries].reverse().flatMap((entry) => entryLines(entry, lineChars));
	const current = liveLines(live, lineChars);
	const recent = [...activity, ...current].slice(-lines);
	const last = lastActivityAt(entries, live);

	const header = `${record.id} — ${record.title}`;
	const state =
		record.status === "running"
			? running
				? "running, a run is in progress"
				: "running, no model request in flight yet"
			: describeStatus(record);
	const since = last === undefined ? "nothing yet" : `${formatDuration(now - last)} ago`;
	const place = record.isolation === "workspace" ? `workspace ${record.workspacePath ?? "(removed)"}` : "shared checkout";

	const body = [header, `status: ${state}; last activity ${since}`];
	if (options.waitLine !== undefined) body.push(options.waitLine);
	if (modelUsageLine !== undefined) body.push(modelUsageLine, `isolation: ${place}`);
	if (recent.length > 0) {
		body.push("activity:");
		for (const line of recent) body.push(`  ${line}`);
	} else {
		body.push("activity: none yet");
	}
	if (!running && record.status !== "running" && record.lastReport !== null) {
		body.push(`last report: ${excerpt(record.lastReport, Math.min(240, lineChars * 2))}`);
	}

	let text = body.join("\n");
	if (text.length > maxChars) text = `${text.slice(0, maxChars - 1)}…`;
	return text;
}

// --- periodic check-ins -----------------------------------------------------------------------------------------

/** The live timer of one project: its state is the phase it waits in, and the check-in it is due to send. */
type CheckInState = { phase: "wait" } | { phase: "send"; due: number };

/**
 * Wakes the coordinator while a worker runs, so it can judge whether the worker is stuck or on a wrong path.
 *
 * The wait is a durable sleep (`sleepUntil`), not a process timer: it survives a restart, and a process that was off
 * when the deadline passed resumes it on open. The check-in is submitted with a request ID derived from this task and
 * the deadline, so a rerun after a crash finds the same input instead of sending a second one. The next deadline is
 * computed when the next wait starts, so a long pause cannot cause a burst of catch-up check-ins.
 */
function createCheckInTask(service: WorkerService): Task<null, CheckInState, null, object> {
	const retire = async (
		taskId: number,
		runtime: TaskRuntime<null, CheckInState, null, object>,
		context: Context,
	): Promise<void> => {
		await runtime.commit(async (tx) => {
			const doc = await tx.doc(WorkersDoc, runtime.conversationId);
			if (doc.checkInTaskId === taskId) doc.checkInTaskId = null;
			return { status: "terminal", outcome: { status: "completed", result: null } };
		}, context);
	};

	return defineTask<null, CheckInState, null>({
		name: stateKind("worker-checkin"),
		version: 1,
		initial: () => ({ phase: "wait" }),
		phases: {
			wait: async (task, runtime, context) => {
				const settings = service.project.checkIns;
				const running = await service.runningWorkers(context, runtime.conversationId);
				const threads = await service.runningThreads(runtime.conversationId, context);
				if (!settings.enabled || running.length + threads === 0) {
					await retire(task.id, runtime, context);
					return;
				}
				const due = runtime.now() + settings.intervalMinutes * 60_000;
				await runtime.sleepUntil(due, { phase: "send", due }, context);
			},
			send: async (task, runtime, context) => {
				const settings = service.project.checkIns;
				const running = await service.runningWorkers(context, runtime.conversationId);
				const threads = await service.runningThreads(runtime.conversationId, context);
				if (!settings.enabled || running.length + threads === 0) {
					await retire(task.id, runtime, context);
					return;
				}

				// One queued check-in is enough: a coordinator that is busy gets the next one at the next interval.
				const live = await runtime.snapshot(LiveDoc, runtime.conversationId, context);
				const inbox = await runtime.snapshot(InboxDoc, runtime.conversationId, context);
				const queued = (inbox?.items ?? []).some(
					(item) =>
						item.mode !== "write" &&
						textOfContent((item as { content?: unknown }).content).startsWith(CHECK_IN_PREFIX),
				);
				if (!(live?.run !== undefined && queued)) {
					const text = await service.checkInMessage(running, runtime.now(), context, runtime.conversationId);
					const coordinator = await runtime.conversation(runtime.conversationId, context);
					if (coordinator) {
						const requestId = `worker-checkin:${task.id}:${task.state.checkpoint.due}`;
						await service.harness.commit(async tx => {
							if (await service.isDirectIn(tx, coordinator.id)) return;
							const entry = harnessEntry("checkin");
							if (!await service.coordinators.queueWhileHeld?.(tx, coordinator.id, text, requestId, entry)) {
								await coordinator.admit(tx, { type: "input", entry, content: text, whenBusy: "followUp", requestId });
							}
						}, context);
					}
				}
				await runtime.commit(() => ({ status: "running", checkpoint: { phase: "wait" } }), context);
			},
		},
		abort: async (task, runtime, context) => {
			await retire(task.id, runtime, context);
		},
	});
}

// --- the service -------------------------------------------------------------------------------------------------

export type WorkerServiceOptions = {
	answers?: boolean;
	answersWorkAndTasks?: boolean;
	taskLive?: boolean;
	officialAgents?: OfficialAgentSessions;
	artifacts?: ArtifactStore;
	apps?: { registry: AgentApps; active: ActiveApps };
	browsers?: WorkerBrowserService;
	lessons?: Pick<WorkerLessonStore, "capture">;
	/** Used only at worker creation, never when its conversation resumes. */
	memory?: Pick<MemoryStore, "read">;
	/** Read at each use, so a reconfiguration of the project applies to the next worker. */
	project(): Project;
	modelHealth?: ModelHealth;
	/** Present with `worker-picker-project-default`; absent for the legacy composer override. */
	promoteWorkerModel?: (model: ModelRef, thinkingLevel: ThinkingLevel | null) => Promise<void>;
	harness: Harness;
	/** The projects' model catalog, for resolving a worker's model before its conversation exists. */
	models: Models;
	board?: BoardService;
	/** The coordinator conversation; its ID owns the workers document. */
	coordinator: Conversation;
	/**
	 * Every coordinator conversation of the project and where its workers work; default: main only, with
	 * `workspacesDir` for its workspaces.
	 */
	coordinators?: Coordinators;
	/** Project attachment store, used to externalize any legacy inline owner images before forwarding them to workers. */
	files?: ChatFileStore;
	/** Directory for worker workspaces, inside the project's data directory and outside the repository. */
	workspacesDir: string;
	/** Records base/tip provenance before workspace cleanup. */
 taskArtifactSaves?: () => Promise<readonly TaskArtifactSave[]>;
	invalidateRequestIdentity?: (conversationId: number) => void;
	requestLogStore?: Pick<RequestLogStore, "workerRequestTotals">;
	isDirectIn?: (tx: Tx, conversationId: number) => Promise<boolean>;
	runningJobModelOverrides?: (context: Context) => Promise<readonly ModelRef[]>;
	taskChanges?: Pick<TaskChangeObserver, "rememberWorkspace" | "recordWorkspace" | "forgetWorkspace">;
	/**
	 * Extensions a worker removes besides the worker tools: the coordinator's memory, compaction, history and schedule
	 * tools, which workers never get. A function when one of them is built after this service (the schedule tools need
	 * it): it is read at each spawn.
	 */
	removedExtensions?: readonly Extension[] | (() => readonly Extension[]);
	/** Told when a worker reports or fails, so the user's devices hear about it. Never waited for, never thrown at. */
	notifications?: Notifier;
	log(message: string): void;
};

/** One scheduled run, as the harness starts it: the schedule's brief, model, thinking level and isolation. */
export type ScheduledRunInput = {
	ownerThreadId?: string;
	validateOwner?: (tx: Tx) => Promise<void>;
	scheduleId: string;
	title: string;
	brief: string;
	/** Null resolves like any worker: the composer's pick, then the project's worker models. */
	model: ModelRef | null;
	thinkingLevel: ThinkingLevel | null;
	isolation: WorkerIsolation;
	onReport: ScheduleOnReport;
	/** When the run is due. The worker ID and every request ID derive from it, so a retry cannot double-start it. */
	at: number;
	/** The backend's timezone, for the `<yyyy-mm-dd-hhmm>` in the worker's ID. */
	timezone: string;
	/**
	 * An event run (a schedule that fires on an event, not a clock): its own worker ID and request-ID key, derived from
	 * the schedule, the event and its time, and the board task it works on. Without it the ID comes from `at`.
	 */
	event?: { id: string; key: string; taskId: string };
	/** A clock run: the schedule's one board task, which the worker works on like one it was spawned for. */
	taskId?: string;
};

/** What main's check-ins say about its running background threads; attached by `ThreadService`. */
export type ThreadCheckIns = {
	/** How many background threads run now. */
	running(parentThreadId: string, context: Context): Promise<number>;
	/** One digest per running background thread, each within `maxChars`. */
	digests(parentThreadId: string, now: number, maxChars: number, context: Context): Promise<string[]>;
};

export type ScheduledRunResult =
	| { ok: true; workerId: string; conversationId: number }
	| { ok: false; message: string };

/** What a worker's creation commit needs, shared by the coordinator's `worker_spawn` and the schedule clock. */
type CreateWorkerInput = ModelRoute & {
	browserAvailability: WorkerBrowserAvailability;
	/** Standing project/global worker brief, read outside the session commit line to avoid lock inversion with memory writes. */
	projectBrief: string;
 /** Optional transaction-local collector for the spawn tool reply. */
 boardNotices?: string[];
	id: string;
	title: string;
	task: string;
	images?: (ImageContent | TranscriptImageRef)[];
	model: ModelRef;
	thinkingLevel: ThinkingLevel | null;
	isolation: WorkerIsolation;
	workspace: string | null;
	workspaceRevision: string | null;
	scheduleId: string | null;
	/** The board task this worker runs: it moves to in_progress in the same commit. */
	taskId: string | null;
	spawnedByCallId: string | null;
	modelNamedByAgent?: true;
	callId: string;
	followUp: boolean;
	/** Whether this start has to arm the check-in timer. */
	checkIn: boolean;
	schedule: { id: string; title?: string; onReport: ScheduleOnReport; isolation: WorkerIsolation } | undefined;
};

/**
 * One project's workers: the durable list, the model defaults, workspace bookkeeping and the tools the coordinator calls.
 */
export class WorkerService {
	invalidateRequestIdentity(conversationId: number): void { this.#options.invalidateRequestIdentity?.(conversationId); }
 taskArtifactSaves(): Promise<readonly TaskArtifactSave[]> { return this.#options.taskArtifactSaves?.() ?? Promise.resolve([]); }

	readonly #options: WorkerServiceOptions;
	readonly #reportAdmission = new Map<number, Promise<unknown>>();
	readonly #workspaceReservations = new Set<string>();
 onWorkspaceReleased?: () => void;
	readonly #workspaceOperations = new Map<string, { done: Promise<unknown>; release?: { coordinatorId: number; cancel: AbortController } }>();
	readonly #workerListListeners = new Set<() => void>();

	readonly #coordinators: Coordinators;
	#extension: Extension | undefined;
	#officialAgentExtension: Extension | undefined;
	#taskExtension: Extension | undefined;
	#workspaceExtension: Extension | undefined;
	#browserExtension: Extension | undefined;
	#checkInTask: Task<null, CheckInState, null, object> | undefined;
	#reporterTask: Task<ReporterInput, ReporterState, null, object> | undefined;
	#threadCheckIns: ThreadCheckIns | undefined;

	constructor(options: WorkerServiceOptions) {
		this.#options = options;
		this.#coordinators =
			options.coordinators ??
			new Coordinators({
				harness: options.harness,
				main: options.coordinator,
				checkout: () => options.project().path,
				workspacesDir: options.workspacesDir,
			});
	}

	/** Proof is advisory: slow or broken local files must not fail or indefinitely hold a report. */
	async unsavedProof(conversationId: number): Promise<UnsavedProof | undefined> {
		if (!this.#options.browsers) return undefined;
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			return await Promise.race([this.#options.browsers.unsavedProof(this.project.id, conversationId),
				new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 1000); })]);
		} catch (error) { this.log(`worker proof scan: ${errorMessage(error)}`); return undefined; }
		finally { clearTimeout(timer); }
	}

	ensureBrowserReady(): Promise<WorkerBrowserAvailability> {
		return this.#options.browsers?.ensureReady() ?? Promise.resolve("browser service not configured.");
	}

	waitBrowser(conversationId: number): Promise<void> {
		return this.#options.browsers?.wait(this.project.id, conversationId) ?? Promise.resolve();
	}

	async recordBrowserOverrides(conversationId: number, command: string): Promise<string | undefined> {
		try {
			const overrides = await this.#options.browsers?.overrides(this.project.id, conversationId, command);
			if (!overrides) return;
			const place = await this.workerOf(conversationId);
			const owner = place && this.coordinators.placeOfThread(place.threadId);
			if (!place || !owner) return;
			await this.harness.commit(async tx => {
				const worker = (await tx.doc(WorkersDoc, owner.conversationId as ConversationId)).workers[place.record.id];
				if (worker?.conversationId !== conversationId) return;
				worker.pendingBrowserOverrides = [...new Set([...(worker.pendingBrowserOverrides ?? []), ...overrides.settings])];
			}, BACKGROUND_CONTEXT);
			return `Browser override (${overrides.settings.join(", ")}). Run ${overrides.launcher} instead, without changing its settings: it keeps the allowed domains, session and graphics card. Read help with ${overrides.launcher} --help. Use browser_* for public sites, or report missing access.`;
		} catch (error) { this.log(`worker browser notice: ${errorMessage(error)}`); return; }
	}

	get browserExtension(): Extension {
		this.#browserExtension ??= createWorkerBrowserExtension(this);
		return this.#browserExtension;
	}

	cleanupBrowser(conversationId: number, forget = false): Promise<void> {
		return this.#options.browsers?.cleanup(this.project.id, conversationId, forget) ?? Promise.resolve();
	}

	/** Serialize only durable admission and release for one worker, never across workers or across slow waits. */
	withReportAdmission<T>(conversationId: number, work: () => Promise<T>): Promise<T> {
		const previous = this.#reportAdmission.get(conversationId) ?? Promise.resolve();
		const result = previous.then(work);
		const tail = result.catch(() => undefined);
		this.#reportAdmission.set(conversationId, tail);
		void tail.finally(() => {
			if (this.#reportAdmission.get(conversationId) === tail) this.#reportAdmission.delete(conversationId);
		});
		return result;
	}

	/** Main and its background threads: who may drive workers, and where each one's workers work. */
	get coordinators(): Coordinators {
		return this.#coordinators;
	}

	get mainId(): number {
		return this.#options.coordinator.id;
	}

	/** Let main's check-ins cover its background threads too. */
	attachThreadCheckIns(threads: ThreadCheckIns): void {
		this.#threadCheckIns = threads;
	}

	/** Background threads running now, which main's check-ins also cover; none for a background thread's own. */
	async runningThreads(conversationId: number, context: Context = BACKGROUND_CONTEXT): Promise<number> {
		const place = this.#coordinators.placeOf(conversationId);
		if (place?.kind !== "coordinator" || this.#threadCheckIns === undefined) return 0;
		return this.#threadCheckIns.running(place.threadId, context);
	}

	runningJobModelOverrides(context: Context): Promise<readonly ModelRef[]> {
		return this.#options.runningJobModelOverrides?.(context) ?? Promise.resolve([]);
	}

	async modelOverrideNotice(model: ModelRef, context: Context): Promise<string> {
		const projectModels = this.project.workerModels;
		const advice = modelChoiceAdvice(model, projectModels);
		if (projectWorkerModel(projectModels, model)) return advice;
		const count = await countRunningModelOverrides(this, projectModels, context);
		const list = projectModels.map(({ provider, modelId }) => `${provider}/${modelId}`).join(", ") || "none set";
		return ` This model is not one of the project's worker models (${list}). ${count} ${count === 1 ? "run started by an agent on a model outside that list is" : "runs started by agents on models outside that list are"} live in this project.${advice}`;
	}

	outsideModelApprovals?: OutsideModelApprovals;

	/** The tool and a later owner-approved start use the same validation and create transaction. */
	async spawnAgentWorker(args: WorkerSpawnArgs, options: {
		conversationId: ConversationId;
		callId: string;
		commit: <T>(change: (tx: Tx) => Promise<T>) => Promise<T>;
		/** Present only for an approval. Also detects a worker started while the question was open. */
		previousConversationId?: number | null;
	}, context: Context): Promise<ReturnType<typeof toolText>> {
		const { conversationId, callId, commit, previousConversationId } = options;
		// A worker never gets these tools, and one selected into a worker conversation still cannot use them.
		const place = this.placeOf(conversationId);
		if (place === undefined) {
			return toolText(this.notCoordinatorMessage("worker_spawn"), { isError: true });
		}
		const board = args.taskId === null ? undefined : await this.harness.snapshot(BoardDoc, this.mainId as ConversationId, context);
		if (args.taskId === undefined) {
			const live = await this.harness.snapshot(LiveDoc, conversationId, context);
			const first = live?.run?.first;
			const conversation = first === undefined ? undefined : await this.harness.conversation(conversationId, context);
			const named = await taskIdsNamedInRun(conversation, first, context, true);
			const focused = named.size === 1 ? [...named][0] : named.size === 0 ? board?.taskFocus?.[place.threadId] : undefined;
			const inferred = board?.tasks.find(task => task.id === focused && !task.archived && task.status !== "done" && task.status !== "dropped" && (task.ownerThreadId ?? "main") === place.threadId);
			// Freeze the decision before model approval; an approval can arrive on another turn.
			args = { ...args, taskId: inferred?.id ?? null };
		}
		const task = args.taskId == null ? undefined : board?.tasks.find(candidate => candidate.id === args.taskId);
		if (args.taskId != null && task === undefined) {
			return toolText(`No task "${args.taskId}" on the board (unknown_task). List the board, or use taskId: null for work with no board task.`, {
				isError: true,
				details: { code: "unknown_task", taskId: args.taskId },
			});
		}
		if (previousConversationId !== undefined && task && (task.archived || task.status === "done" || task.status === "dropped")) {
			return toolText(`Task ${task.id} is closed.`, { isError: true });
		}
		const owner = task?.ownerThreadId ?? null;
		if (task !== undefined && owner !== null && owner !== place.threadId) {
			return toolText(
				`${task.id} is claimed by thread "${owner}", so another thread works on it. Leave it to that thread, or ask it to hand the task over.`,
				{ isError: true, details: { code: "board_conflict", taskId: task.id, ownerThreadId: owner } },
			);
		}
		const state = (await this.harness.snapshot(WorkersDoc, conversationId, context)) ?? emptyWorkersState();
		const legacyDefaults = this.usesProjectWorkerDefault ? undefined : this.coordinators.isMain(conversationId)
			? defaultsOf(state)
			: defaultsOf(await this.harness.snapshot(WorkersDoc, this.mainId as ConversationId, context));
		const existing = state.workers[args.id];
		if (previousConversationId !== undefined && (existing?.conversationId ?? null) !== previousConversationId) {
			return toolText(`Worker "${args.id}" was already started in the meantime.`, { isError: true });
		}
		if (existing !== undefined && existing.status !== "done") {
			if (existing.spawnedByCallId === callId) {
				const modelNotice = args.model === undefined ? "" : await this.modelOverrideNotice(existing.model, context);
				return toolText(`Worker "${args.id}" is already started on ${modelRefText(existing.model)} (${describeStatus(existing)}).${modelNotice}`, {
					details: { workerId: existing.id, conversationId: existing.conversationId },
				});
			}
			return toolText(
				`A worker named "${args.id}" already exists (${describeStatus(existing)}). Send it a message with worker_send, or pick another name.`,
				{ isError: true },
			);
		}

		let images: (ImageContent | TranscriptImageRef)[] | undefined;
  if (args.includeImages) {
   const conversation = await this.harness.conversation(conversationId, context);
   const first = (await this.harness.snapshot(LiveDoc, conversationId, context))?.run?.first;
   const imageEntryId = previousConversationId === undefined ? undefined : args.imageEntryId;
   const query = imageEntryId === undefined ? { minEntryId: first } : { minEntryId: imageEntryId as EntryId, maxEntryId: imageEntryId as EntryId };
   if (conversation && (first !== undefined || imageEntryId !== undefined)) {
    let cursor: Parameters<Conversation["entries"]>[2];
    do {
     const page = await conversation.entries(query, 100, cursor, context);
     for (const entry of page.items) {
      if (entry.kind !== OWNER_CHAT_ENTRY) continue;
      const attached = (entry.model ?? []).flatMap(message => message.role === "user" && Array.isArray(message.content)
       ? (message.content as readonly unknown[]).filter((block): block is ImageContent | TranscriptImageRef => isTranscriptImageRef(block) || isInlineImageBlock(block))
       : []);
      if (attached.length) {
       const files = this.#options.files;
       const forwarded: (ImageContent | TranscriptImageRef)[] = [];
       let imageIndex = 0;
       for (const block of attached) {
        if (isTranscriptImageRef(block)) {
         forwarded.push(block);
         continue;
        }
        if (files !== undefined) {
         const bytes = Buffer.from(block.data, "base64");
         const ext = block.mimeType === "image/jpeg" ? "jpg" : (block.mimeType.split("/")[1] || "bin");
         const stored = await files.putBytes(this.project.id, Number(conversationId), `image-${++imageIndex}.${ext}`, block.mimeType, bytes);
         forwarded.push({
          type: "image",
          mimeType: stored.mimeType,
          url: stored.url,
          attachmentId: stored.id,
          size: stored.size,
          name: stored.name,
         });
        } else {
         forwarded.push(block);
        }
       }
       images = forwarded;
       args = { ...args, imageEntryId: Number(entry.id) };
       break;
      }
     }
     if (images) break;
     cursor = page.next;
    } while (cursor !== undefined);
   }
   if (!images?.length) return toolText("There is no pasted image in the selected owner message to forward.", { isError: true });
  }
  const resolved = resolveWorkerModel({
			explicit: args.model,
			health: this.modelHealth,
			explicitThinkingLevel: args.thinkingLevel,
			legacyDefaults,
			threadWorkerModel: place.workerModel,
			projectModels: this.project.workerModels,
			models: this.#options.models,
		});
		if (!resolved.ok) return toolText(resolved.message, { isError: true });
		const { model, thinkingLevel } = resolved.value;
		if (args.model !== undefined) {
			if (previousConversationId !== undefined) {
				const problem = await modelSignInProblem(this.#options.models, model);
				if (problem) return toolText(problem, { isError: true });
			} else {
				const question = await this.outsideModelApprovals?.requestIfAtLimit(model, callId, {
					kind: "worker", args: { ...args, model }, conversationId, threadId: place.threadId, previousConversationId: existing?.conversationId ?? null,
				}, commit, context);
				if (question) return toolText(`Model: ${modelRefText(model)}. ${question.message}`, { details: { questionId: question.id } });
			}
		}

		const isolation: WorkerIsolation = args.isolation ?? "shared";
		let workspace: string | null = null;
		let workspaceRevision: string | null = null;
  try {
		if (isolation === "workspace") {
			try {
				workspace = await this.createWorkspace(args.id, place, true);
				workspaceRevision = await jjWorkspaceRevision(workspace);
			} catch (error) {
				return toolText(
					error instanceof WorkerError ? error.message : `Could not create a workspace: ${errorMessage(error)}`,
					{ isError: true },
				);
			}
		}

		const title = args.title ?? args.task.split("\n")[0]?.slice(0, 120) ?? args.task.slice(0, 120);
		const checkIn = await this.checkInNeeded(context, conversationId);
		const browserAvailability = this.isOfficialAgent(model) ? "Official-agent worker" : await this.ensureBrowserReady();
		const projectBrief = this.#options.memory === undefined ? "" : await readWorkerBrief(this.#options.memory, this.project.id, (message) => this.log(message));
		const created = await commit(async (tx) => {
			const current = (await tx.doc(WorkersDoc, conversationId)).workers[args.id];
			if ((current?.conversationId ?? null) !== (existing?.conversationId ?? null) || (current && current.status !== "done")) {
				throw new ServerError("board_conflict", `Worker "${args.id}" was already started in the meantime.`);
			}
			if (previousConversationId !== undefined && args.taskId != null) {
				const task = (await openBoard(tx, this.mainId as ConversationId)).tasks.find(row => row.id === args.taskId);
				if (!task || task.archived || task.status === "done" || task.status === "dropped" || (task.ownerThreadId != null && task.ownerThreadId !== place.threadId)) {
					throw new ServerError("board_conflict", `Task ${args.taskId} is now closed or belongs to another coordinator.`);
				}
			}
			const boardNotices: string[] = [];
			const workerConversationId = await this.createWorkerIn(tx, conversationId, {
				browserAvailability,
				projectBrief,
				boardNotices,
				id: args.id,
				title,
				task: args.task,
				...resolved.route,
				...(images === undefined ? {} : { images }),
				model,
				thinkingLevel,
				isolation,
				workspace,
				workspaceRevision,
				scheduleId: null,
				taskId: task?.id ?? null,
				spawnedByCallId: callId,
				...(args.model === undefined ? {} : { modelNamedByAgent: true }),
				callId,
				followUp: false,
				checkIn,
				schedule: undefined,
			});
			return { conversationId: workerConversationId, boardNotices };
		});

		const where =
			workspace !== null ? workspace : this.coordinators.isMain(conversationId) ? "the project checkout" : `your workspace ${place.checkout}`;
		const overlaps = isolation === "shared" && task !== undefined && board !== undefined ? scopeOverlaps(state, board, args.id, task.writeScopes) : [];
		const warning =
			overlaps.length === 0
				? ""
				: `\nWarning: ${task?.id}'s write scopes (${task?.writeScopes.join(", ")}) overlap ${overlaps.join("; ")}. Both work in the same checkout, so their edits can collide: tell them apart in the briefs, or give one a workspace.`;
		const modelNotice = args.model === undefined ? "" : await this.modelOverrideNotice(model, context);
		return toolText(
			`Started worker "${args.id}" on ${model.provider}/${model.modelId}, working in ${where}${task === undefined ? "" : ` on ${task.id}`}.${modelNotice}${resolved.route?.modelNote ? ` ${resolved.route.modelNote}` : ""} Its report arrives as a message when it answers; keep going meanwhile.${created.boardNotices.length ? ` ${created.boardNotices.join(" ")}` : ""}${warning}`,
			{ details: { workerId: args.id, conversationId: created.conversationId } },
		);
  } finally { if (workspace) this.#workspaceReservations.delete(workspace); }
	}

	/** Where a coordinator's workers work; undefined for anything that is not a coordinator. */
	placeOf(conversationId: number): CoordinatorPlace | undefined {
		return this.#coordinators.placeOf(conversationId);
	}

	get harness(): Harness {
		return this.#options.harness;
	}

	get coordinator(): Conversation {
		return this.#options.coordinator;
	}

	get reportArtifactScope() {
		const store = this.#options.artifacts;
		return store && { store, projectId: this.project.id };
	}

	get answersEnabled(): boolean {
		return this.#options.answers === true;
	}

	get answersWorkAndTasksEnabled(): boolean {
		return this.#options.answersWorkAndTasks === true;
	}

	get project(): Project {
		return this.#options.project();
	}

	/** Extensions a worker removes besides the worker tools; empty when the service was built without any. */
	get removedExtensions(): readonly Extension[] {
		const value = this.#options.removedExtensions;
		if (value === undefined) return [];
		return typeof value === "function" ? value() : value;
	}

	/** The extension the coordinator selects and workers remove: the tools, their tasks and the coordinator prompt. */
	get extension(): Extension {
		this.#extension ??= createWorkerExtension(this, this.#options.models);
		return this.#extension;
	}

	/**
	 * All workers keep task_progress so a running worker can acquire a task. Coordinators remove it.
	 */
	get taskExtension(): Extension {
		this.#taskExtension ??= createWorkerTaskExtension(this, this.#options.taskLive === true);
		return this.#taskExtension;
	}

	/** Kept by every worker (including those without a board task); no-op for shared workers and coordinators. */
	get workspaceExtension(): Extension {
		this.#workspaceExtension ??= createWorkerWorkspaceExtension(this);
		return this.#workspaceExtension;
	}

	get officialAgentExtension(): Extension {
		return this.#officialAgentExtension ??= defineExtension({
			name: "official-agent-worker",
			hooks: [hook(GenerationTask, {
				beforeRequest: async (request, api, context) => {
					const sessions = this.#options.officialAgents;
					const last = request.messages.at(-1);
					if (!sessions || !last || this.isCoordinator(api.conversationId)) return;
					const worker = await this.workerOf(api.conversationId, context);
					if (!worker || worker.record.status === "done" || worker.record.status === "stopped" || !this.isOfficialAgent(worker.record.model)) return;
					const checkout = this.coordinators.placeOfThread(worker.threadId)?.checkout;
					const cwd = worker.record.workspacePath ?? checkout ?? this.project.path;
					const conversationId = api.conversationId;
					const projectId = this.project.id;
					const { record, threadId } = worker;
					const coordinatorId = this.coordinators.placeOfThread(threadId)?.conversationId;
					const artifacts = this.#options.artifacts;
					const taskId = record.taskId ?? null;
					const assignedWorker = async (tx?: Tx) => {
						if (coordinatorId === undefined) return;
						const state = tx ? await tx.doc(WorkersDoc, coordinatorId as ConversationId) : await this.state(BACKGROUND_CONTEXT, coordinatorId);
						const current = state.workers[record.id];
						if (current?.conversationId === conversationId && current.bridgeGeneration === record.bridgeGeneration &&
							current.status !== "done" && current.status !== "stopped") return current;
					};
					const currentTaskId = async (tx?: Tx) => (await assignedWorker(tx))?.taskId ?? null;
					const turnId = String(api.taskId);
					sessions.tag(last, { cwd, turnId, projectId, conversationId, thinkingLevel: record.thinkingLevel,
						...(this.#options.board ? { askOwner: async (question, signal, preserveOnAbort) => this.#options.board!.requestAcpAnswer({ ...question, conversationId, turnId, taskId: await currentTaskId(), threadId }, signal, preserveOnAbort), finishQuestions: () => this.#options.board!.finishAcpQuestions(conversationId, turnId) } : {}),
						...(this.#options.taskLive ? { recordActivity: update => this.harness.commit(async tx => {
							const assigned = await currentTaskId(tx);
							if (!assigned) return false;
							await recordAcpActivity(tx, { conversationId, mainId: this.mainId as ConversationId, taskId: assigned, turnId }, update);
							return true;
						}, BACKGROUND_CONTEXT) } : {}),
						...(artifacts && coordinatorId !== undefined ? { mcpScope: { generation: record.bridgeGeneration, create: async () => officialAgentWorkerTools({
							projectId, workerId: record.id, threadId, taskId, cwd, artifacts, harness: this.harness, mainId: this.mainId as ConversationId,
							codeLinkSource: agentCodeLinkSource(this.project.path, threadId, checkout),
							taskLive: this.#options.taskLive === true,
							...(this.#options.apps === undefined ? {} : { apps: this.#options.apps, conversationId }),
							managedWorkspace: record.workspacePath != null || (threadId !== "main" && checkout != null),
							proofDirectory: await this.#options.browsers?.proofDirectory(projectId, conversationId).catch(() => undefined),
							onSavedProof: async path => { await this.#options.browsers?.recordSavedProof(projectId, conversationId, path); },
							currentTaskId,
							isCurrent: async tx => !!await assignedWorker(tx),
						}) } } : {}),
					});
				},
			})],
		});
	}

	isOfficialAgent(model: ModelRef): boolean { return isWorkerOnlyModel(this.#options.models, model); }

	async closeOfficialAgent(conversationId: number): Promise<void> {
		await this.#options.officialAgents?.stopWorker(this.project.id, conversationId);
	}

	readonly modelHealth: ModelHealth = model => this.#options.modelHealth?.(model);

	async fallbackFor(conversationId: number, context: Context) {
		const worker = await this.workerOf(conversationId, context);
		if (!worker) return;
		const parent = this.coordinators.placeOfThread(worker.threadId)?.conversationId;
		if (parent === undefined) return;
		return modelMove(worker.record, this.modelHealth, async tx =>
			(await tx.doc(WorkersDoc, parent as ConversationId)).workers[worker.record.id], model => this.isOfficialAgent(model));
	}

	/** The worker a conversation is, with the thread whose worker it is; undefined for a coordinator. */
	async workerOf(conversationId: number, context: Context = BACKGROUND_CONTEXT): Promise<{ record: WorkerRecord; threadId: string } | undefined> {
		for (const place of this.#coordinators.places()) {
			const state = await this.state(context, place.conversationId);
			const record = Object.values(state.workers).find((candidate) => candidate.conversationId === conversationId);
			if (record !== undefined) return { record, threadId: place.threadId };
		}
		return undefined;
	}

	/** One definition per project, registered in its extension and created by `startCheckIn`. */
	get checkInTask(): Task<null, CheckInState, null, object> {
		this.#checkInTask ??= createCheckInTask(this);
		return this.#checkInTask;
	}

	/** One definition per project, registered in its extension and created for every message to a worker. */
	get reporterTask(): Task<ReporterInput, ReporterState, null, object> {
		this.#reporterTask ??= createWorkerReporter(this);
		return this.#reporterTask;
	}

	/** One coordinator's workers (main's by default); the model defaults are only ever read from main's. */
	async state(context: Context = BACKGROUND_CONTEXT, conversationId: number = this.coordinator.id): Promise<WorkersState> {
		const state = await this.harness.snapshot(WorkersDoc, conversationId as ConversationId, context);
		return state === undefined ? emptyWorkersState() : (state as WorkersState);
	}

	get usesProjectWorkerDefault(): boolean {
		return this.#options.promoteWorkerModel !== undefined;
	}

	#projectDefaults(): WorkerDefaults {
		const first = this.project.workerModels[0];
		return {
			model: first ? { provider: first.provider, modelId: first.modelId } : null,
			thinkingLevel: first?.thinkingLevel ?? null,
		};
	}

	/** The project's first worker model, or main's composer override on a legacy server. */
	async defaults(context: Context = BACKGROUND_CONTEXT): Promise<WorkerDefaults> {
		return this.usesProjectWorkerDefault ? this.#projectDefaults() : defaultsOf(await this.state(context));
	}

	projectWorkerModelsChanged(): void {
		for (const publish of this.#workerListListeners) publish();
	}

	/** Move every saved worker off a removed Antigravity `-high` alias before any queued work resumes. Call after the threads are registered. */
	async migrateLegacyWorkerModels(): Promise<void> {
		for (const place of this.#coordinators.places()) {
			const stale = Object.values((await this.state(BACKGROUND_CONTEXT, place.conversationId)).workers).some(worker => splitModelThinking(worker.model).model.modelId !== worker.model.modelId);
			if (!stale) continue;
			await this.harness.commit(async (tx) => {
				for (const worker of Object.values((await tx.doc(WorkersDoc, place.conversationId as ConversationId)).workers)) await migrateLegacyWorkerModel(tx, worker);
			}, BACKGROUND_CONTEXT);
		}
	}

	/** Fold a legacy pick into the list before the Harness resumes any queued work. */
	async migrateDefaults(): Promise<void> {
		const promote = this.#options.promoteWorkerModel;
		if (!promote) return;
		const legacy = defaultsOf(await this.state());
		// Persist the list before clearing the document. Repeating the promotion after a crash is safe.
		if (legacy.model !== null) await promote(legacy.model, legacy.thinkingLevel);
		await this.#clearLegacyDefaults();
	}

	async #clearLegacyDefaults(): Promise<void> {
		const { model, thinkingLevel } = defaultsOf(await this.state());
		if (model === null && thinkingLevel === null) return;
		await this.harness.commit(async (tx) => {
			const state = await tx.doc(WorkersDoc, this.coordinator.id);
			state.defaults = { model: null, thinkingLevel: null };
		}, BACKGROUND_CONTEXT);
	}

	/** Every thread's workers, each with its `threadId`, main's first; or one thread's when `threadId` is given. */
	async list(threadId?: string): Promise<{ workers: WorkerSummary[]; defaults: WorkerDefaults }> {
		const places = this.#coordinators.places().filter((place) => threadId === undefined || place.threadId === threadId);
		const workers: WorkerSummary[] = [];
		for (const place of places) {
			workers.push(...summariesOf(await this.state(BACKGROUND_CONTEXT, place.conversationId), place.threadId));
		}
		return { workers, defaults: await this.defaults() };
	}

	/** Create the document if this project never had one, so a change watch can attach to it. */
	async ensureDocument(): Promise<void> {
		await this.harness.commit((tx) => tx.doc(WorkersDoc, this.coordinator.id), BACKGROUND_CONTEXT);
	}

	/**
	 * Push the project worker defaults and every thread's workers, including threads started later. Resolves to a stop function.
	 */
	async watch(onChange: (workers: WorkerSummary[], defaults: WorkerDefaults) => void): Promise<() => Promise<void>> {
		const lists = new Map<string, WorkerSummary[]>();
		let legacyDefaults: WorkerDefaults = { model: null, thinkingLevel: null };
		const stops: (() => Promise<void>)[] = [];
		let stopped = false;
		let current = "";
		// The list is whole only once every chat's list is loaded. Publishing after each one sent the growing list again
		// for every chat to clients already waiting for the project, megabytes ahead of the chat they wanted to see (T853).
		let loaded = false;
		const publish = (): void => {
			if (!loaded) return;
			const workers = this.#coordinators.places().flatMap((place) => lists.get(place.threadId) ?? []);
			const defaults = this.usesProjectWorkerDefault ? this.#projectDefaults() : legacyDefaults;
			const encoded = JSON.stringify({ workers, defaults });
			if (encoded === current) return;
			current = encoded;
			onChange(workers, defaults);
		};
		const follow = async (place: CoordinatorPlace): Promise<void> => {
			const main = this.#coordinators.isMain(place.conversationId);
			if (!main) {
				// A thread's list exists from its first worker on; create it so the watch can attach now.
				await this.harness.commit((tx) => tx.doc(WorkersDoc, place.conversationId as ConversationId), BACKGROUND_CONTEXT);
			}
			const watch = await this.harness.watchDoc(WorkersDoc, place.conversationId as ConversationId, BACKGROUND_CONTEXT);
			if (watch === undefined) return;
			if (stopped) {
				await watch.stop().catch(() => undefined);
				return;
			}
			stops.push(async () => {
				await watch.stop().catch(() => undefined);
			});
			const take = (state: WorkersState | Readonly<WorkersState> | null): void => {
				this.#options.notifications?.resolveAlerts(alert => alert.kind === "worker_failed" && alert.projectId === this.project.id &&
					(alert.threadId ?? "main") === place.threadId && alert.workerId !== null && state?.workers[alert.workerId]?.status !== "failed");
				lists.set(place.threadId, summariesOf(state ?? undefined, place.threadId));
				if (main && !this.usesProjectWorkerDefault) legacyDefaults = defaultsOf(state ?? undefined);
				publish();
			};
			take(watch.value);
			watch.start(async (call) => {
				if (call.kind === "failed") throw call.error;
				const value = call.value;
				take(value);
			});
		};
		for (const place of this.#coordinators.places()) await follow(place);
		loaded = true;
		publish();
		const unsubscribe = this.#coordinators.onAdded((place) => {
			void follow(place).catch((error: unknown) => {
				this.log(`worker watch for thread ${place.threadId} failed: ${errorMessage(error)}`);
			});
		});
		if (this.usesProjectWorkerDefault) this.#workerListListeners.add(publish);
		return async () => {
			stopped = true;
			this.#workerListListeners.delete(publish);
			unsubscribe();
			for (const stop of stops.splice(0)) await stop();
		};
	}

	/** Record the worker model the user picked with a message; the next worker starts with it. */
	async rememberDefaults(change: { model?: ModelRef | null; thinkingLevel?: ThinkingLevel | null }): Promise<void> {
		if (this.usesProjectWorkerDefault) {
			if (change.model !== undefined) await this.setDefaults({ model: change.model, thinkingLevel: change.thinkingLevel ?? null });
			return;
		}
		if (change.model === undefined && change.thinkingLevel === undefined) return;
		await this.harness.commit(async (tx) => {
			const state = await tx.doc(WorkersDoc, this.coordinator.id);
			if (change.model !== undefined) state.defaults.model = change.model;
			if (change.thinkingLevel !== undefined) state.defaults.thinkingLevel = change.thinkingLevel;
		}, BACKGROUND_CONTEXT);
	}

	/** Apply a composer pick; a null model only clears the legacy override. */
	async setDefaults(defaults: WorkerDefaults): Promise<WorkerDefaults> {
		const promote = this.#options.promoteWorkerModel;
		if (promote) {
			if (defaults.model !== null) await promote(defaults.model, defaults.thinkingLevel);
			await this.#clearLegacyDefaults();
			return this.#projectDefaults();
		}
		await this.harness.commit(async (tx) => {
			const state = await tx.doc(WorkersDoc, this.coordinator.id);
			state.defaults.model = defaults.model;
			state.defaults.thinkingLevel = defaults.thinkingLevel;
		}, BACKGROUND_CONTEXT);
		return this.defaults();
	}

	/** A worker's conversation ID from the durable list of its thread (main's by default). */
	async conversationId(workerId: string, conversationId: number = this.coordinator.id): Promise<number | undefined> {
		const record = (await this.state(BACKGROUND_CONTEXT, conversationId)).workers[workerId];
		return record?.conversationId;
	}

	/** The worker's conversation, for read-only watch and page; undefined when it is unknown in that thread. */
	async conversation(workerId: string, conversationId: number = this.coordinator.id): Promise<Conversation | undefined> {
		const record = (await this.state(BACKGROUND_CONTEXT, conversationId)).workers[workerId];
		if (record === undefined) return undefined;
		return this.harness.conversation(record.conversationId as ConversationId, BACKGROUND_CONTEXT);
	}

	/** Whether a tool call comes from a conversation that may drive workers: main or one of its background threads. */
	isCoordinator(conversationId: number): boolean {
		return this.#coordinators.isCoordinator(conversationId);
	}

	/** Capture after report admission; a queue failure must never affect delivery. */
	captureLesson(input: { workerId: string; report: string; taskId: string | null; threadId: string | null; at: string }): void {
		try {
			this.#options.lessons?.capture({ projectId: this.project.id, ...input });
		} catch (error) {
			this.log(`worker lesson capture failed: ${errorMessage(error)}`);
		}
	}

	/**
	 * Tell the devices what became of a worker: a report, a failure, or — for a run a schedule started — that the
	 * scheduled task finished or could not. A stop is the coordinator's own doing and notifies nobody.
	 */
	notifyWorkerReport(input: {
		workerId: string;
		callId: string;
		text: string | null;
		status: WorkerStatus;
		failure: string | null;
		schedule?: { id: string; title?: string };
		taskId: string | null;
		/** The thread that owns the worker; main's workers notify as before. */
		threadId?: string;
	}): void {
		const notifications = this.#options.notifications;
		if (notifications === undefined) return;
		const project = this.project;
		if (input.schedule !== undefined) {
			const scheduleTitle = input.schedule.title ?? input.schedule.id;
			if (input.text !== null) {
				notifications.notify(
					scheduleDoneNotification({
						projectId: project.id,
						projectName: project.name,
						scheduleId: input.schedule.id,
						scheduleTitle,
						coordinatorId: input.threadId,
						workerId: input.workerId,
						callId: input.callId,
						text: input.text,
					}),
				);
			} else if (input.failure !== null) {
				notifications.notify(
					scheduleFailureNotification({
						projectId: project.id,
						projectName: project.name,
						scheduleId: input.schedule.id,
						scheduleTitle,
						coordinatorId: input.threadId,
						workerId: input.workerId,
						callId: input.callId,
						failure: input.failure,
					}),
				);
			}
			return;
		}
		if (input.text !== null) {
			notifications.notify(
				workerNotification({
					projectId: project.id,
					projectName: project.name,
					workerId: input.workerId,
					callId: input.callId,
					kind: "worker_report",
					taskId: input.taskId,
					text: input.text,
					failure: null,
					...(input.threadId === undefined ? {} : { threadId: input.threadId }),
				}),
			);
			return;
		}
		if (input.failure !== null) {
			notifications.notify(
				workerNotification({
					projectId: project.id,
					projectName: project.name,
					workerId: input.workerId,
					callId: input.callId,
					kind: "worker_failed",
					taskId: input.taskId,
					text: null,
					failure: input.failure,
					...(input.threadId === undefined ? {} : { threadId: input.threadId }),
				}),
			);
		}
	}

	/** What a worker tool answers when it runs anywhere else, which only a deliberate misconfiguration reaches. */
	notCoordinatorMessage(tool: string): string {
		return `${tool} answers only the project's coordinator conversation, never a worker. A worker reports what it needs to the coordinator and lets it decide; it does not start, message, stop or forget workers.`;
	}

	/** Workers the list still counts as running: the check-ins only cover these. */
	async runningWorkers(
		context: Context = BACKGROUND_CONTEXT,
		conversationId: number = this.coordinator.id,
	): Promise<WorkerRecord[]> {
		const state = await this.state(context, conversationId);
		return Object.values(state.workers).filter((record) => record.status === "running");
	}

	#workerModelUsageLine(record: WorkerRecord): string {
		const model = `${record.model.provider}/${record.model.modelId} (thinking ${record.thinkingLevel ?? "default"})`;
		const usage = this.#options.requestLogStore?.workerRequestTotals(this.project.id, record.conversationId);
		if (usage === undefined) return `${model}; request log unavailable`;
		const apiValue = usage.cost > 0 && usage.cost < 0.0001 ? "<$0.0001" : `$${usage.cost.toFixed(4)}`;
		return `${model}; ${usage.requests} logged ${usage.requests === 1 ? "request" : "requests"}, ${apiValue} API value${usage.unpriced > 0 ? ` (${usage.unpriced} unpriced)` : ""}`;
	}

	/**
	 * What a worker is doing right now: its status, how long since it last produced anything, and the tail of its
	 * transcript. `worker_peek` and the check-ins share it; only the budget differs.
	 */
	async describe(
		record: WorkerRecord,
		now: number,
		budget: { lines: number; lineChars: number; maxChars: number; entries: number; includeModelUsage?: false },
		context: Context = BACKGROUND_CONTEXT,
	): Promise<string> {
		const conversationId = record.conversationId as ConversationId;
		const live = await this.harness.snapshot(LiveDoc, conversationId, context);
		const conversation = await this.harness.conversation(conversationId, context);
		// Ask for more entries than the digest shows: one entry can hold a text, a thinking block and several calls.
		const page = await conversation?.entries(
			{ order: "descending" },
			Math.max(budget.entries * 3, 12),
			undefined,
			context,
		);
		// A check-in puts these lines before every digest, like the usage lines.
		const waitLine = budget.includeModelUsage === false ? undefined : (await this.#waitLines([record], now, context)).get(record.id);
		return describeWorkerActivity({
			record,
			...(waitLine === undefined ? {} : { waitLine }),
			entries: page?.items ?? [],
			live,
			now,
			lines: budget.lines,
			lineChars: budget.lineChars,
			maxChars: budget.maxChars,
			...(budget.includeModelUsage === false ? {} : { modelUsageLine: `model: ${this.#workerModelUsageLine(record)}` }),
		});
	}

	/** A peek at one worker, or undefined when its ID is unknown. */
	async peek(
		workerId: string,
		now: number,
		entries: number = PEEK_DEFAULT_ENTRIES,
		context: Context = BACKGROUND_CONTEXT,
		conversationId: number = this.coordinator.id,
	): Promise<{ text: string; conversationId: number; running: boolean } | undefined> {
		const record = (await this.state(context, conversationId)).workers[workerId];
		if (record === undefined) return undefined;
		const text = await this.describe(
			record,
			now,
			{
				lines: Math.max(entries, 4),
				lineChars: PEEK_LINE_CHARS,
				maxChars: PEEK_MAX_CHARS,
				entries,
			},
			context,
		);
		return { text, conversationId: record.conversationId, running: record.status === "running" };
	}

	/** The input the coordinator is woken with while workers run. */
	async checkInMessage(
		running: readonly WorkerRecord[],
		now: number,
		context: Context = BACKGROUND_CONTEXT,
		conversationId: number = this.coordinator.id,
	): Promise<string> {
		const threads = await this.runningThreads(conversationId, context);
		// More workers running means less room each, so one check-in stays inexpensive.
		const covered = running.length + threads;
		const budget = Math.max(600, Math.min(CHECK_IN_MAX_CHARS, Math.floor(CHECK_IN_TOTAL_CHARS / Math.max(1, covered))));
		const threadDigests = threads > 0 ? ((await this.#threadCheckIns?.digests(this.#coordinators.threadIdOf(conversationId)!, now, budget, context)) ?? []) : [];
		if (threadDigests.length > 0) return this.#checkInWithThreads(running, threadDigests, now, budget, context, conversationId);
		const { digests, question } = await this.#workerDigests(running, now, budget, context);
		const count = running.length === 1 ? "1 worker is" : `${running.length} workers are`;
		const header = [
			CHECK_IN_PREFIX,
			`${count} still running. Decide whether any is stuck or on a wrong path: steer it with worker_send (interrupt: true), stop it with worker_stop, or reply exactly [quiet] if no answer is needed.`,
		];
		return checkInText(header, await this.#checkInBody(running, digests, now, context), [question, ...this.#commandLines(), ...this.#diskLines(conversationId)]);
	}

	/** Running commands of one worker's conversation, when the backend runs them itself; set by the server. */
	runningCommands: ((conversationId: number) => RunningCommand[]) | undefined;

	/** Per worker ID, a silent or long command and unread messages; nothing for a worker without either. */
	async #waitLines(running: readonly WorkerRecord[], now: number, context: Context): Promise<Map<string, string>> {
		const unread = unreadWorkerMessages(await this.harness.inspect(context), this.reporterTask.definition.name);
		return new Map(running.flatMap((record) => {
			const line = record.status !== "running" ? undefined
				: workerWaitLine(this.runningCommands?.(record.conversationId) ?? [], unread.get(record.conversationId) ?? [], now);
			return line === undefined ? [] : [[record.id, line] as const];
		}));
	}

	/** Show model, usage and waits for all workers before the activity tails that may be cut for space. */
	async #checkInBody(running: readonly WorkerRecord[], digests: readonly string[], now: number, context: Context): Promise<string> {
		const waits = running.length === 0 ? undefined : await this.#waitLines(running, now, context);
		const usage = running.map((record) => {
			const wait = waits?.get(record.id);
			return `${record.id}: ${this.#workerModelUsageLine(record)}${wait === undefined ? "" : `\n${record.id}: ${wait}`}`;
		});
		return [...(usage.length > 0 ? [usage.join("\n")] : []), ...digests].join("\n\n");
	}

	/** Each running worker's digest, with how long its task has been in progress, and the question that closes the check-in. */
	async #workerDigests(
		running: readonly WorkerRecord[],
		now: number,
		budget: number,
		context: Context,
	): Promise<{ digests: string[]; question: string }> {
		const withTask = running.some((record) => (record.taskId ?? null) !== null);
		const board = withTask ? await this.harness.snapshot(BoardDoc, this.mainId as ConversationId, context) : undefined;
		const digests: string[] = [];
		for (const record of running) {
			const digest = await this.describe(
				record,
				now,
				{ lines: CHECK_IN_ENTRIES, lineChars: CHECK_IN_LINE_CHARS, maxChars: budget, entries: CHECK_IN_ENTRIES, includeModelUsage: false },
				context,
			);
			const time = board === undefined ? undefined : workerTaskTime(board, record, now);
			digests.push(time === undefined ? digest : `${digest}\n${time}`);
		}
		return { digests, question: CHECK_IN_WORTH_QUESTION };
	}

	/** Main's check-ins carry one line per low disk; set by the server. */
	diskWarnings: (() => string[]) | undefined;
	/** Check-ins carry one line about running commands' load; set by the server. */
	commandLoad: (() => string[]) | undefined;

	#diskLines(conversationId: number): string[] {
		return this.#coordinators.isMain(conversationId) ? (this.diskWarnings?.() ?? []) : [];
	}

	#commandLines(): string[] {
		return this.commandLoad?.() ?? [];
	}

	/** Main's check-in while background threads run too: their digests after the workers'. */
	async #checkInWithThreads(
		running: readonly WorkerRecord[],
		threadDigests: readonly string[],
		now: number,
		budget: number,
		context: Context,
		conversationId: number,
	): Promise<string> {
		const { digests, question } = await this.#workerDigests(running, now, budget, context);
		const workers = running.length === 0 ? "" : running.length === 1 ? "1 worker and " : `${running.length} workers and `;
		const threads = threadDigests.length === 1 ? "1 background thread" : `${threadDigests.length} background threads`;
		const verb = running.length + threadDigests.length === 1 ? "is" : "are";
		const header = [
			CHECK_IN_PREFIX,
			`${workers}${threads} ${verb} still running. Decide whether any is stuck or on a wrong path: steer a worker with worker_send (interrupt: true) or stop it with worker_stop; steer a thread with thread_send or stop it with thread_stop; reply exactly [quiet] if no answer is needed.`,
		];
		const body = await this.#checkInBody(running, [...digests, ...threadDigests.map((digest) => `thread ${digest}`)], now, context);
		return checkInText(header, body, [question, ...this.#commandLines(), ...this.#diskLines(conversationId)]);
	}

	/**
	 * Whether a worker start has to start the check-in timer: none recorded, or the recorded one is gone or terminal.
	 * Read outside the commit, because a transaction may not read tables after its first write.
	 */
	async checkInNeeded(context: Context = BACKGROUND_CONTEXT, conversationId: number = this.coordinator.id): Promise<boolean> {
		const id = (await this.state(context, conversationId)).checkInTaskId;
		if (id === null) return true;
		const task = await this.harness.getTask(id as TaskId, context);
		return task === undefined || task.state.status === "terminal";
	}

	isDirectIn(tx: Tx, conversationId: number) {
		return this.#options.isDirectIn?.(tx, conversationId) ?? false;
	}

	/** Create the check-in timer in the spawn or send commit, unless a concurrent one already recorded itself. */
	async startCheckIn(tx: Tx, doc: WorkersState, conversationId: number, needed: boolean): Promise<void> {
		if (!needed || doc.checkInTaskId !== null || await this.isDirectIn(tx, conversationId)) return;
		doc.checkInTaskId = await tx.createTask(this.checkInTask, null, {
			ownership: { kind: "conversation" },
			conversationId: conversationId as ConversationId,
			background: true,
		});
	}

	/**
	 * Create a worker in the caller's commit: its anchor task, conversation, agent settings, list entry and the reporter
	 * that delivers its first message and posts the report back. Shared by `worker_spawn` and a schedule firing.
	 */
	async createWorkerIn(tx: Tx, coordinatorId: ConversationId, input: CreateWorkerInput): Promise<number> {
		const project = this.project;
		const place = this.placeOf(coordinatorId);
		const checkout = place?.checkout ?? project.path;
		const { projectBrief } = input;
		// A transaction may not read tables after its first write, so the document comes first. The board is main's.
		if (this.coordinators.deleting.has(this.coordinators.threadIdOf(coordinatorId) ?? "") || this.coordinators.removedConversations.has(coordinatorId)) throw new ServerError("bad_request", "Coordinator unavailable.");
		if (!input.scheduleId && await this.isDirectIn(tx, coordinatorId)) throw new ServerError("bad_request", "This chat builds itself.");
		const doc = await tx.doc(WorkersDoc, coordinatorId as ConversationId);
		const board = input.taskId === null ? undefined : await openBoard(tx, this.mainId as ConversationId);
		if (board !== undefined && !board.tasks.some((task) => task.id === input.taskId)) {
			throw new ServerError("unknown_task", `No task "${input.taskId}" on the board`, { taskId: input.taskId });
		}
		// The spawn saves a snapshot when it changes the task's status and always adds a timeline entry: the task's history
		// opens before the first write.
		const history =
			board !== undefined && input.taskId !== null ? await openTaskHistory(tx, this.mainId as ConversationId, input.taskId) : undefined;
		const background = {
			ownership: { kind: "conversation" as const },
			conversationId: coordinatorId as ConversationId,
			background: true,
		};
		const anchor = await tx.createTask(WorkerAnchor, null, background);
		const conversation = await tx.createConversation({ ownership: { kind: "task", taskId: anchor } });
		const officialAgent = this.isOfficialAgent(input.model);
		const browser = officialAgent ? undefined : await this.#options.browsers?.prepare(project.id, conversation.id, input.browserAvailability, `${coordinatorId}:${input.callId}`);
		await configure(tx, conversation.id, {
			model: input.model,
			thinkingLevel: officialAgent ? "off" : input.thinkingLevel,
			...(officialAgent ? { compaction: { enabled: false }, modelTools: [] } : {}),
			cwd: input.workspace ?? checkout,
			extensions: { add: [mcpRoleExtension(input.scheduleId ? "coordinator" : "workers"), ...(this.#options.taskLive ? [workerCommandIntent] : [])], remove: [mcpRoleExtension(input.scheduleId ? "workers" : "coordinator"), mcpRoleExtension("background"), this.extension, ...this.removedExtensions] },
			// configure persists this complete text in pi.agent; restart/send never re-render it.
			instructions: workerInstructions({
				projectBrief,
				officialAgent,
				browserInstructions: officialAgent ? "" : workerBrowserInstructions(browser ?? "browser service not configured."),
				id: input.id,
				title: input.title,
				project,
				cwd: input.workspace ?? checkout,
				isolation: input.isolation,
				workspaceRevision: input.workspaceRevision,
				taskId: input.taskId,
				taskLive: this.#options.taskLive === true,
				...(place === undefined ? {} : { threadId: place.threadId }),
			}),
		});
		const now = new Date().toISOString();
		doc.workers[input.id] = {
			id: input.id,
			title: input.title,
			conversationId: conversation.id,
			isolation: input.isolation,
			workspacePath: input.workspace,
			model: input.model,
			...(input.fallbacks ? { fallbacks: input.fallbacks } : {}),
			...(input.modelNote ? { modelNote: input.modelNote } : {}),
			thinkingLevel: input.thinkingLevel,
			status: "running",
			scheduleId: input.scheduleId,
			taskId: input.taskId,
			spawnedByCallId: input.spawnedByCallId,
			...(input.modelNamedByAgent === true ? { modelNamedByAgent: true, coordinatorModel: input.model } : {}),
   activityRunId: input.callId,
			createdAt: now,
			updatedAt: now,
			lastReport: null,
			failure: null,
			anchorTaskId: anchor,
		};
		await syncWorkerActivity(tx, this, doc.workers[input.id]!, coordinatorId);
  if (input.taskId) await inferCoordinatorTaskFocusIn(tx, this.mainId as ConversationId, coordinatorId, place?.threadId ?? "main", input.taskId, now);
  pruneDone(doc);
		if (board !== undefined && input.taskId !== null) {
			const notices = await startWorkerOnTask(tx, this.mainId as ConversationId, board, input.taskId, input, now, `worker-spawn:${input.callId}`, history);
			input.boardNotices?.push(...notices);
		}
		await tx.createTask(
			this.reporterTask,
			{
				workerId: input.id,
				conversationId: conversation.id,
				callId: input.callId,
				message: input.images?.length ? [{ type: "text", text: input.task }, ...input.images] : input.task,
				followUp: input.followUp,
				...(input.schedule === undefined ? {} : { schedule: input.schedule }),
			},
			background,
		);
		await this.startCheckIn(tx, doc, coordinatorId, input.checkIn);
		return conversation.id as number;
	}

	/**
	 * Start a worker for a scheduled run: the harness's own spawn, with the schedule's brief, model, thinking level and
	 * isolation. The worker ID is `<scheduleId>-<yyyy-mm-dd-hhmm>` in the backend's timezone, so a retried due slot
	 * finds the worker it already started instead of starting a second one.
	 */
	async startScheduledRun(run: ScheduledRunInput): Promise<ScheduledRunResult> {
		const place = this.#coordinators.placeOfThread(run.ownerThreadId ?? "main");
		if (place?.kind !== "coordinator") return { ok: false, message: "The schedule owner is not a coordinator." };
		const ownerId = place.conversationId;
		const state = await this.state(BACKGROUND_CONTEXT, ownerId);
		const base = run.event?.id ?? scheduledWorkerId(run.scheduleId, run.at, run.timezone);
		let workerId: string | undefined;
		for (let attempt = 1; attempt <= 5; attempt += 1) {
			const candidate = attempt === 1 ? base : `${base.slice(0, 48 - String(attempt).length - 1)}-${attempt}`;
			const existing = state.workers[candidate];
			if (existing === undefined) {
				workerId = candidate;
				break;
			}
			// The same schedule at the same due time: this run already started before a crash or the next process.
			if ((existing.scheduleId ?? null) === run.scheduleId) {
				return { ok: true, workerId: candidate, conversationId: existing.conversationId };
			}
		}
		if (workerId === undefined) {
			return { ok: false, message: `No free worker ID near "${base}": five runs of this schedule share its minute.` };
		}

		const resolved = resolveWorkerModel({
			explicit: run.model ?? undefined,
			pinned: true,
			health: this.modelHealth,
			explicitThinkingLevel: run.thinkingLevel ?? undefined,
			projectModels: this.project.workerModels,
			models: this.#options.models,
		});
		if (!resolved.ok) return { ok: false, message: resolved.message };
		const { model, thinkingLevel } = resolved.value;
		if (run.model !== null) {
			const problem = await modelSignInProblem(this.#options.models, model);
			if (problem) return { ok: false, message: problem };
		}

		let workspace: string | null = null;
		let workspaceRevision: string | null = null;
  try {
		if (run.isolation === "workspace") {
			try {
				workspace = await this.createWorkspace(workerId, place, true);
				workspaceRevision = await jjWorkspaceRevision(workspace);
			} catch (error) {
				return {
					ok: false,
					message:
						error instanceof WorkerError ? error.message : `Could not create a workspace: ${errorMessage(error)}`,
				};
			}
		}
		// A `record` run must not wake the coordinator, and a check-in would.
		const checkIn = run.onReport === "review" ? await this.checkInNeeded(BACKGROUND_CONTEXT, ownerId) : false;
		const browserAvailability = this.isOfficialAgent(model) ? "Official-agent worker" : await this.ensureBrowserReady();
		const projectBrief = this.#options.memory === undefined ? "" : await readWorkerBrief(this.#options.memory, this.project.id, (message) => this.log(message));
		const conversationId = await this.harness.commit(
			async (tx) => {
				await run.validateOwner?.(tx);
				return this.createWorkerIn(tx, ownerId as ConversationId, {
					browserAvailability,
					projectBrief,
					id: workerId,
					title: run.title.slice(0, 120),
					task: run.brief,
					...resolved.route,
					model,
					thinkingLevel,
					isolation: run.isolation,
					workspace,
					workspaceRevision,
					scheduleId: run.scheduleId,
					taskId: run.event?.taskId ?? run.taskId ?? null,
					spawnedByCallId: null,
					// Derived from the schedule and the due time (or the event): a rerun after a crash submits under the same request IDs.
					callId: `schedule:${run.scheduleId}:${run.event?.key ?? new Date(run.at).toISOString()}`,
					followUp: false,
					checkIn,
					schedule: { id: run.scheduleId, title: run.title.slice(0, 120), onReport: run.onReport, isolation: run.isolation },
				});
			},
			BACKGROUND_CONTEXT,
		);
		// The reporter is a background task created outside any run, so nothing would pick it up without this.
		this.harness.resume();
		return { ok: true, workerId, conversationId };
  } finally { if (workspace) this.#workspaceReservations.delete(workspace); }
	}

	/** The repository a workspace isolation uses, or a clear error for the coordinator to fall back from. */
	async repository(): Promise<string> {
		const project = this.project;
		const root = await jjRoot(project.path);
		if (root === undefined) {
			throw new WorkerError(
				`Workspace isolation needs a jj repository, but ${project.path} is not one. Spawn the worker with isolation "shared" instead.`,
			);
		}
		return root;
	}

	workspaceOperationPending(path: string): boolean {
		return this.#workspaceOperations.has(path) || this.#workspaceReservations.has(path);
	}

	/** Don't let storage or a new worker with the same name take a checkout during release. */
	async withWorkspaceOperation<T>(path: string, work: () => Promise<T>, release?: { coordinatorId: number; cancel: AbortController }): Promise<T> {
		if (this.workspaceOperationPending(path)) throw new WorkerError("This workspace is busy. Try again after the current workspace operation finishes.");
		const done = Promise.resolve().then(work);
		this.#workspaceOperations.set(path, { done, release });
		try { return await done; }
		finally { this.#workspaceOperations.delete(path); }
	}

	/** Create the worker's jj workspace in its thread's directory (main's by default) and return its path. Idempotent. */
	async createWorkspace(workerId: string, place: CoordinatorPlace = this.#mainPlace(), reserve = false): Promise<string> {
		const path = workspacePath(place.workspacesDir, workerId);
		return this.withWorkspaceOperation(path, async () => {
			const repo = await this.repository();
			// jj creates the destination but not the directory above it, and the data directory is ours to make.
			await mkdir(place.workspacesDir, { recursive: true, mode: 0o700 });
			try {
				await ensureJjWorkspace({ repo, name: this.workspaceName(workerId, place), path });
				await this.#options.taskChanges?.rememberWorkspace(path);
    if (reserve) this.#workspaceReservations.add(path);
			} catch (error) {
				if (error instanceof JjError) throw new WorkerError(error.message);
				throw error;
			}
			return path;
		});
	}

	/** Stop only the durable worker conversation recorded in the drain snapshot, never a reused name. */
	async stopForUsageDrain(threadId: string, workerId: string, conversationId: number): Promise<void> {
		const place = this.coordinators.placeOfThread(threadId);
		if (!place) return;
		const owner = place.conversationId as ConversationId;
		const record = (await this.state(BACKGROUND_CONTEXT, owner)).workers[workerId];
		if (record?.conversationId !== conversationId || record.status !== "running") return;
		const worker = await this.harness.conversation(conversationId as ConversationId, BACKGROUND_CONTEXT);
		await worker?.abort(BACKGROUND_CONTEXT);
		void this.cleanupBrowser(conversationId);
		await this.closeOfficialAgent(conversationId);
		await this.harness.commit(async tx => {
			const current = (await tx.doc(WorkersDoc, owner)).workers[workerId];
			if (current?.conversationId !== conversationId || current.status !== "running") return;
			current.status = "stopped";
			current.updatedAt = new Date().toISOString();
			if (current.taskId) noteTaskFact(await openBoard(tx, this.mainId as ConversationId), current.taskId, {
				actor: "harness", kind: "worker_stop", reason: "stopped after a fast drain choice", at: current.updatedAt,
			});
			await syncWorkerActivity(tx, this, current, owner);
		}, BACKGROUND_CONTEXT);
	}

	/** Cleanup is best effort after the durable release. A failed attempt leaves the checkout available to Storage. */
	releaseWorkspace(path: string, record: WorkerRecord, remove: boolean, place: CoordinatorPlace = this.#mainPlace()): void {
		const cancel = new AbortController();
		const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(10_000)]);
		void this.withWorkspaceOperation(path, async () => {
			await this.recordWorkspaceChanges(path, record, place.threadId, signal);
			if (!remove) return;
			await this.removeWorkspace(record.id, path, place, signal);
   this.log(`worker ${record.id}: removed ${path}: coordinator explicitly requested removal on release`);
			await this.harness.commit(async tx => {
				const current = (await tx.doc(WorkersDoc, place.conversationId as ConversationId)).workers[record.id];
				if (current?.conversationId === record.conversationId && current.status === "done") current.workspacePath = null;
			}, BACKGROUND_CONTEXT);
		}, { coordinatorId: place.conversationId, cancel }).catch(error => {
			this.log(`worker ${record.id}: workspace cleanup did not complete: ${errorMessage(error)}`);
		}).finally(() => { if (!remove) this.onWorkspaceReleased?.(); });
	}

	cancelWorkspaceCleanups(coordinatorId: number): void {
		for (const { release } of this.#workspaceOperations.values()) {
			if (release?.coordinatorId === coordinatorId) release.cancel.abort(new Error("Workspace cleanup canceled by Stop"));
		}
	}

	async stopWorkspaceCleanups(): Promise<void> {
		const pending = [...this.#workspaceOperations.values()].filter(operation => operation.release);
		for (const { release } of pending) release?.cancel.abort(new Error("Workspace cleanup canceled by shutdown"));
		await Promise.allSettled(pending.map(({ done }) => done));
	}

	async recordWorkspaceChanges(path: string, record: WorkerRecord, threadId: string, signal?: AbortSignal, runId = record.spawnedByCallId): Promise<void> {
		if (record.isolation !== "workspace") return;
		await this.#options.taskChanges?.recordWorkspace(path, record.taskId && !record.workspaceReused ? [record.taskId] : [], {
			threadId, conversationId: record.conversationId, ...(runId ? { runId } : {}),
		}, signal);
	}

	async workspaceRemoved(path: string, signal?: AbortSignal): Promise<void> {
		await this.#options.taskChanges?.forgetWorkspace(path, signal);
	}

	async removeWorkspace(workerId: string, path: string, place: CoordinatorPlace = this.#mainPlace(), signal?: AbortSignal): Promise<void> {
		const repo = await jjRoot(this.project.path, signal);
		if (repo === undefined) throw new WorkerError(`Not a jj repository anymore: ${this.project.path}`);
		try {
			await removeJjWorkspace({ repo, name: this.workspaceName(workerId, place), path, signal });
			await this.workspaceRemoved(path, signal);
		} catch (error) {
			if (error instanceof JjError) throw new WorkerError(error.message);
			throw error;
		}
	}

	workspaceName(workerId: string, place: CoordinatorPlace = this.#mainPlace()): string {
		return `${place.workspacePrefix}${workerId}`;
	}

	#mainPlace(): CoordinatorPlace {
		return this.#coordinators.placeOf(this.mainId) as CoordinatorPlace;
	}

	/** Whether the project's checkout is a jj repository, so a workspace can be created. */
	async hasRepository(): Promise<boolean> {
		return (await jjRoot(this.project.path)) !== undefined;
	}

	log(message: string): void {
		this.#options.log(message);
	}
}

/** A tool-level failure with a message meant for the model. */
export class WorkerError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "WorkerError";
	}
}

function toolText(text: string, options: { isError?: boolean; details?: JsonObject } = {}): {
	output: { type: "text"; text: string }[];
	isError?: boolean;
	details?: JsonObject;
} {
	return {
		output: [{ type: "text", text }],
		...(options.isError === true ? { isError: true } : {}),
		...(options.details === undefined ? {} : { details: options.details }),
	};
}

function describeStatus(record: WorkerRecord): string {
	switch (record.status) {
		case "running":
			return "running";
		case "idle":
			return "idle, waiting for the next message";
		case "failed":
			return `failed${record.failure === null ? "" : `: ${record.failure}`}`;
		case "stopped":
			return "stopped";
		case "done":
			return "done, forgotten";
	}
}

export function describeWorkerRecord(record: WorkerRecord): string {
	const place =
		record.isolation === "workspace" ? `workspace ${record.workspacePath ?? "(removed)"}` : "shared checkout";
	const thinking = record.thinkingLevel === null ? "" : ` (thinking ${record.thinkingLevel})`;
	return [
		`${record.id} — ${record.title}`,
		`  status: ${describeStatus(record)}`,
		`  model: ${record.model.provider}/${record.model.modelId}${thinking}`,
		...(record.modelNote ? [`  ${record.modelNote}`] : []),
		`  isolation: ${record.isolation}, ${place}`,
		`  conversation: ${record.conversationId}`,
	].join("\n");
}

/** Keep the newest forgotten workers as history; earlier ones are dropped from the list. */
function pruneDone(state: WorkersState): void {
	const done = Object.values(state.workers)
		.filter((record) => record.status === "done" && record.workspacePath === null)
		.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
	for (const record of done.slice(KEPT_DONE_WORKERS)) delete state.workers[record.id];
}

/** `<scheduleId>-<yyyy-mm-dd-hhmm>`, the ID a scheduled run's worker gets, within the worker ID length limit. */
function scheduledWorkerId(scheduleId: string, at: number, timezone: string): string {
	const safe = scheduleId.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 32);
	return `${safe}-${formatRunStamp(at, timezone)}`.slice(0, 48);
}

const WORKER_ID_PATTERN = "^[A-Za-z0-9][A-Za-z0-9._-]*$";

const workerModelNameSchema = { ...agentModelNameSchema, description: `${MODEL_NAME_DESCRIPTION} ${DELEGATED_MODEL_OVERRIDE_DESCRIPTION}` };

const thinkingLevelSchema = Type.Union(THINKING_LEVELS.map((level) => Type.Literal(level)), { description: DELEGATED_THINKING_DESCRIPTION });

/**
 * The running `shared` workers whose tasks' write scopes overlap `scopes`, as text for the spawn's warning. Workspace
 * workers are left out: their edits stay in their own workspace until the coordinator merges them.
 */
function scopeOverlaps(state: WorkersState, board: BoardState, workerId: string, scopes: readonly string[]): string[] {
	if (scopes.length === 0) return [];
	const overlaps: string[] = [];
	for (const record of Object.values(state.workers)) {
		if (record.id === workerId || record.status !== "running" || record.isolation !== "shared" || (record.taskId ?? null) === null) continue;
		const other = board.tasks.find((task) => task.id === record.taskId);
		if (other === undefined || !scopesOverlap(scopes, other.writeScopes)) continue;
		overlaps.push(`${other.id}'s (${other.writeScopes.join(", ")}), which shared worker "${record.id}" is running`);
	}
	return overlaps;
}

const workerSpawnParameters = Type.Object({
	id: Type.String({
		minLength: 1,
		maxLength: 48,
		pattern: WORKER_ID_PATTERN,
		description: "Short name for the worker, unique among the project's live workers.",
	}),
	task: Type.String({
		minLength: 1,
		description: "The brief: goal, files, constraints, how to verify, and what you need in the report.",
	}),
	title: Type.Optional(Type.String({ description: "One line for the worker list: what it is doing." })),
	isolation: Type.Optional(
		Type.Union([Type.Literal("shared"), Type.Literal("workspace")], {
			description: 'Default "shared". "workspace" gives it its own jj workspace in the data directory.',
		}),
	),
	model: Type.Optional(workerModelNameSchema),
	thinkingLevel: Type.Optional(thinkingLevelSchema),
	includeImages: Type.Optional(Type.Boolean({ description: "Forward pasted images from the latest owner message in this turn only when the owner wants them included in the worker brief." })),
	taskId: Type.Optional(
		Type.Union([Type.String({ minLength: 1 }), Type.Null()], {
			description: "Pass the board task ID (T3) for board work. A linked start moves the task to in_progress, including from review or waiting; failure moves it to blocked. Omit to use an unambiguous task-scoped owner message or the thread's assigned task. Use null only for work with no board task. The worker's final report does not move it to review.",
		}),
	),
}, { additionalProperties: false });
export type WorkerSpawnArgs = Omit<Static<typeof workerSpawnParameters>, "model" | "thinkingLevel"> & {
	model?: ModelRef;
	thinkingLevel?: ThinkingLevel | undefined;
	imageEntryId?: number;
};

function createWorkerExtension(service: WorkerService, models: Models): Extension {
	const spawnTool = defineTool({
		name: "worker_spawn",
		// Starts a worker; a script may only read them (worker_list, worker_peek), never start, message, stop or forget one.
		callers: ["model"],
		description:
			"Start a background worker on a self-contained task and get its report back as a message when it answers. " +
			`${DELEGATED_MODEL_OVERRIDE_DESCRIPTION} ` +
			"The worker keeps its own conversation, remembers the messages you send it, and survives restarts. Only its " +
			"final report enters your context. Pick `isolation: \"workspace\"` when its edits must stay out of the project " +
			"checkout until you merge them (needs a jj repository); `shared` runs in the project directory.",
		parameters: workerSpawnParameters,
		// Spawning creates workspaces, browser dirs, board updates and a worker conversation; never auto-replay after a kill.
		replay: "unsafe",
		execute: async ({ model, thinkingLevel, ...args }, api, context) => {
			const start = async () => {
				const selection = model === undefined ? undefined : await resolveAgentModel(models, model, "worker");
				if (selection?.ok === false) return toolText(selection.message, { isError: true });
				const selectedThinking = thinkingLevel ?? selection?.thinkingLevel;
				return service.spawnAgentWorker({
					...args, ...(selection ? { model: selection.model } : {}),
					...(selectedThinking === undefined ? {} : { thinkingLevel: selectedThinking }),
				}, {
					conversationId: api.conversationId, callId: api.callId, commit: change => api.commit(change, context),
				}, context);
			};
			const result = await (service.outsideModelApprovals?.serialize(start) ?? start());
			if (result.details?.conversationId !== undefined) await api.details(result.details, context);
			return result;
		},
	});

	const sendTool = defineTool({
		name: "worker_send",
		// Messages a worker; a script may only read them (worker_list, worker_peek), never start, message, stop or forget one.
		callers: ["model"],
		description:
			"Send another message to a worker you started. By default it is queued behind the worker's current answer; " +
			"Use `interrupt: true` for additions to its current task so they land in the same run and report. " +
			"Queue only a separate next task. New reports arrive as messages; unchanged reports are only recorded.",
		parameters: Type.Object({
			id: Type.String({ minLength: 1, description: "The worker's ID." }),
			message: Type.Optional(Type.String({ minLength: 1 })),
			interrupt: Type.Optional(
				Type.Boolean({ description: "Steer the running answer instead of queueing after it. Default false." }),
			),
   taskId: Type.Optional(Type.String({ minLength: 1, description: "Link or move a running worker immediately (omit message for link only), or reassign a finished worker with a message." })),
			title: Type.Optional(
				Type.String({ minLength: 1, description: "A new title for the worker list, when this message gives it a new task." }),
			),
		}),
		// Sending creates a reporter task and mutates worker/board state; never auto-replay after a kill.
		replay: "unsafe",
		execute: async (args, api, context) => {
			// A worker never gets these tools, and one selected into a worker conversation still cannot use them.
			if (!service.isCoordinator(api.conversationId)) {
				return toolText(service.notCoordinatorMessage("worker_send"), { isError: true });
			}
			const state = (await api.snapshot(WorkersDoc, api.conversationId, context)) ?? emptyWorkersState();
			const record = state.workers[args.id];
			if (record === undefined) {
				return toolText(`No worker named "${args.id}". worker_list shows the ones that exist.`, { isError: true });
			}
			if (record.status === "done") {
				return toolText(
					`Worker "${args.id}" was forgotten after its work was merged. Spawn a new worker with worker_spawn.`,
					{ isError: true },
				);
			}
			const checkIn = await service.checkInNeeded(context, api.conversationId);
			try { await api.commit(async (tx) => {
				const doc = await tx.doc(WorkersDoc, api.conversationId);
				const worker = doc.workers[args.id];
    if (!worker || worker.conversationId !== record.conversationId || worker.status === "done") throw new ServerError("bad_request", "The worker is no longer available.");
    if (worker.workspacePath && service.workspaceOperationPending(worker.workspacePath)) throw new ServerError("bad_request", "The worker workspace is busy. Try again after cleanup finishes.");
				await migrateLegacyWorkerModel(tx, worker);
				if (args.message === undefined && (args.taskId === undefined || worker.status !== "running")) {
					throw new ServerError("bad_request", "Omit message only to link a running worker with taskId.");
				}
				if (args.taskId !== undefined && args.taskId !== worker.taskId) {
					if (worker.scheduleId || (!worker.taskId && worker.status !== "running")) {
						throw new ServerError("bad_request", "Only running or previously linked non-scheduled workers can change tasks.");
					}
					const mainId = service.mainId as ConversationId;
					const board = await openBoard(tx, mainId);
					const task = board.tasks.find(task => task.id === args.taskId);
					if (!task) throw new ServerError("unknown_task", `No task "${args.taskId}" on the board.`);
					const threadId = service.coordinators.threadIdOf(api.conversationId) ?? "main";
					if (task.ownerThreadId && task.ownerThreadId !== threadId) throw new ServerError("board_conflict", `Task ${task.id} belongs to another thread.`);
					const now = new Date().toISOString();
					const previous = board.tasks.find(row => row.id === worker.taskId);
					if (previous) {
						const tracking = activityTracking(board, previous.id);
						for (const source of runningLiveSources(tracking)) {
							if (source.actor.kind !== "worker" || source.actor.conversationId !== worker.conversationId || source.actor.threadId !== threadId) continue;
							endActivitySource(tracking, source.actor.id, now);
							source.movedTo = task.id;
							const detail = `Moved to ${task.id}`;
							if (!await foldTaskLiveIn(tx, mainId, board, previous.id, source.actor.id, "moved", now, detail, await service.taskArtifactSaves())) {
								recordTimelineRun(await openTaskHistory(tx, mainId, previous.id), previous, source.actor, "moved", now, detail);
							}
						}
						if (worker.status === "running") previous.workerIds = previous.workerIds.filter(id => id !== worker.id);
						worker.workspaceReused = true;
					}
					worker.taskId = task.id;
					worker.title = (args.title ?? task.title).slice(0, 120);
					if (worker.status === "running") {
						const live = await tx.doc(LiveDoc, worker.conversationId as ConversationId);
						if (live.run?.first) worker.activityRunId = String(live.run.first);
					} else worker.bridgeGeneration = api.callId;
					service.invalidateRequestIdentity(worker.conversationId);
					await startWorkerOnTask(tx, mainId, board, task.id, worker, now, `worker-send:${api.callId}`);
				}
    if (args.message !== undefined && worker.status === "running" && worker.taskId) {
     const board = await openBoard(tx, service.mainId as ConversationId);
     const source = runningLiveSources(board.taskActivity?.[worker.taskId]).find(source => source.actor.conversationId === worker.conversationId);
     if (source) appendLiveFact(board, worker.taskId, source, new Date().toISOString(), `send:${api.callId}`, `Work sent back to ${worker.id}`, "send");
    }
    {
					if (worker.status !== "running" && worker.taskId != null) {
						const board = await openBoard(tx, service.mainId as ConversationId);
						noteTaskFact(board, worker.taskId, { actor: "coordinator", kind: "worker_resume", reason: "worker resumed", at: new Date().toISOString() });
					}
					if (worker.status !== "running") worker.activityRunId = api.callId;
     worker.status = "running";
					if (args.message !== undefined) worker.lastMessageCallId = api.callId;
					if (args.title !== undefined) {
						if (worker.title !== args.title.slice(0, 120)) worker.workspaceReused = true;
						worker.title = args.title.slice(0, 120);
					}
					worker.updatedAt = new Date().toISOString();
     await syncWorkerActivity(tx, service, worker, api.conversationId);
				}
    if (worker?.taskId) await inferCoordinatorTaskFocusIn(tx, service.mainId as ConversationId, api.conversationId, service.coordinators.threadIdOf(api.conversationId) ?? "main", worker.taskId, new Date().toISOString());
				if (args.message === undefined) return;
				await tx.createTask(
					service.reporterTask,
					{
						workerId: args.id,
						conversationId: record.conversationId,
						callId: api.callId,
						message: args.taskId === undefined ? args.message : `[task ${args.taskId}] ${args.message}`,
						followUp: args.interrupt !== true,
					},
					{
						ownership: { kind: "conversation" as const },
						conversationId: api.conversationId,
						background: true,
					},
				);
				await service.startCheckIn(tx, doc, api.conversationId, checkIn);
			}, context); } catch (error) {
				return toolText(errorMessage(error), { isError: true });
			}
			await api.details({ workerId: args.id, conversationId: record.conversationId }, context);
			return toolText(args.message === undefined ? `Linked worker "${args.id}" to ${args.taskId}.` : `Sent to worker "${args.id}". Its report arrives as a message.${record.status === "running" ? sendWaitNote(service.runningCommands?.(record.conversationId) ?? [], args.interrupt === true ? "interrupt" : "queued", api.now()) : ""}`, {
				details: { workerId: args.id, conversationId: record.conversationId },
			});
		},
	});

	const stopTool = defineTool({
		name: "worker_stop",
		// Stops a worker; a script may only read them (worker_list, worker_peek), never start, message, stop or forget one.
		callers: ["model"],
		// In one turn with worker_send the calls run in order; at once, the stop would withdraw the new message.
		executionMode: "sequential",
		description:
			"Stop what a worker is doing: its running answer and tools are aborted and its queued messages withdrawn. " +
			"The worker stays usable with worker_send unless it was already released. This also stops any remaining work on a released worker.",
		parameters: Type.Object({
			id: Type.String({ minLength: 1, description: "The worker's ID." }),
		}),
		// Repeating a stop after a crash could stop newer work, so an interrupted call is not rerun.
		replay: "unsafe",
		execute: async (args, api, context) => {
			// A worker never gets these tools, and one selected into a worker conversation still cannot use them.
			if (!service.isCoordinator(api.conversationId)) {
				return toolText(service.notCoordinatorMessage("worker_stop"), { isError: true });
			}
			const state = (await api.snapshot(WorkersDoc, api.conversationId, context)) ?? emptyWorkersState();
			const record = state.workers[args.id];
			if (record === undefined) {
				return toolText(`No worker named "${args.id}".`, { isError: true });
			}
			const worker = await api.conversation(record.conversationId as ConversationId, context);
			await worker?.abort(context);
			const released = record.status === "done";
			void service.cleanupBrowser(record.conversationId, released);
			await service.closeOfficialAgent(record.conversationId);
			if (!released) await api.commit(async (tx) => {
				const doc = await tx.doc(WorkersDoc, api.conversationId);
				const current = doc.workers[args.id];
				if (current === undefined || current.status === "done" || current.conversationId !== record.conversationId) return;
				if (current.status !== "stopped" && current.taskId != null) {
					const board = await openBoard(tx, service.mainId as ConversationId);
					noteTaskFact(board, current.taskId, { actor: "worker", kind: "worker_stop", reason: "worker stopped", at: new Date().toISOString() });
				}
				current.status = "stopped";
				current.updatedAt = new Date().toISOString();
    await syncWorkerActivity(tx, service, current, api.conversationId);
			}, context);
			await api.details({ workerId: args.id, conversationId: record.conversationId }, context);
			return toolText(released
				? `Stopped any remaining work on worker "${args.id}". It stays released.`
				: `Stopped worker "${args.id}". It keeps its conversation; worker_send wakes it up again.`, {
				details: { workerId: args.id, conversationId: record.conversationId },
			});
		},
	});

	const peekTool = defineTool({
		name: "worker_peek",
		description:
			"Look at what a worker is doing right now, without waiting for its report: its status, how long since it last " +
			"produced anything, the tool calls and results it is running, and the tail of its text. Cheap; use it before " +
			"answering the user about a worker, or after a check-in.",
		parameters: Type.Object({
			id: Type.String({ minLength: 1, description: "The worker's ID." }),
			entries: Type.Optional(
				Type.Integer({
					minimum: 1,
					maximum: 20,
					description: `How many recent transcript entries to summarize. Default ${PEEK_DEFAULT_ENTRIES}.`,
				}),
			),
		}),
		replay: "safe",
		execute: async (args, api, context) => {
			// A worker never gets these tools, and one selected into a worker conversation still cannot use them.
			if (!service.isCoordinator(api.conversationId)) {
				return toolText(service.notCoordinatorMessage("worker_peek"), { isError: true });
			}
			const peek = await service.peek(args.id, api.now(), args.entries, context, api.conversationId);
			if (peek === undefined) {
				return toolText(`No worker named "${args.id}". worker_list shows the ones that exist.`, { isError: true });
			}
			return toolText(peek.text, {
				details: { workerId: args.id, conversationId: peek.conversationId },
			});
		},
	});

	const listTool = defineTool({
		name: "worker_list",
		description:
			"List the project's workers: ID, title, status, model, isolation, workspace and conversation. Use it to see " +
			"what is still running and what is available for more work.",
		parameters: Type.Object({}),
		replay: "safe",
		execute: async (_args, api, context) => {
			// A worker never gets these tools, and one selected into a worker conversation still cannot use them.
			if (!service.isCoordinator(api.conversationId)) {
				return toolText(service.notCoordinatorMessage("worker_list"), { isError: true });
			}
			const state = (await api.snapshot(WorkersDoc, api.conversationId, context)) ?? emptyWorkersState();
			const records = Object.values(state.workers).sort(
				(left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
			);
			const projectModels = service.project.workerModels.map((ref) => `${ref.provider}/${ref.modelId}`).join(", ");
			let header = `Project worker models (in order): ${projectModels || "none"}.`;
			if (!service.usesProjectWorkerDefault) {
				const defaults = service.coordinators.isMain(api.conversationId)
					? defaultsOf(state)
					: defaultsOf(await api.snapshot(WorkersDoc, service.mainId as ConversationId, context));
				const chosen = defaults.model === null ? "none picked yet" : `${defaults.model.provider}/${defaults.model.modelId}${
					defaults.thinkingLevel === null ? "" : ` (thinking ${defaults.thinkingLevel})`
				}`;
				header = `Worker model from your messages: ${chosen}. ${header}`;
			}
			const threadWorkerModel = service.placeOf(api.conversationId)?.workerModel;
			if (threadWorkerModel) {
				const { provider, modelId, thinkingLevel } = threadWorkerModel;
				header = `Thread worker model: ${provider}/${modelId}${thinkingLevel == null ? "" : ` (thinking ${thinkingLevel})`}. ${header}`;
			}
			if (records.length === 0) return toolText(`${header}\nNo workers yet. Start one with worker_spawn.`);
			return toolText(`${header}\n\n${records.map(describeWorkerRecord).join("\n\n")}`);
		},
	});

	const forgetTool = defineTool({
		name: "worker_forget",
		// Releases a worker; a script may only read them (worker_list, worker_peek), never start, message, stop or forget one.
		callers: ["model"],
		description:
			"Release a worker: first abort its running answer and tools and withdraw queued messages, then drop it from the active list. " +
			"Its jj workspace is cleaned up in the background (unless `removeWorkspace: false`). Its conversation stays for history.",
		parameters: Type.Object({
			id: Type.String({ minLength: 1, description: "The worker's ID." }),
			removeWorkspace: Type.Optional(
				Type.Boolean({ description: "Default true. False retains the workspace for the safe finished-workspace sweep, which only removes it once its task is closed and its work is on main." }),
			),
		}),
		// Repeating a forget after a crash could remove a workspace a newer worker reuses; not rerun.
		replay: "unsafe",
		execute: async (args, api, context) => {
			// A worker never gets these tools, and one selected into a worker conversation still cannot use them.
			if (!service.isCoordinator(api.conversationId)) {
				return toolText(service.notCoordinatorMessage("worker_forget"), { isError: true });
			}
			const state = (await api.snapshot(WorkersDoc, api.conversationId, context)) ?? emptyWorkersState();
			const record = state.workers[args.id];
			if (record === undefined) return toolText(`No worker named "${args.id}".`, { isError: true });
			if (record.status === "done") return toolText(`Worker "${args.id}" is already forgotten.`);

			const remove = args.removeWorkspace !== false;
			const path = record.workspacePath;
			const didRelease = await service.withReportAdmission(record.conversationId, () =>
				api.commit(async (tx) => {
					const doc = await tx.doc(WorkersDoc, api.conversationId);
					const current = doc.workers[args.id];
					if (current?.conversationId !== record.conversationId || current.status === "done") return false;
					const inbox = await tx.doc(InboxDoc, record.conversationId as ConversationId);
					current.status = "done";
					current.updatedAt = new Date().toISOString();
					await syncWorkerActivity(tx, service, current, api.conversationId);
					// Release withdraws even an input set to survive an ordinary abort. Passive writes stay for history.
					for (const item of inbox.items) {
						if (item.mode !== "write") tx.settleSubmission(item.id, { status: "unanswered", reason: "aborted" });
					}
					inbox.items = inbox.items.filter(item => item.mode === "write");
					pruneDone(doc);
					return true;
				}, context),
			);
			if (!didRelease) return toolText(`Worker "${args.id}" is already forgotten.`);
			// With status committed as done, no reporter can admit new work while abort and process shutdown run.
			const worker = await api.conversation(record.conversationId as ConversationId, context);
			await worker?.abort(context);
			await service.closeOfficialAgent(record.conversationId);
			void service.cleanupBrowser(record.conversationId, true);
			await api.details({ workerId: args.id, conversationId: record.conversationId }, context);
			context.abortSignal?.throwIfAborted();
			const hasWorkspace = record.isolation === "workspace" && path !== null;
			if (hasWorkspace) service.releaseWorkspace(path, record, remove, service.placeOf(api.conversationId));
			const cleanup = hasWorkspace && remove ? " Its workspace is being cleaned up in the background." : "";
			return toolText(`Forgot worker "${args.id}".${cleanup}`, {
				details: { workerId: args.id, conversationId: record.conversationId },
			});
		},
	});

	return defineExtension({
		name: "worker-tools",
		wraps: [{ kind: "tool", tool: "board", wrap: tool => ({
			...tool, description: tool.description.replace(BUILDER_PHASE_RULE, PHASE_TASK_RULE),
		}) }],
		namespace: { name: "workers", description: "List and inspect the project's workers." },
		tasks: [WorkerAnchor, service.reporterTask, service.checkInTask],
		tools: [spawnTool, sendTool, stopTool, peekTool, listTool, forgetTool] as ToolRegistration[],
		// Main's section is unchanged; a background thread gets its own variant, and a worker that kept this extension none.
		sections: [
			section("coordinator", (input) => {
				if (service.coordinators.isMain(input.conversationId)) return coordinatorSection(service.project, service.answersEnabled, service.answersWorkAndTasksEnabled);
				if (service.coordinators.isBackground(input.conversationId)) {
					if (service.coordinators.placeOf(input.conversationId)?.kind === "coordinator") return coordinatorSection(service.project, service.answersEnabled, service.answersWorkAndTasksEnabled);
					return threadCoordinatorSection(service.project, service.answersEnabled, service.answersWorkAndTasksEnabled);
				}
				return undefined;
			}),
		],
	});
}

/** Separate from board task tools: every worker, including scheduled/shared workers without a board task. */
export function createWorkerBrowserExtension(service: Pick<WorkerService, "workerOf" | "waitBrowser" | "cleanupBrowser" | "recordBrowserOverrides">): Extension {
	return defineExtension({
		name: "worker-browser",
		wraps: [{ kind: "tool", tool: "bash", wrap: (tool: ToolRegistration) => ({
			...tool,
			async execute(args, api, context) {
				const reminder = await service.recordBrowserOverrides(api.conversationId, (args as { command: string }).command);
				if (!reminder) return tool.execute(args, api, context);
				const line = `\n[Harness] ${reminder}\n`;
				try {
					const result = await tool.execute(args, api, context);
					// Nested bash callers read structured output rather than the retained stream.
					const structured = "structuredOutput" in result && result.structuredOutput;
					if (structured && typeof structured === "object" && "output" in structured && typeof structured.output === "string") {
						return { ...result, structuredOutput: { ...structured, output: structured.output + line } };
					}
					return result;
				} finally { api.output(line); }
			},
		}) }],
		hooks: [hook(GenerationTask, {
			beforeRequest: async (_request, api, context) => {
				if (await service.workerOf(api.conversationId, context)) await service.waitBrowser(api.conversationId);
				return undefined;
			},
			afterRun: async (_run, api, context) => {
				if (await service.workerOf(api.conversationId, context)) void service.cleanupBrowser(api.conversationId);
				return undefined;
			},
		})],
	});
}

/** Check before each model step, after the preceding tool round is terminal, never amid parallel writes. */
export function createWorkerWorkspaceExtension(service: {
	workerOf: WorkerService["workerOf"];
	project: Pick<Project, "path">;
	log(message: string): void;
}): Extension {
	return defineExtension({
		name: "worker-workspace",
		hooks: [hook(GenerationTask, {
			beforeRequest: async (request, api, context) => {
				const worker = (await service.workerOf(api.conversationId, context))?.record;
				if (worker?.isolation !== "workspace" || worker.workspacePath === null) return undefined;
				// A generation (one model step) can retry its request. One attempt per generation, including failures:
				// no hook retry loop. Persist the note so a replay still tells the worker what happened.
				let checked = await api.memo<{ note: string | null }>("worker-workspace", context);
				if (checked === undefined) {
					let note: string | null;
					try {
						const interrupted = await api.memo<{ change: string; operation: string }>("worker-workspace-update", context);
						if (interrupted !== undefined) {
							note = `A harness workspace update was interrupted. Edits may be in another version of ${interrupted.change}, not in the checkout; inspect \`jj log -r 'change_id(${interrupted.change})'\`. Old workspace operation: ${interrupted.operation}. No automatic retry this turn.`;
							service.log(`worker ${worker.id}: ${note}`);
						} else {
							note = await keepJjWorkspaceCurrent({
								repo: service.project.path,
								path: worker.workspacePath,
								beforeUpdate: async (recovery) => { await api.memo("worker-workspace-update", recovery, context); },
							}) ?? null;
						}
					} catch (error) {
						note = `The harness could not keep your jj workspace current: ${errorMessage(error)} No automatic retry this turn; inspect the workspace before continuing.`;
						service.log(`worker ${worker.id}: ${note}`);
					}
					checked = await api.memo("worker-workspace", { note }, context);
				}
				if (checked.note === null) return undefined;
				return { messages: [...request.messages, { role: "user" as const, content: `[workspace] ${checked.note}`, timestamp: Date.now() }] };
			},
		})],
	});
}

/** `task_progress`: optional run phase, Results and checks; Now is automatic. */
function createWorkerTaskExtension(service: WorkerService, taskLive: boolean): Extension {
	const progressTool = defineTool({
		...workerTaskProgressTool(taskLive),
		execute: async (args, api, context) => {
			const place = await service.workerOf(api.conversationId, context);
			const taskId = place?.record.taskId ?? null;
			if (place === undefined || taskId === null) {
				return toolText("No board task is assigned. Include progress in the final report.", { isError: true });
			}
			return workerTaskProgress(args, {
				harness: service.harness, mainId: service.mainId as ConversationId, context, taskLive,
				artifactScope: service.reportArtifactScope,
				codeLinkSource: agentCodeLinkSource(service.project.path, place.threadId, service.coordinators.placeOfThread(place.threadId)?.checkout),
				scope: { taskId, threadId: place.threadId, workerId: place.record.id },
				key: `call:${api.conversationId}:${api.callId}`,
				commit: change => api.commit(async tx => {
					const owner = service.coordinators.placeOfThread(place.threadId);
					const current = owner && (await tx.doc(WorkersDoc, owner.conversationId as ConversationId)).workers[place.record.id];
					if (current?.conversationId !== api.conversationId || current.taskId !== taskId) throw new Error("The task changed. Read task_progress and retry.");
					return change(tx);
				}, context),
			});
		},
	});

	return defineExtension({ name: "worker-task-tools", tools: [progressTool] as ToolRegistration[], hooks: [hook(GenerationTask, {
  beforeRequest: async (_request, api, context) => {
   const live = await service.harness.snapshot(LiveDoc, api.conversationId, context);
   if (live?.run && !live.run.afterRun) await syncWorkerActivityRun(service, api.conversationId, String(live.run.first ?? live.run.taskId), context);
   return undefined;
  },
  afterRun: async (run, api, context) => {
   const place = await service.workerOf(api.conversationId, context);
   if (!place?.record.taskId) return undefined;
   await service.harness.commit(async tx => {
    const state = await openBoard(tx, service.mainId as ConversationId);
    const id = `${place.threadId}:${api.conversationId}:${run.first}`;
    const at = new Date().toISOString();
    for (const [taskId, tracking] of Object.entries(state.taskActivity ?? {})) {
     if (!tracking.sources[id]) continue;
     endActivitySource(tracking, id, at);
     await foldTaskLiveIn(tx, service.mainId as ConversationId, state, taskId, id, "reported", at, "", await service.taskArtifactSaves());
    }
   }, context);
   return undefined;
  },
 })] });
}
