import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compileModule } from 'svelte/compiler';
import { chromiumArguments } from './support/chromium';

type LibraryLiveResult = {
	initialPages: number;
	pagesAfterSmallPushes: number;
	trailsAfterSmallPushes: number;
	entriesAfterSmallPushes: string[];
	pagesAfterNewTaskPush: number;
	trailsAfterNewTaskPush: number;
	newTaskTitle: string | undefined;
	pagesAfterUnknownProjectPush: number;
	unknownProjectRequests: unknown[];
	unknownProjectName: string | undefined;
	inFlightReplayIds: string[];
	inFlightPages: number;
};

let directory: string;
let result: LibraryLiveResult;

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
	directory = await mkdtemp(join(tmpdir(), 'kemiri-artifact-library-live-'));
	const root = resolve(import.meta.dir, '..');
	const entry = join(directory, 'entry.ts');
	await Bun.write(entry, `
		import { artifactLibrary } from ${JSON.stringify(resolve(root, 'src/lib/artifact-library.svelte.ts'))};
		import { harness } from ${JSON.stringify(resolve(root, 'src/lib/harness.svelte.ts'))};

		const at = '2026-11-01T10:00:00Z';
		const mkArtifact = (id: string, overrides: Record<string, unknown> = {}) => ({
			id, projectId: 'p1', name: id + '.png', title: null, note: null, kind: 'image', mimeType: 'image/png',
			size: 10, durationSeconds: null, threadId: 'main', workerId: null, taskId: 'T1', sourcePath: '/tmp/' + id + '.png',
			createdAt: at, ...overrides,
		});

		let libraryCalls = 0;
		let trailCalls = 0;
		const unknownProjectRequests: unknown[] = [];
		let onArtifacts: ((event: unknown) => void) | undefined;
		let holdSecondPage: (() => void) | undefined;
		let pausePage2 = false;

		const pages = [
			{
				artifacts: [mkArtifact('a1', { createdAt: '2026-11-03T10:00:00Z' })],
				projects: [{ id: 'p1', name: 'Bakery', archived: false }],
				tasks: [{ id: 'T1', projectId: 'p1', title: 'Bake bread', status: 'done', archived: false, settledAt: at }],
				nextBefore: '2026-11-03T10:00:00Z',
			},
			{
				artifacts: [mkArtifact('a2', { createdAt: '2026-11-02T10:00:00Z' })],
				projects: [{ id: 'p1', name: 'Bakery', archived: false }],
				tasks: [{ id: 'T1', projectId: 'p1', title: 'Bake bread', status: 'done', archived: false, settledAt: at }],
				nextBefore: '2026-11-02T10:00:00Z',
			},
			{
				artifacts: [mkArtifact('a3', { createdAt: '2026-11-01T10:00:00Z' })],
				projects: [{ id: 'p1', name: 'Bakery', archived: false }],
				tasks: [{ id: 'T1', projectId: 'p1', title: 'Bake bread', status: 'done', archived: false, settledAt: at }],
				nextBefore: null,
			},
		];

		const backend = {
			id: 'b1', name: 'Local', ready: true,
			connection: { features: ['artifact-library'] },
			projects: [{ id: 'p1', name: 'Bakery', archived: false }],
			projectsLoaded: true,
			stop() {},
			client: {
				onArtifactsChanged: (fn: typeof onArtifacts) => { onArtifacts = fn; return () => { onArtifacts = undefined; }; },
				readArtifactLibrary: async (before?: string, options?: { projectIds?: string[]; limit?: number }) => {
					libraryCalls += 1;
					if (options?.projectIds?.includes('p-archived')) {
						unknownProjectRequests.push({ before, options });
						return {
							artifacts: [mkArtifact('a-arch', { projectId: 'p-archived', taskId: null, createdAt: '2026-11-05T10:00:00Z' })],
							projects: [{ id: 'p-archived', name: 'Old Shop', archived: true }],
							tasks: [],
							nextBefore: null,
						};
					}
					if (!before) return pages[0];
					if (before === pages[0].nextBefore) {
						if (pausePage2) {
							pausePage2 = false;
							await new Promise<void>(resolve => { holdSecondPage = resolve; });
						}
						return pages[1];
					}
					return pages[2];
				},
				readArtifactTrail: async (_projectId: string, id: string) => {
					trailCalls += 1;
					return {
						type: 'artifacts.trail', id: 'tr', artifact: mkArtifact(id, { taskId: 'T2' }),
						tasks: [{ id: 'T2', projectId: 'p1', title: 'Frost cupcakes', status: 'in_progress', archived: false, settledAt: null, decisions: [] }],
						comments: [],
					};
				},
			},
		};

		let open = $state(true);
		const stop = $effect.root(() => {
			artifactLibrary.connect(() => open);
		});
		harness.backends = [backend as never];
		await new Promise(r => setTimeout(r, 80));
		const initialPages = libraryCalls;

		// 1. Small pushes on known project & task (update, delete, add) must not re-page the library.
		onArtifacts?.({ type: 'artifacts.changed', projectId: 'p1', artifact: mkArtifact('a1', { tags: ['web'], createdAt: '2026-11-03T10:00:00Z' }), deleted: false });
		onArtifacts?.({ type: 'artifacts.changed', projectId: 'p1', artifact: mkArtifact('a2'), deleted: true });
		onArtifacts?.({ type: 'artifacts.changed', projectId: 'p1', artifact: mkArtifact('a4', { createdAt: '2026-11-04T10:00:00Z' }), deleted: false });
		await new Promise(r => setTimeout(r, 120));
		const pagesAfterSmallPushes = libraryCalls - initialPages;
		const trailsAfterSmallPushes = trailCalls;
		const entriesAfterSmallPushes = artifactLibrary.entries.map(entry => entry.artifact.id);

		// 2. Push for a brand-new task hydrates via a single trail read, without re-paging the library.
		onArtifacts?.({ type: 'artifacts.changed', projectId: 'p1', artifact: mkArtifact('a5', { taskId: 'T2', createdAt: '2026-11-04T12:00:00Z' }), deleted: false });
		await new Promise(r => setTimeout(r, 80));
		const pagesAfterNewTaskPush = libraryCalls - initialPages;
		const trailsAfterNewTaskPush = trailCalls;
		const newTaskTitle = artifactLibrary.entries.find(entry => entry.artifact.id === 'a5')?.task?.title;

		// 3. Push for an unknown archived project hydrates only that project with limit: 1.
		onArtifacts?.({ type: 'artifacts.changed', projectId: 'p-archived', artifact: mkArtifact('a-arch', { projectId: 'p-archived', taskId: null, createdAt: '2026-11-05T10:00:00Z' }), deleted: false });
		await new Promise(r => setTimeout(r, 80));
		const pagesAfterUnknownProjectPush = libraryCalls - initialPages;
		const unknownProjectName = artifactLibrary.entries.find(entry => entry.artifact.id === 'a-arch')?.project.name;

		// 4. An event arriving while initial pagination is in flight is replayed without restarting pagination.
		open = false;
		await new Promise(r => setTimeout(r, 40));
		const callsBeforeReload = libraryCalls;
		pausePage2 = true;
		open = true;
		await new Promise(r => setTimeout(r, 60));
		onArtifacts?.({ type: 'artifacts.changed', projectId: 'p1', artifact: mkArtifact('a-race', { createdAt: '2026-11-06T10:00:00Z' }), deleted: false });
		holdSecondPage?.();
		await new Promise(r => setTimeout(r, 120));
		const inFlightReplayIds = artifactLibrary.entries.map(entry => entry.artifact.id);
		const inFlightPages = libraryCalls - callsBeforeReload;

		stop();
		const res = {
			initialPages, pagesAfterSmallPushes, trailsAfterSmallPushes, entriesAfterSmallPushes,
			pagesAfterNewTaskPush, trailsAfterNewTaskPush, newTaskTitle,
			pagesAfterUnknownProjectPush, unknownProjectRequests, unknownProjectName,
			inFlightReplayIds, inFlightPages,
		};
		document.body.innerHTML = '<pre id="out">' + btoa(JSON.stringify(res)) + '</pre>';
	`);

	const transpiler = new Bun.Transpiler({ loader: 'ts' });
	const bundle = await Bun.build({
		entrypoints: [entry],
		target: 'browser',
		tsconfig: join(root, 'tsconfig.json'),
		plugins: [{
			name: 'artifact-library-live-test',
			setup(build) {
				build.onResolve({ filter: /\?inline$/ }, args => ({ path: args.path, namespace: 'inline-stub' }));
				build.onLoad({ filter: /.*/, namespace: 'inline-stub' }, () => ({ contents: 'export default "";', loader: 'js' }));
				build.onResolve({ filter: /^svelte(\/|$)/ }, args => ({ path: Bun.resolveSync(args.path, root) }));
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
	result = JSON.parse(Buffer.from(encoded, 'base64').toString()) as LibraryLiveResult;
}, 60_000);

afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

test('incremental artifact pushes apply without re-paging the full library', () => {
	expect(result.initialPages).toBe(3);
	expect(result.pagesAfterSmallPushes).toBe(0);
	expect(result.trailsAfterSmallPushes).toBe(0);
	expect(result.entriesAfterSmallPushes).toEqual(['a4', 'a1', 'a3']);
});

test('missing task or archived project metadata hydrates via a single targeted read', () => {
	expect(result.pagesAfterNewTaskPush).toBe(0);
	expect(result.trailsAfterNewTaskPush).toBe(1);
	expect(result.newTaskTitle).toBe('Frost cupcakes');

	expect(result.pagesAfterUnknownProjectPush).toBe(1);
	expect(result.unknownProjectRequests).toEqual([{ options: { projectIds: ['p-archived'], limit: 1 } }]);
	expect(result.unknownProjectName).toBe('Old Shop');
});

test('pushes arriving during initial pagination are replayed without restarting pagination', () => {
	expect(result.inFlightPages).toBe(3);
	expect(result.inFlightReplayIds).toEqual(['a-race', 'a1', 'a2', 'a3']);
});
