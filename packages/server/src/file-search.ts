import { MAX_FILE_SEARCH_RESULTS, type FileFindEntry, type FilesFindResponse } from "@kemiri/protocol";
import { ServerError } from "./errors.ts";
import { isCodePath } from "./code-path.ts";
import { pathQuery, pathScorer, searchablePath, type SearchablePath } from "./path-search.ts";

export const MAX_FILE_INVENTORY_PATHS = 100_000;
const MAX_INVENTORY_DIRECTORIES = 100_000;
export type SearchFilePath = { path: string; kind: FileFindEntry["kind"] };
type SearchableFile = SearchablePath & SearchFilePath & { hidden: boolean };
export type FileSearchInventory = { entries: SearchableFile[]; byPath: Map<string, SearchableFile>; truncated: boolean };
export type FileSearchOptions = { showHidden?: boolean; recentPaths?: readonly string[]; filesOnly?: boolean; signal?: AbortSignal; suffixPath?: string };
export type FileFindPayload = Omit<FilesFindResponse, "type" | "id">;
export const cancelledFileFind = (): FileFindPayload => ({ entries: [], indexedCount: 0, matchCount: 0, truncated: false, cancelled: true });

/** Prepare paths once per cached source. Git has no empty directories, so derive parents from its paths. */
export function fileSearchInventory(paths: Iterable<SearchFilePath>, truncated = false, showHidden = true): FileSearchInventory {
	const byPath = new Map<string, SearchableFile>();
	let files = 0;
	let directories = 0;
	function add(path: string, kind: SearchFilePath["kind"]): void {
		if (byPath.has(path)) return;
		if (kind === "file" ? files >= MAX_FILE_INVENTORY_PATHS : directories >= MAX_INVENTORY_DIRECTORIES) {
			truncated = true; return;
		}
		if (kind === "file") files++;
		else directories++;
		byPath.set(path, { ...searchablePath(path), kind, hidden: path.split("/").some(part => part.startsWith(".")) });
	}
	for (const { path, kind } of paths) {
		if (!path || !isCodePath(path) || (!showHidden && path.split("/").some(part => part.startsWith(".")))) continue;
		if (kind === "file" && files >= MAX_FILE_INVENTORY_PATHS && !byPath.has(path)) { truncated = true; continue; }
		add(path, kind);
		for (let slash = path.lastIndexOf("/"); slash > 0; slash = path.lastIndexOf("/", slash - 1)) {
			const parent = path.slice(0, slash);
			if (byPath.has(parent)) break;
			add(parent, "dir");
		}
	}
	return { entries: [...byPath.values()], byPath, truncated };
}

/** A cancelled caller must not cancel the shared inventory build for other connections. */
export async function waitForFileInventory(inventory: Promise<FileSearchInventory>, signal?: AbortSignal): Promise<FileSearchInventory | undefined> {
	if (!signal) return inventory;
	if (signal.aborted) return undefined;
	let abort: () => void = () => {};
	try {
		return await Promise.race([inventory, new Promise<undefined>(resolve => {
			abort = () => resolve(undefined);
			signal.addEventListener("abort", abort, { once: true });
		})]);
	} finally { signal.removeEventListener("abort", abort); }
}

type RankedFile = { entry: SearchableFile; score: number; basenameRank: number };

function compare(left: RankedFile, right: RankedFile): number {
	const a = left.entry, b = right.entry;
	return right.basenameRank - left.basenameRank || right.score - left.score || (a.path.length - a.nameStart) - (b.path.length - b.nameStart) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

/** Match complete trailing path segments, never fuzzy or case-insensitive alternatives. */
async function findSuffixPaths(inventory: FileSearchInventory, path: string, signal?: AbortSignal): Promise<FileFindPayload> {
	if (!path || !isCodePath(path) || path.split("/").some(part => !part || part === ".")) throw new ServerError("invalid_path", "Invalid code link path");
	const suffix = `/${path}`;
	const entries: FileFindEntry[] = [];
	let matchCount = 0;
	for (let i = 0; i < inventory.entries.length; i++) {
		if (i % 2048 === 0) {
			await new Promise<void>(resolve => setImmediate(resolve));
			if (signal?.aborted) return cancelledFileFind();
		}
		const entry = inventory.entries[i]!;
		if (entry.kind !== "file" || !entry.path.endsWith(suffix)) continue;
		matchCount++;
		if (entries.length < MAX_FILE_SEARCH_RESULTS) entries.push({ path: entry.path, kind: "file", ranges: [{ start: entry.path.length - path.length, end: entry.path.length }] });
	}
	entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
	return { entries, indexedCount: inventory.entries.length, matchCount, truncated: inventory.truncated || matchCount > entries.length, cancelled: false, suffixMatch: true };
}

/** Search only names, with no file reads. Keep a bounded sorted list, and compute highlights only for returned entries. */
export async function findFilePaths(inventory: FileSearchInventory, query: string, options: FileSearchOptions = {}): Promise<FileFindPayload> {
	if (options.suffixPath !== undefined) return findSuffixPaths(inventory, options.suffixPath, options.signal);
	const words = pathQuery(query);
	const basenameQuery = words.length === 1 && !words[0]!.includes("/") ? words[0] : undefined;
	const scorer = pathScorer(words);
	const recent = new Set(options.recentPaths ?? []);
	const visible = (entry: SearchableFile) => (options.showHidden || !entry.hidden) && (!options.filesOnly || entry.kind === "file");
	let indexedCount = 0;
	let matchCount = 0;
	const ranked: RankedFile[] = [];
	for (let i = 0; i < inventory.entries.length; i++) {
		if (i % 2048 === 0) {
			await new Promise<void>(resolve => setImmediate(resolve));
			if (options.signal?.aborted) return cancelledFileFind();
		}
		const entry = inventory.entries[i]!;
		if (!visible(entry)) continue;
		indexedCount++;
		if (!words.length) continue;
		const matchScore = scorer.score(entry);
		if (matchScore === undefined) continue;
		matchCount++;
		const score = matchScore + (entry.kind === "file" ? 2 + (recent.has(entry.path) ? 14 : 0) : 0);
		const name = entry.lower.slice(entry.nameStart);
		const basenameRank = basenameQuery ? name === basenameQuery ? 2 : name.startsWith(basenameQuery) ? 1 : 0 : 0;
		const match = { entry, score, basenameRank };
		if (ranked.length >= MAX_FILE_SEARCH_RESULTS && compare(match, ranked[ranked.length - 1]!) >= 0) continue;
		let low = 0, high = ranked.length;
		while (low < high) {
			const mid = (low + high) >>> 1;
			if (compare(match, ranked[mid]!) < 0) high = mid;
			else low = mid + 1;
		}
		ranked.splice(low, 0, match);
		if (ranked.length > MAX_FILE_SEARCH_RESULTS) ranked.pop();
	}
	if (options.signal?.aborted) return cancelledFileFind();
	const entries: FileFindEntry[] = [];
	if (words.length) {
		for (const { entry } of ranked) entries.push({ path: entry.path, kind: entry.kind, ranges: scorer.match(entry)!.ranges });
	} else {
		// The client owns the recent ordering. Only source paths still present and visible are included.
		for (const path of recent) {
			const entry = inventory.byPath.get(path);
			if (entry?.kind === "file" && visible(entry)) {
				matchCount++;
				if (entries.length < MAX_FILE_SEARCH_RESULTS) entries.push({ path, kind: "file", ranges: [] });
			}
		}
	}
	return { entries, indexedCount, matchCount, truncated: inventory.truncated || matchCount > entries.length, cancelled: false };
}
