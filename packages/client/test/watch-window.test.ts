import { describe, expect, it } from "bun:test";
import type { ConversationPageResponse, EntryRecord } from "@kemiri/protocol";
import { ConversationWatch, DEFAULT_MAX_WATCH_ENTRIES, type WatchHost } from "../src/watch.ts";

function makeEntry(id: number, text = `entry ${id}`): EntryRecord {
	return {
		id,
		conversationId: 1,
		kind: id % 2 === 1 ? "pi.user" : "pi.assistant",
		data: { message: { role: id % 2 === 1 ? "user" : "assistant", content: [{ type: "text", text }] } },
	};
}

function createStubHost(initialEntries: EntryRecord[], before: number | null = null) {
	const pageRequests: { limit: number; before?: number; cursor?: Record<string, unknown> }[] = [];
	let pageHandler: (opts: { limit: number; before?: number; cursor?: Record<string, unknown> }) => Promise<ConversationPageResponse> =
		async () => ({ type: "conversation.page", id: "page", entries: [] });
	const host: WatchHost = {
		projectId: "proj-1",
		state: () => ({ status: "ready", attempt: 0 }),
		subscribe: () => () => {},
		startWatch: async () => ({
			type: "conversation.watch",
			id: "watch-1",
			watchId: "w-1",
			conversationId: 1,
			view: {
				conversation: { id: 1 },
				entries: initialEntries,
				before,
				docs: {
					"pi.live": {
						generation: {
							attempt: 1,
							message: { role: "assistant", content: [{ type: "text", text: "" }] },
						},
					},
				},
			},
		}),
		pageEarlier: async (_projectId, opts) => {
			pageRequests.push(opts);
			return pageHandler(opts);
		},
		unwatch: () => {},
		remove: () => {},
	};
	return {
		host,
		pageRequests,
		setPageHandler(handler: typeof pageHandler) {
			pageHandler = handler;
		},
	};
}

describe("ConversationWatch windowing and streaming merge", () => {
	it("skips merging and preserves entries array identity when streaming ops only touch docs", async () => {
		const initial = Array.from({ length: 120 }, (_, i) => makeEntry(i + 1));
		const { host } = createStubHost(initial);
		const watch = new ConversationWatch(host);
		await Bun.sleep(0);

		const beforeStream = watch.entries;
		let notifications = 0;
		const unsubscribe = watch.subscribe(() => {
			notifications += 1;
		});

		for (let i = 0; i < 300; i += 1) {
			watch.applyOps([["a", ["docs", "pi.live", "generation", "message", "content", 0, "text"], ` tok${i}`]]);
			expect(watch.entries).toBe(beforeStream);
		}
		expect(notifications).toBe(300);
		expect(
			((watch.view?.docs["pi.live"] as { generation: { message: { content: { text: string }[] } } }).generation.message.content[0]!.text).endsWith(
				"tok299",
			),
		).toBe(true);

		unsubscribe();
		watch.stop();
	});

	it("bounds retained entries during live growth on both old (unbounded view) and new (windowed view) servers and restores paging", async () => {
		// 1. Old server: view.entries grows monotonically past maxEntries without server trimming.
		const oldInitial = Array.from({ length: 5 }, (_, i) => makeEntry(i + 1));
		const oldStub = createStubHost(oldInitial, null);
		const oldWatch = new ConversationWatch(oldStub.host, { maxEntries: 6 });
		await Bun.sleep(0);
		expect(oldWatch.entries.map((e) => e.id)).toEqual([1, 2, 3, 4, 5]);
		expect(oldWatch.canLoadEarlier).toBe(false);

		for (let i = 5; i < 12; i += 1) {
			oldWatch.applyOps([["s", ["entries", i], makeEntry(i + 1)]]);
		}
		expect(oldWatch.entries.map((e) => e.id)).toEqual([7, 8, 9, 10, 11, 12]);
		expect(oldWatch.canLoadEarlier).toBe(true);

		// loadEarlier requests before the new oldest retained ID (7) and merges descending pages cleanly.
		oldStub.setPageHandler(async () => ({
			type: "conversation.page",
			id: "page-1",
			entries: [makeEntry(6), makeEntry(5), makeEntry(4)],
			next: { cursor: 4 },
		}));
		expect(await oldWatch.loadEarlier(3)).toBe(true);
		expect(oldStub.pageRequests).toEqual([{ limit: 3, before: 7 }]);
		expect(oldWatch.entries.map((e) => e.id)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12]);
		oldWatch.stop();

		// 2. New server: view.entries slides as a bounded window, dropping older entries from view.entries.
		const newInitial = Array.from({ length: 4 }, (_, i) => makeEntry(i + 1));
		const newStub = createStubHost(newInitial, null);
		const newWatch = new ConversationWatch(newStub.host, { maxEntries: 6 });
		await Bun.sleep(0);
		for (let nextId = 5; nextId <= 12; nextId += 1) {
			const windowEntries = Array.from({ length: 4 }, (_, offset) => makeEntry(nextId - 3 + offset));
			newWatch.applyOps([["s", ["entries"], windowEntries]]);
		}
		expect(newWatch.entries.map((e) => e.id)).toEqual([7, 8, 9, 10, 11, 12]);
		expect(newWatch.canLoadEarlier).toBe(true);
		newWatch.stop();
	});

	it("applies the default cap of 500 entries when maxEntries is omitted", async () => {
		const initial = Array.from({ length: 100 }, (_, i) => makeEntry(i + 1));
		const { host } = createStubHost(initial, null);
		const watch = new ConversationWatch(host);
		await Bun.sleep(0);
		const batch = Array.from({ length: 650 }, (_, i) => makeEntry(i + 1));
		watch.applyOps([["s", ["entries"], batch]]);
		expect(watch.entries.length).toBe(DEFAULT_MAX_WATCH_ENTRIES);
		expect(watch.entries[0]!.id).toBe(650 - DEFAULT_MAX_WATCH_ENTRIES + 1);
		expect(watch.entries.at(-1)!.id).toBe(650);
		expect(watch.canLoadEarlier).toBe(true);
		watch.stop();
	});

	it("clears stale earlierCursor after head-trimming so loadEarlier fetches right before the trimmed window", async () => {
		const initial = Array.from({ length: 4 }, (_, i) => makeEntry(i + 10));
		const stub = createStubHost(initial, 9);
		const watch = new ConversationWatch(stub.host, { maxEntries: 5 });
		await Bun.sleep(0);

		stub.setPageHandler(async () => ({
			type: "conversation.page",
			id: "p1",
			entries: [makeEntry(9), makeEntry(8)],
			next: { before: 8 },
		}));
		expect(await watch.loadEarlier(2)).toBe(true);
		expect(watch.entries.map((e) => e.id)).toEqual([8, 9, 10, 11, 12, 13]);

		// Live entry commits and trims back to 5 entries ([10..14]); stale cursor { before: 8 } must be dropped.
		watch.applyOps([["s", ["entries", 4], makeEntry(14)]]);
		expect(watch.entries.map((e) => e.id)).toEqual([10, 11, 12, 13, 14]);
		expect(watch.canLoadEarlier).toBe(true);

		stub.setPageHandler(async () => ({
			type: "conversation.page",
			id: "p2",
			entries: [makeEntry(9)],
		}));
		expect(await watch.loadEarlier(2)).toBe(true);
		expect(stub.pageRequests[1]).toEqual({ limit: 2, before: 10 });
		expect(watch.entries.map((e) => e.id)).toEqual([9, 10, 11, 12, 13, 14]);
		watch.stop();
	});
});
