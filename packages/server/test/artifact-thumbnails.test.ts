import { expect, test, spyOn } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HARNESS_FEATURES, LEGACY_HARNESS_FEATURES } from '@kemiri/protocol';
import { ArtifactThumbnails } from '../src/artifact-thumbnails.ts';
import { ArtifactStore, ArtifactUrlSigner, serveArtifact } from '../src/artifacts.ts';

const webp = await new Bun.Image(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')).webp().bytes();
const renderer = (render: (html: string, scripts: boolean) => Promise<boolean>, scripts = true) => ({
	render: async (html: string, scripted: boolean) => ({ bytes: webp, blank: await render(html, scripted) }),
	scriptsAllowed: async () => scripts,
});

test('clients only request previews from a backend advertising support', () => {
	expect(HARNESS_FEATURES).toContain('artifact-thumbnails');
	expect(LEGACY_HARNESS_FEATURES).not.toContain('artifact-thumbnails');
});

test('thumbnails deduplicate and cache each immutable version on disk', async () => {
	const root = await mkdtemp(join(tmpdir(), 'artifact-thumbnails-'));
	try {
		const versions = [join(root, 'first', 'page.html'), join(root, 'second', 'page.html')];
		await Promise.all(versions.map((file, index) => Bun.write(file, `<h1>Page ${index + 1}</h1>`)));
		const calls: string[] = [];
		const render = renderer(async html => { calls.push(html); return false; });
		const thumbnails = new ArtifactThumbnails(render);
		expect(await thumbnails.find(versions[0]!, false)).toBeUndefined();
		const [first, duplicate, second] = await Promise.all([
			thumbnails.find(versions[0]!, true), thumbnails.find(versions[0]!, true), thumbnails.find(versions[1]!, true),
		]);
		expect(first).toBe(duplicate);
		expect(second).not.toBe(first);
		expect((await new Bun.Image(Bun.file(first!)).metadata()).width).toBe(480);
		const largePicture = await thumbnails.find(versions[0]!, false, 'large');
		expect(new Uint8Array(await Bun.file(largePicture!).arrayBuffer())).toEqual(new Uint8Array(webp));
		expect(await new ArtifactThumbnails(render).find(versions[0]!, true)).toBe(first);
		// Both requests look at the disk first, so either page can be drawn first.
		expect(calls.toSorted()).toEqual(['<h1>Page 1</h1>', '<h1>Page 2</h1>']);
		const large = join(root, 'large.html');
		await Bun.write(large, ' '.repeat(32 * 1024 * 1024 + 1));
		expect(await thumbnails.find(large, true)).toBeUndefined();
		expect(calls).toHaveLength(2);
	} finally { await rm(root, { recursive: true, force: true }); }
});

test('a preview needs the original artifact token and never serves HTML as an image', async () => {
	const root = await mkdtemp(join(tmpdir(), 'artifact-thumbnail-http-'));
	try {
		const sourcePath = join(root, 'page.html');
		await Bun.write(sourcePath, '<h1>A garden</h1>');
		const store = new ArtifactStore({ dataDir: root });
		const artifact = await store.save({ sourcePath, projectId: 'p', taskId: null, threadId: 'main', workerId: null });
		const fake = new ArtifactThumbnails(renderer(async () => false));
		const find = spyOn(store.thumbnails, 'find').mockImplementation((...params) => fake.find(...params));
		const signer = new ArtifactUrlSigner({ secret: Buffer.alloc(32, 1) });
		const opts = { store, signer, allowedOrigins: [] };
		const target = `https://example.test${signer.sign('p', `${artifact.id}~1`, 'inline').path}`;
		const invalid = await serveArtifact(new Request(`${target}&preview=1&ignored=value`.replace(/token=[^&]+/, 'token=invalid')), opts);
		expect(invalid?.status).toBe(403);
		expect(find).not.toHaveBeenCalled();
		expect((await serveArtifact(new Request(`${target}&preview=1`, { method: 'HEAD' }), opts))?.status).toBe(404);
		const preview = await serveArtifact(new Request(`${target}&preview=1`), opts);
		expect(preview?.headers.get('content-type')).toBe('image/webp');
		const small = await preview!.arrayBuffer();
		const large = await serveArtifact(new Request(`${target}&preview=large`), opts);
		expect(large?.headers.get('content-type')).toBe('image/webp');
		expect(new Uint8Array(await large!.arrayBuffer())).toEqual(new Uint8Array(webp));
		expect(small.byteLength).not.toBe(webp.length);
		const raw = await serveArtifact(new Request(target), opts);
		expect(await raw?.text()).toBe('<h1>A garden</h1>');
		const cached = await fake.find(store.filePath(artifact), false);
		await store.delete('p', artifact.id);
		expect(await Bun.file(cached!).exists()).toBe(false);
		expect((await serveArtifact(new Request(`${target}&preview=1`), opts))?.status).toBe(404);
	} finally { await rm(root, { recursive: true, force: true }); }
});

async function onePage(html: string, use: (source: string) => Promise<void>) {
	const root = await mkdtemp(join(tmpdir(), 'artifact-blank-'));
	const source = join(root, 'page.html');
	try { await Bun.write(source, html); await use(source); }
	finally { await rm(root, { recursive: true, force: true }); }
}

test('a blank picture is tried again, and old pictures are replaced', () => onePage('<script>draw()</script>', async source => {
	const old = join(source, '../.kemiri-preview-v1.webp');
	await Bun.write(old, webp);
	const modes: boolean[] = [];
	const thumbnails = new ArtifactThumbnails(renderer(async (_, scripts) => { modes.push(scripts); return scripts; }));
	expect(await thumbnails.find(source, true)).toBeString();
	expect(modes).toEqual([true, false]);
	expect(await Bun.file(old).exists()).toBe(false);
}));

test('a page that is really white is drawn twice, then left alone for a day', () => onePage('<p></p>', async source => {
	let calls = 0;
	let now = Date.now();
	const render = renderer(async () => { calls++; return true; });
	expect(await new ArtifactThumbnails(render).find(source, true)).toBeUndefined();
	expect(await new ArtifactThumbnails(render, () => now).find(source, true)).toBeUndefined();
	expect(calls).toBe(2);
	now += 25 * 60 * 60 * 1000;
	expect(await new ArtifactThumbnails(render, () => now).find(source, true)).toBeUndefined();
	expect(calls).toBe(4);
}));

test('a failed drawing is not taken for a blank page and waits before the next try', () => onePage('<h1>Page</h1>', async source => {
	let calls = 0;
	let now = Date.now();
	const thumbnails = new ArtifactThumbnails(renderer(async () => { if (++calls <= 2) throw new Error('no browser'); return false; }), () => now);
	expect(await thumbnails.find(source, true)).toBeUndefined();
	expect(await thumbnails.find(source, true)).toBeUndefined();
	expect(calls).toBe(2);
	now += 11 * 60 * 1000;
	expect(await thumbnails.find(source, true)).toBeString();
}));

test('scripts stay off where the host cannot keep them offline', () => onePage('<h1>Page</h1><script>draw()</script>', async source => {
	const modes: boolean[] = [];
	await new ArtifactThumbnails(renderer(async (_, scripts) => { modes.push(scripts); return false; }, false)).find(source, true);
	expect(modes).toEqual([false]);
}));

test('pruning the first version removes its pictures and summary', () => onePage('<h1>A garden</h1><p>Plants grow best in the light.</p>', async source => {
	const store = new ArtifactStore({ dataDir: join(source, '../data') });
	const save = () => store.save({ sourcePath: source, projectId: 'p', taskId: null, threadId: 'main', workerId: null });
	const first = await save();
	const file = store.filePath(first);
	expect(await store.pageSummary(first)).toEqual({ sentence: 'Plants grow best in the light.', headings: ['A garden'] });
	const picture = await new ArtifactThumbnails(renderer(async () => false)).find(file, true);
	const summary = join(file, '../.kemiri-page-summary-v1.json');
	expect(await Bun.file(summary).exists()).toBe(true);
	for (let count = 0; count < 60 && await Bun.file(file).exists(); count++) await save();
	expect(await Bun.file(file).exists()).toBe(false);
	expect(await Bun.file(picture!).exists()).toBe(false);
	expect(await Bun.file(summary).exists()).toBe(false);
}));
