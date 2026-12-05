import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, relative, isAbsolute, sep } from "node:path";
import type { DirectoryEntry, FolderSearchEntry } from "@kemiri/protocol";
import { pathScorer, pathQuery, searchablePath, type SearchablePath } from "./path-search.ts";

export const FOLDER_INDEX_LIMIT = 100_000;
export const FOLDER_INDEX_DEPTH = 8;
const READ_CONCURRENCY = 24;
const FOLDER_READ_TIMEOUT_MS = 2_000;
let pendingFolderReads = 0;

/** A timed-out filesystem operation holds its slot until it actually settles. */
async function readBeforeDeadline<T>(read: () => Promise<T>): Promise<T | undefined> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([read(), new Promise<undefined>(resolve => {
			timer = setTimeout(() => resolve(undefined), FOLDER_READ_TIMEOUT_MS);
		})]);
	} finally { clearTimeout(timer); }
}

async function boundedFolderRead<T>(read: () => Promise<T>): Promise<T | undefined> {
	if (pendingFolderReads >= READ_CONCURRENCY) return undefined;
	pendingFolderReads++;
	return readBeforeDeadline(async () => {
		try { return await read(); }
		finally { pendingFolderReads--; }
	});
}
const skippedNames = new Set(["node_modules", "vendor", "target", "build", "dist", "out", "coverage", "cache", "caches", "__pycache__", "DerivedData", "Pods"]);
const visibleFolder = (name: string) => !name.startsWith(".") && !skippedNames.has(name);
const within = (path: string, root: string) => {
	const suffix = relative(root, path);
	return suffix !== ".." && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix);
};

export type IndexedFolder = SearchablePath & DirectoryEntry & { depth: number; modifiedMs: number; canonical: string; parent: string };
export type FolderIndex = { folders: IndexedFolder[]; building: boolean; truncated: boolean };
export const emptyFolderIndex = (): FolderIndex => ({ folders: [], building: true, truncated: false });

type FolderToRead = { path: string; depth: number; searchStart: number; device: number };

/** Inspect one folder, without traversing symlinks or crossing the root filesystem. */
async function readFolder(folder: FolderToRead, mounts: ReadonlySet<string>): Promise<{ entry?: IndexedFolder; children: FolderToRead[] }> {
	const { path, depth, searchStart, device } = folder;
	try {
		// Never probe a nested mount: even stat can block on a disconnected remote filesystem.
		if (depth > 0 && mounts.has(path)) return { children: [] };
		const link = await lstat(path);
		const canonical = link.isSymbolicLink() ? await realpath(path) : path;
		const info = link.isSymbolicLink() ? await stat(canonical) : link;
		if (!info.isDirectory()) return { children: [] };
		if (!link.isSymbolicLink() && await realpath(path) !== path) return { children: [] };
		const descend = !link.isSymbolicLink() && info.dev === device;
		// Read permissions follow the normal directory picker. Links are listed but never entered.
		const names = descend ? await readdir(path, { withFileTypes: true }) : [];
		const repoKind = names.some(name => name.name === ".jj") ? "jj" : names.some(name => name.name === ".git") ? "git" : undefined;
		const entry: IndexedFolder = {
			...searchablePath(path, searchStart),
			name: basename(path), canonical, depth, parent: dirname(path), isRepo: repoKind !== undefined,
			...(repoKind ? { repoKind } : {}), modifiedMs: info.mtimeMs, modifiedAt: info.mtime.toISOString(),
		};
		const children = repoKind ? [] : names.filter(name => visibleFolder(name.name) && (name.isDirectory() || name.isSymbolicLink()))
			.map(name => ({ path: join(path, name.name), depth: depth + 1, searchStart, device }));
		return { entry, children };
	} catch {
		return { children: [] };
	}
}

/** Breadth-first traversal across all roots. Publish each batch into the partial index. */
export async function buildFolderIndex(index: FolderIndex, home: string, projectPaths: readonly string[],
	{ limit = FOLDER_INDEX_LIMIT, maxDepth = FOLDER_INDEX_DEPTH } = {}): Promise<void> {
	// Linux exposes nested mount points, including bind mounts that share the root device.
	const mountTable = process.platform === "linux" ? await readFile("/proc/self/mountinfo", "utf8").catch(() => "") : "";
	const mounts = new Set(mountTable.split("\n").filter(Boolean).map(line => line.split(" ")[4]!.replace(/\\([0-7]{3})/g, (_, octal: string) => String.fromCharCode(parseInt(octal, 8)))));
	const roots = new Set<string>();
	const canonicalHome = await boundedFolderRead(() => realpath(home)).catch(() => undefined);
	if (canonicalHome) roots.add(canonicalHome);
	for (const project of projectPaths) {
		if ([...roots].some(root => within(project, root))) continue;
		const parent = await boundedFolderRead(() => realpath(dirname(project))).catch(() => undefined);
		if (parent) roots.add(parent);
	}
	let queue: FolderToRead[] = [];
	for (const root of roots) {
		const info = await boundedFolderRead(() => stat(root)).catch(() => undefined);
		if (info?.isDirectory()) queue.push({ path: root, depth: 0, searchStart: root === canonicalHome ? root.length + (root.endsWith(sep) ? 0 : 1) : root.length - basename(root).length, device: info.dev });
	}
	const seen = new Set<string>();
	try {
		while (queue.length) {
			const nextLevel: FolderToRead[] = [];
			for (let start = 0; start < queue.length;) {
				const available = READ_CONCURRENCY - pendingFolderReads;
				if (!available) return;
				const batch = queue.slice(start, start + available).filter(folder => {
					if (seen.has(folder.path)) return false;
					seen.add(folder.path);
					return true;
				});
				start += available;
				const reads = await Promise.all(batch.map(folder => boundedFolderRead(() => readFolder(folder, mounts))));
				for (const [i, read] of reads.entries()) {
					if (!read) continue;
					if (read.entry && batch[i]!.depth > 0) {
						if (index.folders.length === limit) { index.truncated = true; return; }
						index.folders.push(read.entry);
					}
					if (batch[i]!.depth < maxDepth) for (const child of read.children) nextLevel.push(child);
				}
			}
			queue = nextLevel;
		}
	} finally {
		index.building = false;
	}
}

