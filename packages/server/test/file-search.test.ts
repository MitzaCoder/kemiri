import { expect, test } from "bun:test";
import { fileSearchInventory, findFilePaths, waitForFileInventory } from "../src/file-search.ts";

const inventory = fileSearchInventory([
	"src/lib/tasks/task-store.ts", "src/lib/components/TaskStatus.svelte", "src/lib/tasks/task-strip.ts",
	"test/tasks/task-store.test.ts", "docs/design/task-states/README.md", "src/lib/tasks/.hidden.ts", ".git/config", ".jj/state",
].map(path => ({ path, kind: "file" as const })));

test("quick open ranks initials, recent paths and folders using shared highlights", async () => {
	const answer = await findFilePaths(inventory, "tst", { recentPaths: ["src/lib/tasks/task-store.ts"] });
	expect(answer.entries[0]).toMatchObject({ path: "src/lib/tasks/task-store.ts", kind: "file" });
	expect(answer.entries[0]!.ranges.map(({ start, end }) => answer.entries[0]!.path.slice(start, end)).join("")).toBe("tst");
	expect(answer.entries.slice(0, 4).map(entry => entry.path)).toContain("src/lib/components/TaskStatus.svelte");
	expect(answer.entries.findIndex(entry => entry.path === "docs/design/task-states")).toBeGreaterThan(3);
	expect((await findFilePaths(inventory, "lib tasks")).entries[0]).toMatchObject({ path: "src/lib/tasks", kind: "dir" });
	const recent = await findFilePaths(inventory, "", { recentPaths: ["test/tasks/task-store.test.ts", "missing", "src/lib/tasks/.hidden.ts", "src/lib/tasks/task-store.ts"] });
	expect(recent.entries.map(entry => entry.path)).toEqual(["test/tasks/task-store.test.ts", "src/lib/tasks/task-store.ts"]);
	expect(recent.entries.every(entry => !entry.ranges.length)).toBe(true);
	expect((await findFilePaths(inventory, "hidden", { showHidden: true })).entries[0]?.path).toBe("src/lib/tasks/.hidden.ts");
	expect((await findFilePaths(inventory, "hidden")).entries).toEqual([]);
	expect((await findFilePaths(inventory, "config", { showHidden: true })).entries).toEqual([]);
});

test("cancelled search returns no entries and shared inventory waits are individually cancellable", async () => {
	const controller = new AbortController();
	let complete!: (value: typeof inventory) => void;
	const pending = new Promise<typeof inventory>(resolve => { complete = resolve; });
	const cancelled = waitForFileInventory(pending, controller.signal);
	const retained = waitForFileInventory(pending);
	controller.abort();
	expect(await cancelled).toBeUndefined();
	complete(inventory);
	expect(await retained).toBe(inventory);
	const scan = new AbortController();
	const response = findFilePaths(inventory, "tst", { signal: scan.signal });
	scan.abort();
	expect(await response).toMatchObject({ cancelled: true, entries: [] });
});

test("20,000 synthetic files: warm quick-open query timing and truncation", async () => {
	const paths = Array.from({ length: 20_000 }, (_, i) => ({ path: `workspace-${i % 100}/group-${i % 50}/component-${i}.ts`, kind: "file" as const }));
	const indexed = fileSearchInventory(paths);
	const times: number[] = [];
	for (const query of ["co", "comp-42", "xyz", "work group comp", "c", "ts", "comp-42", "co", "xyz", "group", "work/comp"]) {
		const started = performance.now();
		const answer = await findFilePaths(indexed, query);
		times.push(performance.now() - started);
		expect(answer.indexedCount).toBe(20_200);
		if (query === "co") { expect(answer.truncated).toBe(true); expect(answer.matchCount).toBe(20_100); expect(answer.entries).toHaveLength(50); }
	}
	times.sort((a, b) => a - b);
	console.log(`20000 synthetic files, ${indexed.entries.length} entries, ${times.length} queries: p50 ${(times[Math.floor(times.length / 2)]!).toFixed(2)} ms, max ${times.at(-1)!.toFixed(2)} ms`);
	expect(times.at(-1)!).toBeLessThan(5000);
}, 30_000);


