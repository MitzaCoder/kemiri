import { expect, test } from "bun:test";
import { matchPath, pathQuery, pathScorer, searchablePath } from "../src/path-search.ts";

test("slash matches highlight just the ordered letters in their own segments", () => {
	const code = "app/web/src/chat/codemode.ts";
	const task = "app/web/src/task-store.ts";
	const cases: [string, string, number[][]][] = [
		["code/harbor", "co/har", [[0, 2], [5, 8]]],
		["code/acme/harbor", "co/har", [[0, 2], [10, 13]]],
		[code, "web/codemode.ts", [[4, 7], [17, 28]]],
		[code, "we/cm", [[4, 6], [17, 18], [21, 22]]],
		[code, "src/chat/code", [[8, 11], [12, 16], [17, 21]]],
		[code, "app chat/code", [[0, 3], [12, 16], [17, 21]]],
		[code, "web/src mode", [[4, 7], [8, 11], [21, 25]]],
		[task, "src/task store", [[8, 11], [12, 16], [17, 22]]],
		["app/web-app/web/main.ts", "web/main", [[12, 15], [16, 20]]],
		["work/FieldData/main.ts", "fd/main", [[5, 6], [9, 10], [15, 19]]],
		["code/😀Apps/TaskStatus.kt", "😀a/ts", [[5, 8], [12, 13], [16, 17]]],
		// A better-scoring later run cannot win when it prevents the next word from matching.
		["web/ba-x-a/file.ts", "web/a x/file", [[0, 3], [5, 6], [7, 8], [11, 15]]],
	];
	for (const [path, query, expected] of cases) {
		const entry = searchablePath(path);
		const scorer = pathScorer(pathQuery(query));
		const match = scorer.match(entry);
		expect(match?.ranges).toEqual(expected.map(([start, end]) => ({ start, end })));
		expect(match?.score).toBe(scorer.score(entry));
	}
	const misses = [["code/harbor/docs", "co/har"], ["code/acme/harbor", "har/acme"],
		...['codemode.ts/web', 'webs/codemode.ts', 'ws/codemode.ts', 'web/chatcode'].map(query => [code, query]),
		[task, "src/store task"], ["a/b/card.ts", "ab/card"], ["web/abc", "web/c a"]];
	for (const [path, query] of misses) expect(matchPath(searchablePath(path!), pathQuery(query!))).toBeUndefined();
});

test("query cleaning removes only path separators at the edges of words", () => {
	for (const query of ["./apps/web", "/apps/web", "apps//web/", "apps\\web"]) expect(pathQuery(query)).toEqual(["apps/web"]);
	expect(pathQuery("~/code/harbor")).toEqual(["code/harbor"]);
	expect(pathQuery("./")).toEqual([]);
	expect(pathQuery(".env")).toEqual([".env"]);
	expect(pathQuery("a/ b")).toEqual(["a", "b"]);
});
