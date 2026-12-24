import { expect, test } from "bun:test";
import { documentBlock, retryDeadline, verificationUrl } from "../src/shared-browser-blocks.ts";
import { createSetup, TestClient } from "./support.ts";

const now = Date.UTC(2030, 0, 1);

test("only explicit verification markers change an ordinary document into a challenge", () => {
	for (const status of [200, 202, 405, 407]) expect(documentBlock("example.test", status, {}, now, "UTC").block).toBeUndefined();
	expect(documentBlock("example.test", 200, { "X-DataDome": "protected" }, now, "UTC").block).toBeUndefined();
	for (const [header, value] of [["CF-Mitigated", "challenge"], ["x-amzn-waf-action", "CAPTCHA"], ["x-amzn-waf-action", "challenge"], ["x-dd-b", "secret"]] as const) {
		const { block } = documentBlock("example.test", 403, { [header]: value, "Set-Cookie": "secret" }, now, "UTC");
		expect(block).toEqual({ host: "example.test", verification: true, step: "Human verification required (HTTP 403)" });
	}
	for (const status of [401, 403, 429, 451, 503]) {
		expect(documentBlock("example.test", status, {}, now, "UTC").block).toMatchObject({ verification: false, step: expect.stringContaining(`HTTP ${status}`) });
	}
});

test("frame checks match host boundaries and paths, not page words or query strings", () => {
	expect(verificationUrl("https://www.google.com/sorry/index", false)).toBe(true);
	for (const path of ["google.com/recaptcha/anchor", "challenges.cloudflare.com", "newassets.hcaptcha.com", "geo.captcha-delivery.com", "client.arkoselabs.com", "captcha.px-cdn.net"]) {
		expect(verificationUrl(`https://${path}`, true)).toBe(true);
		expect(verificationUrl(`https://${path}`, false)).toBe(false);
	}
	for (const path of ["fakehcaptcha.com", "google.com/search?q=/recaptcha", "challenges.cloudflare.com.example.test"]) {
		expect(verificationUrl(`https://${path}`, true)).toBe(false);
	}
});

test("Retry-After accepts seconds and HTTP dates only for rate limits and unavailability", () => {
	const until = now + 90_000;
	for (const status of [429, 503]) {
		for (const value of ["90", new Date(until).toUTCString()]) {
			const result = documentBlock("example.test", status, { "Retry-After": value }, now, "UTC");
			expect(result.until).toBe(until);
			expect(result.block?.step).toContain("0:01:30 UTC");
		}
	}
	expect(documentBlock("example.test", 403, { "retry-after": "90" }, now, "UTC").until).toBeUndefined();
	for (const value of ["", "0", "-1", "0.1", "never", new Date(now - 1000).toUTCString()]) expect(retryDeadline(value, now)).toBeUndefined();
});

test("wait times are written in the reader's zone, else the backend's", async () => {
	const setup = await createSetup({ timezone: "UTC", sharedBrowser: {} });
	const blocks = setup.server.sharedBrowser!.host.blocks;
	blocks.recordResponse("example.test", 429, { "retry-after": "3600" });
	// Nobody has said where they are: the backend's own clock, here UTC.
	expect(blocks.cooldown("example.test")).toMatch(/until \d\d\/\d\d\/\d{4}, \d{1,2}:\d\d:\d\d UTC \(Retry-After\)/);
	const client = await TestClient.open(setup.server);
	await client.request({ type: "hello", protocolVersion: 1, client: { name: "test", version: "0", timezone: "Asia/Tokyo" } });
	expect(blocks.cooldown("example.test")).toContain("GMT+9 (Retry-After)");
	expect(blocks.recordResponse("other.example.test", 429, { "retry-after": "60" })?.step).toMatch(/Wait until .* GMT\+9$/);
	client.close();
});

test("an HTTP date reads as the same instant in the zone asked for", () => {
	const headers = { "retry-after": new Date(now + 90_000).toUTCString() };
	expect(documentBlock("example.test", 503, headers, now, "America/New_York").block?.step)
		.toBe("Site unavailable (HTTP 503). Wait until 31/12/2029, 19:01:30 GMT-5");
	expect(documentBlock("example.test", 503, headers, now, "UTC").block?.step)
		.toBe("Site unavailable (HTTP 503). Wait until 01/01/2030, 0:01:30 UTC");
});
