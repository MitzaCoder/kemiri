/** What deleting a project would erase, stop and keep. Reads only: opens no project, writes nothing, takes no locks. */
import type { ProjectDeletionWorkspace, ProjectsDeletePreviewResponse } from "@kemiri/protocol";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isMemoryFileId, type MemoryStore, parseMemoryFile } from "./memory.ts";
import { erasableProjectFolder, isWithin, measureTree, realPathOrNearest } from "./project-erase.ts";
import type { ProjectDeletionServices } from "./project-deletion.ts";
import type { InventoryWorkspace, ProjectInventory } from "./project-inventory.ts";
import type { Project } from "./projects.ts";
import { errorMessage } from "./errors.ts";
import { isUnlanded, LOCAL_FILES_KEPT, workspaceWorkCounts, workspaceWorkReason } from "./workspace-cleanup.ts";

const SIZE_BUDGET_MS = 8_000;
const WORKSPACES_BUDGET_MS = 25_000;
const WORKSPACE_CHECKS = 6;

type Preview = Omit<ProjectsDeletePreviewResponse, "type" | "id">;

const folders = async (path: string) => (await readdir(path, { withFileTypes: true }).catch(() => [])).filter(entry => entry.isDirectory()).map(entry => entry.name);

/** The workspaces on disk, for a store that cannot say what they are. */
export async function workspacesOnDisk(projectData: string): Promise<InventoryWorkspace[]> {
	const found: InventoryWorkspace[] = [];
	const add = (kind: InventoryWorkspace["kind"], path: string, name: string, label: string) => found.push({ kind, path, name, label, jj: true });
	for (const worker of await folders(join(projectData, "workspaces"))) add("worker", join(projectData, "workspaces", worker), `harness-${worker}`, worker);
	for (const thread of await folders(join(projectData, "threads"))) {
		const base = join(projectData, "threads", thread);
		if ((await folders(base)).includes("checkout")) add("job", join(base, "checkout"), `harness-thread-${thread}`, thread);
		for (const worker of await folders(join(base, "workers"))) add("worker", join(base, "workers", worker), `harness-${thread}-${worker}`, worker);
	}
	return found;
}

async function checkWorkspace(project: Project, workspace: InventoryWorkspace, signal: AbortSignal): Promise<ProjectDeletionWorkspace | undefined> {
	const path = await realpath(workspace.path).catch(() => undefined);
	if (path === undefined || !(await stat(path)).isDirectory()) return undefined;
	const row = { kind: workspace.kind, label: workspace.label, path };
	if (!await stat(join(path, ".jj")).catch(() => undefined)) {
		return { ...row, state: (await readdir(path)).length ? "local-files" : "clean" };
	}
	if (signal.aborted) return { ...row, state: "unchecked" };
	const reason = await workspaceWorkReason(project.path, path, dirname(path), workspace.name, signal, project.integrationRef);
	if (reason === null) return { ...row, state: "clean" };
	if (reason === LOCAL_FILES_KEPT) return { ...row, state: "local-files" };
	const counted = await workspaceWorkCounts(project.path, path, signal, project.integrationRef);
	const counts = { ...(counted.files === undefined ? {} : { uncommittedFiles: counted.files }), ...(counted.commits === undefined ? {} : { unlandedCommits: counted.commits }) };
	if (counted.files) return { ...row, state: "uncommitted", ...counts };
	return { ...row, state: isUnlanded(reason) || counted.commits ? "unlanded" : "unchecked", ...counts };
}

async function checkWorkspaces(project: Project, workspaces: readonly InventoryWorkspace[]): Promise<ProjectDeletionWorkspace[]> {
	const signal = AbortSignal.timeout(WORKSPACES_BUDGET_MS);
	const rows = new Array<ProjectDeletionWorkspace | undefined>(workspaces.length);
	let next = 0;
	await Promise.all(Array.from({ length: WORKSPACE_CHECKS }, async () => {
		for (let index = next++; index < workspaces.length; index = next++) {
			const workspace = workspaces[index]!;
			rows[index] = await checkWorkspace(project, workspace, signal).catch(() => ({ kind: workspace.kind, label: workspace.label, path: workspace.path, state: "unchecked" as const }));
		}
	}));
	return rows.filter(row => row !== undefined);
}

