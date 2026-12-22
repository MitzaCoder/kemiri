import { expect, test } from "bun:test";
import { BrowserBlocks } from "../src/shared-browser-blocks.ts";
import type { Tab } from "../src/shared-browser-host.ts";

// Replay document events, not live third-party requests. CSS and text never reach BrowserBlocks.
const recaptcha = "https://www.google.com/recaptcha/anchor";
const origin = "https://example.test/";
function page() {
	const alerts: AbortSignal[] = [];
	const blocks = new BrowserBlocks((_, __, signal) => alerts.push(signal), () => {}, () => "UTC");
	const tab = { mainFrameId: "main", url: origin, abort: new AbortController(), refused: false } as Tab;
	function navigate(status = 200, headers = {}, url = origin) {
		blocks.response(tab, { type: "Document", frameId: "main", loaderId: url, response: { status, headers, url } });
		blocks.frame(tab, url, url);
	}
	function embed(url: string) {
		blocks.frame(tab, url); // intercepted request, including out-of-process frames
		blocks.response(tab, { type: "Document", frameId: "child", response: { url, status: 200, headers: {} } });
		blocks.frame(tab, url);
	}
	return { tab, alerts, blocks, navigate, embed };
}

for (const [kind, frame] of [
	["contact checkbox", recaptcha], ["hidden badge", recaptcha],
	["login widget", "https://challenges.cloudflare.com/check"], ["full-page frame", recaptcha],
	["plain challenge text on HTTP 200", ""], ["widget after button press", recaptcha],
	["image 403", ""], ["cookie dialog", ""],
] as const) test(`${kind}: snapshot remains available`, () => {
	const { tab, alerts, blocks, navigate, embed } = page();
	navigate();
	if (kind === "image 403") blocks.response(tab, { type: "Image", response: { status: 403, url: origin, headers: {} } });
	if (frame) embed(frame);
	expect(alerts).toHaveLength(0);
	expect(tab.block).toBeUndefined();
	expect(tab.refused).toBe(false);
	expect(Boolean(tab.verificationFrameSeen)).toBe(Boolean(frame));
	navigate(200, {}, origin + "next");
	expect(tab.verificationFrameSeen).toBeFalsy();
});

for (const status of [403, 200]) test(`main ${status} refusal or explicit check clears on a clean commit`, () => {
	const { tab, alerts, navigate } = page();
	navigate(status, status === 200 ? { "cf-mitigated": "challenge" } : {});
	expect(alerts).toHaveLength(1);
	expect(tab.block?.verification).toBe(status === 200);
	expect(tab.refused).toBe(true);
	navigate(200, {}, origin + "next");
	expect(alerts[0]?.aborted).toBe(true);
	expect(tab.block).toBeUndefined();
	expect(tab.refused).toBe(false);
});

test("refreshing the check or committing an error page does not re-alert or unlock", () => {
	const { tab, alerts, blocks, navigate } = page();
	for (let i = 0; i < 2; i++) navigate(200, { "cf-mitigated": "challenge" });
	blocks.frame(tab, "about:blank", "other");
	expect(alerts).toHaveLength(1);
	expect(alerts[0]?.aborted).toBe(false);
	expect(tab.block?.verification).toBe(true);
});
