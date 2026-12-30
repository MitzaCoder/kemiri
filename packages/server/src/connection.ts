import type { ArtifactsChatPagesChangedEvent } from "@kemiri/protocol";
import type { Inspector } from "./inspector.ts";
import { messageChapter } from "./message-chapters.ts";
import { StorageCleanup } from "./storage-cleanup.ts";
import type { StorageSummary } from "@kemiri/protocol";
import { findModel } from "./models.ts";
import { reanchorTour } from "./tour-reanchor.ts";
import { cancelledFileFind } from "./file-search.ts";
import { isAbsolute } from "node:path";
import type { Overview } from "@kemiri/protocol";
import { withoutLaterBoard } from "./attention-later.ts";
import { isOwnerQuestion, withWorkerProgress } from "./answers.ts";
import type { AppSettings } from "@kemiri/protocol";
import { boardChanges } from "./board-delta.ts";
import type { NotificationsAlertEvent, NotificationsResolvedEvent, ThreadsMessageEvent } from "@kemiri/protocol";
import { changedCodePaths, listCodeSources, resolveCodeSource, revisionFiles } from "./code-sources.ts";
import { resolveCodeRoot } from "./code-root.ts";
import type { ProjectFileWrites } from "./project-file-writes.ts";
import type { ProjectFiles } from "./project-files.ts";
import { WorkingChanges } from "./working-changes.ts";
import { ProjectChanges } from "./project-changes.ts";
import { gitRepository } from "./task-changes.ts";
import type { UserSettingsStore } from "./user-settings.ts";
import { isValidTimezone } from "./local-time.ts";
import type { UserSettings } from "@kemiri/protocol";
import { MCP_PRESETS } from "@kemiri/protocol";
import { MCP_CREDENTIAL_PREFIX } from "./mcp.ts";
import { DeviceAuth, DeviceAuthError, type Identity } from "./device-auth.ts";
/**
 * One WebSocket connection: handshake, request dispatch, and the watches that push conversation views.
 */
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context";
import type { CredentialStore } from "@earendil-works/pi-ai";
import {
	ConversationBusy,
	type ConversationWatch,
	type EntryId as DurableEntryId,
	type Cursor as DurableCursor,
} from "@earendil-works/pi-durable";
import type { WatchEnd } from "@earendil-works/pi-durable";
import {
	type AuthLogin,
	type CacheWarmStretch,
	type ChordOp,
	type ClientMessage,
	type ConversationView,
	type Cursor,
	type EntryRecord,
	type ErrorCode,
	PROTOCOL_VERSION,
	type ProjectSummary,
	type Schedule,
	SERVER_NAME,
	SERVER_VERSION,
	type ServerMessage,
	type ServerStatus,
	type SubscriptionUsage,
	type WatchEndReason,
	type WorkerDefaults,
	type WorkerSummary,
	type Board,
 type NotificationPreferences,
	type BoardTask,
	type ThreadSummary,
	type LandingTurn,
	CLIENT_MESSAGE_TYPES,
	ClientMessageSchema,
	DEFAULT_DRAIN_TIMEOUT_MS,
	TERMINAL_FRAME,
	TERMINAL_MAX_INPUT_BYTES,
	draftThreadId,
	codeContextError,
	withCodeContext,
	inputImagesError,
	splitFileMessage,
	decodeTerminalFrame,
	encodeTerminalFrame,
	terminalAckBytes,
	decodeBrowserAck,
	decodeBrowserInput,
	isBrowserFrame,
	BROWSER_FRAME,
} from "@kemiri/protocol";
import { Value } from "typebox/value";
import type { ArtifactsChangedEvent, DraftsChangedEvent } from "@kemiri/protocol";
import type { ArtifactUrlSigner } from "./artifacts.ts";
import type { DraftStore } from "./drafts.ts";
import { withTaskReference } from "./board.ts";
import { withSkillUse } from "./context.ts";
import { createDirectory, deleteDirectory, renameDirectory } from "./directory-edit.ts";
import { FolderSearch } from "./folder-search.ts";
import { completeDirectory, listDirectory } from "./directory-listing.ts";
import { ServerError, errorMessage } from "./errors.ts";
import type { OAuthLoginManager } from "./logins.ts";
import { officialAgentAccounts } from "./official-agents/auth.ts";
import { credentialBilling, requestBilling } from "./request-billing.ts";
import { subscriptionBilling } from "./subscription-terms.ts";
import { BRAVE_CREDENTIAL } from "./child-environment.ts";
import { readSubscriptionValue, valueMonth } from "./subscription-value.ts";
import { readTaskUsage } from "./task-usage.ts";
import type { UsagePause } from "@kemiri/protocol";
import type { UsagePauseGate } from "./usage-pause.ts";
import type { SubscriptionUsageService } from "./subscription-usage.ts";
import { readRecordedUsage, recordedUsageRange } from "./recorded-usage.ts";
import { readCacheStats } from "./cache-stats.ts";
import type { RequestLog } from "./request-log.ts";
import type { Notifier } from "./notifications.ts";
import { PushRelayError } from "@kemiri/protocol";
import type { ProjectManager } from "./runtime.ts";
import { QueuedInputs, describeContent, queueClock, splitTaskReference } from "./queued-inputs.ts";
import { inlineEntryImages } from "./transcript-images.ts";
import { ProviderOutageDoc, type ProviderOutage } from "./provider-outage.ts";
import { WatchWindow, resolveWindowBounds } from "./window.ts";
import { FEEDBACK_QUESTION_CHECK_PREFIX, OWNER_CHAT_ENTRY, wireEntry } from "./wire.ts";
import type { TerminalAttachment, TerminalHost } from "./terminals.ts";
import type { SharedBrowser } from "./shared-browser.ts";

import type { ReleaseUpdates } from "./release-updates.ts";

type WatchState = {
	projectId: string; conversationId: number; refreshEntries?: () => void;
	handle: ConversationWatch;
	tracker: WatchWindow;
	explicitStop: boolean;
	disposed: boolean;
	/** Pushes `conversation.context.changed` for the same conversation; absent while starting or when it failed. */
	stopContext?: () => Promise<void>;
	stopWarm?: () => void;
	stopOutage?: () => void;
};

export type ConnectionIO = {
	send(message: ServerMessage): void;
	/** One binary frame (terminal output). */
	sendBinary(bytes: Uint8Array): void;
	close(code?: number, reason?: string): void;
};

export type ClientConnectionOptions = {
	/** Counts requests and unexpected failures for the installed supervisor's probation watch. */
	health?: { request(): void; internalError(): void };
	inspector?: Inspector;
 userSettings?: UserSettingsStore;
	deviceAuth?: { store: DeviceAuth; identity: Identity | undefined; localOwner?: boolean };
	manager: ProjectManager;
	folderSearch?: FolderSearch;
	projectFiles: ProjectFiles | undefined;
	fileWrites: ProjectFileWrites;
	credentials: CredentialStore;
	logins: OAuthLoginManager;
	/** The user's devices: registration, the VAPID key, a test push, and where this connection is looking. */
	notifications: Notifier;
	/** Feature names this server implements, sent in `hello`. */
	features: readonly string[];
	/** The server's release, deploy outcome and busy state, for `server.status`. */
	serverStatus: () => Promise<ServerStatus>;
	storageSummary?: () => StorageSummary | null;
	refreshStorage?: (workspaces: string[]) => void;
	releaseUpdates?: ReleaseUpdates;
	selfUpdate?: import("./self-update.ts").SelfUpdate;
	updateHolding?: () => boolean;
	/** `server.drain`: start, extend or (0) end the drain; answers when it ends and how many tool calls execute now. */
	drain: (timeoutMs: number) => { drainingUntil: string | null; toolCalls: number };
	/** Subscription usage for `subscriptions.usage`; told when a credential is set or deleted. */
	subscriptionUsage?: SubscriptionUsageService;
	usagePause?: UsagePauseGate;
	isSubscriptionLogin?: (providerId: string) => Promise<boolean>;
	/** The request log `cache.stats` sums; without it the request fails. */
	requestLog?: RequestLog;
	/**
	 * Signs `artifacts.url` answers: validated origin in required mode, legacy routing in optional/off.
	 * Without it the `artifacts.url` request fails.
	 */
	artifactUrls?: { signer: ArtifactUrlSigner; origin: string };
	/** The backend's terminals; without it (turned off) every `terminal.*` request is unknown. */
	terminals?: TerminalHost;
	/** The shared browser; without it every `browser.*` request is unknown. */
	sharedBrowser?: SharedBrowser;
	/** Chat drafts; they need this and the `chat-drafts` feature, else every `drafts.*` request is unknown. */
	drafts?: DraftStore;
	io: ConnectionIO;
	log?: (message: string) => void;
};

function watchEndReason(kind: WatchEnd["kind"]): WatchEndReason {
	switch (kind) {
		case "aborted":
			return "cancelled";
		case "ended":
			return "session_closed";
		case "failed":
			return "session_failed";
		case "listener_error":
			return "listener_error";
		default:
			return "stopped";
	}
}

function endMessage(end: WatchEnd): string | undefined {
	if ("error" in end) return errorMessage(end.error);
	return undefined;
}

// Old web clients index their glyphs by kind without a fallback. Keep the Needs you
// group and use a known kind both for the task itself and for part progress.
function withLegacyTaskKinds(task: BoardTask): BoardTask {
	let { state, subtaskStates } = task;
	if (state?.kind === "steps_needed") state = {
		...state, kind: "review",
		...(state.sentence ? { sentence: { ...state.sentence, text: "Manual action needed" } } : {}),
	};
	if (subtaskStates?.includes("steps_needed")) subtaskStates = subtaskStates.map(kind => kind === "steps_needed" ? "review" : kind);
	return state === task.state && subtaskStates === task.subtaskStates ? task : { ...task, state, subtaskStates };
}

function withoutStatusDetails<T extends { state?: unknown }>(task: T): Omit<T, "state"> {
	const { state: _state, ...legacy } = task;
	return legacy;
}

function withBoardTaskCapabilities(message: ServerMessage, withTaskSteps: boolean, withRequestDigest: boolean, withStatusDetails: boolean, withTaskWorkers: boolean): ServerMessage {
	if (withTaskSteps && withRequestDigest && withStatusDetails && withTaskWorkers) return message;
	const projectQuestion = (question: import("@kemiri/protocol").BoardQuestion) => !withStatusDetails && question.exchanges?.some(exchange => exchange.feedbackId)
		? { ...question, exchanges: question.exchanges.map(({ feedbackId: _id, ...exchange }) => exchange) } : question;
	const projectTask = (task: BoardTask) => {
		if (!withTaskSteps) task = withLegacyTaskKinds(task);
		if (!withTaskWorkers && (task.workers || task.workerCounts)) {
			const { workers: _workers, workerCounts: _counts, ...withoutWorkers } = task;
			task = withoutWorkers;
		}
		if (!withStatusDetails && task.state && (task.state.runningWork || task.state.checkingFeedbackId)) {
			const { runningWork: _work, checkingFeedbackId: _feedback, ...state } = task.state;
			task = { ...task, state };
		}
		if (withRequestDigest || !task.partsDigest) return task;
		const { partsDigest: _digest, derivedNotDone: _notDone, ...legacy } = task;
		return legacy;
	};
	switch (message.type) {
		case "board.get":
		case "board.state":
			return { ...message, board: { ...message.board, tasks: message.board.tasks.map(projectTask), questions: message.board.questions.map(projectQuestion) } };
		case "board.question.answer":
		case "board.question.clarify":
			return { ...message, question: projectQuestion(message.question) };
		case "board.task.history":
			return withStatusDetails ? message : { ...message, snapshots: message.snapshots.map(withoutStatusDetails) };
		case "artifacts.library":
			return withStatusDetails ? message : { ...message, tasks: message.tasks.map(withoutStatusDetails) };
		case "artifacts.trail":
			return withStatusDetails ? message : { ...message, tasks: message.tasks.map(withoutStatusDetails) };
		case "board.report.stale":
		case "board.task.save":
			return { ...message, task: projectTask(message.task) };
		default:
			return message;
	}
}

type OverviewSubscription = { coordinatorId: string | null; last?: string; busy: boolean; dirty: boolean };

function overviewFingerprint({ asOf: _at, more, inFlight, ...overview }: Overview): string {
 // Tick elapsed time on the device. Unrelated board events do not republish a scope just because time passed.
 const { heldUpTodayMs: _waited, runs, ...facts } = more;
 const { workerMs: _elapsed, ...runFacts } = runs;
 const flights = inFlight.map(row => {
  if (row.left?.kind === "range") {
   const { overrunInMs: _remaining, ...left } = row.left;
   return { ...row, left };
  }
  if (row.left?.kind === "usual") {
   const { longerInMs: _remaining, ...left } = row.left;
   return { ...row, left };
  }
  return row;
 });
 return JSON.stringify({ ...overview, inFlight: flights, more: { ...facts, runs: runFacts } });
}

export class ClientConnection {
 readonly #overviewSubscriptions = new Map<string, OverviewSubscription>();
	readonly #inspector: Inspector | undefined;
 readonly #userSettings: UserSettingsStore | undefined;
	notifyUserSettings(settings: UserSettings): void {
		this.#respond({ type: "user.settings.changed", settings });
	}
	readonly #manager: ProjectManager;
	readonly #fileWrites: ProjectFileWrites;
	readonly #projectFiles: ProjectFiles | undefined;
	readonly #deviceAuth: ClientConnectionOptions["deviceAuth"];
	readonly #credentials: CredentialStore;
	readonly #logins: OAuthLoginManager;
	readonly #notifications: Notifier;
	readonly #features: readonly string[];
	readonly #folderSearch?: FolderSearch;
	#folderSearchAbort?: AbortController;
	#fileSearchAbort?: AbortController;
	readonly #releaseUpdates: ReleaseUpdates | undefined;
	readonly #selfUpdate: import("./self-update.ts").SelfUpdate | undefined;
	readonly #updateHolding: (() => boolean) | undefined;
	readonly #cleanup: StorageCleanup;
	readonly #storageSummary?: () => StorageSummary | null;
	#watchingStorage = false;
	readonly #serverStatus: () => Promise<ServerStatus>;
	readonly #drain: ClientConnectionOptions["drain"];
	readonly #subscriptionUsage: SubscriptionUsageService | undefined;
	readonly #usagePause: UsagePauseGate | undefined;
	readonly #isSubscriptionLogin: ClientConnectionOptions["isSubscriptionLogin"];
	#clientSupportsWorkerFallback = false;
	#clientSupportsCoordinatorModel = false;
	#clientSupportsUsagePause = false;
	#clientSupportsPullRequests = false;
	#clientSupportsPullDiffs = false;
	#clientSupportsPullReviewNotes = false;
	#clientSupportsPullSubmit = false;
	#stopPullRequests?: () => void;
	readonly #requestLog: RequestLog | undefined;
	readonly #artifactUrls: { signer: ArtifactUrlSigner; origin: string } | undefined;
	readonly #terminalHost: TerminalHost | undefined;
	readonly #sharedBrowser: SharedBrowser | undefined;
	/** The tabs this connection is watching, by the tab number its binary frames use. */
	readonly #browserSequences = new Map<number, { last: number }>();
	readonly #browserWatches = new Map<number, { ready: () => boolean; stop: () => void; ack: (seq: number) => void }>();
	/** The tabs this connection holds (taken over), by tab number, with the holder name the client gave. */
	#browserNavigation = false;
	readonly #browserHeld = new Map<number, string>();
	#browserSubscription: (() => void) | undefined;
	readonly #drafts: DraftStore | undefined;
	readonly #io: ConnectionIO;
	#reconnectingAfterErase = false;
	readonly #log: (message: string) => void;
	readonly #health: ClientConnectionOptions["health"];
	readonly #answerSubscriptions = new Set<string>();
	readonly #boardProjects = new Set<string>();
	readonly #workerProjects = new Set<string>();
	readonly #threadProjects = new Set<string>();
	readonly #scheduleProjects = new Set<string>();
	readonly #watches = new Map<string, WatchState>();
	/** The terminals this connection has attached, by the ID its binary frames use. */
	readonly #terminals = new Map<number, TerminalAttachment>();
	#terminalSequence = 0;
	#ready = false;
	#clientSupportsThreadMessages = false;
	#clientSupportsChatWork = false;
	#clientSupportsTaskSteps = false;
	#clientSupportsRequestAttention = false;
 #clientSupportsAttentionLater = false;
	#clientSupportsRequestDigest = false;
	#clientSupportsStatusDetails = false;
	#clientSupportsBoardDelta = false;
	#clientSupportsTaskWorkers = false;
	readonly #boardStreams = new Map<string, { board: Board; sequence: number }>();
	#clientSupportsAnswersWorkAndTasks = false;
	#clientSupportsAnswersBulkRead = false;
 #clientSupportsTaskWatcher = false;
	readonly #mcpOwner = crypto.randomUUID();
	#closed = false;
	#watchSequence = 0;
	#revoked = false;
	readonly #queuedSubmissions = new Map<string, () => Promise<unknown>>();
	readonly #closeAbort = new AbortController();

	constructor(options: ClientConnectionOptions) {
		this.#inspector = options.inspector;
  this.#userSettings = options.userSettings;
		this.#deviceAuth = options.deviceAuth;
		this.#manager = options.manager;
		this.#projectFiles = options.projectFiles;
		this.#fileWrites = options.fileWrites;
		this.#credentials = options.credentials;
		this.#logins = options.logins;
		this.#notifications = options.notifications;
		this.#features = options.features;
		this.#folderSearch = options.folderSearch;
		this.#serverStatus = options.serverStatus;
		this.#storageSummary = options.storageSummary;
		this.#releaseUpdates = options.releaseUpdates;
		this.#selfUpdate = options.selfUpdate;
		this.#updateHolding = options.updateHolding;
		this.#drain = options.drain;
		this.#subscriptionUsage = options.subscriptionUsage;
		this.#usagePause = options.usagePause;
		this.#isSubscriptionLogin = options.isSubscriptionLogin;
		this.#requestLog = options.requestLog;
		this.#artifactUrls = options.artifactUrls;
		this.#terminalHost = options.terminals;
		this.#sharedBrowser = options.features.includes("shared-browser") ? options.sharedBrowser : undefined;
		this.#drafts = options.features.includes("chat-drafts") ? options.drafts : undefined;
		this.#io = options.io;
		this.#log = options.log ?? ((message) => console.log(message));
		this.#health = options.health;
		this.#cleanup = new StorageCleanup({ manager: options.manager, signal: this.#closeAbort.signal, log: this.#log, refresh: options.refreshStorage });
	}

	get ready(): boolean {
		return this.#ready;
	}

	#clientSupportsApps = false;
	#clientSupportsInAppAlerts = false;
	#clientSupportsModelCatalogDrift = false;
	#clientSupportsRelayRecovery = false;
	#clientSupportsTranscriptImageRefs = false;
	#clientSupportsCommandMemoryAlerts = false;