async function memoryNotes(folder: string, wanted: (fileId: string, text: string) => boolean): Promise<number> {
	let count = 0;
	for (const name of await readdir(folder).catch(() => [])) {
		const fileId = name.endsWith(".md") ? name.slice(0, -3) : "";
		if (isMemoryFileId(fileId) && wanted(fileId, await readFile(join(folder, name), "utf8").catch(() => ""))) count++;
	}
	return count;
}

async function globalNotes(memory: MemoryStore, projectId: string): Promise<number> {
	const written = new Set((await memory.scope({ scope: "global" }).storedHistory().catch(() => []))
		.flatMap(change => change.source?.projectId === projectId ? change.files : []));
	return memoryNotes(memory.globalDir, (fileId, text) => written.has(fileId) || parseMemoryFile(fileId, text, "").source?.projectId === projectId);
}

export async function previewProjectDeletion(projectId: string, services: ProjectDeletionServices, inventory: Promise<ProjectInventory | undefined>): Promise<Preview> {
	const { store } = services;
	const project = await store.require(projectId);
	const others = (await store.list()).filter(other => other.id !== projectId);
	const folder = store.projectDir(projectId);
	const [blocked, held] = await Promise.all([
		services.blocked(projectId) ?? erasableProjectFolder(store.dataDir, projectId, project.path, others.map(other => other.path)).then(() => undefined, errorMessage),
		inventory,
	]);
	const count = async <T>(items: Promise<readonly T[]> | undefined) => await items?.catch(() => []) ?? [];
	const [workspaces, size, artifacts, schedules, drafts, notes, shared, saved, code, terminals] = await Promise.all([
		workspacesOnDisk(folder).then(found => {
			const known = new Map(held?.workspaces.map(workspace => [workspace.path, workspace]));
			return checkWorkspaces(project, found.map(workspace => known.get(workspace.path) ?? workspace));
		}),
		measureTree(folder, AbortSignal.timeout(SIZE_BUDGET_MS)),
		count(services.artifacts.list(projectId, { limit: Infinity })),
		count(services.schedules.list(projectId)),
		count(services.drafts?.storedDrafts(projectId)),
		memoryNotes(join(folder, "memory"), () => true),
		globalNotes(services.memory, projectId),
		folders(join(folder, "saved-changes")),
		stat(project.path).catch(() => undefined),
		services.terminals?.projectSessions(project.name, held?.workerIds ?? [], others.map(other => other.name)).catch(() => 0) ?? 0,
	]);
	const own = await realPathOrNearest(project.path);
	const sameFolderProjects: string[] = [];
	for (const other of others) {
		const path = await realPathOrNearest(other.path);
		if (isWithin(path, own) || isWithin(own, path)) sameFolderProjects.push(other.name);
	}
	// A closed project runs nothing, whatever its store says was going on when it closed.
	const open = services.isOpen(projectId);
	const { coordinators = 0, jobs = 0, workers = 0 } = open ? held?.running ?? {} : {};
	return {
		projectId, name: project.name, ...(blocked === undefined ? {} : { blocked }), storeReadable: held !== undefined,
		erased: {
			coordinators: held?.coordinators ?? 0, jobs: held?.jobs ?? 0, workers: held?.workers ?? 0, messages: held?.messages ?? 0,
			requests: held?.requests ?? 0, parts: held?.parts ?? 0, openTasks: held?.openTasks ?? 0, answers: held?.answers ?? 0, questions: held?.questions ?? 0,
			artifacts: artifacts.length, artifactVersions: artifacts.reduce((sum, artifact) => sum + (artifact.versions?.length ?? 1), 0),
			memoryNotes: notes, schedules: schedules.length, drafts: drafts.filter(draft => draft.content).length, savedChanges: saved.length,
			bytes: size.bytes, files: size.files, sizePartial: size.partial,
		},
		running: { coordinators, jobs, workers, terminals,
			apps: (project.apps?.records ?? []).filter(app => (app.state === "live" || app.state === "pending") && !app.stoppedAt).length,
			browserTabs: services.sharedBrowser ? [...services.sharedBrowser.host.tabs.values()].filter(tab => tab.projectId === projectId).length : 0 },
		workspaces,
		kept: { codeFolder: project.path, codeFolderExists: code?.isDirectory() === true, sameFolderProjects, globalNotes: shared },
	};
}
