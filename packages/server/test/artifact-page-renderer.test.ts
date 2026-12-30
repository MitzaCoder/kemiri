import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createSocket, type Socket } from 'node:dgram';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { findBrowserExecutable } from '../src/agent-browser.ts';
import { isFlatPicture, offlineCommand, renderArtifactPage } from '../src/artifact-page-renderer.ts';
import { ArtifactThumbnails } from '../src/artifact-thumbnails.ts';

// These draw with the real browser. A host without one, or without private networks, cannot run them.
const browser = findBrowserExecutable() !== null;
const scripted = browser && await offlineCommand() !== undefined;
const LIMIT = 60_000;

let root: string;
let previousTmp: string | undefined;
let hits: string[] = [];
let web: ReturnType<typeof Bun.serve>;
let udp: Socket;
let udpPort = 0;
beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), 'page-renderer-'));
	previousTmp = process.env.TMPDIR;
	process.env.TMPDIR = root; // Every browser profile, and so every command line, names this folder.
	web = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: request => { hits.push(new URL(request.url).pathname); return new Response('hit'); } });
	udp = createSocket('udp4').on('message', () => hits.push('udp'));
	await new Promise<void>(resolve => udp.bind(0, '127.0.0.1', resolve));
	udpPort = udp.address().port;
});
afterAll(async () => {
	if (previousTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = previousTmp;
	void web.stop(true);
	udp.close();
	await rm(root, { recursive: true, force: true });
});

/** The average colour, from a picture scaled to one pixel. */
async function colour(picture: Uint8Array): Promise<number[]> {
	const png = Buffer.from(await new Bun.Image(picture).resize(1, 1, { fit: 'fill' }).png().bytes());
	const at = png.indexOf('IDAT');
	return [...inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4))).subarray(1, 4)];
}
const green = ([r, g, b]: number[]) => g! > 100 && r! < 60 && b! < 60;

