import { afterAll, beforeAll, expect, test } from 'bun:test';
import { realpathSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compile, compileModule } from 'svelte/compiler';
import { chromiumArguments } from './support/chromium';

type ResizeResult = {
	roFires: number;
	qsaWarmDuringStreaming: number;
	rectDuringStreaming: number;
	pinnedToBottom: boolean;
	warmAddedDidNotScroll: boolean;
	codeFold: { streamingRows: number; previewRows: number; expandedRows: number; preservedPosition: boolean };
};

let directory: string;
let result: ResizeResult;

async function runChromiumLive(doc: string, profile: string, timeoutMs = 20_000): Promise<string> {
	const binary = process.env.CHROMIUM_BIN ?? Bun.which('chrome-headless-shell') ?? Bun.which('chromium');
	if (!binary) throw new Error('Chromium is required: set CHROMIUM_BIN or run scripts/setup-test-browser.sh');
	const noSandbox = process.getuid?.() === 0 || process.env.CHROMIUM_NO_SANDBOX === '1';
	const args = chromiumArguments(doc, profile, noSandbox);
	const headlessIdx = args.indexOf('--headless');
	if (headlessIdx >= 0) args[headlessIdx] = '--headless=new';
	const dumpIdx = args.indexOf('--dump-dom');
	if (dumpIdx >= 0) args.splice(dumpIdx, 1);
	args.splice(args.length - 1, 0, '--remote-debugging-port=0');
	const proc = Bun.spawn([binary, ...args], {
		stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', detached: true,
		env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent-test-session-bus' },
	});
	const killGroup = () => {
		try {
			if (process.platform === 'win32') proc.kill('SIGKILL');
			else process.kill(-proc.pid, 'SIGKILL');
		} catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
	};
	try {
		const reader = proc.stderr.getReader();
		let stderr = '';
		let wsUrl = '';
		const deadline = Date.now() + timeoutMs;
		while (!wsUrl && Date.now() < deadline) {
			const { value, done } = await reader.read();
			if (done) break;
			stderr += new TextDecoder().decode(value);
			const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
			if (match) wsUrl = match[1]!;
		}
		if (!wsUrl) throw new Error(`No DevTools URL: ${stderr.slice(-1000)}`);
		const port = new URL(wsUrl).port;
		let pageWs = '';
		while (!pageWs && Date.now() < deadline) {
			const targets = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json()) as { type: string; webSocketDebuggerUrl?: string }[];
			pageWs = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl)?.webSocketDebuggerUrl ?? '';
			if (!pageWs) await Bun.sleep(25);
		}
		const ws = new WebSocket(pageWs);
		await new Promise<void>((res, rej) => { ws.onopen = () => res(); ws.onerror = rej; });
		let id = 0;
		const call = (method: string, params: Record<string, unknown> = {}) => new Promise<Record<string, unknown>>((res, rej) => {
			const myId = ++id;
			const onMsg = (ev: MessageEvent) => {
				const data = JSON.parse(String(ev.data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string } };
				if (data.id !== myId) return;
				ws.removeEventListener('message', onMsg);
				if (data.error) rej(new Error(data.error.message));
				else res(data.result ?? {});
			};
			ws.addEventListener('message', onMsg);
			ws.send(JSON.stringify({ id: myId, method, params }));
		});
		while (Date.now() < deadline) {
			const res = await call('Runtime.evaluate', { expression: 'document.getElementById("out")?.textContent ?? ""', returnByValue: true });
			const val = (res.result as { value?: string } | undefined)?.value;
			if (val) { ws.close(); return val; }
			await Bun.sleep(40);
		}
		const err = await call('Runtime.evaluate', { expression: 'document.body.innerText', returnByValue: true });
		ws.close();
		throw new Error(`Timed out waiting for #out: ${JSON.stringify(err)}`);
	} finally {
		killGroup();
		await proc.exited;
	}
}

