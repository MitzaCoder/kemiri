/**
 * Deleting a whole project. Ten seconds of Undo change nothing. Then one small file, the record in
 * `deleted-projects/<id>/record.json`, makes it final: from there the project is hidden from every reader and writer, its
 * folder is moved aside in one rename, and everything else is erased in the background. A restart before the record
 * cancels the deletion, and a restart after it finishes the rest, so a half-deleted project never comes back.
 */
import { closeSync, existsSync, fsyncSync, openSync } from "node:fs";
import { lstat, mkdir, readdir, realpath, rename, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SetTimer } from "@earendil-works/pi-durable";
import type { ProjectsDeleteRequest, ProjectsDeletionEvent, ProjectsUndoDeleteRequest } from "@kemiri/protocol";
import type { AdminCommands } from "./admin.ts";
import type { AgentApps } from "./agent-apps.ts";
import type { AppRecord } from "./app-registry-document.ts";
import type { ArtifactStore } from "./artifacts.ts";
import { BoardStorageJobs } from "./board-storage-jobs.ts";
import type { CommandMeter } from "./command-meter.ts";
import type { DraftStore } from "./drafts.ts";
import { errorMessage, isDiskFull, ServerError } from "./errors.ts";
import { readJsonFile, writeFileAtomic } from "./fs-json.ts";
import type { McpService } from "./mcp.ts";
import type { MemoryMaintenanceService } from "./memory-maintenance.ts";
import type { MemoryStore } from "./memory.ts";
import type { Notifier } from "./notifications.ts";
import type { OfficialAgentSessions } from "./official-agents/provider.ts";
import { previewProjectDeletion } from "./project-delete-preview.ts";
import { DELETED_PROJECTS_DIR, erasableProjectFolder, eraseTree, isWithin, realPathOrNearest } from "./project-erase.ts";
import { forgetArtifactCopies, forgetInAdminFile, forgetInBrowserSettings, forgetInRequestLog, forgetInUsagePauses, removeLegacyRequestLog } from "./project-forget-files.ts";
import { forgetProjectReviews } from "./project-forget-reviews.ts";
import type { ProjectInventory } from "./project-inventory.ts";
import { forgetProjectWorkspaces } from "./project-workspaces-forget.ts";
import type { ProjectStore } from "./projects.ts";
import type { RequestLog } from "./request-log.ts";
import type { ScheduleStore } from "./schedules.ts";
import type { SharedBrowser } from "./shared-browser.ts";
import type { ProjectSkillStore } from "./skills.ts";
import type { StorageMonitor } from "./storage-summary.ts";
import type { TerminalHost } from "./terminals.ts";
import type { UsageDrainInvestigation } from "./usage-drain-investigation.ts";
import type { WorkerBrowserService } from "./worker-browser.ts";

const UNDO_MS = 10_000;
const INVENTORY_MS = 15_000;
const CLOSE_MS = 20_000;
const LINKS_MS = 5_000;
const RETRY_MS = 60_000;
/** Enough numbers for the chats of any project whose store cannot say how many it had. */
const UNKNOWN_LAST_CONVERSATION = 100_000;

export type ProjectDeletionRecord = {
	version: 1; id: string; name: string;
	/** The code folder, which is only ever asked for its list of workspaces. */
	path: string;
	operationId: string; at: string;
	apps: AppRecord[]; workerIds: string[]; lastConversationId: number;
	repos: string[]; unusedRepos: string[];
};

