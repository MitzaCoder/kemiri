import { Inspector } from "./inspector.ts";
import { mediaPreview } from "./media-previews.ts";
import { validateProjectTour } from "./code-tours.ts";
import { FolderSearch } from "./folder-search.ts";
import { UsageDrainInvestigation } from "./usage-drain-investigation.ts";
import { UsageDrainProjects } from "./usage-drain-projects.ts";
import { loopbackTarget, TailscaleServe } from "./tailscale.ts";
import { listeningTcpPorts, type AppListenerSource } from "./app-listeners.ts";
import { BackendTailscale } from "./backend-tailscale.ts";
import { AgentApps } from "./agent-apps.ts";
import { ProjectFileWrites } from "./project-file-writes.ts";
import { ProjectFiles, projectFilesEnabled } from "./project-files.ts";
import { PhoneUpdates, phoneUpdateRoute, phoneUpdatesDirectory } from "./phone-updates.ts";
import { WorkerBrowserService, sweepOrphanLaunchers } from "./worker-browser.ts";
import { UserSettingsStore } from "./user-settings.ts";
import { ProjectSkillStore } from "./skills.ts";
import { McpService } from "./mcp.ts";
/**
 * The Bun server: `Bun.serve` on the configured interface (loopback by default) and the WebSocket protocol at `/ws`.
 * This is a backend only; the web app is deployed separately and talks to it over the socket.
 */
import { serverSettings } from "./server-settings.ts";
import { isIP } from "node:net";
import { hostname as computerHostname, tmpdir } from "node:os";
import { existsSync, realpathSync, statSync } from "node:fs";
import type { ServerWebSocket } from "bun";
import { DeviceAuth, DeviceAuthError, type AuthOptions, type Identity } from "./device-auth.ts";
import { authFailure, authJson, handleAuthHttp, bearer } from "./device-auth-http.ts";
import { startAuthControl } from "./device-auth-cli.ts";
import { speechService } from "./transcription.ts";
import { ProjectDeletions } from "./project-deletion.ts";
import { StoreScrubs } from "./store-scrubs.ts";
import { assertDataDirNotOwned } from "./data-dir-owner.ts";
import type { CredentialStore, Models, Provider } from "@earendil-works/pi-ai";
import type { SetTimer } from "@earendil-works/pi-durable";
import type { ImageProcessor } from "@earendil-works/pi-durable/tools";
import { DEFAULT_USAGE_DRAIN_MODE, type UsageDrainMode, HARNESS_FEATURES, SERVER_NAME } from "@kemiri/protocol";
import { basename, join } from "node:path";
import {
	ArtifactStore,
	type ArtifactStoreOptions,
	parseRange,
	ArtifactUrlSigner,
	loadOrCreateArtifactSecret,
	serveArtifact,
	requestOrigin,
} from "./artifacts.ts";
import { DraftStore } from "./drafts.ts";
import { localWebOrigin, serveWeb } from "./static-web.ts";
import { PromptCacheRetention } from "./cache-retention.ts";
import { ClientConnection, type ClientConnectionOptions } from "./connection.ts";
import { type LoadedSkill, loadAgentContext } from "./context.ts";
import { FileCredentialStore } from "./credentials.ts";
import { SubscriptionUsageService, type SubscriptionUsageOptions } from "./subscription-usage.ts";
import { usageRoleLabel } from "./usage-analysis.ts";
import { AdminCommands } from "./admin.ts";
import { UsageDrainMonitor } from "./usage-drain.ts";
import { UsagePauseGate } from "./usage-pause.ts";
import { ProviderOutageModels } from "./provider-outage.ts";
import { UsagePauseModels } from "./usage-pause-models.ts";
import type { UsagePause } from "@kemiri/protocol";
import {
	DEFAULT_HOSTNAME,
	DEFAULT_SHUTDOWN_TIMEOUT_MS,
	ensureDataDir,
	resolveAgentDir,
	resolveClaudeDir,
	resolveConfigDir,
	resolvePort,
} from "./data-dir.ts";
import { loadOrCreateDeviceId } from "./device-id.ts";
import { errorMessage, LOW_DISK_SPACE } from "./errors.ts";
import { OAuthLoginManager } from "./logins.ts";
import { MemoryMaintenanceClock, MemoryMaintenanceService, MemoryMaintenanceStore } from "./memory-maintenance.ts";
import { MemoryStore } from "./memory.ts";
import type { AntigravityInstaller } from "./antigravity-install.ts";
import { antigravityDefinition } from "./official-agents/antigravity.ts";
import { OfficialAgentMcpBridge } from "./official-agents/mcp-bridge.ts";
import { OfficialAgentSessions, isWorkerOnlyModel } from "./official-agents/provider.ts";
import { officialAgentAccounts } from "./official-agents/auth.ts";
import { readAntigravityQuota } from "./official-agents/antigravity-quota.ts";
import { LocalModelServers } from "./local-models.ts";
import { createHarnessModels } from "./models.ts";
import { startModelCatalogDriftCheck, type ModelCatalogDriftOptions } from "./model-catalog-drift.ts";
import {
	type Notifier,
	type PushTransport,
	Notifier as NotificationSender,
	type HoldScheduler,
	NotificationPresence,
	NotificationStateStore,
	NotificationStore,
	loadOrCreateVapidKeys,
	loginPromptNotification,
	usageLimitReachedNotification,
	sharedSubscriptionLimitKey,
	usageDrainWarningNotification,
	type NotificationEvent,
	maintenanceFailureNotification,
	resolveVapidKeyFile,
	resolveVapidSubject,
} from "./notifications.ts";
import { NotificationRecentStore } from "./notification-alerts.ts";
import { isOriginAllowed, resolveAllowedOrigins } from "./origins.ts";
import { ProjectStore } from "./projects.ts";
import { backfillProjects } from "./request-backfill.ts";
import { hasCatalogPrice, requestBilling } from "./request-billing.ts";
import { RequestLog, type RequestLogOptions } from "./request-log.ts";
import { LEGACY_REQUEST_LOG_FILE, REQUEST_LOG_FILE, RequestLogStore, type RequestCatalogPricing } from "./request-log-store.ts";
import { ProjectManager } from "./runtime.ts";
import { PullReviewNotesService } from "./pull-review-notes.ts";
import { PullReviewSubmitService } from "./pull-review-submit.ts";
import { PullReviewService } from "./pull-review.ts";
import { PullRequestReader } from "./pull-requests.ts";
import { GithubReviewReader, ScheduleEventPoller, ScheduleEventStore } from "./schedule-events.ts";
import { type RunCommand } from "./host-commands.ts";
import { resolveTimezone, ScheduleScheduler, ScheduleStore } from "./schedules.ts";
import { RECOVERY_JOURNAL_FILE, RECOVERY_MODE_FILE, readSelfUpdate, SelfUpdate, selfUpdateDisabledReason, updateInProgress } from "./self-update.ts";
import { runCandidateSelfTest } from "./candidate-self-test.ts";
import { failedSessionOpens, setSessionUpgradeObserver } from "./session-schema.ts";
import { LEDGER_FILE, LedgerWriter } from "./update-ledger.ts";
import { HealthCounters, type ServerHealth } from "./update-health.ts";
import { childEnvironment as updateChildEnvironment } from "./child-environment.ts";
import { resolveDeployStatusFile, resolveReleaseRoot } from "./server-status.ts";
import { updateReport } from "./update-report.ts";
import { ReleaseUpdates, type ReleaseUpdateOptions } from "./release-updates.ts";
import { ServerStatusService } from "./server-status.ts";
import { FcmSender, loadFcmServiceAccount, resolveFcmKeyFile } from "./fcm.ts";
import { resolvePushRelayEndpoint, validatePushRelayEndpoint } from "./push-relay/settings.ts";
import { PushRelayStore } from "./push-relay/store.ts";
import { PushRelayTransport } from "./push-relay/transport.ts";
import { StorageCleanup } from "./storage-cleanup.ts";
import { releaseDirectory, StorageMonitor } from "./storage-summary.ts";
import { DiskMonitor, type DiskReader, type DiskThreshold, diskLowNotification } from "./disks.ts";
import { CommandMeter, type CommandMeterOptions } from "./command-meter.ts";
import { CommandMemoryAlerts } from "./command-memory-alerts.ts";
import { TerminalHost, type TerminalHostOptions, terminalsEnabled } from "./terminals.ts";
import { SharedBrowser, type SharedBrowserOptions } from "./shared-browser.ts";
import { resolveToolCallCapMs } from "./tool-caps.ts";

export { DEFAULT_SHUTDOWN_TIMEOUT_MS };

export type StopServerOptions = {
	timeoutMs?: number;
	/** Throw `ShutdownTimeoutError` after forced teardown completes when any shutdown phase exceeds the deadline. */
	throwOnTimeout?: boolean;
};

export class ShutdownTimeoutError extends Error {
	readonly timeoutMs: number;
	readonly timedOutPhases: readonly string[];

	constructor(timeoutMs: number, timedOutPhases: readonly string[]) {
		super(`Shutdown timed out after ${timeoutMs}ms (unfinished: ${timedOutPhases.join(", ")})`);
		this.name = "ShutdownTimeoutError";
		this.timeoutMs = timeoutMs;
		this.timedOutPhases = timedOutPhases;
	}
}

/** Shorter messages, such as streamed tokens, cost more to compress than they save. */
const COMPRESSED_MESSAGE_MIN = 1024;

