/**
 * Projects share a board and memory across threads: General (`main`), long-lived
 * coordinators for named areas and background jobs. Additional coordinators and
 * jobs have their own workspaces. Only jobs finish and report to General at this
 * stage. `thread_send` delivers requests to peers, and plain replies do not wake
 * an idle receiver. The existing list shape remains readable by older clients.
 */
import { type Static, Type } from "typebox";
import { ModelRefSchema, ProjectIdSchema, RequestIdSchema, ThinkingLevelSchema } from "./common.ts";
import { WorkerModelSchema } from "./projects.ts";

/** The main thread's ID, in every place a thread ID goes. */
export const MAIN_THREAD_ID = "main";

/** How the harness marks what threads post into another thread's transcript. */
export const THREAD_FINISHED_PREFIX = "[thread ";
export const THREAD_MESSAGE_PREFIX = "[from ";

/**
 * - `running`: a turn is in progress, or its workers are running.
 * - `idle`: waiting (for workers, a message, the user) without having finished.
 * - `failed`: its last turn failed; nothing runs.
 * - `stopped`: stopped by main or the user.
 * - `done`: finished with a summary.
 */
export const ThreadStatusSchema = Type.Union([
	Type.Literal("running"),
	Type.Literal("idle"),
	Type.Literal("failed"),
	Type.Literal("stopped"),
	Type.Literal("done"),
]);
export type ThreadStatus = Static<typeof ThreadStatusSchema>;

export const ThreadStateSchema = Type.Union([
 Type.Literal("needs_you"), Type.Literal("working"), Type.Literal("paused"),
 Type.Literal("failed"), Type.Literal("finished"), Type.Literal("stopped"),
]);
export type ThreadState = Static<typeof ThreadStateSchema>;

export const ThreadStartedBySchema = Type.Union([Type.Literal("main"), Type.Literal("schedule"), Type.Literal("user")]);
export type ThreadStartedBy = Static<typeof ThreadStartedBySchema>;

export const ThreadKindSchema = Type.Union([Type.Literal("coordinator"), Type.Literal("job")]);
export type ThreadKind = Static<typeof ThreadKindSchema>;

const ThreadAttentionSchema = Type.Object({
	questions: Type.Integer({ minimum: 0 }),
	warnings: Type.Integer({ minimum: 0 }),
	steps: Type.Integer({ minimum: 0 }),
	review: Type.Integer({ minimum: 0 }),
	failed: Type.Integer({ minimum: 0 }),
});

export const AttentionFailureSchema = Type.Object({
	id: Type.String({ description: "Identifies this specific failure, not every run of its source." }),
	kind: Type.Union([Type.Literal("worker"), Type.Literal("job"), Type.Literal("coordinator")]),
	title: Type.String(),
	threadId: Type.String(),
	workerId: Type.Optional(Type.String()),
	taskId: Type.Optional(Type.String({ description: "An open task linked to the failure." })),
});
export type AttentionFailure = Static<typeof AttentionFailureSchema>;

const chatWork = Type.Optional(Type.Union([Type.Literal("delegated"), Type.Literal("direct")], {
	description: "Coordinator only. Missing on a chat means delegated; omitted updates leave the choice unchanged.",
}));