/** What the server has open that knows about projects. */
export type ProjectDeletionServices = {
	store: ProjectStore;
	artifacts: ArtifactStore; schedules: ScheduleStore; memory: MemoryStore; browsers: WorkerBrowserService;
	drafts?: DraftStore | undefined; maintenance?: MemoryMaintenanceService | undefined; notifications?: Notifier | undefined;
	terminals?: TerminalHost | undefined; apps?: AgentApps | undefined; sharedBrowser?: SharedBrowser | undefined;
	admin?: AdminCommands | undefined; mcp?: McpService | undefined; skills?: ProjectSkillStore | undefined;
	officialAgents?: OfficialAgentSessions | undefined; commandMeter?: CommandMeter | undefined;
	drainInvestigation?: UsageDrainInvestigation | undefined; requestLog?: RequestLog | undefined;
	storageMonitor?: StorageMonitor | undefined;
	/** Why nothing may be deleted right now, if so. */
	blocked: (projectId: string) => string | undefined;
	/** True while an update may still go back to what the data directory was. Hiding a project is allowed, erasing is not. */
	paused: () => boolean;
	isOpen: (projectId: string) => boolean;
	/** Stops everything of an open project; after this none of its services writes on its own. */
	closeProject: (projectId: string) => Promise<void>;
	repositories: (projectId: string) => Promise<readonly string[]>;
	pullRequests?: () => { account: string | null; forgetProject: (projectId: string) => void } | undefined;
	forgetReviews?: (repos: readonly string[]) => void;
	/** Rewrites the request log's file without the pages that held erased rows. */
	rewriteRequestLog?: () => void;
	/** Once a project is hidden: clocks and pollers look again. */
	onHidden?: () => void;
	/** A deletion failed before anything was removed: clients need the project's state again. */
	onKept?: (projectId: string) => void;
};

type Pending = { event: ProjectsDeletionEvent; cancel: () => void };
type Erasing = { record: ProjectDeletionRecord; event: ProjectsDeletionEvent };

const recordFolder = (dataDir: string, id: string) => join(dataDir, DELETED_PROJECTS_DIR, id);

function syncFolder(path: string) {
	const fd = openSync(path, "r");
	try { fsyncSync(fd); } finally { closeSync(fd); }
}

/**
 * Moves the folder aside and leaves an empty file in its place. The file makes every late write into the folder fail in
 * the file system itself, whoever does it; the next start removes it. When the move is not possible (the folder is a
 * mounted disk, say) the files are erased where they are, and the record keeps the project hidden meanwhile.
 */
async function moveAside(dataDir: string, id: string, log: (message: string) => void): Promise<string> {
	const folder = join(dataDir, "projects", id), aside = join(recordFolder(dataDir, id), "files");
	const info = await lstat(folder).catch(error => { if (error.code !== "ENOENT") throw error; });
	if (info?.isDirectory() && !existsSync(aside)) {
		try { await rename(folder, aside); }
		catch (error) {
			log(`project deletion: could not move the folder aside, erasing it in place: ${(error as NodeJS.ErrnoException).code ?? "error"}`);
			return folder;
		}
	} else if (info?.isDirectory()) return folder; // Both: something wrote here before the empty file was in place.
	await blockFolder(folder);
	return aside;
}

async function blockFolder(folder: string) {
	await writeFile(folder, "", { flag: "wx", mode: 0o600 }).catch(error => { if (error.code !== "EEXIST") throw error; });
}

type Options = { store: ProjectStore; now: () => number; setTimer?: SetTimer | undefined; log: (message: string) => void; retryMs?: number | undefined };

export class ProjectDeletions {
	readonly #options: Options;
	readonly #pending = new Map<string, Pending>();
	readonly #erasing = new Map<string, Erasing>();
	readonly #busy = new Set<string>();
	readonly #operations = new Set<Promise<unknown>>();
	readonly #stopping = new AbortController();
	/** Its own queue, so counting one project never waits for another's maintenance. */
	readonly #jobs = new BoardStorageJobs();
	#services: ProjectDeletionServices | undefined;
	#emit: (event: ProjectsDeletionEvent) => void = () => undefined;
	#background: Promise<void> = Promise.resolve();

	private constructor(options: Options) { this.#options = options; }

	/** First thing at start, before anything lists or opens a project: hide what was deleted and move it aside. */
	static async prepare(options: Options): Promise<ProjectDeletions> {
		const deletions = new ProjectDeletions(options);
		const { store, log } = options;
		const root = join(store.dataDir, DELETED_PROJECTS_DIR);
		for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
			if (!entry.isDirectory()) continue;
			const id = entry.name, folder = join(root, id);
			let record = await readJsonFile(join(folder, "record.json")).catch(() => ({})) as Partial<ProjectDeletionRecord> | undefined;
			if (record === undefined && !existsSync(join(folder, "files"))) { await rmdir(folder).catch(() => undefined); continue; }
			// A record the disk lost still leaves the folder that was moved: finish with what its place tells.
			if (record?.version !== 1 || record.id !== id) record = { version: 1, id, name: "", path: "", operationId: id, at: new Date(options.now()).toISOString(),
				apps: [], workerIds: [], lastConversationId: UNKNOWN_LAST_CONVERSATION, repos: [], unusedRepos: [] };
			store.hide(id);
			await moveAside(store.dataDir, id, log).catch(error => log(`project deletion: ${errorMessage(error)}`));
			deletions.#track(record as ProjectDeletionRecord);
		}
		await rmdir(root).catch(() => undefined);
		// The empty files of deletions that finished before this start. Nothing of an earlier process writes any more.
		for (const entry of await readdir(store.projectsDir, { withFileTypes: true }).catch(() => [])) {
			if (!entry.isFile() || store.isGone(entry.name)) continue;
			const path = join(store.projectsDir, entry.name);
			if ((await lstat(path)).size === 0) await unlink(path);
		}
		return deletions;
	}

