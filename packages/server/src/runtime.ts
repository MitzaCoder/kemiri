import { providerConversation } from "./request-backfill.ts";
import { RemovalDoc, finishDeletion, type DeletionCleanup } from "./coordinator-removal.ts";
import { CoordinatorDeletions } from "./coordinator-deletion.ts";
import { previewCoordinatorDeletion } from "./coordinator-delete-preview.ts";
import { validateProjectTour } from "./code-tours.ts";
import { projectFilesEnabled } from "./project-files.ts";
import { rememberOverviewEstimates } from "./overview-records.ts";
import type { SavedOverviewEstimate } from "./overview-estimates.ts";
import { buildCoordinatorOverview, overviewWeekStart } from "./coordinator-overview.ts";
import { usagePauseTool, type UsageDrainInvestigation } from "./usage-drain-investigation.ts";
import { createAppExtension, type ActiveApps } from "./app-tools.ts";
import type { AgentApps } from "./agent-apps.ts";
import type { ArtifactsLibraryRequest } from "@kemiri/protocol";
import { artifactLibrary, artifactTrail } from "./artifact-library.ts";
import { requestPartIds } from "./request-digest.ts";
import { artifactBoardFacts } from "./artifact-board-facts.ts";
import { BoardStorageJobs } from "./board-storage-jobs.ts";
import type { StoreScrubs } from "./store-scrubs.ts";
import { DEFAULT_TASK_WATCHER, type TaskWatcherStatus } from "@kemiri/protocol";
import { watcherStatus } from "./task-watcher-live.ts";
import { workerCommandIntent } from "./worker-command-intent.ts";
import { WorkerBrowserService } from "./worker-browser.ts";
import { backgroundJobCounts } from "@kemiri/protocol";
import type { UserSettingsStore } from "./user-settings.ts";
import { ProjectSkillStore } from "./skills.ts";
import type { SkillRole, ProjectSkill, SkillsProjectTextResponse } from "@kemiri/protocol";
import { configureMcpRole, mcpRoleExtension, type McpService } from "./mcp.ts";
import type { SharedBrowser } from "./shared-browser.ts";
import { DEFAULT_REPORT_AUDIT } from "@kemiri/protocol";
import { ChatFileStore } from "./chat-files.ts";
import { createTranscriptImagesExtension, WireImageExternalizer } from "./transcript-images.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { chooseAuditModel, emptyAuditRecord, auditDay, type ReportAuditRecord } from "./report-audit.ts";
/**
 * One Harness per project, opened lazily on first use and kept open. The root conversation is the project's coordinator
 * and runs pi-durable's CodingTools with the project directory as cwd. Workers the coordinator delegates to are child
 * conversations of the same Harness (see `workers.ts`), and so are the background threads main starts (`threads.ts`):
 * coordinators of their own, each with its own workers, sharing the project's board and memory.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { CodemodeSandbox } from "@earendil-works/pi-codemode";
import type { ProviderOutageModels } from "./provider-outage.ts";
import type { UsagePauseModels } from "./usage-pause-models.ts";
import type { CredentialStore, Models } from "@earendil-works/pi-ai";
import type { Conversation, ConversationView, Harness, Registry } from "@earendil-works/pi-durable";
import { Harness as HarnessImpl, LiveDoc, createRegistry, defineExtension, section } from "@earendil-works/pi-durable";
import { AgentExecutionEnv } from "./agent-execution-env.ts";
import { resolveLowerCommandPriority, type CommandAgent, type CommandMeter } from "./command-meter.ts";
import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node";
import { packagedResources } from "./packaged-resources.ts";
import { createPackagedPhotonImages } from "./binary-images.ts";
import { lowDiskError, openSessionStorage, recordSessionUpgradeHealthy, vetoUpgradeExpiry } from "./session-schema.ts";
import type { ImageProcessor } from "@earendil-works/pi-durable/tools";
import { createCodingTools } from "@earendil-works/pi-durable/tools";
import type { SetTimer } from "@earendil-works/pi-durable";
import type { MemoryMaintenanceSettings, MemoryScopeStatus } from "@kemiri/protocol";
import {
	type ConversationContext,
	type MemoryChange,
	type MemorySectionEditRequest,
	type MemoryFile,
	type MemoryFileSummary,
	type MemoryScope,
	type MemorySearchHit,
	type ModelRef,
	type ProjectActivity,
	type ThreadsMessageEvent,
	type ThreadsMessagesRequest,
	type ProjectSummary,
	type Schedule,
	type ScheduleInput,
	type ScheduleRun,
	type ThinkingLevel,
	type WorkerDefaults,
	type WorkerSummary,
	type ThreadSummary,
	type LandingTurn,
	type StorageItem,
	MAIN_THREAD_ID,
	type Board,
	type BoardQuestion,
	type BoardTask,
	type BoardTaskSnapshot,
	type BoardTimelineKind,
	type BoardFeedback,
	type BoardFeedbackState,
	type BoardTaskInput,
	type ProjectLinks,
	type ProjectLinkSettings,
	type RefDetails,
	type RefStatus,
	NO_PROJECT_LINKS,
} from "@kemiri/protocol";
import {
	DEFAULT_ACTIVITY,
	ProjectActivityService,
	ProjectActivityStore,
	idleActivity,
	sameActivity,
} from "./activity.ts";
import { ChatPages } from "./chat-pages.ts";
import { createArtifactExtension } from "./artifact-tools.ts";
import { ArtifactStore } from "./artifacts.ts";
import { cacheRetentionFor, type PromptCacheRetention } from "./cache-retention.ts";
import { createCodemodeSandbox, createHarnessCodemodeExtension } from "./codemode.ts";
import { coordinatorNotesExtension, noteField, type PendingCoordinatorNote } from "./coordinator-notes.ts";
import { Coordinators } from "./coordinators.ts";
import { createAgentContextExtension, readerDateExtension, readConversationContext, loadAgentContext, type LoadedSkill } from "./context.ts";
import { createFolderContextExtension } from "./folder-context.ts";
import { resolveAgentDir, resolveClaudeDir, resolveConfigDir } from "./data-dir.ts";
import { LowDiskSpaceError, ServerError, errorMessage } from "./errors.ts";
import { MemoryExtractionService, MemoryExtractionStore } from "./memory-extraction.ts";
import { eventLoopTurn } from "./event-loop.ts";
import type { MemoryMaintenanceService } from "./memory-maintenance.ts";
import { MemoryStore, type MemoryCommit } from "./memory.ts";
import { MemoryService } from "./memory-tools.ts";
import { isWorkerOnlyModel, type OfficialAgentSessions } from "./official-agents/provider.ts";
import { describeModels, findModel, type ModelCatalog } from "./models.ts";
import { createModelListExtension } from "./model-selection.ts";
import {
	coordinatorFailedNotification,
	type Notifier,
	compactionFailureNotification,
	replyNotification,
} from "./notifications.ts";
import type { WorkspaceState } from "./storage-measure.ts";
import { ProjectStorage, workerCleanupReason } from "./storage.ts";
import { DEFAULT_WORK_QUIET_MS, WorkFinishedWatch, resolveWorkFinishedMs } from "./work-finished.ts";
import { StartupRecovery, type StartupRecoveryConfig } from "./startup-recovery.ts";
import { OutsideModelApprovals } from "./outside-model-approvals.ts";
import { isRepositoryPath, normalizeOutsideModelRunLimit, type Project, type ProjectChange, type ProjectStore } from "./projects.ts";
import { ProjectLinkDetector } from "./project-links.ts";
import type { FireEventOptions, ReviewRequest, ScheduleEventPoller } from "./schedule-events.ts";
import { JiraBrowser } from "./jira-browser.ts";
import { RefDetailsService } from "./ref-details.ts";
import { RefStatusService } from "./ref-status.ts";
import type { BusyState } from "./server-status.ts";
import { CompactionService, ContextUsageReader, coordinatorCompactionSettings } from "./compaction.ts";
import { BoardDoc, BoardService, openQuestionCount } from "./board.ts";
import type { WorkerRecordFacts } from "./task-workers.ts";
import { HistoryService } from "./history.ts";
import { type ScheduleStore, SchedulesService, nextRunAfter } from "./schedules.ts";
import { mainThreadInstructions, ThreadService } from "./threads.ts";
import { createToolCapExtension, DEFAULT_TOOL_CALL_CAP_MS } from "./tool-caps.ts";
import { ToolCallDrain } from "./drain.ts";
import { WorkerService } from "./workers.ts";
import { TaskDeployObserver } from "./task-deploys.ts";
import { TaskChangeObserver, TASK_CHANGES_FILE } from "./task-changes.ts";
import { LATER_INSTRUCTION } from "./attention-later.ts";
import { ProjectAttentionStore, boardAttention, EMPTY_ATTENTION, projectNeedsYouCount } from "./sidebar-attention.ts";
import type { ConversationIdentity, RequestLog } from "./request-log.ts";
import { dirname, join } from "node:path";
import { open, readdir } from "node:fs/promises";

export type ProjectRuntime = {
	readonly activeApps: ActiveApps;
	readonly role: (conversationId: number) => Promise<SkillRole>;
	readonly project: Project;
	readonly harness: Harness;
	readonly conversation: Conversation;
	readonly registry: Registry;
	/** This project's workers: the durable list, workspace bookkeeping and the coordinator's tools. */
	readonly workers: WorkerService;
	/** This project's schedules: the clock's side of them and the coordinator's `schedule_*` tools. */
	readonly schedules: SchedulesService;
	/** The coordinator's board document and `board` tool; workers remove the extension. */
	readonly board: BoardService;
	readonly taskChanges: TaskChangeObserver;
	/** The coordinator's memory tools and prompt section; workers remove the extension. */
	readonly memory: MemoryService;
	/** The coordinator's compaction summary and the `history` tool; workers remove both extensions. */
	readonly compaction: CompactionService;
	/** Extraction of memories from the parts a compaction replaces. */
	readonly extraction: MemoryExtractionService;
	readonly history: HistoryService;
	/** Reads `ConversationContext.usage` for every conversation of the project. */
	readonly usage: ContextUsageReader;
	/** What the project is doing, pushed as `project.state`; persisted while its Harness is open. */
	readonly activity: ProjectActivityService;
	/** Main and its background threads: which conversations are coordinators, and where each one's workers work. */
	readonly coordinators: Coordinators;
	/** The project's background threads: the durable list, their tools and their live status. */
	readonly threads: ThreadService;
	/** What the workers' and threads' workspaces take on disk, and removing finished ones. */
	readonly storage: ProjectStorage;
};

/**
 * The least time between two recomputations of a watched context. A commit that can change it waits for this long and
 * is then recomputed with everything that arrived meanwhile, so a busy turn costs at most about one per second.
 */
export const CONTEXT_PUSH_INTERVAL_MS = 1_000;

/**
 * What a watched view must change in before the context can differ: the finished transcript entries and the conversation's
 * agent settings (cwd, model, tools, instructions). Live output (`pi.live`) and the other documents cannot change the
 * context, so streaming updates do not trigger a recomputation at all.
 */
function compactingCount(value: ConversationView): number {
	const live = value.docs["pi.live"] as { compactions?: unknown[] } | undefined;
	return Array.isArray(live?.compactions) ? live.compactions.length : 0;
}

function contextSignal(value: ConversationView, agentJson = JSON.stringify(value.docs["pi.agent"] ?? null)): string {
	const first = value.entries[0]?.id;
	const last = value.entries.at(-1)?.id;
	// The number of running compactions decides `usage.compacting`, and nothing else of `pi.live` reaches the context, so
	// only that count is part of the signal: streaming output still never triggers a recomputation.
	return `${value.entries.length}:${first ?? ""}:${last ?? ""}:${compactingCount(value)}:${agentJson}`;
}

type RuntimeEntry = {
	project: Project;
	state: "opening" | "open" | "failed" | "closed";
	failure?: string;
	opening?: Promise<ProjectRuntime>;
	runtime?: ProjectRuntime;
	/** Stops the worker-list watch of an open runtime. */
	stopWorkersWatch?: () => Promise<void>;
 stopMcp?: () => void;
 stopAdmin?: () => void;
 stopSharedBrowser?: () => void;
	stopBoardWatch?: () => Promise<void>;
	stopTaskChanges?: () => Promise<void>;
	/** Stops the background threads' watches of an open runtime. */
	stopThreads?: () => Promise<void>;
	/** Stops the extraction watch of an open runtime. */
	stopExtraction?: () => Promise<void>;
	/** Stops the watch that announces a project going quiet after a stretch of work. */
	stopWorkFinished?: () => Promise<void>;
	/** Stops startup crash-recovery timers and commit observation. */
	stopStartupRecovery?: () => void;
};

export type ProjectManagerOptions = {
	localServers?: import("./local-models.ts").LocalModelServers;
	officialAgents?: OfficialAgentSessions;
	browsers?: WorkerBrowserService;
	sharedBrowser?: SharedBrowser;
	userSettings?: UserSettingsStore;
	apps?: AgentApps | undefined;
 mcp?: McpService;
 skills?: ProjectSkillStore;
 homeDir?: string;
	store: ProjectStore;
	models: Models;
	/** Logs every turn's model request; each project installs its extension, which tells it the conversation. */
	requestLog?: RequestLog;
	usagePauseModels?: UsagePauseModels;
	providerOutages?: ProviderOutageModels;
	drainInvestigation?: UsageDrainInvestigation;
	/** Sets each turn's cache retention from the project's `longPromptCache`; `models` must be wrapped by it. */
	cacheRetention?: PromptCacheRetention;
	/** Every project's schedules, on disk and shared by all of them. */
	schedules: ScheduleStore;
	/** `null` disables image processing for `read`; omitted creates the Photon worker processor once. */
	images?: ImageProcessor | null;
	/** The Harness clock; tests pass a fake one so check-in timers run instantly. Default: `Date.now`. */
	now?: () => number;
	/** The Harness timer, for tests with a fake clock. Default: `setTimeout`. */
	setTimer?: SetTimer;
	/**
	 * The directory whose AGENTS.md and skills every conversation is given. Default: `KEMIRI_AGENT_DIR`, else
	 * `~/.pi/agent` of the user the server runs as.
	 */
	agentDir?: string;
	/**
	 * The harness's own config directory, whose SYSTEM.md and APPEND_SYSTEM.md apply to every conversation. Default:
	 * `KEMIRI_CONFIG_DIR`, else `${XDG_CONFIG_HOME:-~/.config}/aiki`.
	 */
	configDir?: string;
	/**
	 * Claude Code's home, whose skills, enabled plugins' skills and `.claude/skills` every conversation is also given.
	 * Default: `KEMIRI_CLAUDE_DIR`, else `~/.claude` of the user the server runs as.
	 */
	claudeDir?: string;
	log?: (message: string) => void;
	/** Called after a project was archived or unarchived, so the schedule clock and the GitHub poller look again. */
	onArchivedChange?: (projectId: string, archived: boolean) => void;
	/** Called when a project's Harness state changes, so connections can push `project.state`. */
	onProjectState?: (summary: ProjectSummary) => void;
	/** Called whenever a project's worker list changes, so connections can push `workers.state`. */
	onWorkersState?: (projectId: string, workers: WorkerSummary[], defaults: WorkerDefaults) => void;
	/** Called whenever a project's board changes (without archived tasks), so connections can push `board.state`. */
	coordinatorOverview?: boolean;
	onOverviewBoardChange?: (projectId: string) => void;
	onBoardState?: (projectId: string, board: Board, legacyBoard: Board, beforeLater: Board, liveOnly?: boolean, workersOnly?: boolean) => void;
	answersWorkAndTasks?: boolean;
	onAnswersChanged?: (projectId: string, answerId: string, deleted?: true) => void;
	/** Called whenever a project's threads change (without archived ones), so connections can push `threads.state`. */
	onThreadsMessage?: (event: ThreadsMessageEvent) => void;
	drafts?: import("./drafts.ts").DraftStore;
	scheduleEvents?: import("./schedule-events.ts").ScheduleEventStore;
	onDeletion?: (event: import("@kemiri/protocol").ThreadsDeletionEvent) => void;
	onThreadsState?: (projectId: string, threads: ThreadSummary[], landingTurn: LandingTurn) => void;
	/** How long the user's board edits wait for another before they reach the coordinator. Default 3 s. */
	boardEditDebounceMs?: number;
	taskFreshness?: boolean;
 taskActivity?: boolean;
 taskState?: boolean;
 taskPartStates?: boolean;
 requestAttention?: boolean;
 requestDigest?: boolean;
 taskLive?: boolean;
 taskWorkers?: boolean;
 /** Whether a client follows this project's board. */
 boardWatched?: (projectId: string) => boolean;
	reportAudit?: boolean;
 taskWatcher?: boolean;
	workerPickerProjectDefault?: boolean;
	outsideModelLimit?: boolean;
	projectRepository?: boolean;
	/**
	 * The backend's memory scopes. Default: one over the store's data directory, without change notifications, which only
	 * the server needs.
	 */
	memory?: MemoryStore;
	/** The backend's maintenance (settings, status and the runs `memory.maintain` asks for). */
	maintenance?: MemoryMaintenanceService;
	/** The user's devices: they hear about replies, compactions that failed, and their workers. */
	notifications?: Notifier;
	/** What each project already extracted from its compactions. Default: one over the project store. */
	extractions?: MemoryExtractionStore;
	/**
	 * How long the coordinator's own `bash`/`powershell` calls may run before they are stopped with a message to
	 * delegate. Default: `resolveToolCallCapMs()`. Workers are unaffected: they keep the tools' own timeouts.
	 */
	toolCallCapMs?: number;
	/** Holds new tool calls while a deploy drains the server, and counts the executing ones. Default: a fresh one. */
	drain?: ToolCallDrain;
	/** The backend's artifact store, behind every conversation's `artifact_save`. Default: one over the data directory. */
	artifacts?: ArtifactStore;
	/**
	 * When `work_finished` goes out: after `minWorkMs` of continuous work (default `resolveWorkFinishedMs()`, 10 minutes)
	 * and once the project stayed quiet for `quietMs` (default 30 s).
	 */
	workFinished?: { minWorkMs?: number; quietMs?: number };
	/** Bounded startup recovery for replayed turns from a killed server. */
	startupRecovery?: StartupRecoveryConfig;
	/** One line per low disk, for main's check-ins. Default: none. */
	diskWarnings?: () => string[];
	credentials?: CredentialStore;
	/** The server-wide command meter. Default: none (commands still run at lower priority). */
	commandMeter?: CommandMeter;
	/** Erases of deleted coordinators' data that a project must not be opened or read during. */
	storeScrubs?: StoreScrubs;
	/** A migration could not start because its rollback copy would not fit. */
	onSessionUpgradeLowSpace?: (projectId: string, message: string) => void;
	/** Fills in the link settings of projects whose user has not set them. Default: one over the host's git, jj and acli. */
	linkDetector?: ProjectLinkDetector;
	/** Reads the live state of tickets and pull requests. Default: one over the host's gh and acli. */
	refStatus?: RefStatusService;
	/** Reads what a ref's card shows. Default: one over the host's gh and acli. */
	refDetails?: RefDetailsService;
};

