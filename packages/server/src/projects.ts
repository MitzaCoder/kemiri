import { DEFAULT_TASK_WATCHER, type TaskWatcherSettings } from "@kemiri/protocol";
/**
 * Project records on disk: one directory per project under `<data>/projects/<id>/`, holding `project.json` and the
 * project's `session.sqlite` (see `sessionPath`).
 */
import { randomBytes } from "node:crypto";
import { mkdir, readdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { ReportAuditSettings, LongPromptCache, ModelRef, ProjectCheckIns, ProjectLinks, ThinkingLevel, UiProof, WorkerModel } from "@kemiri/protocol";
import {
	DEFAULT_CHECK_INS,
	DEFAULT_OUTSIDE_MODEL_RUN_LIMIT,
	DEFAULT_REPORT_AUDIT,
	DEFAULT_LONG_PROMPT_CACHE,
	DEFAULT_UI_PROOF,
	normalizeGithubRepo,
	normalizeJiraSite,
	THINKING_LEVELS,
} from "@kemiri/protocol";
import { ServerError } from "./errors.ts";
import { encodeProjectAppRegistry, readAppRegistry, type AppRegistryDocument } from "./app-registry-document.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";

export const PROJECT_FILE = "project.json";
export const SESSION_FILE = "session.sqlite";
export const WORKSPACES_DIR = "workspaces";

export type Project = {
	version: 1;
	id: string;
	name: string;
	apps?: AppRegistryDocument;
	/** Absolute, symlink-free host directory. The coordinator's tools run with this as cwd. */
	path: string;
	createdAt: string;
	coordinator: {
		model: ModelRef | null;
		thinkingLevel: ThinkingLevel | null;
	};
	/** Defaults for workers, in order of preference, when nobody picked a worker model for this project yet. */
	workerModels: WorkerModel[];
	outsideModelRunLimit?: number | null;
	/** The coordinator's periodic check-ins on running workers. */
	checkIns: ProjectCheckIns;
	/** Which conversations ask for the one-hour prompt cache. */
	longPromptCache: LongPromptCache;
	keepPromptCacheWarm: boolean;
	promptCacheWarmHours: 1 | 2 | 4 | 8;
	/** Show UI changes: what agents prove with screenshots or videos; see `uiProofParagraph` in `workers.ts`. */
	uiProof: UiProof;
	/** Explicit opt-in only; absent on older project records. */
	allowFileWrites?: true;
	blockArtifactRequests?: boolean;
	reportAudit?: ReportAuditSettings;
	taskWatcher?: TaskWatcherSettings;
	/** Server-only switch for the follow-up when reusable chat detail has not been filed. */
	chatDetailNudges?: boolean;
	/** Where ticket keys and PR numbers point, as the user set it; null: filled in automatically (`project-links.ts`). */
	links: ProjectLinks | null;
	/** auto (absent): main/master; null: disabled; otherwise a full Git ref. */
	integrationRef?: string | null;
	/** Trusted local JSON file only. No command execution. */
	deployFeed?: string | null;
	/** Archived: hidden from lists, schedules and event triggers paused, no notifications. Written only while true. */
	archived?: true;
};

export type ProjectChange = {
	name?: string;
	coordinatorModel?: ModelRef | null;
	coordinatorThinkingLevel?: ThinkingLevel | null;
	workerModels?: WorkerModel[] | null;
	outsideModelRunLimit?: number | null;
	/** `null` restores `DEFAULT_CHECK_INS`. */
	checkIns?: ProjectCheckIns | null;
	/** `null` restores `DEFAULT_LONG_PROMPT_CACHE`. */
	longPromptCache?: LongPromptCache | null;
	keepPromptCacheWarm?: boolean | null;
	promptCacheWarmHours?: 1 | 2 | 4 | 8 | null;
	/** `null` restores `DEFAULT_UI_PROOF`. */
	uiProof?: UiProof | null;
	allowFileWrites?: boolean | null;
	blockArtifactRequests?: boolean | null;
	reportAudit?: ReportAuditSettings | null;
	taskWatcher?: TaskWatcherSettings | null;
	chatDetailNudges?: boolean | null;
	/** `null` goes back to filling them in automatically. */
	links?: ProjectLinks | null;
	integrationRef?: string | null;
	deployFeed?: string | null;
	/** `true` archives, `false` unarchives. */
	archived?: boolean;
};

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

function slugify(value: string): string {
	const slug = value
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, "-")
		.replace(/^[-._]+|[-._]+$/g, "")
		.slice(0, 48);
	return slug.length > 0 ? slug : "project";
}

