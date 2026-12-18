/**
 * Measures the shared browser's picture stream on this machine, in a temporary profile. A real Chromium shows a long
 * synthetic page; a viewer watches it through a modelled link (a fixed rate and one-way delay each way, no loss), the same
 * model the trial used. Prints one line of JSON per case.
 *
 *   bun scripts/shared-browser-bench.ts [seconds-per-case]
 *
 * It never touches a backend's data or a real profile. Needs a Chromium on PATH or KEMIRI_BROWSER_EXECUTABLE.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeBrowserPicture } from "../packages/protocol/src/index.ts";
import { SharedBrowser } from "../packages/server/src/shared-browser.ts";
import { STREAM_TIERS } from "../packages/server/src/shared-browser-pacer.ts";

const seconds = Number(process.argv[2] ?? 10);
const links = [
	{ name: "loopback", mbit: Infinity, oneWayMs: 0 },
	{ name: "home Wi-Fi", mbit: 100, oneWayMs: 3 },
	{ name: "good LTE", mbit: 50, oneWayMs: 31 },
	{ name: "typical LTE", mbit: 20, oneWayMs: 51 },
	{ name: "weak", mbit: 5, oneWayMs: 101 },
	{ name: "poor", mbit: 2, oneWayMs: 151 },
] as const;

const page = `<!doctype html><title>Bench</title><body style="margin:0;font:15px sans-serif">${Array.from({ length: 400 }, (_, index) =>
	`<div style="padding:6px 16px;background:linear-gradient(90deg,hsl(${index * 7 % 360} 70% 92%),#fff)"><b>Row ${index}</b> ${"Quarterly invoice summary for the synthetic account. ".repeat(2)}</div>`).join("")}</body>`;
const site = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(page, { headers: { "content-type": "text/html" } }) });

const root = await mkdtemp(join(tmpdir(), "kemiri-bench-"));
const browser = new SharedBrowser({ dataDir: root, log: () => undefined, agentCommand: async () => null });
await browser.open();
await browser.sites.set("127.0.0.1", "always");
const tab = await browser.host.tabFor({ key: "bench", projectId: "bench", label: "Bench", conversationId: 1, threadId: "main", kind: "thread" });
const cdp = browser.host.connection!;
await cdp.send("Page.navigate", { url: `http://127.0.0.1:${site.port}/` }, tab.sessionId);
await Bun.sleep(1500);
const scroll = (dy: number) => cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 600, y: 400, deltaX: 0, deltaY: dy }, tab.sessionId).catch(() => undefined);

const percentile = (values: number[], fraction: number) => values.length ? [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * fraction))]! : 0;

for (const link of links) {
	const ages: number[] = [];
	let pictures = 0, bytes = 0, linkFree = 0;
	const tiers: number[] = [];
	const rate = link.mbit * 1_000_000 / 8;
	let watching: Awaited<ReturnType<typeof browser.host.watch>>;
	const send = (frame: Uint8Array) => {
		const picture = decodeBrowserPicture(frame)!;
		const now = performance.now();
		const start = Math.max(now, linkFree);
		linkFree = start + (rate === Infinity ? 0 : frame.length / rate * 1000);
		const arrives = linkFree + link.oneWayMs;
		setTimeout(() => {
			pictures++; bytes += frame.length;
			ages.push(Date.now() - picture.capturedAt);
			// The ack travels back over the link's delay; acks carry almost no bytes.
			setTimeout(() => watching.viewer.ack(picture.seq), link.oneWayMs);
		}, Math.max(0, arrives - now));
		return true;
	};
	watching = await browser.host.watch(tab.tabId, { maxWidth: 1024, send, ended: () => undefined });
	await Bun.sleep(link.oneWayMs * 4 + 800);
	// A still page first: nothing may flow.
	const stillStart = { pictures, bytes };
	await Bun.sleep(3000);
	const still = { pictures: pictures - stillStart.pictures, bytes: bytes - stillStart.bytes };
	// Then scrolling at 60 wheel events a second of 40 px, as in the trial.
	ages.length = 0; pictures = 0; bytes = 0;
	const begun = performance.now();
	const timer = setInterval(() => { tiers.push(watching.viewer.pacer.tierIndex); }, 1000);
	let direction = 1;
	for (let second = 0; second < seconds; second++) {
		const end = performance.now() + 1000;
		let events = 0;
		while (performance.now() < end) { await scroll(40 * direction); events++; await Bun.sleep(Math.max(0, 16 - 1)); }
		if (second % 4 === 3) direction = -direction;
		void events;
	}
	clearInterval(timer);
	const elapsed = (performance.now() - begun) / 1000;
	const stats = watching.viewer.stats();
	console.log(JSON.stringify({
		link: link.name, mbit: link.mbit, roundTripMs: link.oneWayMs * 2,
		stillPictures: still.pictures, stillBytes: still.bytes,
		picturesPerSecond: +(pictures / elapsed).toFixed(1), mbitPerSecond: +(bytes * 8 / elapsed / 1e6).toFixed(2),
		avgKiB: pictures ? +(bytes / pictures / 1024).toFixed(1) : 0,
		pictureAgeMedianMs: Math.round(percentile(ages, 0.5)), pictureAgeP95Ms: Math.round(percentile(ages, 0.95)),
		tierPerSecond: tiers.join(""), finalQuality: STREAM_TIERS[watching.viewer.pacer.tierIndex]!.quality,
		ackThroughputMbit: +(stats.throughputBytesPerSecond * 8 / 1e6).toFixed(2), ackRoundTripMedianMs: stats.roundTripMedianMs,
	}));
	watching.stop();
	await Bun.sleep(300);
}

await browser.host.disconnect(true);
site.stop(true);
await rm(root, { recursive: true, force: true });
process.exit(0);