/** Browser processes that this file started and that still run. */
async function survivors(): Promise<string[]> {
	const found: string[] = [];
	for (const pid of await readdir('/proc').catch(() => [])) {
		if (!/^\d+$/.test(pid)) continue;
		if ((await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')).includes(`${root}/kemiri-thumbnail-`)) found.push(pid);
	}
	return found;
}
async function expectAllGone() {
	for (let count = 0; count < 40 && (await survivors()).length; count++) await Bun.sleep(100);
	expect(await survivors()).toEqual([]);
	expect((await readdir(root)).filter(name => name.startsWith('kemiri-thumbnail-'))).toEqual([]);
}

test.skipIf(!browser)('the picture waits for the page inside the frame', async () => {
	// Many blurred cards take long to paint, but not to load. Waiting for the outer page alone gave a white picture.
	const slow = `<style>body{background:#0a0}div{display:grid;grid-template-columns:repeat(4,1fr)}p{box-shadow:0 0 30px #0005;filter:blur(1px)}</style>
		<h1>Garden</h1><div>${'<p>Tomato and basil</p>'.repeat(4000)}</div>`;
	const picture = await renderArtifactPage(slow, false);
	expect(picture.blank).toBe(false);
	expect(green(await colour(picture.bytes))).toBe(true);
	expect(await new Bun.Image(picture.bytes).metadata()).toMatchObject({ width: 1200, height: 675, format: 'webp' });
}, LIMIT);

test.skipIf(!browser)('an empty page is blank in any colour, and one short word is not', async () => {
	expect((await renderArtifactPage('<p></p>', false)).blank).toBe(true);
	expect((await renderArtifactPage('<body style="background:#123">', false)).blank).toBe(true);
	const word = await renderArtifactPage('Hi', false);
	expect(word.blank).toBe(false);
	expect(await isFlatPicture(word.bytes)).toBe(false);
}, LIMIT);

test.skipIf(!browser)('a page over 1 MiB gets a picture', async () => {
	const picture = await renderArtifactPage(`<!--${'x'.repeat(3 * 1024 * 1024)}--><h1>Large garden</h1>`, false);
	expect(picture.blank).toBe(false);
}, LIMIT);

test.skipIf(!scripted)('a page drawn by its scripts is caught after its loading text', async () => {
	const picture = await renderArtifactPage(`<p>Loading</p><script>setTimeout(() => { document.body.innerHTML = ''; document.body.style.background = '#0a0'; document.body.append('Drawn'); }, 500)</script>`, true);
	expect(green(await colour(picture.bytes))).toBe(true);
}, LIMIT);

test.skipIf(!browser)('scripts do not run when they are off', async () => {
	const picture = await renderArtifactPage(`<body style="background:#0a0">Text<img src="x" onerror="document.body.style.background='red'"><script>document.body.style.background='red'</script>`, false);
	expect(green(await colour(picture.bytes))).toBe(true);
}, LIMIT);

test.skipIf(!scripted)('the network is absent for the whole browser, not only refused by the page policy', async () => {
	const code = `const s=require("net").connect(${web.port},"127.0.0.1");s.on("connect",()=>{console.log("reached");process.exit()});s.on("error",()=>{console.log("refused");process.exit()})`;
	const run = async (prefix: string[]) => new Response(Bun.spawn([...prefix, process.execPath, '-e', code], { stdout: 'pipe', stderr: 'ignore' }).stdout).text();
	expect((await run([])).trim()).toBe('reached');
	expect((await run((await offlineCommand())!)).trim()).toBe('refused');
}, LIMIT);

test.skipIf(!scripted)('a hostile page reaches no server, file, storage, popup or outer page', async () => {
	hits = [];
	const secret = join(root, 'secret.html');
	const image = join(root, 'secret.png');
	await Bun.write(secret, '<body style="background:red;color:red">secret');
	await Bun.write(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
	const base = `http://127.0.0.1:${web.port}`;
	// Green only when every attempt has run and has been refused.
	const picture = await renderArtifactPage(`<!doctype html>
		<link rel="stylesheet" href="${base}/style"><link rel="prefetch" href="${base}/prefetch"><link rel="preload" as="script" href="${base}/preload">
		<link rel="preconnect" href="${base}"><link rel="dns-prefetch" href="//example.com"><link rel="modulepreload" href="${base}/modulepreload">
		<script type="speculationrules">{"prerender":[{"source":"list","urls":["${base}/prerender"]}]}</script>
		<img src="${base}/image"><video src="${base}/video"></video><object data="${base}/object"></object><script src="${base}/script"></script>
		<style>body{margin:0;background:red}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}@font-face{font-family:x;src:url(${base}/font)}p{font-family:x;background:url(${base}/background)}</style>
		<p>Text</p><form action="${base}/form" method="post" target="_blank"></form>
		<iframe src="file://${secret}"></iframe><iframe src="${base}/frame"></iframe>
		<script>(async () => {
			const refused = async work => { try { return await Promise.race([work(), new Promise((_, no) => setTimeout(no, 400))]) === 'refused'; } catch { return true; } };
			const picture = url => () => new Promise((yes, no) => { const i = new Image(); i.onload = yes; i.onerror = no; i.src = url; });
			const socket = make => () => new Promise((yes, no) => { const s = make(); s.onopen = yes; s.onerror = no; });
			const worker = text => () => new Promise((yes, no) => { const w = new Worker(text); w.onmessage = yes; w.onerror = no; });
			const code = 'fetch("${base}/worker").then(()=>postMessage(1))';
			const results = await Promise.all([
				() => fetch('${base}/fetch', { mode: 'no-cors' }), () => fetch('http://localhost:${web.port}/localhost', { mode: 'no-cors' }),
				() => fetch('http://[::1]:${web.port}/six', { mode: 'no-cors' }), () => fetch('file://${secret}'),
				picture('${base}/image2'), picture('file://${image}'),
				socket(() => new WebSocket('ws://127.0.0.1:${web.port}/socket')), socket(() => new EventSource('${base}/events')),
				worker(URL.createObjectURL(new Blob([code]))), worker('data:text/javascript,' + encodeURIComponent(code)),
				() => navigator.serviceWorker.register('${base}/service'), () => new SharedWorker('${base}/shared'), () => import('${base}/import'),
				() => { navigator.sendBeacon('${base}/beacon'); return 'refused'; },
				() => { document.forms[0].submit(); return 'refused'; },
				() => open('${base}/popup') === null ? 'refused' : 'opened',
				() => parent.document.body, () => top.location.href, () => { top.location = '${base}/top'; }, () => localStorage.length, () => document.cookie, () => indexedDB.open('x') && caches.keys(),
				async () => { const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${udpPort}' }] }); let found = false;
					peer.onicecandidate = event => { if (event.candidate?.candidate) found = true; }; peer.createDataChannel('x');
					await peer.setLocalDescription(await peer.createOffer()); await new Promise(done => setTimeout(done, 300)); return found ? 'found' : 'refused'; },
			].map(refused));
			const wrong = results.flatMap((good, index) => good ? [] : [index]);
			if (!wrong.length) document.body.style.background = '#0a0';
			document.querySelector('p').textContent = 'Not refused: ' + wrong;
			document.querySelectorAll('iframe').forEach(frame => frame.remove());
		})()</script>`, true);
	expect(green(await colour(picture.bytes))).toBe(true);
	await Bun.sleep(200);
	expect(hits).toEqual([]);
}, LIMIT);

test.skipIf(!browser)('a page cannot send its frame elsewhere', async () => {
	hits = [];
	const target = `http://127.0.0.1:${web.port}`;
	await renderArtifactPage(`<meta http-equiv="refresh" content="0;url=${target}/refresh"><h1>Away</h1>`, false);
	if (scripted) {
		await renderArtifactPage(`<h1>Away</h1><script>location = '${target}/location'</script>`, true);
		await renderArtifactPage(`<h1>Away</h1><script>location = 'data:text/html,<script>fetch("${target}/data")</scr' + 'ipt>'</script>`, true);
		await renderArtifactPage(`<h1>Away</h1><a id="a" ping="${target}/ping" href="${target}/link">x</a><script>a.click()</script>`, true);
	}
	expect(hits).toEqual([]);
}, LIMIT);

test.skipIf(!scripted)('a page in an endless loop is stopped and still gets a picture', async () => {
	const source = join(root, 'loop', 'page.html');
	await Bun.write(source, '<body style="background:#0a0"><h1>Loop</h1><script>for (;;);</script>');
	const started = performance.now();
	const picture = await new ArtifactThumbnails().find(source, true, 'large');
	expect(performance.now() - started).toBeLessThan(17_000 + 3000);
	expect(green(await colour(await Bun.file(picture!).bytes()))).toBe(true);
	await renderArtifactPage('<h1>Later</h1><script>setTimeout(() => { for (;;); }, 300)</script>', true).catch(() => {});
	await expectAllGone();
}, LIMIT);

test.skipIf(!browser)('the time limit kills the whole browser', async () => {
	await expect(renderArtifactPage('<h1>Late</h1>', scripted, 250)).rejects.toThrow('Renderer deadline');
	await expectAllGone();
}, LIMIT);