/**
 * Never derived from the path alone: the same folder added after its project was deleted is a new project, and a device
 * that missed the deletion must not show it what it still holds of the old one. `add` finds an existing project by path.
 */
function newProjectId(path: string): string {
	return `${slugify(basename(path))}-${randomBytes(5).toString("hex")}`;
}

function defaultProject(id: string, name: string, path: string): Project {
	return {
		version: 1,
		id,
		name,
		path,
		createdAt: new Date().toISOString(),
		coordinator: { model: null, thinkingLevel: null },
		workerModels: [],
		outsideModelRunLimit: DEFAULT_OUTSIDE_MODEL_RUN_LIMIT,
		checkIns: { ...DEFAULT_CHECK_INS },
		longPromptCache: DEFAULT_LONG_PROMPT_CACHE,
		keepPromptCacheWarm: true,
		promptCacheWarmHours: 8,
		uiProof: DEFAULT_UI_PROOF,
		blockArtifactRequests: false,
		reportAudit: { ...DEFAULT_REPORT_AUDIT },
		taskWatcher: { ...DEFAULT_TASK_WATCHER },
		chatDetailNudges: true,
		links: null,
	};
}

export function normalizeOutsideModelRunLimit(limit: number | null | undefined): number | null {
	return limit === null || (limit !== undefined && Number.isSafeInteger(limit) && limit >= 0) ? limit : DEFAULT_OUTSIDE_MODEL_RUN_LIMIT;
}

function parseProject(value: unknown, id: string): Project | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const record = value as Partial<Project> & Record<string, unknown>;
	if (record.version !== 1) return undefined;
	if (typeof record.path !== "string" || typeof record.name !== "string") return undefined;
	const coordinator = (record.coordinator ?? {}) as Partial<Project["coordinator"]>;
	const model = coordinator.model;
	const validModel =
		model === null ||
		model === undefined ||
		(typeof model === "object" &&
			typeof (model as ModelRef).provider === "string" &&
			typeof (model as ModelRef).modelId === "string");
	const thinkingLevel =
		typeof coordinator.thinkingLevel === "string" || coordinator.thinkingLevel === null || coordinator.thinkingLevel === undefined
			? (coordinator.thinkingLevel ?? null)
			: null;
	const apps = readAppRegistry(record.apps, id);
	return {
		version: 1,
		id,
		...(apps === undefined ? {} : { apps }),
		name: record.name,
		path: record.path,
		createdAt: typeof record.createdAt === "string" ? record.createdAt : new Date(0).toISOString(),
		coordinator: {
			model: validModel ? ((model ?? null) as ModelRef | null) : null,
			thinkingLevel: thinkingLevel as ThinkingLevel | null,
		},
		workerModels: parseWorkerModels(record.workerModels),
		outsideModelRunLimit: normalizeOutsideModelRunLimit(record.outsideModelRunLimit),
		checkIns: parseCheckIns(record.checkIns),
		longPromptCache: parseLongPromptCache(record.longPromptCache),
		keepPromptCacheWarm: typeof record.keepPromptCacheWarm === "boolean" ? record.keepPromptCacheWarm : true,
		promptCacheWarmHours: [1, 2, 4, 8].includes(record.promptCacheWarmHours as number) ? record.promptCacheWarmHours as 1 | 2 | 4 | 8 : 8,
		uiProof: parseUiProof(record.uiProof),
		...(record.allowFileWrites === true ? { allowFileWrites: true as const } : {}),
		blockArtifactRequests: record.blockArtifactRequests === true,
		reportAudit: parseReportAudit(record.reportAudit),
		taskWatcher: parseTaskWatcher(record.taskWatcher),
		chatDetailNudges: record.chatDetailNudges !== false,
		links: cleanLinks(record.links),
		deployFeed: typeof record.deployFeed === "string" ? record.deployFeed : null,
		integrationRef: typeof record.integrationRef === "string" || record.integrationRef === null ? record.integrationRef : "auto",
		...(record.archived === true ? { archived: true as const } : {}),
	};
}

/**
 * The stored default worker models. A file from before thinking levels (or one an older client wrote) has no
 * `thinkingLevel`, which reads as the model's default. An entry that is not a usable model is dropped, and a level this
 * server does not know is dropped while its model stays, so a corrupt file cannot make the project unusable.
 */
