import { expect, test } from "bun:test";
import { BrowserWatch } from "../src/browser.ts";

test("a browser watch reconnects once, and a late reply cannot unwatch its replacement", async () => {
	const requests: string[] = [];
	let connection!: (ready: boolean) => void;
	let attached!: () => void;
	const view = new BrowserWatch({
		isReady: () => true,
		subscribe(listener) { connection = listener; return () => {}; },
		watch() {
			requests.push("watch");
			return new Promise(resolve => { attached = () => resolve({ width: 800, height: 600 }); });
		},
		async unwatch() { requests.push("unwatch"); },
		release() {}, sendAck: () => true,
	}, 1, { onPicture() {} });
	view.start();
	connection(true);
	attached();
	await Promise.resolve();
	connection(true);
	expect(view.state.status).toBe("watching");
	connection(false);
	expect(view.state.status).toBe("reconnecting");
	connection(true);
	await view.stop();
	expect(requests).toEqual(["watch", "watch", "unwatch"]);
	attached();
	await Promise.resolve();
	expect(requests).toHaveLength(3);
});

test("a decode from the previous page cannot paint or acknowledge the new stream", async () => {
	const drawn: number[] = [], acks: number[] = [];
	let finish!: () => void;
	const pending = new Promise<void>(resolve => { finish = resolve; });
	const watch = new BrowserWatch({
		isReady: () => true, subscribe: () => () => {},
		watch: async () => ({ width: 800, height: 600 }), unwatch: async () => {}, release() {},
		sendAck: (_, seq) => !!acks.push(seq),
	}, 1, { async onPicture(picture) {
		if (picture.seq === 1) await pending;
		if (watch.isCurrent(picture)) drawn.push(picture.seq);
	} });
	const stream = { type: "browser.watch.state", state: "starting", tabId: 1, pageId: 2, revision: 1, firstSeq: 1 } as const;
	const picture = { tabId: 1, seq: 1, capturedAt: 1, width: 800, height: 600, jpeg: new Uint8Array(1) };
	watch.receiveState(stream); watch.receive(picture);
	watch.receiveState({ ...stream, pageId: 3, firstSeq: 2 });
	watch.receive({ ...picture, seq: 2 });
	finish(); await pending; await Promise.resolve();
	expect(drawn).toEqual([2]);
	expect(acks).toEqual([2]);
});
