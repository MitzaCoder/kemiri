import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { findBrowserExecutable, linuxBrowserAdvice } from "../agent-browser.ts";
import { childEnvironment } from "../child-environment.ts";
import { capped, download, limit } from "./download.ts";

const env = childEnvironment();
const binary = (name: string) => Bun.which(name, { PATH: env.PATH });
export const chromium = findBrowserExecutable();
export const pdfinfo = binary("pdfinfo");
export const pdftotext = binary("pdftotext");

async function run(command: string[], input?: Buffer) {
	const proc = Bun.spawn(command, { env, stdin: input ?? "ignore", stdout: "pipe", stderr: "ignore" });
	const stop = () => proc.kill("SIGKILL");
	process.once("exit", stop);
	try {
		const output = await capped(proc.stdout);
		if (await proc.exited) {
			if (command[0] === chromium && process.platform === "linux") throw Error(`${command[0]} failed. ${linuxBrowserAdvice}`);
			throw Error(`${command[0]} failed`);
		}
		return output.toString();
	} finally {
		process.off("exit", stop);
		if (proc.exitCode === null) stop();
	}
}

export async function pdf(body: Buffer, pages?: string) {
	if (!pdfinfo || !pdftotext) throw Error("PDF reading needs Poppler, which is not installed (pdfinfo and pdftotext were not found on PATH). Install poppler-utils (Linux) or `brew install poppler` (macOS). Other pages can be read without it.");
	const details = await run([pdfinfo, "-isodates", "-"], body);
	const fields = Object.fromEntries([...details.matchAll(/^([A-Za-z]+):[ \t]*(.*)$/gm)].map(([, key, value]) => [key, value]));
	const selection: string[] = [];
	if (pages !== undefined) {
		const [, first, last] = /^(\d+)-(\d+)$/.exec(pages) ?? [];
		if (!(+first >= 1 && +first <= +last && +last <= +fields.Pages)) throw Error("Invalid PDF page range");
		selection.push("-f", first, "-l", last);
	}
	const text = await run([pdftotext, "-layout", "-enc", "UTF-8", ...selection, "-", "-"], body);
	if (!text.trim()) throw Error("Empty or scanned PDF; no text layer");
	const dates = [fields.CreationDate && `created ${fields.CreationDate} (PDF info)`, fields.ModDate && `modified ${fields.ModDate} (PDF info)`];
	return { text, extraction_method: "pdftotext", title: fields.Title ?? "", page_date: dates.filter(Boolean).join(", ") || "unknown", pages };
}

// Serve only this document and same-origin assets through a disposable proxy. Never navigate Chrome to the live URL.
export async function replay(url: URL, html: string) {
	if (!chromium) throw Error("Chromium unavailable");
	const origin = `http://${crypto.randomUUID()}.invalid`;
	const page = origin + url.pathname + url.search;
	let remaining = limit;
	let pending = Promise.resolve();
	const proxy = createServer((req, res) => {
		const deny = () => res.writeHead(403).end();
		const target = req.url ?? "";
		if (req.method !== "GET" || !target.startsWith(origin + "/")) return deny();
		if (target === page) return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);
		if (![undefined, "script", "empty", "style"].includes(req.headers["sec-fetch-dest"] as string)) return deny();
		pending = pending.then(async () => {
			if (!remaining || !proxy.listening) throw Error();
			const asset = new URL(url.origin + target.slice(origin.length));
			if (asset.origin !== url.origin) throw Error();
			const { body, headers } = await download(asset.href, false, remaining, true);
			remaining -= body.length;
			res.writeHead(200, { "Content-Type": headers["content-type"] ?? "application/octet-stream" }).end(body);
		}).catch(() => { deny(); });
	});
	const profile = mkdtempSync(join(tmpdir(), "url-md-chrome-"));
	try {
		await new Promise<void>((resolve, reject) => proxy.once("error", reject).listen(0, "127.0.0.1", resolve));
		const address = proxy.address();
		if (!address || typeof address === "string") throw Error("Cannot start replay");
		const rendered = await run([chromium, "--headless=new", "--dump-dom", "--virtual-time-budget=8000",
			"--disable-background-networking", "--disable-extensions", "--disable-quic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
			"--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--proxy-bypass-list=<-loopback>",
			`--proxy-server=http://127.0.0.1:${address.port}`, `--user-data-dir=${profile}`, page]);
		return rendered.replaceAll(origin, () => url.origin);
	} finally {
		proxy.close();
		proxy.closeAllConnections();
		rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
	}
}
