import { expect, test } from "bun:test";
import { documentBlock, retryDeadline, verificationUrl } from "../src/shared-browser-blocks.ts";

const now = Date.UTC(2030, 0, 1);

test("only explicit verification markers change an ordinary document into a challenge", () => {
	for (const status of [200, 202, 405, 407]) expect(documentBlock("example.test", status, {}, now).block).toBeUndefined();
	for (const [header, value] of [["CF-Mitigated", "challenge"], ["x-amzn-waf-action", "CAPTCHA"], ["x-amzn-waf-action", "challenge"], ["x-dd-b", "secret"], ["X-DataDome", "secret"]] as const) {
		const { block } = documentBlock("example.test", 403, { [header]: value, "Set-Cookie": "secret" }, now);
		expect(block).toEqual({ host: "example.test", verification: true, step: "Human verification required (HTTP 403)" });
	}
	for (const status of [401, 403, 429, 451, 503]) {
		expect(documentBlock("example.test", status, {}, now).block).toMatchObject({ verification: false, step: expect.stringContaining(`HTTP ${status}`) });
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
			const result = documentBlock("example.test", status, { "Retry-After": value }, now);
			expect(result.until).toBe(until);
			expect(result.block?.step).toContain("2:01:30");
		}
	}
	expect(documentBlock("example.test", 403, { "retry-after": "90" }, now).until).toBeUndefined();
	for (const value of ["", "0", "-1", "0.1", "never", new Date(now - 1000).toUTCString()]) expect(retryDeadline(value, now)).toBeUndefined();
});
