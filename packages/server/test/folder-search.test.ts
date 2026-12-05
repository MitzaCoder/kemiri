import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { buildFolderIndex, emptyFolderIndex, searchFolderIndex, type IndexedFolder } from "../src/folder-search-index.ts";
import { FolderSearch } from "../src/folder-search.ts";
import { matchPath, pathQuery, searchablePath } from "../src/path-search.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });
async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "folder-search-"));
	cleanups.push(() => rm(root, { recursive: true, force: true }));
	return root;
}
function folder(path: string, options: Partial<IndexedFolder> = {}): IndexedFolder {
	return { ...searchablePath(path), canonical: path, name: basename(path), parent: dirname(path), depth: path.split("/").length - 1,
		isRepo: false, modifiedMs: 0, ...options };
}
async function ranked(folders: IndexedFolder[], query: string, projects = new Map<string, string>(), path?: string) {
	return (await searchFolderIndex({ folders, building: false, truncated: false }, query, projects, path, 100, () => false, false))!.entries;
}

test("name matches, ordered words, explicit slashes and UTF-16 highlight ranges", () => {
	const match = (path: string, query: string) => matchPath(searchablePath(path), pathQuery(query));
	expect(match("code/harbor/docs", "harb")).toBeUndefined();
	expect(match("code/harbor", "co/har")?.ranges).toEqual([{ start: 0, end: 2 }, { start: 5, end: 8 }]);
	expect(match("code/acme/harbor", "co/har")?.ranges).toEqual([{ start: 0, end: 2 }, { start: 10, end: 13 }]);
	expect(match("code/acme/harbor", "acme har")?.ranges).toEqual([{ start: 5, end: 9 }, { start: 10, end: 13 }]);
	expect(match("code/acme/harbor", "har acme")).toBeUndefined();
	expect(match("code/😀App", "😀a")?.ranges).toEqual([{ start: 5, end: 8 }]);
	expect(match("code/TaskStatus", "ts")?.ranges).toEqual([{ start: 5, end: 6 }, { start: 9, end: 10 }]);
	expect(match("work/field-data", "fd")?.ranges).toEqual([{ start: 5, end: 6 }, { start: 11, end: 12 }]);
});

test("worked ranking examples prefer name prefixes, initials, repo and whole last word", async () => {
	const repo = { isRepo: true };
	const paths = [folder("~/code/harbor-docs", repo), folder("~/code/tools/hard-build", repo),
		folder("~/archive/2024/harbor-old"), folder("~/code/harbor", repo), folder("~/docs/harvest/boat")];
	expect((await ranked(paths, "harb")).map(row => row.name)).toEqual(["harbor", "harbor-docs", "hard-build", "harbor-old", "boat"]);
	expect((await ranked([folder("~/notes/feed"), folder("~/work/field-data"), folder("~/apps/fdroid")], "fd")).map(row => row.name))
		.toEqual(["fdroid", "field-data", "feed"]);
	expect((await ranked([folder("~/code/acme-api", repo), folder("~/code/acme/api")], "acme api")).map(row => row.name)).toEqual(["api", "acme-api"]);
});

test("nearby and recent folders rank higher, existing projects rank lower and carry their ID", async () => {
	const projects = new Map([["/example/code/harbor", "p1"]]);
	const folders = [folder("/example/archive/harbor", { modifiedMs: 500 }), folder("/example/code/harbor"),
		folder("/example/code/harbor-new"), folder("/example/work/harbor", { modifiedMs: 1000 })];
	const entries = await ranked(folders, "harb", projects, "/example/code");
	expect(entries.map(entry => entry.path)).toEqual(["/example/code/harbor-new", "/example/code/harbor", "/example/work/harbor", "/example/archive/harbor"]);
	expect(entries[1]).toMatchObject({ isProject: true, projectId: "p1" });
});

test("index walks breadth first, skips repos, hidden, heavy and link descendants, includes outside project parents", async () => {
	const root = await fixture();
	const home = join(root, "home");
	const outside = join(root, "external");
	for (const path of ["code/repo/.git", "code/repo/nested", "work/.hidden/inner", "work/node_modules/inner", "work/build/inner", "work/deep/too-deep/yet-deeper", "work/plain"]) {
		await mkdir(join(home, path), { recursive: true });
	}
	await mkdir(join(outside, "project"), { recursive: true });
	await mkdir(join(outside, "sibling"));
	await writeFile(join(home, "work", "file"), "x");
	await writeFile(join(home, "work", "plain", ".jj"), "x");
	await symlink(outside, join(home, "work", "link"));
	await symlink(home, join(home, "work", "loop"));
	const index = emptyFolderIndex();
	await buildFolderIndex(index, home, [join(outside, "project")], { maxDepth: 3 });
	expect(index.building).toBe(false);
	expect(index.truncated).toBe(false);
	expect(index.folders.map(row => row.name).sort()).toEqual(["code", "deep", "link", "loop", "plain", "project", "repo", "sibling", "too-deep", "work"].sort());
	expect(index.folders.find(row => row.name === "repo")?.repoKind).toBe("git");
	expect(index.folders.find(row => row.name === "plain")?.repoKind).toBe("jj");
	expect((await searchFolderIndex(index, "external sibling", new Map(), undefined, 100, () => false))?.entries[0]?.name).toBe("sibling");
	expect(index.folders.map(row => row.depth)).toEqual([...index.folders.map(row => row.depth)].sort());
	const limited = emptyFolderIndex();
	await buildFolderIndex(limited, home, [join(outside, "project")], { limit: 4 });
	expect(limited.folders.every(row => row.depth === 1)).toBe(true);
	expect(limited.folders).toHaveLength(4);
	expect(limited.truncated).toBe(true);
	await rm(join(home, "work", "plain"), { recursive: true });
	expect((await searchFolderIndex(index, "plain", new Map(), undefined, 100, () => false))?.entries.some(entry => entry.name === "plain")).toBe(false);
});

