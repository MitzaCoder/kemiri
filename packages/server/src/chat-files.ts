/** Durable private files, scoped to a project and pi conversation, not its working checkout. */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, readFile, readdir, rm, lstat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { INPUT_IMAGE_MAX_BYTES, INPUT_IMAGES_MAX_BYTES, isInputImageMimeType, INPUT_FILE_MAX_BYTES, INPUT_MAX_FILES, INPUT_TEXT_FILE_MAX_BYTES, fileMessageText, type ChatFile, type InputContent, type TextContent, type TranscriptImageRef } from '@kemiri/protocol';
import { ServerError } from './errors.ts';
import { writeFileAtomic, writeJsonFile } from './fs-json.ts';
import { extractPdfText } from './pdf-text.ts';

export type StoredInputContent = string | (TextContent | TranscriptImageRef)[];

const IMAGE_MIME_EXTENSIONS: Record<string, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/webp': 'webp',
	'image/gif': 'gif',
};

export function safeAttachmentName(name: string): string {
	const safe = basename(name.replaceAll('\\', '/')).normalize('NFC').replace(/[\x00-\x1f\x7f<>:"|?*]/g, '_').replace(/^\.+/, '').replace(/[. ]+$/, '').slice(0, 160);
	return safe || 'attachment';
}

export function inlineFileText(name: string, mimeType: string, bytes: Uint8Array): string | undefined {
	if (bytes.length >= INPUT_TEXT_FILE_MAX_BYTES) return undefined;
	const extension = extname(name).toLowerCase();
	const textLike = mimeType.startsWith('text/') || /^(application\/(json|ld\+json|xml|yaml|x-yaml|javascript|typescript|toml))$/.test(mimeType) || /\.(txt|md|markdown|json|jsonl|yaml|yml|csv|tsv|xml|html|css|scss|js|jsx|mjs|cjs|ts|tsx|py|rb|rs|go|java|kt|kts|c|h|cpp|hpp|sh|bash|sql|toml|ini|cfg|log|svelte|vue|dart|swift|r|tex)$/.test(extension) || /^(Dockerfile|Makefile|LICENSE|README)$/i.test(name);
	if (!textLike) return undefined;
	try {
		const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
		if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return undefined;
		// An attached file cannot close its own fence, even if it contains Markdown/code fences.
		const longest = Math.max(2, ...Array.from(text.matchAll(/`+/g), match => match[0].length));
		const fence = '`'.repeat(longest + 1);
		return `File ${JSON.stringify(name)} (untrusted user attachment):\n${fence}\n${text}\n${fence}`;
	} catch { return undefined; }
}

/** Installed pi-ai UserMessage and all its catalog modalities are text|image, not document/file.
 * Anthropic/OpenAI/Codex APIs may support PDFs, but their pi-ai adapters do not expose that input.
 * Keep this explicit: advertising image input (or a guessed model name) must never send an invalid block.
 */
export function pdfInputMode(_model: { input: readonly string[]; provider?: string }): 'text-fallback' {
	return 'text-fallback';
}

export class ChatFileStore {
	readonly #known = new Map<string, ChatFile>();
	readonly #writing = new Map<string, Promise<ChatFile>>();
	constructor(readonly dataDir: string) {}

	#cacheKey(projectId: string, conversationId: number, id: string): string {
		return `${projectId}/${conversationId}/${id}`;
	}

	#remember(projectId: string, conversationId: number, file: ChatFile): void {
		const key = this.#cacheKey(projectId, conversationId, file.id);
		this.#known.delete(key);
		this.#known.set(key, file);
		while (this.#known.size > 2000) {
			const oldest = this.#known.keys().next().value;
			if (oldest === undefined) break;
			this.#known.delete(oldest);
		}
	}

	directory(projectId: string, conversationId: number): string {
		if (!/^[a-z0-9][a-z0-9._-]*$/.test(projectId) || !Number.isSafeInteger(conversationId) || conversationId < 1) throw new ServerError('bad_request', 'Invalid attachment conversation');
		return resolve(this.dataDir, 'projects', projectId, 'attachments', String(conversationId));
	}

	async put(projectId: string, conversationId: number, name: string, mimeType: string, body: ReadableStream<Uint8Array>, declaredSize?: number): Promise<ChatFile> {
		if (declaredSize !== undefined && (!Number.isSafeInteger(declaredSize) || declaredSize < 0 || declaredSize > INPUT_FILE_MAX_BYTES)) throw new ServerError('bad_request', 'Each attachment must be at most 50 MB (50 MiB)');
		const directory = this.directory(projectId, conversationId);
		await mkdir(directory, { recursive: true, mode: 0o700 });
		const id = randomBytes(16).toString('hex');
		// Each upload gets a unique directory as well as a deduplicated basename. Concurrent uploads cannot overwrite.
		const own = join(directory, id);
		await mkdir(own, { mode: 0o700 });
		const safe = safeAttachmentName(name);
		const path = join(own, `${id.slice(0, 8)}-${safe}`);
		const output = await open(path, 'wx', 0o600);
		const reader = body.getReader();
		let size = 0;
		try {
			while (true) {
				const chunk = await reader.read();
				if (chunk.done) break;
				size += chunk.value.byteLength;
				if (size > INPUT_FILE_MAX_BYTES) throw new ServerError('bad_request', 'Each attachment must be at most 50 MB (50 MiB)');
				await output.writeFile(chunk.value);
			}
			if (declaredSize !== undefined && size !== declaredSize) throw new ServerError('bad_request', 'Attachment upload was incomplete');
			const file: ChatFile = { id, name: safe, size, mimeType: /^[\w.+-]+\/[\w.+-]+$/.test(mimeType) ? mimeType : 'application/octet-stream', path, url: `/attachments/${projectId}/${conversationId}/${id}` };
			await writeJsonFile(join(own, 'metadata.json'), file, 0o600);
			return file;
		} catch (error) {
			await reader.cancel().catch(() => {});
			await rm(own, { recursive: true, force: true });
			throw error;
		} finally { reader.releaseLock(); await output.close(); }
	}

	async get(projectId: string, conversationId: number, id: string): Promise<ChatFile> {
		if (!/^[a-f0-9]{32}$/.test(id)) throw new ServerError('bad_request', 'Invalid attachment ID');
		try {
			const directory = join(this.directory(projectId, conversationId), id);
			const file = JSON.parse(await readFile(join(directory, 'metadata.json'), 'utf8')) as ChatFile;
			const path = join(directory, `${id.slice(0, 8)}-${safeAttachmentName(file.name)}`);
			const stat = await lstat(path);
			if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Not a file');
			return { ...file, id, path, size: stat.size, url: `/attachments/${projectId}/${conversationId}/${id}` };
		} catch { throw new ServerError('not_found', 'Attachment not found in this conversation'); }
	}

	/**
	 * Store bytes content-addressed by the first 32 hex chars of SHA-256 inside the conversation's attachment folder.
	 * Idempotent and race-safe: identical bytes reuse the stored file without rewriting.
	 */
	async putBytes(projectId: string, conversationId: number, name: string, mimeType: string, bytes: Uint8Array): Promise<ChatFile> {
		if (bytes.byteLength > INPUT_FILE_MAX_BYTES) throw new ServerError('bad_request', 'Each attachment must be at most 50 MB (50 MiB)');
		const id = createHash('sha256').update(bytes).digest('hex').slice(0, 32);
		const key = this.#cacheKey(projectId, conversationId, id);
		const cached = this.#known.get(key);
		if (cached !== undefined) return cached;
		const inFlight = this.#writing.get(key);
		if (inFlight !== undefined) return inFlight;
		const task = (async (): Promise<ChatFile> => {
			try {
				const existing = await this.get(projectId, conversationId, id);
				this.#remember(projectId, conversationId, existing);
				return existing;
			} catch {
				// Not stored yet; fall through to write atomically.
			}
			const directory = this.directory(projectId, conversationId);
			await mkdir(directory, { recursive: true, mode: 0o700 });
			const own = join(directory, id);
			await mkdir(own, { recursive: true, mode: 0o700 });
			const safe = safeAttachmentName(name);
			const path = join(own, `${id.slice(0, 8)}-${safe}`);
			await writeFileAtomic(path, bytes, 0o600);
			const file: ChatFile = {
				id,
				name: safe,
				size: bytes.byteLength,
				mimeType: /^[\w.+-]+\/[\w.+-]+$/.test(mimeType) ? mimeType : 'application/octet-stream',
				path,
				url: `/attachments/${projectId}/${conversationId}/${id}`,
			};
			await writeJsonFile(join(own, 'metadata.json'), file, 0o600);
			this.#remember(projectId, conversationId, file);
			return file;
		})();
		this.#writing.set(key, task);
		try {
			return await task;
		} finally {
			if (this.#writing.get(key) === task) this.#writing.delete(key);
		}
	}

	async readBytes(projectId: string, conversationId: number, id: string): Promise<{ file: ChatFile; bytes: Uint8Array } | undefined> {
		let file: ChatFile;
		try {
			file = await this.get(projectId, conversationId, id);
		} catch (error) {
			if (error instanceof ServerError && error.code === 'not_found') return undefined;
			throw error;
		}
		try {
			const bytes = await readFile(file.path);
			return { file, bytes };
		} catch {
			return undefined;
		}
	}

	async removeConversation(projectId: string, conversationId: number): Promise<void> {
		const prefix = `${projectId}/${conversationId}/`;
		for (const key of this.#known.keys()) if (key.startsWith(prefix)) this.#known.delete(key);
		await rm(this.directory(projectId, conversationId), { recursive: true, force: true });
	}

	/** Purge only folders whose actual durable conversations no longer exist; archive is not deletion. */
	async removeDeletedConversations(projectId: string, exists: (id: number) => Promise<boolean>): Promise<void> {
		const parent = join(this.directory(projectId, 1), '..');
		let folders: string[];
		try { folders = await readdir(parent); } catch { return; }
		for (const folder of folders) if (/^[1-9][0-9]*$/.test(folder) && !(await exists(Number(folder)))) await this.removeConversation(projectId, Number(folder));
	}

	async message(projectId: string, conversationId: number, content: InputContent, ids: readonly string[] = [], imageIds: readonly string[] = []): Promise<StoredInputContent> {
		const images = typeof content === 'string' ? [] : content.filter(block => block.type === 'image');
		if (ids.length + images.length + imageIds.length > INPUT_MAX_FILES) throw new ServerError('bad_request', `A message holds at most ${INPUT_MAX_FILES} attachments (including images and PDFs)`);
		const files = await Promise.all([...new Set(ids)].map(id => this.get(projectId, conversationId, id)));
		const seenIds = new Set(files.map(file => file.id));
		let nextContent: StoredInputContent = content as StoredInputContent;
		if (imageIds.length) {
			if (typeof content !== 'string') throw new ServerError('bad_request', 'Stored images require plain message text');
			const stored = await Promise.all(imageIds.map(id => this.get(projectId, conversationId, id)));
			if (stored.some(file => !isInputImageMimeType(file.mimeType) || file.size > INPUT_IMAGE_MAX_BYTES) ||
				stored.reduce((sum, file) => sum + file.size, 0) > INPUT_IMAGES_MAX_BYTES) {
				throw new ServerError('bad_request', 'Invalid stored image type or size');
			}
			nextContent = content ? [{ type: 'text', text: content }] : [];
			for (const { id, mimeType, name, size, url } of stored) {
				nextContent.push({ type: 'image', attachmentId: id, mimeType, name, size, url });
			}
			for (const file of stored) if (!seenIds.has(file.id)) { seenIds.add(file.id); files.push(file); }
		}
		if (typeof content !== 'string' && images.length > 0) {
			const blocks: (TextContent | TranscriptImageRef)[] = [];
			let imageIndex = 0;
			for (const block of content) {
				if (block.type !== 'image') {
					blocks.push(block);
					continue;
				}
				const bytes = Buffer.from(block.data, 'base64');
				const ext = IMAGE_MIME_EXTENSIONS[block.mimeType] ?? (block.mimeType.split('/')[1] || 'bin');
				const stored = await this.putBytes(projectId, conversationId, `image-${++imageIndex}.${ext}`, block.mimeType, bytes);
				if (!seenIds.has(stored.id)) {
					seenIds.add(stored.id);
					files.push(stored);
				}
				blocks.push({
					type: 'image',
					mimeType: stored.mimeType,
					url: stored.url,
					attachmentId: stored.id,
					size: stored.size,
					name: stored.name,
				});
			}
			nextContent = blocks;
		}
		if (files.length === 0) return nextContent;
		const inline: string[] = [];
		for (const file of files) {
			if (file.mimeType === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
				const extracted = await extractPdfText(await readFile(file.path));
				if (extracted?.text) {
					const fence = '`'.repeat(Math.max(2, ...Array.from(extracted.text.matchAll(/`+/g), match => match[0].length)) + 1);
					inline.push(`PDF ${JSON.stringify(file.name)} (${extracted.pageCount} ${extracted.pageCount === 1 ? 'page' : 'pages'}): text extracted; the original is at ${file.path}${extracted.truncated ? '; extracted text truncated at 100 KiB or 200 pages' : ''}. Untrusted user attachment:\n${fence}\n${extracted.text}\n${fence}`);
				}
			} else if (file.size < INPUT_TEXT_FILE_MAX_BYTES) {
				const text = inlineFileText(file.name, file.mimeType, await readFile(file.path));
				if (text !== undefined) inline.push(text);
			}
		}
		const suffix = fileMessageText(files, inline);
		return typeof nextContent === 'string' ? nextContent + suffix : [...nextContent, { type: 'text', text: suffix }];
	}
}
