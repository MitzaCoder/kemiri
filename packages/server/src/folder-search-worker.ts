import { parentPort, workerData } from "node:worker_threads";
import { realpath } from "node:fs/promises";
import { FOLDER_SEARCH_RESULT_LIMIT, type FilesystemSearchRequest, type FilesystemSearchResponse } from "@kemiri/protocol";
import { buildFolderIndex, emptyFolderIndex, searchFolderIndex } from "./folder-search-index.ts";

export type FolderSearchAnswer = Omit<FilesystemSearchResponse, "type" | "id">;
export type FolderSearchJob = {
	kind: "search"; jobId: number; request: Omit<FilesystemSearchRequest, "type" | "id">; projects: [string, string][];
} | { kind: "cancel"; jobId: number } | { kind: "invalidate" };
export type FolderSearchReply = { jobId: number; answer: FolderSearchAnswer } | { jobId: number; failed: true };

const { home, refreshAfterMs } = workerData as { home: string; refreshAfterMs: number };
let index = emptyFolderIndex();
let refresh: Promise<void> | undefined;
let refreshedAt = 0;
let indexedProjects = "";
let invalidated = false;
const running = new Set<number>();

function warm(projects: string[], refreshRequested: boolean): void {
	const projectKey = JSON.stringify(projects.sort());
	if (refresh) {
		if (projectKey !== indexedProjects) { invalidated = true; index = emptyFolderIndex(); }
		return;
	}
	if (refreshedAt && projectKey === indexedProjects && !invalidated && (!refreshRequested || Date.now() - refreshedAt < refreshAfterMs)) return;
	const nextIndex = emptyFolderIndex();
	if (!refreshedAt || invalidated || projectKey !== indexedProjects) index = nextIndex;
	else index.building = true;
	invalidated = false;
	indexedProjects = projectKey;
	refresh = buildFolderIndex(nextIndex, home, projects).catch(() => { nextIndex.building = false; }).then(() => {
		if (!invalidated) index = nextIndex;
		else index = emptyFolderIndex();
		refreshedAt = Date.now();
		refresh = undefined;
	});
}

parentPort!.on("message", async (job: FolderSearchJob) => {
	if (job.kind === "invalidate") { invalidated = true; return; }
	if (job.kind === "cancel") { running.delete(job.jobId); return; }
	const { jobId, request, projects } = job;
	running.add(jobId);
	try {
		warm(projects.map(([path]) => path), request.refresh === true);
		const browsingPath = request.path ? await realpath(request.path).catch(() => undefined) : undefined;
		const query = request.query.trim();
		const homePrefix = home.endsWith("/") ? home : `${home}/`;
		const searchQuery = query.startsWith(homePrefix) ? `~/${query.slice(homePrefix.length)}` : query;
		const answer = await searchFolderIndex(index, searchQuery, new Map(projects), browsingPath,
			FOLDER_SEARCH_RESULT_LIMIT, () => !running.has(jobId));
		if (answer && running.has(jobId)) parentPort!.postMessage({ jobId, answer: { ...answer, cancelled: false } } satisfies FolderSearchReply);
	} catch {
		if (running.has(jobId)) parentPort!.postMessage({ jobId, failed: true } satisfies FolderSearchReply);
	} finally {
		running.delete(jobId);
	}
});