export type StartServerOptions = {
	/** Maximum time `stop()` waits for in-flight shutdown cleanup after closing the HTTP listener. Default 10 s. */
	shutdownTimeoutMs?: number;
	appListenerSource?: AppListenerSource;
	appTailscale?: TailscaleServe;
	/** Explicit executable override for isolated tests; production uses KEMIRI_ANTIGRAVITY_COMMAND. */
	antigravityCommand?: string;
	/** Inject a fake release installer in isolated tests. */
	antigravityInstaller?: (dataDir: string) => AntigravityInstaller;
	browsers?: WorkerBrowserService;
	updates?: Omit<ReleaseUpdateOptions, "file" | "onChange">;
	/** Usually `resolveDataDir()`; tests use a temp directory. */
	dataDir: string;
	auth?: AuthOptions;
	/** Public SPA files only; API and artifact authentication remain independent. */
	webDir?: string;
	/** Default: `KEMIRI_PORT`, else 7317. `0` picks a free port (the handle reports it). */
	port?: number;
	/** Default: `KEMIRI_HOST`, else 127.0.0.1. `0.0.0.0` listens on every interface. */
	hostname?: string;
	/**
	 * Browser origins allowed to open `/ws`. Default: `KEMIRI_ALLOWED_ORIGINS`, else none. Requests without an
	 * Origin header still need token authentication when auth is required.
	 */
	allowedOrigins?: readonly string[];
	/** Features advertised in `hello`. Default: every feature this server implements. */
	features?: readonly string[];
	/** Replace model access, for example with pi-ai's faux provider in tests. */
	models?: Models;
	/** Public model-list check. Tests can turn it off or supply a fake fetch and timer. */
	modelCatalogDrift?: ModelCatalogDriftOptions | false;
	/** Where the request log lives (`request-log.sqlite` in the data directory by default); `false` keeps none. */
	requestLog?: { file?: string } | false;
	/**
	 * The directory whose AGENTS.md and skills every conversation is given. Default: `KEMIRI_AGENT_DIR`, else
	 * `~/.pi/agent` of the user this process runs as.
	 */
	agentDir?: string;
	/**
	 * The harness's own config directory, whose SYSTEM.md and APPEND_SYSTEM.md apply to every conversation. Default:
	 * `KEMIRI_CONFIG_DIR`, else `${XDG_CONFIG_HOME:-~/.config}/aiki`.
	 */
	configDir?: string;
	/**
	 * Claude Code's home, whose skills, enabled plugins' skills and `.claude/skills` every conversation is also given.
	 * Default: `KEMIRI_CLAUDE_DIR`, else `~/.claude` of the user this process runs as.
	 */
	claudeDir?: string;
	/** Home whose .agents/skills are read; injectable for isolated tests. */
	homeDir?: string;
	/** Must match the store the models were created with. Default: `credentials.json` in the data directory. */
	credentials?: CredentialStore;
	/** `null` disables image processing; omitted creates the Photon worker processor on first project open. */
	images?: ImageProcessor | null;
	/** The Harness clock, for tests with a fake one (worker check-in timers). Default: `Date.now`. */
	now?: () => number;
	/** The Harness timer, for tests with a fake clock. Default: `setTimeout`. */
	setTimer?: SetTimer;
	/** How long the user's board edits wait before they reach the coordinator as one input. Default 3 s. */
	boardEditDebounceMs?: number;
	/**
	 * The timezone schedules run in. Default: `KEMIRI_TIMEZONE` when it names a zone, else the host's clock, else
	 * UTC; `schedules.list` reports what is in effect.
	 */
	timezone?: string;
	/**
	 * How long the coordinator's own `bash`/`powershell` calls may run before they are stopped with a message to
	 * delegate the work. Default: `KEMIRI_TOOL_CALL_CAP_MINUTES`, else two minutes. Workers are unaffected.
	 */
	toolCallCapMs?: number;
	/**
	 * Event schedules (GitHub review requests): the command that runs `gh` (default: the host's) and how often GitHub is
	 * read (default 2 minutes). Tests hand in a fake `gh`.
	 */
	githubReviews?: { run?: RunCommand; pollIntervalMs?: number; remote?: (repo: string) => string };
	/** Free disk space: how it is read, the low threshold and the poll interval. Defaults: statfs, the env, 3 minutes. */
	disks?: { read?: DiskReader; threshold?: DiskThreshold; intervalMs?: number };
	/** The command meter. Tests may inject one with fake readings; otherwise one over the data directory is created. */
	commandMeter?: CommandMeter;
	/** Command meter readings and timing, for tests and disposable demo servers. */
	commands?: Pick<CommandMeterOptions, "readProcesses" | "readSystemMemory" | "autoSample" | "now">;
	/** When `work_finished` goes out; see `ProjectManagerOptions.workFinished`. */
	workFinished?: { minWorkMs?: number; quietMs?: number };
	/** How long a client's request waits for a deleted coordinator's erase before it is told the project is busy. */
	storeScrubClientWaitMs?: number;
	/** How long an erase of a deleted project waits before it tries a step that failed again. */
	projectDeletionRetryMs?: number;
	/** Bounded startup recovery for replayed turns from a killed server. */
	startupRecovery?: { restartCap?: number; timeoutMs?: number };
	/** OAuth subscription logins. Defaults: a per-installation device ID in the data directory, 10 minute idle timeout. */
	logins?: {
		/** Stable installation ID for Sign in with ChatGPT. Default: `device-id` in the data directory. */
		deviceId?: () => string | Promise<string>;
		/** How the app introduces itself during login. */
		agentName?: string;
		/** A login with no client activity for this long is aborted. 0 disables it. */
		idleTimeoutMs?: number;
	};
	/** Subscription usage reads. Defaults: the real endpoints, a 5 minute poll while a client is connected. */
	subscriptionUsage?: Pick<
		SubscriptionUsageOptions,
		"fetch" | "anthropicBaseUrl" | "chatgptBaseUrl" | "opencodeGoBaseUrl" | "readAntigravityQuota" | "pollIntervalMs" | "afterTurnQuietMs" | "minReadGapMs"
	>;
	/**
	 * Artifacts. Defaults: `KEMIRI_ARTIFACT_MAX_BYTES` (else 2 GiB) per file, URLs valid 10 minutes, durations from
	 * `ffprobe` when it is on PATH.
	 */
	artifacts?: Pick<ArtifactStoreOptions, "maxFileBytes" | "probeDuration"> & { urlTtlMs?: number };
	/**
	 * Terminals (feature `terminal`): a PTY per attached session, each a zellij session. Default: on, unless
	 * `KEMIRI_TERMINALS` is `off`; `false` turns it off (it is then not advertised and its requests are refused).
	 * Tests hand in a plain-shell host or their own zellij sockets.
	 */
	terminals?: false | TerminalHostOptions;
	/**
	 * The shared browser (feature `shared-browser`). Default: advertised, unless `KEMIRI_SHARED_BROWSER` is `off`; `false`
	 * removes the capability. Even then it does nothing until the owner turns it on in the app. Tests hand in seams.
	 */
	/** Substitute a nonprivileged executable for transport tests. */
	findSudo?: () => string;
	sharedBrowser?: false | Partial<Pick<SharedBrowserOptions, "agentCommand" | "findChromium" | "retryDelays" | "onProxyCall" | "askTimeoutMs" | "startChromium">>;
	/** Read-only code roots are advertised unless disabled here or with `KEMIRI_PROJECT_FILES=off`. */
	projectFiles?: boolean;
	/**
	 * Serve the newest checked private phone APK the deploy kept. Default: the directory in `KEMIRI_PHONE_UPDATES_DIR`
	 * (private server environment), with an optional `KEMIRI_PHONE_UPDATES_SIGNER_SHA256` pin; off when unset.
	 */
	phoneUpdates?: { dir: string; signerSha256?: string } | false;
	log?: (message: string) => void;
	/**
	 * Where `server.status` reads the release and the deploy outcome. Default: discovered from where this code runs — the
	 * release root from this module's location and the deploy status file from the deploy root's layout (see
	 * `resolveDeployStatusFile`).
	 */
	status?: {
		/** The directory holding the running code's root `package.json`. */
		releaseRoot?: string;
		/** The deploy's `deploy-status.json`; `null` disables the deploy part. */
		deployStatusFile?: string | null;
	};
	/**
	 * Web Push. The key pair is generated on first start and shared by every backend, so a device subscribes once; tests
	 * point the transport at a fake push service and hand in a subject.
	 */
	notifications?: {
		/** The VAPID key pair file. Default: `KEMIRI_VAPID_KEY_FILE`, else `<data>/notifications/vapid.json`. */
		vapidKeyFile?: string;
		/** The VAPID `sub`. Default: `KEMIRI_VAPID_SUBJECT`, else the first HTTPS allowed origin. */
		subject?: string;
		/** How a push is posted. Default: `fetch`. */
		send?: PushTransport;
		/** Per-request deadline for Web Push HTTP sends. Default: `DEFAULT_PUSH_TIMEOUT_MS` (10 s). */
		requestTimeoutMs?: number;
		/** Default: 12 hours. */
		ttlSeconds?: number;
		/** The clock quiet hours are read against. Default: the server clock. */
		now?: () => number;
		/** How long events are held while the app is open (`NOTIFICATION_HOLD_MS`, 15 s); tests shorten it. */
		holdMs?: number;
		/** Runs the hold timers. Default: `setTimeout`; a test passes a fake clock. */
		schedule?: HoldScheduler;
		/**
		 * The FCM service-account key file for Android devices. Default: `KEMIRI_FCM_KEY_FILE`, else
		 * `<data>/notifications/fcm-service-account.json`; a missing file (or `null`) turns FCM off.
		 */
		fcmKeyFile?: string | null;
		/** Explicit test/operator override; null disables relay regardless of private settings. */
		relayEndpoint?: string | null;
		relayFetch?: typeof fetch;
		relayRequestTimeoutMs?: number;
		relayRandom?: () => number;
		/** FCM's origin and `fetch`, which tests point at a fake. Default: `https://fcm.googleapis.com` and `fetch`. */
		fcmEndpoint?: string;
		fcmFetch?: (input: string, init: RequestInit) => Promise<Response>;
		/** Per-request deadline for FCM token exchange and sends. Default: `DEFAULT_FCM_TIMEOUT_MS` (10 s). */
		fcmRequestTimeoutMs?: number;
	};
};

export type HarnessServer = {
	readonly hostname: string;
	readonly port: number;
	readonly url: string;
	readonly dataDir: string;
	readonly auth: DeviceAuth;
	/** The directory whose AGENTS.md and skills the projects read. */
	readonly agentDir: string;
	/** The harness's own config directory, whose SYSTEM.md and APPEND_SYSTEM.md the projects read. */
	readonly configDir: string;
	/** Claude Code's home, whose skills and `.claude/skills` the projects are also offered. */
	readonly claudeDir: string;
	readonly allowedOrigins: readonly string[];
	readonly features: readonly string[];
	/** The projects, their Harnesses and their workers in this process. */
	readonly manager: ProjectManager;
	/** The erases of deleted coordinators' data this process still owes. */
	readonly storeScrubs: StoreScrubs;
	/** Whole projects being deleted, and the erases this process still owes. */
	readonly projectDeletions: ProjectDeletions;
	/** Every project's schedules, kept on disk next to `project.json`. */
	readonly schedules: ScheduleStore;
	/** The backend's one clock: it opens a project when one of its schedules is due. */
	readonly scheduleScheduler: ScheduleScheduler;
	/** The backend's one poll of GitHub for event schedules; it runs only while an enabled one exists. */
	readonly scheduleEvents: ScheduleEventPoller;
	/** The backend's memory scopes, global and per project. */
	readonly memory: MemoryStore;
	/** The backend's memory maintenance: settings, status and the runs `memory.maintain` asks for. */
	readonly memoryMaintenance: MemoryMaintenanceService;
	/** The backend's maintenance clock: the one loop that maintains a scope nightly or after enough writes. */
	readonly maintenanceClock: MemoryMaintenanceClock;
	/** The release, deploy outcome and busy state this server reports. */
	readonly serverStatus: ServerStatusService;
	readonly storageMonitor: StorageMonitor;
	readonly releaseUpdates: ReleaseUpdates;
	/** The user's devices and the pushes to them. */
	readonly notifications: Notifier;
	/** The backend's command meter, shared by every project. */
	readonly commandMeter: CommandMeter;
	/** Every logged-in subscription's rate-limit windows. */
	readonly subscriptionUsage: SubscriptionUsageService;
	readonly usagePause: UsagePauseGate | undefined;
	readonly usageDrain: UsageDrainMonitor | undefined;
	/** Every project's artifacts, served at `/artifacts/<projectId>/<artifactId>` with a signed token. */
	readonly artifacts: ArtifactStore;
	/** The attached terminals; undefined when terminals are off. */
	readonly terminals: TerminalHost | undefined;
	/** The shared browser; undefined when the capability is off. */
	readonly sharedBrowser: SharedBrowser | undefined;
	/** One row per model request, for `cache.stats`; undefined when it is off or could not be opened. */
	readonly requestLog: RequestLog | undefined;
	/** Resolves once every project's transcripts were read back into the request log. */
	readonly requestLogBackfill: Promise<void>;
	stop(options?: StopServerOptions): Promise<void>;
};

type SocketData = {
	connection?: ClientConnection;
	/** Where the browser reached this backend, for the absolute URLs `artifacts.url` answers. */
	origin: string;
	source: string;
	identity?: Identity;
	timer?: ReturnType<typeof setTimeout>;
	preAuth?: boolean;
	localOwner?: boolean;
};