	/** Once the stores are there. Nothing can be asked for before. */
	connect(services: ProjectDeletionServices, emit: (event: ProjectsDeletionEvent) => void): void {
		this.#services = services;
		this.#emit = emit;
	}

	/** Once clients are admitted. */
	start(): void { for (const id of this.#erasing.keys()) this.#eraseLater(id); }

	events(): ProjectsDeletionEvent[] { return [...this.#pending.values(), ...this.#erasing.values()].map(({ event }) => event); }
	isPending(projectId: string): boolean { return this.#pending.has(projectId) || this.#busy.has(projectId); }
	/** Every background erase that was started, for tests and for an update that copies the data directory. */
	async settled(): Promise<void> { await Promise.allSettled([...this.#operations]); await this.#background; }

	async shutdown(): Promise<void> {
		this.#stopping.abort();
		for (const pending of this.#pending.values()) pending.cancel();
		await Promise.race([Promise.allSettled([...this.#operations, this.#background]), Bun.sleep(5_000)]);
		this.#pending.clear();
		this.#jobs.forceClose();
	}

	async preview(projectId: string) {
		const services = this.#connected();
		return previewProjectDeletion(projectId, services, this.#inventory(projectId));
	}

	request(request: ProjectsDeleteRequest | ProjectsUndoDeleteRequest): Promise<ProjectsDeletionEvent> {
		const { projectId } = request;
		if (this.#stopping.signal.aborted) throw new ServerError("bad_request", "Kemiri is stopping.");
		if (this.#busy.has(projectId)) throw new ServerError("project_busy", "This project's deletion is being changed. Try again in a moment.");
		this.#busy.add(projectId);
		return this.#run(this.#change(request).finally(() => this.#busy.delete(projectId)));
	}

	#connected(): ProjectDeletionServices {
		if (!this.#services) throw new ServerError("not_ready", "Kemiri is starting.");
		return this.#services;
	}

	#run<T>(operation: Promise<T>): Promise<T> {
		const settled = operation.finally(() => this.#operations.delete(settled));
		this.#operations.add(settled);
		settled.catch(() => undefined);
		return settled;
	}

	#inventory(projectId: string): Promise<ProjectInventory | undefined> {
		const path = this.#options.store.sessionPath(projectId);
		if (!existsSync(path)) return Promise.resolve({ coordinators: 1, jobs: 0, workers: 0, messages: 0, requests: 0, parts: 0, openTasks: 0,
			answers: 0, questions: 0, workerIds: [], workspaces: [], lastConversationId: 0, running: { coordinators: 0, jobs: 0, workers: 0 } });
		return Promise.race([this.#jobs.run({ type: "project-inventory", path }).catch(() => undefined), Bun.sleep(INVENTORY_MS).then(() => undefined)]);
	}

	async #change(request: ProjectsDeleteRequest | ProjectsUndoDeleteRequest): Promise<ProjectsDeletionEvent> {
		const { projectId, operationId } = request;
		const pending = this.#pending.get(projectId);
		if (pending) {
			const { event } = pending;
			if (event.operationId !== operationId) throw new ServerError("project_busy", "Another device is already deleting this project.");
			if (event.status !== "pending" || this.#options.now() >= Date.parse(event.deadline)) throw new ServerError("bad_request", "Undo is over for this deletion.");
			if (request.type === "projects.delete") return event;
			pending.cancel();
			this.#pending.delete(projectId);
			return this.#tell(pending, { status: "cancelled" });
		}
		if (request.type === "projects.undoDelete") throw new ServerError("bad_request", "There is no deletion to undo.");
		const { name } = await this.#check(projectId);
		if (this.#stopping.signal.aborted) throw new ServerError("bad_request", "Kemiri is stopping.");
		const item: Pending = { cancel: () => undefined, event: { type: "projects.deletion", projectId, operationId, name, status: "pending",
			deadline: new Date(this.#options.now() + UNDO_MS).toISOString() } };
		const commit = () => {
			if (this.#stopping.signal.aborted || this.#pending.get(projectId) !== item || item.event.status !== "pending") return;
			this.#tell(item, { status: "deleting" });
			void this.#run(this.#commit(item));
		};
		const cancel = this.#options.setTimer?.(commit, UNDO_MS, { background: true });
		if (cancel) item.cancel = cancel;
		else {
			const timer = setTimeout(commit, UNDO_MS);
			item.cancel = () => clearTimeout(timer);
		}
		this.#pending.set(projectId, item);
		return this.#tell(item, { status: "pending" });
	}

	/** Everything that can say no, read again each time: the preview the owner saw is only a picture. */
	async #check(projectId: string) {
		const { store } = this.#options;
		const project = await store.require(projectId);
		const blocked = this.#connected().blocked(projectId);
		if (blocked) throw new ServerError("project_busy", blocked);
		await erasableProjectFolder(store.dataDir, projectId, project.path, (await store.list()).filter(other => other.id !== projectId).map(other => other.path));
		return project;
	}

	#tell(item: Pending | Erasing, change: Partial<ProjectsDeletionEvent>): ProjectsDeletionEvent {
		item.event = { ...item.event, ...change };
		this.#emit(item.event);
		return item.event;
	}

	async #commit(pending: Pending): Promise<void> {
		const { event } = pending, { projectId } = event;
		const { store, log } = this.#options, services = this.#connected();
		const folder = recordFolder(store.dataDir, projectId);
		let record: ProjectDeletionRecord | undefined;
		try {
			const [inventory, repositories] = await Promise.all([this.#inventory(projectId), this.#repositories(projectId)]);
			// The last look, with nothing awaited between it and hiding the project but the disk.
			const project = await this.#check(projectId);
			this.#stopping.signal.throwIfAborted();
			store.hide(projectId);
			record = { version: 1, id: projectId, name: project.name, path: project.path, operationId: event.operationId, at: new Date(this.#options.now()).toISOString(),
				apps: project.apps?.records ?? [], workerIds: inventory?.workerIds ?? [], lastConversationId: inventory?.lastConversationId ?? UNKNOWN_LAST_CONVERSATION, ...repositories };
			await mkdir(folder, { recursive: true, mode: 0o700 });
			await writeFileAtomic(join(folder, "record.json"), JSON.stringify(record));
			syncFolder(folder);
			syncFolder(join(store.dataDir, DELETED_PROJECTS_DIR));
		} catch (error) {
			// Nothing was removed. Take back the little that was written, so a restart does not take it for a deletion.
			await rm(join(folder, "record.json"), { force: true }).catch(() => undefined);
			await rmdir(folder).then(() => rmdir(join(store.dataDir, DELETED_PROJECTS_DIR))).catch(() => undefined);
			// A record that cannot be taken back is one the next start would act on.
			if (!existsSync(join(folder, "record.json"))) record = undefined;
			if (record === undefined) {
				store.unhide(projectId);
				this.#pending.delete(projectId);
				if (this.#stopping.signal.aborted) return;
				log(`project deletion failed before anything was removed: ${errorMessage(error)}`);
				this.#tell(pending, { status: "failed", problem: isDiskFull(error) ? "The disk is full, so Kemiri could not note the deletion. Nothing was deleted. Free a little space and try again."
					: error instanceof ServerError ? error.message : "Kemiri could not start the deletion. Nothing was deleted." });
				services.onKept?.(projectId);
				return;
			}
		}
		this.#pending.delete(projectId);
		const item = this.#track(record, event);
		services.onHidden?.();
		this.#tell(item, {});
		this.#eraseLater(projectId);
	}

	#track(record: ProjectDeletionRecord, event?: ProjectsDeletionEvent): Erasing {
		const item: Erasing = { record, event: { ...(event ?? { type: "projects.deletion", projectId: record.id, operationId: record.operationId, name: record.name, deadline: record.at }),
			status: "deleted", erasing: true } };
		this.#erasing.set(record.id, item);
		return item;
	}

	/** GitHub repositories the project used, and those of them no other project uses. */
	async #repositories(projectId: string): Promise<Pick<ProjectDeletionRecord, "repos" | "unusedRepos">> {
		const { repositories } = this.#connected();
		const read = async () => {
			const repos = [...await repositories(projectId)];
			if (!repos.length) return { repos, unusedRepos: [] };
			const others = new Set((await Promise.all((await this.#options.store.list()).filter(project => project.id !== projectId)
				.map(project => repositories(project.id)))).flat().map(repo => repo.toLowerCase()));
			return { repos, unusedRepos: repos.filter(repo => !others.has(repo.toLowerCase())) };
		};
		const nothing = { repos: [], unusedRepos: [] };
		return Promise.race([read().catch(() => nothing), Bun.sleep(LINKS_MS).then(() => nothing)]);
	}

	// --- the background part ---------------------------------------------------------------------------------------

	#eraseLater(id: string): void {
		this.#background = Promise.all([this.#background, this.#erase(id)]).then(() => undefined);
	}

	async #erase(id: string): Promise<void> {
		const signal = this.#stopping.signal, { log } = this.#options;
		const wait = async (ms: number) => { for (const until = Date.now() + ms; Date.now() < until && !signal.aborted;) await Bun.sleep(Math.min(250, ms)); };
		const item = this.#erasing.get(id)!;
		let delay = this.#options.retryMs ?? RETRY_MS;
		let closed = false;
		while (!signal.aborted) {
			// Its agents stop at once. Only the erasing waits for an update to settle.
			if (!closed) {
				await Promise.race([this.#connected().closeProject(id).catch(error => log(`project deletion: ${errorMessage(error)}`)), Bun.sleep(CLOSE_MS)]);
				closed = true;
			}
			const files = await moveAside(this.#options.store.dataDir, id, log).catch(() => undefined);
			await this.#attempt("apps", () => this.#stopApps(item.record, files));
			while (!signal.aborted && this.#connected().paused()) await wait(1_000);
			if (signal.aborted) return;
			const problem = await this.#eraseOnce(item.record);
			if (signal.aborted) return;
			if (problem === undefined) {
				this.#erasing.delete(id);
				log("project deletion: everything was erased");
				const { problem: _, ...event } = item.event;
				item.event = event;
				this.#tell(item, { erasing: false });
				return;
			}
			if (item.event.problem !== problem) this.#tell(item, { problem });
			await wait(delay);
			delay = Math.min(delay * 2, 3_600_000);
		}
	}

	async #attempt(step: string, work: () => Promise<unknown> | unknown): Promise<string | undefined> {
		if (this.#stopping.signal.aborted) return "Kemiri is stopping.";
		try { await work(); }
		catch (error) {
			if (this.#stopping.signal.aborted) return "Kemiri is stopping.";
			this.#options.log(`project deletion: ${step}: ${errorMessage(error)}`);
			return isDiskFull(error) ? "The disk is full. Kemiri goes on when there is space again." : `Kemiri could not finish one part (${step}) and tries again by itself.`;
		}
		return undefined;
	}

	async #stopApps(record: ProjectDeletionRecord, files: string | undefined): Promise<void> {
		// An app that started after the record was written is only in the project's own file.
		const latest = files === undefined ? undefined : await readJsonFile(join(files, "project.json")).catch(() => undefined) as { apps?: { records?: AppRecord[] } } | undefined;
		const apps = [...new Map([...record.apps, ...latest?.apps?.records ?? []].map(app => [app.appId, app])).values()];
		if (apps.length > record.apps.length) {
			record.apps = apps;
			await writeFileAtomic(join(recordFolder(this.#options.store.dataDir, record.id), "record.json"), JSON.stringify(record));
		}
		await this.#connected().apps?.forgetProject(record.id, apps);
	}

	/** Every step can be repeated. A step that fails does not stop the others. */
	async #eraseOnce(record: ProjectDeletionRecord): Promise<string | undefined> {
		const { id } = record, services = this.#connected(), { store, log } = this.#options;
		const data = await realpath(store.dataDir), signal = this.#stopping.signal;
		const own = recordFolder(data, id), folder = join(data, "projects", id);
		const known = [...new Set([folder, join(store.dataDir, "projects", id), join(own, "files")])];
		const code = record.path === "" ? "" : await realPathOrNearest(record.path);
		const problems: (string | undefined)[] = [];
		const step = async (name: string, work: () => Promise<unknown> | unknown) => { problems.push(await this.#attempt(name, work)); };
		await step("apps", () => this.#stopApps(record, join(own, "files")));
		await step("terminals", async () => {
			if (record.name) await services.terminals?.endProjectSessions(record.name, record.workerIds, (await store.list()).map(project => project.name));
		});
		await step("browser", () => services.sharedBrowser ? services.sharedBrowser.forgetProject(id) : forgetInBrowserSettings(store.dataDir, id));
		await step("agent browsers", () => services.browsers.forgetProject(id, record.lastConversationId));
		await step("agent sessions", async () => {
			const shared = (await store.list()).some(project => project.path === record.path);
			await services.officialAgents?.forgetProject(id, cwd => known.some(path => isWithin(cwd, path)) || (!shared && record.path !== "" && cwd === record.path));
		});
		await step("administrator requests", () => services.admin ? services.admin.forgetProject(id) : forgetInAdminFile(store.dataDir, id));
		if (record.path && existsSync(record.path)) await step("workspaces", () => forgetProjectWorkspaces(record.path, known));
		await step("temporary copies", async () => { for (const files of [folder, join(own, "files")]) await forgetArtifactCopies(store.dataDir, id, files); });
		await step("files", async () => {
			await moveAside(store.dataDir, id, log);
			for (const path of [folder, join(own, "files")]) {
				const info = await lstat(path).catch(error => { if (error.code !== "ENOENT") throw error; });
				if (!info || (path === folder && info.isFile())) continue;
				// Looked at again here: nothing may have put a link in the folder's place, nor the code inside it.
				if (!info.isDirectory() || await realpath(path) !== path) throw new Error("The folder to erase is a link.");
				if (code && isWithin(code, path)) throw new Error("The code folder lies inside the folder to erase.");
				await eraseTree(path, signal);
			}
			await blockFolder(folder);
		});
		await step("notifications", () => services.notifications?.forgetProject(id));
		await step("tool servers", () => services.mcp?.forgetProject(id));
		await step("skills", () => services.skills?.forgetProject(id));
		await step("command history", () => services.commandMeter?.forgetProject(id));
		await step("usage pauses", () => services.drainInvestigation ? services.drainInvestigation.forgetProject(id) : forgetInUsagePauses(store.dataDir, id));
		await step("pull requests", async () => {
			const pulls = services.pullRequests?.();
			await forgetProjectReviews(store.dataDir, id, record.repos, record.unusedRepos, pulls?.account ? [pulls.account] : []);
			services.forgetReviews?.(record.unusedRepos);
			pulls?.forgetProject(id);
		});
		await step("shared memory", async () => {
			services.memory.forgetProject(id);
			await services.maintenance?.store.forgetScope(`project:${id}`);
			const writer = { projectId: id, threads: new Set<string>(), conversations: new Set<number>(), removeSoleWriterNotes: false, wholeProject: true as const };
			if (services.maintenance) await services.maintenance.forgetWriter({ scope: "global" }, writer);
			else await services.memory.scope({ scope: "global" }).forgetWriter(writer, async () => {});
		});
		await step("usage figures", async () => {
			await (services.requestLog ? services.requestLog.forgetProject(id) : forgetInRequestLog(store.dataDir, id));
			await removeLegacyRequestLog(store.dataDir);
			services.rewriteRequestLog?.();
		});
		await step("storage figures", () => services.storageMonitor?.forgetProject(id));
		const problem = problems.find(found => found !== undefined);
		if (problem !== undefined || signal.aborted) return problem ?? "Kemiri is stopping.";
		return this.#attempt("record", async () => {
			await rm(join(own, "record.json"), { force: true });
			await eraseTree(own);
			await rmdir(join(data, DELETED_PROJECTS_DIR)).catch(error => { if (!["ENOTEMPTY", "EEXIST", "ENOENT"].includes(error.code)) throw error; });
		});
	}
}

