import { expect, test } from "bun:test";
import type { ConversationPageResponse, ConversationWatchResponse, EntryRecord } from "@kemiri/protocol";
import { ConversationWatch, type WatchClientState, type WatchHost } from "../src/watch.ts";

const entries = (from: number, to: number): EntryRecord[] =>
	Array.from({ length: to - from + 1 }, (_, index) => ({ id: from + index, conversationId: 1, kind: "pi.user", data: {} }));
const ids = (watch: ConversationWatch) => watch.entries.map(entry => entry.id);

/** Answers a watch only when the test says so. */
function server() {
	let status: WatchClientState["status"] = "ready";
	let listener: (state: WatchClientState) => void = () => {};
	const asked: { from: number | undefined; answer: (rows: EntryRecord[], before?: number | null) => Promise<void>; fail: () => Promise<void> }[] = [];
	const pages: ((rows: EntryRecord[]) => Promise<void>)[] = [];
	const released: string[] = [];
	const host: WatchHost = {
		projectId: "p",
		state: () => ({ status, attempt: 0 }),
		subscribe: next => { listener = next; return () => {}; },
		startWatch: (_project, from) => new Promise((resolve, reject) => {
			const watchId = `w-${asked.length + 1}`;
			asked.push({
				from,
				answer: async (rows, before = null) => { resolve({ type: "conversation.watch", id: "r", watchId, conversationId: 1, view: { conversation: { id: 1 }, entries: rows, before, docs: {} } } as ConversationWatchResponse); await Bun.sleep(0); },
				fail: async () => { reject(new Error("lost")); await Bun.sleep(0); },
			});
		}),
		pageEarlier: () => new Promise(resolve => pages.push(async rows => { resolve({ type: "conversation.page", id: "p", entries: rows } as ConversationPageResponse); await Bun.sleep(0); })),
		unwatch: id => { released.push(id); },
		remove: () => {},
	};
	return { host, asked, pages, released, connection(next: WatchClientState["status"]) { status = next; listener({ status, attempt: 0 }); } };
}

test("a paused watch releases the server, keeps its transcript and asks only for newer entries", async () => {
	const { host, asked, released } = server();
	const watch = new ConversationWatch(host);
	await asked[0]!.answer(entries(1, 3));
	watch.pause();
	expect(released).toEqual(["w-1"]);
	expect([watch.status, ids(watch)]).toEqual(["resuming", [1, 2, 3]]);
	watch.resume();
	expect(asked[1]!.from).toBe(3);
	expect([watch.status, ids(watch)]).toEqual(["resuming", [1, 2, 3]]);
	await asked[1]!.answer(entries(3, 5));
	expect([watch.status, ids(watch)]).toEqual(["live", [1, 2, 3, 4, 5]]);
	watch.stop();
});

test("an absence longer than the window starts from the new window, and an older page in flight does not join it", async () => {
	const { host, asked, pages } = server();
	const watch = new ConversationWatch(host);
	await asked[0]!.answer(entries(50, 60), 49);
	const older = watch.loadEarlier();
	watch.pause();
	watch.resume();
	await asked[1]!.answer(entries(200, 210), 199);
	await pages[0]!(entries(40, 49));
	expect(await older).toBe(false);
	expect(ids(watch)).toEqual(entries(200, 210).map(entry => entry.id));
	expect(watch.canLoadEarlier).toBe(true);
	watch.stop();
});

test("while paused, a lost and restored connection or a late answer opens nothing", async () => {
	const { host, asked, released, connection } = server();
	const watch = new ConversationWatch(host);
	await asked[0]!.answer(entries(1, 3));
	watch.pause();
	connection("reconnecting");
	connection("ready");
	expect(asked).toHaveLength(1);
	watch.resume();
	watch.pause();
	await asked[1]!.answer(entries(3, 4));
	expect(released).toEqual(["w-1", "w-2"]);
	expect(ids(watch)).toEqual([1, 2, 3]);

	connection("reconnecting");
	watch.resume();
	expect([watch.status, asked.length]).toEqual(["reconnecting", 2]);
	connection("ready");
	expect(asked[2]!.from).toBe(3);
	watch.stop();
});

test("a watch that fails while paused does not retry until it is resumed", async () => {
	const { host, asked } = server();
	const watch = new ConversationWatch(host, { retry: { initialDelayMs: 1, maxDelayMs: 1, jitter: 0 } });
	watch.pause();
	await asked[0]!.fail();
	await Bun.sleep(10);
	expect(asked).toHaveLength(1);
	watch.resume();
	expect(asked).toHaveLength(2);
	watch.stop();
});
