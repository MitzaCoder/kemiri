import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { builtinSkillsDirectory } from "../src/builtin-skills.ts";
import { childEnvironment } from "../src/child-environment.ts";
import { article } from "../src/page-reader/article.ts";
import { download, publicAddress } from "../src/page-reader/download.ts";
import { decode, extract } from "../src/page-reader/extract.ts";
import { chromium, pdf, pdfinfo, pdftotext } from "../src/page-reader/local-tools.ts";
import { preview } from "../src/page-reader/preview.ts";

const html = `<html><head><title>Guide</title>
<script type="application/ld+json">{"@graph":[{"datePublished":"2024-03-02"}]}</script>
<meta property="article:modified_time" content="2025-02-01">
<meta property="article:published_time" content="2023-02-01"></head>
<body><article><h1>Instructions</h1><p>This is a sample paragraph for the local extraction test with enough detail to read.</p>
<pre><code>print(1)\nprint(2)</code></pre></article></body></html>`;
const root = mkdtempSync(join(tmpdir(), "reader-test-"));
const command = join(builtinSkillsDirectory(root), "url-to-markdown/kemiri-read-url");
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
	switch (new URL(request.url).pathname) {
		case "/redirect": return Response.redirect("/article");
		case "/credentials": return Response.redirect("https://user@example.org");
		case "/protected": return new Response(html, { headers: { "X-DataDome": "protected", "Content-Type": "text/html" } });
		case "/challenge": return new Response(html, { headers: { "cf-mitigated": "challenge" } });
		case "/blocked": return new Response(null, { status: 403 });
		case "/gzip": return new Response(gzipSync("x".repeat(1000)), { headers: { "Content-Encoding": "gzip" } });
		case "/md": if (request.headers.get("accept")?.startsWith("text/markdown,")) {
			return new Response("# Title\nMatch here\n" + "a".repeat(22000), { headers: { "Content-Type": "text/markdown" } });
		}
	}
	return new Response(html, { headers: { "Content-Type": "text/html", "Last-Modified": "Fri, 18 Dec 2026 04:09:45 GMT" } });
} });
const base = server.url.origin;
afterAll(() => { server.stop(true); rmSync(root, { force: true, recursive: true }); });

async function cli(...args: string[]) {
	const proc = Bun.spawn([command, ...args], { cwd: root, env: { ...childEnvironment(), TMPDIR: root }, stdout: "pipe", stderr: "pipe" });
	const [status, output, errors] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
	expect(status, errors).toBe(0);
	return output;
}

async function read(path: string, ...args: string[]) {
	const output = await cli("--allow-private", base + path, ...args);
	const [, header, body] = output.split(/^---\n/m, 3);
	const meta = Object.fromEntries([...header.matchAll(/^(\w+): (.+)$/gm)].map(([, key, value]) => [key, JSON.parse(value)]));
	expect(statSync(meta.full_text_file).mode & 0o777).toBe(0o600);
	return { meta, body };
}

test("materialized script runs offline outside the checkout and retains final provenance", async () => {
	expect(await cli("--doctor")).toContain("Defuddle");
	const { meta } = await read("/redirect");
	expect(meta).toMatchObject({ final_url: base + "/article", http_status: 200, extraction_method: "defuddle",
		page_date: "published 2024-03-02 (JSON-LD), modified 2025-02-01 (meta)", http_last_modified: "Fri, 18 Dec 2026 04:09:45 GMT" });
	expect(readFileSync(meta.full_text_file, "utf8")).toContain("print(1)\nprint(2)");
});

test("negotiates Markdown, saves private unique copies and resumes selected views", async () => {
	const { meta } = await read("/md");
	expect(meta.extraction_method).toBe("text/markdown");
	expect(String(meta.warnings)).toContain("--start 20000");
	const second = await read("/md", "--start", "20000");
	expect(second.meta.full_text_file).not.toBe(meta.full_text_file);
	expect(second.meta.shown).toContain("20000:22019");
	expect((await read("/md", "--find", "MATCH")).body).toContain("match L2");
	expect((await read("/md", "--outline")).body).toContain("L1 char 0: # Title");
	expect(preview("a🎲b", 1, 1, []).content).toStartWith("🎲\n");
	expect(preview("🎲\n# Heading\n```\n# Code\n```", 0, 0, [], undefined, true).content).toBe("L2 char 2: # Heading\n");
});

test("rejects unsafe URLs, redirects, oversized wire and decoded bodies", async () => {
	for (const ip of ["::1", "::ffff:127.0.0.1", "169.254.169.254", "10.2.3.4", "2002::1", "64:ff9b::1", "fe80::1"]) expect(publicAddress(ip)).toBeFalse();
	for (const url of [base, "http://127.1", "file:///etc", "https://x@localhost"]) await expect(download(url)).rejects.toThrow();
	await expect(download(base + "/credentials", true)).rejects.toThrow("credentials");
	await expect(download(base + "/blocked", true)).rejects.toThrow("HTTP 403");
	for (const path of ["/md", "/gzip"]) await expect(download(base + path, true, 100)).rejects.toThrow();
	expect((await download(base + "/gzip", true)).body.length).toBe(1000);
});