function parseWorkerModels(value: unknown): WorkerModel[] {
	if (!Array.isArray(value)) return [];
	const models: WorkerModel[] = [];
	for (const entry of value) {
		if (typeof entry !== "object" || entry === null) continue;
		const record = entry as Partial<WorkerModel> & Record<string, unknown>;
		if (typeof record.provider !== "string" || record.provider.length === 0) continue;
		if (typeof record.modelId !== "string" || record.modelId.length === 0) continue;
		const level = record.thinkingLevel;
		const valid =
			level === undefined ||
			level === null ||
			(typeof level === "string" && (THINKING_LEVELS as readonly string[]).includes(level));
		const highAntigravity = record.provider === "antigravity" && record.modelId.endsWith("-high");
		const modelId = highAntigravity ? record.modelId.slice(0, -5) : record.modelId;
		if (models.some(model => model.provider === record.provider && model.modelId === modelId)) continue;
		models.push({
			provider: record.provider,
			modelId,
			...(highAntigravity ? { thinkingLevel: "high" as const } : valid && level !== undefined ? { thinkingLevel: level as ThinkingLevel | null } : {}),
		});
	}
	return models;
}

/** Invalid or legacy stored settings get the on-by-default bounded audit. */
export function parseReportAudit(value: unknown): ReportAuditSettings { return parseBudgetedPicker(value, DEFAULT_REPORT_AUDIT); }
export function parseTaskWatcher(value: unknown): TaskWatcherSettings { return parseBudgetedPicker(value, DEFAULT_TASK_WATCHER); }

function parseBudgetedPicker(value: unknown, defaults: ReportAuditSettings): ReportAuditSettings {
	const record = value as Partial<ReportAuditSettings> | null;
	if (!record || !["auto", "off", "model"].includes(record.mode ?? "")) return { ...defaults };
	const model = record.model;
	if (record.mode === "model" && (!model || typeof model.provider !== "string" || typeof model.modelId !== "string")) return { ...defaults };
	return { mode: record.mode!, ...(record.mode === "model" ? { model: model! } : {}), dailyTokens: Number.isInteger(record.dailyTokens) && record.dailyTokens! >= 0 && record.dailyTokens! <= 10_000_000 ? record.dailyTokens! : defaults.dailyTokens };
}

const UI_PROOFS: readonly UiProof[] = ["off", "screenshots", "screenshots-and-videos"];

/** A `project.json` from before this setting, or with a value this server does not know, gets the default. */
function parseUiProof(value: unknown): UiProof {
	return (UI_PROOFS as readonly unknown[]).includes(value) ? (value as UiProof) : DEFAULT_UI_PROOF;
}

const LONG_PROMPT_CACHES: readonly LongPromptCache[] = ["off", "coordinators", "all"];

/** A `project.json` from before this setting, or with a value this server does not know, gets the default. */
function parseLongPromptCache(value: unknown): LongPromptCache {
	return (LONG_PROMPT_CACHES as readonly unknown[]).includes(value) ? (value as LongPromptCache) : DEFAULT_LONG_PROMPT_CACHE;
}

/**
 * Link settings as the user saved them, cleaned: a site as an address, repositories as "owner/name", prefixes in capitals,
 * each once. Anything else (a file from before the setting included) reads as not set, so they are filled in again.
 */
export function cleanLinks(value: unknown): ProjectLinks | null {
	if (typeof value !== "object" || value === null) return null;
	const record = value as Partial<Record<keyof ProjectLinks, unknown>>;
	const strings = (list: unknown): string[] => (Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === "string") : []);
	const site = typeof record.jiraSite === "string" ? normalizeJiraSite(record.jiraSite) : undefined;
	const prefixes = strings(record.jiraProjects)
		.map((prefix) => prefix.trim().toUpperCase())
		.filter((prefix) => /^[A-Z][A-Z0-9_]+$/.test(prefix));
	const repos = strings(record.githubRepos)
		.map((repo) => normalizeGithubRepo(repo))
		.filter((repo): repo is string => repo !== undefined);
	return { jiraSite: site ?? null, jiraProjects: [...new Set(prefixes)], githubRepos: [...new Set(repos)] };
}