export async function startServer(options: StartServerOptions): Promise<HarnessServer> {
	const log = options.log ?? ((message: string) => console.log(message));
	const dataDir = options.dataDir;
	await assertDataDirNotOwned(dataDir);
	const auth = new DeviceAuth(dataDir, options.auth, options.now);
	auth.onAudit = (event, identifier) => log(`auth: ${event} ${identifier} minute=${Math.floor(auth.now() / 60_000)}`);
	await ensureDataDir(dataDir);

	if (!options.browsers) void sweepOrphanLaunchers(tmpdir(), log).catch(error => log(`agent-browser orphan sweep: ${error}`));
	const browsers = options.browsers ?? new WorkerBrowserService({ dataDir, log });
	// Resolve the operator-selected root once, not the projects or copies beneath it.
	// Use the same physical path for open-failure tracking, cleanup review and deletion.
	const store = new ProjectStore(realpathSync(dataDir));
	// No runtime, board reader, notification buffer, admin queue or usage writer has opened yet. Only the backend's own
	// records of a deleted coordinator are removed here; what grows with a store's size waits until the server answers.
	const installRoot = serverSettings.KEMIRI_INSTALL_DIR;
	let selfUpdate!: SelfUpdate;
	const updateMayGoBack = () => updateInProgress(selfUpdate?.state.phase ?? "idle") || Boolean(installRoot &&
		[RECOVERY_JOURNAL_FILE, RECOVERY_MODE_FILE, LEDGER_FILE].some(file => existsSync(join(installRoot, file))));
	const projectDeletions = await ProjectDeletions.prepare({ store, log, now: options.now ?? Date.now, setTimer: options.setTimer, retryMs: options.projectDeletionRetryMs });
	const storeScrubs = await StoreScrubs.prepare({ store, log,
		...(options.storeScrubClientWaitMs === undefined ? {} : { clientWaitMs: options.storeScrubClientWaitMs }),
		...(options.requestLog ? { requestLogFile: options.requestLog.file } : {}),
		// An update being checked may still put the old copies back, and compares the stores it upgraded with their state then.
		paused: updateMayGoBack });
	const credentials = options.credentials ?? new FileCredentialStore(join(dataDir, "credentials.json"));
	const connections = new Set<ClientConnection>();
	const sockets = new Set<ServerWebSocket<SocketData>>();
	let pendingHandshakes = 0;
	const officialAgents = new OfficialAgentSessions(dataDir, credentials, log, new OfficialAgentMcpBridge());
	const antigravity = antigravityDefinition(dataDir, options.antigravityCommand, options.antigravityInstaller?.(dataDir));
	const officialAgent: Provider = officialAgents.provider(antigravity);
	const antigravityAccounts = officialAgentAccounts.get(officialAgent)!;
	const registry = options.models ? undefined : createHarnessModels({ credentials, officialAgent });
	const unobservedModels = options.models ?? registry!;
	const localServers = registry && new LocalModelServers(registry, dataDir, options.homeDir);
	await localServers?.refresh();
	if (options.models && (options.antigravityCommand || options.antigravityInstaller)) {
		// Test setups supply a mutable catalog to retain their scripted coordinator provider.
		if (!("setProvider" in options.models) || typeof options.models.setProvider !== "function") throw new Error("An injected Antigravity command requires mutable models");
		options.models.setProvider(officialAgent);
	}
	const modelHasCatalogPrice = (provider: string, model: string) => hasCatalogPrice(unobservedModels.getModel(provider, model));
	const cacheReadPerToken = (provider: string, modelId: string): number | undefined => {
		const perMillion = unobservedModels.getModel(provider, modelId)?.cost.cacheRead;
		return perMillion === undefined ? undefined : perMillion / 1_000_000;
	};
	const inspectorFlag = join(dataDir, "inspector.enabled");
	const requestLog = openRequestLog(options.requestLog, dataDir, {
		inspectorEnabled: () => existsSync(inspectorFlag),
		log,
		cacheReadPerToken,
		billingFor: (provider) => requestBilling(credentials, unobservedModels, provider),
		...(antigravity.modelRates && unobservedModels.getProvider(antigravity.id) === officialAgent
			? { catalogPricing: { provider: antigravity.id, modelRates: antigravity.modelRates } } : {}),
		...(options.now === undefined ? {} : { now: options.now }),
	});
	let notifyUsageLimit: ((pause: UsagePause) => void) | undefined;
	let settleUsageLimits: ((pauses: UsagePause[]) => void) | undefined;
	let notifyUsageDrain: ((event: NotificationEvent) => void) | undefined;
	let usageDrain: UsageDrainMonitor | undefined;
	let drainInvestigation: UsageDrainInvestigation | undefined;
	let readUsageDrainMode: () => UsageDrainMode = () => DEFAULT_USAGE_DRAIN_MODE;
	let readReaderTimezone: () => string | undefined = () => undefined;
	const usagePause = (options.features ?? HARNESS_FEATURES).includes("usage-pause") ? await UsagePauseGate.open({
		dataDir, log,
		...(options.now === undefined ? {} : { now: options.now }),
		...(options.setTimer === undefined ? {} : { setTimer: options.setTimer }),
		describeDrain: pause => drainInvestigation?.drainState(pause),
		onChange: pauses => {
			settleUsageLimits?.(pauses);
			for (const connection of connections) connection.notifyUsagePause(pauses);
			drainInvestigation?.gateChanged();
		},
		onLimitReached: pause => notifyUsageLimit?.(pause),
		onResume: login => usageDrain?.startMeasuringAgain(login),
	}) : undefined;
	const subscriptionUsage = new SubscriptionUsageService({
		forecast: (providerId, window, now) => {
			const forecast = usageDrain?.forecast(providerId, window, now);
			if (!forecast || !requestLog) return undefined;
			const { scope, ...pace } = forecast;
			const spenders = requestLog.store.subscriptionSpendersSince(providerId, now - 10 * 60_000, scope)
				.filter(spender => spender.apiValue > 0).slice(0, 3).map(spender => ({
					label: spender.workerId ?? (spender.taskId ? `Task ${spender.taskId}`
						: spender.threadId && spender.threadId !== "main" ? spender.threadId : usageRoleLabel(spender.role)),
					model: spender.model,
					apiValue: spender.apiValue,
				}));
			return { ...pace, spenders };
		},
		onReading: (providerId, windows, at) => {
			usagePause?.observeReading(providerId, windows);
			usageDrain?.observe(providerId, windows, at);
		},
		onCredentialsChanged: providerId => {
			requestLog?.forgetRequestStarts(providerId);
			drainInvestigation?.credentialsChanged(providerId);
			usageDrain?.startMeasuringAgain(providerId);
		},
		...(requestLog && usagePause && (options.features ?? HARNESS_FEATURES).includes("usage-drain") &&
			(options.features ?? HARNESS_FEATURES).includes("user-settings") ? {
			onRequestStart: (provider: string, model: string, at: number) => requestLog.noteRequestStart(provider, model, at),
			hasRecentRequests: (provider: string, from: number, through: number) => readUsageDrainMode() !== "off" &&
				requestLog.hasLocalSubscriptionRequests(provider, from, through),
		} : {}),
		...(requestLog === undefined ? {} : { ledger: requestLog.store.ledger, terms: requestLog.store.subscriptionTerms }),
		models: unobservedModels,
		credentials,
		dataDir,
		...options.subscriptionUsage,
		...(unobservedModels.getProvider(antigravity.id) === officialAgent ? {
			readAntigravityQuota: (signal: AbortSignal, onInstalling: (message: string) => void) => antigravityAccounts.readSubscription(signal, async (profile, readSignal) => {
				const command = await antigravity.install(onInstalling);
				readSignal.throwIfAborted();
				return readAntigravityQuota(command, antigravity.pinnedVersion, profile, readSignal);
			}),
		} : {}),
		...(options.now === undefined ? {} : { now: options.now }),
		log,
		onChange: (subscriptions) => {
			for (const connection of connections) connection.notifySubscriptionsUsage(subscriptions);
		},
	});
	if (requestLog && usagePause && (options.features ?? HARNESS_FEATURES).includes("usage-drain") &&
		(options.features ?? HARNESS_FEATURES).includes("user-settings")) {
		const projects = new UsageDrainProjects(store, () => manager);
		drainInvestigation = await UsageDrainInvestigation.open({
			dataDir, gate: usagePause, log, notify: event => notifyUsageDrain?.(event),
			...(options.now === undefined ? {} : { now: options.now }),
			...(options.setTimer === undefined ? {} : { setTimer: options.setTimer }),
			chooseInvestigator: incident => projects.chooseInvestigator(incident),
			investigatorAvailable: investigator => projects.investigatorAvailable(investigator),
			deliverFacts: (incident, investigator) => projects.deliverFacts(incident, investigator),
			askOwner: incident => projects.askOwner(incident),
			readAnswer: question => projects.readAnswer(question),
			withdrawQuestion: incident => projects.withdrawQuestion(incident),
			chooseStopTargets: incident => projects.chooseStopTargets(incident),
			stopRuns: (incident, targets, stillHeld) => projects.stopRuns(incident, targets, stillHeld),
		});
		usageDrain = new UsageDrainMonitor({
			mode: () => readUsageDrainMode(),
			hasLocalRequests: (provider, from, through, scope) => requestLog.hasLocalSubscriptionRequests(provider, from, through, scope),
			isPaused: login => usagePause.isPaused(login),
			ignorePause: (login, forecast) => drainInvestigation!.ignorePause(login, forecast),
			alert: (providerLogin, forecast) => {
				const { limit, minutesLeft, minutesToReset } = forecast;
				if (minutesLeft === null || minutesToReset === null || !limit.resetsAt) return;
				const facts = { providerLogin, label: subscriptionUsage.label(providerLogin), limit: limit.label, minutesLeft, minutesToReset };
				if (forecast.level === "warning") {
					if (!notifyUsageDrain) return;
					const sharedLimitKey = sharedSubscriptionLimitKey(vapid.privateKey, "usage_drain_warning", subscriptionUsage.knownAccount(providerLogin), limit.resetsAt, limit.id);
					notifyUsageDrain(usageDrainWarningNotification({ ...facts, limitId: limit.id, resetsAt: limit.resetsAt,
						...(sharedLimitKey ? { sharedLimitKey } : {}) }));
					return;
				}
				const now = (options.now ?? Date.now)();
				drainInvestigation!.pause(providerLogin, facts.label, forecast, requestLog.drainRunSpend(providerLogin, now - 10 * 60_000, now, limit.scope));
			},
			...(options.now === undefined ? {} : { now: options.now }),
		});
	}
	// Every model request passes the usage service, which reads rate-limit headers and notices when a turn ends, and the
	// request log, which writes a row for each turn's request once it ends. Outside both, the cache retention each
	// conversation asks for is added to its request's options, so the log records it.
	const usageModels = subscriptionUsage.observeModels(unobservedModels);
	const cacheRetention = new PromptCacheRetention();
	const observedModels = cacheRetention.applyTo(requestLog?.observeModels(usageModels) ?? usageModels);
	const isSubscriptionLogin = async (providerId: string) => {
		const billing = await requestBilling(credentials, unobservedModels, providerId);
		return billing === "subscription" || billing === "plan_key";
	};
	const usagePauseModels = usagePause && new UsagePauseModels({
		gate: usagePause, isSubscriptionLogin, label: login => subscriptionUsage.label(login),
		...(options.now === undefined ? {} : { now: options.now }),
		onWaitChange: (projectId, conversationId) => manager.workerWaitChanged(projectId, conversationId),
	});
	const providerOutages = new ProviderOutageModels(options.setTimer);
	const models = providerOutages.wrap(usagePauseModels?.wrap(observedModels) ?? observedModels);
	if (usagePause) requestLog?.warming.skipWhileUsagePaused(login => usagePause.isPaused(login));
	const hostname = options.hostname ?? DEFAULT_HOSTNAME;
	const port = options.port ?? resolvePort();
	let boundPort = port;
	const allowedOrigins = options.allowedOrigins ?? resolveAllowedOrigins();
	// Without its log, `cache.stats` has nothing to answer with.
	// A terminal is a shell as this server's user, so it can be switched off per backend and is then not even advertised.
	const terminals =
		options.terminals === false || (options.terminals === undefined && !terminalsEnabled())
			? undefined
			: new TerminalHost({
					configFile: join(dataDir, "terminals", "zellij-config.kdl"),
					...(options.terminals ?? {}),
					log,
				});
	const sharedBrowser = options.sharedBrowser === false || (options.sharedBrowser === undefined && serverSettings.KEMIRI_SHARED_BROWSER?.trim().toLowerCase() === "off")
		? undefined
		: new SharedBrowser({
			configDir: options.configDir ?? resolveConfigDir(), dataDir, log, ...(options.now === undefined ? {} : { now: () => new Date(options.now!()).toISOString() }),
			agentCommand: async () => { const ready = await browsers.ensureReady(); return typeof ready === "string" ? null : ready.binary; },
			timeZone: () => readReaderTimezone() ?? options.timezone ?? resolveTimezone(),
			...(options.sharedBrowser ?? {}),
		});
	await sharedBrowser?.open();
	const relaySetting = options.notifications?.relayEndpoint === undefined
		? resolvePushRelayEndpoint() : options.notifications.relayEndpoint;
	const relayEndpoint = relaySetting ? validatePushRelayEndpoint(relaySetting) : undefined;
	const projectFiles = (options.projectFiles ?? projectFilesEnabled()) ? new ProjectFiles() : undefined;
	const phoneUpdatesDir = options.phoneUpdates === undefined ? phoneUpdatesDirectory(serverSettings) : options.phoneUpdates ? options.phoneUpdates.dir : undefined;
	const phoneUpdateSigner = options.phoneUpdates === undefined ? serverSettings.KEMIRI_PHONE_UPDATES_SIGNER_SHA256 : options.phoneUpdates ? options.phoneUpdates.signerSha256 : undefined;
	const phoneUpdates = phoneUpdatesDir === undefined ? undefined : new PhoneUpdates({ dir: phoneUpdatesDir, ...(phoneUpdateSigner ? { signerSha256: phoneUpdateSigner } : {}) });
	const features = (options.features ?? HARNESS_FEATURES).filter(
		(feature) =>
			(feature !== "phone-updates" || phoneUpdates !== undefined) &&
			((feature !== "cache-stats" && feature !== "cache-health" && feature !== "cache-keep-warm" && feature !== "usage-breakdown" && feature !== "recorded-usage" && feature !== "subscription-value" && feature !== "task-usage") ||
				requestLog !== undefined) &&
			((feature !== "answers-work-and-tasks" && feature !== "answers-bulk-read") || (options.features ?? HARNESS_FEATURES).includes("answers")) &&
			(feature !== "usage-drain" || usageDrain !== undefined) &&
			(feature !== "terminal" || terminals !== undefined) &&
			(feature !== "admin-commands" || auth.mode === "required") &&
			(feature !== "browser-navigation" && feature !== "shared-browser" || sharedBrowser !== undefined) &&
			(feature !== "project-files" || projectFiles !== undefined) &&
			(feature !== "pull-review-notes" || ["pull-diffs", "pull-requests"].every(required => (options.features ?? HARNESS_FEATURES).includes(required as typeof HARNESS_FEATURES[number]))) &&
			(feature !== "pull-review-submit" || (options.features ?? HARNESS_FEATURES).includes("pull-diffs")) &&
			(feature !== "pull-diffs" || (options.features ?? HARNESS_FEATURES).includes("pull-requests")) &&
			(feature !== "files-quick-open" || (projectFiles !== undefined && (options.features ?? HARNESS_FEATURES).includes("project-files"))) &&
			(feature !== "tour-reanchor" || (projectFiles !== undefined && ["project-files", "code-sources", "artifacts"].every(required => (options.features ?? HARNESS_FEATURES).includes(required)))) &&
			((feature !== "code-sources-facts" && feature !== "code-source-distance") || (projectFiles !== undefined && ["project-files", "code-sources"].every(required => (options.features ?? HARNESS_FEATURES).includes(required)))) &&
			(feature !== "code-sources" || (projectFiles !== undefined && (options.features ?? HARNESS_FEATURES).includes("project-files"))) &&
			(feature !== "project-files-write" || (projectFiles !== undefined && (options.features ?? HARNESS_FEATURES).includes("project-files"))) &&
			(feature !== "task-change-sets" || (options.features ?? HARNESS_FEATURES).includes("project-changes")) &&
			(feature !== "task-code-review" || (options.features ?? HARNESS_FEATURES).includes("task-links")) &&
			(feature !== "task-review-files" || ["task-change-sets", "task-code-review", "task-links", "project-changes"].every(required => (options.features ?? HARNESS_FEATURES).includes(required))) &&
			(feature !== "project-changes-working" || (projectFiles !== undefined && (options.features ?? HARNESS_FEATURES).includes("project-changes"))) &&
   (feature !== "task-workers" || (options.features ?? HARNESS_FEATURES).includes("task-live")) &&
   (feature !== "task-live-watcher" || (options.features ?? HARNESS_FEATURES).includes("task-live")) &&
			(feature !== "fcm-relay-v1" || (relayEndpoint !== undefined &&
				(options.features ?? HARNESS_FEATURES).includes("device-auth-v1"))),
	);
	// One VAPID key pair for every backend: a browser holds one subscription, so the key cannot belong to one process.
	const notificationsDir = join(dataDir, "notifications");
	const vapidKeyFile = options.notifications?.vapidKeyFile ?? resolveVapidKeyFile(dataDir);
	const vapid = await loadOrCreateVapidKeys(vapidKeyFile);
	const notificationNow = options.notifications?.now ?? options.now ?? Date.now;
	const notificationStore = new NotificationStore({ dir: notificationsDir, log });
	await notificationStore.read(notificationNow());
	const notificationState = new NotificationStateStore({ dir: notificationsDir, log });
	await notificationState.read();
	// FCM for the Android app: on when the user has put the Firebase project's service-account key in place.
	const fcmKeyFile =
		options.notifications?.fcmKeyFile === undefined ? resolveFcmKeyFile(dataDir) : options.notifications.fcmKeyFile;
	const fcmAccount = fcmKeyFile === null ? undefined : await loadFcmServiceAccount(fcmKeyFile, log);
	const fcm =
		fcmAccount === undefined
			? undefined
			: new FcmSender({
					account: fcmAccount,
					...(options.notifications?.fcmEndpoint === undefined ? {} : { endpoint: options.notifications.fcmEndpoint }),
					...(options.notifications?.fcmFetch === undefined ? {} : { fetch: options.notifications.fcmFetch }),
					...(options.notifications?.fcmRequestTimeoutMs === undefined
						? {}
						: { requestTimeoutMs: options.notifications.fcmRequestTimeoutMs }),
					log,
				});
	let relay: PushRelayTransport | undefined;
	if (relayEndpoint) {
		const relayStore = new PushRelayStore(notificationsDir);
		await relayStore.read(notificationNow());
		relay = new PushRelayTransport({
			store: relayStore, endpoint: relayEndpoint, backendId: auth.backendId,
			sessionActive: (sessionId) => auth.active(sessionId),
			now: options.notifications?.now ?? options.now ?? Date.now,
			...(options.notifications?.schedule ? { schedule: options.notifications.schedule } : {}),
			...(options.notifications?.relayFetch ? { fetch: options.notifications.relayFetch } : {}),
			...(options.notifications?.relayRandom ? { random: options.notifications.relayRandom } : {}),
			...(options.notifications?.relayRequestTimeoutMs
				? { requestTimeoutMs: options.notifications.relayRequestTimeoutMs } : {}),
		});
	}
	const notificationPresence = new NotificationPresence();
	const recentAlerts = features.includes("in-app-alerts") ? new NotificationRecentStore(notificationsDir, log) : undefined;
	await recentAlerts?.read((options.notifications?.now ?? options.now ?? Date.now)());
	const notifications = new NotificationSender({
		...(recentAlerts ? { inAppAlerts: {
			store: recentAlerts,
			backendKey: auth.backendId,
			alert: (alert, now) => {
				const recipients = [...connections].filter(connection => connection.acceptsAlert(alert.kind));
				const soundTarget = notificationPresence.soundTarget(recipients, now);
				for (const connection of recipients) connection.notifyAlert({ type: "notifications.alert", alert, sound: connection === soundTarget });
			},
			resolved: (event) => { for (const connection of connections) connection.notifyAlert(event); },
		} } : {}),
		...(relay ? { relay } : {}),
		computerName: computerHostname().split(".")[0] ?? "",
		projectName: async projectId => (await store.load(projectId).catch(() => undefined))?.name,
		...(features.includes("notification-needs-you-badge") ? { needsYouTotal: () => manager.needsYouTotal() } : {}),
		sessionActive: (sessionId) => auth.active(sessionId),
		store: notificationStore,
		state: notificationState,
		vapid,
		subject: options.notifications?.subject ?? resolveVapidSubject(allowedOrigins),
		presence: notificationPresence,
		...(options.notifications?.holdMs === undefined ? {} : { holdMs: options.notifications.holdMs }),
		...(options.notifications?.schedule === undefined ? {} : { schedule: options.notifications.schedule }),
		...(options.notifications?.send === undefined ? {} : { send: options.notifications.send }),
		...(options.notifications?.requestTimeoutMs === undefined
			? {}
			: { requestTimeoutMs: options.notifications.requestTimeoutMs }),
		...(options.notifications?.ttlSeconds === undefined ? {} : { ttlSeconds: options.notifications.ttlSeconds }),
		...(fcm === undefined ? {} : { fcm }),
		isArchived: async (projectId) => store.isGone(projectId) || (await store.load(projectId).catch(() => undefined))?.archived === true,
		...(options.notifications?.now === undefined && options.now === undefined
			? {}
			: { now: options.notifications?.now ?? options.now }),
		log,
	});
	settleUsageLimits = pauses => {
		const active = new Set(pauses.map(pause => `usage-limit:${pause.providerLogin}`));
		const now = (options.notifications?.now ?? options.now ?? Date.now)();
		void notifications.resolveAlerts(card => card.kind === "usage_limit_reached" && !active.has(card.tag) &&
			(!card.sharedLimitKey || !card.expiresAt || Date.parse(card.expiresAt) <= now));
	};
	if (usagePause) settleUsageLimits(usagePause.state());
	// Events that were in their hold when the last process ended carry on with the rest of their time.
	notifications.restore();
	notifyUsageDrain = event => notifications.notify(event);
	notifyUsageLimit = pause => {
		const sharedLimitKey = sharedSubscriptionLimitKey(vapid.privateKey, "usage_limit_reached", subscriptionUsage.knownAccount(pause.providerLogin), pause.until);
		notifications.notify(usageLimitReachedNotification({ ...pause, label: subscriptionUsage.label(pause.providerLogin),
			...(sharedLimitKey ? { sharedLimitKey } : {}) }));
	};
	log(
		`kemiri: notifications ${notificationStore.file} (VAPID key ${vapidKeyFile}, sub ${notifications.subject})`,
	);
	const agentDir = options.agentDir ?? resolveAgentDir();
	const configDir = options.configDir ?? resolveConfigDir();
	const transcription = await speechService(configDir, models);
	const claudeDir = options.claudeDir ?? resolveClaudeDir();
	// The server may run as a system service whose HOME is not the user's, so what its prompts read is worth saying at
	// every start: the agent directory with its AGENTS.md and global skills, the harness's own config directory with the
	// system prompt files it holds, and Claude Code's home with the skills it adds.
	await browsers.ready;
	const globalContext = loadAgentContext({ agentDir, configDir, claudeDir, cwd: dataDir,
		agentBrowserCommand: browsers.availableCommand,
		...(options.homeDir === undefined ? {} : { homeDir: options.homeDir }) });
	const globalFile = globalContext.files.find((file) => file.scope === "global" && file.kind === "agents");
	const globalPromptFiles = globalContext.files.filter((file) => file.kind !== "agents");
	const globalSkillsFrom = (source: LoadedSkill["source"]): number =>
		globalContext.skills.filter((skill) => skill.scope === "global" && skill.source === source).length;
	const promptFileLabel =
		globalPromptFiles.length === 0
			? "no SYSTEM.md or APPEND_SYSTEM.md"
			: globalPromptFiles.map((file) => basename(file.path)).join(" and ");
	log(
		`kemiri: agent dir ${agentDir} (${globalFile === undefined ? "no AGENTS.md" : globalFile.path}; ${globalSkillsFrom("pi")} global skill${globalSkillsFrom("pi") === 1 ? "" : "s"})`,
	);
	log(`kemiri: config dir ${configDir} (${promptFileLabel})`);
	log(
		`kemiri: claude dir ${claudeDir} (${globalSkillsFrom("claude")} global skill${globalSkillsFrom("claude") === 1 ? "" : "s"})`,
	);
	log(
		`kemiri: global skills ${globalSkillsFrom("harness")} harness, ${globalSkillsFrom("pi")} pi, ${globalSkillsFrom("claude")} claude`,
	);

	// Set below, once the maintenance clock exists; a memory write is what tells it a scope may be due.
	let maintenanceClock: MemoryMaintenanceClock | undefined;
	const memory = new MemoryStore({
		dataDir,
		log,
		onChange: (scope, projectId) => {
			for (const connection of connections) connection.notifyMemory(scope, projectId);
			maintenanceClock?.wake();
		},
	});
	// The global scope exists and is watched from the start, so an edit made by hand reaches the index and the app even
	// before a request names it.
	await memory.start().catch((error: unknown) => {
		log(`kemiri: memory at ${memory.globalDir} is unavailable: ${errorMessage(error)}`);
	});
	log(`kemiri: memory ${memory.globalDir} (global) and projects/<id>/memory/ per project`);
	const logins = new OAuthLoginManager({
		models,
		log,
		deviceId: options.logins?.deviceId ?? (() => loadOrCreateDeviceId(join(dataDir, "device-id"))),
		agentName: options.logins?.agentName ?? SERVER_NAME,
		...(options.logins?.idleTimeoutMs === undefined ? {} : { idleTimeoutMs: options.logins.idleTimeoutMs }),
		onChange: (login) => {
			for (const connection of connections) connection.notifyLogin(login);
			if (login.status !== "prompt") void notifications.resolveAlerts(alert => alert.kind === "login_prompt" && alert.tag === `login:${login.id}`);
			if (login.status === "succeeded") {
				usagePause?.credentialsChanged(login.providerId);
				subscriptionUsage.credentialsChanged(login.providerId);
			}
		},
		onPrompt: (login, idleDeadline) => {
			const event = loginPromptNotification(login, idleDeadline === undefined ? undefined : new Date(idleDeadline).toISOString());
			if (event !== undefined) notifications.notify(event);
		},
	});
	// Every project's schedules, read without opening anything: the clock below arms one timer from them and a due run
	// opens the one project it belongs to.
	const schedules = new ScheduleStore({
		projects: store,
		...(options.now === undefined ? {} : { now: options.now }),
		...(options.timezone === undefined ? {} : { timezone: options.timezone }),
		log,
	});
	// Memory maintenance is the backend's, not a project's: it walks the scope directories and never opens a project.
	const maintenanceStore = new MemoryMaintenanceStore({ dataDir, log, enabledSetting: features.includes("memory-maintenance-enabled") });
	const memoryMaintenance = new MemoryMaintenanceService({
		memory,
		store: maintenanceStore,
		models: requestLog?.observeInternalModels(models, "backend-maintenance", "memory_maintenance") ?? models,
		projects: store,
		timezone: schedules.timezone,
		...(options.now === undefined ? {} : { now: options.now }),
		onChange: (scope, projectId) => {
			for (const connection of connections) connection.notifyMemory(scope, projectId);
		},
		onSettingsChange: () => maintenanceClock?.wake(),
		onFailure: (target, run) => {
			const projectId = target.scope === "project" ? target.projectId : null;
			// The name costs one small read; the push itself is fire and forget.
			void (projectId === null ? Promise.resolve(undefined) : store.load(projectId))
				.then((project) =>
					notifications.notify(
						maintenanceFailureNotification({
							scope: target.scope,
							projectId,
							projectName: project?.name ?? null,
							at: run.at,
							message: run.message,
						}),
					),
				)
				.catch((error: unknown) => log(`memory maintenance: notification failed: ${errorMessage(error)}`));
		},
		log,
	});
	maintenanceClock = new MemoryMaintenanceClock({
		service: memoryMaintenance,
		store: maintenanceStore,
		memory,
		dataDir,
		timezone: schedules.timezone,
		...(options.now === undefined ? {} : { now: options.now }),
		...(options.setTimer === undefined ? {} : { setTimer: options.setTimer }),
		log,
	});
	const artifacts = new ArtifactStore({
		dataDir,
		...(projectFiles && features.includes("project-files") ? { validateTour: async (projectId, input) => validateProjectTour(input, (await store.require(projectId)).path) } : {}),
		...(options.artifacts?.maxFileBytes === undefined ? {} : { maxFileBytes: options.artifacts.maxFileBytes }),
		...(options.artifacts?.probeDuration === undefined ? {} : { probeDuration: options.artifacts.probeDuration }),
		...(options.now === undefined ? {} : { now: options.now }),
		log,
		onChange: (event) => {
			for (const connection of connections) connection.notifyArtifact(event);
			manager.chatPages.artifactsChanged(event.projectId);
		},
	});
	const drafts = new DraftStore({
		dataDir,
		...(options.now === undefined ? {} : { now: options.now }),
		log,
		// The writer's own connection already has the answer; everyone else is told.
		onChange: (event, origin) => {
			for (const connection of connections) if (connection !== origin) connection.notifyDraft(event);
		},
	});
	const artifactSigner = new ArtifactUrlSigner({
		sessionActive: (sessionId) => auth.active(sessionId),
		required: () => auth.mode === "required",
		secret: await loadOrCreateArtifactSecret(dataDir),
		...(options.now === undefined ? {} : { now: options.now }),
		...(options.artifacts?.urlTtlMs === undefined ? {} : { ttlMs: options.artifacts.urlTtlMs }),
	});
	// Read by main's check-ins; the monitor starts once the status service it pushes through exists.
	let diskMonitor: DiskMonitor | undefined;
	// Installed shells also accept two fixed loopback origins. Fill these after binding
	// so a dynamically selected port is never mistaken for the configured port (or 0).
	const mcpOrigins = [...allowedOrigins];
	const mcp = new McpService(dataDir, credentials, options.now, mcpOrigins, flow => {
		for (const connection of connections) connection.notifyMcpOAuth(flow);
	});
	await mcp.open();
	const skills = new ProjectSkillStore(dataDir, projectId => {
		for (const connection of connections) connection.notifySkills(projectId);
	});
	await skills.open();
 skills.marketplaces.start();
	const userSettings = new UserSettingsStore(dataDir, settings => {
		usageDrain?.settingsChanged();
		for (const connection of connections) connection.notifyUserSettings(settings);
	}, settings => {
		for (const connection of connections) connection.notifyAppSettings(settings);
	}, () => boundPort);
	await userSettings.open();
	readUsageDrainMode = () => userSettings.usageDrainMode;
	readReaderTimezone = () => userSettings.readerTimezone;
	usageDrain?.settingsChanged();
	const tailscale = options.appTailscale ?? new TailscaleServe();
	const trustedProxies = options.auth?.trustedProxies ?? serverSettings.KEMIRI_TRUSTED_PROXIES?.split(",") ?? [];
	const backendTailscale = new BackendTailscale({
		auth, tailscale, trustedProxies, backendPort: () => boundPort, appAddresses: () => userSettings.appSettings.addresses,
		listeningPorts: options.appListenerSource ? async () => {
			const listeners = await options.appListenerSource!.listeners();
			return listeners ? new Set(listeners.map(listener => listener.port)) : null;
		} : listeningTcpPorts,
		loopbackReady: async () => {
			try {
				const response = await fetch(`${loopbackTarget(boundPort)}/auth/status`, { redirect: "error", signal: AbortSignal.timeout(2000) });
				return response.ok && (await response.json() as { backendId?: string }).backendId === auth.backendId;
			} catch { return false; }
		},
	});
	const apps = features.includes("apps") ? new AgentApps({
		store, settings: () => userSettings.appSettings, backendPort: () => boundPort,
		...(options.appListenerSource === undefined ? {} : { listenerSource: options.appListenerSource }),
		tailscale,
		log,
		backendOrigins: () => [...auth.hosts, ...allowedOrigins],
		changed: projectId => { for (const connection of connections) connection.notifyApps(projectId); },
		...(options.now === undefined ? {} : { now: options.now }),
	}) : undefined;
	const commandMeter = options.commandMeter ?? new CommandMeter({
		dataDir,
		log,
		...(options.now === undefined ? {} : { now: options.now }),
		...options.commands,
	});
	await commandMeter.open();
	const scheduleEventStore = new ScheduleEventStore({ projects: store, log });
	const manager = new ProjectManager({
		scheduleEvents: scheduleEventStore,
		drafts,
		onDeletion: event => { for (const connection of connections) connection.notifyDeletion(event); },
		...(localServers && { localServers }),
		credentials,
		apps,
		officialAgents,
		browsers,
		...(sharedBrowser === undefined ? {} : { sharedBrowser }),
		userSettings,
		mcp,
		skills,
		...(options.homeDir === undefined ? {} : { homeDir: options.homeDir }),
		coordinatorOverview: features.includes("coordinator-overview"),
		taskFreshness: features.includes("task-freshness"),
  taskActivity: features.includes("task-activity"),
  taskState: features.includes("task-state"),
  taskPartStates: features.includes("task-part-states"),
  requestAttention: features.includes("request-attention"),
  requestDigest: features.includes("request-digest"),
  taskLive: features.includes("task-live"),
  taskWorkers: features.includes("task-workers"),
  boardWatched: projectId => [...connections].some(connection => connection.watchesBoard(projectId)),
  taskWatcher: features.includes("task-live-watcher"),
		reportAudit: features.includes("report-audit"),
		workerPickerProjectDefault: features.includes("worker-picker-project-default"),
		outsideModelLimit: features.includes("outside-model-limit"),
		projectRepository: features.includes("project-repository"),
		commandMeter,
		diskWarnings: () => diskMonitor?.warnings() ?? [],
		onSessionUpgradeLowSpace: (projectId, message) => {
			// This is a backend storage warning even if the affected project is archived (project events are muted).
			void store.load(projectId).catch(() => undefined).then(project => notifications.notify({
				kind: "disk_low", title: `Not enough disk space · ${project?.name ?? projectId}`,
				body: message, tag: `disk_low:session-upgrade:${projectId}`,
			}));
		},
		store,
		storeScrubs,
		artifacts,
		models,
		...(requestLog === undefined ? {} : { requestLog }),
		cacheRetention,
		providerOutages,
		...(usagePauseModels ? { usagePauseModels } : {}),
		...(drainInvestigation ? { drainInvestigation } : {}),
		memory,
		maintenance: memoryMaintenance,
		schedules,
		notifications,
		images: options.images,
		agentDir,
		configDir,
		claudeDir,
		toolCallCapMs: options.toolCallCapMs ?? resolveToolCallCapMs(),
		...(options.workFinished === undefined ? {} : { workFinished: options.workFinished }),
		...(options.startupRecovery === undefined ? {} : { startupRecovery: options.startupRecovery }),
		...(options.now === undefined ? {} : { now: options.now }),
		...(options.setTimer === undefined ? {} : { setTimer: options.setTimer }),
		log,
		onArchivedChange: () => {
			manager.pullRequests?.invalidate();
			void scheduleScheduler.wake();
			void scheduleEvents.wake();
		},
		onProjectState: (summary) => {
			for (const connection of connections) connection.notifyProject(summary);
		},
		onOverviewBoardChange: (projectId) => {
			for (const connection of connections) connection.notifyOverview(projectId);
		},
		onBoardState: (projectId, board, legacyBoard, beforeLater, liveOnly = false, workersOnly = false) => {
			for (const connection of connections) connection.notifyBoard(projectId, board, legacyBoard, beforeLater, liveOnly, workersOnly);
			if (!liveOnly) manager.pullRequests?.boardChanged(projectId, board);
		},
		onThreadsMessage: event => {
			for (const connection of connections) connection.notifyThreadMessage(event);
		},
		onThreadsState: (projectId, threads, landingTurn) => {
			for (const connection of connections) connection.notifyThreads(projectId, threads, landingTurn);
			manager.chatPages.threadsChanged(projectId, threads);
		},
		...(options.boardEditDebounceMs === undefined ? {} : { boardEditDebounceMs: options.boardEditDebounceMs }),
  answersWorkAndTasks: features.includes("answers-work-and-tasks"),
  ...(features.includes("answers") ? { onAnswersChanged: (projectId: string, answerId: string, deleted?: true) => {
   for (const connection of connections) connection.notifyAnswer(projectId, answerId, deleted);
  } } : {}),
		onWorkersState: (projectId, workers, defaults) => {
			for (const connection of connections) connection.notifyWorkers(projectId, workers, defaults);
		},
	});
	if (features.includes("admin-commands")) {
  manager.admin = new AdminCommands({ dataDir, ...(options.findSudo ? {findSudo:options.findSudo} : {}), drain: manager.drain, required: () => auth.mode === "required",
   changed: request => {
    manager.workerWaitChanged(request.projectId, request.conversationId);
    for (const connection of connections) connection.notifyAdmin(request);
    const tag = `admin:${request.requestId}`;
    if (request.status === "waiting") {
     notifications.notify({kind: "board_question", tag, key: `${tag}:${request.tries}`,
      projectId: request.projectId, ...(request.taskId ? {taskId: request.taskId} : {}),
      title: "Run as administrator?", body: "Open Kemiri to review one command. Nothing runs without approval.",
      expiresAt: request.expiresAt});
    } else void notifications.resolveAlerts(alert => alert.tag === tag);
   },
   wake: async (r,message) => {
    const {runtime}=await manager.open(r.projectId,{patient:true});
    if(runtime.project.archived)return;
    const id=`admin:${r.requestId}`;
    if(await runtime.threads.deliverAgentNotice(r.threadId,r.conversationId,r.taskId,message,id,"Administrator command").catch(()=>false))return;
    await runtime.threads.deliverAlertMessage("main",message,id,"queue");
   },
  });
  manager.admin.recover();
 }
 const commandMemoryAlerts = new CommandMemoryAlerts({
		notify: event => notifications.notify(event),
		ownerAlertsEnabled: () => userSettings.commandMemoryAlerts,
		wake: async (target) => {
			try {
				const { runtime } = await manager.open(target.projectId, { patient: true });
				if (runtime.project.archived) return false;
				const facts = async (id: string) => await runtime.threads.buildsItself(id) ? target.builderFacts : target.facts;
				if (target.threadId !== "main" && await runtime.threads.deliverAlertMessage(target.threadId, await facts(target.threadId), target.requestId, "refuse")) return true;
				return runtime.threads.deliverAlertMessage("main", await facts("main"), target.requestId, "queue");
			} catch (error) {
				log(`command memory alert: could not wake coordinator: ${errorMessage(error)}`);
				return false;
			}
		},
		log,
	});
	commandMeter.addEpisodeListener((episode, change, commands) => commandMemoryAlerts.onEpisode({ ...episode, commands }, change));

	// The backend's clock. It reads the persisted next runs, arms one timer for the soonest, and opens a project only when
	// one of its schedules comes due; `start()` also catches up once on whatever was missed while the process was off.
	const scheduleScheduler = new ScheduleScheduler({
		store: schedules,
		fire: (projectId, scheduleId, trigger) => manager.fireSchedule(projectId, scheduleId, trigger),
		...(options.now === undefined ? {} : { now: options.now }),
		...(options.setTimer === undefined ? {} : { setTimer: options.setTimer }),
		log,
	});
	if (features.includes("pull-requests")) manager.pullRequests = new PullRequestReader(async () => {
		const repos = new Map<string, string[]>();
		for (const project of await store.list()) {
			if (project.archived) continue;
			for (const repo of (await manager.links(project.id)).githubRepos) {
				const key = repo.toLowerCase();
				repos.set(key, [...(repos.get(key) ?? []), project.id]);
			}
		}
		return repos;
	}, options.githubReviews?.run, {
		file: join(dataDir, "pull-request-later.json"),
		...(options.now ? { now: options.now } : {}),
		...(options.githubReviews?.pollIntervalMs ? { intervalMs: options.githubReviews.pollIntervalMs } : {}),
		linkedBoards: async () => {
			const boards = new Map<string, import("@kemiri/protocol").Board>();
			for (const project of await store.list()) {
				if (!project.archived && (await schedules.list(project.id)).some(schedule => schedule.spec.kind === "github-review-requested")) boards.set(project.id, await manager.board(project.id, false));
			}
			return boards;
		},
		projectName: async id => (await store.require(id)).name,
		notify: event => notifications.notify(event),
		resolve: tag => { void notifications.resolveAlerts(card => card.tag === tag); },
		boardAttentionCount: () => manager.needsYouTotal(false),
	});
	if (features.includes("pull-diffs")) manager.pullReview = new PullReviewService({ dataDir, links: id => manager.links(id), projectPath: async id => (await store.require(id)).path,
		...(options.githubReviews?.run ? { run: options.githubReviews.run } : {}), ...(options.githubReviews?.remote ? { remote: options.githubReviews.remote } : {}), ...(options.now ? { now: options.now } : {}) });
	if (features.includes("pull-review-submit") && manager.pullReview) manager.pullReviewSubmit = new PullReviewSubmitService({ dataDir, reader: manager.pullReview, requireProject: id => store.require(id), ...(options.githubReviews?.run ? { run: options.githubReviews.run } : {}), ...(options.now ? { now: options.now } : {}) });
	if (features.includes("pull-review-notes") && manager.pullReview) manager.pullReviewNotes = new PullReviewNotesService({ dataDir, reviews: manager.pullReview, models, modelForProject: async id => (await store.require(id)).workerModels[0], drafts: manager.pullReviewSubmit });
	// The poll of GitHub for event schedules: it reads once for every project, and opens a project only to run a request.
	const scheduleEvents = new ScheduleEventPoller({
		store: schedules,
		events: scheduleEventStore,
		projects: store,
		reader: manager.pullRequests ? { read: () => manager.pullRequests!.readReviews() } : new GithubReviewReader({
			...(options.githubReviews?.run === undefined ? {} : { run: options.githubReviews.run }),
			...(options.now === undefined ? {} : { now: options.now }),
		}),
		projectRepos: async (projectId) => (await manager.links(projectId)).githubRepos,
		fire: (projectId, scheduleId, request, fireOptions) =>
			manager.fireScheduleEvent(projectId, scheduleId, request, fireOptions),
		...(options.githubReviews?.pollIntervalMs === undefined
			? {}
			: { intervalMs: options.githubReviews.pollIntervalMs }),
		...(options.now === undefined ? {} : { now: options.now }),
		...(options.setTimer === undefined ? {} : { setTimer: options.setTimer }),
		log,
	});
	manager.scheduleEvents = scheduleEvents;
	// Any change to a schedule reaches connections watching that project's schedules and wakes the clock, so a save takes effect at once.
	const pushSchedules = (projectId: string): void => {
		let watched = false;
		for (const connection of connections) {
			if (connection.watchesSchedules(projectId)) { watched = true; break; }
		}
		if (!watched) return;
		void (async () => {
			try {
				const list = await schedules.list(projectId);
				for (const connection of connections) connection.notifySchedules(projectId, list, schedules.timezone);
			} catch (error) {
				log(`project ${projectId}: could not push schedules: ${errorMessage(error)}`);
			}
		})();
	};
	schedules.onChange = (projectId) => {
		pushSchedules(projectId);
		void scheduleScheduler.wake();
		void scheduleEvents.wake();
	};
	// A note on how the last check of GitHub went reaches the app, and nothing else: it must not wake the poller.
	schedules.onEventStateChange = pushSchedules;

	const releaseUpdates = await ReleaseUpdates.create({
		report: () => updateReport(serverSettings.KEMIRI_INSTALL_DIR, dataDir, serverSettings.KEMIRI_INSTALLED_VERSION),
		file: join(dataDir, "release-updates.json"),
		installedVersion: serverSettings.KEMIRI_INSTALLED_VERSION ?? null,
		...(serverSettings.KEMIRI_UPDATE_CHANNEL === "pilot" || serverSettings.KEMIRI_UPDATE_CHANNEL === "stable" || serverSettings.KEMIRI_UPDATE_CHANNEL === "rc" ? { channel: serverSettings.KEMIRI_UPDATE_CHANNEL } : {}),
		...options.updates,
		onChange: () => { void serverStatus.changed(); },
	});
	manager.projectDeletions = projectDeletions;
	projectDeletions.connect({
		store, artifacts, schedules, memory, browsers, drafts, maintenance: memoryMaintenance, notifications, terminals, apps, sharedBrowser,
		admin: manager.admin, mcp, skills, officialAgents, commandMeter, drainInvestigation, requestLog,
		get storageMonitor() { return storageMonitor; },
		blocked: projectId => updateMayGoBack() ? "Kemiri is updating. Delete the project when the update is finished."
			: manager.deletions.events().some(event => event.projectId === projectId) ? "A coordinator of this project is being deleted. Wait until that is finished." : undefined,
		paused: updateMayGoBack,
		isOpen: projectId => manager.isOpen(projectId),
		closeProject: projectId => manager.closeDeletedProject(projectId),
		repositories: async projectId => (await manager.links(projectId)).githubRepos,
		pullRequests: () => manager.pullRequests,
		forgetReviews: repos => manager.pullReview?.forget(repos),
		rewriteRequestLog: () => storeScrubs.rewriteLogs(),
		onHidden: () => {
			manager.pullRequests?.invalidate();
			void scheduleScheduler.wake();
			void scheduleEvents.wake();
			void diskMonitor?.check();
		},
		onKept: projectId => { void store.load(projectId).then(project => project && manager.summary(project)).then(summary => {
			if (summary) for (const connection of connections) connection.notifyProject(summary);
		}).catch(() => undefined); },
	}, event => { for (const connection of connections) connection.notifyProjectDeletion(event); });
	let serverStatus!: ServerStatusService;
	const possibleDeployFile = options.status?.deployStatusFile ?? resolveDeployStatusFile(options.status?.releaseRoot ?? resolveReleaseRoot());
	const watcherManaged = Boolean(options.status?.deployStatusFile || serverSettings.KEMIRI_DEPLOY_STATUS_FILE ||
		(possibleDeployFile && (!serverSettings.KEMIRI_INSTALL_DIR || existsSync(possibleDeployFile))));
	selfUpdate = new SelfUpdate({
		root: serverSettings.KEMIRI_INSTALL_DIR,
		disabledReason: selfUpdateDisabledReason(serverSettings, watcherManaged),
		updates: () => releaseUpdates.state, drain: manager.drain,
		waitTimeoutMs: (() => {
			const value = Number(serverSettings.KEMIRI_UPDATE_WAIT_TIMEOUT_MS ?? 300_000);
			return Number.isFinite(value) && value >= 0 ? value : 300_000;
		})(),
		stage: async (version, channel) => {
			const root = serverSettings.KEMIRI_INSTALL_DIR!;
			const installation = await Bun.file(join(root, ".aiki-install.json")).json();
			const child = Bun.spawn([installation.launcher, "stage-update", "--version", version, "--channel", channel,
				...(serverSettings.KEMIRI_RELEASE_BASE_URL ? ["--release-base-url", serverSettings.KEMIRI_RELEASE_BASE_URL] : [])],
				{ env: { ...updateChildEnvironment(), KEMIRI_INSTALL_DIR: root }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
			const [code, , stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
			if (code !== 0) throw new Error(stderr.trim().slice(-1000) || "Release verification/preparation failed");
		},
		// The candidate tests itself against clones of real stores before this release stops. KEMIRI_SELF_TEST=off skips it.
		...(serverSettings.KEMIRI_SELF_TEST === "off" || !serverSettings.KEMIRI_INSTALL_DIR ? {} : {
			selfTest: async (version: string) => {
				// The candidate clones every store, which an erase holds exclusively.
				await storeScrubs.settled();
				return runCandidateSelfTest({
					root: serverSettings.KEMIRI_INSTALL_DIR!, release: join(serverSettings.KEMIRI_INSTALL_DIR!, "releases", version), dataDir, env: { KEMIRI_SELF_TEST_SIMULATE: serverSettings.KEMIRI_SELF_TEST_SIMULATE },
				});
			},
		}),
		recordFailure: (version, failure) => releaseUpdates.recordFailure(version, failure),
		onChange: () => { manager.restartHolding = selfUpdate?.holding ?? false; void serverStatus?.changed(); }, log,
	});
	serverStatus = await ServerStatusService.create({
		selfUpdate: () => selfUpdate.state,
		updates: () => releaseUpdates.state,
		busy: () => manager.busy(),
		disks: () => diskMonitor?.disks ?? [],
		...(options.status?.releaseRoot === undefined ? {} : { releaseRoot: options.status.releaseRoot }),
		...(options.status?.deployStatusFile === undefined ? {} : { deployStatusFile: options.status.deployStatusFile }),
		log,
		onChange: (status) => {
			for (const connection of connections) connection.notifyServerStatus(status);
			void notifications.deployProblem(status.deploy);
		},
	});
	releaseUpdates.start();
	diskMonitor = new DiskMonitor({
		dataDir,
		projects: async () => (await store.list()).map((project) => ({ label: project.name, path: project.path })),
		...(options.disks?.read === undefined ? {} : { read: options.disks.read }),
		...(options.disks?.threshold === undefined ? {} : { threshold: options.disks.threshold }),
		...(options.now === undefined ? {} : { now: options.now }),
		onChange: () => void serverStatus.changed(),
		onLow: (disk, crossedAt) => notifications.notify(diskLowNotification(disk, crossedAt)),
		log,
	});
	await diskMonitor.start(options.disks?.intervalMs);
	const storageMonitor = new StorageMonitor({
		dataDir, log,
		inputs: async () => ({
			workspaces: await manager.workspaceStates(),
			disk: diskMonitor?.disks.find(disk => disk.path === dataDir),
			releases: serverStatus.release ? await releaseDirectory(serverStatus.releaseRoot) : undefined,
			requestLog: options.requestLog ? options.requestLog.file : undefined,
		}),
		onChange: summary => {
			for (const connection of connections) connection.notifyStorageSummary(summary);
		},
	});
	// The deploy status the file holds now: an attempt that failed or rolled back before this process started is news
	// after a restart too, and the persisted marker keeps it to once per attempt.
	void notifications.deployProblem(serverStatus.deploy);
	const release = serverStatus.release;
	log(`kemiri: release ${release === null ? "none (running from a checkout)" : release.name}`);
	log(
		`kemiri: deploy status ${
			serverStatus.deployStatusFile === null
				? `none (no deploy root for ${serverStatus.releaseRoot})`
				: serverStatus.deployStatusFile
		}`,
	);

	// Even read-only requests can upgrade a store. Admit clients only after the owner socket
	// can answer pilot.8's health check and the supervisor has committed this release.
	let sessionsReady = false;
	// Stores open and can be paged over the owner socket. With a supervisor that checks new releases this comes first, so a
	// store that cannot be opened is found while the supervisor can still return; clients and background work wait for sessionsReady.
	let storesReady = false;
	const healthCounters = new HealthCounters();
	const startedAt = new Date().toISOString();
	const folderSearch = new FolderSearch(options.homeDir);
	const connectionOptions = {
		inspector: new Inspector(
			inspectorFlag,
			async id => { await store.require(id); await storeScrubs.beforeRead(id); return store.sessionPath(id); },
			(id, conversationId, internal) => requestLog?.store.inspectorRows(id, conversationId, internal) ?? [],
			manager.files, requestLog?.store.recordings, model => isWorkerOnlyModel(models, model),
		),
		health: healthCounters,
		folderSearch,
		userSettings,
		fileWrites: new ProjectFileWrites(),
		projectFiles,
		manager,
		credentials,
		logins,
		notifications,
		features,
		serverStatus: () => serverStatus.status(),
		storageSummary: () => storageMonitor.summary,
		refreshStorage: workspaces => { void storageMonitor.refreshAfterCleanup(workspaces); },
		releaseUpdates,
		selfUpdate,
		updateHolding: () => selfUpdate.holding,
		drain: (timeoutMs) => {
			manager.drain.drain(timeoutMs);
			const until = manager.drain.drainingUntil;
			return {
				drainingUntil: until === undefined ? null : new Date(until).toISOString(),
				toolCalls: manager.drain.toolCalls,
			};
		},
		subscriptionUsage,
		...(usagePause ? { usagePause, isSubscriptionLogin } : {}),
		...(requestLog === undefined ? {} : { requestLog }),
		...(terminals === undefined ? {} : { terminals }),
		...(sharedBrowser === undefined ? {} : { sharedBrowser }),
		drafts,
		log,
	} satisfies Omit<ClientConnectionOptions, "io">;
	const activate = (ws: ServerWebSocket<SocketData>): void => {
		clearTimeout(ws.data.timer);
		if (ws.data.preAuth) {
			pendingHandshakes--;
			ws.data.preAuth = false;
		}
		if (ws.data.identity) {
			const sid = ws.data.identity.sessionId;
			auth.connected.set(sid, (auth.connected.get(sid) ?? 0) + 1);
		}
		const connection = new ClientConnection({
			...connectionOptions,
			deviceAuth: { store: auth, identity: ws.data.identity, localOwner: ws.data.localOwner === true },
			artifactUrls: { signer: artifactSigner, origin: ws.data.origin },
			io: {
				send: (message) => {
					const text = JSON.stringify(message);
					ws.send(text, text.length >= COMPRESSED_MESSAGE_MIN);
				},
				sendBinary: (bytes) => {
					ws.sendBinary(bytes);
				},
				close: (code, reason) => {
					ws.close(code, reason);
				},
			},
		});
		ws.data.connection = connection;
		connections.add(connection);
		subscriptionUsage.clientConnected();
	};
	const server = Bun.serve<SocketData>({
		hostname,
		port,
		maxRequestBodySize: 51 * 1024 * 1024,
		async fetch(request, bunServer) {
			const url = new URL(request.url);
			if (!sessionsReady) {
				// Only the two public static resources are available to a local readiness probe, never a session or WebSocket.
				if (storesReady && options.webDir && request.method === "GET" && request.headers.get("x-kemiri-readiness") === "1" &&
					bunServer.requestIP(request)?.address === "127.0.0.1" && localWebOrigin(url.origin, bunServer.port ?? port) &&
					(url.pathname === "/" || url.pathname === "/aiki-local.json")) return serveWeb(request, options.webDir);
				return new Response("Kemiri is starting", { status: 503 });
			}
			healthCounters.request();
			if (url.pathname.split("/").some(part => store.isGone(part))) return new Response("This project was deleted.", { status: 410 });
			const peer = bunServer.requestIP(request)?.address ?? "unknown";
			const tailnetOrigin = backendTailscale.forwardedOrigin(peer, request.headers);
			const trusted = trustedProxies.includes(peer) || Boolean(tailnetOrigin &&
				(backendTailscale.addsLoopbackTrust || trustedProxies.includes("127.0.0.1")));
			if (tailnetOrigin && (!trusted || backendTailscale.activeOrigin !== tailnetOrigin || auth.mode !== "required" || !auth.hosts.includes(tailnetOrigin))) {
				return authJson({ error: { code: "forbidden_host" } }, 403);
			}
			if (options.webDir && !tailnetOrigin && !localWebOrigin(url.origin, bunServer.port ?? port)) return new Response("Forbidden host", { status: 403 });
			const forwardedSource = trusted ? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() : undefined;
			const source = forwardedSource && isIP(forwardedSource) ? forwardedSource : peer;
			const forwardedHost = trusted ? request.headers.get("x-forwarded-host") : null;
			const forwardedProto = trusted ? request.headers.get("x-forwarded-proto") : null;
			const backendOrigin = tailnetOrigin ?? `${forwardedProto ?? url.protocol.slice(0, -1)}://${forwardedHost ?? request.headers.get("host") ?? url.host}`;
			const loopback = [
				`http://127.0.0.1:${bunServer.port}`,
				`http://localhost:${bunServer.port}`,
				`http://[::1]:${bunServer.port}`,
			];
			const hostAllowed = auth.hostAllowed(backendOrigin, loopback);
			if (!hostAllowed) {
				if (auth.mode === "required") return authJson({ error: { code: "forbidden_host" } }, 403);
				if (auth.mode === "optional" && auth.observeHost(backendOrigin))
					log("auth: observed unapproved backend host (see owner CLI)");
			}
			const origin = request.headers.get("origin");
			const required = auth.mode === "required";
			// The installed shell already accepts these exact loopback origins for auth and
			// WebSockets. Artifact fetches need the same CORS policy when localhost and
			// 127.0.0.1 name the same installation (images alone do not need CORS).
			const webOrigins = options.webDir ? [
				...loopback.filter(origin => localWebOrigin(origin, bunServer.port ?? port)), ...(tailnetOrigin ? [tailnetOrigin] : []),
			] : [];
			const artifactOrigins = options.webDir ? [...allowedOrigins, ...webOrigins] : allowedOrigins;
			const speech = url.pathname === "/transcription" || url.pathname === "/transcription/settings";
			const originAllowed = isOriginAllowed(origin, allowedOrigins, required || speech || url.pathname.startsWith("/auth/")) ||
				(origin !== null && webOrigins.includes(origin));
			if (!originAllowed && (required || speech || url.pathname.startsWith("/auth/")))
				return authJson({ error: { code: "forbidden_origin" } }, 403);
			// Optional/off signed artifacts retain the pre-auth HTTP/CORS behaviour, including disallowed Origins.
			// A list of new pages waits its turn for the one browser that draws them.
			if (url.pathname.startsWith("/artifacts/") && url.searchParams.has("preview")) bunServer.timeout(request, 150);
			if (!required && url.pathname.startsWith("/artifacts/"))
				return (
					(await serveArtifact(request, {
						store: artifacts,
						signer: artifactSigner,
						allowedOrigins: artifactOrigins,
						exactOrigins: false,
						log,
					})) ?? new Response("Not found", { status: 404 })
				);
			const cors: Record<string, string> = { "cache-control": "no-store", vary: "Origin" };
			if (origin !== null && originAllowed) cors["access-control-allow-origin"] = origin;
			if (request.method === "OPTIONS" && (required || speech || url.pathname.startsWith("/auth/") || url.pathname.startsWith("/attachments/")))
				return new Response(null, {
					status: 204,
					headers: {
						...cors,
						"access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
						"access-control-allow-headers": "Authorization, Content-Type, Range",
						"access-control-expose-headers": "Retry-After",
					},
				});
			if (speech) {
				let response: Response;
				try {
					// Same rule as attachments: no device token is needed when authentication is off.
					if (auth.mode !== "off") auth.authenticate(bearer(request));
					bunServer.timeout(request, 150);
					response = await transcription(request);
				} catch (error) {
					response = authFailure(error);
				}
				for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
				return response;
			}
			if (url.pathname.startsWith("/auth/")) {
				const local =
					!trusted &&
					["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer) &&
					loopback.includes(backendOrigin) &&
					![...request.headers.keys()].some((name) => name === "forwarded" || name.startsWith("x-forwarded-"));
				const response = await handleAuthHttp(
					request,
					auth,
					source === "127.0.0.1" || source === "::1" ? "loopback" : source,
					local,
				);
				for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
				response.headers.set("access-control-expose-headers", "Retry-After");
				return response;
			}
			if (url.pathname === "/ws") {
				const origin = request.headers.get("origin");
				if (!originAllowed) {
					return new Response("Forbidden origin", {
						status: 403,
						headers: { "content-type": "text/plain; charset=utf-8" },
					});
				}
				try {
					if (required) {
						auth.limit(`handshake:${source}`, 30);
						auth.limit("handshake-global", 120);
						if (pendingHandshakes >= 100) throw new DeviceAuthError("rate_limited", 429, 5);
					}
				} catch (error) {
					return authFailure(error);
				}
				const data: SocketData = {
					origin: required ? backendOrigin : requestOrigin(request),
					source: peer,
					preAuth: true,
					localOwner: !trusted && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer) && loopback.includes(backendOrigin) &&
						![...request.headers.keys()].some(name => name === "forwarded" || name.startsWith("x-forwarded-")),
				};
				if (bunServer.upgrade(request, { data })) {
					pendingHandshakes++;
					return undefined;
				}
				return new Response("Expected a WebSocket upgrade at /ws", {
					status: 426,
					headers: { upgrade: "websocket" },
				});
			}
			const phoneRoute = phoneUpdateRoute(url.pathname);
			if (phoneRoute) {
				if (!originAllowed) return new Response("Forbidden origin", { status: 403 });
				if (!phoneUpdates || !features.includes("phone-updates")) return new Response("Not found", { status: 404 });
				if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
				try {
					// Same rule as attachments: every read checks the device's current access token; no signed or public links.
					if (auth.mode !== "off") auth.authenticate(bearer(request));
				} catch (error) {
					return authFailure(error);
				}
				if (phoneRoute.kind === "apk") return phoneUpdates.serve(request, phoneRoute.commit);
				const offer = await phoneUpdates.current();
				return authJson({ offer }, 200, cors);
			}
			if (url.pathname.startsWith("/attachments/")) {
				if (!originAllowed) return new Response("Forbidden origin", { status: 403 });
				if (!features.includes("chat-files-v1")) return new Response("Not found", { status: 404 });
				try {
					// No signed/public links: every read/write checks the device's current access token.
					if (auth.mode !== "off") auth.authenticate(bearer(request));
					const parts = url.pathname.split("/");
					const projectId = parts[2] ?? "";
					await manager.requireProject(projectId);
					if (request.method === "POST" && parts.length === 3) {
						if (!request.body) return new Response("Choose a file to attach", { status: 400, headers: cors });
						const { conversation } = await manager.conversation(projectId, url.searchParams.get("threadId") ?? undefined);
						const length = request.headers.get("content-length");
						const file = await manager.files.put(projectId, conversation.id, url.searchParams.get("name") ?? "attachment", request.headers.get("content-type")?.split(";")[0] ?? "application/octet-stream", request.body, length === null ? undefined : Number(length));
						return Response.json(file, { headers: cors });
					}
					if ((request.method === "GET" || request.method === "HEAD") && parts.length === 5) {
						const file = await manager.files.get(projectId, Number(parts[3]), parts[4]!);
						const rendition = url.searchParams.get("rendition");
						const bytes = rendition === null ? Bun.file(file.path) : await mediaPreview(file.path, file, rendition, request.method === "GET");
						if (!bytes) return new Response("No preview", { status: 404, headers: cors });
						if (rendition && auth.mode !== "off") auth.authenticate(bearer(request));
						const range = parseRange(request.headers.get("range"), bytes.size);
						if (range === null) return new Response(null, { status: 416, headers: { ...cors, "content-range": `bytes */${bytes.size}` } });
						const body = range ? bytes.slice(range.start, range.end + 1) : bytes;
						return new Response(request.method === "HEAD" ? null : body, { status: range ? 206 : 200, headers: {
							...cors, "accept-ranges": "bytes", "content-length": String(body.size),
							...(range && { "content-range": `bytes ${range.start}-${range.end}/${bytes.size}` }),
							"content-type": rendition ? "image/jpeg" : "application/octet-stream",
							"content-disposition": rendition ? "inline" : `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
							"x-content-type-options": "nosniff", "content-security-policy": "sandbox", "cross-origin-resource-policy": "same-origin",
						} });
					}
					return new Response("Not found", { status: 404, headers: cors });
				} catch (error) {
					if (error instanceof DeviceAuthError) return authFailure(error);
					return new Response(error instanceof Error ? error.message : "Attachment failed", { status: 400, headers: cors });
				}
			}
			if (url.pathname.startsWith("/artifacts/")) {
				return serveArtifact(request, { store: artifacts, signer: artifactSigner, allowedOrigins: artifactOrigins, log }).then(
					(response) => response ?? new Response("Not found", { status: 404 }),
				);
			}
			// Pairing needs the public application shell before this browser has a device session.
			if (options.webDir) return serveWeb(request, options.webDir);
			if (auth.mode === "required") {
				try {
					auth.authenticate(bearer(request));
				} catch (error) {
					return authFailure(error);
				}
			}
			return new Response("Kemiri is an API-only backend; the app is deployed separately.", {
				status: 404,
				headers: { "content-type": "text/plain; charset=utf-8" },
			});
		},
		websocket: {
			open(ws) {
				sockets.add(ws);
				if (auth.mode === "required")
					ws.data.timer = setTimeout(() => {
						if (!ws.data.connection) ws.close(4401, "auth_required");
					}, 5000);
			},
			message(ws, message) {
				let connection = ws.data.connection;
				if (!connection) {
					let request: { type?: string; id?: string; auth?: { accessToken?: string } } = {};
					try {
						const required = auth.mode === "required";
						if (required && (typeof message !== "string" || Buffer.byteLength(message) > 8192))
							throw new DeviceAuthError("auth_required");
						try {
							request = JSON.parse(typeof message === "string" ? message : new TextDecoder().decode(message));
						} catch {
							if (required) throw new DeviceAuthError("auth_invalid");
							activate(ws);
							void ws.data.connection?.handle(message);
							return;
						}
						if (request === null || request.type !== "hello") {
							if (required) throw new DeviceAuthError("auth_required");
							activate(ws);
							void ws.data.connection?.handle(message);
							return;
						}
						if (request.auth !== undefined) {
							if (typeof request.auth?.accessToken !== "string") throw new DeviceAuthError("auth_invalid");
							const identity = auth.authenticate(request.auth.accessToken);
							if (required) auth.limit(`handshake-session:${identity.sessionId}`, 60);
							ws.data.identity = identity;
						} else if (auth.mode === "required") throw new DeviceAuthError("auth_required");
						activate(ws);
						connection = ws.data.connection;
					} catch (error) {
						const code = error instanceof DeviceAuthError ? error.code : "auth_invalid";
						ws.send(
							JSON.stringify({
								type: "error",
								...(typeof request?.id === "string" ? { id: request.id } : {}),
								error: {
									code,
									message: code,
									...(error instanceof DeviceAuthError && error.retryAfter
										? { data: { retryAfter: error.retryAfter } }
										: {}),
								},
							}),
						);
						ws.close(code === "auth_revoked" ? 4403 : 4401, code);
						return;
					}
				}
				if (connection !== undefined) void connection.handle(message);
			},
			close(ws) {
				sockets.delete(ws);
				if (ws.data.preAuth) {
					pendingHandshakes--;
					ws.data.preAuth = false;
				}
				clearTimeout(ws.data.timer);
				const sid = ws.data.identity?.sessionId;
				if (sid) auth.connected.set(sid, Math.max(0, (auth.connected.get(sid) ?? 1) - 1));
				const connection = ws.data.connection;
				ws.data.connection = undefined;
				if (connection === undefined) return;
				connections.delete(connection);
				subscriptionUsage.clientDisconnected();
				connection.close();
			},
			// Image inputs arrive as base64 inside a submit request.
			maxPayloadLength: 32 * 1024 * 1024,
			// Lists and transcripts shrink three to four times, which is most of the wait on a phone (T853).
			perMessageDeflate: true,
		},
		error(error) {
			log("http error: request failed");
			healthCounters.internalError();
			return new Response("Internal server error", { status: 500 });
		},
	});

	const actualPort = boundPort = server.port ?? port;
	try { await backendTailscale.load(); }
	catch (error) { log(`backend Serve: ${errorMessage(error)}`); }
	apps?.start(error => log(`agent apps: ${errorMessage(error)}`));
	if (options.webDir) mcpOrigins.push(`http://127.0.0.1:${actualPort}`, `http://localhost:${actualPort}`);

	auth.onRevoke = async (sessionId) => {
		manager.admin?.revoke(sessionId);
		for (const ws of sockets)
			if (ws.data.identity?.sessionId === sessionId) {
				ws.send(JSON.stringify({ type: "auth.sessionRevoked", sessionId }));
				ws.data.connection?.revoke();
				ws.close(4403, "auth_revoked");
			}
		artifactSigner.revoke(sessionId);
		await notifications.revokeSession(sessionId);
	};
	auth.onMode = (mode) => {
		manager.admin?.refresh();
		if (mode === "required")
			for (const ws of sockets)
				if (
					!ws.data.identity ||
					!auth.hostAllowed(ws.data.origin, [
						`http://127.0.0.1:${server.port}`,
						`http://localhost:${server.port}`,
						`http://[::1]:${server.port}`,
					])
				) {
					ws.data.connection?.close();
					ws.close(4401, ws.data.identity ? "auth_invalid" : "auth_required");
				}
	};
	auth.onChange = () => {
		for (const ws of sockets)
			if (ws.data.identity && ws.data.connection?.ready) ws.send(JSON.stringify({ type: "auth.devicesChanged" }));
	};
	auth.onPairing = (owner, pairing) => {
		for (const ws of sockets)
			if (ws.data.identity?.sessionId === owner) ws.send(JSON.stringify({ type: "auth.pairingRequested", pairing }));
	};
	let authSweepAt = auth.now();
	const authTimer = setInterval(() => {
		if (auth.now() - authSweepAt >= 60_000) {
			auth.sweep();
			authSweepAt = auth.now();
		}
		for (const ws of sockets)
			if (ws.data.identity)
				try {
					auth.check(ws.data.identity, 60_000);
				} catch (error) {
					const code = error instanceof DeviceAuthError ? error.code : "auth_invalid";
					ws.data.connection?.close();
					ws.close(code === "auth_revoked" ? 4403 : 4401, code);
				}
	}, 1000);
	authTimer.unref();
	/** One request through the same dispatch a client uses, without a network transport, identity, watches or retained session. */
	const askOwner = async (raw: string, type: string): Promise<unknown> => {
		let answer: unknown;
		const connection = new ClientConnection({
			...connectionOptions,
			io: { send: (message) => { answer = message; }, sendBinary: () => {}, close: () => {} },
		});
		try {
			if (type !== "hello") await connection.handle(JSON.stringify({ type: "hello", id: "owner-check", protocolVersion: 1 }));
			await connection.handle(raw);
			return answer;
		} finally { connection.close(); }
	};
	/** The supervisor's readiness and probation read. A deep read pages real projects, which opens (and so upgrades) their stores. */
	const serverHealth = async (deep: boolean, id: string, openProjects: string[]): Promise<{ type: "server.health"; id: string; health: ServerHealth }> => {
		const health: ServerHealth = {
			protocol: 1, installedVersion: serverSettings.KEMIRI_INSTALLED_VERSION ?? null, startedAt,
			stage: sessionsReady ? "open" : storesReady ? "ready" : "starting",
			storeOpenFailures: failedSessionOpens(), requests: healthCounters.recent(),
		};
		if (deep) {
			const listed = await askOwner(JSON.stringify({ type: "projects.list", id: "health-projects" }), "projects.list") as
				{ type?: string; projects?: { id: string; path: string }[] } | undefined;
			if (listed?.type !== "projects.list" || !Array.isArray(listed.projects)) throw new Error("Project list check failed");
			const recent = listed.projects
				.map(project => ({ project, at: statSync(store.sessionPath(project.id), { throwIfNoEntry: false })?.mtimeMs }))
				.filter((entry): entry is { project: typeof entry.project; at: number } => entry.at !== undefined && existsSync(entry.project.path))
				.sort((a, b) => b.at - a.at);
			const projects = openProjects.length ? recent.filter(({ project }) => openProjects.includes(project.id)) : recent.slice(0, 1);
			if (openProjects.length && projects.length !== openProjects.length) throw new Error("A previously open project is missing");
			const failures: NonNullable<ServerHealth["deep"]>["failures"] = [];
			for (const { project } of projects) {
				try {
					const answer = await askOwner(JSON.stringify({ type: "conversation.page", id: "health-page", projectId: project.id, limit: 1 }), "conversation.page") as { type?: string; error?: { code?: string; message?: string; data?: { reason?: string; neededBytes: number; freeBytes: number } } } | undefined;
					// Busy erasing a deleted coordinator: says nothing against this release.
					if (answer?.error?.code === "project_busy") continue;
					const shortage = answer?.error?.data?.reason === LOW_DISK_SPACE ? answer.error.data : undefined;
					if (shortage) failures.push({ projectId: project.id, code: LOW_DISK_SPACE, message: answer!.error!.message!, defect: false, shortage: { neededBytes: shortage.neededBytes, freeBytes: shortage.freeBytes } });
					else if (answer?.type === "error") failures.push({ projectId: project.id, code: answer.error?.code ?? "internal", message: answer.error?.message ?? "Internal server error", defect: true });
					else if (answer?.type !== "conversation.page") failures.push({ projectId: project.id, code: "no_answer", message: "No answer", defect: true });
				} catch (error) { failures.push({ projectId: project.id, code: "threw", message: errorMessage(error).slice(0, 300), defect: true }); }
			}
			health.deep = { projects: projects.length, paged: projects.length - failures.length, failures };
			health.storeOpenFailures = failedSessionOpens();
		}
		return { type: "server.health", id, health };
	};
	const authControl =
		options.auth?.controlSocket === false
			? undefined
			: await startAuthControl(auth, {
				loopbackOrigin: `http://127.0.0.1:${server.port}`, allowedOrigins,
				tailscale: backendTailscale, tailnetWebShell: Boolean(options.webDir),
				...(apps ? { serializeTailscale: apps.serializeServeChange.bind(apps) } : {}),
				healthCheck: async (raw) => {
					const request = JSON.parse(raw);
					// No arbitrary RPC forwarding: these are exactly the deploy integrity/drain checks and the supervisor's own.
					if (!request || !["hello", "server.status", "server.drain", "server.health", "projects.list", "conversation.page"].includes(request.type))
						throw new DeviceAuthError("invalid_command", 400);
					if (!storesReady && (request.type === "conversation.page" || (request.type === "server.health" && request.deep === true))) throw new DeviceAuthError("invalid_command", 400);
					if (request.type === "server.health") return await serverHealth(request.deep === true, typeof request.id === "string" ? request.id : "health", Array.isArray(request.openProjects) ? request.openProjects : []);
					return await askOwner(raw, request.type);
				},
			});

	let attentionPrepared = false;
	if (installRoot) {
		// No timer can prove success. Even after publishing success, pilot.8 will undo the
		// switch on restart if interrupted before it removes the recovery journal.
		const journal = join(installRoot, RECOVERY_JOURNAL_FILE);
		const initial = readSelfUpdate(installRoot);
		if (initial?.phase === "checking" || initial?.phase === "restarting" || existsSync(journal)) {
			const confirmed = () => {
				const state = readSelfUpdate(installRoot);
				const selected = state?.phase === "succeeded" ? state.toVersion : state?.phase === "rolled_back" ? state.fromVersion : null;
				return selected === serverSettings.KEMIRI_INSTALLED_VERSION;
			};
			if (serverSettings.KEMIRI_SUPERVISOR_PROTOCOL === "2" && initial && initial.toVersion === serverSettings.KEMIRI_INSTALLED_VERSION && existsSync(journal)) {
				// This supervisor checks the release before keeping it, and can put stores back if no work was written since.
				// Open the stores now so a failure is found while it can still return; clients and background work still wait.
				const ledger = new LedgerWriter(installRoot, initial.attempt, initial.toVersion);
				setSessionUpgradeObserver(event => {
					if (existsSync(journal) && readSelfUpdate(installRoot)?.attempt === initial.attempt) ledger.record(event);
					else setSessionUpgradeObserver(undefined);
				});
				log("kemiri: opening session stores; waiting for supervisor confirmation before admitting clients");
				await manager.prepareAttention();
				attentionPrepared = true;
				storesReady = true;
				while (!confirmed()) await Bun.sleep(100);
			} else {
				log("kemiri: waiting for supervisor confirmation before opening session stores");
				while (!(confirmed() && !existsSync(journal))) await Bun.sleep(100);
			}
		}
	}
	if (!attentionPrepared) await manager.prepareAttention();
	storesReady = true;
	sessionsReady = true;
	drainInvestigation?.start();
	log(`kemiri: schedules run in ${schedules.timezone}`);
	log(`kemiri: memory maintenance settings ${maintenanceStore.file}`);
	// Erase what a deletion left, now that the server answers.
	projectDeletions.start();
	storeScrubs.start({
		requestLog: () => requestLog?.store,
		idle: async () => { const busy = await manager.busy(); return busy.conversations === 0 && busy.workers === 0; },
		lowSpace: (projectId, neededBytes) => {
			void store.load(projectId).catch(() => undefined).then(project => notifications.notify({
				kind: "disk_low", title: `Deleted data not erased yet · ${project?.name ?? projectId}`,
				body: `Free at least ${Math.ceil(neededBytes / 2 ** 20)} MB of disk space. Kemiri erases it after the next restart.`,
				tag: `disk_low:scrub:${projectId}`,
			}));
		},
	});
	// Catch up on runs missed while the process was off, then arm the timer for the next one.
	await scheduleScheduler.start();
	const boardMaintenance = manager.maintainClosedBoards().catch(error => log(`board maintenance: ${errorMessage(error)}`));
 const stopWorkspaceSweeps = new AbortController();
 let workspaceSweep: Promise<void> | undefined;
 const cleanup = new StorageCleanup({ manager, log, signal: stopWorkspaceSweeps.signal, refresh: workspaces => { void storageMonitor.refreshAfterCleanup(workspaces); } });
 const sweepWorkspaces = () => {
  workspaceSweep ??= manager.sweepFinishedWorkspaces(stopWorkspaceSweeps.signal)
   .then(() => features.includes("storage-cleanup") ? cleanup.runIfEnabled() : undefined)
   .catch(error => log(`workspace cleanup: ${errorMessage(error)}`)).finally(() => { workspaceSweep = undefined; });
 };
 sweepWorkspaces();
 const workspaceSweepTimer = setInterval(sweepWorkspaces, 60 * 60_000);
 workspaceSweepTimer.unref?.();
	if (features.includes("storage-summary")) await storageMonitor.start();

	// Event schedules listen from here: GitHub is read at once if one is enabled, and every two minutes while one is.
	scheduleEvents.start();
	manager.pullRequests?.start();
	// A scope that changed while the process was off is maintained on the way in; then the nightly timer is armed.
	await maintenanceClock.start();
	const goCatalog = unobservedModels.getProvider("opencode-go");
	const stopModelCatalogDrift = goCatalog && recentAlerts && options.modelCatalogDrift !== false && serverSettings.KEMIRI_MODEL_CATALOG_CHECK !== "off"
		? startModelCatalogDriftCheck({ ...options.modelCatalogDrift, provider: goCatalog, configured: async () => (await unobservedModels.checkAuth(goCatalog.id)) !== undefined, notify: event => notifications.notify(event), log })
		: undefined;
	// Requests made before the request log existed are read back from the transcripts, in the background: live rows of a
	// project wait for its read-back. The log keeps its days by pruning now and once a day.
	let requestLogBackfill: Promise<void> = Promise.resolve();
	let pruneTimer: ReturnType<typeof setInterval> | undefined;
	if (requestLog !== undefined) {
		requestLog.prune();
		pruneTimer = setInterval(() => requestLog.prune(), 24 * 60 * 60 * 1000);
		pruneTimer.unref?.();
		requestLogBackfill = boardMaintenance
			// A store being erased is held exclusively, so reading it back would fail.
			.then(() => storeScrubs.settled())
			.then(() => store.list())
			.then((projects) =>
				backfillProjects({
					requestLog,
					projects: projects.map((project) => ({ id: project.id, sessionPath: store.sessionPath(project.id) })),
					cacheReadPerToken,
					hasCatalogPrice: modelHasCatalogPrice,
					log,
					...(options.now === undefined ? {} : { now: options.now }),
				}),
			)
			.catch((error: unknown) => log(`request log: read-back failed: ${errorMessage(error)}`));
	}
	let stopOutcomePromise: Promise<{ timedOut: boolean; timedOutPhases: string[]; timeoutMs: number }> | undefined;
	const handle: HarnessServer = {
		hostname,
		port: actualPort,
		url: `http://${hostname}:${actualPort}`,
		dataDir,
		auth,
		agentDir,
		configDir,
		claudeDir,
		allowedOrigins,
		features,
		manager,
		storeScrubs,
		projectDeletions,
		schedules,
		scheduleScheduler,
		scheduleEvents,
		memory,
		memoryMaintenance,
		maintenanceClock,
		serverStatus,
		storageMonitor,
		releaseUpdates,
		notifications,
		commandMeter,
		subscriptionUsage,
		usagePause,
		usageDrain,
		artifacts,
		terminals,
		sharedBrowser,
		requestLog,
		requestLogBackfill,
		async stop(stopOptions?: StopServerOptions): Promise<void> {
			if (stopOutcomePromise === undefined) {
				const timeoutMs = stopOptions?.timeoutMs ?? options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
				stopOutcomePromise = (async () => {
					const startedAt = Date.now();
					// Close the HTTP + WebSocket listener and active connections first so the server stops answering immediately.
					for (const connection of [...connections]) connection.close();
					connections.clear();
					void Promise.resolve(server.stop(true)).catch(() => undefined);

					await storeScrubs.stop();

					const bounded = Number.isFinite(timeoutMs) && timeoutMs > 0;
					const shutdownDeadline = bounded ? startedAt + timeoutMs : undefined;
					const forceReserveMs = bounded ? Math.min(500, Math.max(50, Math.floor(timeoutMs * 0.2))) : 0;
					const releaseReserveMs = bounded ? Math.min(2_000, Math.max(100, Math.floor(timeoutMs * 0.25))) : 0;
					const forceDeadline = bounded ? startedAt + Math.max(1, timeoutMs - forceReserveMs) : undefined;
					const predecessorDeadline = bounded ? startedAt + Math.max(1, timeoutMs - forceReserveMs - releaseReserveMs) : undefined;
					const remainingUntil = (deadline: number | undefined): number =>
						deadline === undefined ? Number.POSITIVE_INFINITY : Math.max(0, deadline - Date.now());

					const timedOutSet = new Set<string>();
					const pendingTasks = new Set<string>();

					const runTracked = (name: string, fn: () => Promise<unknown> | undefined): Promise<void> => {
						pendingTasks.add(name);
						return Promise.resolve()
							.then(fn)
							.then(() => undefined, () => undefined)
							.finally(() => { pendingTasks.delete(name); });
					};

					const waitUntil = async (task: Promise<unknown>, deadline: number | undefined): Promise<boolean> => {
						if (deadline === undefined) {
							await task;
							return true;
						}
						const waitMs = remainingUntil(deadline);
						if (waitMs <= 0) return false;
						let timer: ReturnType<typeof setTimeout> | undefined;
						try {
							const result = await Promise.race([
								task.then(() => "done" as const),
								new Promise<"timeout">((resolve) => {
									timer = setTimeout(() => resolve("timeout"), waitMs);
								}),
							]);
							return result === "done";
						} finally {
							if (timer !== undefined) clearTimeout(timer);
						}
					};

					let finished = false;
					const finish = () => {
						if (finished) return;
						finished = true;
						try { logins.cancelAll(); } catch { /* Best-effort teardown during shutdown. */ }
						try { usagePause?.close(); } catch { /* Best-effort teardown during shutdown. */ }
						try { terminals?.killNow(); } catch { /* Best-effort teardown during shutdown. */ }
						try { mcp.killNow(); } catch { /* Best-effort teardown during shutdown. */ }
						try { officialAgents.killNow(); } catch { /* Best-effort teardown during shutdown. */ }
						try { apps?.forceClose(); } catch { /* Best-effort teardown during shutdown. */ }
						try { memory.forceClose(); } catch { /* Best-effort teardown during shutdown. */ }
						try { requestLog?.forceClose(); } catch { /* Best-effort teardown during shutdown. */ }
						try { auth.close(); } catch { /* Best-effort teardown during shutdown. */ }
						// Retain ownership through asynchronous shutdown writes; always release it before returning.
						try { authControl?.stop(); } catch { /* Best-effort teardown during shutdown. */ }
					};

					try {
						// Stop every periodic timer, background trigger and new-work gate synchronously before any await.
						officialAgents.beginShutdown(predecessorDeadline);
						clearInterval(authTimer);
						clearInterval(workspaceSweepTimer);
						if (pruneTimer !== undefined) clearInterval(pruneTimer);
						stopWorkspaceSweeps.abort();
						scheduleScheduler.stop();
						scheduleEvents.stop();
						manager.pullRequests?.stop();
						maintenanceClock.stop();
						usagePause?.stopBackgroundWaits();
						serverStatus.stop();
						selfUpdate.stop();
						manager.admin?.close();
					manager.drain.stop();
						diskMonitor?.stop();
						stopModelCatalogDrift?.();
						notifications.stop();
						logins.cancelAll();

						const terminalGraceMs = bounded ? Math.min(2_000, Math.max(50, Math.floor(remainingUntil(forceDeadline) * 0.5))) : 2_000;

						// Run independent drains and standalone resource closers concurrently so one slow step cannot starve others.
						const independentTasks: Promise<void>[] = [
							runTracked("authControl.drainSettings", () => authControl?.drainSettings()),
							runTracked("storageMonitor.stop", () => storageMonitor.stop()),
							runTracked("apps.stop", () => apps?.stop()),
							runTracked("manager.pullReviewSubmit.stop", () => manager.pullReviewSubmit?.stop()),
							runTracked("releaseUpdates.stop", () => releaseUpdates.stop()),
							runTracked("drainInvestigation.close", () => drainInvestigation?.close()),
							runTracked("notifications.flush", () => notifications.flush()),
							runTracked("subscriptionUsage.stop", () => subscriptionUsage.stop()),
							runTracked("commandMeter.stop", () => commandMeter.stop()),
							runTracked("workspaceSweep", () => workspaceSweep),
							runTracked("boardMaintenance", () => boardMaintenance),
							runTracked("skills.marketplaces.close", () => skills.marketplaces.close()),
							runTracked("folderSearch.close", () => folderSearch.close()),
							runTracked("terminals.stop", () => terminals?.stop({ graceMs: terminalGraceMs })),
							// Chromium is left running on purpose, so a restart or deploy keeps the owner's sign-ins and tabs.
							runTracked("sharedBrowser.close", () => sharedBrowser?.close()),
						];

						// Bound predecessors to `predecessorDeadline` so dependent resource-release phases always get time to run.
						const managerCloseTask = runTracked("manager.closeAll", () => manager.closeAll());
						const backfillTask = runTracked("requestLogBackfill", () => requestLogBackfill);
						const memoryMaintenanceTask = runTracked("memoryMaintenance.stop", () => memoryMaintenance.stop());

						const memoryChain = (async () => {
							const done = await waitUntil(memoryMaintenanceTask, predecessorDeadline);
							if (!done && pendingTasks.has("memoryMaintenance.stop")) timedOutSet.add("memoryMaintenance.stop");
							await runTracked("memory.close", () => memory.close());
						})();

						const coreChain = (async () => {
							const managerDone = await waitUntil(managerCloseTask, predecessorDeadline);
							if (!managerDone && pendingTasks.has("manager.closeAll")) {
								timedOutSet.add("manager.closeAll");
								try { manager.forceClose(); } catch { /* Best-effort forced teardown. */ }
							}
							try { usagePause?.close(); } catch { /* Best-effort teardown. */ }
							await Promise.all([
								runTracked("officialAgents.close", () => officialAgents.close()),
								runTracked("mcp.close", () => mcp.close()),
							]);
						})();

						const requestLogChain = (async () => {
							const [managerDone, backfillDone] = await Promise.all([
								waitUntil(managerCloseTask, predecessorDeadline),
								waitUntil(backfillTask, predecessorDeadline),
							]);
							if (!managerDone && pendingTasks.has("manager.closeAll")) timedOutSet.add("manager.closeAll");
							if (!backfillDone && pendingTasks.has("requestLogBackfill")) timedOutSet.add("requestLogBackfill");
							await runTracked("requestLog.close", () => requestLog?.close());
						})();

						const allWork = Promise.all([
							...independentTasks,
							memoryChain,
							coreChain,
							requestLogChain,
							managerCloseTask,
							backfillTask,
							memoryMaintenanceTask,
						]);
						allWork.catch(() => undefined);

						const allDone = await waitUntil(allWork, forceDeadline);
						if (!allDone) {
							for (const name of pendingTasks) timedOutSet.add(name);
						}

						const timedOutPhases = [...timedOutSet];
						if (timedOutPhases.length > 0) {
							log(`Kemiri: shutdown timed out after ${timeoutMs}ms (unfinished: ${timedOutPhases.join(", ")}); finishing forced teardown`);
							logins.cancelAll();
							try { terminals?.killNow(); } catch { /* Best-effort teardown. */ }
							try { mcp.killNow(); } catch { /* Best-effort teardown. */ }
							try { apps?.forceClose(); } catch { /* Best-effort teardown. */ }
							try { manager.forceClose(); } catch { /* Best-effort teardown. */ }
							try { memory.forceClose(); } catch { /* Best-effort teardown. */ }
							try { requestLog?.forceClose(); } catch { /* Best-effort teardown. */ }
							const forceBudgetMs = bounded ? Math.max(50, remainingUntil(shutdownDeadline)) : 500;
							await officialAgents.forceKill(forceBudgetMs);
						}
						return { timedOut: timedOutPhases.length > 0, timedOutPhases, timeoutMs };
					} finally {
						finish();
					}
				})();
			}
			const outcome = await stopOutcomePromise;
			if (stopOptions?.throwOnTimeout && outcome.timedOut) {
				throw new ShutdownTimeoutError(outcome.timeoutMs, outcome.timedOutPhases);
			}
		},
	};
	return handle;
}

/** The request log at `config.file` (default in the data directory), or undefined when it is off or will not open. */
function openRequestLog(
	config: StartServerOptions["requestLog"],
	dataDir: string,
	options: Omit<RequestLogOptions, "store"> & { log: (message: string) => void; catalogPricing?: RequestCatalogPricing },
): RequestLog | undefined {
	if (config === false) return undefined;
	const file = config?.file ?? join(dataDir, REQUEST_LOG_FILE);
	try {
		if (config?.file === undefined && RequestLogStore.copyLegacy(join(dataDir, LEGACY_REQUEST_LOG_FILE), file)) {
			options.log(`kemiri: copied the request log of an earlier release into ${file}; the old file stays for a rollback`);
		}
		const store = RequestLogStore.open(file, {
			...(options.now === undefined ? {} : { now: options.now() }),
			...(options.catalogPricing === undefined ? {} : { catalogPricing: options.catalogPricing }),
		});
		options.log(`kemiri: request log ${file}`);
		return new RequestLog({ store, ...options });
	} catch (error) {
		// Model requests go on without it.
		options.log(`kemiri: request log ${file} is unavailable: ${errorMessage(error)}`);
		return undefined;
	}
}