function projectSummary(
	project: Project,
	entry: RuntimeEntry | undefined,
	activity: ProjectActivity,
	links: ProjectLinkSettings,
): ProjectSummary {
	const state = entry?.state === "opening" || entry?.state === "open" ? "open" : (entry?.state ?? "closed");
	return {
		id: project.id,
		name: project.name,
		path: project.path,
		coordinator: {
			model: project.coordinator.model,
			thinkingLevel: project.coordinator.thinkingLevel,
		},
		workerModels: project.workerModels,
		outsideModelRunLimit: normalizeOutsideModelRunLimit(project.outsideModelRunLimit),
		checkIns: project.checkIns,
		longPromptCache: project.longPromptCache,
		keepPromptCacheWarm: project.keepPromptCacheWarm,
		promptCacheWarmHours: project.promptCacheWarmHours,
		uiProof: project.uiProof,
		allowFileWrites: project.allowFileWrites === true,
		blockArtifactRequests: project.blockArtifactRequests ?? false,
		integrationRef: project.integrationRef ?? (project.integrationRef === null ? null : "auto"),
		deployFeed: project.deployFeed ?? null,
		links,
		state: state === "failed" ? "failed" : state === "open" ? "open" : "closed",
		...(project.archived === true ? { archived: true } : {}),
		activity,
		...(entry?.failure === undefined ? {} : { failure: entry.failure }),
	};
}

export class ProjectManager {
	readonly #officialAgents: OfficialAgentSessions | undefined;
	readonly apps: AgentApps | undefined;
	readonly #userSettings: UserSettingsStore | undefined;
	readonly store: ProjectStore;
 readonly mcp: McpService | undefined;
	admin?: import("./admin.ts").AdminCommands;
	readonly sharedBrowser: SharedBrowser | undefined;
 readonly skills: ProjectSkillStore;
 readonly #homeDir: string | undefined;

	readonly files: ChatFileStore;
	readonly wireImages = new WireImageExternalizer();
	readonly models: Models;
	readonly localServers: ProjectManagerOptions["localServers"];
	/** Every project's artifacts: `artifact_save` writes them, the `artifacts.*` requests read and delete them. */
	readonly artifacts: ArtifactStore;
	/** The pages each chat shows as cards. */
	readonly chatPages: ChatPages;
	readonly #log: (message: string) => void;
	readonly #workerPickerProjectDefault: boolean;
	readonly #outsideModelLimit: boolean;
	readonly #projectRepository: boolean;
	readonly #repositoryByPath = new Map<string, Promise<boolean>>();
	readonly #onProjectState: ((summary: ProjectSummary) => void) | undefined;
	readonly #onArchivedChange: ((projectId: string, archived: boolean) => void) | undefined;
	readonly #coordinatorOverview: boolean;
	readonly #onOverviewBoardChange: ProjectManagerOptions["onOverviewBoardChange"];
	readonly #onBoardState: ProjectManagerOptions["onBoardState"];
	readonly #onThreadsMessage: ProjectManagerOptions["onThreadsMessage"];
	readonly #onThreadsState: ((projectId: string, threads: ThreadSummary[], landingTurn: LandingTurn) => void) | undefined;
	readonly #boardEditDebounceMs: number | undefined;
	readonly #taskFreshness: boolean;
 readonly #taskActivity: boolean;
 readonly #taskState: boolean;
 readonly #taskPartStates: boolean;
 readonly #requestAttention: boolean;
 readonly #answersWorkAndTasks: boolean;
 readonly #onAnswersChanged: ProjectManagerOptions["onAnswersChanged"];
 readonly #requestDigest: boolean;
 readonly #taskLive: boolean;
 readonly #taskWorkers: boolean;
 readonly #boardWatched: ((projectId: string) => boolean) | undefined;
	readonly #reportAudit: boolean;
 readonly #taskWatcher: boolean;
	/** Shared across project summaries; pending auth checks are coalesced too. */
	readonly #auditModelCache = new Map<string, { expiresAt: number; model: ReturnType<typeof chooseAuditModel> }>();
	readonly #onWorkersState:
		| ((projectId: string, workers: WorkerSummary[], defaults: WorkerDefaults) => void)
		| undefined;
	readonly #now: (() => number) | undefined;
	readonly #setTimer: SetTimer | undefined;
	readonly #agentDir: string;
	readonly #configDir: string;
	readonly #claudeDir: string;
	readonly #memory: MemoryStore;
	readonly #maintenance: MemoryMaintenanceService | undefined;
	readonly #notifications: Notifier | undefined;
	readonly #schedules: ScheduleStore;
	readonly #activityStore: ProjectActivityStore;
	readonly #attentionStore: ProjectAttentionStore;
	readonly #attentionTimers = new Map<string, ReturnType<typeof setTimeout>>();
	#closing = false;
	/** The last activity seen for each project, so a summary never waits for a disk read. */
	readonly #activities = new Map<string, ProjectActivity>();
	readonly browsers: WorkerBrowserService;
	readonly #runtimes = new Map<string, RuntimeEntry>();
	readonly #boardStorage = new BoardStorageJobs();
	readonly #extractions: MemoryExtractionStore;
	readonly #toolCallCapMs: number;
	/** Every project's tool calls go through it: `server.drain` holds them, `busy().toolCalls` counts them. */
	readonly drain: ToolCallDrain;
	/** Admission is held across the final idle recheck and restart. */
	restartHolding = false;
	readonly #workFinished: { minWorkMs: number; quietMs: number };
	readonly #startupRecovery: StartupRecoveryConfig | undefined;
	readonly #diskWarnings: (() => string[]) | undefined;
	readonly #credentials: CredentialStore | undefined;
	readonly #commandMeter: CommandMeter | undefined;
	readonly #storeScrubs: StoreScrubs | undefined;
	readonly #onSessionUpgradeLowSpace: ProjectManagerOptions["onSessionUpgradeLowSpace"];
	readonly #sessionUpgradeWarnings = new Map<string, string>();
	readonly #requestLog: RequestLog | undefined;
	readonly #drainInvestigation: UsageDrainInvestigation | undefined;
	readonly #usagePauseModels: UsagePauseModels | undefined;
	readonly #providerOutages: ProviderOutageModels | undefined;
	readonly #cacheRetention: PromptCacheRetention | undefined;
	/** One sandbox for every project this manager opens; fresh per process, like a restart in tests. */
	readonly #codemodeSandbox: CodemodeSandbox;
	/** Where ticket keys and PR numbers point in projects whose user left it to the server. */
	readonly linkDetector: ProjectLinkDetector;
	readonly #refStatus: RefStatusService;
	readonly #refDetails: RefDetailsService;
	#images: ImageProcessor | null | undefined;
	#imagesPromise: Promise<ImageProcessor | null> | undefined;

