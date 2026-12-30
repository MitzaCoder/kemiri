/**
 * Draws one HTML artifact in a disposable headless Chromium and returns its picture.
 *
 * The page is untrusted. Its scripts only run when the whole browser sits in a network namespace without any
 * connection, not even loopback. Where that is not possible the page is drawn without scripts.
 */
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import type { Readable, Writable } from "node:stream";
import { findBrowserExecutable } from "./agent-browser.ts";
import { childEnvironment } from "./child-environment.ts";

export const PAGE_PICTURE_WIDTH = 1200;
export const PAGE_PICTURE_HEIGHT = 675;
/** Launch, drawing and capture together. A page that never stops working is killed here. */
const SCRIPTED_DEADLINE_MS = 9000;
const STATIC_DEADLINE_MS = 8000;
/** How long an empty page may take to show its first text, image or drawing. */
const FIRST_CONTENT_MS = 3000;
/** Scripts often draw a "loading" text first, so their page must hold still for longer. */
const SCRIPTED_SETTLE_MS = 700;
const STATIC_SETTLE_MS = 120;
const STILL_CHECK_MS = 150;
const MAX_CAPTURES = 6;
export type PagePicture = {
	bytes: Uint8Array;
	/** One flat colour: nothing was drawn. */
	blank: boolean;
};

/** Every pixel has the same colour, give or take what the compression changes (up to 4 of 255 was seen). */
export async function isFlatPicture(picture: Uint8Array): Promise<boolean> {
	const png = Buffer.from(await new Bun.Image(picture).png().bytes());
	// Bun decodes to 8-bit RGB or RGBA without interlacing. Anything else is not judged.
	const channels = { 2: 3, 6: 4 }[png[25]!];
	if (!channels || png[24] !== 8 || png[28] !== 0) return false;
	const data: Buffer[] = [];
	for (let at = 8; at + 8 <= png.length; at += png.readUInt32BE(at) + 12) {
		if (png.toString("latin1", at + 4, at + 8) === "IDAT") data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
	}
	const rows = inflateSync(Buffer.concat(data));
	const stride = png.readUInt32BE(16) * channels;
	let above = new Uint8Array(stride);
	for (let start = 0; start + stride < rows.length; start += stride + 1) {
		const filter = rows[start]!;
		const row = rows.subarray(start + 1, start + 1 + stride);
		for (let i = 0; i < stride; i++) {
			const left = i < channels ? 0 : row[i - channels]!;
			const up = above[i]!;
			if (filter === 1) row[i]! += left;
			else if (filter === 2) row[i]! += up;
			else if (filter === 3) row[i]! += (left + up) >> 1;
			else if (filter === 4) {
				const corner = i < channels ? 0 : above[i - channels]!;
				const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
				row[i]! += a <= b && a <= c ? left : b <= c ? up : corner;
			}
			if (Math.abs(row[i]! - rows[1 + (i % channels)]!) > 8) return false;
		}
		above = row;
	}
	return true;
}

let isolation: Promise<string[] | undefined> | undefined;
/**
 * The command prefix that starts a program without any network, or undefined where this host cannot. The second
 * unshare returns to the real user without rights over the first namespace, so the browser cannot undo it.
 */
export function offlineCommand(): Promise<string[] | undefined> {
	return isolation ??= (async () => {
		if (process.platform !== "linux" || process.getuid?.() === 0) return undefined;
		const prefix = ["unshare", "--user", "--map-root-user", "--net", "--", "unshare", "--user",
			`--map-user=${process.getuid!()}`, `--map-group=${process.getgid!()}`, "--"];
		try {
			const child = Bun.spawn([...prefix, "cat", "/proc/self/net/dev", "/proc/self/net/route"], {
				env: childEnvironment(), stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 5000, killSignal: "SIGKILL",
			});
			const text = await new Response(child.stdout).text();
			const interfaces = [...text.matchAll(/^\s*([^\s:|]+):/gm)].map(match => match[1]);
			return await child.exited === 0 && interfaces.join() === "lo" ? prefix : undefined;
		} catch { return undefined; }
	})();
}

