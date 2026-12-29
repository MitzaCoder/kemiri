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