export type RankedFolder = { folder: IndexedFolder; score: number; projectId: string | undefined };

export function rankFolder(folder: IndexedFolder, scorer: ReturnType<typeof pathScorer>, projects: ReadonlyMap<string, string>,
	projectParents: ReadonlySet<string>, browsingPath?: string): RankedFolder | undefined {
	const matchScore = scorer.score(folder);
	if (matchScore === undefined) return undefined;
	const projectId = projects.get(folder.canonical) ?? projects.get(folder.path);
	const parent = folder.parent;
	const score = matchScore + (folder.isRepo ? 12 : 0) + (projectParents.has(parent) ? 10 : 0)
		+ (browsingPath === parent ? 5 : 0) - (projectId ? 4 : 0) - 2 * Math.max(0, folder.depth - 2);
	return { folder, score, projectId };
}

function toSearchEntry({ folder, projectId }: RankedFolder, scorer: ReturnType<typeof pathScorer>): FolderSearchEntry {
	const ranges = scorer.match(folder)!.ranges;
	const { path, name, isRepo, repoKind, modifiedAt } = folder;
	return { path, name, isRepo, ...(repoKind ? { repoKind } : {}), ...(modifiedAt ? { modifiedAt } : {}),
		isProject: projectId !== undefined, ...(projectId ? { projectId } : {}), ranges };
}

export function compareRankedFolders(left: RankedFolder, right: RankedFolder): number {
	return right.score - left.score || right.folder.modifiedMs - left.folder.modifiedMs || left.folder.depth - right.folder.depth
		|| left.folder.name.length - right.folder.name.length || (left.folder.path < right.folder.path ? -1 : left.folder.path > right.folder.path ? 1 : 0);
}

/** Keep the worst of the best matches at the root, so most rejected matches need one comparison. */
function offerRankedFolder(heap: RankedFolder[], candidate: RankedFolder, limit: number): RankedFolder | undefined {
	if (heap.length < limit) {
		let i = heap.length;
		heap.push(candidate);
		while (i > 0) {
			const parent = Math.floor((i - 1) / 2);
			if (compareRankedFolders(candidate, heap[parent]!) <= 0) break;
			heap[i] = heap[parent]!;
			i = parent;
		}
		heap[i] = candidate;
		return undefined;
	}
	const worst = heap[0]!;
	if (compareRankedFolders(candidate, worst) >= 0) return candidate;
	let i = 0;
	while (i * 2 + 1 < heap.length) {
		let child = i * 2 + 1;
		if (child + 1 < heap.length && compareRankedFolders(heap[child + 1]!, heap[child]!) > 0) child++;
		if (compareRankedFolders(candidate, heap[child]!) >= 0) break;
		heap[i] = heap[child]!;
		i = child;
	}
	heap[i] = candidate;
	return worst;
}

export async function searchFolderIndex(index: FolderIndex, query: string, projects: ReadonlyMap<string, string>,
	browsingPath: string | undefined, limit: number, cancelled: () => boolean, verify = true) {
	const words = pathQuery(query);
	const scorer = pathScorer(words);
	const projectParents = new Set([...projects.keys()].map(dirname));
	const indexedCount = index.folders.length;
	const building = index.building;
	const truncated = index.truncated;
	const ranked: RankedFolder[] = [];
	const overflow: RankedFolder[] = [];
	let matchCount = 0;
	if (words.length) {
		for (let i = 0; i < indexedCount; i++) {
			if (i % 2048 === 0) {
				await new Promise<void>(resolve => setImmediate(resolve)); // Let newer requests and index reads run on the worker.
				if (cancelled()) return undefined;
			}
			const match = rankFolder(index.folders[i]!, scorer, projects, projectParents, browsingPath);
			if (match) {
				matchCount++;
				const rejected = offerRankedFolder(ranked, match, limit + READ_CONCURRENCY);
				if (rejected && verify) overflow.push(rejected);
			}
		}
	}
	ranked.sort(compareRankedFolders);
	const entries: FolderSearchEntry[] = [];
	for (const candidates of [ranked, overflow]) {
		if (entries.length >= limit) break;
		if (candidates === overflow) overflow.sort(compareRankedFolders);
		for (let i = 0; i < candidates.length && entries.length < limit; i += READ_CONCURRENCY) {
			if (cancelled()) return undefined;
			const batch = candidates.slice(i, i + READ_CONCURRENCY);
			const valid = verify ? await Promise.all(batch.map(async ({ folder }) => {
				try { return (await stat(folder.path)).isDirectory() && (await realpath(folder.path)) === folder.canonical; }
				catch { return false; }
			})) : batch.map(() => true);
			for (const [j, match] of batch.entries()) if (valid[j] && entries.length < limit) entries.push(toSearchEntry(match, scorer));
		}
	}
	if (cancelled()) return undefined;
	return { entries, indexedCount, building, truncated, matchCount };
}