	get canReceiveNotificationAlerts(): boolean {
		if (!this.#ready || this.#closed || !this.#clientSupportsInAppAlerts) return false;
		const auth = this.#deviceAuth;
		if (!auth || auth.store.mode === "off") return true;
		if (!auth.identity) return false;
		try { auth.store.check(auth.identity); return true; } catch { return false; }
	}

	acceptsAlert(kind: import("@kemiri/protocol").NotificationKind): boolean {
		return this.canReceiveNotificationAlerts && (kind !== "pull_review_requested" || this.#clientSupportsPullRequests) &&
			(kind !== "relay_recovery" || this.#clientSupportsRelayRecovery) &&
			(kind !== "model_catalog_drift" || this.#clientSupportsModelCatalogDrift) &&
			(kind !== "memory_shortage" || this.#clientSupportsCommandMemoryAlerts);
	}

	notifyAlert(event: NotificationsAlertEvent | NotificationsResolvedEvent): void {
		if (this.canReceiveNotificationAlerts) this.#respond(event);
	}

	#adminUpdates = false;
 notifyAdmin(request: import("@kemiri/protocol").AdminRequest): void {
  if (this.#ready && !this.#closed && this.#adminUpdates && this.#deviceAuth?.identity && this.#deviceAuth.store.mode === "required") this.#respond({ type:"admin.changed", request });
 }
 notifyApps(projectId: string): void {
		if (this.#clientSupportsApps) this.#respond({ type: "apps.changed", projectId });
	}

	notifyAppSettings(settings: AppSettings): void {
		if (this.#clientSupportsApps) this.#respond({ type: "apps.settings.changed", settings });
	}

	notifySkills(projectId: string): void {
		this.#respond({ type: "skills.project.changed", projectId });
	}

	/** Push a project state change to this connection. */
	notifyProject(summary: ProjectSummary): void {
		this.#respond({ type: "project.state", project: summary });
	}

	/** Whether this connection is subscribed to schedule pushes for a project. */
	watchesSchedules(projectId: string): boolean {
		return !this.#closed && this.#scheduleProjects.has(projectId);
	}

	/** Push a project's whole worker list when it changes, only to connections watching that project's workers. */
	notifyWorkers(projectId: string, workers: WorkerSummary[], defaults: WorkerDefaults): void {
		if (!this.#workerProjects.has(projectId)) return;
		this.#respond({ type: "workers.state", projectId, workers, defaults });
	}

	/** Invalidate the catalogue only for connections that opened it with live updates. */
	notifyAnswer(projectId: string, answerId: string, deleted?: true): void {
		if (this.#answerSubscriptions.has(projectId)) this.#respond({ type: "answers.changed", projectId, answerId, ...(deleted ? { deleted } : {}) });
	}

	watchesBoard(projectId: string): boolean { return !this.#closed && this.#boardProjects.has(projectId); }

	/** Push a project's board (without archived tasks) when it changes, only to connections watching that project's board. */
	notifyBoard(projectId: string, board: Board, legacyBoard: Board, beforeLater = board, liveOnly = false, workersOnly = false): void {
		// To a client that cannot read worker facts nothing changed; an old one would get the whole board again.
		if (this.#boardProjects.has(projectId) && (!workersOnly || this.#clientSupportsTaskWorkers)) {
			this.#respond({ type: "board.state", projectId, board: this.#clientSupportsAttentionLater ? board : this.#clientSupportsRequestAttention ? beforeLater : legacyBoard });
		}
		if (!liveOnly) this.notifyOverview(projectId);
	}

 /** Reuse board publications; coalesce changes that arrive while a snapshot is being built. */
 notifyOverview(projectId: string): void {
  const subscription = this.#overviewSubscriptions.get(projectId);
  if (!subscription || this.#closed) return;
  subscription.dirty = true;
  if (subscription.busy) return;
  subscription.busy = true;
  void (async () => {
   try {
    while (subscription.dirty && this.#overviewSubscriptions.get(projectId) === subscription) {
     subscription.dirty = false;
     const overview = await this.#manager.coordinatorOverview(projectId, subscription.coordinatorId, this.#clientSupportsAttentionLater);
     if (this.#overviewSubscriptions.get(projectId) !== subscription) return;
     const fingerprint = overviewFingerprint(overview);
     if (fingerprint !== subscription.last) {
      subscription.last = fingerprint;
      this.#respond(overview);
     }
    }
   } catch (error) {
    this.#log(`overview publication: ${errorMessage(error)}`);
   } finally { subscription.busy = false; }
  })();
 }

	/** Push a project's threads (without archived ones) when any changes, only to connections watching that project's threads. */
	notifyThreads(projectId: string, threads: ThreadSummary[], landingTurn: LandingTurn): void {
		if (!this.#threadProjects.has(projectId)) return;
		this.#respond({ type: "threads.state", projectId, threads: threads.map(thread => this.#threadForClient(projectId, thread)), ...(this.#features.includes("landing-turn") ? { landingTurn } : {}) });
	}

	/** Once a project is deleted, this connection holds nothing of it any more. */
	notifyProjectDeletion(event: import("@kemiri/protocol").ProjectsDeletionEvent): void {
		if (!this.#ready || this.#closed || !this.#authorized() || !this.#features.includes("project-delete")) return;
		const { projectId } = event;
		if (event.status === "deleted") {
			for (const [id, watch] of this.#watches) if (watch.projectId === projectId) {
				this.#watches.delete(id);
				void this.#disposeWatch(watch, true);
			}
			for (const projects of [this.#overviewSubscriptions, this.#answerSubscriptions, this.#boardProjects, this.#workerProjects, this.#threadProjects, this.#scheduleProjects, this.#boardStreams]) projects.delete(projectId);
		}
		this.#respond(event);
	}

	notifyDeletion(event: import("@kemiri/protocol").ThreadsDeletionEvent): void {
		if (!this.#ready || this.#closed || !this.#authorized()) return;
		if (event.status === "deleted") for (const [id, watch] of this.#watches) {
			if (watch.projectId === event.projectId && event.conversationIds.includes(watch.conversationId)) {
				this.#watches.delete(id);
				void this.#disposeWatch(watch, true);
			} else if (watch.projectId === event.projectId) watch.refreshEntries?.();
		}
		this.#respond(event);
	}

	notifyThreadMessage(event: ThreadsMessageEvent): void {
		if (this.#clientSupportsThreadMessages && this.#threadProjects.has(event.projectId)) this.#respond(event);
	}

	/** Push a project's whole schedule list when a schedule or its runs change, only to connections watching that project's schedules. */
	notifySchedules(projectId: string, schedules: Schedule[], timezone: string): void {
		if (!this.#scheduleProjects.has(projectId)) return;
		this.#respond({ type: "schedules.state", projectId, schedules, timezone });
	}

	/** Push an OAuth login change to this connection. */
	notifyMcpOAuth(flow: import("@kemiri/protocol").McpOAuthFlow): void {
		this.#respond({ type: "mcp.oauth.changed", flow });
	}
	notifyLogin(login: AuthLogin): void {
		this.#respond({ type: "credentials.login", login });
	}

	/** Push the release or deploy outcome when it changed; `busy` rides along for whoever reads it. */
	notifyServerStatus(status: ServerStatus): void {
		this.#respond({ type: "server.status.changed", status });
	}

	notifyStorageSummary(summary: StorageSummary): void {
		if (this.#watchingStorage) this.#respond({ type: "storage.summary.changed", summary });
	}

	notifyUsagePause(pauses: UsagePause[]): void {
		if (this.#clientSupportsUsagePause) this.#respond({ type: "usage-pause.changed", pauses });
	}

	/** Push every subscription's usage when a read changed its numbers. */
	notifySubscriptionsUsage(subscriptions: SubscriptionUsage[]): void {
		this.#respond({ type: "subscriptions.usage.changed", subscriptions });
	}

	/** Push that a memory scope's files changed, so clients read it again. */
	notifyMemory(scope: "global" | "project", projectId: string | null): void {
		this.#respond({ type: "memory.changed", scope, projectId });
	}

	/** Heard only for chats whose pages this connection asked for. */
	readonly #chatPagesChanged = (event: ArtifactsChatPagesChangedEvent): void => { this.#respond(event); };

	/** Push that one artifact was saved or deleted. */
	notifyArtifact(event: ArtifactsChangedEvent): void {
		this.#respond(event);
	}

	/** Push that a chat's draft changed. */
	notifyDraft(event: DraftsChangedEvent): void {
		if (this.#drafts !== undefined) this.#respond(event);
	}

	/** Handle one raw WebSocket message. Never throws. */
	async handle(raw: string | Uint8Array): Promise<void> {
		if (this.#closed) return;
		if (!this.#authorized(60_000)) return;
		// A binary frame is terminal input or an ack, or a shared-browser ack (`{` is not a frame kind, so JSON sent as bytes still parses).
		if (typeof raw !== "string" && raw.length > 0 && raw[0] !== 0x7b) {
			if (this.#authorized()) {
				if (isBrowserFrame(raw)) this.#browserFrame(raw);
				else this.#terminalFrame(raw);
			}
			return;
		}
		let parsed: unknown;
		try {
			const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
			parsed = JSON.parse(text);
		} catch {
			this.#error(undefined, "bad_request", "Message is not valid JSON");
			return;
		}

		const id = typeof (parsed as { id?: unknown }).id === "string" ? (parsed as { id: string }).id : undefined;
		const type = (parsed as { type?: unknown }).type;
		if (id !== undefined) this.#health?.request();
		if (typeof type === "string" && !CLIENT_MESSAGE_TYPES.has(type)) {
			// Usually a web app newer than this server: say so, rather than "Invalid message".
			this.#error(
				id,
				"unknown_request",
				`This server does not know "${type}"; it may be older than the app, so restart it`,
			);
			return;
		}
		if (!Value.Check(ClientMessageSchema, parsed)) {
			const first = Value.Errors(ClientMessageSchema, parsed)[0];
			this.#error(id, "bad_request", "Invalid message", first === undefined ? undefined : { path: first.instancePath });
			return;
		}

		await this.#dispatch(parsed as ClientMessage);
	}

	/** Withdraw only not-yet-placed device inputs; host agent turns already running are left alone. */
	revoke(): void {
		this.#revoked = true;
		for (const abort of this.#queuedSubmissions.values()) void abort().catch(() => undefined);
		this.#queuedSubmissions.clear();
		this.close();
	}

	/** Stop every watch; called when the socket closes. A closed connection is no longer looking at a project. */
	close(): void {
		if (this.#closed) return;
		this.#closed = true;
		this.#closeAbort.abort();
		this.#manager.chatPages.forget(this.#chatPagesChanged);
		this.#queuedSubmissions.clear();
		this.#folderSearchAbort?.abort();
		this.#fileSearchAbort?.abort();
		this.#overviewSubscriptions.clear();
		this.#answerSubscriptions.clear();
		this.#boardProjects.clear();
		this.#workerProjects.clear();
		this.#threadProjects.clear();
		this.#scheduleProjects.clear();
		this.#stopPullRequests?.();
		this.#notifications.presence.remove(this);
		const watches = [...this.#watches.values()];
		this.#watches.clear();
		for (const watch of watches) {
			watch.explicitStop = true;
			void this.#disposeWatch(watch, true);
		}
		// Detach only: the sessions and what runs in them stay.
		const terminals = [...this.#terminals.values()];
		this.#terminals.clear();
		for (const terminal of terminals) void terminal.detach().catch(() => undefined);
		for (const watch of this.#browserWatches.values()) watch.stop();
		this.#browserWatches.clear();
		// A tab this connection held goes back to the agent after a short grace, unless the client returns and takes it again.
		for (const holder of new Set(this.#browserHeld.values())) this.#sharedBrowser?.connectionLost(holder, this);
		this.#browserHeld.clear();
		this.#browserSubscription?.();
		this.#browserSubscription = undefined;
	}

	#trackProjectInterest(request: ClientMessage): () => void {
		if (!("projectId" in request) || typeof request.projectId !== "string") return () => undefined;
		const projectId = request.projectId;
		const targets: Set<string>[] = [];
		const type = request.type;
		if (type.startsWith("board.") || type === "artifacts.list" || type === "artifacts.trail" || type === "conversation.submit" || (type === "answers.list" && request.subscribe === true)) {
			targets.push(this.#boardProjects);
		}
		if (type.startsWith("workers.") || type === "conversation.submit" || (type === "answers.list" && request.subscribe === true)) {
			targets.push(this.#workerProjects);
		}
		if (type.startsWith("threads.") || type === "conversation.submit") {
			targets.push(this.#threadProjects);
		}
		if (type.startsWith("schedules.")) {
			targets.push(this.#scheduleProjects);
		}
		const added: Set<string>[] = [];
		for (const set of targets) {
			if (!set.has(projectId)) {
				set.add(projectId);
				added.push(set);
			}
		}
		return () => {
			for (const set of added) set.delete(projectId);
		};
	}

	async #dispatch(request: ClientMessage): Promise<void> {
		if (!this.#authorized(request.type === "auth.renew" ? 60_000 : 0, request.id)) return;
		if (request.type === "hello") {
			await this.#hello(request);
			return;
		}
		if (!this.#ready) {
			this.#error(request.id, "not_ready", "Send hello before any other request");
			return;
		}

		const undoInterest = this.#trackProjectInterest(request);
		try {
			if (this.#updateHolding?.() && !request.type.startsWith("auth.") && request.type !== "server.status" && request.type !== "server.drain" && !/\.(list|get|watch|page)$/.test(request.type)) throw new Error("Kemiri is restarting for an update. Try again after reconnecting.");
			if ("projectId" in request && typeof request.projectId === "string" && this.#manager.store.isGone(request.projectId)) {
				throw new ServerError("unknown_project", "This project was deleted.");
			}
			if (
				request.type.startsWith("notifications.") &&
				"deviceId" in request &&
				request.type !== "notifications.register" &&
				request.type !== "notifications.registerFcm" &&
				(this.#deviceAuth?.identity || request.deviceId.startsWith("relay:"))
			) {
				this.#notifications.checkSessionDevice(request.deviceId, this.#deviceAuth?.identity?.sessionId);
			}
			if (request.type.startsWith("admin.")) {
    const admin = this.#manager.admin, auth = this.#deviceAuth;
    if (!admin || auth?.store.mode !== "required" || !auth.identity || !this.#features.includes("admin-commands")) throw new DeviceAuthError("auth_required");
    const {id} = request, session = auth.identity.sessionId;
    switch (request.type) {
     case "admin.settings.get": return this.#respond({id,type:request.type,settings:admin.settings()});
     case "admin.settings.set": return this.#respond({id,type:request.type,settings:admin.set(request.enabled, request.project)});
     case "admin.requests.list": this.#adminUpdates=true;return this.#respond({id,type:request.type,requests:admin.list()});
     case "admin.begin": return this.#respond({id,type:request.type,...await admin.begin(request.requestId,session)});
     case "admin.deny": return this.#respond({id,type:request.type,request:admin.deny(request.requestId,request.note)});
     case "admin.stop": return this.#respond({id,type:request.type,request:await admin.stop(request.requestId)});
     case "admin.submit": return this.#respond({id,type:request.type,request:await admin.submit(request.requestId,session,request.attempt,request.sealed,request.privateOutput)});
    }
   }
   if (request.type.startsWith("auth.")) {
				const authority = this.#deviceAuth,
					identity = authority?.identity;
				if (!authority || !identity) throw new DeviceAuthError("auth_required");
				const auth = authority.store,
					sid = identity.sessionId;
				switch (request.type) {
					case "auth.renew": {
						const next = auth.authenticate(request.accessToken);
						if (next.sessionId !== sid) throw new DeviceAuthError("auth_invalid");
						identity.accessExpiresAt = next.accessExpiresAt;
						this.#respond({
							type: request.type,
							id: request.id,
							accessExpiresAt: new Date(next.accessExpiresAt).toISOString(),
						});
						return;
					}
					case "auth.devices.list":
						this.#respond({ type: request.type, id: request.id, devices: auth.devices(sid) });
						return;
					case "auth.devices.rename":
						auth.rename(request.sessionId, request.label);
						break;
					case "auth.devices.revoke":
						await auth.revoke(request.sessionId);
						break;
					case "auth.pairings.create":
						this.#respond({ type: request.type, id: request.id, ...auth.createPairing(sid, request.confirm) });
						return;
					case "auth.pairings.list":
						this.#respond({ type: request.type, id: request.id, pairings: auth.pairings(sid) });
						return;
					case "auth.pairings.cancel":
						auth.cancel(sid, request.grantId);
						break;
					case "auth.pairings.approve":
						auth.decide(sid, request.grantId, request.claimId, true);
						break;
					case "auth.pairings.deny":
						auth.decide(sid, request.grantId, request.claimId, false);
						break;
				}
				this.#respond({ type: request.type, id: request.id } as ServerMessage);
				return;
			}
			switch (request.type) {
				case "projects.list": {
					const projects = await this.#manager.list();
					this.#respond({ type: "projects.list", id: request.id, projects });
					return;
				}
				case "projects.add": {
					const project = await this.#manager.add(request.path);
					this.#respond({ type: "projects.add", id: request.id, project });
					return;
				}
				case "projects.deletePreview": {
					const deletions = this.#manager.projectDeletions;
					if (!deletions || !this.#features.includes("project-delete")) return this.#unknownRequest(request);
					this.#respond({ type: request.type, id: request.id, ...await deletions.preview(request.projectId) });
					return;
				}
				case "projects.delete":
				case "projects.undoDelete": {
					const deletions = this.#manager.projectDeletions;
					if (!deletions || !this.#features.includes("project-delete")) return this.#unknownRequest(request);
					this.#respond({ ...await deletions.request(request), type: request.type, id: request.id });
					return;
				}
				case "projects.configure": {
     if (request.taskWatcher !== undefined && !this.#clientSupportsTaskWatcher) return this.#unknownRequest(request);
					const project = await this.#manager.configure(request.projectId, {
						...(request.name === undefined ? {} : { name: request.name }),
						...(request.coordinatorModel === undefined ? {} : { coordinatorModel: request.coordinatorModel }),
						...(request.coordinatorThinkingLevel === undefined
							? {}
							: { coordinatorThinkingLevel: request.coordinatorThinkingLevel }),
						...(request.workerModels === undefined ? {} : { workerModels: request.workerModels }),
						...(request.outsideModelRunLimit === undefined ? {} : { outsideModelRunLimit: request.outsideModelRunLimit }),
						...(request.checkIns === undefined ? {} : { checkIns: request.checkIns }),
						...(request.longPromptCache === undefined ? {} : { longPromptCache: request.longPromptCache }),
						...(request.keepPromptCacheWarm === undefined ? {} : { keepPromptCacheWarm: request.keepPromptCacheWarm }),
						...(request.promptCacheWarmHours === undefined
							? {}
							: { promptCacheWarmHours: request.promptCacheWarmHours }),
						...(request.uiProof === undefined ? {} : { uiProof: request.uiProof }),
						...(request.allowFileWrites === undefined ? {} : { allowFileWrites: request.allowFileWrites }),
						...(request.blockArtifactRequests === undefined ? {} : { blockArtifactRequests: request.blockArtifactRequests }),
						...(request.integrationRef === undefined ? {} : { integrationRef: request.integrationRef }),
						...(request.deployFeed === undefined ? {} : { deployFeed: request.deployFeed }),
						...(request.reportAudit === undefined ? {} : { reportAudit: request.reportAudit }),
      ...(request.taskWatcher === undefined ? {} : { taskWatcher: request.taskWatcher }),
						...(request.links === undefined ? {} : { links: request.links }),
						...(request.archived === undefined ? {} : { archived: request.archived }),
					});
					this.#respond({ type: "projects.configure", id: request.id, project });
					return;
				}
				case "filesystem.list": {
					const listing = await listDirectory({
						...(request.path === undefined ? {} : { path: request.path }),
						...(request.showHidden === undefined ? {} : { showHidden: request.showHidden }),
						projects: await this.#projectPaths(),
					});
					this.#respond({ type: "filesystem.list", id: request.id, ...listing });
					return;
				}
				case "filesystem.search": {
					if (!this.#folderSearch || !this.#features.includes("filesystem-search")) return this.#unknownRequest(request);
					if (request.path !== undefined && !isAbsolute(request.path)) throw new ServerError("invalid_path", "Browsed folder must be an absolute path");
					this.#folderSearchAbort?.abort();
					const abort = new AbortController();
					this.#folderSearchAbort = abort;
					try {
						const projects = await this.#projectPaths();
						const { type, id, ...search } = request;
						const answer = await this.#folderSearch.search(search, projects, abort.signal);
						if (!this.#closed) this.#respond({ type, id, ...answer });
					} finally {
						if (this.#folderSearchAbort === abort) this.#folderSearchAbort = undefined;
					}
					return;
				}
				case "filesystem.complete": {
					const completion = await completeDirectory({
						input: request.input,
						...(request.showHidden === undefined ? {} : { showHidden: request.showHidden }),
						projects: await this.#projectPaths(),
					});
					this.#respond({ type: "filesystem.complete", id: request.id, ...completion });
					return;
				}
				case "filesystem.create": {
					const entry = await createDirectory(request.path, request.name, await this.#editOptions());
					this.#folderSearch?.invalidate();
					this.#respond({ type: "filesystem.create", id: request.id, entry });
					return;
				}
				case "filesystem.rename": {
					const entry = await renameDirectory(request.path, request.name, await this.#editOptions());
					this.#folderSearch?.invalidate();
					this.#respond({ type: "filesystem.rename", id: request.id, entry });
					return;
				}
				case "filesystem.delete": {
					const path = await deleteDirectory(request.path, await this.#editOptions());
					this.#folderSearch?.invalidate();
					this.#respond({ type: "filesystem.delete", id: request.id, path });
					return;
				}
				case "models.list": {
					const localServers = await this.#manager.localServers?.refresh(request.localServer);
					const catalog = await this.#manager.catalog();
					this.#respond({ type: "models.list", id: request.id, ...(localServers && { localServers }), ...catalog });
					return;
				}
    case "skills.marketplace": {
     if (!this.#features.includes("skills-marketplace")) return this.#unknownRequest(request);
     await this.#manager.store.require(request.projectId);
     const marketplaces = await this.#manager.skills.marketplaces.request(request);
     if (request.action === "approve" || request.action === "attach") {
      for (const marketplace of marketplaces) for (const projectId of marketplace.projects) {
       await this.#manager.projectSkills(projectId).catch(() => undefined);
      }
     }
     this.#respond({ type: request.type, id: request.id, marketplaces });
     return;
    }
    case "skills.project.text": {
     if (!this.#features.includes("skill-modes")) return this.#unknownRequest(request);
     await this.#manager.store.require(request.projectId);
     this.#respond({ type: request.type, id: request.id, ...(await this.#manager.projectSkillText(request.projectId, request.name)) });
     return;
    }
    case "skills.project.get": case "skills.project.set": {
     if (!this.#features.includes("project-skills")) return this.#unknownRequest(request);
     await this.#manager.store.require(request.projectId);
     if (request.type === "skills.project.set") {
      if (request.changes.some(change => change.mode !== undefined) && !this.#features.includes("skill-modes")) throw new ServerError("bad_request", "Skill modes are not enabled.");
      await this.#manager.skills.set(request.projectId, request.changes);
     }
     this.#respond({ type: request.type, id: request.id, projectId: request.projectId, skills: await this.#manager.projectSkills(request.projectId) });
     return;
    }
    case "mcp.oauth.start": case "mcp.oauth.complete": case "mcp.oauth.cancel": case "mcp.list": case "mcp.add": case "mcp.token.set": case "mcp.refresh": case "mcp.policy.set": case "mcp.remove": case "mcp.disconnect": case "mcp.project.get": case "mcp.project.set": {
     const mcp = this.#manager.mcp;
     if (!mcp || !this.#features.includes("mcp-servers")) return this.#unknownRequest(request);
     switch (request.type) {
      case "mcp.oauth.start": { await mcp.disconnect(request.serverId); const flow = await mcp.oauth.start(request.serverId, request.redirectUri, this.#deviceAuth?.identity?.sessionId ?? this.#mcpOwner, { clientId: request.clientId, clientSecret: request.clientSecret }); if (!flow.authorizationUrl) { await mcp.refresh(request.serverId); mcp.oauth.notifyStatus(request.serverId); } this.#respond({ type: request.type, id: request.id, ...flow }); break; }
      case "mcp.oauth.complete": { const serverId = await mcp.oauth.complete(request, this.#deviceAuth?.identity?.sessionId ?? this.#mcpOwner); const server = await mcp.refresh(serverId); mcp.oauth.notifyStatus(serverId); this.#respond({ type: request.type, id: request.id, server }); break; }
      case "mcp.oauth.cancel": mcp.oauth.cancel(request.flowId, this.#deviceAuth?.identity?.sessionId ?? this.#mcpOwner); this.#respond({ type: request.type, id: request.id }); break;
      case "mcp.list": this.#respond({ type: request.type, id: request.id, servers: await mcp.list(), presets: [...MCP_PRESETS] }); break;
      case "mcp.add": this.#respond({ type: request.type, id: request.id, server: await mcp.add(request) }); break;
      case "mcp.token.set": this.#respond({ type: request.type, id: request.id, server: await mcp.setToken(request.serverId, request.token) }); break;
      case "mcp.refresh": this.#respond({ type: request.type, id: request.id, server: await mcp.refresh(request.serverId) }); break;
      case "mcp.policy.set": this.#respond({ type: request.type, id: request.id, server: await mcp.setPolicy(request.serverId, request.tool, request.policy) }); break;
      case "mcp.remove": await mcp.remove(request.serverId); this.#respond({ type: request.type, id: request.id }); break;
      case "mcp.disconnect": this.#respond({ type: request.type, id: request.id, server: await mcp.disconnect(request.serverId) }); break;
      case "mcp.project.get": case "mcp.project.set": {
       await this.#manager.store.require(request.projectId);
       this.#respond({ type: request.type, id: request.id, servers: request.type === "mcp.project.set" ? await mcp.setProject(request.projectId, request.servers) : mcp.project(request.projectId) }); break;
      }
     }
     return;
    }
				case "credentials.list": {
					const credentials = await this.#credentials.list();
					this.#respond({
						type: "credentials.list",
						id: request.id,
						credentials: credentials.filter(credential => !credential.providerId.startsWith(MCP_CREDENTIAL_PREFIX)).map((credential) => ({
							providerId: credential.providerId,
							type: credential.type,
						})),
					});
					return;
				}
				case "credentials.set": {
     if (request.providerId.startsWith(MCP_CREDENTIAL_PREFIX)) throw new ServerError("bad_request", "Use MCP credential settings");
					await this.#setCredential(request.id, request.providerId, request.apiKey);
					return;
				}
				case "credentials.delete": {
     if (request.providerId.startsWith(MCP_CREDENTIAL_PREFIX)) throw new ServerError("bad_request", "Use MCP credential settings");
					await this.#deleteCredential(request.id, request.providerId);
					return;
				}
				case "credentials.logins": {
					this.#respond({ type: "credentials.logins", id: request.id, logins: this.#logins.list() });
					return;
				}
				case "credentials.loginStart": {
					const login = this.#logins.start(request.providerId);
					this.#respond({ type: "credentials.loginStart", id: request.id, login });
					return;
				}
				case "credentials.loginAnswer": {
					const login = this.#logins.answer(request.loginId, request.promptId, request.value);
					this.#respond({ type: "credentials.loginAnswer", id: request.id, login });
					return;
				}
				case "credentials.loginCancel": {
					this.#respond({
						type: "credentials.loginCancel",
						id: request.id,
						cancelled: this.#logins.cancel(request.loginId),
					});
					return;
				}
				case "notifications.registerRelay":
				case "notifications.confirmRelay":
				case "notifications.syncRelay": {
					if (!this.#features.includes("fcm-relay-v1")) return this.#unknownRequest(request);
					const sessionId = this.#deviceAuth?.identity?.sessionId;
					if (!sessionId) throw new DeviceAuthError("auth_required");
					const relay = this.#notifications.relay!;
					if (request.type === "notifications.registerRelay") {
						const { type: _type, id: _id, ...input } = request;
						const answer = await relay.register(sessionId, { ...input, preferences: this.#notificationPreferences(input.preferences) });
						this.#respond({ type: request.type, id: request.id, ...answer });
					} else if (request.type === "notifications.confirmRelay") {
						const device = await this.#notifications.confirmRelay(sessionId, request);
						this.#respond({ type: request.type, id: request.id, device });
					} else {
						const status = await relay.sync(sessionId, request.preferences ? { ...request, preferences: this.#notificationPreferences(request.preferences) } : request);
						this.#respond({ type: request.type, id: request.id, relay: status, serverTime: relay.serverTime() });
					}
					return;
				}
				case "notifications.config": {
					const sessionId = this.#deviceAuth?.identity?.sessionId;
					if (sessionId && request.relayRouteIds && this.#features.includes("fcm-relay-v1")) {
						await this.#notifications.checkRelayRoutes(sessionId, request.relayRouteIds);
					}
					this.#respond({
						type: "notifications.config",
						id: request.id,
						publicKey: this.#notifications.publicKey,
						...(this.#features.includes("fcm-relay-v1")
							? { relay: this.#notifications.relay!.status(this.#deviceAuth?.identity?.sessionId) } : {}),
						fcm: this.#notifications.fcmProjectId === null ? null : { projectId: this.#notifications.fcmProjectId },
					});
					return;
				}
				case "notifications.register": {
					const device = await this.#notifications.register({
						deviceId: request.deviceId,
						...(this.#deviceAuth?.identity ? { sessionId: this.#deviceAuth.identity.sessionId } : {}),
						label: request.label,
						backendKey: request.backendKey,
						subscription: request.subscription,
						allowLegacyRegistration: !this.#deviceAuth?.identity && this.#deviceAuth?.store.mode !== "required",
						preferences: this.#notificationPreferences(request.preferences),
					});
					this.#respond({ type: "notifications.register", id: request.id, device });
					return;
				}
				case "notifications.registerFcm": {
					const device = await this.#notifications.register({
						deviceId: request.deviceId,
						...(this.#deviceAuth?.identity ? { sessionId: this.#deviceAuth.identity.sessionId } : {}),
						label: request.label,
						backendKey: request.backendKey,
						fcmToken: request.token,
						allowLegacyRegistration: !this.#deviceAuth?.identity && this.#deviceAuth?.store.mode !== "required",
						preferences: this.#notificationPreferences(request.preferences),
					});
					this.#respond({ type: "notifications.registerFcm", id: request.id, device });
					return;
				}
				case "notifications.unregister": {
					const removed = await this.#notifications.unregister(request.deviceId);
					this.#log(`notifications: ${removed ? "forgot" : "had no"} device ${request.deviceId}`);
					this.#respond({ type: "notifications.unregister", id: request.id,
						...(request.deviceId.startsWith("relay:") && this.#notifications.relay
							? { relay: this.#notifications.relay.status(this.#deviceAuth?.identity?.sessionId) } : {}),
					});
					return;
				}
				case "notifications.device": {
					this.#respond({
						type: "notifications.device",
						id: request.id,
						device: this.#notifications.device(request.deviceId),
						...(request.deviceId.startsWith("relay:") && this.#notifications.relay
							? { relay: this.#notifications.relay.status(this.#deviceAuth?.identity?.sessionId) } : {}),
					});
					return;
				}
				case "notifications.test": {
					const outcome = await this.#notifications.test(request.deviceId);
					this.#respond({
						type: "notifications.test",
						id: request.id,
						ok: outcome.ok,
						status: outcome.status,
						message: outcome.message,
					});
					return;
				}
				case "notifications.presence": {
					this.#notifications.presence.set(this, {
						deviceId: request.deviceId,
						...(this.#deviceAuth?.identity ? { sessionId: this.#deviceAuth.identity.sessionId } : {}),
						visible: request.visible,
						projectId: request.projectId,
					});
					this.#respond({ type: "notifications.presence", id: request.id });
					return;
				}
				case "notifications.interaction": {
					if (!this.#features.includes("notification-hold")) return this.#unknownRequest(request);
					if (request.readChat) {
						if (!this.#features.includes("notification-resolved-push")) return this.#unknownRequest(request);
						if (!this.canReceiveNotificationAlerts) throw new DeviceAuthError("auth_required");
						const { projectId, coordinatorId, through } = request.readChat;
						this.#notifications.readChat(projectId, coordinatorId, through);
						this.#respond({ type: "notifications.interaction", id: request.id, dropped: 0 });
						return;
					}
					this.#respond({
						type: "notifications.interaction",
						id: request.id,
						dropped: this.#notifications.interaction(this, request.onScreenProjectId),
					});
					return;
				}
				case "notifications.recent": {
					if (!this.#clientSupportsInAppAlerts) return this.#unknownRequest(request);
					if (!this.canReceiveNotificationAlerts) throw new DeviceAuthError("auth_required");
					const recent = await this.#notifications.recent(request.after);
					if (!recent) return this.#unknownRequest(request);
					this.#respond({ type: request.type, id: request.id, ...recent });
					return;
				}
				case "notifications.shown": {
					if (!this.#clientSupportsInAppAlerts) return this.#unknownRequest(request);
					if (!this.canReceiveNotificationAlerts) throw new DeviceAuthError("auth_required");
					this.#notifications.shown(request.keys);
					this.#respond({ type: request.type, id: request.id });
					return;
				}
				case "usage-pause.get":
				case "usage-pause.pause":
				case "usage-pause.resume": {
					const gate = this.#usagePause;
					if (!gate || !this.#features.includes("usage-pause")) return this.#unknownRequest(request);
					if (request.type === "usage-pause.pause") {
						if (!await this.#isSubscriptionLogin?.(request.providerLogin)) throw new ServerError("bad_request", "No subscription is signed in for that provider");
						gate.pause(request.providerLogin, "Paused by the owner.", { pausedBy: "owner" });
					} else if (request.type === "usage-pause.resume") gate.resume(request.providerLogin, "Resumed by the owner");
					this.#respond({ type: request.type, id: request.id, pauses: gate.state() });
					break;
				}
				case "subscriptions.reset": {
					if (!this.#features.includes("subscription-resets")) return this.#unknownRequest(request);
					if (!this.#subscriptionUsage) throw new ServerError("bad_request", "Subscription resets are unavailable");
					const answer = await this.#subscriptionUsage.reset(request);
					this.#respond({ type: "subscriptions.reset", id: request.id, ...answer });
					return;
				}
				case "subscriptions.usage": {
					const subscriptions =
						this.#subscriptionUsage === undefined
							? []
							: await this.#subscriptionUsage.usage({ refresh: request.refresh === true });
					this.#respond({ type: "subscriptions.usage", id: request.id, subscriptions });
					return;
				}
				case "usage.value": {
					if (!this.#features.includes("subscription-value")) return this.#unknownRequest(request);
					if (!this.#requestLog || !this.#subscriptionUsage) throw new ServerError("bad_request", "Subscription value is unavailable");
					const usage = this.#subscriptionUsage;
					await usage.usage(); // Sync plan and credential metadata without polling the providers.
					const currentBilling = new Map((await this.#credentials.list()).map(({ providerId, type }) => [providerId, credentialBilling(providerId, type)]));
					const projects = new Set((await this.#manager.store.list()).map(project => project.id));
					const answer = await readSubscriptionValue({
						store: this.#requestLog.store, month: valueMonth(request, Date.now()), currentBilling,
						billingFor: providerId => requestBilling(this.#credentials, this.#manager.models, providerId),
						label: providerId => usage.label(providerId),
						boardTasks: async projectId => projects.has(projectId) ? (await this.#manager.board(projectId, true)).tasks : [],
					});
					this.#respond({ type: "usage.value", id: request.id, ...answer });
					return;
				}
				case "usage.task": {
					if (!this.#features.includes("task-usage")) return this.#unknownRequest(request);
					if (!this.#requestLog || !this.#subscriptionUsage) throw new ServerError("bad_request", "Task usage is unavailable");
					const { projectId, taskId } = request;
					const usage = this.#subscriptionUsage;
					const answer = await readTaskUsage({
						store: this.#requestLog.store, projectId, taskId,
						tasks: (await this.#manager.board(projectId, true)).tasks,
						billingFor: providerId => requestBilling(this.#credentials, this.#manager.models, providerId),
						label: providerId => usage.label(providerId), now: Date.now(),
						threadNames: async () => new Map((await this.#manager.threads(projectId, true)).map(thread => [thread.id, thread.title])),
					});
					this.#respond({ type: "usage.task", id: request.id, ...answer });
					return;
				}
				case "subscriptions.price.set": {
					if (!this.#features.includes("subscription-value")) return this.#unknownRequest(request);
					if (!this.#requestLog || !this.#subscriptionUsage) throw new ServerError("bad_request", "Subscription value is unavailable");
					const { providerId, monthlyPrice } = request;
					await this.#subscriptionUsage.usage();
					const now = Date.now();
					const terms = this.#requestLog.store.subscriptionTerms;
					if (!subscriptionBilling(terms.at(providerId, now)?.credential_type ?? null)) {
						throw new ServerError("bad_request", "There is no subscription for this provider");
					}
					this.#respond({ type: "subscriptions.price.set", id: request.id, providerId, price: terms.setPrice(providerId, monthlyPrice, now) });
					return;
				}
				case "usage.detail": {
					if (!this.#features.includes("recorded-usage")) return this.#unknownRequest(request);
					if (!this.#requestLog) throw new ServerError("bad_request", "Recorded usage is unavailable");
					const projectNames = new Map((await this.#manager.store.list()).map(project => [project.id, project.name]));
					const usage = await readRecordedUsage(this.#requestLog.store,
						{ ...recordedUsageRange(request, Date.now()), selection: request.selection },
						projectNames, async projectId => (await this.#manager.board(projectId, true)).tasks);
					this.#respond({ type: "usage.detail", id: request.id, usage });
					return;
				}
				case "inspector": {
     const auth = this.#deviceAuth;
     if (!auth?.identity && !(auth?.localOwner && auth.store.mode === 'off')) throw new DeviceAuthError('auth_required');
     if (!this.#inspector || !this.#features.includes('inspector')) return this.#unknownRequest(request);
     this.#respond(await this.#inspector.read(request));
     return;
    }
    case "cache.stats": {
					if (this.#requestLog === undefined) {
						throw new ServerError("internal", "This backend keeps no request log");
					}
					const stats = await readCacheStats({
						store: this.#requestLog.store,
						projects: this.#manager.store,
						models: this.#manager.models,
						cacheHealth: request.cacheHealth === true && this.#features.includes("cache-health"),
						...(this.#features.includes("recorded-usage") ? {
							...(request.month === undefined ? {} : { month: request.month }),
							...(request.recorded === undefined ? {} : { recorded: request.recorded }),
							boardTasks: async (projectId: string) => (await this.#manager.board(projectId, true)).tasks,
						} : {}),
						...(request.days === undefined ? {} : { days: request.days }),
						...(request.calendarToday === undefined || !(this.#features.includes("usage-breakdown") || this.#features.includes("recorded-usage")) ? {} : { calendarToday: request.calendarToday }),
						...(request.projectId === undefined ? {} : { projectId: request.projectId }),
						...(request.utcOffsetMinutes === undefined ? {} : { utcOffsetMinutes: request.utcOffsetMinutes }),
					});
					if (!this.#features.includes("usage-breakdown")) delete stats.usage;
					this.#respond({ type: "cache.stats", id: request.id, stats });
					return;
				}
				case "pull-review.notes": {
					if (!this.#clientSupportsPullReviewNotes || !this.#manager.pullReviewNotes) return this.#unknownRequest(request);
					this.#respond({type: request.type, id: request.id, ...await this.#manager.pullReviewNotes.request(request)});
					return;
				}
				case "pull-review.posting":
				case "pull-review.draft":
				case "pull-review.save-draft":
				case "pull-review.preview":
				case "pull-review.submit":
				case "pull-review.cancel": {
					const service = this.#manager.pullReviewSubmit;
					if (!this.#clientSupportsPullSubmit || !service) return this.#unknownRequest(request);
					const auth = this.#deviceAuth;
					const authorized = () => { if (!auth || auth.store.mode === "off" || auth.localOwner) return true; if (!auth.identity) return false; try { auth.store.check(auth.identity); return true; } catch { return false; } };
					if (!authorized()) throw new DeviceAuthError("auth_required");
					if (request.type === "pull-review.posting") this.#respond({type:request.type,id:request.id,enabled:await service.posting(request.projectId,request.enabled)});
					else if (request.type === "pull-review.preview") this.#respond({type:request.type,id:request.id,preview:await service.preview(request)});
					else if (request.type === "pull-review.draft") this.#respond({type:request.type,id:request.id,state:await service.get(request)});
					else if (request.type === "pull-review.save-draft") this.#respond({type:request.type,id:request.id,state:await service.save(request)});
					else if (request.type === "pull-review.submit") this.#respond({type:request.type,id:request.id,state:await service.submit(request,auth?.identity?.sessionId ?? "local-app",authorized)});
					else this.#respond({type:request.type,id:request.id,state:await service.cancel(request)});
					return;
				}
				case "pull-review.get":
				case "pull-review.file":
				case "pull-review.viewed":
				case "pull-review.remember": {
					const reader = this.#manager.pullReview;
					if (!this.#clientSupportsPullDiffs || !reader) return this.#unknownRequest(request);
					if (request.type === "pull-review.get") this.#respond({ type: request.type, id: request.id, review: await reader.get(request.projectId, request.source.ref, "retry-error") });
					else if (request.type === "pull-review.file") this.#respond({ type: request.type, id: request.id, ...await reader.file(request) });
					else if (request.type === "pull-review.viewed") this.#respond({ type: request.type, id: request.id, viewed: await reader.setViewed(request) });
					else this.#respond({ type: request.type, id: request.id, review: await reader.remember(request) });
					return;
				}
				case "pull-requests.later": {
					const reader = this.#manager.pullRequests;
					if (!this.#clientSupportsPullRequests || !reader) return this.#unknownRequest(request);
					this.#respond({ type: request.type, id: request.id, ...await reader.setLater(request) });
					return;
				}
				case "pull-requests.list": {
					const reader = this.#manager.pullRequests;
					if (!this.#clientSupportsPullRequests || !reader) return this.#unknownRequest(request);
					const catalogue = await reader.read();
					if (!this.#closed) this.#stopPullRequests ??= reader.subscribe(catalogue => this.#respond({ type: "pull-requests.changed", catalogue }));
					this.#respond({ type: "pull-requests.list", id: request.id, catalogue });
					return;
				}
				case "refs.status": {
					const statuses = await this.#manager.refStatuses(request.projectId, request.refs);
					this.#respond({ type: "refs.status", id: request.id, statuses });
					return;
				}
				case "refs.details": {
					const details = await this.#manager.refDetails(request.projectId, request.ref);
					this.#respond({ type: "refs.details", id: request.id, details });
					return;
				}
				case "apps.log": {
					const apps = this.#manager.apps;
					if (!apps || !this.#features.includes("apps")) return this.#unknownRequest(request);
					const auth = this.#deviceAuth;
					if (!auth?.identity && !(auth?.store.mode === "off" && auth.localOwner)) throw new DeviceAuthError("auth_required");
					this.#respond({ type: request.type, id: request.id, text: await apps.readLog(request.projectId, request.appId, request.kilobytes) });
					return;
				}
				case "apps.list":
				case "apps.allow":
				case "apps.publishDetected":
				case "apps.ignoreDetected":
				case "apps.unpublish": {
					const apps = this.#manager.apps;
					if (!apps || !this.#features.includes("apps")) return this.#unknownRequest(request);
					if (request.type === "apps.list") {
						this.#respond({ type: request.type, id: request.id, ...await apps.listForOwner(request.projectId) });
					} else if (request.type === "apps.ignoreDetected") {
						await apps.ignoreDetected(request.projectId, request.port);
						this.#respond({ type: request.type, id: request.id });
					} else if (request.type === "apps.publishDetected") {
						const { runtime } = await this.#manager.open(request.projectId);
						const app = await apps.publishDetected(request.projectId, request.port, {
							kind: "coordinator", id: "main", threadId: "main", conversationId: runtime.conversation.id,
						});
						this.#respond({ type: request.type, id: request.id, app });
					} else if (request.type === "apps.unpublish") {
						this.#respond({ type: request.type, id: request.id, app: await apps.stopApp(request.projectId, request.appId, "owner") });
					} else {
						const { runtime } = await this.#manager.open(request.projectId);
						this.#respond({ type: request.type, id: request.id, app: await apps.allow(request.projectId, request.appId, runtime.activeApps) });
					}
					return;
				}
				case "apps.settings.get":
				case "apps.settings.set": {
					const apps = this.#manager.apps;
					if (!this.#userSettings || !apps || !this.#features.includes("apps")) return this.#unknownRequest(request);
					const previous = this.#userSettings.appSettings;
					if (request.type === "apps.settings.get") {
						const { status, reservationStatus } = await apps.reservedStatus();
						const tailscale = { ...status, reservedPorts: reservationStatus };
						this.#respond({ type: request.type, id: request.id, settings: this.#userSettings.appSettings, tailscale });
					} else {
						const settings = await this.#userSettings.setAppSettings(request.settings);
						if (previous.addresses.mode !== settings.addresses.mode || settings.addresses.mode === "tailscale-serve") {
							await apps.refresh(previous.addresses.mode === "tailscale-serve" && settings.addresses.mode !== "tailscale-reserved");
						}
						this.#respond({ type: request.type, id: request.id, settings });
					}
					return;
				}
				case "answers.list":
				case "answers.get":
				case "answers.update":
				case "answers.setRead":
				case "answers.delete":
				case "answers.ask":
				case "answers.turnIntoTask":
				case "answers.copyFromTask": {
					if (!this.#features.includes("answers") || (request.type === "answers.copyFromTask" && !this.#clientSupportsAnswersWorkAndTasks) ||
						(request.type === "answers.setRead" && !this.#clientSupportsAnswersBulkRead)) return this.#unknownRequest(request);
					const { runtime } = await this.#manager.open(request.projectId);
					if (!this.#authorized(0, request.id)) return;
					const answers = runtime.board.answers!;
					switch (request.type) {
						case "answers.list": {
							if (request.subscribe === true) this.#answerSubscriptions.add(request.projectId);
							if (request.subscribe === false) this.#answerSubscriptions.delete(request.projectId);
							const extended = this.#clientSupportsAnswersWorkAndTasks;
							const rows = await answers.list(request.query, extended);
							const workers = rows.some(row => row.working?.workerId) ? (await runtime.workers.list()).workers : [];
							const now = runtime.board.answerClock;
							this.#respond({ type: request.type, id: request.id, answers: extended ? rows.map(row => withWorkerProgress(row, now, workers)) : rows,
								...(extended ? { taskQuestions: await runtime.board.taskAnswerQuestions(request.query) } : {}) });
							break;
						}
						case "answers.get": {
							const answer = await answers.get(request.answerId);
							if (answer.working && !this.#clientSupportsAnswersWorkAndTasks) throw new ServerError("not_found", `Unknown answer ${answer.id}.`);
							const workers = answer.working?.workerId ? (await runtime.workers.list(answer.coordinatorId)).workers : [];
							this.#respond({ type: request.type, id: request.id, answer: withWorkerProgress(answer, runtime.board.answerClock, workers) });
							break;
						}
						case "answers.update": {
							const answer = await answers.update(request.answerId, {
								...(request.pinned === undefined ? {} : { pinned: request.pinned }), ...(request.read === undefined ? {} : { read: request.read }),
							});
							if (request.read === true) void this.#notifications.resolveAlerts(card => card.kind === "reply" &&
								card.projectId === request.projectId && card.answerId === answer.id);
							this.#respond({ type: request.type, id: request.id, answer });
							break;
						}
						case "answers.setRead": {
							const answerIds = await answers.setRead(request.answerIds, request.read);
							const found = new Set(answerIds);
							if (found.size) await this.#notifications.resolveAlerts(card => card.kind === "reply" &&
								card.projectId === request.projectId && card.answerId !== undefined && found.has(card.answerId));
							this.#respond({ type: request.type, id: request.id, answerIds });
							break;
						}
						case "answers.delete":
							await answers.delete(request.answerId);
							this.#respond({ type: request.type, id: request.id });
							break;
						case "answers.ask": {
							const answer = await answers.get(request.answerId);
							if (answer.working) throw new ServerError("bad_request", "Wait for the working answer to finish first.");
							const question = request.question ?? answer.exchanges.at(-1)?.question ?? answer.question;
							if (!question.trim()) throw new ServerError("bad_request", "Write a question first.");
							const conversation = await runtime.threads.conversation(answer.coordinatorId);
							await runtime.threads.revive(answer.coordinatorId);
							if (!this.#authorized(0, request.id)) return;
							if (this.#updateHolding?.()) throw new ServerError("bad_request", "Kemiri is restarting for an update. Try again after reconnecting.");
							const prefix = `[answer ${answer.id}] The owner ${request.question === undefined ? "asked again" : "asked a follow-up"}. File the new reply with board answer and answerId ${answer.id}.`;
							await runtime.threads.submitOwner(conversation, {
								type: "input", whenBusy: "followUp", requestId: `answer:${answer.id}:${request.requestId}`,
								entry: { kind: OWNER_CHAT_ENTRY, data: { answerId: answer.id, ownerQuestion: question } },
								content: `${prefix}\n\n${question}`,
							});
							this.#respond({ type: request.type, id: request.id, coordinatorId: answer.coordinatorId });
							break;
						}
						case "answers.copyFromTask":
							this.#respond({ type: request.type, id: request.id, answerId: await runtime.board.copyTaskToAnswers(request.taskId) });
							break;
						case "answers.turnIntoTask":
							this.#respond({ type: request.type, id: request.id, taskId: await runtime.board.turnAnswerIntoTask(request.answerId, request.title, request.description) });
							break;
					}
					return;
				}
				case "artifacts.list": {
					await this.#manager.requireProject(request.projectId);
					if (!this.#authorized()) return;
					const partIds = this.#clientSupportsRequestDigest && request.taskId !== undefined
						? await this.#manager.requestPartIds(request.projectId, request.taskId) : [];
					const evidence = await this.#manager.artifacts.listTaskEvidence(request.projectId, {
						...(request.catalogue === true ? { catalogue: true } : {}),
						...(request.artifactId === undefined ? {} : { artifactId: request.artifactId }),
						...(request.threadId === undefined ? {} : { threadId: request.threadId }),
						...(request.workerId === undefined ? {} : { workerId: request.workerId }),
						...(request.taskId === undefined ? {} : { taskId: request.taskId }),
						...(request.limit === undefined ? {} : { limit: request.limit }),
					}, partIds);
					this.#respond({ type: "artifacts.list", id: request.id, ...evidence });
					return;
				}
				case "artifacts.url": {
					await this.#manager.requireProject(request.projectId);
					if (!this.#authorized()) return;
					const artifact = await this.#manager.artifacts.require(request.projectId, request.artifactId);
					if (this.#artifactUrls === undefined) throw new ServerError("internal", "Artifact URLs are not available");
					const { path, expiresAt } = this.#artifactUrls.signer.sign(
						artifact.projectId,
						artifact.id.includes("~") ? artifact.id : `${artifact.id}~${artifact.version ?? 1}`,
						request.download === true ? "attachment" : "inline",
						this.#deviceAuth?.identity?.sessionId,
					);
					this.#respond({
						type: "artifacts.url",
						id: request.id,
						url: `${this.#artifactUrls.origin}${path}`,
						expiresAt,
					});
					return;
				}
				// Pilot.11 and older apps still browse artifacts across projects.
				case "artifacts.library": {
					if (!this.#features.includes("artifact-library")) return this.#unknownRequest(request);
					const page = await this.#manager.artifactLibrary(request);
					if (!this.#authorized()) return;
					this.#respond({ type: "artifacts.library", id: request.id, ...page });
					return;
				}
				case "artifacts.trail": {
					if (!this.#features.includes("artifact-library")) return this.#unknownRequest(request);
					const trail = await this.#manager.artifactTrail(request.projectId, request.artifactId);
					if (!this.#authorized()) return;
					this.#respond({ type: "artifacts.trail", id: request.id, ...trail });
					return;
				}
				case "artifacts.chatPages": {
					if (!this.#features.includes("chat-pages")) return this.#unknownRequest(request);
					const answer = await this.#manager.chatPages.list(request, this.#chatPagesChanged);
					if (this.#closed) this.#manager.chatPages.forget(this.#chatPagesChanged);
					if (!this.#authorized()) return;
					this.#respond({ type: "artifacts.chatPages", id: request.id, ...answer });
					return;
				}
				case "artifacts.update": {
					await this.#manager.requireProject(request.projectId);
					if (!this.#authorized()) return;
					const artifact = await this.#manager.artifacts.update(request.projectId, request.artifactId, request);
					this.#respond({ type: "artifacts.update", id: request.id, artifact });
					return;
				}
				case "artifacts.delete": {
					await this.#manager.requireProject(request.projectId);
					if (!this.#authorized()) return;
					await this.#manager.artifacts.delete(request.projectId, request.artifactId);
					this.#respond({ type: "artifacts.delete", id: request.id });
					return;
				}
				case "server.update": {
					if (!this.#selfUpdate) throw new Error("Self-update is unsupported");
					const actor = this.#deviceAuth?.identity?.sessionId;
					if (!actor) throw new DeviceAuthError("auth_required");
					const selfUpdate = await this.#selfUpdate.request(request, actor);
					this.#respond({ type: "server.update", id: request.id, selfUpdate });
					return;
				}
				case "server.updates.set": {
					if (!this.#releaseUpdates || !this.#features.includes("release-updates")) throw new Error("Release updates are unsupported");
					const updates = request.previewReport ? this.#releaseUpdates.state : await this.#releaseUpdates.set(request);
					const report = request.previewReport ? this.#releaseUpdates.previewReport() : undefined;
					this.#respond({ type: "server.updates.set", id: request.id, updates, ...(report ? { report } : {}) });
					return;
				}
				case "user.settings.get":
				case "user.settings.set": {
					if (!this.#userSettings || !this.#features.includes("user-settings")) throw new Error("User settings are unsupported");
					if (request.type === "user.settings.set" && request.coordinatorCompaction !== undefined &&
						!this.#features.includes("coordinator-compaction-settings")) throw new Error("Coordinator compaction settings are unsupported");
					if (request.type === "user.settings.set" && request.usageDrainMode !== undefined &&
						!this.#features.includes("usage-drain")) throw new Error("Fast usage drain settings are unsupported");
					const settings = request.type === "user.settings.set"
						? await this.#userSettings.set(request) : this.#userSettings.get();
					this.#respond({ type: request.type, id: request.id, settings });
					break;
				}
				case "server.status": {
					this.#respond({ type: "server.status", id: request.id, status: await this.#serverStatus() });
					return;
				}
				case "server.drain": {
					const drained = this.#drain(request.timeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS);
					this.#respond({ type: "server.drain", id: request.id, ...drained });
					return;
				}
				case "workers.list": {
					const { workers, defaults } = await this.#manager.workers(request.projectId, request.threadId);
					this.#respond({ type: "workers.list", id: request.id, workers, defaults });
					return;
				}
				case "workers.defaults.set": {
					const defaults = await this.#manager.setWorkerDefaults(request.projectId, request.defaults);
					this.#respond({ type: "workers.defaults.set", id: request.id, defaults });
					return;
				}
				case "threads.messages": {
					if (!this.#features.includes("coordinator-messages")) return this.#unknownRequest(request);
					this.#respond({ type: "threads.messages", id: request.id, ...await this.#manager.threadMessages(request) });
					return;
				}
				case "threads.list": {
					const { threads, landingTurn } = await this.#manager.threadSnapshot(request.projectId, request.includeArchived === true);
					this.#respond({ type: "threads.list", id: request.id, threads: threads.map(thread => this.#threadForClient(request.projectId, thread)), ...(this.#features.includes("landing-turn") ? { landingTurn } : {}) });
					return;
				}
				case "threads.acknowledgeFailure": {
					await this.#manager.acknowledgeFailure(request.projectId, request.failureId);
					this.#respond({ type: "threads.acknowledgeFailure", id: request.id });
					return;
				}
				case "threads.stop": {
					const thread = await this.#manager.stopThread(request.projectId, request.threadId);
					this.#respond({ type: "threads.stop", id: request.id, thread: this.#threadForClient(request.projectId, thread) });
					return;
				}
				case "storage.cleanup.review": {
					if (!this.#features.includes("storage-cleanup")) return this.#unknownRequest(request);
					this.#respond({ type: request.type, id: request.id, ...await this.#cleanup.review(request.projectId) });
					return;
				}
				case "storage.cleanup.apply": {
					if (!this.#features.includes("storage-cleanup")) return this.#unknownRequest(request);
					this.#respond({ type: request.type, id: request.id, ...await this.#cleanup.apply(request) });
					return;
				}
				case "storage.summary": {
					if (!this.#storageSummary || !this.#features.includes("storage-summary")) return this.#unknownRequest(request);
					this.#watchingStorage = true;
					this.#respond({ type: "storage.summary", id: request.id, summary: this.#storageSummary() });
					return;
				}
				case "projects.storage": {
					const storage = await this.#manager.storage(request.projectId);
					this.#respond({ type: "projects.storage", id: request.id, ...storage });
					return;
				}
				case "projects.storage.clean": {
					const cleaned = await this.#manager.cleanStorage(request.projectId, request.itemIds);
					this.#respond({ type: "projects.storage.clean", id: request.id, ...cleaned });
					return;
				}
				case "threads.create": {
					if (request.work !== undefined && !this.#clientSupportsChatWork) return this.#unknownRequest(request);
					if (!this.#features.includes("coordinators")) return this.#unknownRequest(request);
					const { runtime } = await this.#manager.open(request.projectId);
					const thread = await runtime.threads.create(request, `owner:${request.operationId ?? crypto.randomUUID()}`);
					this.#respond({ type: request.type, id: request.id, thread: this.#threadForClient(request.projectId, thread) });
					return;
				}
				case "threads.update": {
					if (request.work !== undefined && !this.#clientSupportsChatWork) return this.#unknownRequest(request);
					if (!this.#features.includes("coordinators") || (request.promote && !this.#features.includes("coordinator-schedules")) ||
						(request.workerModel !== undefined && !this.#features.includes("thread-model-settings"))) return this.#unknownRequest(request);
					const { runtime } = await this.#manager.open(request.projectId);
					const thread = await runtime.threads.update(request.threadId, request);
					this.#respond({ type: request.type, id: request.id, thread: this.#threadForClient(request.projectId, thread) });
					return;
				}
				case "threads.hold": {
					if (!this.#features.includes("coordinators")) return this.#unknownRequest(request);
					const { runtime } = await this.#manager.open(request.projectId);
					const thread = await runtime.threads.hold(request.threadId, request.held, request.operationId ?? crypto.randomUUID());
					this.#respond({ type: request.type, id: request.id, thread: this.#threadForClient(request.projectId, thread) });
					return;
				}
				case "threads.delete":
				case "threads.undoDelete": {
					if (!this.#features.includes("coordinators")) return this.#unknownRequest(request);
					const state = await this.#manager.deletions.request(request);
					this.#respond({ ...state, type: request.type, id: request.id });
					return;
				}
				case "threads.deletePreview": {
					if (!this.#features.includes("coordinators")) return this.#unknownRequest(request);
					const preview = await this.#manager.deletePreview(request.projectId, request.threadId, this.#drafts);
					this.#respond({ type: request.type, id: request.id, ...preview });
					return;
				}
				case "threads.archive": {
					const thread = await this.#manager.archiveThread(request.projectId, request.threadId, request.archived, this.#features.includes("coordinators") ? request.moveTasksTo : undefined, request.operationId, this.#features.includes("coordinator-schedules") ? request.schedules : undefined);
					this.#respond({ type: "threads.archive", id: request.id, thread: this.#threadForClient(request.projectId, thread) });
					return;
				}
    case "overview.get": {
     if (!this.#features.includes("coordinator-overview")) return this.#unknownRequest(request);
     const { projectId, coordinatorId } = request;
     const subscription: OverviewSubscription = { coordinatorId, busy: true, dirty: false };
     if (request.subscribe === true) this.#overviewSubscriptions.set(projectId, subscription);
     else if (request.subscribe === false) this.#overviewSubscriptions.delete(projectId);
     try {
      const overview = await this.#manager.coordinatorOverview(projectId, coordinatorId, this.#clientSupportsAttentionLater);
      subscription.last = overviewFingerprint(overview);
      this.#respond({ ...overview, id: request.id });
     } catch (error) {
      if (this.#overviewSubscriptions.get(projectId) === subscription) this.#overviewSubscriptions.delete(projectId);
      throw error;
     } finally { subscription.busy = false; }
     if (subscription.dirty && this.#overviewSubscriptions.get(projectId) === subscription) this.notifyOverview(projectId);
     return;
    }

				case "board.later.set": {
     if (!this.#clientSupportsAttentionLater) return this.#unknownRequest(request);
     const project = await this.#manager.requireProject(request.projectId);
     if (project.archived) throw new ServerError("bad_request", "An archived project cannot change Later.");
     const { runtime } = await this.#manager.open(project.id);
     const result = await runtime.board.setLater(request);
     this.#respond({ type: request.type, id: request.id, ...result });
     return;
    }
				case "board.get": {
					const live = this.#clientSupportsBoardDelta && request.includeArchived !== true;
					const before = this.#boardStreams.get(request.projectId);
					const board = await this.#manager.board(request.projectId, request.includeArchived === true, this.#clientSupportsRequestAttention, this.#clientSupportsAttentionLater);
					const latest = this.#boardStreams.get(request.projectId);
					this.#respond({ type: "board.get", id: request.id,
						// A push sent during the read is already ordered ahead of the response.
						board: live && latest && latest !== before ? latest.board : board,
						...(live ? { stream: { projectId: request.projectId, sequence: (latest?.sequence ?? 0) + 1 } } : {}),
					});
					return;
				}
				case "board.report.stale": {
					if (!this.#features.includes("task-freshness")) return this.#unknownRequest(request);
					const task = await this.#manager.markBoardReportStale(request.projectId, { taskId: request.taskId, sections: request.sections, reason: request.reason }, this.#clientSupportsRequestAttention, this.#clientSupportsAttentionLater);
					this.#respond({ type: "board.report.stale", id: request.id, task });
					return;
				}
    case "board.live.mark_wrong": {
     if (!this.#clientSupportsTaskWatcher) return this.#unknownRequest(request);
     const { runtime } = await this.#manager.open(request.projectId);
     await runtime.board.markLiveLineWrong(request.taskId, request.lineId, this.#deviceAuth?.identity?.sessionId ?? "owner");
     this.#respond({ type: request.type, id: request.id });
     return;
    }
				case "board.task.history": {
					const snapshots = await this.#manager.boardTaskHistory(request.projectId, request.taskId);
					this.#respond({ type: "board.task.history", id: request.id, taskId: request.taskId, snapshots });
					return;
				}
				case "files.write": {
					if (!this.#features.includes("project-files-write")) return this.#unknownRequest(request);
					const project = await this.#manager.store.require(request.projectId);
					const disconnected = new ServerError("auth_revoked", "File save cancelled");
					const requireEnabled = async () => {
						const latest = await this.#manager.store.require(project.id);
						if (!this.#authorized(0, request.id)) throw disconnected;
						if (latest.allowFileWrites !== true) throw new ServerError("permission_denied", "Allow saving files from the app is off for this project");
						if (latest.path !== project.path || latest.archived) throw new ServerError("permission_denied", "This project is no longer available for file saves");
					};
					try {
						await requireEnabled();
						const result = await this.#fileWrites.write(project.path, request.path, request.text, request.baseHash, requireEnabled);
						this.#respond({ type: request.type, id: request.id, ...result });
					} catch (error) { if (error !== disconnected) throw error; }
					return;
				}
				case "tour.reanchor": {
					if (!this.#projectFiles || !this.#features.includes("tour-reanchor")) return this.#unknownRequest(request);
					this.#respond({ type: request.type, id: request.id, ...await reanchorTour(this.#manager, this.#projectFiles, request.projectId, request.artifactId, request.root) });
					return;
				}
				case "code.sources.list":
				case "code.sources.resolve":
				case "code.sources.changed": {
					if (!this.#features.includes("code-sources")) return this.#unknownRequest(request);
					if (request.type === "code.sources.list") {
						const catalog = await listCodeSources(this.#manager, request.projectId);
						const sources = this.#features.includes("code-source-distance") ? catalog.sources : catalog.sources.map(({ distance, ...source }) => source);
						this.#respond({ type: request.type, id: request.id, ...catalog, sources });
					} else if (request.type === "code.sources.resolve") this.#respond({ type: request.type, id: request.id, source: await resolveCodeSource(this.#manager, request.projectId, request.revision) });
					else this.#respond({ type: request.type, id: request.id, ...await changedCodePaths(this.#manager, request.projectId, request.root) });
					return;
				}
				case "files.search":
				case "files.find": {
					if (!this.#projectFiles || !this.#features.includes("project-files")) return this.#unknownRequest(request);
					if (request.type === "files.find" && !this.#features.includes("files-quick-open")) return this.#unknownRequest(request);
					const historical = request.root.kind === "revision";
					if ((historical || request.root.kind === "workspace") && !this.#features.includes("code-sources")) return this.#unknownRequest(request);
					this.#fileSearchAbort?.abort();
					const abort = new AbortController();
					this.#fileSearchAbort = abort;
					const cancelled = () => {
						if (this.#closed) return;
						if (request.type === "files.find") this.#respond({ type: request.type, id: request.id, ...cancelledFileFind() });
						else this.#respond({ type: request.type, id: request.id, paths: [] });
					};
					try {
						const files = historical ? await revisionFiles(this.#manager, request.projectId, abort.signal) : this.#projectFiles;
						const root = request.root.kind === "revision" ? request.root.commit : await resolveCodeRoot(this.#manager, request.projectId, request.root, abort.signal);
						if (abort.signal.aborted) return cancelled();
						if (request.type === "files.find") {
							const answer = await files.find(root, request.query, { showHidden: request.showHidden, recentPaths: request.recentPaths, suffixPath: request.suffixPath, signal: abort.signal });
							if (abort.signal.aborted) return cancelled();
							this.#respond({ type: request.type, id: request.id, ...answer });
						} else {
							const answer = await files.search(root, request.query, abort.signal);
							if (abort.signal.aborted) return cancelled();
							this.#respond({ type: request.type, id: request.id, ...answer });
						}
					} catch (error) {
						if (abort.signal.aborted) return cancelled();
						throw error;
					} finally {
						if (this.#fileSearchAbort === abort) this.#fileSearchAbort = undefined;
					}
					return;
				}
				case "files.list":
				case "files.read": {
					if (!this.#projectFiles || !this.#features.includes("project-files")) return this.#unknownRequest(request);
					const historical = request.root.kind === "revision";
					if ((historical || request.root.kind === "workspace") && !this.#features.includes("code-sources")) return this.#unknownRequest(request);
					const files = historical ? await revisionFiles(this.#manager, request.projectId) : this.#projectFiles;
					const root = request.root.kind === "revision" ? request.root.commit : await resolveCodeRoot(this.#manager, request.projectId, request.root);
					if (request.type === "files.list") this.#respond({ type: request.type, id: request.id, ...await files.list(root, request.path, request.showHidden) });
					else this.#respond({ type: request.type, id: request.id, ...await files.read(root, request.path, request.reveal) });
					return;
				}
				case "changes.tasks": {
					if (!this.#features.includes("task-review-files")) return this.#unknownRequest(request);
					const project = await this.#manager.store.require(request.projectId);
					const repo = await gitRepository(project.path, true);
					const { runtime } = await this.#manager.open(request.projectId);
					const ledger = repo ? await runtime.taskChanges.changeSetLedger(repo) : undefined;
					this.#respond({ type: request.type, id: request.id, taskIds: [...new Set(ledger?.changes.map(change => change.taskId) ?? [])] });
					return;
				}
				case "changes.list":
				case "changes.file": {
					if (!this.#features.includes("project-changes")) return this.#unknownRequest(request);
					if (request.changeSet && (!this.#features.includes("task-change-sets") || request.source.kind !== "task")) return this.#unknownRequest(request);
					if ((request.versions || request.commitHash) && !request.changeSet) throw new ServerError("bad_request", "Version and per-commit selections require a task change set");
					if (request.type === "changes.list" && (request.versions || request.commitHash) && !this.#features.includes("task-review-files")) return this.#unknownRequest(request);
					if (request.source.kind === "working") {
						if (!this.#features.includes("project-changes-working")) return this.#unknownRequest(request);
						if (request.source.root.kind === "workspace" && !this.#features.includes("code-sources")) return this.#unknownRequest(request);
						const root = await resolveCodeRoot(this.#manager, request.projectId, request.source.root);
						const changes = new WorkingChanges(root);
						if (request.type === "changes.list") this.#respond({ type: request.type, id: request.id, ...await changes.list() });
						else this.#respond({ type: request.type, id: request.id, ...await changes.file(request.path, request.reveal) });
						return;
					}
					const project = await this.#manager.store.require(request.projectId);
					const changes = new ProjectChanges(project.path, project.integrationRef, async (gitStore, taskId) => {
						const { runtime } = await this.#manager.open(project.id);
						await runtime.board.requireTask(taskId);
						const partIds = this.#clientSupportsRequestDigest ? await this.#manager.requestPartIds(project.id, taskId) : [];
						return runtime.taskChanges.attributedCommits(gitStore, taskId, partIds);
					}, async (gitStore, taskId) => {
						const { runtime } = await this.#manager.open(project.id);
						await runtime.board.requireTask(taskId);
						const partIds = await this.#manager.requestPartIds(project.id, taskId);
						return { ledger: await runtime.taskChanges.changeSetLedger(gitStore), partIds };
					});
					if (request.type === "changes.list") this.#respond({ type: request.type, id: request.id, ...await changes.list(request.source, request.changeSet, request.versions, request.commitHash) });
					else this.#respond({ type: request.type, id: request.id, ...await changes.file(request.source, request.path, request.changeSet, request.versions, request.commitHash) });
					return;
				}
				case "code-review.get":
				case "code-review.saveDraft":
				case "code-review.setViewed":
				case "code-review.submit": {
					if (!this.#features.includes("task-code-review")) return this.#unknownRequest(request);
					const { runtime } = await this.#manager.open(request.projectId);
					if (request.type === "code-review.get") {
						this.#respond({ type: request.type, id: request.id, ...await runtime.board.codeReview(request.scope) });
					} else if (request.type === "code-review.saveDraft") {
						this.#respond({ type: request.type, id: request.id, ...await runtime.board.saveReviewDraft(request.scope, request.expectedRevision, request.draft) });
					} else if (request.type === "code-review.setViewed") {
						this.#respond({ type: request.type, id: request.id, viewed: await runtime.board.setReviewViewed(request.scope, request.mark, request.viewed) });
					} else {
						const project = await this.#manager.requireProject(request.projectId);
						if (project.coordinator.model === null) throw new ServerError("no_coordinator_model", "This project has no coordinator model. Set one with projects.configure.");
						const target = await runtime.board.reviewTarget(request.scope);
						const conversation = await runtime.threads.conversation(target.threadId);
						if (!this.#authorized(0, request.id)) return;
						if (this.#updateHolding?.()) throw new Error("Kemiri is restarting for an update. Try again after reconnecting.");
						const result = await runtime.threads.submitOwnerRecorded(conversation, async tx => {
							const { response, text } = await runtime.board.admitCodeReview(tx, { scope: request.scope, draftRevision: request.draftRevision, requestId: request.requestId, owner: target.owner, threadId: target.threadId });
							return { result: response, ...(text === undefined ? {} : { draft: {
								type: "input" as const, entry: { kind: OWNER_CHAT_ENTRY, ...(runtime.board.answers ? { data: { ownerQuestion: text, taskId: target.taskId, feedbackId: response.feedback.id } } : {}) },
								content: withTaskReference(text, target.taskId, response.feedback.id), requestId: `task-code-review:${response.feedback.id}`, whenBusy: "steer" as const,
							} }) };
						});
						this.#respond({ type: request.type, id: request.id, ...result });
					}
					return;
				}
				case "board.task.timeline": {
					if (!this.#features.includes("task-links")) return this.#unknownRequest(request);
					const timeline = await this.#manager.boardTaskTimeline(
						request.projectId,
						request.taskId,
						request.kinds,
						request.grouped === true && this.#features.includes("task-timeline-groups"),
						request.delivery === true && this.#features.includes("task-delivery"),
						this.#clientSupportsRequestDigest,
					);
					this.#respond({ type: "board.task.timeline", id: request.id, taskId: request.taskId, ...timeline });
					return;
				}
				case "board.feedback.set": {
					if (!this.#features.includes("task-links")) return this.#unknownRequest(request);
					const feedback = await this.#manager.setBoardFeedback(request.projectId, {
						taskId: request.taskId,
						feedbackId: request.feedbackId,
						state: request.state,
						note: request.note,
					});
					this.#respond({ type: "board.feedback.set", id: request.id, feedback });
					return;
				}
				case "board.task.save": {
					const task = await this.#manager.saveBoardTask(request.projectId, {
						taskId: request.taskId,
						expectedRevision: request.expectedRevision,
						ownerThreadId: this.#features.includes("task-coordinator") ? request.ownerThreadId : undefined,
						task: request.task,
      openParts: request.openParts,
						note: request.note,
					}, this.#clientSupportsRequestAttention, this.#clientSupportsAttentionLater);
					this.#respond({ type: "board.task.save", id: request.id, task });
					return;
				}
				case "board.tasks.reorder": {
					await this.#manager.reorderBoardTasks(request.projectId, request.taskIds);
					this.#respond({ type: "board.tasks.reorder", id: request.id });
					return;
				}
                case "board.question.clarify": {
                    const question = await this.#manager.clarifyBoardQuestion(request.projectId, {
                        questionId: request.questionId, expectedRevision: request.expectedRevision, text: request.text,
                    });
                    this.#respond({ type: "board.question.clarify", id: request.id, question });
                    return;
                }
				case "board.question.answer": {
					const question = await this.#manager.answerBoardQuestion(request.projectId, {
						questionId: request.questionId,
						expectedRevision: request.expectedRevision,
						answer: request.answer,
					});
					this.#respond({ type: "board.question.answer", id: request.id, question });
					return;
				}
				case "schedules.list": {
					const { schedules, timezone } = await this.#manager.schedules(request.projectId);
					this.#respond({ type: "schedules.list", id: request.id, schedules, timezone });
					return;
				}
				case "schedules.save": {
					const schedule = await this.#manager.saveSchedule(request.projectId, request.schedule, request.scheduleId);
					this.#respond({ type: "schedules.save", id: request.id, schedule });
					return;
				}
				case "schedules.delete": {
					await this.#manager.deleteSchedule(request.projectId, request.scheduleId);
					this.#respond({ type: "schedules.delete", id: request.id });
					return;
				}
				case "schedules.run": {
					const run = await this.#manager.runSchedule(request.projectId, request.scheduleId);
					this.#respond({ type: "schedules.run", id: request.id, run });
					return;
				}
				case "memory.list": {
					const files = await this.#manager.listMemory(
						request.scope,
						request.projectId,
						request.includeArchived === true,
					);
					this.#respond({ type: "memory.list", id: request.id, files });
					return;
				}
				case "memory.read": {
					const file = await this.#manager.readMemory(request.scope, request.projectId, request.fileId);
					const { sections, ...legacyFile } = file;
					this.#respond({ type: "memory.read", id: request.id, file: this.#features.includes("memory-notes") ? file : legacyFile });
					return;
				}
				case "memory.section.edit": {
					if (!this.#features.includes("memory-notes")) return this.#unknownRequest(request);
					await this.#manager.editMemorySection(request);
					this.#respond({ type: "memory.section.edit", id: request.id });
					return;
				}
				case "memory.search": {
					const hits = await this.#manager.searchMemory({
						query: request.query,
						scope: request.scope,
						...(request.projectId === undefined ? {} : { projectId: request.projectId }),
						...(request.tags === undefined ? {} : { tags: request.tags }),
						...(request.includeArchived === undefined ? {} : { includeArchived: request.includeArchived }),
						limit: request.limit ?? 20,
					});
					this.#respond({ type: "memory.search", id: request.id, hits });
					return;
				}
				case "memory.history": {
					const changes = await this.#manager.memoryHistory(request.scope, request.projectId, request.limit ?? 50);
					const visible = this.#features.includes("memory-notes") ? changes : changes.map(({ coordinatorId, coordinatorTitle, ...change }) => change);
					this.#respond({ type: "memory.history", id: request.id, changes: visible });
					return;
				}
				case "memory.undo": {
					const change = await this.#manager.undoMemory(request.scope, request.projectId, request.commit);
					this.#respond({ type: "memory.undo", id: request.id, change });
					return;
				}
				case "memory.status": {
					const { status, maintenance, timezone } = await this.#manager.memoryStatus(request.scope, request.projectId);
					this.#respond({ type: "memory.status", id: request.id, status, maintenance, timezone });
					return;
				}
				case "memory.maintain": {
					await this.#manager.maintainMemory(request.scope, request.projectId);
					this.#respond({ type: "memory.maintain", id: request.id });
					return;
				}
				case "memory.settings.set": {
					const maintenance = await this.#manager.setMemorySettings(request.maintenance);
					this.#respond({ type: "memory.settings.set", id: request.id, maintenance });
					return;
				}
				case "conversation.context": {
					const context = await this.#manager.context(request.projectId, request.workerId, request.threadId);
					this.#respond({ type: "conversation.context", id: request.id, context });
					return;
				}
				case "conversation.watch": {
					await this.#watch(request);
					return;
				}
				case "conversation.unwatch": {
					await this.#unwatch(request.id, request.watchId);
					return;
				}
				case "conversation.page": {
					await this.#page(request);
					return;
				}
				case "conversation.submit": {
					const receivedAt = this.#drafts?.now() ?? 0;
					const codeAnchors = request.codeAnchors ?? [];
					if (codeAnchors.length && !this.#features.includes("code-chips")) throw new ServerError("bad_request", "Code chips are not enabled.");
					const codeError = codeContextError(codeAnchors);
					if (codeError) throw new ServerError("bad_request", codeError);
					const imagesError = inputImagesError(request.content);
					if (imagesError !== undefined) throw new ServerError("bad_request", imagesError);
					if (request.skills?.length && !this.#features.includes("skill-modes")) throw new ServerError("bad_request", "Skill modes are not enabled.");
					const project = await this.#manager.requireProject(request.projectId);
					if (!this.#authorized()) return;
					// Skills the owner named must be on command or automatic here; the agent is told where to read them.
					const pickedSkills = request.skills?.length ? await this.#manager.skillsForMessage(request.projectId, request.skills) : [];
					if (project.coordinator.model === null) {
						throw new ServerError(
							"no_coordinator_model",
							"This project has no coordinator model. Set one with projects.configure.",
							{ projectId: project.id },
						);
					}
					// A worker model picked with a message becomes the project default for new workers.
					if (request.workerModel !== undefined || request.workerThinkingLevel !== undefined) {
						await this.#manager.rememberWorkerDefaults(request.projectId, {
							...(request.workerModel === undefined ? {} : { model: request.workerModel }),
							...(request.workerThinkingLevel === undefined ? {} : { thinkingLevel: request.workerThinkingLevel }),
						});
					}
					// A message about a task names it in front of its text, so every coordinator reads which task it is about.
					const { runtime } = await this.#manager.open(request.projectId);
					let threadId = request.threadId;
					let taskId = request.taskId;
					let ownerContent = request.content;
					// Bring a typed task-question prefix through the same feedback path as the task composer.
					if (runtime.board.workAndTaskAnswersEnabled && this.#features.includes("task-links")) {
						const first = typeof ownerContent === "string" ? ownerContent : ownerContent[0]?.type === "text" ? ownerContent[0].text : "";
						const reference = splitTaskReference(first);
						if (reference.taskId && /^T[1-9]\d*$/.test(reference.taskId) && (taskId === undefined || taskId === reference.taskId) &&
							isOwnerQuestion(splitTaskReference(describeContent(ownerContent).text).text) &&
							(taskId !== undefined || (await runtime.board.sharedState()).tasks.some(task => task.id === reference.taskId))) {
							taskId = reference.taskId;
							ownerContent = typeof ownerContent === "string" ? reference.text : [{ type: "text", text: reference.text }, ...ownerContent.slice(1)];
						}
					}
					const retry = /^resend-entry-([1-9]\d*)$/.exec(request.requestId);
					if (!retry && taskId !== undefined) {
						await runtime.board.requireTask(taskId);
						const task = (await runtime.board.sharedState()).tasks.find(task => task.id === taskId);
						threadId = await runtime.board.routeCoordinator(task?.ownerThreadId);
					}
					const conversation = await runtime.threads.conversation(threadId ?? "main");
					const model = threadId && threadId !== "main" ? (await runtime.threads.record(threadId))?.model : project.coordinator.model;
					if (model && !findModel(this.#manager.models, model)) {
						throw new ServerError("unknown_model", `Model no longer available: ${model.provider}/${model.modelId}. Choose another model before sending.`);
					}
					if (!this.#authorized(0, request.id)) return;
					if (retry) {
						await this.#manager.reviveThread(request.projectId, threadId);
						if (!this.#authorized(0, request.id)) return;
						if (this.#updateHolding?.()) throw new Error("Kemiri is restarting for an update. Try again after reconnecting.");
						const submissionId = await runtime.threads.resendOwner(conversation, request.requestId, Number(retry[1]));
						this.#respond({ type: "conversation.submit", id: request.id, submissionId, status: "placed" });
						return;
					}
					const content = await this.#manager.files.message(request.projectId, conversation.id, ownerContent, request.fileIds, request.imageIds);
					if (!this.#authorized(0, request.id)) return;
					// The message becomes a feedback entry on the task, and its ID goes into the reference the coordinator reads.
					// A re-sent request ID finds its entry. Record user text/attachment names, never extracted contents or harness inputs.
					const description = describeContent(ownerContent);
					description.images += request.imageIds?.length ?? 0;
					if (taskId !== undefined && request.fileIds?.length && !description.text.trim()) {
						const names = splitFileMessage(describeContent(content).text).files.filter(file => request.fileIds!.includes(file.id)).map(file => file.name);
						description.text = `Attached files: ${names.join(', ')}`;
					}
					const recorded =
						taskId === undefined || !this.#features.includes("task-links")
							? undefined
							: await this.#manager.recordBoardFeedback(request.projectId, {
									taskId,
									...description,
									threadId: threadId ?? "main",
									requestId: request.requestId,
								});
					const feedback = recorded?.feedback;
					const pinned = withSkillUse(withCodeContext(content, codeAnchors), pickedSkills,
						pickedSkills.length > 0 && await runtime.threads.buildsItself(threadId ?? "main"));
					const referenced = taskId === undefined ? pinned : withTaskReference(pinned, taskId, feedback?.id);
					const questionChecks = recorded?.questionChecks ?? [];
					const coordinatorContent = questionChecks.length ? [
						...(typeof referenced === "string" ? [{ type: "text" as const, text: referenced }] : referenced),
						{ type: "text" as const, text: FEEDBACK_QUESTION_CHECK_PREFIX +
							questionChecks.map(question => `Check ${question.id} (r${question.revision}) asked ${question.askedAt}: ${JSON.stringify(question.text.replace(/\s+/g, " ").slice(0, 200))}`).join("\n") +
							"\nBefore marking the note handling or addressed, confirm with reply_question, revise with revisedText, or answer or withdraw with resolve_question. Reuse the existing question." },
					] : referenced;
					// The user typed into a finished or stopped background thread: it works again.
					await this.#manager.reviveThread(request.projectId, threadId);
					if (!this.#authorized(0, request.id)) return;
					if (this.#updateHolding?.()) throw new Error("Kemiri is restarting for an update. Try again after reconnecting.");
					const submission = await runtime.threads.submitOwner(conversation,
						{
							type: "input",
							entry: {
								kind: OWNER_CHAT_ENTRY,
								data: {
									requestId: request.requestId,
									ownerQuestion: describeContent(ownerContent).text,
									...(request.fileIds?.length ? { fileIds: request.fileIds } : {}),
									...(taskId === undefined ? {} : { taskId }),
									...(feedback ? { feedbackId: feedback.id } : {}),
									...(codeAnchors.length ? { codeAnchors } : {}),
								},
							},
							// Pasted images are stored as TranscriptImageRef and hydrated back to inline base64 in beforeRequest.
							content: coordinatorContent as unknown as Parameters<typeof runtime.threads.submitOwner>[1]["content"],
							requestId: request.requestId,
							...(request.whenBusy === undefined ? {} : { whenBusy: request.whenBusy }),
						},
					);
					// Whether the run took it at once or it waits for a boundary; a re-sent request ID answers the same way.
					const status = (await submission.status(BACKGROUND_CONTEXT).catch(() => undefined))?.status;
					if (status === "queued") {
						const abort = () => runtime.harness.abortSubmission(submission.id, BACKGROUND_CONTEXT, conversation.id);
						if (this.#revoked) await abort();
						else if (!this.#closed) {
							const key = String(submission.id);
							if (!this.#queuedSubmissions.has(key)) {
								this.#queuedSubmissions.set(key, abort);
								void submission
									.wait(withAbortSignal(this.#closeAbort.signal, BACKGROUND_CONTEXT))
									.catch(() => undefined)
									.finally(() => {
										if (this.#queuedSubmissions.get(key) === abort) this.#queuedSubmissions.delete(key);
									});
							}
						}
						queueClock(runtime.harness).stamp(conversation.id, submission.id);
					}
					// The message is on its way, so what was typed for it is spent, on every device. A draft written after the message
					// arrived is something typed since, and stays.
					if (request.keepDraft !== true) {
						await this.#drafts
							?.clear(request.projectId, draftThreadId(request.threadId), receivedAt)
							.catch((error: unknown) => {
								this.#log(`project ${request.projectId}: could not clear the draft: ${errorMessage(error)}`);
							});
					}
					this.#respond({
						type: "conversation.submit",
						id: request.id,
						submissionId: submission.id,
						...(status === "queued"
							? { status }
							: status === "placed" || status === "done"
								? { status: "placed" }
								: {}),
					});
					return;
				}
				case "conversation.withdraw": {
					const { conversation, runtime } = await this.#manager.conversation(request.projectId, request.threadId);
					const result = await runtime.harness.abortSubmission(
						request.submissionId as never,
						BACKGROUND_CONTEXT,
						conversation.id,
					);
					this.#queuedSubmissions.delete(String(request.submissionId));
					// A submission that is settled without an answer was withdrawn (or never ran): nothing to take back.
					const record =
						result === "settled" || result === "already_placed"
							? await (
									await runtime.harness.submission(request.submissionId as never, BACKGROUND_CONTEXT)
								)
									?.status(BACKGROUND_CONTEXT)
									.catch(() => undefined)
							: undefined;
					const outcome =
						result === "aborted"
							? "withdrawn"
							: result === "not_found" || record?.status === "unanswered"
								? "gone"
								: "already_placed";
					this.#respond({ type: "conversation.withdraw", id: request.id, outcome });
					return;
				}
				case "conversation.abort": {
					const { conversation, runtime } = await this.#manager.conversation(request.projectId, request.threadId);
					this.#manager.admin?.withdraw(request.projectId,conversation.id);
					runtime.workers.cancelWorkspaceCleanups(conversation.id);
					await conversation.abort(BACKGROUND_CONTEXT, request.background === true ? { background: true } : undefined);
					await runtime.threads.dropLandingTurn(request.threadId ?? "main");
					this.#respond({ type: "conversation.abort", id: request.id });
					return;
				}
				case "conversation.compact": {
					await this.#manager.compact(request.projectId, request.instructions, request.threadId);
					this.#respond({ type: "conversation.compact", id: request.id });
					return;
				}
				case "terminal.list": {
					const host = this.#terminalHost;
					if (host === undefined) return this.#unknownRequest(request);
					const availability = await host.availability();
					const attached = [...this.#terminals.entries()].map(([terminalId, terminal]) => ({
						terminalId,
						session: terminal.session,
						cols: terminal.cols,
						rows: terminal.rows,
					}));
					const mine = new Set(attached.map((entry) => entry.session));
					const sessions = (await host.listSessions()).map((entry) => ({
						name: entry.name,
						exited: entry.exited,
						attached: mine.has(entry.name),
						...(entry.created === undefined ? {} : { created: entry.created }),
					}));
					this.#respond({
						type: "terminal.list",
						id: request.id,
						available: availability.available,
						multiplexer: availability.multiplexer,
						...(availability.version === undefined ? {} : { version: availability.version }),
						...(availability.reason === undefined ? {} : { reason: availability.reason }),
						survivesRestart: availability.survivesRestart,
						sessions,
						attached,
						limits: host.limits,
					});
					return;
				}
				case "terminal.open": {
					const host = this.#terminalHost;
					if (host === undefined) return this.#unknownRequest(request);
					if (this.#terminals.size >= host.limits.perConnection) {
						throw new ServerError(
							"terminal_limit",
							`This connection already has ${host.limits.perConnection} terminals open; close one first`,
						);
					}
					const terminalId = ++this.#terminalSequence;
					// Startup can draw while host.open waits for readiness. Keep its output behind the open response,
					// so the client knows the terminal ID before receiving its first screen (or close event).
					let opened = false;
					const startup: (() => void)[] = [];
					const afterOpen = (send: () => void): void => {
						if (opened) send();
						else startup.push(send);
					};
					const manual = /^admin-([0-9a-f-]{36})$/.exec(request.session ?? "");
					if (manual && (!this.#manager.admin || this.#deviceAuth?.store.mode !== "required" || !this.#deviceAuth.identity))
						throw new DeviceAuthError("auth_required");
					const terminal = await host.open(
						{
							...(request.session === undefined ? {} : { session: request.session }),
							...(manual ? { manual: () => this.#manager.admin!.terminal(manual[1]!) } : {}),
							...(request.prefix === undefined ? {} : { prefix: request.prefix }),
							...(request.cwd === undefined ? {} : { cwd: request.cwd }),
							cols: request.cols,
							rows: request.rows,
						},
						{
							output: (bytes) => afterOpen(() => {
								if (this.#closed) return;
								try {
									this.#io.sendBinary(encodeTerminalFrame(TERMINAL_FRAME.output, terminalId, bytes));
								} catch (error) {
									this.#log(`terminal ${terminalId}: send failed: ${errorMessage(error)}`);
								}
							}),
							resync: () => afterOpen(() => this.#respond({ type: "terminal.resync", terminalId })),
							closed: (info) => afterOpen(() => {
								this.#terminals.delete(terminalId);
								this.#respond({ type: "terminal.closed", terminalId, ...info });
							}),
						},
					);
					if (!this.#authorized()) {
						await terminal.detach();
						return;
					}
					this.#terminals.set(terminalId, terminal);
					this.#respond({
						type: "terminal.open",
						id: request.id,
						terminalId,
						session: terminal.session,
						created: terminal.created,
						cols: terminal.cols,
						rows: terminal.rows,
					});
					opened = true;
					for (const send of startup) send();
					return;
				}
				case "terminal.resize": {
					const terminal = this.#terminalFor(request.terminalId);
					terminal.resize(request.cols, request.rows);
					this.#respond({ type: "terminal.resize", id: request.id, terminalId: request.terminalId });
					return;
				}
				case "terminal.close": {
					const terminal = this.#terminalFor(request.terminalId);
					this.#terminals.delete(request.terminalId);
					await terminal.detach();
					this.#respond({ type: "terminal.close", id: request.id, terminalId: request.terminalId });
					return;
				}
				case "terminal.kill": {
					const host = this.#terminalHost;
					if (host === undefined) return this.#unknownRequest(request);
					await host.kill(request.session);
					this.#respond({ type: "terminal.kill", id: request.id, session: request.session });
					return;
				}
				case "browser.status":
				case "browser.settings.set":
				case "browser.watch":
				case "browser.unwatch":
				case "browser.stop":
				case "browser.close":
				case "browser.site.set":
				case "browser.navigate":
				case "browser.context":
				case "browser.layout":
				case "browser.sharp":
				case "browser.takeover":
				case "browser.handback":
				case "browser.dialog":
				case "browser.standin":
				case "browser.auth":
				case "browser.upload":
				case "browser.download":
				case "browser.popup.close":
				case "browser.signedin":
				case "browser.site.clear": {
					const browser = this.#sharedBrowser;
					if (browser === undefined) return this.#unknownRequest(request);
					if (!this.#authorized(0, request.id)) return;
					await this.#browserRequest(browser, request);
					return;
				}
				case "drafts.get": {
					const drafts = this.#drafts;
					if (drafts === undefined) return this.#unknownRequest(request);
					await this.#manager.requireProject(request.projectId);
					if (!this.#authorized()) return;
					this.#respond({
						type: "drafts.get",
						id: request.id,
						drafts: await drafts.get(request.projectId, request.threadId),
					});
					return;
				}
				case "drafts.set": {
					if (request.content?.codeAnchors?.length && !this.#features.includes("code-chips")) throw new ServerError("bad_request", "Code chips are not enabled.");
					const drafts = this.#drafts;
					if (drafts === undefined) return this.#unknownRequest(request);
					await this.#manager.requireProject(request.projectId);
					if (!this.#authorized()) return;
					if (this.#manager.deletions.events().some(event => event.projectId === request.projectId && event.threadIds.includes(request.threadId))) {
						throw new ServerError("bad_request", "Coordinator deletion is pending.");
					}
					const result = await drafts.set(
						request.projectId,
						request.threadId,
						request.content,
						request.baseRevision,
						request.device,
						this,
					);
					this.#respond({ type: "drafts.set", id: request.id, applied: result.applied, draft: result.draft });
					return;
				}
				case "drafts.attachment.put": {
					const drafts = this.#drafts;
					if (drafts === undefined) return this.#unknownRequest(request);
					await this.#manager.requireProject(request.projectId);
					if (!this.#authorized()) return;
					const attachment = await drafts.putAttachment(
						request.projectId,
						request.mimeType,
						request.data,
						request.name,
					);
					this.#respond({ type: "drafts.attachment.put", id: request.id, attachment });
					return;
				}
				case "drafts.attachment.get": {
					const drafts = this.#drafts;
					if (drafts === undefined) return this.#unknownRequest(request);
					await this.#manager.requireProject(request.projectId);
					if (!this.#authorized()) return;
					const found = await drafts.getAttachment(request.projectId, request.attachmentId);
					this.#respond({ type: "drafts.attachment.get", id: request.id, ...found });
					return;
				}
				default: {
					this.#unknownRequest(request as { id?: string; type?: string });
					return;
				}
			}
		} catch (error) {
			undoInterest();
			if (error instanceof DeviceAuthError) {
				this.#error(
					request.id,
					error.code as ErrorCode,
					error.code,
					error.retryAfter ? { retryAfter: error.retryAfter } : undefined,
				);
				const authority = this.#deviceAuth;
				// An expired pairing grant (or another target device) is not this socket's expiry.
				if (
					authority?.identity &&
					error.code.startsWith("auth_") &&
					(request.type === "auth.renew" || !authority.store.active(authority.identity.sessionId))
				)
					this.#io.close(error.code === "auth_revoked" ? 4403 : 4401, error.code);
				return;
			}
			this.#fail(request.id, error);
			if (error instanceof ServerError && error.code === "project_busy") this.#reconnectAfterErase(request);
		}
	}

	/**
	 * A board, thread or other list refused while its project was being erased is not asked for again by the client. Every
	 * client, released ones included, reads all of them when it reconnects, so close this socket once the erase ends.
	 */
	#reconnectAfterErase(request: ClientMessage): void {
		if (this.#reconnectingAfterErase || !("projectId" in request) || typeof request.projectId !== "string") return;
		const erase = this.#manager.erasing(request.projectId);
		if (!erase) return;
		this.#reconnectingAfterErase = true;
		void erase.then(() => { if (!this.#closed) this.#io.close(1001, "Project is ready"); });
	}

	/** The added projects' folders, mapped to their IDs, for marking and protecting them in the folder picker. */
	async #projectPaths(): Promise<Map<string, string>> {
		const projects = await this.#manager.store.list();
		return new Map(projects.map((project) => [project.path, project.id]));
	}

	async #editOptions(): Promise<{ projects: Map<string, string>; dataDir: string }> {
		return { projects: await this.#projectPaths(), dataDir: this.#manager.store.dataDir };
	}

	#authorized(grace = 0, requestId?: string): boolean {
		const auth = this.#deviceAuth;
		if (!auth) return !this.#closed;
		try {
			if (auth.identity) auth.store.check(auth.identity, grace);
			else if (auth.store.mode === "required") throw new DeviceAuthError("auth_required");
			return !this.#closed;
		} catch (error) {
			const code = error instanceof DeviceAuthError ? error.code : "auth_invalid";
			this.#error(requestId, code as ErrorCode, code);
			if (
				code === "auth_expired" &&
				auth.identity &&
				auth.store.now() < auth.identity.accessExpiresAt + 60_000 &&
				auth.store.active(auth.identity.sessionId)
			)
				return false;
			this.close();
			this.#io.close(code === "auth_revoked" ? 4403 : 4401, code);
			return false;
		}
	}
	/** Keep the last zone an owner client reported, so agents speak times in it even from a UTC backend. */
	async #rememberClientTimezone(request: Extract<ClientMessage, { type: "hello" }>): Promise<void> {
		const zone = request.client?.timezone?.trim();
		if (zone === undefined || zone.length === 0 || !this.#userSettings || !isValidTimezone(zone)) return;
		const auth = this.#deviceAuth;
		if (auth !== undefined && auth.store.mode !== "off" && auth.identity === undefined && auth.localOwner !== true) return;
		try {
			await this.#userSettings.setReaderTimezone(zone);
		} catch (error) {
			this.#log(`Could not remember the client's time zone: ${errorMessage(error)}`);
		}
	}

	async #hello(request: Extract<ClientMessage, { type: "hello" }>): Promise<void> {
		if (this.#ready) {
			this.#error(request.id, "bad_request", "Already greeted on this connection");
			return;
		}
		if (request.protocolVersion !== PROTOCOL_VERSION) {
			this.#error(request.id, "unsupported_protocol", `This server speaks protocol version ${PROTOCOL_VERSION}`, {
				protocolVersion: PROTOCOL_VERSION,
			});
			this.#io.close(1002, "unsupported protocol version");
			return;
		}
  this.#clientSupportsTaskWatcher = this.#features.includes("task-live") && this.#features.includes("task-live-watcher") && request.client?.features?.includes("task-live-watcher") === true;
		this.#clientSupportsChatWork = this.#features.includes("chat-work") && request.client?.features?.includes("chat-work") === true;
		this.#clientSupportsThreadMessages = this.#features.includes("coordinator-messages") && request.client?.features?.includes("coordinator-messages") === true;
		this.#clientSupportsAttentionLater = this.#features.includes("attention-later") && request.client?.features?.includes("attention-later") === true;
  this.#clientSupportsRequestAttention = this.#features.includes("request-attention") && request.client?.features?.includes("request-attention") === true;
		this.#clientSupportsAnswersWorkAndTasks = this.#features.includes("answers-work-and-tasks") && request.client?.features?.includes("answers-work-and-tasks") === true;
		this.#clientSupportsAnswersBulkRead = this.#features.includes("answers-bulk-read") && request.client?.features?.includes("answers-bulk-read") === true;
		this.#clientSupportsRequestDigest = this.#features.includes("request-digest") && request.client?.features?.includes("request-digest") === true;
		this.#clientSupportsBoardDelta = this.#features.includes("board-delta") && request.client?.features?.includes("board-delta") === true;
		this.#clientSupportsTaskWorkers = this.#features.includes("task-workers") && request.client?.features?.includes("task-workers") === true;
		this.#clientSupportsStatusDetails = this.#features.includes("task-status-details") && request.client?.features?.includes("task-status-details") === true;
		this.#clientSupportsTaskSteps = this.#features.includes("task-steps") && request.client?.features?.includes("task-steps") === true;
		this.#clientSupportsApps = this.#features.includes("apps") && request.client?.features?.includes("apps") === true;
		await this.#rememberClientTimezone(request);
		this.#browserNavigation = this.#features.includes("browser-navigation") && request.client?.features?.includes("browser-navigation") === true;
		this.#clientSupportsInAppAlerts = this.#features.includes("in-app-alerts") && request.client?.features?.includes("in-app-alerts") === true;
		this.#clientSupportsRelayRecovery = request.client?.features?.includes("relay-recovery") === true;
		this.#clientSupportsModelCatalogDrift = request.client?.features?.includes("model-catalog-drift") === true;
		this.#clientSupportsTranscriptImageRefs = request.client?.features?.includes("transcript-image-refs") === true;
		this.#clientSupportsCommandMemoryAlerts = this.#features.includes("command-memory-alerts") && request.client?.features?.includes("command-memory-alerts") === true;
		this.#clientSupportsPullSubmit = this.#features.includes("pull-review-submit") && request.client?.features?.includes("pull-review-submit") === true && request.client?.features?.includes("pull-diffs") === true;
		this.#clientSupportsPullDiffs = this.#features.includes("pull-diffs") && request.client?.features?.includes("pull-diffs") === true;
		this.#clientSupportsPullReviewNotes = this.#clientSupportsPullDiffs && this.#features.includes("pull-review-notes") && request.client?.features?.includes("pull-review-notes") === true;
		this.#clientSupportsPullRequests = this.#features.includes("pull-requests") && request.client?.features?.includes("pull-requests") === true;
		this.#clientSupportsCoordinatorModel = request.client?.features?.includes("worker-coordinator-model") === true;
		this.#clientSupportsWorkerFallback = this.#features.includes("worker-model-fallback") && request.client?.features?.includes("worker-model-fallback") === true;
		this.#clientSupportsUsagePause = this.#features.includes("usage-pause") && request.client?.features?.includes("usage-pause") === true;
		this.#ready = true;
		this.#respond({
			type: "hello",
			id: request.id,
			protocolVersion: PROTOCOL_VERSION,
			server: { name: SERVER_NAME, version: SERVER_VERSION },
			features: [...this.#features],
			...(this.#deviceAuth
				? {
						backendId: this.#deviceAuth.store.backendId,
						auth: {
							mode: this.#deviceAuth.store.mode,
							sessionId: this.#deviceAuth.identity?.sessionId ?? null,
							accessExpiresAt: this.#deviceAuth.identity
								? new Date(this.#deviceAuth.identity.accessExpiresAt).toISOString()
								: null,
						},
					}
				: {}),
		});
		for (const event of this.#manager.deletions.events()) this.notifyDeletion(event);
		for (const event of this.#manager.projectDeletions?.events() ?? []) this.notifyProjectDeletion(event);
	}

	async #setCredential(id: string, providerId: string, apiKey: string): Promise<void> {
		if (providerId === BRAVE_CREDENTIAL && this.#features.includes("brave-search")) {
			const key = apiKey.trim();
			if (!/^[!-~]+$/.test(key)) throw new ServerError("bad_request", "Enter a Brave API key without spaces or control characters.");
			await this.#credentials.modify(providerId, async () => ({ type: "api_key", key }));
			this.#respond({ type: "credentials.set", id, credential: { providerId, type: "api_key" } });
			return;
		}
		const provider = this.#manager.models.getProvider(providerId);
		if (provider === undefined) {
			throw new ServerError("unknown_provider", `Unknown provider "${providerId}"`);
		}
		const key = apiKey.trim();
		if (key.length === 0) throw new ServerError("bad_request", "apiKey must not be empty");
		// A pending OAuth login would overwrite this key when it completes, so it gives way to the explicit choice.
		this.#logins.cancelProvider(providerId);
		const accounts = officialAgentAccounts.get(provider);
		if (accounts) await accounts.setApiKey(key);
		else await this.#credentials.modify(providerId, async () => ({ type: "api_key", key }));
		this.#usagePause?.credentialsChanged(providerId);
		this.#subscriptionUsage?.credentialsChanged(providerId);
		this.#respond({
			type: "credentials.set",
			id,
			credential: { providerId, type: "api_key" },
		});
	}

	async #deleteCredential(id: string, providerId: string): Promise<void> {
		this.#logins.cancelProvider(providerId);
		const provider = this.#manager.models.getProvider(providerId);
		const accounts = provider && officialAgentAccounts.get(provider);
		let existed: boolean;
		if (accounts) existed = await accounts.logout();
		else {
			existed = (await this.#credentials.list()).some(credential => credential.providerId === providerId);
			await this.#credentials.delete(providerId);
		}
		if (existed) {
			this.#usagePause?.credentialsChanged(providerId);
			this.#subscriptionUsage?.credentialsChanged(providerId);
		}
		this.#respond({ type: "credentials.delete", id, deleted: existed });
	}

	async #watch(request: Extract<ClientMessage, { type: "conversation.watch" }>): Promise<void> {
		const bounds = resolveWindowBounds(request.min, request.max);
		const { conversation, runtime } =
			request.workerId === undefined
				? await this.#manager.conversation(request.projectId, request.threadId)
				: await this.#manager.workerConversation(request.projectId, request.workerId, request.threadId);
		if (!this.#authorized()) return;
		// pi-durable windows the view itself, so the client's bounds and `from` go to the dependency; a window this side
		// could only slice a slice, and it dropped the `before` that says older history exists (T163).
		const handle = await conversation.watch(BACKGROUND_CONTEXT, {
			...(request.from === undefined ? {} : { from: request.from as DurableEntryId }),
			min: bounds.min,
			max: bounds.max,
		});
		if (!this.#authorized()) {
			await handle.stop();
			return;
		}
		const tracker = new WatchWindow();
		// A worker's conversation takes no input from the app, so it has no waiting messages to show.
		const queue = request.workerId === undefined ? new QueuedInputs(runtime.harness, conversation.id) : undefined;
		const readWarm = () =>
			request.workerId === undefined
				? this.#requestLog?.warmStretches(request.projectId, Number(conversation.id))
				: undefined;
		const readOutage = async () => (await runtime.harness.snapshot(ProviderOutageDoc, conversation.id, BACKGROUND_CONTEXT))?.outage;

		// Cache wired entries by durable entry reference; streamed token commits reuse handle.value.entries by reference
		// and skip entry wiring and image externalization completely.
		let wiredEntryCache = new WeakMap<(typeof handle.value.entries)[number], EntryRecord>();
		let cachedRawEntries: typeof handle.value.entries | undefined;
		let cachedWiredEntries: EntryRecord[] = [];
		const wireEntries = async (entries: typeof handle.value.entries): Promise<EntryRecord[]> => {
			if (entries === cachedRawEntries) return cachedWiredEntries;
			let hasUncached = false;
			for (const entry of entries) {
				if (!wiredEntryCache.has(entry)) {
					hasUncached = true;
					break;
				}
			}
			const result = !hasUncached
				? entries.map((entry) => wiredEntryCache.get(entry)!)
				: await Promise.all(
					entries.map(async (entry) => {
						const cached = wiredEntryCache.get(entry);
						if (cached !== undefined) return cached;
						const wired = await this.#entryForClient(wireEntry(entry), request.projectId);
						wiredEntryCache.set(entry, wired);
						return wired;
					}),
				);
			cachedRawEntries = entries;
			cachedWiredEntries = result;
			return result;
		};

		let warmDirty = false;
		let outageDirty = false;
		let refreshMetadata: (() => void) | undefined;
		let cachedWarm: CacheWarmStretch[] | undefined;
		let cachedOutage: ProviderOutage | undefined;

		// Attach outage and warm listeners before the initial reads so updates during initial setup are never missed,
		// and only re-query warmStretches() or ProviderOutageDoc when their own sources actually change.
		const observation = runtime.harness.observeCommits({
			advance: ({ changes }) => {
				if (changes.some(change => change.type === "document" && change.conversationId === conversation.id && change.record.kind === ProviderOutageDoc.definition.kind)) {
					outageDirty = true;
					refreshMetadata?.();
				}
			},
			end: () => undefined,
		});
		const stopWarm = request.workerId === undefined
			? this.#requestLog?.store.onWarmChange(
				(changedProjectId, changedConversationId) => {
					if (changedProjectId !== undefined && (changedProjectId !== request.projectId || changedConversationId !== Number(conversation.id))) return;
					warmDirty = true;
					refreshMetadata?.();
				},
				{ projectId: request.projectId, conversationId: Number(conversation.id) },
			)
			: undefined;

		const initial = handle.value;
		let view: ConversationView;
		try {
			cachedWarm = readWarm();
			cachedOutage = await readOutage();
			view = tracker.initial(initial, await queue?.decorate(initial), cachedWarm, cachedOutage, await wireEntries(initial.entries));
		} catch (error) {
			observation.detach();
			stopWarm?.();
			await handle.stop().catch(() => undefined);
			throw error;
		}
		if (!this.#authorized()) {
			observation.detach();
			stopWarm?.();
			await handle.stop();
			return;
		}
		const watchId = `watch-${++this.#watchSequence}`;
		const state: WatchState = {
			projectId: request.projectId, conversationId: conversation.id,
			handle,
			tracker,
			explicitStop: false,
			disposed: false,
			stopOutage: () => observation.detach(),
			...(stopWarm === undefined ? {} : { stopWarm }),
		};
		this.#watches.set(watchId, state);

		// The response carries the initial value; from here on the client only applies ops to it.
		this.#respond({ type: "conversation.watch", id: request.id, watchId, conversationId: conversation.id, view });

		// Commits to a Kemiri document don't advance pi-durable's built-in conversation view.
		// Serialize both watches and always read the newest view, so their notifications cannot reorder patches.
		let refreshing = Promise.resolve();
		const applyUpdate = (value: typeof handle.value, rawOps?: readonly ChordOp[]) => refreshing = refreshing.then(async () => {
			if (this.#closed || state.explicitStop || state.disposed) return;
			if (warmDirty) {
				warmDirty = false;
				cachedWarm = readWarm();
			}
			if (outageDirty) {
				outageDirty = false;
				cachedOutage = await readOutage();
			}
			const entries = await wireEntries(value.entries);
			const decoration = await queue?.decorate(value);
			const update = tracker.update(value, decoration, cachedWarm, cachedOutage, entries, rawOps);
			if (!this.#closed && !state.explicitStop && !state.disposed && update.ops.length) this.#respond({ type: "conversation.view", watchId, ops: update.ops });
		}).catch(error => this.#log(`conversation view: ${errorMessage(error)}`));
		refreshMetadata = () => { void applyUpdate(handle.value); };
		state.refreshEntries = () => {
			wiredEntryCache = new WeakMap();
			cachedRawEntries = undefined;
			void applyUpdate(handle.value);
		};
		void handle.closed.then((end) => {
			if (this.#watches.get(watchId) === state) this.#watches.delete(watchId);
			void this.#disposeWatch(state, false);
			if (this.#closed || state.explicitStop) return;
			const message = endMessage(end);
			this.#respond({
				type: "conversation.watchEnded",
				watchId,
				reason: watchEndReason(end.kind),
				...(message === undefined ? {} : { message }),
			});
		});
		handle.start(async (call) => {
			if (call.kind === "failed") throw call.error;
			await applyUpdate(call.value, call.ops as readonly ChordOp[]);
		});
		// Cover an outage or warm change that arrived during the initial reads before refreshMetadata was wired.
		if (warmDirty || outageDirty) void applyUpdate(handle.value);

		// The same conversation's context is pushed while it is watched, so the app sees a skill being read and the prompt
		// changing with the files. A failure here must not cost the transcript watch.
		const stopContext = await this.#manager
			.watchContext(
				request.projectId,
				request.workerId,
				(context) => {
					if (this.#closed || state.explicitStop || state.disposed) return;
					this.#respond({ type: "conversation.context.changed", context });
				},
				request.threadId,
			)
			.catch((error: unknown) => {
				this.#log(`context watch for ${request.projectId} failed: ${errorMessage(error)}`);
				return async () => undefined;
			});

		if (this.#closed || state.explicitStop || state.disposed) {
			await stopContext().catch(() => undefined);
			return;
		}
		state.stopContext = stopContext;
	}

	async #disposeWatch(state: WatchState, stopHandle: boolean): Promise<void> {
		state.disposed = true;
		const stopOutage = state.stopOutage;
		const stopWarm = state.stopWarm;
		const stopContext = state.stopContext;
		state.stopOutage = undefined;
		state.stopWarm = undefined;
		state.stopContext = undefined;
		stopOutage?.();
		stopWarm?.();
		if (stopHandle) await state.handle.stop().catch(() => undefined);
		await stopContext?.().catch(() => undefined);
	}

	async #unwatch(id: string, watchId: string): Promise<void> {
		const state = this.#watches.get(watchId);
		if (state !== undefined) {
			state.explicitStop = true;
			this.#watches.delete(watchId);
			await this.#disposeWatch(state, true);
		}
		this.#respond({ type: "conversation.unwatch", id, watchId });
	}

	async #page(request: Extract<ClientMessage, { type: "conversation.page" }>): Promise<void> {
		const { conversation } =
			request.workerId === undefined
				? await this.#manager.conversation(request.projectId, request.threadId)
				: await this.#manager.workerConversation(request.projectId, request.workerId, request.threadId);
		let maxEntryId = request.maxEntryId === undefined ? undefined : (request.maxEntryId as DurableEntryId);
		if (request.before !== undefined && request.cursor === undefined) {
			maxEntryId = Math.max(0, request.before - 1) as DurableEntryId;
		}
		if (request.chaptersOnly) {
			if (request.workerId || !this.#features.includes("chat-chapters")) return this.#unknownRequest(request);
			const chapters = [];
			let cursor: DurableCursor | undefined;
			do {
				const page = await conversation.entries({ order: "descending", ...(maxEntryId === undefined ? {} : { maxEntryId }) }, 500, cursor, BACKGROUND_CONTEXT);
				for (const entry of page.items) {
					const chapter = messageChapter(entry);
					if (chapter) chapters.push(chapter);
					if (chapters.length > 50) break;
				}
				cursor = page.next;
			} while (cursor && chapters.length <= 50);
			this.#respond({ type: "conversation.page", id: request.id, entries: [],
				chapters: chapters.slice(0, 50).reverse(), hasEarlierChapters: chapters.length > 50 });
			return;
		}
		const page = await conversation.entries(
			{
				...(request.minEntryId === undefined ? {} : { minEntryId: request.minEntryId as DurableEntryId }),
				...(maxEntryId === undefined ? {} : { maxEntryId }),
				...(request.order === undefined ? {} : { order: request.order }),
			},
			request.limit ?? 50,
			request.cursor === undefined ? undefined : (request.cursor as DurableCursor),
			BACKGROUND_CONTEXT,
		);
		const entries = await Promise.all(
			page.items.map((entry) => this.#entryForClient(wireEntry(entry), request.projectId)),
		);
		this.#respond({
			type: "conversation.page",
			id: request.id,
			keepWarm: this.#requestLog?.warmStretches(request.projectId, Number(conversation.id)),
			entries,
			...(page.next === undefined ? {} : { next: page.next as unknown as Cursor }),
		});
	}

	#unknownRequest(request: { id?: string; type?: string }): void {
		this.#error(request.id, "unknown_request", `This server does not know "${request.type ?? ""}"`);
	}

	#terminalFor(terminalId: number): TerminalAttachment {
		const terminal = this.#terminals.get(terminalId);
		if (terminal === undefined)
			throw new ServerError("unknown_terminal", `No terminal ${terminalId} on this connection`);
		return terminal;
	}

	/** Terminal input and acks, the two binary frames a client sends. A frame for a terminal that is gone is ignored. */
	#terminalFrame(raw: Uint8Array): void {
		const frame = decodeTerminalFrame(raw);
		if (frame === undefined) {
			this.#error(undefined, "bad_request", "Not a terminal frame");
			return;
		}
		const terminal = this.#terminals.get(frame.terminalId);
		if (terminal === undefined) return;
		if (frame.kind === TERMINAL_FRAME.input) {
			if (frame.payload.length > TERMINAL_MAX_INPUT_BYTES) {
				this.#error(undefined, "bad_request", `A terminal input frame is at most ${TERMINAL_MAX_INPUT_BYTES} bytes`);
				return;
			}
			terminal.write(frame.payload);
		} else if (frame.kind === TERMINAL_FRAME.ack) {
			const bytes = terminalAckBytes(frame.payload);
			if (bytes === undefined) {
				this.#error(undefined, "bad_request", "An ack carries a 4-byte count");
				return;
			}
			terminal.ack(bytes);
		}
	}

	/** One `browser.*` request. Pictures go out as binary frames from the moment the watch response is sent. */
	async #browserRequest(browser: SharedBrowser, request: Extract<ClientMessage, { type: `browser.${string}` }>): Promise<void> {
		if ("holder" in request && request.type !== "browser.takeover" && browser.host.tab(request.tabId)?.controlConnection !== this) {
			throw new ServerError("permission_denied", "This connection does not hold the tab");
		}
		const personalized = (status: Awaited<ReturnType<SharedBrowser["status"]>>) => ({ ...status, tabs: status.enabled ? browser.host.list(this) : [] });
		switch (request.type) {
			case "browser.status": {
				if (request.subscribe === true && this.#browserSubscription === undefined) {
					this.#browserSubscription = browser.subscribe(status => this.#respond({ type: "browser.changed", status: personalized(status) }));
				} else if (request.subscribe === false) {
					this.#browserSubscription?.();
					this.#browserSubscription = undefined;
				}
				this.#respond({ type: "browser.status", id: request.id, status: personalized(await browser.status()) });
				return;
			}
			case "browser.settings.set": {
				let status = await browser.status();
				if (request.screen !== undefined) status = await browser.setScreen(request.screen);
				if (request.project !== undefined) status = await browser.setProject(request.project);
				if (request.enabled !== undefined) status = await browser.setEnabled(request.enabled);
				this.#respond({ type: "browser.settings.set", id: request.id, status: personalized(status) });
				return;
			}
			case "browser.watch": {
				const { tabId } = request;
				this.#browserWatches.get(tabId)?.stop();
				// The client installs its picture handler on the watch reply. Sending the initial still first
				// loses that ack forever and the pacer mistakes even a local link for a congested one.
				let active: Awaited<ReturnType<SharedBrowser["watch"]>> | undefined;
				const pending: (() => void)[] = [];
				const sequence = this.#browserSequences.get(tabId) ?? { last: 0 };
				this.#browserSequences.set(tabId, sequence);
				const watch = { ready: () => active?.ready() ?? false, stop: () => active?.stop(), ack: (seq: number) => active?.viewer.ack(seq) };
				this.#browserWatches.set(tabId, watch);
				const current = () => this.#browserWatches.get(tabId) === watch;
				try {
					active = await browser.watch(tabId, {
						maxWidth: request.maxWidth ?? 1280, connection: this, sequence,
						state: event => {
							if (!this.#browserNavigation || !current()) return;
							if (active) this.#respond(event); else pending.push(() => this.#respond(event));
						},
						send: frame => {
							if (!current()) return false;
							if (!active) pending.push(() => this.#io.sendBinary(frame));
							else try { this.#io.sendBinary(frame); } catch { return false; }
							return !this.#closed;
						},
						ended: reason => {
							if (!current()) return;
							this.#browserWatches.delete(tabId);
							this.#respond({ type: "browser.watch.ended", tabId, reason });
						},
					});
					if (!current()) throw new ServerError("not_ready", "This watch ended before the picture arrived");
					this.#respond({ type: "browser.watch", id: request.id, tabId, width: active.width, height: active.height });
					for (const send of pending) send();
				} catch (error) {
					active?.stop();
					if (current()) this.#browserWatches.delete(tabId);
					throw error;
				}
				return;
			}
			case "browser.unwatch": {
				this.#browserWatches.get(request.tabId)?.stop();
				this.#browserWatches.delete(request.tabId);
				this.#respond({ type: "browser.unwatch", id: request.id, tabId: request.tabId });
				return;
			}
			case "browser.stop": {
				this.#respond({ type: "browser.stop", id: request.id, tab: browser.stopTab(request.tabId, request.resume === true) });
				return;
			}
			case "browser.close": {
				await browser.closeTab(request.tabId);
				this.#respond({ type: "browser.close", id: request.id, tabId: request.tabId });
				return;
			}
			case "browser.site.set": {
				this.#respond({ type: "browser.site.set", id: request.id, sites: await browser.setSite(request.host, request.rule) });
				return;
			}
			case "browser.navigate":
			case "browser.context": {
				if (!this.#browserNavigation) return this.#unknownRequest(request);
				try {
					if (request.type === "browser.navigate") this.#respond({ type: request.type, id: request.id, ...await browser.host.navigate(request) });
					else {
						const result = await browser.host.context(request);
						if (browser.host.tab(request.tabId)?.controlConnection !== this) throw new ServerError("permission_denied", "Control ended");
						this.#respond({ type: request.type, id: request.id, ...result });
					}
				} catch (error) {
					if (error instanceof ServerError) throw error;
					throw new ServerError("not_ready", "Page unavailable");
				}
				return;
			}
			case "browser.layout": {
				const result = await browser.host.layout(request);
				this.#respond({ type: request.type, id: request.id, ...result });
				return;
			}
			case "browser.sharp": {
				const frame = await browser.host.sharp(request);
				if (browser.host.tab(request.tabId)?.controlConnection === this) this.#io.sendBinary(frame);
				this.#respond({ type: request.type, id: request.id });
				return;
			}
			case "browser.takeover": {
				const { granted, tab } = await browser.takeOver(request.tabId, { holder: request.holder, label: request.label, steal: request.steal === true, connection: this,
					publishPage: this.#browserNavigation ? event => {
						if (!this.#closed && browser.host.tab(request.tabId)?.controlConnection === this) this.#respond(event);
					} : undefined });
				if (granted && this.#closed) browser.connectionLost(request.holder, this);
				else if (granted) this.#browserHeld.set(request.tabId, request.holder);
				this.#respond({ type: "browser.takeover", id: request.id, granted, tab });
				return;
			}
			case "browser.handback": {
				const tab = await browser.handBack(request.tabId, request.holder);
				this.#browserHeld.delete(request.tabId);
				this.#respond({ type: "browser.handback", id: request.id, tab });
				return;
			}
			case "browser.dialog": {
				await browser.answerDialog(request.tabId, request.holder, request.standIn, request.accept, request.text);
				this.#respond({ type: "browser.dialog", id: request.id });
				return;
			}
			case "browser.standin": {
				await browser.answerStandIn(request.tabId, request.holder, request.standIn, request.cancel === true ? undefined : request.value);
				this.#respond({ type: "browser.standin", id: request.id });
				return;
			}
			case "browser.auth": {
				await browser.answerAuth(request.tabId, request.holder, request.standIn, request.cancel === true || request.username === undefined ? undefined : { username: request.username, password: request.password ?? "" });
				this.#respond({ type: "browser.auth", id: request.id });
				return;
			}
			case "browser.upload": {
				await browser.answerUpload(request.tabId, request.holder, request.standIn, request.cancel === true ? undefined : request.files);
				this.#respond({ type: "browser.upload", id: request.id });
				return;
			}
			case "browser.download": {
				const file = await browser.takeDownload(request.tabId, request.holder, request.downloadId, request.discard === true);
				this.#respond({ type: "browser.download", id: request.id, name: file.name, size: file.size, ...(file.data === undefined ? {} : { data: file.data }) });
				return;
			}
			case "browser.popup.close": {
				await browser.closePopup(request.tabId, request.holder);
				this.#respond({ type: "browser.popup.close", id: request.id });
				return;
			}
			case "browser.signedin": {
				const signedIn = await browser.signedIn(request.change);
				this.#respond({ type: "browser.signedin", id: request.id, ...signedIn });
				return;
			}
			case "browser.site.clear": {
				const cleared = await browser.clearSite(request.host);
				this.#respond({ type: "browser.site.clear", id: request.id, host: cleared.host, cookies: cleared.cookies, origins: cleared.origins });
				return;
			}
		}
	}

	/** A binary frame from the client for the shared browser: an ack of a picture, or input for a tab this connection holds. */
	#browserFrame(raw: Uint8Array): void {
		if (raw[0] === BROWSER_FRAME.input) {
			// Input is never logged, not even its size. A frame for a tab this connection does not hold is dropped.
			const input = decodeBrowserInput(raw);
			const holder = input === undefined ? undefined : this.#browserHeld.get(input.tabId);
			if (input !== undefined && holder !== undefined && (!this.#browserNavigation || this.#browserWatches.get(input.tabId)?.ready()) && this.#sharedBrowser?.host.tab(input.tabId)?.controlConnection === this) this.#sharedBrowser.input(input.tabId, holder, input.event);
			return;
		}
		if (raw[0] !== BROWSER_FRAME.ack) return;
		const ack = decodeBrowserAck(raw);
		if (ack === undefined) { this.#error(undefined, "bad_request", "Not a browser ack"); return; }
		this.#browserWatches.get(ack.tabId)?.ack(ack.seq);
	}

	#fail(id: string, error: unknown): void {
		if (error instanceof PushRelayError) {
			this.#error(id, "bad_request", `push_relay_${error.code}`);
			return;
		}
		if (error instanceof ServerError) {
			this.#error(id, error.code, error.message, error.data);
			return;
		}
		if (error instanceof ConversationBusy) {
			this.#error(id, "conversation_busy", error.message);
			return;
		}
		this.#log(`request ${id} failed: ${errorMessage(error)}`);
		this.#health?.internalError();
		this.#error(id, "internal", "Internal server error");
	}

 #notificationPreferences(preferences: NotificationPreferences): NotificationPreferences {
  return { ...preferences, kinds: preferences.kinds.filter(kind => (kind !== "later_back" || this.#clientSupportsAttentionLater) && (kind !== "pull_review_requested" || this.#clientSupportsPullRequests) && (kind !== "memory_shortage" || this.#clientSupportsCommandMemoryAlerts)) };
 }

	/**
	 * A client that says `transcript-image-refs` reads stored images by reference, and older inline ones are moved to
	 * attachment storage as they are read. Any other client keeps getting inline images, as before references existed.
	 */
	#entryForClient(entry: EntryRecord, projectId: string): Promise<EntryRecord> {
		if (this.#manager.entryHidden(projectId, entry.id)) {
			const ordinary = (entry.data as { peerDisplayContent?: unknown } | undefined)?.peerDisplayContent;
			return Promise.resolve({ id: entry.id, conversationId: entry.conversationId, kind: "pi.user",
				model: ordinary ? [{ role: "user", content: ordinary }] : [] });
		}
		return this.#clientSupportsTranscriptImageRefs
			? this.#manager.wireImages.externalize(entry, projectId, this.#manager.files)
			: inlineEntryImages(entry, projectId, this.#manager.files);
	}

 #threadForClient(projectId: string, thread: ThreadSummary): ThreadSummary {
  if (thread.work !== undefined && !this.#clientSupportsChatWork) {
   thread = { ...thread };
   delete thread.work;
  }
  return this.#clientSupportsAttentionLater ? thread : this.#manager.legacyLaterThread(projectId, thread);
 }

	#respond(message: ServerMessage): void {
		if (message.type !== "error" && this.#deviceAuth?.identity) {
			try {
				this.#deviceAuth.store.check(this.#deviceAuth.identity);
			} catch {
				return;
			}
		}
		if (this.#closed) return;
		// Something of a deleted project was still on its way: no device should hear of it again.
		if (!("id" in message) && message.type !== "projects.deletion") {
			const projectId = "projectId" in message ? message.projectId : message.type === "project.state" ? message.project.id : undefined;
			if (typeof projectId === "string" && this.#manager.store.isGone(projectId)) return;
		}
		try {
			if (!this.#clientSupportsCoordinatorModel && (message.type === "workers.list" || message.type === "workers.state")) {
				message = { ...message, workers: message.workers.map(({ coordinatorModel, ...worker }) => worker) };
			}
			if (!this.#clientSupportsWorkerFallback && (message.type === "workers.list" || message.type === "workers.state")) {
				message = { ...message, workers: message.workers.map(({ modelNote, ...worker }) => worker) };
			}
   if (!this.#clientSupportsPullRequests) {
    if (message.type === "notifications.alert" && message.alert.kind === "pull_review_requested") return;
    if (message.type === "notifications.recent") message = { ...message, events: message.events.filter(entry => entry.type !== "alert" || entry.alert.kind !== "pull_review_requested") };
   }
   if (!this.#clientSupportsRelayRecovery && message.type === "notifications.recent") {
    message = { ...message, events: message.events.filter(entry => entry.type !== "alert" || entry.alert.kind !== "relay_recovery") };
   }
   if (!this.#clientSupportsCommandMemoryAlerts) {
    if (message.type === "notifications.alert" && message.alert.kind === "memory_shortage") return;
    if (message.type === "notifications.recent") message = { ...message, events: message.events.filter(entry => entry.type !== "alert" || entry.alert.kind !== "memory_shortage") };
   }
   if (!this.#clientSupportsModelCatalogDrift && message.type === "notifications.recent") {
    message = { ...message, events: message.events.filter(entry => entry.type !== "alert" || entry.alert.kind !== "model_catalog_drift") };
   }
   if (message.type === "notifications.alert" && message.alert.kind === "later_back") {
    if (!this.#clientSupportsAttentionLater) return;
    message = { ...message, sound: false };
   }
   if (!this.#clientSupportsAttentionLater) {
    const legacyProject = (project: ProjectSummary) => this.#manager.legacyLaterProject(project);
    switch (message.type) {
     case "projects.list": message = { ...message, projects: message.projects.map(legacyProject) }; break;
     case "projects.add": case "projects.configure": case "project.state": message = { ...message, project: legacyProject(message.project) }; break;
     case "board.state": case "board.get": message = { ...message, board: withoutLaterBoard(message.board) }; break;
     case "board.question.answer": case "board.question.clarify": {
      const { later: _, postponed: _postponed, ...question } = message.question;
      message = { ...message, question }; break;
     }
     case "board.task.save": case "board.report.stale": {
      const { later: _, ...task } = message.task;
      message = { ...message, task }; break;
     }
     case "notifications.recent":
      message = { ...message, events: message.events.filter(entry => entry.type !== "alert" || entry.alert.kind !== "later_back") };
      break;
    }
   }
   if (!this.#clientSupportsTaskWatcher) {
    const legacy = ({ taskWatcher: _watcher, taskWatcherStatus: _status, ...project }: ProjectSummary) => project;
    switch (message.type) {
     case "projects.list": message = { ...message, projects: message.projects.map(legacy) }; break;
     case "projects.add": case "projects.configure": case "project.state": message = { ...message, project: legacy(message.project) }; break;
    }
   }
			if (!this.#clientSupportsRequestAttention && (message.type === "board.question.answer" || message.type === "board.question.clarify")) {
				const { requestId: _, ...question } = message.question;
				message = { ...message, question };
			}
			message = withBoardTaskCapabilities(message, this.#clientSupportsTaskSteps, this.#clientSupportsRequestDigest, this.#clientSupportsStatusDetails, this.#clientSupportsTaskWorkers);
			if (message.type === "board.state" && this.#clientSupportsBoardDelta) {
				const { projectId, board } = message;
				const before = this.#boardStreams.get(projectId);
				const sequence = (before?.sequence ?? 0) + 1;
				if (before) {
					const changes = boardChanges(before.board, board);
					if (!changes) return;
					message = { type: "board.delta", projectId, baseSequence: before.sequence, sequence, ...changes, updatedAt: board.updatedAt };
				} else {
					message = { ...message, sequence };
				}
				this.#boardStreams.set(projectId, { board, sequence });
			} else if (message.type === "board.get" && message.stream) {
				this.#boardStreams.set(message.stream.projectId, { sequence: message.stream.sequence, board: message.board });
			}
			this.#io.send(message);
		} catch (error) {
			this.#log(`send failed, closing connection: ${errorMessage(error)}`);
			this.#io.close(1011, "send failed");
		}
	}

	#error(id: string | undefined, code: ErrorCode, message: string, data?: unknown): void {
		this.#respond({
			type: "error",
			...(id === undefined ? {} : { id }),
			error: {
				code,
				message,
				...(data === undefined ? {} : { data }),
			},
		});
	}
}