beforeAll(async () => {
	directory = await mkdtemp(join(tmpdir(), 'kemiri-tc-resize-'));
	const root = resolve(import.meta.dir, '..');
	const tcPath = resolve(root, 'src/lib/components/chat/TranscriptColumn.svelte');
	const foldPath = resolve(root, 'src/lib/components/markdown/FoldableCode.svelte');
	const entry = join(directory, 'entry.ts');
	await Bun.write(entry, `
		import { mount, flushSync } from 'svelte';
		import TranscriptColumn from ${JSON.stringify(tcPath)};
		import FoldableCode from ${JSON.stringify(foldPath)};

		let qsaWarmCalls = 0;
		let rectCalls = 0;
		const origQsa = Element.prototype.querySelectorAll;
		Element.prototype.querySelectorAll = function(selector: string) {
			if (selector.includes('data-cache-warm')) qsaWarmCalls += 1;
			return origQsa.call(this, selector);
		};
		const origRect = Element.prototype.getBoundingClientRect;
		Element.prototype.getBoundingClientRect = function() {
			rectCalls += 1;
			return origRect.call(this);
		};

		const style = document.createElement('style');
		style.textContent = '.relative{position:relative}.absolute{position:absolute}.inset-0{inset:0}.flex{display:flex}.flex-col{flex-direction:column}.flex-1{flex:1}.min-h-0{min-height:0}.min-h-full{min-height:100%}.overflow-y-auto{overflow-y:auto}.gap-6{gap:24px}.fold-test pre{font:13px/20px monospace;white-space:pre-wrap}';
		document.head.appendChild(style);
		const container = document.createElement('div');
		container.style.cssText = 'position:relative;width:720px;height:400px;display:flex;flex-direction:column;';
		document.body.appendChild(container);

		const initialItems: unknown[] = [];
		for (let i = 0; i < 12; i += 1) {
			initialItems.push({ kind: 'user', key: 'u-' + i, text: 'Question ' + i });
			initialItems.push({ kind: 'turn', key: 't-' + i, parts: [{ type: 'text', key: 'p-' + i, text: 'Answer ' + i }], streaming: false });
			if (i % 4 === 0) {
				initialItems.push({
					kind: 'cacheWarm',
					key: 'cw-' + i,
					stretch: { id: 'cw-' + i, anchorEntryId: i + 1, startedAt: 1, lastAt: 2, refreshes: 2, attempts: 2, cachedTokens: 1000, cost: 0.01 },
				});
			}
		}

		let items = $state(initialItems);
		mount(TranscriptColumn, {
			target: container,
			props: {
				get items() { return items as never; },
				canLoadEarlier: true,
				running: true,
				onLoadEarlier: () => {},
			},
		});

		const scroller = container.querySelector('[data-navigation-scroll="transcript"]') as HTMLElement;
		const contentEl = scroller.firstElementChild as HTMLElement;
		const growth = document.createElement('div');
		contentEl.appendChild(growth);

		// Let initial ResizeObserver observation complete.
		for (let i = 0; i < 3; i += 1) await new Promise(r => requestAnimationFrame(r));
		qsaWarmCalls = 0;
		rectCalls = 0;

		let roFires = 0;
		const roProbe = new ResizeObserver(() => { roFires += 1; });
		roProbe.observe(contentEl);
		for (let step = 1; step <= 35; step += 1) {
			const line = document.createElement('div');
			line.style.height = '24px';
			line.textContent = 'Streamed line ' + step;
			growth.appendChild(line);
			await new Promise(r => requestAnimationFrame(r));
		}
		roProbe.disconnect();
		const qsaWarmDuringStreaming = qsaWarmCalls;
		const rectDuringStreaming = rectCalls;
		const pinnedToBottom = Math.abs(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight) < 3;

		// Now add a new cacheWarm item: onlyWarmChanged should prevent force-scrolling the viewport.
		const scrollTopBeforeWarm = scroller.scrollTop;
		items = [
			...items,
			{
				kind: 'cacheWarm',
				key: 'cw-new',
				stretch: { id: 'cw-new', anchorEntryId: 99, startedAt: 3, lastAt: 4, refreshes: 1, attempts: 1, cachedTokens: 1000, cost: 0.01 },
			},
		];
		flushSync();
		for (let i = 0; i < 3; i += 1) await new Promise(r => requestAnimationFrame(r));
		const warmAddedDidNotScroll = scroller.scrollTop === scrollTopBeforeWarm;

		const foldHost = growth.appendChild(document.createElement('div'));
		foldHost.className = 'fold-test';
		const foldProps = $state({ text: Array.from({ length: 10 }, (_, i) => 'example-' + i).join('\\n'), wrapped: true, canFold: false });
		mount(FoldableCode, { target: foldHost, props: foldProps });
		flushSync();
		const code = foldHost.querySelector('code')!;
		for (let i = 0; i < 3; i += 1) await new Promise(r => requestAnimationFrame(r));
		const streamingRows = code.clientHeight / 20;
		flushSync(() => { foldProps.canFold = true; });
		for (let i = 0; i < 3; i += 1) await new Promise(r => requestAnimationFrame(r));
		const previewRows = code.clientHeight / 20;
		const scrollTopBeforeOpen = scroller.scrollTop;
		foldHost.querySelector('button')!.click();
		for (let i = 0; i < 3; i += 1) await new Promise(r => requestAnimationFrame(r));
		const codeFold = { streamingRows, previewRows, expandedRows: code.clientHeight / 20, preservedPosition: scroller.scrollTop === scrollTopBeforeOpen };

		const res = { roFires, qsaWarmDuringStreaming, rectDuringStreaming, pinnedToBottom, warmAddedDidNotScroll, codeFold };
		document.body.innerHTML = '<pre id="out">' + btoa(JSON.stringify(res)) + '</pre>';
	`);

	const stubComponent = `export default function Stub() {} export const buttonVariants = () => '';`;
	const transpiler = new Bun.Transpiler({ loader: 'ts' });
	const bundle = await Bun.build({
		entrypoints: [entry],
		target: 'browser',
		tsconfig: join(root, 'tsconfig.json'),
		plugins: [{
			name: 'tc-resize-test',
			setup(build) {
				build.onResolve({ filter: /^svelte(\/|$)/ }, args => ({
					path: args.path === 'svelte' ? realpathSync(resolve(root, 'node_modules/svelte/src/index-client.js')) : Bun.resolveSync(args.path, root),
				}));
				build.onLoad({ filter: /\.svelte$/ }, async ({ path: filename }) => {
					if (filename === tcPath || filename === foldPath) {
						return { contents: compile(await Bun.file(filename).text(), { filename, generate: 'client', css: 'injected' }).js.code, loader: 'js' };
					}
					return { contents: stubComponent, loader: 'js' };
				});
				build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path: filename }) => ({
					contents: compileModule(transpiler.transformSync(await Bun.file(filename).text()), { filename, generate: 'client' }).js.code,
					loader: 'js',
				}));
				build.onLoad({ filter: /entry\.ts$/ }, async ({ path: filename }) => ({
					contents: compileModule(transpiler.transformSync(await Bun.file(filename).text()), { filename: filename.replace(/\.ts$/, '.svelte.ts'), generate: 'client' }).js.code,
					loader: 'js',
				}));
			},
		}],
	});
	if (!bundle.success) throw new Error(bundle.logs.join('\n'));
	const html = join(directory, 'index.html');
	await Bun.write(html, `<body><script>addEventListener('error', e => document.body.appendChild(document.createElement('output')).textContent = e.message);</script><script type="module">${(await bundle.outputs[0]!.text()).replaceAll('</script', '<\\/script')}</script></body>`);
	const encoded = await runChromiumLive(html, join(directory, 'profile'));
	result = JSON.parse(Buffer.from(encoded, 'base64').toString()) as ResizeResult;
}, 60_000);

afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

test('TranscriptColumn avoids per-frame DOM queries and getBoundingClientRect while streaming, while preserving cache-warm suppression', () => {
	expect(result.roFires).toBeGreaterThanOrEqual(20);
	expect(result.qsaWarmDuringStreaming).toBe(0);
	expect(result.rectDuringStreaming).toBe(0);
	expect(result.pinnedToBottom).toBe(true);
	expect(result.warmAddedDidNotScroll).toBe(true);
});

test('closed wrapped code folds to four visual rows and Show all preserves the transcript position', () => {
	expect(result.codeFold).toEqual({ streamingRows: 10, previewRows: 4, expandedRows: 10, preservedPosition: true });
});