export const ThreadSummarySchema = Type.Object({
	id: Type.String({ minLength: 1, description: 'Unique in the project; "main" is the main thread.' }),
	title: Type.String(),
	status: ThreadStatusSchema,
 state: Type.Optional({ ...ThreadStateSchema, description: "What the user reads, derived at emission, never stored; absent from older servers." }),
	main: Type.Boolean(),
	kind: Type.Optional(ThreadKindSchema),
	parentThreadId: Type.Optional(Type.String()),
	area: Type.Optional(Type.String()),
	paths: Type.Optional(Type.Array(Type.String())),
	color: Type.Optional(Type.Union([Type.String(), Type.Null()])),
	order: Type.Optional(Type.Integer()),
	held: Type.Optional(Type.Boolean()),
	attention: Type.Optional(ThreadAttentionSchema),
	attentionFailures: Type.Optional(Type.Array(AttentionFailureSchema)),
	lastReplyAt: Type.Optional(Type.Union([Type.String(), Type.Null()])),
	lastReplyEntryId: Type.Optional(Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])),
	openTasks: Type.Optional(Type.Integer({ minimum: 0 })),
	startedBy: Type.Union([ThreadStartedBySchema, Type.Null()], { description: "Null for main." }),
	scheduleId: Type.Union([Type.String(), Type.Null()]),
	conversationId: Type.Integer({ minimum: 1 }),
	model: Type.Union([ModelRefSchema, Type.Null()]),
	thinkingLevel: Type.Union([ThinkingLevelSchema, Type.Null()]),
	work: chatWork,
	workerModel: Type.Optional(WorkerModelSchema),
	onFinish: Type.Union([Type.Literal("review"), Type.Literal("record")], {
		description: "What its summary does in main: wake it to review, or just record it.",
	}),
	runningWorkers: Type.Integer({ minimum: 0 }),
	taskId: Type.Optional(
		Type.Union([Type.String(), Type.Null()], {
			description: "The board task it was started for; it reports there. Null for main and for threads from older servers.",
		}),
	),
	ownedTasks: Type.Array(Type.String(), { description: "Board task IDs this thread owns." }),
	openQuestions: Type.Integer({ minimum: 0, description: "Board questions this thread asked that wait on the user." }),
	current: Type.Union([Type.String(), Type.Null()], {
		description: 'One line on what it is doing now, e.g. "Running bash · 3m" or "Waiting for 2 workers".',
	}),
	summary: Type.Union([Type.String(), Type.Null()], { description: "Its finish summary, when done." }),
	failure: Type.Union([Type.String(), Type.Null()]),
	failureLine: Type.Optional(Type.Union([Type.String(), Type.Null()], {
		description: "One plain sentence for `failure`, without the provider's raw text, for lists. Absent from older servers.",
	})),
	createdAt: Type.String(),
	updatedAt: Type.String(),
	finishedAt: Type.Union([Type.String(), Type.Null()]),
	archived: Type.Boolean(),
});
export type ThreadSummary = Static<typeof ThreadSummarySchema>;

// --- requests ----------------------------------------------------------------------------------------------------

/** Every thread of the project, main first. Archived ones only when asked for. */
export const ThreadsListRequestSchema = Type.Object({
	type: Type.Literal("threads.list"),
	id: RequestIdSchema,
	projectId: ProjectIdSchema,
	includeArchived: Type.Optional(Type.Boolean()),
});
export type ThreadsListRequest = Static<typeof ThreadsListRequestSchema>;

/** Stop a background thread: its running turn and workers are aborted. Main cannot be stopped this way. */
export const ThreadsStopRequestSchema = Type.Object({
	type: Type.Literal("threads.stop"),
	id: RequestIdSchema,
	projectId: ProjectIdSchema,
	threadId: Type.String({ minLength: 1 }),
});
export type ThreadsStopRequest = Static<typeof ThreadsStopRequestSchema>;

/** Acknowledges one failure without stopping work or deleting its transcript. */
export const ThreadsAcknowledgeFailureRequestSchema = Type.Object({
	type: Type.Literal("threads.acknowledgeFailure"), id: RequestIdSchema, projectId: ProjectIdSchema,
	failureId: Type.String({ minLength: 1 }),
});
export type ThreadsAcknowledgeFailureRequest = Static<typeof ThreadsAcknowledgeFailureRequestSchema>;
export const ThreadsAcknowledgeFailureResponseSchema = Type.Object({
	type: Type.Literal("threads.acknowledgeFailure"), id: RequestIdSchema,
});
export type ThreadsAcknowledgeFailureResponse = Static<typeof ThreadsAcknowledgeFailureResponseSchema>;

export const ThreadsArchiveRequestSchema = Type.Object({
	type: Type.Literal("threads.archive"),
	id: RequestIdSchema,
	projectId: ProjectIdSchema,
	threadId: Type.String({ minLength: 1 }),
	archived: Type.Boolean({ description: "False brings it back." }),
	moveTasksTo: Type.Optional(Type.String({ minLength: 1 })),
	schedules: Type.Optional(Type.Union([Type.Literal("move"), Type.Literal("disable")])),
	operationId: Type.Optional(RequestIdSchema),
});
export type ThreadsArchiveRequest = Static<typeof ThreadsArchiveRequestSchema>;

const title = Type.String({ minLength: 1, maxLength: 120 });
const area = Type.String({ minLength: 1, maxLength: 2000 });
const coordinatorSettings = {
	work: chatWork,
	paths: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 500 }), { maxItems: 100 })),
	color: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 40 }), Type.Null()])),
	model: Type.Optional(ModelRefSchema),
	thinkingLevel: Type.Optional(Type.Union([ThinkingLevelSchema, Type.Null()])),
};