test("recognizes charsets, structured data and rejects XML doctypes", async () => {
	for (const [encoding, bytes, expected] of [["shift_jis", [144,224], "説"], ["windows-1252", [128], "€"]] as const) {
		const prefix = `<meta charset=${encoding}>`;
		expect(decode(Buffer.concat([Buffer.from(prefix), Buffer.from(bytes)]), "text/html", [])).toBe(prefix + expected);
	}
	expect(decode(Buffer.from([0, 0, 254, 255, 0, 0, 0, 65]), "text/plain", [])).toBe("A");
	const structured = (text: string, mime: string) => extract(Buffer.from(text), mime, server.url, "never", []);
	expect((await structured('{"key":1234567890123456789}', "application/problem+json")).text).toContain('\n  "key": 1234567890123456789');
	expect((await structured("<a><b/></a>", "application/rss+xml")).text).toContain("\n  ");
	await expect(structured("<!DOCTYPE a><a/>", "application/xml")).rejects.toThrow("doctype");
});

test("reads an ordinary page with DataDome protection", async () => {
	expect((await read("/protected")).body).toContain("sample paragraph");
});

test("a CAPTCHA script does not turn a loading shell into evidence", async () => {
	await expect(article('<p>Loading…</p><script src="g-recaptcha.js"></script>', server.url, "never", [])).rejects.toThrow("JS shell");
});

test("respects a challenge response even with status 200 and readable text", async () => {
	await expect(download(base + "/challenge", true)).rejects.toThrow("verification");
});

for (const [kind, markup, passage, observation] of [
	["contact form", '<form>Call our office at noon.<div class="g-recaptcha"></div></form><script></script>', "Call our office", "CAPTCHA"],
	["header login", '<header><form>Password<input type=password></form></header><article>Office hours: noon.</article>', "Office hours", "password field"],
	["cookie notice", '<p>Office hours: noon.</p><aside>Please accept cookies.</aside>', "Office hours", "cookie"],
	["subscription prompt", '<article>Office hours: noon.</article><p>Subscribe to continue reading</p>', "Office hours", "subscription"],
	["quoted error", '<p>Access denied means the key expired.</p>', "key expired", "access denied"],
	["CAPTCHA guide", '<p>How a CAPTCHA works.</p>', "works", "CAPTCHA"],
	["mixed notices", '<p>Just a moment ago we opened.</p><input type=password><script src="challenge-platform"></script>', "we opened", "password field"],
]) test(`keeps text and reports one observation for ${kind}`, async () => {
	const warnings: string[] = [];
	const page = await article(markup, server.url, "never", warnings);
	expect(page.text).toContain(passage);
	const notices = warnings.filter(line => line.startsWith("Page contains"));
	expect(notices).toHaveLength(1);
	expect(notices[0]).toContain(observation);
});

for (const markup of [
	'<form>Username: <input> Password: <input type=password><button>Log in</button></form>',
	'<div class="cf-turnstile"></div><script></script>',
	'<h1>Just a moment...</h1><p>Verify you are human.</p>',
	'<form><label>Email<input></label><label>Password<input type=password></label><button>Sign in</button></form>',
	'<h1>Consent required</h1><p>Accept all cookies to continue.</p><button>Accept</button>',
	'<p>Unlock this article</p><button>Subscribe</button>',
]) test(`refuses barrier alone: ${markup}`, async () => {
	await expect(article(markup, server.url, "never", [])).rejects.toThrow("shared browser");
});

test("reports gates and navigation shells instead of treating them as evidence", async () => {
	for (const text of ["CAPTCHA", "Sign in to continue", "Before you continue", "Subscribe to continue reading", "<script></script>", "<p>Sign up</p><p>Home and other links</p><script src='app.js'></script>"]) {
		await expect(article(text, server.url, "never", [])).rejects.toThrow("shared browser");
	}
});

test.if(!!chromium)("replays inline JavaScript in a disposable profile", async () => {
	const page = await article('<body><script>document.body.innerText="This text was inserted into the page by JavaScript."</script></body>', server.url, "auto", []);
	expect(page.rendered).toBeTrue();
	expect(page.text).toContain("inserted into the page");
});

test.if(!!pdfinfo && !!pdftotext)("reads PDF metadata and validates page ranges", async () => {
	const objects = ["/Type /Catalog /Pages 2 0 R", "/Type /Pages /Kids [3 0 R] /Count 1",
		"/Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >>",
		"/Length 40 >>\nstream\nBT /F1 14 Tf 50 100 Td (PDF fixture) Tj ET\nendstream", "/Type /Font /Subtype /Type1 /BaseFont /Helvetica", "/Title (Local) /CreationDate (D:20240302000000Z)"];
	let text = "%PDF-1.4\n", offsets = "0000000000 65535 f \n";
	objects.forEach((obj, i) => {
		offsets += `${String(text.length).padStart(10, "0")} 00000 n \n`;
		text += `${i+1} 0 obj << ${obj}${i === 3 ? "" : " >>"}\nendobj\n`;
	});
	const bytes = Buffer.from(`${text}xref\n0 7\n${offsets}trailer << /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${text.length}\n%%EOF\n`);
	const page = await pdf(bytes, "1-1");
	expect(page.text).toContain("PDF fixture");
	expect(page.page_date).toContain("2024-03-02");
	await expect(pdf(bytes, "1-2")).rejects.toThrow("range");
});