/** A stored setting wins when the server can still use it; anything else falls back to the defaults. */
function parseCheckIns(value: unknown): ProjectCheckIns {
	if (typeof value !== "object" || value === null) return { ...DEFAULT_CHECK_INS };
	const record = value as Partial<ProjectCheckIns>;
	const interval = record.intervalMinutes;
	return {
		enabled: typeof record.enabled === "boolean" ? record.enabled : DEFAULT_CHECK_INS.enabled,
		intervalMinutes:
			typeof interval === "number" && Number.isInteger(interval) && interval >= 1 && interval <= 1440
				? interval
				: DEFAULT_CHECK_INS.intervalMinutes,
	};
}

/** Check for worktrees, ordinary repositories and nested project folders without invoking Git or jj. */
export async function isRepositoryPath(path: string): Promise<boolean> {
	for (;;) {
		const [git, jj] = await Promise.all([
			stat(join(path, ".git")).catch(() => undefined),
			stat(join(path, ".jj")).catch(() => undefined),
		]);
		if (git?.isDirectory() || git?.isFile() || jj !== undefined) return true;
		const parent = dirname(path);
		if (parent === path) return false;
		path = parent;
	}
}

export class ProjectStore {
	readonly dataDir: string;

	/** Deleted projects (`project-deletion.ts`). They are gone for every reader and writer from the moment they are listed here. */
	readonly #gone = new Set<string>();

	/** Serializes writes, so two concurrent `projects.*` requests cannot lose each other's change. */
	#writes: Promise<unknown> = Promise.resolve();

	constructor(dataDir: string) {
		this.dataDir = dataDir;
	}

	get projectsDir(): string {
		return join(this.dataDir, "projects");
	}