export const ThreadsCreateRequestSchema = Type.Object({
	type: Type.Literal("threads.create"), id: RequestIdSchema, projectId: ProjectIdSchema,
	title, area, ...coordinatorSettings, operationId: Type.Optional(RequestIdSchema),
	taskIds: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
});
export type ThreadsCreateRequest = Static<typeof ThreadsCreateRequestSchema>;

export const ThreadsUpdateRequestSchema = Type.Object({
	type: Type.Literal("threads.update"), id: RequestIdSchema, projectId: ProjectIdSchema,
	threadId: Type.String({ minLength: 1 }), title: Type.Optional(title), area: Type.Optional(area),
	promote: Type.Optional(Type.Boolean({ description: "Keep a job as a coordinator. Requires an area." })),
	workerModel: Type.Optional(Type.Union([WorkerModelSchema, Type.Null()], { description: "Null restores the project worker defaults for this thread." })),
	...coordinatorSettings, operationId: Type.Optional(RequestIdSchema), order: Type.Optional(Type.Integer({ minimum: 0 })),
});
export type ThreadsUpdateRequest = Static<typeof ThreadsUpdateRequestSchema>;

export const ThreadsHoldRequestSchema = Type.Object({
	type: Type.Literal("threads.hold"), id: RequestIdSchema, projectId: ProjectIdSchema,
	threadId: Type.String({ minLength: 1 }), held: Type.Boolean(), operationId: Type.Optional(RequestIdSchema),
});
export type ThreadsHoldRequest = Static<typeof ThreadsHoldRequestSchema>;

// --- responses ---------------------------------------------------------------------------------------------------

export const LandingTurnHolderSchema = Type.Object({
	coordinatorId: Type.String(), taskId: Type.Optional(Type.String()), note: Type.Optional(Type.String()), takenAt: Type.String(),
});
export type LandingTurnHolder = Static<typeof LandingTurnHolderSchema>;

export const LandingTurnWaiterSchema = Type.Object({
	coordinatorId: Type.String(), taskId: Type.Optional(Type.String()), askedAt: Type.String(),
});
export type LandingTurnWaiter = Static<typeof LandingTurnWaiterSchema>;

export const LandingTurnSchema = Type.Object({
	holder: Type.Optional(LandingTurnHolderSchema), queue: Type.Array(LandingTurnWaiterSchema),
});
export type LandingTurn = Static<typeof LandingTurnSchema>;

export const ThreadsListResponseSchema = Type.Object({
	type: Type.Literal("threads.list"),
	id: RequestIdSchema,
	threads: Type.Array(ThreadSummarySchema),
	landingTurn: Type.Optional(LandingTurnSchema),
});
export type ThreadsListResponse = Static<typeof ThreadsListResponseSchema>;

export const ThreadsStopResponseSchema = Type.Object({
	type: Type.Literal("threads.stop"),
	id: RequestIdSchema,
	thread: ThreadSummarySchema,
});
export type ThreadsStopResponse = Static<typeof ThreadsStopResponseSchema>;

export const ThreadsArchiveResponseSchema = Type.Object({
	type: Type.Literal("threads.archive"),
	id: RequestIdSchema,
	thread: ThreadSummarySchema,
});
export type ThreadsArchiveResponse = Static<typeof ThreadsArchiveResponseSchema>;

export const ThreadsCreateResponseSchema = Type.Object({
	type: Type.Literal("threads.create"), id: RequestIdSchema, thread: ThreadSummarySchema,
});
export type ThreadsCreateResponse = Static<typeof ThreadsCreateResponseSchema>;

export const ThreadsUpdateResponseSchema = Type.Object({
	type: Type.Literal("threads.update"), id: RequestIdSchema, thread: ThreadSummarySchema,
});
export type ThreadsUpdateResponse = Static<typeof ThreadsUpdateResponseSchema>;

export const ThreadsHoldResponseSchema = Type.Object({
	type: Type.Literal("threads.hold"), id: RequestIdSchema, thread: ThreadSummarySchema,
});
export type ThreadsHoldResponse = Static<typeof ThreadsHoldResponseSchema>;

// --- server events -----------------------------------------------------------------------------------------------