test("quick open partial paths and unchanged plain query ranks", async () => {
	const paths = ["app/web/src/lib/chat/codemode.ts", "app/web/test/codemode.test.ts", "packages/server/src/codemode.ts",
		"app/web/src/lib/components/chat/CodemodeCard.svelte", "docs/web/notes.md", "app/webview/codemode.ts"];
	const index = fileSearchInventory(paths.map(path => ({ path, kind: "file" })));
	const cases: [string, number[]][] = [
		...(["web/codemode.ts", "web\\codemode.ts", "WEB/CodeMode.TS", "./web/codemode.ts", "/web//codemode.ts"]
			.map(query => [query, [0, 5, 1]] as [string, number[]])),
		["we/cm", [5, 1, 0, 3]], ["lib/chat/code", [0, 3]], ["./app/web/src/lib/chat/codemode.ts", [0]],
		["server/codemode", [2]], ["web/notes", [4]], ["web codemode", [0, 5, 1, 3]], ["codemode", [0, 5, 2, 1, 3]],
	];
	for (const [query, expected] of cases) {
		expect((await findFilePaths(index, query, { filesOnly: true })).entries.map(entry => entry.path)).toEqual(expected.map(i => paths[i]!));
	}
});

test("slash query ranks tight paths and strong basename matches", async () => {
	const cases = [
		["web/card", ["web/card.ts", "app/web/card.ts", "app/web/src/card.ts", "app/web/src/lib/ui/card.ts", "app/webview/card.ts", "app/old-web/card.ts", "app/sandwebox/card.ts"], ["app/w/e/b/card.ts"]],
		["lib/chat/card", ["src/lib/chat/card.ts", "lib/src/chat/card.ts", "src/lib/ui/chat/card.ts", "src/lib/ui/old/chat/card.ts"], []],
		["web/card", ["src/web/card.ts", "src/web/card-list.ts", "src/web/discard.ts"], []],
	] as const;
	for (const [query, matches, misses] of cases) {
		const index = fileSearchInventory([...misses, ...matches].reverse().map(path => ({ path, kind: "file" })));
		expect((await findFilePaths(index, query, { filesOnly: true })).entries.map(entry => entry.path)).toEqual([...matches]);
	}
	const index = fileSearchInventory(["src/lib/chat/card.ts", "src/lib/ui/chat/card.ts"].map(path => ({ path, kind: "file" })));
	expect((await findFilePaths(index, "lib/chat")).entries.map(({ path, kind }) => ({ path, kind }))).toEqual([
		{ path: "src/lib/chat", kind: "dir" }, { path: "src/lib/ui/chat", kind: "dir" },
	]);
});


test("exact basenames and prefixes outrank recent and fuzzy alternatives", async () => {
	const paths = ["deep/long/sample.ts", "short/sample.tsx", "other/s-a-m-p-l-e.ts", "old/sample.ts-copy"];
	const index = fileSearchInventory(paths.map(path => ({ path, kind: "file" })));
	const result = await findFilePaths(index, "sample.ts", { recentPaths: paths.slice(1) });
	expect(result.entries[0]?.path).toBe(paths[0]);
	expect(result.entries.slice(1, 3).map(entry => entry.path).sort()).toEqual([paths[1], paths[3]].sort());
});

test("suffix results mark an incomplete inventory and cap ambiguous candidates", async () => {
	const index = fileSearchInventory(Array.from({ length: 60 }, (_, i) => ({ path: `folder-${i}/nested/sample.ts`, kind: "file" })), true);
	const result = await findFilePaths(index, "", { suffixPath: "nested/sample.ts" });
	expect(result).toMatchObject({ suffixMatch: true, matchCount: 60, truncated: true });
	expect(result.entries).toHaveLength(50);
});