test("cancellation interrupts a scan at a checkpoint", async () => {
	const folders = Array.from({ length: 10_000 }, (_, i) => folder(`/example/folder-${i}`));
	let checkpoints = 0;
	expect(await searchFolderIndex({ folders, building: false, truncated: false }, "folder", new Map(), undefined, 100, () => ++checkpoints > 1, false)).toBeUndefined();
	expect(checkpoints).toBe(2);
});

test("worker warms on demand, cancels requests, drops idle index and rebuilds", async () => {
	const root = await fixture();
	await mkdir(join(root, "first"));
	const search = new FolderSearch(root, 300, 0);
	cleanups.push(() => search.close());
	const projects = new Map<string, string>();
	expect(search.hasIndexWorker).toBe(false);
	const abort = new AbortController();
	const obsolete = search.search({ query: "obsolete" }, projects, abort.signal);
	abort.abort();
	expect((await obsolete).cancelled).toBe(true);
	let result = await search.search({ query: "first", refresh: true }, projects, new AbortController().signal);
	for (let attempts = 0; result.building && attempts < 100; attempts++) {
		await Bun.sleep(15);
		result = await search.search({ query: "first" }, projects, new AbortController().signal);
	}
	expect(result.building).toBe(false);
	expect(result.entries.map(row => row.name)).toEqual(["first"]);
	const absolute = await search.search({ query: join(root, "first") }, projects, new AbortController().signal);
	expect(absolute.entries.map(row => row.path)).toEqual([join(root, "first")]);
	await mkdir(join(root, "second"));
	result = await search.search({ query: "second", refresh: true }, projects, new AbortController().signal);
	for (let attempts = 0; result.building && attempts < 100; attempts++) {
		await Bun.sleep(15);
		result = await search.search({ query: "second" }, projects, new AbortController().signal);
	}
	expect(result.entries.map(row => row.name)).toEqual(["second"]);
	await mkdir(join(root, "third"));
	for (let attempts = 0; search.hasIndexWorker && attempts < 100; attempts++) await Bun.sleep(20);
	expect(search.hasIndexWorker).toBe(false);
	result = await search.search({ query: "third" }, projects, new AbortController().signal);
	for (let attempts = 0; result.building && attempts < 100; attempts++) {
		await Bun.sleep(15);
		result = await search.search({ query: "third" }, projects, new AbortController().signal);
	}
	expect(result.entries.map(row => row.name)).toEqual(["third"]);
}, 10_000);

test("100,000 synthetic folders: warm query timing", async () => {
	const folders = Array.from({ length: 100_000 }, (_, i) => folder(`/example/workspace-${i % 500}/group-${i % 200}/component-${i}`));
	folders[0] = folder("/example/code/harbor", { isRepo: true });
	const index = { folders, building: false, truncated: true };
	const times: number[] = [];
	for (const query of ["harb", "co", "comp-42", "work group comp", "xyz", "c", "harb", "comp-42", "co", "xyz", "work/comp"]) {
		const start = performance.now();
		const answer = await searchFolderIndex(index, query, new Map(), undefined, 100, () => false, false);
		times.push(performance.now() - start);
		expect(answer?.indexedCount).toBe(100_000);
		if (query === "harb") expect(answer?.entries[0]?.name).toBe("harbor");
	}
	times.sort((a, b) => a - b);
	console.log(`100000 synthetic folders, ${times.length} queries: p50 ${(times[Math.floor(times.length / 2)]!).toFixed(1)} ms, max ${times.at(-1)!.toFixed(1)} ms`);
	expect(times.at(-1)!).toBeLessThan(5000);
}, 30_000);


test("slash folder search prefers exact folder names and nearby segments", async () => {
	const folders = ["code/harbor", "code/acme/harbor", "archive/code/old/harbor", "code/harbor/docs", "decode/harbor"]
		.map(path => folder(`/example/${path}`, { searchStart: 9 }));
	expect((await ranked(folders, "code/harbor")).map(row => row.path)).toEqual([
		"/example/code/harbor", "/example/code/acme/harbor", "/example/archive/code/old/harbor", "/example/decode/harbor",
	]);
	for (const query of ["co/har", "~/code/harbor"]) {
		expect((await ranked(folders.slice(0, 2), query)).map(row => row.path)).toEqual(["/example/code/harbor", "/example/code/acme/harbor"]);
	}
});