/** The project's threads without archived ones, pushed to every connection whenever any changes. */
export const ThreadsStateEventSchema = Type.Object({
	type: Type.Literal("threads.state"),
	projectId: ProjectIdSchema,
	threads: Type.Array(ThreadSummarySchema),
	landingTurn: Type.Optional(LandingTurnSchema),
});
export type ThreadsStateEvent = Static<typeof ThreadsStateEventSchema>;

/** First match wins: terminal status, failure, question, live work, then pause. */
export function threadState(t: Pick<ThreadSummary, "status" | "openQuestions" | "runningWorkers">): ThreadState {
 if (t.status === "done") return "finished";
 if (t.status === "stopped") return "stopped";
 if (t.status === "failed") return "failed";
 if (t.openQuestions > 0) return "needs_you";
 if (t.status === "running" || t.runningWorkers > 0) return "working";
 return "paused";
}

/** Counts only unarchived background jobs; a failure also needs the user. */
export function backgroundJobCounts(threads: readonly ThreadSummary[], _now?: number): { needsYou: number; working: number } {
 const counts = { needsYou: 0, working: 0 };
 for (const t of threads) {
  if (t.main || t.archived || t.kind === "coordinator") continue;
  const state = t.state ?? threadState(t);
  if (state === "needs_you" || (state === "failed" && (t.openQuestions > 0 || t.attentionFailures === undefined ||
   t.attentionFailures.some(failure => failure.kind === "job" && failure.threadId === t.id)))) counts.needsYou++;
  else if (state === "working") counts.working++;
 }
 return counts;
}

export const ThreadMessageKindSchema = Type.Union([Type.Literal("request"), Type.Literal("reply"), Type.Literal("note")]);
export type ThreadMessageKind = Static<typeof ThreadMessageKindSchema>;

export const ThreadMessageSchema = Type.Object({
	id: Type.String(),
	from: Type.String(),
	to: Type.String(),
	kind: ThreadMessageKindSchema,
	awaitReply: Type.Optional(Type.Boolean()),
	replied: Type.Optional(Type.Boolean()),
	replyId: Type.Optional(Type.String()),
	taskId: Type.Optional(Type.String()),
	firstLine: Type.String(),
	text: Type.String(),
	at: Type.String(),
});
export type ThreadMessage = Static<typeof ThreadMessageSchema>;

export const ThreadsMessagesRequestSchema = Type.Object({
	type: Type.Literal("threads.messages"),
	id: RequestIdSchema,
	projectId: ProjectIdSchema,
	before: Type.Optional(Type.String({ description: "Exclusive cursor: the message ID returned as nextBefore." })),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 300 })),
	taskId: Type.Optional(Type.String({ minLength: 1 })),
});
export type ThreadsMessagesRequest = Static<typeof ThreadsMessagesRequestSchema>;

export const ThreadsMessagesResponseSchema = Type.Object({
	type: Type.Literal("threads.messages"),
	id: RequestIdSchema,
	messages: Type.Array(ThreadMessageSchema, { description: "Newest messages first." }),
	nextBefore: Type.Optional(Type.String()),
});
export type ThreadsMessagesResponse = Static<typeof ThreadsMessagesResponseSchema>;

export const ThreadsMessageEventSchema = Type.Object({
	type: Type.Literal("threads.message"),
	projectId: ProjectIdSchema,
	message: ThreadMessageSchema,
	answeredRequest: Type.Optional(ThreadMessageSchema),
});
export type ThreadsMessageEvent = Static<typeof ThreadsMessageEventSchema>;

export const ThreadsDeletePreviewRequestSchema = Type.Object({
	type: Type.Literal("threads.deletePreview"), id: RequestIdSchema,
	projectId: ProjectIdSchema, threadId: Type.String({ minLength: 1 }),
});
export type ThreadsDeletePreviewRequest = Static<typeof ThreadsDeletePreviewRequestSchema>;