	hide(id: string): void { this.#gone.add(id); }
	/** Only when a deletion failed before anything was removed. */
	unhide(id: string): void { this.#gone.delete(id); }
	isGone(id: string): boolean { return this.#gone.has(id); }

	projectDir(id: string): string {
		if (this.#gone.has(id)) throw new ServerError("unknown_project", "This project was deleted.");
		if (!ID_PATTERN.test(id)) throw new ServerError("unknown_project", `No project with ID "${id}"`);
		return join(this.projectsDir, id);
	}

	projectFile(id: string): string {
		return join(this.projectDir(id), PROJECT_FILE);
	}

	/** The one storage file a project's Harness owns. */
	sessionPath(id: string): string {
		return join(this.projectDir(id), SESSION_FILE);
	}

	/** Worker workspaces: inside the data directory, never inside the repository. */
	workspacesDir(id: string): string {
		return join(this.projectDir(id), WORKSPACES_DIR);
	}

	async list(): Promise<Project[]> {
		let entries: { name: string; isDirectory(): boolean }[];
		try {
			entries = await readdir(this.projectsDir, { withFileTypes: true });
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
			throw error;
		}
		const projects: Project[] = [];
		for (const entry of entries) {
			if (!entry.isDirectory() || !ID_PATTERN.test(entry.name) || this.#gone.has(entry.name)) continue;
			const project = await this.load(entry.name).catch(error => {
				// Deleted since the folder was listed.
				if (this.#gone.has(entry.name)) return undefined;
				throw error;
			});
			if (project !== undefined && !this.#gone.has(project.id)) projects.push(project);
		}
		projects.sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
		return projects;
	}

	async load(id: string): Promise<Project | undefined> {
		const file = this.projectFile(id);
		const value = await readJsonFile(file);
		return value === undefined ? undefined : parseProject(value, id);
	}

	async require(id: string): Promise<Project> {
		const project = await this.load(id);
		if (project === undefined) throw new ServerError("unknown_project", `No project with ID "${id}"`);
		return project;
	}

	/** Add an existing host directory. Adding the same directory twice returns the project already stored. */
	async add(path: string): Promise<Project> {
		return this.#write(async () => {
			const absolute = await realpath(path).catch(() => {
				throw new ServerError("invalid_path", `No such directory: ${path}`);
			});
			const info = await stat(absolute).catch(() => undefined);
			if (info === undefined || !info.isDirectory()) {
				throw new ServerError("invalid_path", `Not a directory: ${path}`);
			}
			const existing = (await this.list()).find((project) => project.path === absolute);
			if (existing !== undefined) return existing;

			const id = newProjectId(absolute);
			const project = defaultProject(id, basename(absolute), absolute);
			await mkdir(this.projectDir(id), { recursive: true, mode: 0o700 });
			await writeJsonFile(this.projectFile(id), project, 0o600);
			return project;
		});
	}

	async update(id: string, update: ProjectChange | ((project: Project) => ProjectChange)): Promise<Project> {
		return this.#write(async () => {
			const project = await this.require(id);
			const change = typeof update === "function" ? update(project) : update;
			if (typeof change.integrationRef === "string" && change.integrationRef !== "auto" && (!/^refs\/[A-Za-z0-9_./-]+$/.test(change.integrationRef) || change.integrationRef.includes(".."))) {
				throw new ServerError("bad_request", "Integration ref must be auto, null, or a full Git ref");
			}
			if (typeof change.deployFeed === "string" && (!change.deployFeed.startsWith("/") || change.deployFeed.length > 4096 || change.deployFeed.includes("\0"))) throw new ServerError("bad_request", "Deploy feed must be an absolute local file path or null");
			if (change.chatDetailNudges != null && typeof change.chatDetailNudges !== "boolean") throw new ServerError("bad_request", "Chat detail nudges must be a boolean or null");
			const next: Project = {
				...project,
				name: change.name ?? project.name,
				coordinator: {
					model:
						change.coordinatorModel === undefined ? project.coordinator.model : change.coordinatorModel,
					thinkingLevel:
						change.coordinatorThinkingLevel === undefined
							? project.coordinator.thinkingLevel
							: change.coordinatorThinkingLevel,
				},
				workerModels: change.workerModels === undefined ? project.workerModels : (change.workerModels ?? []),
				outsideModelRunLimit: normalizeOutsideModelRunLimit(change.outsideModelRunLimit === undefined ? project.outsideModelRunLimit : change.outsideModelRunLimit),
				checkIns:
					change.checkIns === undefined
						? project.checkIns
						: change.checkIns === null
							? { ...DEFAULT_CHECK_INS }
							: { ...change.checkIns },
				keepPromptCacheWarm: change.keepPromptCacheWarm === undefined ? project.keepPromptCacheWarm : (change.keepPromptCacheWarm ?? true),
				promptCacheWarmHours: change.promptCacheWarmHours === undefined ? project.promptCacheWarmHours : (change.promptCacheWarmHours ?? 8),
				longPromptCache:
					change.longPromptCache === undefined
						? project.longPromptCache
						: (change.longPromptCache ?? DEFAULT_LONG_PROMPT_CACHE),
				taskWatcher: parseTaskWatcher(change.taskWatcher === undefined ? project.taskWatcher : change.taskWatcher),
				reportAudit: change.reportAudit === undefined ? parseReportAudit(project.reportAudit) : parseReportAudit(change.reportAudit),
				chatDetailNudges: change.chatDetailNudges === undefined ? project.chatDetailNudges !== false : change.chatDetailNudges !== false,
				uiProof: change.uiProof === undefined ? project.uiProof : (change.uiProof ?? DEFAULT_UI_PROOF),
				blockArtifactRequests: change.blockArtifactRequests === undefined ? (project.blockArtifactRequests ?? false) : (change.blockArtifactRequests ?? false),
				links: change.links === undefined ? project.links : cleanLinks(change.links),
				integrationRef: change.integrationRef === undefined ? project.integrationRef : change.integrationRef,
				deployFeed: change.deployFeed === undefined ? project.deployFeed : change.deployFeed,
			};
			if (change.allowFileWrites === true) next.allowFileWrites = true;
			else if (change.allowFileWrites !== undefined) delete next.allowFileWrites;
			if (change.archived !== undefined) {
				if (change.archived) next.archived = true;
				else delete next.archived;
			}
			await writeJsonFile(this.projectFile(id), encodeProjectAppRegistry(next), 0o600);
			return next;
		});
	}

	/** Serialize app mutations with project settings edits, including the initial read. */
	updateAppRegistry<T>(id: string, update: (apps: AppRegistryDocument) => Promise<{ result: T; changed: boolean }>): Promise<T> {
		return this.#write(async () => {
			const project = await this.require(id);
			const apps = project.apps ?? {};
			const { result, changed } = await update(apps);
			if (changed) await writeJsonFile(this.projectFile(id), encodeProjectAppRegistry({ ...project, apps }));
			return result;
		});
	}

	#write<T>(work: () => Promise<T>): Promise<T> {
		const run = this.#writes.then(work);
		this.#writes = run.catch(() => undefined);
		return run;
	}
}
