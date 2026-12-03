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
	for (const query of ["co", "comp-42", "xyz", "work group comp", "c", "ts", "comp-42", "co", "xyz", "group"]) {
		const started = performance.now();
		const answer = await findFilePaths(indexed, query);
		times.push(performance.now() - started);
		expect(answer.indexedCount).toBe(20_200);
		if (query === "co") { expect(answer.truncated).toBe(true); expect(answer.matchCount).toBe(20_100); expect(answer.entries).toHaveLength(50); }
	}
	times.sort((a, b) => a - b);
	console.log(`20000 synthetic files, ${indexed.entries.length} entries, ${times.length} queries: p50 ${((times[4]! + times[5]!) / 2).toFixed(2)} ms, max ${times.at(-1)!.toFixed(2)} ms`);
	expect(times.at(-1)!).toBeLessThan(5000);
}, 30_000);