const ids = Type.Object({ count: Type.Integer(), ids: Type.Array(Type.String()) });
const taskEdge = Type.Object({ taskId: Type.String(), targetId: Type.String() });
const memoryNotes = Type.Object({ count: Type.Integer(), items: Type.Array(Type.Object({
	scope: Type.String(), fileId: Type.String(),
})) });
const chat = Type.Object({
	kind: Type.Union([Type.Literal("coordinator"), Type.Literal("job"), Type.Literal("worker")]),
	threadId: Type.String(), workerId: Type.Optional(Type.String()), conversationId: Type.Integer(),
	messageCount: Type.Integer(), queuedCount: Type.Integer(), running: Type.Boolean(),
});
export const ThreadsDeletePreviewResponseSchema = Type.Object({
	type: Type.Literal("threads.deletePreview"), id: RequestIdSchema, projectId: ProjectIdSchema, threadId: Type.String(),
	erased: Type.Object({
		chats: Type.Object({ count: Type.Integer(), items: Type.Array(chat), messageCount: Type.Integer(), queuedCount: Type.Integer(),
			jobs: Type.Integer(), workers: Type.Integer(), runningJobs: Type.Integer(), runningWorkers: Type.Integer(), runningTurn: Type.Boolean() }),
		requests: ids, parts: ids, partsOwnedByOthers: ids, openTasks: ids,
		questions: ids, decisions: ids, answers: ids, peerMessages: ids,
		artifacts: ids, artifactVersions: ids, schedules: ids, drafts: ids, draftAttachments: ids,
		attachments: Type.Object({ count: Type.Integer(), items: Type.Array(Type.Object({ conversationId: Type.Integer(), id: Type.String() })) }),
		workspaces: ids, checkouts: ids, browserProfiles: ids, alerts: ids, adminRequests: ids,
		ignoredFiles: Type.Optional(Type.Boolean({ description: "Some folders being erased are jj workspaces, so files git ignores in them go too." })),
	}),
	changed: Type.Object({
		handBack: Type.Object({ count: Type.Integer(), items: Type.Array(Type.Object({ taskId: Type.String(), requestId: Type.String(), to: Type.String() })) }),
		links: Type.Object({ count: Type.Integer(), items: Type.Array(Type.Object({ ...taskEdge.properties, kind: Type.String() })) }),
		blockers: Type.Object({ count: Type.Integer(), items: Type.Array(taskEdge) }),
		questions: ids, decisions: ids, answers: ids, artifacts: ids, waitingForReply: ids, peerChats: ids,
		landingPosition: Type.Integer({ description: "-1 absent, 0 holder, otherwise one-based queue position." }),
		requestLogRows: Type.Object({ count: Type.Integer(), ids: Type.Array(Type.Integer()) }),
		memoryCommits: ids,
	}),
	kept: Type.Object({ handedAway: ids, memoryNotes, soleWriterNotes: memoryNotes }),
});
export type ThreadsDeletePreviewResponse = Static<typeof ThreadsDeletePreviewResponseSchema>;

const deletionTarget = { projectId: ProjectIdSchema, threadId: Type.String({ minLength: 1 }), operationId: RequestIdSchema };
export const ThreadsDeleteRequestSchema = Type.Object({
	type: Type.Literal("threads.delete"), id: RequestIdSchema, ...deletionTarget,
	keepOpenTasks: Type.Optional(Type.Boolean()),
	removeSoleWriterNotes: Type.Optional(Type.Boolean()),
});
export type ThreadsDeleteRequest = Static<typeof ThreadsDeleteRequestSchema>;
export const ThreadsUndoDeleteRequestSchema = Type.Object({ type: Type.Literal("threads.undoDelete"), id: RequestIdSchema, ...deletionTarget });
export type ThreadsUndoDeleteRequest = Static<typeof ThreadsUndoDeleteRequestSchema>;
const deletionState = {
	...deletionTarget, removeSoleWriterNotes: Type.Optional(Type.Boolean()), keepOpenTasks: Type.Boolean(), deadline: Type.String(),
	status: Type.Union([Type.Literal("pending"), Type.Literal("deleting"), Type.Literal("cancelled"), Type.Literal("deleted"), Type.Literal("failed")]),
	threadIds: Type.Array(Type.String()), conversationIds: Type.Array(Type.Integer()),
	cleanupPending: Type.Optional(Type.Boolean()),
};
export const ThreadsDeletionEventSchema = Type.Object({ type: Type.Literal("threads.deletion"), ...deletionState });
export type ThreadsDeletionEvent = Static<typeof ThreadsDeletionEventSchema>;
export const ThreadsDeleteResponseSchema = Type.Object({ type: Type.Literal("threads.delete"), id: RequestIdSchema, ...deletionState });
export type ThreadsDeleteResponse = Static<typeof ThreadsDeleteResponseSchema>;
export const ThreadsUndoDeleteResponseSchema = Type.Object({ type: Type.Literal("threads.undoDelete"), id: RequestIdSchema, ...deletionState });
export type ThreadsUndoDeleteResponse = Static<typeof ThreadsUndoDeleteResponseSchema>;