type Event = { method: string; params: any; sessionId?: string };

/** CDP over inherited pipes: there is no network-facing debugger or page server. */
export async function renderArtifactPage(html: string, scripts: boolean,
	deadlineMs = scripts ? SCRIPTED_DEADLINE_MS : STATIC_DEADLINE_MS): Promise<PagePicture> {
	const chromium = findBrowserExecutable();
	if (!chromium) throw new Error("No browser to draw with");
	const offline = await offlineCommand();
	if (scripts && !offline) throw new Error("This host cannot keep a scripted page offline");
	const profile = await mkdtemp(join(tmpdir(), "kemiri-thumbnail-"));
	// Keep only launch/locale settings from the audited child environment.
	const { PATH, LANG } = childEnvironment();
	const [command, ...args] = [...(offline ?? []), chromium,
		"--headless", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check",
		"--disable-background-networking", "--disable-component-update", "--disable-extensions", "--disable-sync",
		"--force-prefers-reduced-motion", "--hide-scrollbars", "--js-flags=--max-old-space-size=512",
		"--host-resolver-rules=MAP * ~NOTFOUND", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "about:blank"];
	const browser = spawn(command!, args, {
		cwd: profile, detached: true, windowsHide: true, stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
		env: { PATH, LANG, HOME: profile, XDG_CONFIG_HOME: profile, XDG_CACHE_HOME: profile },
	});
	const input = browser.stdio[3] as Writable;
	const output = browser.stdio[4] as Readable;
	let id = 0;
	let buffer = "";
	const pending = new Map<number, { resolve(value: any): void; reject(reason: Error): void }>();
	const listeners = new Set<(event: Event) => void>();
	let failure: Error | undefined;
	let failed!: (error: Error) => void;
	const failing = new Promise<never>((_, reject) => { failed = reject; });
	failing.catch(() => {});
	const fail = (error: Error) => {
		failure ??= error;
		failed(error);
		for (const request of pending.values()) request.reject(error);
		pending.clear();
	};
	const closed = new Promise<void>(resolve => {
		browser.on("close", () => { fail(new Error("Renderer closed")); resolve(); });
		browser.on("error", error => { fail(error); if (!browser.pid) resolve(); });
	});
	input.on("error", fail);
	output.on("error", fail);
	output.setEncoding("utf8").on("data", (chunk: string) => {
		buffer += chunk;
		for (let end = buffer.indexOf("\0"); end >= 0; end = buffer.indexOf("\0")) {
			const message = JSON.parse(buffer.slice(0, end));
			buffer = buffer.slice(end + 1);
			if (message.method) for (const listener of listeners) listener(message);
			const request = pending.get(message.id);
			if (!request) continue;
			pending.delete(message.id);
			if (message.error) request.reject(new Error(`Chromium refused ${message.error.message}`));
			else request.resolve(message.result);
		}
	});
	const send = (method: string, params: object = {}, sessionId?: string): Promise<any> => {
		const sent = new Promise((resolve, reject) => {
			if (failure) { reject(failure); return; }
			pending.set(++id, { resolve, reject });
			input.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
		});
		sent.catch(() => {}); // A command still open when the browser is killed has nobody waiting for it.
		return sent;
	};
	const pause = (ms: number) => Promise.race([Bun.sleep(ms), failing]);
	const timer = setTimeout(() => fail(new Error("Renderer deadline")), deadlineMs);
	try {
		const { targetId } = await send("Target.createTarget", { url: "about:blank" });
		const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
		const guard = (session: string) => [
			send("Page.enable", {}, session),
			send("Page.setLifecycleEventsEnabled", { enabled: true }, session),
			send("Network.enable", {}, session),
			send("Network.setBlockedURLs", { urls: ["*://*"] }, session),
			send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 }, session),
		];
		await Promise.all(guard(sessionId));
		if (!scripts) await send("Emulation.setScriptExecutionDisabled", { value: true }, sessionId);
		await send("Emulation.setDeviceMetricsOverride", { width: 800, height: PAGE_PICTURE_HEIGHT * 800 / PAGE_PICTURE_WIDTH, mobile: false, deviceScaleFactor: PAGE_PICTURE_WIDTH / 800 }, sessionId);
		const { frameTree } = await send("Page.getFrameTree", {}, sessionId);
		const outer = frameTree.frame.id;
		// Chromium gives the sandboxed frame its own process, which paints after the outer page has loaded. Its own
		// lifecycle events say when. They arrive on its own session, or on the outer one if a version keeps one process.
		let contentful!: () => void;
		let loaded!: () => void;
		const firstContent = new Promise<void>(resolve => { contentful = resolve; });
		const load = new Promise<void>(resolve => { loaded = resolve; });
		listeners.add(({ method, params, sessionId: from }) => {
			if (method === "Page.lifecycleEvent" && params.frameId !== outer) {
				if (params.name === "firstContentfulPaint") contentful();
				if (params.name === "load") loaded();
			}
			if (method === "Target.attachedToTarget" && from === sessionId) {
				// Anything but the frame, such as a worker, stays paused before its first statement.
				if (params.targetInfo.type !== "iframe") return;
				void guard(params.sessionId);
				void send("Runtime.runIfWaitingForDebugger", {}, params.sessionId);
			}
		});
		await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId);
		await send("Page.setDocumentContent", { frameId: outer, html: outerDocument(html, scripts) }, sessionId);
		await Promise.race([Promise.all([firstContent, load]), pause(FIRST_CONTENT_MS)]);
		await pause(scripts ? SCRIPTED_SETTLE_MS : STATIC_SETTLE_MS);
		const capture = async () => Buffer.from((await send("Page.captureScreenshot",
			{ format: "webp", quality: 78, fromSurface: true }, sessionId)).data, "base64");
		// Two equal pictures in a row mean the page has finished drawing. An animation that never ends stops at the limit.
		let bytes = await capture();
		for (let count = 1; count < MAX_CAPTURES; count++) {
			await pause(STILL_CHECK_MS);
			const next = await capture();
			const still = next.equals(bytes);
			bytes = next;
			if (still) break;
		}
		return { bytes, blank: await isFlatPicture(bytes).catch(() => false) };
	} finally {
		clearTimeout(timer);
		if (browser.pid) {
			try { if (process.platform === "win32") browser.kill(); else process.kill(-browser.pid, "SIGKILL"); }
			catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
		}
		await closed;
		await rm(profile, { recursive: true, force: true, maxRetries: 3 });
	}
}

/**
 * The frame inherits the outer policy, and `frame-src 'none'` also stops it from navigating itself elsewhere. Without
 * `allow-same-origin`, `allow-popups`, `allow-forms` or `allow-top-navigation` it has an opaque origin and stays put.
 */
function outerDocument(html: string, scripts: boolean): string {
	const csp = [
		"default-src 'none'", ...(scripts ? ["script-src 'unsafe-inline' 'unsafe-eval'", "webrtc 'block'"] : []),
		"style-src 'unsafe-inline'", "img-src data: blob:", "font-src data:", "connect-src 'none'", "worker-src 'none'",
		"frame-src 'none'", "object-src 'none'", "form-action 'none'", "base-uri 'none'",
	].join("; ");
	const meta = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">`;
	const escaped = `${meta}${html}`.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
	return `${meta}<style>body{margin:0}iframe{border:0;width:100vw;height:100vh;display:block}</style>` +
		`<iframe sandbox="${scripts ? "allow-scripts" : ""}" srcdoc="${escaped}"></iframe>`;
}