	readonly deletions: CoordinatorDeletions;
	/** Whole projects; set by the server, which prepares it before anything opens a project. */
	projectDeletions: import("./project-deletion.ts").ProjectDeletions | undefined;
	readonly #scheduleEvents: ProjectManagerOptions["scheduleEvents"];
	constructor(options: ProjectManagerOptions) {
		this.#officialAgents = options.officialAgents;
		this.#userSettings = options.userSettings;
		this.apps = options.apps;
		this.store = options.store;
		this.files = new ChatFileStore(options.store.dataDir);
 this.mcp = options.mcp;
		this.sharedBrowser = options.sharedBrowser;
 this.skills = options.skills ?? new ProjectSkillStore(options.store.dataDir);
 this.#homeDir = options.homeDir;
		this.models = options.models;
		this.localServers = options.localServers;
		this.#log = options.log ?? ((message) => console.log(message));
		this.browsers = options.browsers ?? new WorkerBrowserService({ dataDir: options.store.dataDir, log: this.#log });
		this.artifacts = options.artifacts ?? new ArtifactStore({ dataDir: options.store.dataDir, log: this.#log, ...(projectFilesEnabled() ? { validateTour: async (projectId, input) => validateProjectTour(input, (await options.store.require(projectId)).path) } : {}) });
		this.chatPages = new ChatPages({
			artifacts: this.artifacts, log: this.#log,
			finishedJobs: async projectId => (await this.open(projectId)).runtime.threads.finishedJobs(),
			taskTitles: async (projectId, taskIds) => {
				const { runtime } = await this.open(projectId);
				const board = await runtime.harness.snapshot(BoardDoc, runtime.conversation.id, BACKGROUND_CONTEXT);
				return new Map((board?.tasks ?? []).flatMap(({ id, title }) => taskIds.has(id) ? [[id, title]] : []));
			},
		});
		this.#workerPickerProjectDefault = options.workerPickerProjectDefault !== false;
		this.#outsideModelLimit = options.outsideModelLimit !== false;
		this.#projectRepository = options.projectRepository !== false;
		this.#onProjectState = options.onProjectState;
		this.#onArchivedChange = options.onArchivedChange;
		this.#onWorkersState = options.onWorkersState;
		this.#onBoardState = options.onBoardState;
		this.#onOverviewBoardChange = options.onOverviewBoardChange;
		this.#coordinatorOverview = options.coordinatorOverview === true;
		this.#onThreadsState = options.onThreadsState;
		this.#onThreadsMessage = options.onThreadsMessage;
		this.#boardEditDebounceMs = options.boardEditDebounceMs;
		this.#taskFreshness = options.taskFreshness !== false;
  this.#taskActivity = options.taskActivity !== false;
  this.#taskState = options.taskState !== false;
  this.#taskPartStates = options.taskPartStates !== false;
  this.#requestAttention = options.requestAttention !== false;
  this.#answersWorkAndTasks = options.answersWorkAndTasks === true;
  this.#onAnswersChanged = options.onAnswersChanged;
  this.#requestDigest = options.requestDigest !== false;
  this.#taskLive = options.taskLive !== false;
  this.#taskWorkers = this.#taskLive && options.taskWorkers !== false;
  this.#boardWatched = options.boardWatched;
		this.#reportAudit = options.reportAudit !== false;
  this.#taskWatcher = this.#taskLive && options.taskWatcher !== false;
		this.#now = options.now;
		this.#setTimer = options.setTimer;
		this.#scheduleEvents = options.scheduleEvents;
		this.deletions = new CoordinatorDeletions(this, { now: () => this.#clock(), setTimer: options.setTimer,
			drafts: options.drafts, emit: options.onDeletion, log: message => this.#log(message) });
		this.#agentDir = options.agentDir ?? resolveAgentDir();
		this.#configDir = options.configDir ?? resolveConfigDir();
		this.#claudeDir = options.claudeDir ?? resolveClaudeDir();
		this.#memory = options.memory ?? new MemoryStore({ dataDir: options.store.dataDir, log: this.#log });
		this.#memory.onCommit(commit => this.#queueMemoryNotes(commit));
		this.#maintenance = options.maintenance;
		this.#notifications = options.notifications;
		this.#extractions = options.extractions ?? new MemoryExtractionStore({ projects: options.store, log: this.#log });
		this.#schedules = options.schedules;
		this.#activityStore = new ProjectActivityStore(options.store);
		this.#attentionStore = new ProjectAttentionStore((id) => options.store.projectDir(id), (error) => this.#log(`attention save failed: ${errorMessage(error)}`));
		this.#toolCallCapMs = options.toolCallCapMs ?? DEFAULT_TOOL_CALL_CAP_MS;
		this.drain = options.drain ?? new ToolCallDrain({ log: this.#log });
		this.#diskWarnings = () => [...(options.diskWarnings?.() ?? []), ...this.#sessionUpgradeWarnings.values()];
		this.#credentials = options.credentials;
		this.#commandMeter = options.commandMeter;
		this.#storeScrubs = options.storeScrubs;
		this.#onSessionUpgradeLowSpace = options.onSessionUpgradeLowSpace;
		this.#requestLog = options.requestLog;
		this.#usagePauseModels = options.usagePauseModels;
		this.#providerOutages = options.providerOutages;
		this.#drainInvestigation = options.drainInvestigation;
		this.#cacheRetention = options.cacheRetention;
		this.#workFinished = {
			minWorkMs: options.workFinished?.minWorkMs ?? resolveWorkFinishedMs(),
			quietMs: options.workFinished?.quietMs ?? DEFAULT_WORK_QUIET_MS,
		};
		this.#startupRecovery = options.startupRecovery;
		this.#codemodeSandbox = createCodemodeSandbox();
		this.#images = options.images;
		this.linkDetector = options.linkDetector ?? new ProjectLinkDetector();
		this.linkDetector.onChange = (path) => void this.#emitProjectsAt(path);
		const jiraBrowser = new JiraBrowser(this.sharedBrowser);
		this.#refStatus =
			options.refStatus ?? new RefStatusService({ jiraBrowser, jiraSite: () => this.linkDetector.jiraLoginSite(), log: this.#log });
		this.#refDetails =
			options.refDetails ?? new RefDetailsService({ jiraBrowser, jiraSite: () => this.linkDetector.jiraLoginSite(), log: this.#log });
	}

	/** The project directory supplies the catalogue; choices always use the project ID. */
	async #skillCatalogue(projectId: string): Promise<LoadedSkill[]> {
		const project = await this.store.require(projectId);
		return loadAgentContext({ agentDir: this.#agentDir, configDir: this.#configDir,
			claudeDir: this.#claudeDir, cwd: project.path, agentBrowserCommand: this.browsers.availableCommand,
			marketplaceSkills: this.skills.marketplaces.skills(projectId, true),
			...(this.#homeDir === undefined ? {} : { homeDir: this.#homeDir }) }).skills;
	}

	async projectSkills(projectId: string): Promise<ProjectSkill[]> {
		const catalogue = await this.#skillCatalogue(projectId);
		await this.skills.migrate(projectId, catalogue);
		return this.skills.list(projectId, catalogue);
	}

	/** The SKILL.md of a skill the project knows, found by its name and never by a path the client names. */
	async projectSkillText(projectId: string, name: string): Promise<Omit<SkillsProjectTextResponse, "type" | "id">> {
		const skill = (await this.#skillCatalogue(projectId)).find(candidate => candidate.name === name);
		if (skill === undefined) throw new ServerError("not_found", `No skill named ${name}.`);
		const limit = 256 * 1024;
		const handle = await open(skill.path, "r").catch(() => undefined);
		if (handle === undefined) throw new ServerError("not_found", `The file of ${name} cannot be read.`);
		let text: string;
		let truncated: boolean;
		try {
			const buffer = Buffer.alloc(limit + 1);
			const { bytesRead } = await handle.read(buffer, 0, limit + 1, 0);
			truncated = bytesRead > limit;
			text = buffer.subarray(0, Math.min(bytesRead, limit)).toString("utf8");
		} finally { await handle.close(); }
		const entries = await readdir(dirname(skill.path), { withFileTypes: true }).catch(() => []);
		const files = entries.filter(entry => entry.name !== "SKILL.md" && !entry.name.startsWith(".")).slice(0, 60)
			.map(entry => entry.isDirectory() ? `${entry.name}/` : entry.name).sort((left, right) => left.localeCompare(right));
		return { projectId, name: skill.name, path: skill.path, text, truncated, files };
	}

	/** Skills the owner named in a message, each checked against the project's choices; returns what the agent is told. */
	async skillsForMessage(projectId: string, names: readonly string[]): Promise<LoadedSkill[]> {
		const catalogue = await this.#skillCatalogue(projectId);
		const pickable = this.skills.pickable(projectId, catalogue);
		return [...new Set(names)].map(name => {
			const skill = pickable.find(candidate => candidate.name === name);
			if (skill === undefined) throw new ServerError("bad_request", `The skill ${name} is not available to use in this project.`);
			return skill;
		});
	}

	/** The erase of a deleted coordinator's data that keeps this project closed for now. */
	erasing(projectId: string): Promise<void> | undefined {
		return this.#storeScrubs?.running(projectId);
	}

	/** Resolves a project ID to its stored record. */
	async requireProject(projectId: string): Promise<Project> {
		return this.store.require(projectId);
	}

	async summary(project: Project): Promise<ProjectSummary> {
		return this.#summaryOf(project);
	}

	/** Where a project's ticket keys and PR numbers point: the user's settings, else what the host tells. */
	async links(projectId: string): Promise<ProjectLinks> {
		const project = await this.store.require(projectId);
		return project.links ?? (await this.linkDetector.links(project.path));
	}

	/** The live state of a project's refs that this host can read (`refs.status`). */
	async refStatuses(projectId: string, refs: readonly string[]): Promise<RefStatus[]> {
		return this.#refStatus.statuses(refs, await this.links(projectId));
	}

	/** What a ref's card shows, when this host can read it (`refs.details`). */
	async refDetails(projectId: string, ref: string): Promise<RefDetails | null> {
		return this.#refDetails.details(ref, await this.links(projectId));
	}

	/** After supervisor confirmation, upgrade old summaries before admitting clients. This can convert session stores. */
	async prepareAttention(): Promise<void> {
		for (const project of await this.store.list()) {
			try {
				if ((await this.#attentionStore.read(project.id))?.failedCoordinators === undefined) {
					const path = this.store.sessionPath(project.id);
					await this.#maintainBoard(project.id);
					this.#attentionStore.update(project.id, await Bun.file(path).exists()
						? await this.#boardStorage.run({ type: "attention", path, now: this.#clock(), activity: await this.#activityStore.read(project.id) }) : { ...EMPTY_ATTENTION });
				}
				await this.#summaryOf(project);
			} catch (error) {
				this.#log(`project ${project.id}: attention upgrade failed: ${errorMessage(error)}`);
			}
		}
	}

	/** Reclaim legacy space on startup even if a project is never opened. An opening runtime shares the same job. */
	async maintainClosedBoards(): Promise<void> {
		for (const project of await this.store.list()) {
			if (this.#closing) break;
			// An erase rewrites the whole store, so compacting it first would only be done twice.
			if (this.#runtimes.has(project.id) || this.#storeScrubs?.pending(project.id)) continue;
			await this.#maintainBoard(project.id).catch(error => this.#log(`project ${project.id}: board maintenance failed: ${errorMessage(error)}`));
		}
	}

 /** Startup and hourly cleanup, including projects that have not been opened since restart. */
 async sweepFinishedWorkspaces(signal: AbortSignal): Promise<void> {
  const directories = async (path: string) => (await readdir(path, { withFileTypes: true }).catch(() => [])).filter(entry => entry.isDirectory());
  for (const project of await this.store.list()) {
   if (signal.aborted || this.#closing) break;
   if (project.archived === true) continue; // Opening an archived project only to sweep it would start all its watchers.
   try {
    const threads = join(this.store.projectDir(project.id), "threads");
    let hasWorkers = (await directories(this.store.workspacesDir(project.id))).length > 0;
    if (!hasWorkers) for (const thread of await directories(threads)) {
     if ((await directories(join(threads, thread.name, "workers"))).length) { hasWorkers = true; break; }
    }
    if (!hasWorkers || signal.aborted || this.#closing) continue;
    const { runtime } = await this.open(project.id, { patient: true });
    if (!signal.aborted && !this.#closing) await runtime.storage.sweep();
   } catch (error) { this.#log(`project ${project.id}: workspace sweep: ${errorMessage(error)}`); }
  }
 }

	async #maintainBoard(projectId: string): Promise<void> {
		const erasing = this.#storeScrubs?.running(projectId);
		if (erasing) await erasing;
		const result = await this.#boardStorage.maintain(this.store.sessionPath(projectId), this.#coordinatorOverview).catch(error => {
			if (error instanceof LowDiskSpaceError) {
				if (!this.#sessionUpgradeWarnings.has(projectId)) this.#onSessionUpgradeLowSpace?.(projectId, error.message);
				this.#sessionUpgradeWarnings.set(projectId, `Project ${projectId}: ${error.message}`);
			}
			throw error;
		});
		this.#sessionUpgradeWarnings.delete(projectId);
		if (result?.removedDeltas || result?.reclaimedBytes) {
			this.#log(`project ${projectId}: board checkpoint removed ${result.removedDeltas} deltas and reclaimed ${result.reclaimedBytes} bytes`);
		}
		if (result?.vacuumDeferred) this.#log(`project ${projectId}: board disk compaction deferred: ${result.vacuumDeferred}`);
	}

	/** Read the cached sidebar counts without opening projects or probing repositories for a push. */
	async needsYouTotal(includePullRequests = true): Promise<number> {
		const projects = await this.store.list();
		const counts = await Promise.all(projects.map(async project => {
			const entry = this.#runtimes.get(project.id);
			return projectNeedsYouCount(entry?.state ?? "closed", project.archived,
				await this.#activityFor(project.id, entry), await this.#attentionStore.read(project.id));
		}));
		return counts.reduce((sum, count) => sum + count, 0) + (includePullRequests ? this.pullRequests?.needsYouCount() ?? 0 : 0);
	}

	async list(): Promise<ProjectSummary[]> {
		const projects = await this.store.list();
		for (const path of new Set(projects.map((project) => project.path))) this.#repositoryAt(path, true);
		return Promise.all(projects.map((project) => this.#summaryOf(project)));
	}

	#repositoryAt(path: string, refresh = false): Promise<boolean> | undefined {
		if (!this.#projectRepository) return undefined;
		const cached = this.#repositoryByPath.get(path);
		if (!refresh && cached !== undefined) return cached;
		const checking = isRepositoryPath(path);
		this.#repositoryByPath.set(path, checking);
		return checking;
	}

	async add(path: string): Promise<ProjectSummary> {
		const project = await this.store.add(path);
		return this.#summaryOf(project);
	}

	/** Persists a change and applies it to a Harness already open. A closed project picks it up when it opens. */
	async configure(projectId: string, change: ProjectChange): Promise<ProjectSummary> {
		const before = await this.store.require(projectId);
		this.#validateModels(change, before);
		const archiving = change.archived === true && before.archived !== true;
		const unarchiving = change.archived === false && before.archived === true;
		if (archiving) await this.#requireNothingRunning(projectId);
		const project = await this.store.update(projectId, change);
		if (unarchiving) await this.#schedules.resume(projectId);
		if (archiving || unarchiving) {
			try {
				this.#onArchivedChange?.(projectId, archiving);
			} catch (error) {
				this.#log(`project ${projectId}: archive listener failed: ${errorMessage(error)}`);
			}
		}
		// Back to automatic: look again rather than show what was found before the user changed it.
		if (change.links === null) this.linkDetector.forget(project.path);

		this.#requestLog?.warming.invalidate(projectId, "Project settings changed");
		const entry = this.#runtimes.get(projectId);
		// The worker lists decide their model at spawn time, so an updated default applies to the next worker only.
		if (entry !== undefined) entry.project = project;
		if (entry?.runtime !== undefined) {
			if (change.workerModels !== undefined) entry.runtime.workers.projectWorkerModelsChanged();
			try {
    if (change.taskWatcher !== undefined || archiving || unarchiving) await entry.runtime.board.configureTaskWatcher();
				await entry.runtime.conversation.configure(
					{
						model: project.coordinator.model,
						thinkingLevel: project.coordinator.thinkingLevel,
						cwd: project.path,
					},
					BACKGROUND_CONTEXT,
				);
			} catch (error) {
				throw new ServerError(
					"harness_failed",
					`The change was saved but could not be applied to the open project: ${errorMessage(error)}`,
				);
			}
		}
		const summary = await this.#summaryOf(project);
		this.#emit(summary);
		return summary;
	}

	/**
	 * Refuses with `project_busy`, naming what runs, while the coordinator is working, a worker runs or a background
	 * thread runs. Only an open project can be running, so a closed one is never opened for this.
	 */
	async #requireNothingRunning(projectId: string): Promise<void> {
		const entry = this.#runtimes.get(projectId);
		if (entry?.state !== "open" || entry.runtime === undefined) return;
		const runtime = entry.runtime;
		const coordinator = this.#activities.get(projectId)?.coordinator === "working";
		const { workers } = await runtime.workers.list();
		const runningWorkers = workers.filter((worker) => worker.status === "running").length;
		const threads = (await runtime.threads.list(false)).filter((thread) => !thread.main && thread.status === "running").length;
		const running: string[] = [];
		if (coordinator) running.push("the coordinator is working");
		if (runningWorkers > 0) running.push(`${runningWorkers} worker${runningWorkers === 1 ? "" : "s"} ${runningWorkers === 1 ? "is" : "are"} running`);
		if (threads > 0) running.push(`${threads} background thread${threads === 1 ? "" : "s"} ${threads === 1 ? "is" : "are"} running`);
		if (running.length === 0) return;
		throw new ServerError(
			"project_busy",
			`Can't archive this project while ${running.join(" and ")}. Stop them first.`,
			{ coordinator, workers: runningWorkers, threads },
		);
	}

	async catalog(): Promise<ModelCatalog> {
		return describeModels(this.models);
	}

	/**
	 * The project's Harness and coordinator conversation, opening the Harness on first use. A Harness that failed or
	 * closed is reopened instead of answering with a dead handle. While a deleted coordinator's data is being erased from
	 * the store, this throws `project_busy` after a few seconds, unless the caller is `patient` and cannot retry.
	 */
	async open(projectId: string, { patient = false }: { patient?: boolean } = {}): Promise<{ project: Project; runtime: ProjectRuntime }> {
		const project = await this.store.require(projectId);
		const erasing = this.#storeScrubs?.beforeOpen(projectId, patient);
		if (erasing) await erasing;
		if (this.restartHolding) throw new ServerError("bad_request", "Kemiri is restarting for an update. Try again after reconnecting.");
		let entry = this.#runtimes.get(projectId);
		if (entry?.runtime !== undefined && entry.state === "open") return { project, runtime: entry.runtime };
		if (entry?.opening !== undefined) {
			const runtime = await entry.opening;
			return { project: entry.project, runtime };
		}

		if (this.store.isGone(projectId)) throw new ServerError("unknown_project", "This project was deleted.");
		entry = { project, state: "opening" };
		const opening = this.#openRuntime(entry);
		entry.opening = opening;
		this.#runtimes.set(projectId, entry);
		try {
			const runtime = await opening;
			entry.runtime = runtime;
			entry.state = "open";
			entry.opening = undefined;
			await this.#requestLog?.warming.restore(projectId).catch(error => { this.#log(`request log: cache warm restore skipped: ${errorMessage(error)}`); });
			entry.failure = undefined;
			await this.#notify(entry.project);
			return { project: entry.project, runtime };
		} catch (caught) {
			const error = lowDiskError(this.store.sessionPath(projectId), caught);
			vetoUpgradeExpiry(this.store.sessionPath(projectId), error);
			entry.state = "failed";
			entry.opening = undefined;
			entry.failure = errorMessage(error);
			await this.#notify(entry.project, entry.failure);
			throw error;
		}
	}

	/** Main's conversation, or a background thread's when `threadId` names one (`unknown_thread` otherwise). */
	async conversation(
		projectId: string,
		threadId?: string,
	): Promise<{ project: Project; runtime: ProjectRuntime; conversation: Conversation }> {
		const { project, runtime } = await this.open(projectId);
		if (threadId === undefined || threadId === MAIN_THREAD_ID) return { project, runtime, conversation: runtime.conversation };
		return { project, runtime, conversation: await runtime.threads.conversation(threadId) };
	}

	/**
	 * The user typed into a thread: a finished or stopped background thread works again. Main and live threads are
	 * left as they are.
	 */
	async reviveThread(projectId: string, threadId: string | undefined): Promise<void> {
		if (threadId === undefined || threadId === MAIN_THREAD_ID) return;
		const { runtime } = await this.open(projectId);
		await runtime.threads.revive(threadId);
	}

	/** The project's threads, main first; archived ones only when asked for. */
	async threads(projectId: string, includeArchived: boolean): Promise<ThreadSummary[]> {
		const { runtime } = await this.open(projectId);
		return runtime.threads.list(includeArchived);
	}

	async threadSnapshot(projectId: string, includeArchived: boolean) {
		const { runtime } = await this.open(projectId);
		return { threads: await runtime.threads.list(includeArchived), landingTurn: await runtime.threads.landingTurn() };
	}

 legacyLaterThread(projectId: string, thread: ThreadSummary): ThreadSummary {
  return this.#runtimes.get(projectId)?.runtime?.threads.legacyLaterThread(thread) ?? thread;
 }

 legacyLaterProject(project: ProjectSummary): ProjectSummary {
  const legacy = this.#attentionStore.legacy(project.id);
  const source = legacy ?? project.attention;
  if (!source) return project;
  const { laterItems: _, nextLaterAt: _next, ...attention } = source;
  return { ...project, attention, ...(legacy && project.activity ? { activity: { ...project.activity, openQuestions: legacy.questions + legacy.warnings } } : {}) };
 }

	async threadMessages(request: ThreadsMessagesRequest) {
		const { runtime } = await this.open(request.projectId);
		return runtime.threads.messages(request);
	}

	async acknowledgeFailure(projectId: string, failureId: string): Promise<void> {
		const { runtime } = await this.open(projectId);
		return runtime.threads.acknowledgeFailure(failureId);
	}

	async stopThread(projectId: string, threadId: string): Promise<ThreadSummary> {
		const { runtime } = await this.open(projectId);
		return runtime.threads.stopThread(threadId);
	}

	/** A review must not open a project: opening can trigger independent cleanup and migration. */
	openProjectStorage(projectId: string) {
		const entry = this.#runtimes.get(projectId);
		return !this.#closing && entry?.state === "open" ? entry.runtime?.storage : undefined;
	}

	/** Existing runtime snapshots only. No project opens or landing checks for disk measurement. */
	async workspaceStates(): Promise<Record<string, WorkspaceState>> {
		const states: Record<string, WorkspaceState> = {};
		for (const { runtime, state } of this.#runtimes.values()) {
			if (state !== "open" || !runtime) continue;
			const board = await runtime.harness.snapshot(BoardDoc, runtime.conversation.id, BACKGROUND_CONTEXT);
			const threads = Object.values((await runtime.threads.state()).threads);
			for (const thread of threads) {
				states[thread.checkout] = { label: thread.title, updatedAt: thread.updatedAt,
					state: thread.status === "running" ? "running" : thread.archived || thread.status === "done" || thread.status === "stopped" ? "finished" : "idle" };
			}
			for (const owner of [runtime.workers.mainId, ...threads.map(thread => thread.conversationId)]) {
				const { workers } = await runtime.workers.state(BACKGROUND_CONTEXT, owner);
				for (const worker of Object.values(workers)) {
					if (!worker.workspacePath) continue;
					states[worker.workspacePath] = { label: worker.title, updatedAt: worker.updatedAt,
						state: worker.status === "running" ? "running" : workerCleanupReason(worker, board?.tasks ?? []) ? "idle" : "finished" };
				}
			}
		}
		return states;
	}

	async storage(projectId: string): Promise<{ totalBytes: number; items: StorageItem[]; measuredAt: string }> {
		const { runtime } = await this.open(projectId);
		return runtime.storage.list();
	}

	async cleanStorage(
		projectId: string,
		itemIds: readonly string[] | undefined,
	): Promise<{ removed: string[]; freedBytes: number; refused: { id: string; reason: string }[] }> {
		const { runtime } = await this.open(projectId);
		return runtime.storage.clean(itemIds);
	}

	async removeCoordinatorRecords(projectId: string, cleanup: DeletionCleanup) {
		const threads = new Set(cleanup.threadIds);
		const writer = { projectId, threads, conversations: new Set(cleanup.conversationIds),
			removeSoleWriterNotes: cleanup.removeSoleWriterNotes ?? false };
		for (const target of [{ scope: "project", projectId }, { scope: "global" }] as const) {
			if (this.#maintenance) await this.#maintenance.forgetWriter(target, writer);
			else await this.#memory.scope(target).forgetWriter(writer, async () => {});
		}
		await this.#schedules.removeOwners(projectId, threads);
		for (const id of cleanup.scheduleIds) await this.#scheduleEvents?.forget(projectId, id);
		await this.deletions.options.drafts?.removeThreads(projectId, threads);
		if (this.#maintenance) {
			const lessons = (await this.#maintenance.lessons.list(projectId)).filter(row => threads.has(row.threadId ?? "") || cleanup.taskIds.includes(row.taskId ?? ""));
			if (lessons.length) await this.#maintenance.lessons.consume(projectId, lessons.map(row => row.id));
		}
		for (const id of cleanup.answerIds) this.#onAnswersChanged?.(projectId, id, true);
		this.#requestLog?.store.recordings.forget(projectId, cleanup.conversationIds);
		for (const cid of cleanup.conversationIds) this.#requestLog?.warming.invalidate(projectId, "Conversation removed", cid);
		await this.#notifications?.removeCoordinatorAlerts(projectId, cleanup);
	}

	entryHidden(projectId: string, entryId: number) {
		return this.#runtimes.get(projectId)?.runtime?.coordinators.hiddenEntries.has(entryId) ?? false;
	}

	async deletePreview(projectId: string, threadId: string, drafts?: import("./drafts.ts").DraftStore) {
		await this.store.require(projectId);
		await this.#storeScrubs?.beforeRead(projectId);
		return previewCoordinatorDeletion(projectId, threadId, {
			sessionPath: this.store.sessionPath(projectId), files: this.files, browsers: this.browsers,
			artifacts: this.artifacts, memory: this.#memory, schedules: this.#schedules, drafts,
			admin: this.admin, log: this.#requestLog?.store, notifications: this.#notifications,
		});
	}

	async archiveThread(projectId: string, threadId: string, archived: boolean, moveTasksTo?: string, operationId?: string, schedules?: "move" | "disable"): Promise<ThreadSummary> {
		const { runtime } = await this.open(projectId);
		if (archived) this.#requestLog?.warming.invalidate(projectId, "Thread archived", Number((await runtime.threads.conversation(threadId)).id));
		return runtime.threads.archive(threadId, archived, moveTasksTo, operationId, schedules);
	}

	/**
	 * Compact the coordinator now, with the coordinator's own summary (see `compaction.ts`). Resolves once the compaction
	 * is admitted: it summarizes while the conversation keeps working, and the summary lands as a `pi.compaction` entry.
	 */
	async compact(projectId: string, instructions?: string, threadId?: string): Promise<void> {
		const project = await this.store.require(projectId);
		if (project.coordinator.model === null) {
			throw new ServerError(
				"no_coordinator_model",
				"This project has no coordinator model, so there is nothing to compact with. Set one with projects.configure.",
				{ projectId: project.id },
			);
		}
		const { conversation } = await this.conversation(projectId, threadId);
		this.#requestLog?.warming.invalidate(projectId, "Compaction started", Number(conversation.id));
		await conversation.compact(instructions, BACKGROUND_CONTEXT);
	}

	/** A worker's conversation, which clients watch and page read-only; looked up in `threadId`'s workers (main's by default). */
	async workerConversation(
		projectId: string,
		workerId: string,
		threadId?: string,
	): Promise<{ project: Project; runtime: ProjectRuntime; conversation: Conversation }> {
		const { project, runtime, conversation: owner } = await this.conversation(projectId, threadId);
		const conversation = await runtime.workers.conversation(workerId, owner.id);
		if (conversation === undefined) {
			throw new ServerError("unknown_worker", `No worker "${workerId}" in this project`, { workerId });
		}
		return { project, runtime, conversation };
	}

	/**
	 * What a restart would interrupt now: coordinator conversations with a run in progress, workers whose durable status
	 * is `running`, across the projects open in this process, and the tool calls executing in any of them. A closed project runs nothing, so this never opens one and
	 * costs two document snapshots per open project (both are reads of state the Harness keeps in memory).
	 */
	async busy(): Promise<BusyState> {
		const open = [...this.#runtimes.values()].filter(
			(entry): entry is RuntimeEntry & { runtime: ProjectRuntime } => entry.state === "open" && entry.runtime !== undefined,
		);
		// An opening harness may resume queued work; finish opening before declaring the backend idle.
		const opening = [...this.#runtimes.values()].filter(entry => entry.state === "opening").length;
		const busy: BusyState = { conversations: opening, workers: 0, toolCalls: this.drain.toolCalls };
		for (const entry of open) {
			const runtime = entry.runtime;
			// Main and every background thread: each is a coordinator conversation with workers of its own.
			for (const place of runtime.coordinators.places()) {
				const [live, workers] = await Promise.all([
					runtime.harness.snapshot(LiveDoc, place.conversationId as Conversation["id"], BACKGROUND_CONTEXT),
					runtime.workers.state(BACKGROUND_CONTEXT, place.conversationId),
				]);
				// `pi.live`'s `run` is present exactly while the conversation has a run in progress.
				if (live?.run !== undefined) busy.conversations += 1;
				for (const record of Object.values(workers.workers)) {
					if (record.status === "running") busy.workers += 1;
				}
			}
		}
		return busy;
	}

	/**
	 * The project's workers with their live status, and the worker model the project starts from: every thread's, or
	 * one thread's when `threadId` names it.
	 */
	async workers(projectId: string, threadId?: string): Promise<{ workers: WorkerSummary[]; defaults: WorkerDefaults }> {
		const { runtime } = await this.open(projectId);
		if (threadId !== undefined && threadId !== MAIN_THREAD_ID && (await runtime.threads.record(threadId)) === undefined) {
			throw new ServerError("unknown_thread", `No thread "${threadId}" in this project`, { threadId });
		}
		return runtime.workers.list(threadId);
	}

	/** Remember the worker model the user picked with a message, so workers started from now on use it. */
	async rememberWorkerDefaults(
		projectId: string,
		change: { model?: ModelRef | null; thinkingLevel?: ThinkingLevel | null },
	): Promise<void> {
		const { runtime } = await this.conversation(projectId);
		if (change.model !== undefined && change.model !== null) this.#requireModel(change.model);
		await runtime.workers.rememberDefaults(change);
	}

	/** Set the worker model the project starts from, without a message; the worker watch pushes `workers.state`. */
	async setWorkerDefaults(projectId: string, defaults: WorkerDefaults): Promise<WorkerDefaults> {
		await this.store.require(projectId);
		if (defaults.model !== null) this.#requireModel(defaults.model);
		const { runtime } = await this.conversation(projectId);
		return runtime.workers.setDefaults(defaults);
	}

	artifactLibrary(request: ArtifactsLibraryRequest) {
		const now = this.#clock();
		return artifactLibrary(this.store, this.artifacts, request, async (projectId, taskIds) => {
			const runtime = this.#runtimes.get(projectId)?.runtime;
			if (runtime) {
				const board = await runtime.harness.snapshot(BoardDoc, runtime.conversation.id, BACKGROUND_CONTEXT);
				return artifactBoardFacts(board, projectId, taskIds, now);
			}
			// The library spans projects: one being erased goes without its task titles for a moment.
			if (this.#storeScrubs?.running(projectId)) return [];
			return this.#boardStorage.run({ type: "artifact-tasks", path: this.store.sessionPath(projectId),
				projectId, taskIds: [...taskIds], now });
		});
	}

	/** Task evidence can be read on an unopened project, without resuming its conversations. */
	async requestPartIds(projectId: string, taskId: string): Promise<string[]> {
		const runtime = this.#runtimes.get(projectId)?.runtime;
		if (runtime) {
			const board = await runtime.harness.snapshot(BoardDoc, runtime.conversation.id, BACKGROUND_CONTEXT);
			return requestPartIds(board?.tasks ?? [], taskId);
		}
		await this.#storeScrubs?.beforeRead(projectId);
		return this.#boardStorage.run({ type: "request-parts", path: this.store.sessionPath(projectId), taskId });
	}

	artifactTrail(projectId: string, artifactId: string) {
		return artifactTrail(this.store, this.artifacts, projectId, artifactId, async artifact => {
			await this.#storeScrubs?.beforeRead(projectId);
			return this.#boardStorage.run({
				type: "artifact-trail", path: this.store.sessionPath(projectId), projectId, artifact, now: this.#clock(),
			});
		});
	}

	/** The project's board; archived tasks only when asked for. */
	async board(projectId: string, includeArchived: boolean, withRequestAttention = true, withLater = true): Promise<Board> {
		const { runtime } = await this.open(projectId);
		return runtime.board.get(includeArchived, withRequestAttention, withLater);
	}

 async coordinatorOverview(projectId: string, coordinatorId: string | null, withLater = false) {
  const { runtime } = await this.open(projectId);
  if (coordinatorId !== null && coordinatorId !== MAIN_THREAD_ID && (await runtime.threads.record(coordinatorId))?.kind !== "coordinator") {
   throw new ServerError("unknown_thread", `No coordinator "${coordinatorId}" in this project`, { threadId: coordinatorId });
  }
  const now = this.#clock();
  const coordinatorOf = (owner?: string | null) => runtime.board.coordinatorId(owner);
  const [inputs, threads, schedules] = await Promise.all([runtime.board.overviewInputs(now, withLater), runtime.threads.list(true), this.#schedules.list(projectId)]);
  const usage = this.#requestLog?.store.overviewUsage(projectId, overviewWeekStart(now), now, coordinatorOf, threads.filter(thread => thread.kind === "coordinator").map(thread => thread.id));
  const firstEstimates = new Map<string, SavedOverviewEstimate>();
  const overview = buildCoordinatorOverview({ ...inputs, withLater, scope: { projectId, coordinatorId }, now, coordinatorOf, threads, schedules, firstEstimates, ...(usage && { usage }) });
  if (firstEstimates.size) await runtime.harness.commit(tx => rememberOverviewEstimates(tx, runtime.conversation.id, firstEstimates), BACKGROUND_CONTEXT);
  return overview;
 }

	async markBoardReportStale(projectId: string, input: { taskId: string; sections?: readonly ("results" | "next")[] | undefined; reason?: string | undefined }, withRequestAttention = true, withLater = true) {
		const { runtime } = await this.open(projectId);
		return runtime.board.markReportStale(input.taskId, input.sections, input.reason, withRequestAttention, withLater);
	}

	/** A board task's snapshots, oldest first; `unknown_task` when the board has no such task. */
	async boardTaskHistory(projectId: string, taskId: string): Promise<BoardTaskSnapshot[]> {
		const { runtime } = await this.open(projectId);
		return runtime.board.history(taskId);
	}

	/** A board task's timeline and feedback; `unknown_task` when the board has no such task. */
	async boardTaskTimeline(projectId: string, taskId: string, kinds?: readonly BoardTimelineKind[], grouped = false, includeDelivery = false, withRequestDigest = false) {
		const { runtime } = await this.open(projectId);
		const timeline = await runtime.board.timeline(taskId, kinds, grouped);
		if (!includeDelivery) return timeline;
		try {
			const partIds = withRequestDigest ? await this.requestPartIds(projectId, taskId) : [];
			const changes = await runtime.taskChanges.delivery(taskId, partIds);
			if (!changes) return timeline;
			const deployment = await runtime.board.taskDeployment(taskId);
			return { ...timeline, delivery: { ...changes, ...(deployment === undefined ? {} : { deployment }) } };
		} catch (error) {
			this.#log(`project ${projectId}: task delivery read failed: ${errorMessage(error)}`);
			return timeline;
		}
	}

	/** The user sets a feedback entry's state (dismisses or reopens it). */
	async setBoardFeedback(
		projectId: string,
		input: { taskId: string; feedbackId: string; state: BoardFeedbackState; note?: string | undefined },
	): Promise<BoardFeedback> {
		const { runtime } = await this.conversation(projectId);
		return runtime.board.setFeedback(input);
	}

	/** Record the user's message about a task as feedback on it; answers the entry whose ID goes in the message. */
	async recordBoardFeedback(
		projectId: string,
		input: { taskId: string; text: string; images: number; threadId: string; requestId: string },
	) {
		const { runtime } = await this.open(projectId);
		return runtime.board.recordFeedbackWithQuestionChecks(input);
	}

	/** Refuse a message about a task the board does not have, with `unknown_task`. */
	async requireBoardTask(projectId: string, taskId: string): Promise<void> {
		const { runtime } = await this.open(projectId);
		await runtime.board.requireTask(taskId);
	}

	async saveBoardTask(
		projectId: string,
		input: { taskId?: string | undefined; expectedRevision?: number | undefined; task: BoardTaskInput; ownerThreadId?: string | null | undefined; openParts?: "close" | "follow_up" | undefined; note?: string | undefined },
		withRequestAttention = true, withLater = true,
	): Promise<BoardTask> {
		const { runtime } = await this.conversation(projectId);
		return runtime.board.saveTask(input, "user", withRequestAttention, withLater);
	}

	async reorderBoardTasks(projectId: string, taskIds: readonly string[]): Promise<void> {
		const { runtime } = await this.conversation(projectId);
		await runtime.board.reorder(taskIds);
	}

 async clarifyBoardQuestion(projectId: string, input: { questionId: string; expectedRevision: number; text: string }): Promise<BoardQuestion> {
  const { runtime } = await this.conversation(projectId);
  return runtime.board.clarify(input);
 }

	async answerBoardQuestion(
		projectId: string,
		input: { questionId: string; expectedRevision: number; answer: string },
	): Promise<BoardQuestion> {
		const { runtime } = await this.conversation(projectId);
		return runtime.board.answer(input);
	}

	/** One project's schedules, read without opening it, and the timezone they run in. */
	async schedules(projectId: string): Promise<{ schedules: Schedule[]; timezone: string }> {
		const project = await this.store.require(projectId);
		return {
			schedules: await this.#schedules.list(project.id),
			timezone: this.#schedules.timezone,
		};
	}

	/** Create or replace a schedule the owner saved. Legacy General schedules do not open the project. */
	async saveSchedule(projectId: string, input: ScheduleInput, scheduleId?: string): Promise<Schedule> {
		const project = await this.store.require(projectId);
		const options = { createdBy: "user" as const, ...(scheduleId === undefined ? {} : { scheduleId }) };
		const previous = scheduleId === undefined ? undefined : await this.#schedules.find(projectId, scheduleId);
		const owner = input.ownerThreadId ?? previous?.ownerThreadId ?? MAIN_THREAD_ID;
		if (owner === MAIN_THREAD_ID) return this.#schedules.save(project.id, input, options);
		const { runtime } = await this.open(projectId);
		return runtime.schedules.save(input, options);
	}

	async deleteSchedule(projectId: string, scheduleId: string): Promise<void> {
		const project = await this.store.require(projectId);
		await this.#schedules.delete(project.id, scheduleId);
	}

	/** Run a schedule now, opening the project if it was closed. */
	async runSchedule(projectId: string, scheduleId: string): Promise<ScheduleRun> {
		const { runtime } = await this.open(projectId);
		if (this.restartHolding) throw new Error("Kemiri is restarting for an update");
		return runtime.schedules.runNow(scheduleId);
	}

	/**
	 * A schedule came due: open the project and let it start the worker. A project that cannot open is recorded `failed`
	 * with the reason and its next run moves on, so the clock cannot spin on the same failure.
	 */
	async fireSchedule(projectId: string, scheduleId: string, trigger: "schedule" | "catch-up"): Promise<void> {
		const schedule = await this.#schedules.find(projectId, scheduleId);
		if (schedule === undefined) return;
		// Archived since the clock read it: the slot is not run, and it is not recorded either.
		if ((await this.store.load(projectId))?.archived === true) return;
		const stored = schedule.nextRunAt === null ? Number.NaN : Date.parse(schedule.nextRunAt);
		const due = Number.isFinite(stored) ? stored : this.#clock();
		try {
			const { runtime } = await this.open(projectId, { patient: true });
			if (this.restartHolding) return;
			await runtime.schedules.fire(schedule, trigger, due);
		} catch (error) {
			const message = errorMessage(error);
			this.#log(`project ${projectId}: schedule ${scheduleId} could not run: ${message}`);
			const next = nextRunAfter(
				schedule.spec,
				this.#clock(),
				this.#schedules.timezone,
				Date.parse(schedule.createdAt) || this.#clock(),
			);
			await this.#schedules
				.recordRun(
					projectId,
					scheduleId,
					{ at: new Date(due).toISOString(), trigger, outcome: "failed", workerId: null, message },
					{ nextRunAt: next === undefined ? null : new Date(next).toISOString() },
				)
				.catch((error: unknown) => {
					this.#log(`project ${projectId}: could not record the failed run: ${errorMessage(error)}`);
				});
		}
	}

	/**
	 * The poller of event schedules, set by the server once it exists. A run by hand on an event rule goes through it,
	 * since it reads GitHub for every request not handled yet.
	 */
	scheduleEvents: ScheduleEventPoller | undefined;
	pullRequests?: import("./pull-requests.ts").PullRequestReader;
	pullReview?: import("./pull-review.ts").PullReviewService;
	pullReviewNotes?: import("./pull-review-notes.ts").PullReviewNotesService;
	pullReviewSubmit?: import("./pull-review-submit.ts").PullReviewSubmitService;

	/** An event schedule's request is new: open the project and start its run. Throws when the project cannot open. */
	async fireScheduleEvent(
		projectId: string,
		scheduleId: string,
		request: ReviewRequest,
		options: FireEventOptions,
	): Promise<ScheduleRun> {
		const schedule = await this.#schedules.find(projectId, scheduleId);
		if (schedule === undefined) throw new ServerError("unknown_schedule", `No schedule "${scheduleId}" in this project`, { scheduleId });
		const { runtime } = await this.open(projectId, { patient: true });
		if (this.restartHolding) throw new Error("Kemiri is restarting for an update");
		return runtime.schedules.fireEvent(schedule, request, options);
	}

	/** The clock the schedules read: the fake one in tests, `Date.now` otherwise. */
	#clock(): number {
		return this.#now === undefined ? Date.now() : this.#now();
	}

	/** The agent directory whose AGENTS.md and skills every conversation reads. */
	get agentDir(): string {
		return this.#agentDir;
	}

	/** The harness's config directory, whose SYSTEM.md and APPEND_SYSTEM.md apply unless the project has its own. */
	get configDir(): string {
		return this.#configDir;
	}

	/** Claude Code's home, whose skills and `.claude/skills` every conversation is also offered. */
	get claudeDir(): string {
		return this.#claudeDir;
	}

	async #queueMemoryNotes({ target, change, topics }: MemoryCommit): Promise<void> {
		const writerProject = change.source?.projectId;
		const writer = change.source?.conversationId;
		const writerRuntime = writerProject ? this.#runtimes.get(writerProject)?.runtime : undefined;
		const writerId = change.coordinatorId ?? (writer ? writerRuntime?.coordinators.threadIdOf(writer) : undefined);
		const roster = await writerRuntime?.threads.state();
		const namedCoordinator = writerId === MAIN_THREAD_ID ? roster?.main.title ?? "General" : writerId ? roster?.threads[writerId]?.title : undefined;
		const writerLabel = writerId ?
			noteField(namedCoordinator && namedCoordinator !== writerId ? `${namedCoordinator} (${writerId})` : writerId) : "the owner";
		const notes: PendingCoordinatorNote[] = change.kind === "maintenance"
			? [{ channel: "memory", key: `${target.scope}:maintenance:${change.commit}`, line: `${target.scope}: maintenance updated ${change.files.length} ${change.files.length === 1 ? "topic" : "topics"}.` }]
			: topics.map(({ fileId, title, sections, kind }) => ({ channel: "memory", key: `${target.scope}:${fileId}`,
				display: `${target.scope === "global" ? "global:" : ""}${fileId}: ${noteField(title, 72)}, by ${noteField(namedCoordinator ?? writerId ?? "the owner", 48)}`,
				line: `${target.scope}:${fileId} — "${noteField(title)}" (${kind}${sections.length ? `: ${noteField(sections.join(", "))}` : ""}, by ${writerLabel})` }));
		if (!notes.length) return;
		await Promise.all([...this.#runtimes.entries()].map(async ([projectId, entry]) => {
			if (!entry.runtime || (target.scope === "project" && target.projectId !== projectId)) return;
			const { harness, threads } = entry.runtime;
			await harness.commit(tx => threads.queueCoordinatorNotes(tx, notes, projectId === writerProject ? writer ?? undefined : undefined), BACKGROUND_CONTEXT);
		}));
	}

	/** The backend's memory scopes, global and per project. */
	get memory(): MemoryStore {
		return this.#memory;
	}

	/** The per-project activity files: what a project was doing, kept across restarts. */
	get activityStore(): ProjectActivityStore {
		return this.#activityStore;
	}

	/** A project's memory topics, most recently updated first. A closed project's memory is read the same way. */
	async listMemory(
		scope: MemoryScope,
		projectId: string | undefined,
		includeArchived: boolean,
	): Promise<MemoryFileSummary[]> {
		const id = scope === "project" ? await this.#memoryProjectId(projectId) : undefined;
		return this.#memory.list(scope, id, { includeArchived });
	}

	async readMemory(scope: MemoryScope, projectId: string | undefined, fileId: string): Promise<MemoryFile> {
		const id = scope === "project" ? await this.#memoryProjectId(projectId) : undefined;
		return this.#memory.read(scope, id, fileId);
	}

	async editMemorySection({ scope, projectId, fileId, heading, text, expectedRevision }: MemorySectionEditRequest): Promise<void> {
		const target = scope === "project" ? { scope, projectId: await this.#memoryProjectId(projectId) } : { scope };
		await this.#memory.write({ target, fileId, heading, text, expectedRevision, byOwner: true });
	}

	async searchMemory(options: {
		query: string;
		scope: MemoryScope | "both";
		projectId?: string;
		tags?: readonly string[];
		includeArchived?: boolean;
		limit: number;
	}): Promise<MemorySearchHit[]> {
		const projectId =
			options.scope === "global" || options.projectId === undefined
				? options.projectId
				: await this.#memoryProjectId(options.projectId);
		return this.#memory.search({ ...options, projectId });
	}

	async memoryHistory(scope: MemoryScope, projectId: string | undefined, limit: number): Promise<MemoryChange[]> {
		const id = scope === "project" ? await this.#memoryProjectId(projectId) : undefined;
		const changes = await this.#memory.history(scope, id, limit);
		return Promise.all(changes.map(async change => {
			const source = change.source;
			if (!source?.projectId || source.conversationId === null) return change;
			const runtime = this.#runtimes.get(source.projectId)?.runtime;
			const coordinatorId = change.coordinatorId ?? runtime?.coordinators.threadIdOf(source.conversationId);
			if (!coordinatorId) return change;
			const roster = await runtime?.threads.state();
			const coordinatorTitle = coordinatorId === MAIN_THREAD_ID ? roster?.main.title ?? "General" : roster?.threads[coordinatorId]?.title ?? coordinatorId;
			return { ...change, coordinatorId, coordinatorTitle };
		}));
	}

	/** Revert one extraction or maintenance change; a later change to the same files refuses it with `memory_conflict`. */
	async undoMemory(scope: MemoryScope, projectId: string | undefined, commit: string): Promise<MemoryChange> {
		const id = scope === "project" ? await this.#memoryProjectId(projectId) : undefined;
		return this.#memory.undo(scope, id, commit);
	}

	/** A scope's maintenance state and what this backend's maintenance is set to. */
	async memoryStatus(
		scope: MemoryScope,
		projectId: string | undefined,
	): Promise<{ status: MemoryScopeStatus; maintenance: MemoryMaintenanceSettings; timezone: string }> {
		const maintenance = this.#requireMaintenance();
		const target = await maintenance.target(scope, projectId);
		return {
			status: await maintenance.status(target),
			maintenance: await maintenance.settings(),
			timezone: this.#schedules.timezone,
		};
	}

	/** Run maintenance on one scope now; it answers once the run has started. */
	async maintainMemory(scope: MemoryScope, projectId: string | undefined): Promise<void> {
		const maintenance = this.#requireMaintenance();
		await maintenance.maintain(await maintenance.target(scope, projectId));
	}

	async memorySettings(): Promise<MemoryMaintenanceSettings> {
		return this.#requireMaintenance().settings();
	}

	async setMemorySettings(input: MemoryMaintenanceSettings): Promise<MemoryMaintenanceSettings> {
		return this.#requireMaintenance().setSettings(input);
	}

	#requireMaintenance(): MemoryMaintenanceService {
		if (this.#maintenance === undefined) {
			throw new ServerError("internal", "Memory maintenance is not available in this server");
		}
		return this.#maintenance;
	}

	/** The project a memory request names, so a scope is never created for a project this backend does not have. */
	async #memoryProjectId(projectId: string | undefined): Promise<string> {
		if (projectId === undefined) {
			throw new ServerError("bad_request", "projectId is required for the project memory scope");
		}
		return (await this.store.require(projectId)).id;
	}

	/**
	 * A conversation's context: where its tools run, the system prompt the next request would be sent with, its tools, the
	 * AGENTS.md files in that prompt and the skills it may read. The coordinator's unless `workerId` names a worker.
	 */
	async context(projectId: string, workerId?: string, threadId?: string): Promise<ConversationContext> {
		const { project, runtime, conversation } =
			workerId === undefined
				? await this.conversation(projectId, threadId)
				: await this.workerConversation(projectId, workerId, threadId);
		return this.#readContext(project, runtime, conversation, workerId ?? null, threadId ?? MAIN_THREAD_ID);
	}

	/**
	 * Recompute a conversation's context whenever its transcript or its agent settings change, and call `onChange` only
	 * when the result differs: a skill gets read, a turn re-renders the prompt from edited files, tools change. Resolves
	 * to a stop function.
	 */
	async watchContext(
		projectId: string,
		workerId: string | undefined,
		onChange: (context: ConversationContext) => void,
		threadId?: string,
	): Promise<() => Promise<void>> {
		const { project, runtime, conversation } =
			workerId === undefined
				? await this.conversation(projectId, threadId)
				: await this.workerConversation(projectId, workerId, threadId);
		const thread = threadId ?? MAIN_THREAD_ID;
		const handle = await conversation.watch(BACKGROUND_CONTEXT, { min: 1, max: 1 });
		let published: string | undefined;
		let lastEntries = handle.value.entries;
		let lastAgentDoc = handle.value.docs["pi.agent"];
		let lastAgentJson = JSON.stringify(lastAgentDoc ?? null);
		let lastCompacting = compactingCount(handle.value);
		let signal = contextSignal(handle.value, lastAgentJson);
		let stopped = false;
		let running = false;
		let dirty = false;
		let lastRunAt = 0;
		let timer: ReturnType<typeof setTimeout> | undefined;

		const publish = async (): Promise<void> => {
			if (stopped) return;
			if (running) {
				dirty = true;
				return;
			}
			running = true;
			try {
				do {
					dirty = false;
					lastRunAt = Date.now();
					const context = await this.#readContext(project, runtime, conversation, workerId ?? null, thread);
					const encoded = JSON.stringify(context);
					if (encoded === published) continue;
					published = encoded;
					if (stopped) return;
					onChange(context);
				} while (dirty && !stopped);
			} catch (error) {
				this.#log(`project ${projectId}: context watch failed: ${errorMessage(error)}`);
			} finally {
				running = false;
			}
		};

		/** One recomputation now, or after the throttle if one ran recently; a pending timer already covers new commits. */
		const schedule = (): void => {
			if (stopped || timer !== undefined) return;
			const delay = Math.max(0, lastRunAt + CONTEXT_PUSH_INTERVAL_MS - Date.now());
			timer = setTimeout(() => {
				timer = undefined;
				void publish();
			}, delay);
			timer.unref?.();
		};

		// The caller has just read the context, so the first recomputation only records it: nothing changes yet.
		try {
			published = JSON.stringify(await this.#readContext(project, runtime, conversation, workerId ?? null, thread));
		} catch (error) {
			await handle.stop().catch(() => undefined);
			throw error;
		}
		lastRunAt = Date.now();
		const stopSettings = this.#userSettings?.onCompactionChanged(schedule);
		const dispose = (): void => {
			if (stopped) return;
			stopped = true;
			stopSettings?.();
			if (timer !== undefined) clearTimeout(timer);
			timer = undefined;
		};
		void handle.closed.then(dispose);
		handle.start(async (call) => {
			if (call.kind === "failed") throw call.error;
			const value = call.value;
			// Streamed output commits many times per answer; only a finished entry, compaction count, or agent-settings change can matter.
			const compacting = compactingCount(value);
			if (value.entries === lastEntries && value.docs["pi.agent"] === lastAgentDoc && compacting === lastCompacting) return;
			lastEntries = value.entries;
			lastCompacting = compacting;
			if (value.docs["pi.agent"] !== lastAgentDoc) {
				lastAgentDoc = value.docs["pi.agent"];
				lastAgentJson = JSON.stringify(lastAgentDoc ?? null);
			}
			const next = contextSignal(value, lastAgentJson);
			if (next === signal) return;
			signal = next;
			schedule();
		});
		return async () => {
			dispose();
			await handle.stop().catch(() => undefined);
		};
	}

	#readContext(
		project: Project,
		runtime: ProjectRuntime,
		conversation: Conversation,
		workerId: string | null,
		threadId: string,
	): Promise<ConversationContext> {
		return readConversationContext({
			project,
			workerId,
			threadId,
			conversation,
			harness: runtime.harness,
			registry: runtime.registry,
			agentDir: this.#agentDir,
			configDir: this.#configDir,
			claudeDir: this.#claudeDir,
			usage: runtime.usage,
			...(this.#requestLog === undefined
				? {}
				: { activity: (id: number) => this.#requestLog?.store.conversationActivity(project.id, id, Date.now()) }),
			skills: this.skills,
			agentBrowserCommand: this.browsers.availableCommand,
			role: runtime.role,
			...(this.#homeDir === undefined ? {} : { homeDir: this.#homeDir }),
		});
	}

	async closeAll(): Promise<void> {
		await Promise.all([this.deletions.shutdown(), this.projectDeletions?.shutdown()]);
		this.#closing = true;
		for (const timer of this.#attentionTimers.values()) clearTimeout(timer);
		this.#attentionTimers.clear();
		const entries = [...this.#runtimes.values()];
		this.#runtimes.clear();
		await Promise.allSettled(entries.map(entry => this.#closeEntry(entry)));
		await Promise.allSettled([
			this.#boardStorage.close(),
			this.browsers.sweep(),
			this.#attentionStore.flush(),
			// A script in flight resumes with the next process's sandbox (pi-durable's codemode docs), so closing this one is
			// not an outcome for it; this only frees the worker-thread pool.
			this.#codemodeSandbox.close().catch((error: unknown) => {
				this.#log(`codemode sandbox: close failed: ${errorMessage(error)}`);
			}),
		]);
	}

	isOpen(projectId: string): boolean { return this.#runtimes.has(projectId); }

	/** Close one project whose deletion is final, and drop what this process remembers of it. */
	async closeDeletedProject(projectId: string): Promise<void> {
		const entry = this.#runtimes.get(projectId);
		this.#runtimes.delete(projectId);
		clearTimeout(this.#attentionTimers.get(projectId));
		this.#attentionTimers.delete(projectId);
		if (entry) {
			// Turns first, so no agent starts another tool or worker while the services stop.
			await entry.opening?.catch(() => undefined);
			await entry.runtime?.harness.close(BACKGROUND_CONTEXT).catch(() => undefined);
			await this.#closeEntry(entry);
			for (const cache of [this.#activities, this.#sessionUpgradeWarnings]) cache.delete(projectId);
			if (!(await this.store.list()).some(project => project.path === entry.project.path)) {
				this.#repositoryByPath.delete(entry.project.path);
				this.linkDetector.forget(entry.project.path);
			}
		}
	}

	async #closeEntry(entry: RuntimeEntry): Promise<void> {
		if (entry.opening !== undefined) await entry.opening.catch(() => undefined);
		const runtime = entry.runtime;
		if (runtime === undefined) return;
		this.#requestLog?.warming.unregister(entry.project.id, true);
		await entry.stopExtraction?.().catch(() => undefined);
		entry.stopStartupRecovery?.();
		await entry.stopWorkFinished?.().catch(() => undefined);
		entry.stopMcp?.();
		entry.stopAdmin?.();
		entry.stopSharedBrowser?.();
		await entry.stopWorkersWatch?.().catch(() => undefined);
		await entry.stopBoardWatch?.().catch(() => undefined);
		await entry.stopThreads?.().catch(() => undefined);
		await runtime.storage.stop().catch(() => undefined);
		await runtime.workers.stopWorkspaceCleanups().catch(() => undefined);
		await entry.stopTaskChanges?.().catch(() => undefined);
		await runtime.board.stop().catch(() => undefined);
		await runtime.activity.stop().catch(() => undefined);
		// Nothing runs once this process is done: the next process must not read a stale `working`.
		const closed = idleActivity(this.#activities.get(entry.project.id) ?? DEFAULT_ACTIVITY);
		this.#activities.set(entry.project.id, closed);
		await this.#activityStore.write(entry.project.id, closed).catch((error: unknown) => {
			this.#log(`project ${entry.project.id}: could not save activity: ${errorMessage(error)}`);
		});
		await runtime.harness.close(BACKGROUND_CONTEXT).catch((error: unknown) => {
			this.#log(`project ${entry.project.id}: close failed: ${errorMessage(error)}`);
		});
	}

	/** Force-terminate background storage workers and free the codemode sandbox if graceful close timed out. */
	forceClose(): void {
		this.#closing = true;
		for (const timer of this.#attentionTimers.values()) clearTimeout(timer);
		this.#attentionTimers.clear();
		this.#boardStorage.forceClose();
		void this.#codemodeSandbox.close().catch(() => undefined);
	}

	#validateModels(change: ProjectChange, before: Project): void {
		if (change.coordinatorModel !== undefined && change.coordinatorModel !== null) {
			this.#requireModel(change.coordinatorModel, false);
		}
		for (const ref of change.workerModels ?? []) {
			// Removing one retired catalogue entry must work even if another remains in the saved list.
			if (!before.workerModels.some(model => model.provider === ref.provider && model.modelId === ref.modelId)) this.#requireModel(ref);
		}
  if (change.taskWatcher?.mode === "model") {
   if (!change.taskWatcher.model) throw new ServerError("bad_request", "Live news model mode requires a model");
   this.#requireModel(change.taskWatcher.model);
  }
		if (change.reportAudit?.mode === "model") {
			if (!change.reportAudit.model) throw new ServerError("bad_request", "Report audit model mode requires a model");
			this.#requireModel(change.reportAudit.model, false);
		}
	}

	#requireModel(ref: ModelRef, allowWorkerOnly = true): void {
		if (!allowWorkerOnly && isWorkerOnlyModel(this.models, ref)) throw new ServerError("bad_request", "Official-agent models run only in worker conversations.");
		if (findModel(this.models, ref) === undefined) {
			throw new ServerError("unknown_model", `Model no longer available: ${ref.provider}/${ref.modelId}. Choose another model.`);
		}
	}

	async #openRuntime(entry: RuntimeEntry): Promise<ProjectRuntime> {
		const project = entry.project;
		const images = await this.#resolveImages();
		const registry: Registry = createRegistry();
		let role: (id: number) => Promise<SkillRole> = async () => "coordinator";
		registry.install(createCodingTools(images === undefined ? {} : { images }));
		// Externalizes tool-result screenshots into per-conversation attachment storage and re-hydrates them before model requests.
		registry.install(createTranscriptImagesExtension({ projectId: project.id, files: this.files, images }));
		// Caps the coordinator's own bash/powershell calls so a slow or polling command can never keep it unreachable;
		// removed for workers below, who keep the tools' own timeouts.
		const toolCaps = createToolCapExtension({ capMs: this.#toolCallCapMs });
		registry.install(toolCaps);
		// Every conversation of the project reads its own cwd's AGENTS.md and skills through these sections, so a worker
		// created later selects the extension with the rest of the coordinator's and picks up its workspace's files.
		registry.install(
			createAgentContextExtension({
				userName: () => this.#userSettings?.get().userName ?? "",
				readerTimezone: () => this.#userSettings?.readerTimezone,
				now: () => this.#now === undefined ? Date.now() : this.#now(),
				projectId: project.id,
				skills: this.skills,
				agentBrowserCommand: this.browsers.availableCommand,
				role: id => role(id),
				...(this.#homeDir === undefined ? {} : { homeDir: this.#homeDir }),
				agentDir: this.#agentDir,
				configDir: this.#configDir,
				claudeDir: this.#claudeDir,
			}),
		);
		// Gives read/edit/write the AGENTS.md of the folders they actually touch — below cwd, or down from a file's own
		// repository root when it sits outside cwd entirely — not only the ones from the root down to cwd the section
		// above carries; kept for workers too, unlike the tool call cap.
		registry.install(
			createFolderContextExtension({
				agentDir: this.#agentDir,
				configDir: this.#configDir,
				claudeDir: this.#claudeDir,
			}),
		);

		let registeredCoordinators: Coordinators | undefined;
		const compactionSettings = () => coordinatorCompactionSettings(
			[entry.project.coordinator.model, ...(registeredCoordinators?.places() ?? [])
				.map(place => place.kind === "coordinator" ? place.model ?? null : null)],
			this.models,
			this.#userSettings?.coordinatorCompaction,
		);
		await this.#maintainBoard(project.id);
		const storage = await openSessionStorage(this.store.sessionPath(project.id));
		let startupRestartLimit: number | undefined;
		let commandAgentFor: (conversationId: number) => Promise<CommandAgent | undefined> = async () => undefined;
		let harness: Harness;
		let storageFailed = false;
		try {
			harness = await HarnessImpl.open(
				storage,
				{
					// pi-durable uses completeSimple for worker and fallback compaction, streamSimple for turns.
					models: this.#requestLog?.observeInternalModels(this.models, project.id, "compaction",
						session => providerConversation(storage, session)) ?? this.models,
					registry,
					settings: () => ({
						// A run that fails with a model error keeps the inputs queued behind it until another input arrives
						// (pi-durable's `keep` default). A message typed while the failing run was still retrying then sits in
						// `pi.inbox`: it is acknowledged, but no entry appears and no run starts, and the user, whose message
						// looked sent, never sends the input that would place it. Start the next run with it at the failure
						// instead, so the model fixed in settings answers it.
						afterFailedRun: "continue",
						// Read at each threshold check, including changes to the backend settings or coordinator models.
						compaction: compactionSettings(),
						...(startupRestartLimit === undefined ? {} : { restartLimit: startupRestartLimit }),
					}),
					...(this.#now === undefined ? {} : { now: this.#now }),
					...(this.#setTimer === undefined ? {} : { setTimer: this.#setTimer }),
					env: ({ cwd, conversationId }) => new AgentExecutionEnv({
						...(this.#credentials && { credentials: this.#credentials }),
						cwd: cwd ?? project.path,
						lowerPriority: resolveLowerCommandPriority() && (this.#userSettings?.lowerCommandPriority ?? true),
						...(this.#commandMeter === undefined ? {} : {
							meter: this.#commandMeter,
							agent: () => commandAgentFor(conversationId),
						}),
					}),
					onReport: (report) => {
						if (report.kind === "storage_failed") {
							storageFailed = true;
							vetoUpgradeExpiry(this.store.sessionPath(project.id), report.error);
						}
						const detail = report.kind === "storage_failed" ? `: ${errorMessage(report.error)}` : "";
						this.#log(`project ${project.id}: ${report.kind}${detail}`);
					},
				},
				BACKGROUND_CONTEXT,
			);
		} catch (error) {
			await storage.close(BACKGROUND_CONTEXT).catch(() => undefined);
			throw error;
		}

		const conversation = await harness.root(BACKGROUND_CONTEXT);
		if (!storageFailed) {
			await recordSessionUpgradeHealthy(this.store.sessionPath(project.id), this.#clock()).catch(error => {
				this.#log(`project ${project.id}: keeping upgrade backups: ${errorMessage(error)}`);
			});
		}
		// Main and, once started, its background threads: every coordinator tool answers any of them.
		const coordinators = new Coordinators({
			harness,
			main: conversation,
			checkout: () => entry.project.path,
			workspacesDir: this.store.workspacesDir(project.id),
		});
		registeredCoordinators = coordinators;
		// The coordinator's own tools come from the coding extension; memory and the worker tools add on top, and the
		// worker conversations remove both of those extensions, so a worker has no memory and cannot delegate.
		const memory = new MemoryService({
			store: this.#memory,
			project: () => entry.project,
			conversation,
			coordinators,
			log: (message) => this.#log(`project ${project.id}: ${message}`),
		});
		// The coordinator's compaction summary, thresholds and the `history` tool stay with it: workers remove both
		// extensions, so a worker transcript compacts the way pi-durable does.
		const compaction = new CompactionService({
			conversation,
			coordinators,
			models: this.#requestLog?.observeInternalModels(this.models, project.id, "compaction") ?? this.models,
			now: () => this.#clock(),
			log: (message) => this.#log(`project ${project.id}: ${message}`),
		});
		const history = new HistoryService({ conversation, coordinators });
		await this.#providerOutages?.restore(harness);
		const workerRecords = new Map<number, WorkerRecordFacts & { officialAgent: boolean }>();
		let workerRecordsShown = "";
		const board: BoardService = new BoardService({
			providerOutage: () => this.#providerOutages?.checkProject(harness),
			...(this.#onAnswersChanged ? { answers: {
				workAndTasks: this.#answersWorkAndTasks,
				changed: (answerId: string, deleted?: true) => this.#onAnswersChanged?.(project.id, answerId, deleted),
				reply: input => {
					if (!this.#notifications) return;
					void (async () => {
						// Ordinary replies keep the previous work-finished and jobs rules. A filed answer is itself an outcome.
						if (!input.answerId && (input.coordinatorId === MAIN_THREAD_ID ? work.othersRunning :
							(await threads.record(input.coordinatorId))?.kind !== "coordinator")) return;
						const coordinatorTitle = await board.answerCoordinatorTitle(input.coordinatorId);
						this.#notifications?.notify(replyNotification({ ...input, projectId: project.id, projectName: entry.project.name, coordinatorTitle }));
					})().catch(error => this.#log(`coordinator reply notification: ${errorMessage(error)}`));
				},
			} } : {}),
			taskFreshness: this.#taskFreshness,
   taskActivity: this.#taskActivity,
   taskState: this.#taskState,
   taskPartStates: this.#taskPartStates,
   requestAttention: this.#requestAttention,
   requestDigest: this.#requestDigest,
   taskLive: this.#taskLive,
   watched: () => this.#boardWatched?.(project.id) ?? true,
   ...(this.#taskWorkers ? { workerFacts: {
    recordOf: id => workerRecords.get(id),
    runningCommands: id => this.#commandMeter?.running(project.id, id) ?? [],
    waitOf: id => this.admin?.waitOf(project.id, id) ?? this.#usagePauseModels?.waitOf(project.id, id) ?? this.#providerOutages?.waitOf(harness, id),
   } } : {}),
   ...(this.#taskWatcher ? {
    watcherModels: this.#requestLog?.observeInternalModels(this.models, project.id, "task_watcher") ?? this.models,
    watcherStatusChanged: async status => {
     await writeJsonFile(join(this.store.projectDir(project.id), "task-watcher-status.json"), status, 0o600);
     this.#emit(await this.#summaryOf(entry.project));
    },
   } : {}),
   reportArtifacts: this.artifacts,
   taskArtifactSaves: { read: () => this.artifacts.taskSaves(project.id), watch: listener => this.artifacts.watchTaskSaves(project.id, listener) },
			auditStatusChanged: async record => { await writeJsonFile(join(this.store.projectDir(project.id), "report-audit-status.json"), record, 0o600); },
			...(this.#reportAudit ? { auditModels: this.#requestLog?.observeInternalModels(this.models, project.id, "report_audit") ?? this.models } : {}),
			threadTitle: async id => threads.titleOf(id),
			threadAvailable: async id => id === MAIN_THREAD_ID || (await threads.record(id))?.archived === false,
			submitInput: (target, draft, admit) => threads.submitHarness(target, draft, draft.content, draft.requestId, BACKGROUND_CONTEXT, admit),
			threadIsLive: async (id) => {
				if (id === "main") return true;
				const record = await threads.record(id);
				return record !== undefined && !record.archived && (record.kind === "coordinator" || record.status === "running" || record.status === "idle");
			},
			project: () => entry.project,
			harness,
			coordinator: conversation,
			coordinators,
			...(this.#notifications === undefined ? {} : { notifications: this.#notifications }),
			now: () => this.#clock(),
			...(this.#boardEditDebounceMs === undefined ? {} : { editDebounceMs: this.#boardEditDebounceMs }),
			// A board answer or handoff reaching a finished thread brings it back, as a message from the app does.
			wakeThread: (threadId) => threads.revive(threadId),
			log: (message) => this.#log(`project ${project.id}: ${message}`),
		});
		const taskChanges = new TaskChangeObserver({
			projectId: project.id, path: project.path,
			file: join(this.store.projectDir(project.id), TASK_CHANGES_FILE),
			integrationRef: () => entry.project.integrationRef,
			taskIds: async () => (await board.sharedState()).tasks.map(task => task.id),
			onChangesLanded: fact => board.recordChangesLanded(fact),
			onIntegrationRefMoved: newCommits => harness.commit(tx => threads.queueCoordinatorNotes(tx, [{
				channel: "repository", key: "integration-ref",
				line: `The integration ref moved: ${newCommits} new ${newCommits === 1 ? "commit" : "commits"}; rebase before you land.`,
			}], undefined, true), BACKGROUND_CONTEXT),
			log: message => this.#log(`project ${project.id}: ${message}`), now: () => this.#clock(),
		});
		const extraction = new MemoryExtractionService({
			coordinatorId: MAIN_THREAD_ID,
			project: () => entry.project,
			conversation,
			memory: this.#memory,
			store: this.#extractions,
			models: this.#requestLog?.observeInternalModels(this.models, project.id, "memory_extraction", conversation.id) ?? this.models,
			log: (message) => this.#log(`project ${project.id}: ${message}`),
		});
		// A background thread's compactions are extracted too, each conversation by its own service.
		const threadExtractions = new Map<number, MemoryExtractionService>();
		let stopFollowingThreads: () => void = () => undefined;
		let extractionStopped = false;
		const startThreadExtraction = (conversationId: number): void => {
			if (threadExtractions.has(conversationId)) return;
			const log = (message: string): void => this.#log(`project ${project.id} thread conversation ${conversationId}: ${message}`);
			void coordinators
				.conversation(conversationId)
				.then(async (threadConversation) => {
					if (threadConversation === undefined || extractionStopped || threadExtractions.has(conversationId)) return;
					const service = new MemoryExtractionService({
						project: () => entry.project,
						conversation: threadConversation,
						...(coordinators.placeOf(conversationId)?.kind === "coordinator" ? { coordinatorId: coordinators.threadIdOf(conversationId)! } : {}),
						background: true,
						memory: this.#memory,
						store: this.#extractions,
						models: this.#requestLog?.observeInternalModels(this.models, project.id, "memory_extraction", conversationId) ?? this.models,
						log,
					});
					threadExtractions.set(conversationId, service);
					await service.start();
				})
				.catch((error: unknown) => log(`could not start extracting memories: ${errorMessage(error)}`));
		};

		const drainTool = this.#drainInvestigation && usagePauseTool(this.#drainInvestigation, project.id, id => coordinators.isCoordinator(id));
		const workers = new WorkerService({
			isDirectIn: (tx, id) => threads.isDirectIn(tx, id),
			modelHealth: ref => this.#usagePauseModels?.atLimit(ref.provider) ? "hit its usage limit"
				: this.#providerOutages?.unavailable(ref, this.#clock()),
			board,
			...(this.apps === undefined ? {} : { apps: { registry: this.apps, active: requirePublisher => activeApps(requirePublisher) } }),
			taskLive: this.#taskLive,
			answers: board.answers !== undefined,
			answersWorkAndTasks: board.workAndTaskAnswersEnabled,
			artifacts: this.artifacts,
			...(this.#officialAgents === undefined ? {} : { officialAgents: this.#officialAgents }),
			browsers: this.browsers,
			lessons: this.#maintenance?.lessons,
			memory: this.#memory,
			project: () => entry.project,
			...(this.#workerPickerProjectDefault ? {
				promoteWorkerModel: async (model, thinkingLevel) => {
					entry.project = await this.store.update(project.id, (stored) => {
						const seen = new Set([JSON.stringify([model.provider, model.modelId])]);
						const workerModels = stored.workerModels.filter((ref) => {
							const key = JSON.stringify([ref.provider, ref.modelId]);
							if (seen.has(key)) return false;
							seen.add(key);
							return true;
						});
						return { workerModels: [{ ...model, thinkingLevel }, ...workerModels] };
					});
					// During migration the opening path publishes the summary, after the document is cleared.
					if (entry.runtime !== undefined) {
						entry.runtime.workers.projectWorkerModelsChanged();
						await this.#notify(entry.project);
					}
				},
			} : {}),
			invalidateRequestIdentity: conversationId => this.#requestLog?.invalidateIdentity(project.id, conversationId),
			...(this.#requestLog === undefined ? {} : { requestLogStore: this.#requestLog.store }),
			runningJobModelOverrides: context => threads.runningJobModelOverrides(context),
			taskChanges,
   taskArtifactSaves: () => board.taskArtifactSaves(),
			harness,
			models: this.models,
			coordinator: conversation,
			coordinators,
			files: this.files,
			workspacesDir: this.store.workspacesDir(project.id),
			// Workers get none of the coordinator's own tools. The schedule and thread tools are built below, on top of
			// the workers they start, so this list is read at each spawn instead of captured here.
			removedExtensions: () => [
				...(drainTool ? [drainTool] : []),
				memory.extension,
				compaction.extension,
				history.extension,
				board.extension,
				schedules.extension,
				threads.startExtension,
				threads.extension,
				threads.finishExtension,
				toolCaps,
			],
			...(this.#notifications === undefined ? {} : { notifications: this.#notifications }),
			log: (message) => this.#log(`project ${project.id}: ${message}`),
		});
		// The clock is the server's, not the project's: a closed project's schedules fire from there and open it. This
		// half only starts the workers and answers the coordinator's `schedule_*` tools.
		// Main's activity, once it exists: main's status in the thread list.
		let mainActivity: ProjectActivityService | undefined;
		let pushThreads: () => void = () => undefined;
		const threadsDir = join(this.store.projectDir(project.id), "threads");
		// Jobs keep the background tool set. Area coordinators use the same tool set as General.
		const threads = new ThreadService({
			project: () => entry.project,
			harness,
			models: this.models,
			coordinators,
			workers,
			board,
			threadsDir,
			removedExtensions: (kind, direct) => [workers.taskExtension, workerCommandIntent,
				...(kind === "job" || direct ? [schedules.extension] : []),
				...(direct ? [workers.extension, toolCaps] : [])],
			archiveSchedules: (threadId, action) => this.#schedules.archiveOwner(project.id, threadId, action),
			mainActivity: () => mainActivity?.current ?? DEFAULT_ACTIVITY,
			...(this.#notifications === undefined ? {} : { notifications: this.#notifications }),
			now: () => this.#clock(),
			onChange: () => pushThreads(),
			onFinished: conversationId => this.#requestLog?.warming.invalidate(project.id, "Thread finished", conversationId),
			onMessage: this.#onThreadsMessage,
			log: (message) => this.#log(`project ${project.id}: ${message}`),
		});
		commandAgentFor = async (conversationId) => {
			const name = project.name;
			const worker = await workers.workerOf(conversationId).catch(() => undefined);
			if (worker !== undefined) {
				return {
					projectId: project.id, projectName: name, conversationId, role: "worker",
					workerId: worker.record.id, title: worker.record.title, threadId: worker.threadId,
				};
			}
			const place = coordinators.placeOf(conversationId);
			if (place !== undefined) {
				return {
					projectId: project.id, projectName: name, conversationId,
					role: place.kind === "coordinator" ? "coordinator" : "thread", threadId: place.threadId,
				};
			}
			return { projectId: project.id, projectName: name, conversationId };
		};
		const outsideModelApprovals = new OutsideModelApprovals(board, workers, threads, this.#outsideModelLimit);
		workers.outsideModelApprovals = outsideModelApprovals;
		board.onUsageDrainAnswer = incidentId => this.#drainInvestigation?.ownerAnswered(incidentId);
		board.onOutsideModelApprovalSettled = () => { void outsideModelApprovals.deliver(); };
		const activeApps: ActiveApps = async requirePublisher => {
			const [boardState, threadList, workerList] = await Promise.all([board.sharedState(), threads.list(false), workers.list()]);
			const openTasks = new Set(boardState.tasks.filter(task => !task.archived && task.status !== "done" && task.status !== "dropped").map(task => task.id));
			const liveThreads = new Set(threadList.map(thread => thread.id));
			const liveWorkers = new Set(workerList.workers.filter(worker => worker.status !== "done").map(worker => worker.conversationId));
			return ({ taskId, publishedBy }) => {
				const publisherActive = liveThreads.has(publishedBy.threadId) &&
					(publishedBy.kind !== "worker" || liveWorkers.has(publishedBy.conversationId));
				if (requirePublisher && !publisherActive) return false;
				return taskId === undefined ? publisherActive : openTasks.has(taskId);
			};
		};
		// A browser tab belongs to a task or an agent; it closes with them, the way an app link does.
		const reconcileBrowser = async () => {
			const browser = this.sharedBrowser;
			if (!browser?.hasTabs(project.id)) return;
			const isActive = await activeApps(false);
			await browser.reconcile(project.id, agent => isActive({ ...(agent.taskId === undefined ? {} : { taskId: agent.taskId }), publishedBy: { id: agent.threadId, kind: agent.kind, threadId: agent.threadId, conversationId: agent.conversationId } }));
		};
		const reconcileApps = () => {
			void reconcileBrowser().catch(error => this.#log(`project ${project.id}: browser cleanup: ${errorMessage(error)}`));
			return this.apps?.reconcile(project.id, activeApps).catch(error => this.#log(`project ${project.id}: app cleanup: ${errorMessage(error)}`));
		};
		if (this.apps && this.#userSettings) registry.install(createAppExtension({
			projectId: project.id, apps: this.apps, active: activeApps,
			isCoordinator: id => coordinators.placeOf(id)?.kind === "coordinator",
			agent: async conversationId => {
				const place = coordinators.placeOf(conversationId);
				if (place) return { publisher: { id: place.threadId, threadId: place.threadId, conversationId, kind: place.kind === "coordinator" ? "coordinator" : "thread" } };
				const worker = await workers.workerOf(conversationId);
				if (!worker || worker.record.status === "done") return undefined;
				return { publisher: { id: worker.record.id, kind: "worker", threadId: worker.threadId, conversationId }, taskId: worker.record.taskId ?? undefined };
			},
		}));
		workers.attachThreadCheckIns(threads.checkIns);
		workers.diskWarnings = this.#diskWarnings;
		workers.runningCommands = conversationId => this.#commandMeter?.running(project.id, conversationId) ?? [];
		workers.commandLoad = () => {
			const line = this.#commandMeter?.loadLine();
			return line === undefined ? [] : [line];
		};
		const projectStorage = new ProjectStorage({
			projectPath: () => entry.project.path,
			integrationRef: () => entry.project.integrationRef,
			workspacesDir: this.store.workspacesDir(project.id),
			threadsDir,
			workers,
			threads,
			now: () => this.#clock(),
			log: (message) => this.#log(`project ${project.id}: ${message}`),
		});
		threads.attachStorage(projectStorage);
  await projectStorage.restoreForgottenWorkers(this.store.sessionPath(project.id)).catch(error => this.#log(`project ${project.id}: workspace history recovery: ${errorMessage(error)}`));
  workers.onWorkspaceReleased = () => { void projectStorage.sweep(); };
		const schedules = new SchedulesService({
			models: this.models,
			project: () => entry.project,
			store: this.#schedules,
			workers,
			threads,
			board,
			runEventNow: async (projectId, scheduleId) => {
				if (this.scheduleEvents === undefined) throw new ServerError("bad_request", "This backend cannot check GitHub for events.");
				return this.scheduleEvents.runNow(projectId, scheduleId);
			},
			...(this.#notifications === undefined ? {} : { notifications: this.#notifications }),
			now: () => this.#clock(),
			log: (message) => this.#log(`project ${project.id}: ${message}`),
		});
		registry.install(coordinatorNotesExtension(harness, coordinators, (tx, conversationId) => threads.isHeld(tx, conversationId), (tx, note) => board.laterNoteCurrent(tx, note)));
		registry.install(compaction.extension);
		registry.install(history.extension);
		registry.install(board.extension);
  registry.install(defineExtension({ name: "attention-later-guidance", sections: [section("attention-later", () => LATER_INSTRUCTION)] }));
		registry.install(workers.extension);
		registry.install(createModelListExtension(this.models, async () => this.localServers?.refresh()));
		registry.install(schedules.extension);
		registry.install(threads.startExtension);
		registry.install(threads.extension);
		registry.install(threads.finishExtension);
		registry.install(workers.taskExtension);
		if (this.#taskLive) registry.install(workerCommandIntent);
		registry.install(workers.workspaceExtension);
		// After notices and workspace edits, before hooks tag the final message by identity.
		registry.install(readerDateExtension(() => this.#userSettings?.readerTimezone));
		registry.install(workers.officialAgentExtension);
		registry.install(workers.browserExtension);
		// The worker a conversation is, and the thread whose worker it is; undefined for a coordinator.
		const workerOf = async (conversationId: number): Promise<{ workerId: string; threadId: string; scheduleId: string | null } | undefined> => {
			for (const place of coordinators.places()) {
				const state = await workers.state(BACKGROUND_CONTEXT, place.conversationId);
				const worker = Object.values(state.workers).find((candidate) => candidate.conversationId === conversationId);
				if (worker !== undefined) return { workerId: worker.id, threadId: place.threadId, scheduleId: worker.scheduleId ?? null };
			}
			return undefined;
		};
		// Every conversation keeps `artifact_save`: workers do not remove it.
		registry.install(
			createArtifactExtension({
				store: this.artifacts,
				project: () => entry.project,
				workspaceDirs: [this.store.workspacesDir(project.id), threadsDir],
    liveRunOf: async conversationId => {
     if (!this.#taskLive) return;
     const run = (await harness.snapshot(LiveDoc, conversationId as Conversation["id"], BACKGROUND_CONTEXT))?.run;
     if (run?.first !== undefined && !run.afterRun) return { conversationId, runId: String(run.first) };
    },
				onSavedSource: async (conversationId, source) => {
					try { await this.browsers.recordSavedProof(project.id, conversationId, source); }
					catch (error) { this.#log(`proof receipt: ${errorMessage(error)}`); }
				},
				workerIdOf: async (conversationId) => (await workerOf(conversationId))?.workerId ?? null,
				threadIdOf: async (conversationId) =>
					coordinators.threadIdOf(conversationId) ?? (await workerOf(conversationId))?.threadId ?? MAIN_THREAD_ID,
			}),
		);
		// Code mode: always on, for the coordinator and every worker alike, offered alongside the tools themselves. Its
		// own `codemode` tool call is capped above like `bash`; nested `bash` calls a script makes are capped too, since
		// the cap wraps the tool by name in the registry, which a nested call resolves the same way a model call does.
		// Installed last so its section (the tools a script can call) renders after every other section's, which fixed
		// positions (the SYSTEM.md preamble first of all) depend on first-extension-wins insertion order.
  role = async id => coordinators.isMain(id) ? "coordinator" : coordinators.isBackground(id) ? "background" : (await workerOf(id))?.scheduleId ? "coordinator" : "workers";
  if (this.mcp) {
   board.onMcpAnswer = (id, answer) => this.mcp!.applyAnswer(project.id, id, answer);
   entry.stopMcp = this.mcp.bind({ projectId: project.id, registry,
    role,
    thread: async id => coordinators.threadIdOf(id) ?? (await workerOf(id))?.threadId ?? MAIN_THREAD_ID,
    board: { request: input => board.requestMcpApproval(input), withdraw: id => board.withdrawMcpApproval(id), answer: async id => {
     const question = (await board.sharedState()).questions.find(question => question.id === id);
     return question?.status === "open" ? undefined : question?.answer ?? "Deny";
    } },
   });
  }
  if (this.admin) entry.stopAdmin = this.admin.bind(registry, () => entry.project.path, async conversationId => {
   const place = coordinators.placeOf(conversationId);
   const agent = { projectId: project.id, conversationId };
   if (place) return { agent: { ...agent, threadId: place.threadId, role: place.kind === "coordinator" ? "coordinator" : "background" }, wait: place.kind !== "coordinator" };
   const worker = await workers.workerOf(conversationId);
   if (!worker || worker.record.status === "done") return undefined;
   return { agent: { ...agent, role: "workers", threadId: worker.threadId, workerId: worker.record.id,
    ...(worker.record.taskId ? {taskId:worker.record.taskId} : {}) }, wait:true };
  });
  if (this.sharedBrowser) {
   const browser = this.sharedBrowser;
   entry.stopSharedBrowser = browser.bind({ projectId: project.id, registry, role,
    handBack: async (threadId, conversationId, taskId, tabName) => {
     if (!browser.permitted(project.id, await role(conversationId))) return;
     const owner = this.#userSettings?.get().userName || "The owner";
     await threads.deliverBrowserHandBack(threadId, conversationId, taskId,
      `${owner} handed ${tabName} back. You may continue. Take a fresh browser_snapshot first.`);
    },
    agent: async conversationId => {
     const place = coordinators.placeOf(conversationId);
     if (place) return { key: `thread:${place.threadId}`, projectId: project.id, label: place.kind === "coordinator" ? project.name : `Thread ${place.threadId}`, conversationId, threadId: place.threadId, kind: place.kind === "coordinator" ? "coordinator" as const : "thread" as const };
     const worker = await workers.workerOf(conversationId).catch(() => undefined);
     if (!worker || worker.record.status === "done") return undefined;
     const taskId = worker.record.taskId ?? undefined;
     const task = taskId === undefined ? undefined : (await board.sharedState()).tasks.find(row => row.id === taskId);
     return { key: taskId === undefined ? `worker:${worker.record.id}` : `task:${taskId}`, projectId: project.id, ...(taskId === undefined ? {} : { taskId }),
      label: task?.title ?? worker.record.title ?? worker.record.id, conversationId, threadId: worker.threadId, kind: "worker" as const };
    },
    board: {
     ask: (input, signal) => board.requestAcpAnswer({ ...input, answersOnly: true }, signal, () => false),
     finish: (conversationId, turnId) => board.finishAcpQuestions(conversationId, turnId),
    },
   });
  }
  registry.install(
   createHarnessCodemodeExtension(
    this.#codemodeSandbox,
    this.mcp ? { registry, prepareForScript: (conversationId, code, signal) => this.mcp!.prepareCommandServers(project.id, conversationId, code, signal) } : undefined,
   ),
  );
		// Tags each turn's model request with its conversation for the request log. Hooks only, no section or tool, so
		// no prompt changes with it; workers and threads keep it.
		if (this.#requestLog !== undefined) {
            this.#requestLog.warming.register(project.id, {
                settings: () => entry.project,
                conversation: async id => {
                    if (coordinators.isMain(id)) return conversation;
                    const threadId = coordinators.threadIdOf(id);
                    if (threadId === undefined) return undefined;
                    const record = await threads.record(threadId);
                    if (!record || record.archived || record.held || (record.status !== "running" && record.status !== "idle")) return undefined;
                    return threads.conversation(threadId);
                },
            });
			registry.install(
				this.#requestLog.extension(project.id, async (conversationId): Promise<ConversationIdentity> => {
					const none = { workerId: null, taskId: null, scheduleId: null };
					if (coordinators.isMain(conversationId)) return { kind: "main", threadId: MAIN_THREAD_ID, ...none };
					const threadId = coordinators.threadIdOf(conversationId);
					if (threadId !== undefined) {
						const record = await threads.record(threadId);
						return {
							kind: "thread",
							threadId,
							workerId: null,
							taskId: record?.taskId ?? null,
							scheduleId: record?.scheduleId ?? null,
						};
					}
					for (const place of coordinators.places()) {
						const state = await workers.state(BACKGROUND_CONTEXT, place.conversationId);
						const worker = Object.values(state.workers).find((candidate) => candidate.conversationId === conversationId);
						if (worker === undefined) continue;
						return {
							kind: "worker",
							threadId: place.threadId,
							workerId: worker.id,
							taskId: worker.taskId ?? null,
							scheduleId: worker.scheduleId ?? null,
						};
					}
					return { kind: "other", threadId: null, ...none };
				}),
			);
		}
		// Asks for the one-hour cache where the project's setting says so (coordinators by default), read at each request
		// so a change applies to the next one. Hooks only, like the request log's.
		if (this.#cacheRetention !== undefined) {
			registry.install(
				this.#cacheRetention.extension((conversationId) =>
					cacheRetentionFor(entry.project.longPromptCache, coordinators.isCoordinator(conversationId)),
				),
			);
		}
		// Keep the memory index after the shared working sections, before per-conversation instructions.
		registry.install(memory.extension);
		if (drainTool) registry.install(drainTool);
		if (this.#usagePauseModels) registry.install(this.#usagePauseModels.extension(project.id));
		// After hooks that replace the request context: tag the exact message sent to Models.
		this.#providerOutages?.onWaitChange(harness, id => board.workerWaitChanged(id));
		if (this.#providerOutages) registry.install(this.#providerOutages.extension(harness, (id, context) =>
			coordinators.placeOf(id) ? threads.fallbackFor(id, context) : workers.fallbackFor(id, context)));
		// Install drain last so its wraps see every tool and it holds only calls no other hook blocked.
		registry.install(this.drain.extension(registry.snapshot().tools().map(({ tool }) => tool.name)));
		try {
			const roster = await threads.state();
			// Applied on every open: project.json is the source of truth, including a cleared model.
			await conversation.configure(
				{
					model: project.coordinator.model,
					thinkingLevel: project.coordinator.thinkingLevel,
					cwd: project.path,
					instructions: mainThreadInstructions(project, roster.main),
					// Main never finishes: `thread_finish` is for its background threads. `task_progress` is a worker's.
					extensions: threads.extensionsFor("coordinator", roster.main.work),
				},
				BACKGROUND_CONTEXT,
			);
			await this.files.removeDeletedConversations(project.id, async id => (await harness.conversation(id as never, BACKGROUND_CONTEXT)) !== undefined);
			await workers.ensureDocument();
			await workers.migrateDefaults();
			// Register saved threads before board notices or a resumed turn can reach them.
			await threads.open();
			const removal = await harness.snapshot(RemovalDoc, conversation.id, BACKGROUND_CONTEXT);
			for (const id of removal?.hiddenEntries ?? []) coordinators.hiddenEntries.add(id);
			for (const id of removal?.retiredChats ?? []) coordinators.removedConversations.add(id);
			for (const row of removal?.cleanup ?? []) for (const id of row.threadIds) coordinators.deleting.add(id);
			await workers.migrateLegacyWorkerModels();
			await eventLoopTurn();
			await board.ensureDocument();
			await eventLoopTurn();
			await board.answers?.repairTitles(message => this.#log(`project ${project.id}: ${message}`));
   // Migrate existing conversations too: old children predate role-specific MCP selection.
   for (const place of coordinators.places()) {
    if (!coordinators.isMain(place.conversationId)) {
     const thread = await coordinators.conversation(place.conversationId);
     if (thread) await thread.configure({ extensions: threads.extensionsFor(place.kind ?? "job", roster.threads[place.threadId]?.work) }, BACKGROUND_CONTEXT);
    }
    for (const worker of Object.values((await workers.state(BACKGROUND_CONTEXT, place.conversationId)).workers)) {
     const child = await harness.conversation(worker.conversationId as import("@earendil-works/pi-durable").ConversationId, BACKGROUND_CONTEXT);
     if (child) await configureMcpRole(harness, child, worker.scheduleId ? "coordinator" : "workers");
    }
   }
			// Create this project's memory repository and watch it, so hand edits reach the index and the app.
			await this.#memory.scope({ scope: "project", projectId: project.id }).ensure();
			// Compactions that landed while this process was off are extracted on the way in, main's and every thread's;
			// a thread started later gets its own extraction when it registers.
			void extraction.start();
			for (const place of coordinators.places()) {
				if (!coordinators.isMain(place.conversationId)) startThreadExtraction(place.conversationId);
			}
			stopFollowingThreads = coordinators.onAdded((place) => startThreadExtraction(place.conversationId));
		} catch (error) {
			await harness.close(BACKGROUND_CONTEXT).catch(() => undefined);
			throw error;
		}

		const work = new WorkFinishedWatch({
			projectDir: this.store.projectDir(project.id),
			projectId: project.id,
			projectName: () => entry.project.name,
			minWorkMs: this.#workFinished.minWorkMs,
			quietMs: this.#workFinished.quietMs,
			now: () => this.#clock(),
			notify: (event) => this.#notifications?.notify(event),
			log: (message) => this.#log(`project ${project.id}: ${message}`),
		});
		await work.start();
		entry.stopWorkFinished = () => work.stop();

		const startupRecovery = new StartupRecovery({
			harness,
			conversationIds: () => coordinators.places().map((place) => place.conversationId),
			...(this.#startupRecovery?.restartCap === undefined ? {} : { restartCap: this.#startupRecovery.restartCap }),
			...(this.#startupRecovery?.timeoutMs === undefined ? {} : { timeoutMs: this.#startupRecovery.timeoutMs }),
			onMainIdleAfterAbort: () => {
				if (!work.othersRunning) work.clearStale();
			},
			log: (message) => this.#log(`project ${project.id}: ${message}`),
		});
		entry.stopStartupRecovery = () => startupRecovery.stop();
		await startupRecovery.prepare();
		if (startupRecovery.requiredRestartLimit !== undefined) {
			startupRestartLimit = startupRecovery.requiredRestartLimit;
		}

		await eventLoopTurn();
		await this.#attentionStore.read(project.id);
		const updateAttention = (patch: Partial<import("@kemiri/protocol").ProjectAttention>, legacyPatch?: Partial<import("@kemiri/protocol").ProjectAttention>, pendingLaterAt?: string | null) => {
			if (this.#attentionStore.update(project.id, patch, legacyPatch, pendingLaterAt)) void this.#emitProject(project.id);
		};
		const initialBoard = await board.get();
  updateAttention(boardAttention(initialBoard, true), boardAttention(await board.get(false, true, false), false));
		const initialActivity = await this.#activityFor(project.id, entry);
		const runningWorkers = (await workers.list(MAIN_THREAD_ID)).workers.filter((worker) => worker.status === "running").length;
		const openQuestions = openQuestionCount(await board.sharedState(), true);
		const backgroundThreads = await threads.backgroundCount();
		const activity = new ProjectActivityService({
			conversation,
			initial: { ...initialActivity, runningWorkers, openQuestions, backgroundThreads, backgroundJobs: backgroundJobCounts(await threads.list(false)) },
			...(this.#now === undefined ? {} : { now: this.#now }),
			onChange: (next) => {
				this.#activities.set(project.id, next);
				void this.#activityStore.write(project.id, next).catch((error: unknown) => {
					this.#log(`project ${project.id}: could not save activity: ${errorMessage(error)}`);
				});
				void this.#emitProject(project.id);
				threads.mainChanged();
				if (next.coordinator === "idle") void board.audit?.check("idle").catch(error => this.#log(`report audit failed: ${errorMessage(error)}`));
				work.update({ coordinatorWorking: next.coordinator === "working" });
			},
			onReply: (reply) => {
				work.reply(reply.text);
				// While workers or threads still run, the answer is not the end of the work: work_finished tells it later.
				if (board.answers || work.othersRunning || !this.#notifications) return;
				void reply.hasOwnerChat().then(async ownerChat => {
					if (!ownerChat) return;
					const title = await threads.titleOf(MAIN_THREAD_ID);
					this.#notifications?.notify(replyNotification({
						projectId: project.id,
						projectName: entry.project.name,
						entryId: reply.entryId,
						coordinatorId: MAIN_THREAD_ID,
						coordinatorTitle: title ?? "General",
						at: reply.at,
						text: reply.text,
					}));
				}).catch(error => this.#log(`coordinator reply notification: ${errorMessage(error)}`));
			},
			onFailure: ({ entryId, error }) => this.#notifications?.notify(coordinatorFailedNotification({
				projectId: project.id, projectName: entry.project.name, threadId: MAIN_THREAD_ID, title: "Main",
				failure: error, entryId, key: `coordinator-failed:${project.id}:${MAIN_THREAD_ID}:${entryId}`,
			})),
			onFailureCleared: () => this.#notifications?.resolveAlerts(alert =>
				alert.kind === "coordinator_failed" && alert.projectId === project.id && alert.threadId === MAIN_THREAD_ID),
			onCompactionFailure: (failure) => {
				this.#notifications?.notify(
					compactionFailureNotification({
						projectId: project.id,
						projectName: entry.project.name,
						taskId: failure.taskId,
						reason: failure.reason,
						error: failure.error,
					}),
				);
			},
			log: (message) => this.#log(`project ${project.id}: ${message}`),
		});
		mainActivity = activity;
		await eventLoopTurn();
		await activity.start();

		// The thread list is pushed when it differs from the last one pushed; many changes in a row cost one read.
		let threadsPushed = "";
		let threadsQueued = false;
		pushThreads = () => {
			if (threadsQueued) return;
			threadsQueued = true;
			queueMicrotask(() => {
				threadsQueued = false;
				void (async () => {
					const { threads: list, projectFailures, legacyProjectFailures } = await threads.attentionSnapshot();
					void reconcileApps();
					activity.setBackgroundThreads(await threads.backgroundCount());
 activity.setBackgroundJobs(backgroundJobCounts(list));
					updateAttention(projectFailures, legacyProjectFailures);
					work.update({ runningThreads: list.filter((thread) => thread.kind === "job" && thread.parentThreadId === MAIN_THREAD_ID && thread.status === "running").length });
					const landingTurn = await threads.landingTurn();
					const encoded = JSON.stringify({ list, landingTurn });
					if (encoded === threadsPushed) return;
					threadsPushed = encoded;
					this.#emitThreads(project.id, list, landingTurn);
				})().catch((error: unknown) => {
					this.#log(`project ${project.id}: thread push failed: ${errorMessage(error)}`);
				});
			});
		};

		const runtime: ProjectRuntime = {
			project: entry.project,
			harness,
			conversation,
			registry,
			workers,
			schedules,
			memory,
			board,
			taskChanges,
			compaction,
			extraction,
			history,
			usage: new ContextUsageReader({
				models: this.models,
				settings: compactionSettings,
			}),
			activity,
			coordinators,
			threads,
			storage: projectStorage,
			role,
			activeApps,
		};
		entry.stopExtraction = async () => {
			extractionStopped = true;
			stopFollowingThreads();
			await Promise.all([extraction, ...threadExtractions.values()].map((service) => service.stop()));
		};
		entry.stopThreads = () => threads.stop();
		let finishedWorkers = "";
  let closedTasks = "";
		await eventLoopTurn();
  entry.stopWorkersWatch = await workers
			.watch((list, defaults) => {
    const finished = JSON.stringify(list.filter(worker => worker.workspacePath && worker.status !== "running").map(worker => [worker.workspacePath, worker.status, worker.taskId]).sort());
    if (finished !== finishedWorkers) { finishedWorkers = finished; void projectStorage.sweep(); }
				void reconcileApps();
				const records = JSON.stringify(list.map(({ conversationId, model, thinkingLevel, status, taskId }) => [conversationId, model, thinkingLevel, status, taskId]));
				if (records !== workerRecordsShown) {
					workerRecordsShown = records;
					workerRecords.clear();
					for (const { conversationId, model, thinkingLevel, status, taskId } of list) {
						workerRecords.set(conversationId, { model, thinkingLevel, status, taskId: taskId ?? null, officialAgent: workers.isOfficialAgent(model) });
					}
					board.workerRecordsChanged();
				}
				this.#emitWorkers(project.id, list, defaults);
				// The project's activity counts main's running workers; each thread counts its own in the thread list.
				activity.setRunningWorkers(
					list.filter((worker) => worker.status === "running" && (worker.threadId ?? MAIN_THREAD_ID) === MAIN_THREAD_ID).length,
				);
				threads.workersChanged(list);
				work.update({ runningWorkers: list.filter((worker) => (worker.threadId ?? MAIN_THREAD_ID) === MAIN_THREAD_ID && worker.status === "running").length });
			})
			.catch((error: unknown) => {
				this.#log(`project ${project.id}: worker watch failed: ${errorMessage(error)}`);
				return async () => undefined;
			});
		entry.stopBoardWatch = await board
			.watch((view, openQuestions, legacyBoard, beforeLater, pendingLaterAt, liveOnly, workersOnly) => {
				if (liveOnly) {
					this.#emitBoard(project.id, view, legacyBoard, beforeLater, true, workersOnly);
					return;
				}
    const closed = JSON.stringify(beforeLater.tasks.filter(task => task.status === "done" || task.status === "dropped").map(task => task.id).sort());
    if (closed !== closedTasks) { closedTasks = closed; void projectStorage.sweep(); }
				void reconcileApps();
				this.#emitBoard(project.id, view, legacyBoard, beforeLater, false, workersOnly);
				activity.setOpenQuestions(openQuestions);
				updateAttention(boardAttention(view, true), boardAttention(beforeLater, false), pendingLaterAt);
				threads.boardChanged(view, legacyBoard, beforeLater);
			}, () => this.#onOverviewBoardChange?.(project.id))
			.catch((error: unknown) => {
				this.#log(`project ${project.id}: board watch failed: ${errorMessage(error)}`);
				return async () => undefined;
			});
		await reconcileApps();
		await taskChanges.start();
		const taskDeploys = new TaskDeployObserver({
			projectId: project.id, path: project.path,
			cursorFile: join(this.store.projectDir(project.id), "task-deploys.json"),
			feed: () => entry.project.deployFeed,
			changes: taskChanges,
			onAttempt: fact => board.recordDeployAttempt(fact),
			onConfigured: configured => board.configureDeployFeed(configured),
			onAvailability: available => board.deployFeedAvailability(available),
			log: message => this.#log(`project ${project.id}: ${message}`),
		});
		await taskDeploys.start();
		entry.stopTaskChanges = async () => { await taskDeploys.stop(); await taskChanges.stop(); };
		await threads.startWatches();
		await board.deliverUserMoveNotices();
		void outsideModelApprovals.deliver();
		const runningMainJobs = (await threads.list(false)).filter(
			(thread) => thread.kind === "job" && thread.parentThreadId === MAIN_THREAD_ID && thread.status === "running",
		).length;
		const mainLiveRunTaskId = (await harness.snapshot(LiveDoc, conversation.id, BACKGROUND_CONTEXT))?.run?.taskId;
		const mainActiveAtOpen =
			activity.current.coordinator === "working" &&
			(startupRecovery.abortingMainRunTaskId === undefined || mainLiveRunTaskId !== startupRecovery.abortingMainRunTaskId);
		if (!mainActiveAtOpen && runningWorkers === 0 && runningMainJobs === 0) {
			work.clearStale();
		}
		// Defer resuming unfinished runs so open(), conversation.watch, and conversation.submit answer immediately
		// with stored state and stream recovery updates as they land.
		startupRecovery.scheduleStart();

		void harness.closed.then((end) => {
			startupRecovery.stop();
			const current = this.#runtimes.get(project.id);
			if (current?.runtime !== runtime) return;
			current.stopMcp?.();
			current.stopAdmin?.();
			current.stopSharedBrowser?.();
			current.runtime = undefined;
			current.state = end.kind === "failed" ? "failed" : "closed";
			current.failure = end.kind === "failed" ? errorMessage(end.error) : undefined;
			void (async () => {
				await projectStorage.stop();
				await taskDeploys.stop().catch(() => undefined);
				await taskChanges.stop().catch(() => undefined);
				await activity.stop().catch(() => undefined);
				const closed = idleActivity(this.#activities.get(project.id) ?? DEFAULT_ACTIVITY);
				this.#activities.set(project.id, closed);
				await this.#activityStore.write(project.id, closed).catch((error: unknown) => {
					this.#log(`project ${project.id}: could not save activity: ${errorMessage(error)}`);
				});
				await this.#notify(current.project, current.failure);
			})();
		});
		const pending = await harness.snapshot(RemovalDoc, conversation.id, BACKGROUND_CONTEXT);
		for (const row of pending?.cleanup ?? []) await finishDeletion(this, runtime, row).catch(() => this.#log("Coordinator cleanup pending."));
		return runtime;
	}

	async #resolveImages(): Promise<ImageProcessor | undefined> {
		if (this.#images === null) return undefined;
		if (this.#images !== undefined) return this.#images;
		this.#imagesPromise ??= (packagedResources.photonWorker
			? Promise.resolve(createPackagedPhotonImages())
			: createNodePhotonImages()).catch((error: unknown) => {
			this.#log(`image processor unavailable, read returns images unprepared: ${errorMessage(error)}`);
			return null;
		});
		const images = await this.#imagesPromise;
		return images ?? undefined;
	}

	#notify(project: Project, failure?: string): Promise<void> {
		return this.#summaryOf(project).then((summary) => {
			this.#emit(failure === undefined ? summary : { ...summary, failure });
		});
	}

	/** One project's summary with its activity, read from the cache, the activity file or the defaults. */
	async #summaryOf(project: Project): Promise<ProjectSummary> {
		const entry = this.#runtimes.get(project.id);
		const activity = await this.#activityFor(project.id, entry);
		const attention = await this.#attentionStore.read(project.id);
		this.#armAttentionReturn(project, [attention?.nextReturnAt, attention?.nextLaterAt, this.#attentionStore.pendingLaterAt(project.id)].filter((at): at is string => !!at).sort()[0]);
		const repository = await this.#repositoryAt(project.path);
		return {
			...projectSummary(project, entry, activity, this.#linkSettings(project)),
			...(repository === undefined ? {} : { repository }),
   ...(this.#taskWatcher ? { taskWatcher: project.taskWatcher ?? DEFAULT_TASK_WATCHER, taskWatcherStatus: watcherStatus(
    project.archived ? { mode: "off", dailyTokens: 0 } : project.taskWatcher ?? DEFAULT_TASK_WATCHER, this.#clock(),
    entry?.runtime ? (await entry.runtime.board.sharedState()).taskWatcherStatus : await readJsonFile(join(this.store.projectDir(project.id), "task-watcher-status.json")) as TaskWatcherStatus | undefined,
   ) } : {}),
			...(this.#reportAudit ? { reportAudit: project.reportAudit ?? DEFAULT_REPORT_AUDIT, reportAuditStatus: await this.#auditStatus(project, entry) } : {}),
			...(attention === undefined ? {} : { attention: entry?.state === "open" || entry?.state === "opening" ? attention : { ...attention, runningWorkers: 0 } }),
			// A concurrent worker pick may have landed while the other summary fields were being read.
			...(this.#workerPickerProjectDefault && entry ? { workerModels: entry.project.workerModels } : {}),
		};
	}

	async #auditStatus(project: Project, entry: RuntimeEntry | undefined) {
		const settings = project.reportAudit ?? DEFAULT_REPORT_AUDIT;
		const key = JSON.stringify([settings.mode, settings.model]);
		let cached = this.#auditModelCache.get(key);
		if (!cached || cached.expiresAt <= this.#clock()) {
			const next = { expiresAt: Infinity, model: chooseAuditModel(this.models, settings) };
			this.#auditModelCache.set(key, next);
			void next.model.then(() => { next.expiresAt = this.#clock() + 60_000; }, () => { this.#auditModelCache.delete(key); });
			cached = next;
		}
		const model = await cached.model;
		const stored = entry?.runtime ? (await entry.runtime.board.sharedState()).reportAudit : await readJsonFile(join(this.store.projectDir(project.id), "report-audit-status.json")) as ReportAuditRecord | undefined;
		const status = stored ?? emptyAuditRecord(this.#clock());
		return { effectiveModel: model ? { provider: model.provider, modelId: model.id } : null,
			day: auditDay(this.#clock()), tokensUsed: status.day === auditDay(this.#clock()) ? status.tokensUsed : 0,
			lastRunAt: status.lastRunAt, state: settings.mode === "off" ? "off" : !model ? "unavailable" : status.state === "running" && !entry?.runtime ? "error" : status.state,
			reason: settings.mode === "off" ? "disabled" : !model ? "no signed-in provider offers a small model" : status.reason };
	}

	/** Only a closed project's next deadline needs a clock; open projects already have the board's clock. */
	#armAttentionReturn(project: Project, nextReturnAt: string | null | undefined): void {
		const old = this.#attentionTimers.get(project.id);
		if (old !== undefined) clearTimeout(old);
		this.#attentionTimers.delete(project.id);
		const entry = this.#runtimes.get(project.id);
		if (this.#closing || project.archived || entry?.state === "open" || entry?.state === "opening" || entry?.state === "failed" || !nextReturnAt) return;
		const at = Date.parse(nextReturnAt);
		if (!Number.isFinite(at)) return;
		const timer = setTimeout(() => {
			this.#attentionTimers.delete(project.id);
			void (async () => {
				const latest = await this.store.require(project.id);
				if (latest.archived || this.#closing) return;
				if (at > this.#clock()) { this.#armAttentionReturn(latest, nextReturnAt); return; }
				const { runtime } = await this.open(project.id);
				await runtime.board.checkWaiting();
			})().catch((error) => this.#log(`project ${project.id}: attention return failed: ${errorMessage(error)}`));
		}, Math.max(0, Math.min(60_000, at - this.#clock())));
		timer.unref?.();
		this.#attentionTimers.set(project.id, timer);
	}

	/** The settings the user saved, or what the host told so far (nothing before its first look ends). */
	#linkSettings(project: Project): ProjectLinkSettings {
		if (project.links !== null) return { ...project.links, detected: false };
		return { ...(this.linkDetector.cached(project.path) ?? NO_PROJECT_LINKS), detected: true };
	}

	/** Re-emit the summaries of the projects in a folder whose found links changed. */
	async #emitProjectsAt(path: string): Promise<void> {
		if (this.#onProjectState === undefined) return;
		for (const project of await this.store.list()) {
			if (project.path === path && project.links === null) this.#emit(await this.#summaryOf(project));
		}
	}

	/**
	 * A project's last activity. A project that is not open runs nothing, so a value a crash left at `working` or with
	 * running workers reads as idle with none; `failed` is about the last run and stays.
	 */
	async #activityFor(projectId: string, entry: RuntimeEntry | undefined): Promise<ProjectActivity> {
		const known = this.#activities.get(projectId);
		let activity = known ?? (await this.#activityStore.read(projectId)) ?? DEFAULT_ACTIVITY;
		const open = entry?.state === "open" || entry?.state === "opening";
		if (!open) activity = idleActivity(activity);
		if (known === undefined || !sameActivity(known, activity)) this.#activities.set(projectId, activity);
		return activity;
	}

	/** Re-emit a project's summary after its activity changed; the activity is already in the cache. */
	async #emitProject(projectId: string): Promise<void> {
		if (this.#onProjectState === undefined) return;
		const entry = this.#runtimes.get(projectId);
		const project = entry?.project ?? (await this.store.load(projectId));
		if (project === undefined) return;
		this.#emit(await this.#summaryOf(project));
	}

	#emit(summary: ProjectSummary): void {
		if (this.#onProjectState === undefined) return;
		try {
			this.#onProjectState(summary);
		} catch (error) {
			this.#log(`project ${summary.id}: state listener failed: ${errorMessage(error)}`);
		}
	}

	/** What a worker waits for outside its transcript began or ended. A closed project has nobody to tell. */
	workerWaitChanged(projectId: string, conversationId: number): void {
		this.#runtimes.get(projectId)?.runtime?.board.workerWaitChanged(conversationId);
	}

	#emitBoard(projectId: string, board: Board, legacyBoard: Board, beforeLater: Board, liveOnly = false, workersOnly = false): void {
		if (this.#onBoardState === undefined) return;
		try {
			this.#onBoardState(projectId, board, legacyBoard, beforeLater, liveOnly, workersOnly);
		} catch (error) {
			this.#log(`project ${projectId}: board state listener failed: ${errorMessage(error)}`);
		}
	}

	#emitThreads(projectId: string, threads: ThreadSummary[], landingTurn: LandingTurn): void {
		if (this.#onThreadsState === undefined) return;
		try {
			this.#onThreadsState(projectId, threads, landingTurn);
		} catch (error) {
			this.#log(`project ${projectId}: thread state listener failed: ${errorMessage(error)}`);
		}
	}

	#emitWorkers(projectId: string, workers: WorkerSummary[], defaults: WorkerDefaults): void {
		if (this.#onWorkersState === undefined) return;
		try {
			this.#onWorkersState(projectId, workers, defaults);
		} catch (error) {
			this.#log(`project ${projectId}: worker state listener failed: ${errorMessage(error)}`);
		}
	}
}
