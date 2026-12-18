import { needsPhotoPreview, previewMime } from '@kemiri/protocol';
import { randomUUID } from 'node:crypto';
import { lstat, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { childEnvironment } from './child-environment.ts';

// A store directory belongs to just one immutable file (or artifact version).
const pending = new Map<string, Promise<boolean>>();
function cachePath(source: string, size: string) {
	return join(dirname(source), `.kemiri-${size}-v1.jpg`);
}

export async function removePreviews(source: string) {
	for (const size of ['thumb', 'preview']) {
		const path = cachePath(source, size);
		if (path !== source) await rm(path, { force: true });
	}
}

async function run(command: string[], input?: string) {
	const child = Bun.spawn(command, { stdin: input ? Bun.file(input) : 'ignore', stdout: 'ignore', stderr: 'ignore', env: childEnvironment() });
	const timeout = setTimeout(() => child.kill('SIGKILL'), 20_000);
	try { return (await child.exited) === 0; } finally { clearTimeout(timeout); }
}

async function renderPhoto(source: string, mime: string, target: string, edge: number) {
	// Bun uses the installed OS codecs (notably ImageIO on macOS).
	if (typeof Bun.Image === 'function') {
		const image = await new Bun.Image(Bun.file(source), { autoOrient: true })
			.resize(edge, edge, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).bytes().catch(() => undefined);
		if (image) {
			await Bun.write(target, image);
			return true;
		}
	}
	// Prefer libheif via ImageMagick for tiled photos. Pin the reader and feed
	// stdin so untrusted names cannot select a delegate or a different file.
	const coder = mime.includes('tif') ? 'tiff' : 'heic';
	if (Bun.which('magick')) {
		if (await run(['magick', `${coder}:-[0]`, '-auto-orient', '-thumbnail', `${edge}x${edge}>`, '-strip', '-quality', '88', target], source)) return true;
		await rm(target, { force: true });
	}
	return false;
}

async function render(source: string, mime: string, target: string, edge: number) {
	const temp = join(dirname(target), `.${randomUUID()}.jpg`);
	try {
		if (mime === 'application/pdf') {
			if (!await run(['pdftoppm', '-f', '1', '-l', '1', '-singlefile', '-scale-to', String(edge), '-jpeg', source, temp.slice(0, -4)])) return false;
		} else if (!needsPhotoPreview(mime) || !await renderPhoto(source, mime, temp, edge)) {
			// Restrict untrusted inputs to self-contained containers, never playlists,
			// image sequences, URL protocols or external MOV data references.
			const formats = mime.startsWith('video/') ? 'mov,matroska,webm,avi,mpeg,ogg,flv' : mime.includes('tif') ? 'tiff_pipe' : 'mov';
			if (!await run(['ffmpeg', '-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', formats,
				'-threads', '2', '-i', source, '-map', '0:v:0', '-frames:v', '1', '-vf',
				`scale='min(${edge},iw)':'min(${edge},ih)':force_original_aspect_ratio=decrease`, '-q:v', '3', temp])) return false;
		}
		if (!Bun.file(temp).size) return false;
		await rename(temp, target);
		return true;
	} catch { return false; }
	finally { await rm(temp, { force: true }).catch(() => {}); }
}

export async function mediaPreview(source: string, file: { name: string; mimeType: string }, size: string, generate: boolean) {
	const mime = previewMime(file);
	if (size !== 'thumb' && size !== 'preview') return;
	if (!needsPhotoPreview(mime) && mime !== 'application/pdf' && !mime.startsWith('video/')) return;
	const path = cachePath(source, size);
	if (path === source) return;
	const cached = await lstat(path).catch(() => undefined);
	if (cached) return cached.isFile() ? Bun.file(path) : undefined;
	if (!generate) return;
	const job = pending.get(path) ?? render(source, mime, path, size === 'thumb' ? 480 : 2560).finally(() => pending.delete(path));
	pending.set(path, job);
	if (await job) return Bun.file(path);
}
