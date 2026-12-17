/**
 * Externalizes tool-result images into the project's conversation attachment store (`ChatFileStore`) so durable
 * transcripts and `conversation.watch` / `conversation.page` payloads carry small references instead of multi-megabyte
 * inline base64 strings.
 *
 * - On write (`afterTool` hook): caps oversized screenshots via the configured `ImageProcessor` (2560 px max edge,
 *   1.5 MiB raw / 2 MiB base64 — keeping PNG lossless whenever it fits, falling back to JPEG 80->40 and 3/4 steps),
 *   writes them content-addressed into `ChatFileStore`, and replaces the `output` block with a `TranscriptImageRef`.
 * - On model request (`beforeRequest` hook): hydrates any `TranscriptImageRef` back into an inline `ImageContent`
 *   block from `ChatFileStore`, so what the model receives (and its prompt cache prefix) stays identical.
 * - On wire (`externalizeEntryImages`): lazily extracts legacy inline tool-result images from pre-existing transcripts
 *   into `ChatFileStore` (cached per immutable entry) so older 300+ MB transcripts also load fast over watch/page.
 */
import type { ImageContent, Message, TextContent } from "@earendil-works/pi-ai";
import {
	defineExtension,
	GenerationTask,
	hook,
	ToolTask,
	type Extension,
	type ToolDiagnostic,
} from "@earendil-works/pi-durable";
import type { ImageLimits, ImageProcessor } from "@earendil-works/pi-durable/tools";
import {
	INPUT_IMAGE_MAX_BYTES,
	INPUT_IMAGE_MIME_TYPES,
	INPUT_IMAGES_MAX_BYTES,
	TOOL_IMAGE_MAX_BASE64_BYTES,
	TOOL_IMAGE_MAX_BYTES,
	TOOL_IMAGE_MAX_EDGE,
	parseAttachmentUrl,
	type EntryRecord,
	type TranscriptImageRef,
} from "@kemiri/protocol";
import { basename, extname } from "node:path";
import type { ChatFileStore } from "./chat-files.ts";

export const TRANSCRIPT_IMAGES_EXTENSION_NAME = "transcript-images";

export const TRANSCRIPT_IMAGE_LIMITS: ImageLimits = {
	maxWidth: TOOL_IMAGE_MAX_EDGE,
	maxHeight: TOOL_IMAGE_MAX_EDGE,
	maxBytes: TOOL_IMAGE_MAX_BASE64_BYTES,
};

const INLINE_TYPES = new Set<string>(INPUT_IMAGE_MIME_TYPES);

const MIME_EXTENSIONS: Record<string, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
	"image/gif": "gif",
};

type InlineImageBlock = { type: "image"; data: string; mimeType: string };

export function isInlineImageBlock(block: unknown): block is InlineImageBlock {
	if (typeof block !== "object" || block === null) return false;
	const candidate = block as { type?: unknown; data?: unknown; mimeType?: unknown };
	return (
		candidate.type === "image" &&
		typeof candidate.data === "string" &&
		candidate.data.length > 0 &&
		typeof candidate.mimeType === "string" &&
		candidate.mimeType.length > 0
	);
}

export function isTranscriptImageRef(block: unknown): block is TranscriptImageRef {
	if (typeof block !== "object" || block === null) return false;
	const candidate = block as {
		type?: unknown;
		data?: unknown;
		url?: unknown;
		mimeType?: unknown;
		attachmentId?: unknown;
	};
	return (
		candidate.type === "image" &&
		typeof candidate.data !== "string" &&
		typeof candidate.url === "string" &&
		typeof candidate.mimeType === "string" &&
		candidate.mimeType.length > 0 &&
		parseAttachmentUrl(candidate.url) !== undefined
	);
}

/** Fast header-only dimension probe (PNG, GIF, JPEG, WebP) to skip WASM decoding when an image already fits. */
export function probeImageDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	// PNG: 8-byte signature + IHDR chunk (width @ 16, height @ 20)
	if (
		bytes.byteLength >= 24 &&
		bytes[0] === 0x89 &&
		bytes[1] === 0x50 &&
		bytes[2] === 0x4e &&
		bytes[3] === 0x47
	) {
		return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
	}
	// GIF: "GIF87a" or "GIF89a" (width @ 6, height @ 8 little-endian)
	if (
		bytes.byteLength >= 10 &&
		bytes[0] === 0x47 &&
		bytes[1] === 0x49 &&
		bytes[2] === 0x46 &&
		bytes[3] === 0x38
	) {
		return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
	}
	// WebP: "RIFF"...."WEBP"
	if (
		bytes.byteLength >= 30 &&
		bytes[0] === 0x52 &&
		bytes[1] === 0x49 &&
		bytes[2] === 0x46 &&
		bytes[3] === 0x46 &&
		bytes[8] === 0x57 &&
		bytes[9] === 0x45 &&
		bytes[10] === 0x42 &&
		bytes[11] === 0x50
	) {
		const chunk = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
		if (chunk === "VP8X" && bytes.byteLength >= 30) {
			const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
			const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
			return { width, height };
		}
		if (chunk === "VP8 " && bytes.byteLength >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
			return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
		}
		if (chunk === "VP8L" && bytes.byteLength >= 25 && bytes[20] === 0x2f) {
			const bits = view.getUint32(21, true);
			return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
		}
	}
	// JPEG: scan SOF0..SOF3 markers
	if (bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
		let offset = 2;
		while (offset + 4 <= bytes.byteLength) {
			if (bytes[offset] !== 0xff) break;
			while (offset < bytes.byteLength && bytes[offset] === 0xff) offset++;
			if (offset >= bytes.byteLength) break;
			const marker = bytes[offset++]!;
			if (marker === 0xd9 || marker === 0xda) break;
			if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
			if (offset + 2 > bytes.byteLength) break;
			const length = view.getUint16(offset, false);
			if (length < 2 || offset + length > bytes.byteLength) break;
			if (
				(marker >= 0xc0 && marker <= 0xc3) ||
				(marker >= 0xc5 && marker <= 0xc7) ||
				(marker >= 0xc9 && marker <= 0xcb) ||
				(marker >= 0xcd && marker <= 0xcf)
			) {
				if (offset + 7 <= bytes.byteLength) {
					return { width: view.getUint16(offset + 5, false), height: view.getUint16(offset + 3, false) };
				}
				break;
			}
			offset += length;
		}
	}
	return undefined;
}

function imageFileName(mimeType: string, index: number, hintPath?: string, prefix = "tool-image"): string {
	const ext = MIME_EXTENSIONS[mimeType] ?? "bin";
	if (hintPath) {
		const rawBase = basename(hintPath.replaceAll("\\", "/"));
		const currentExt = extname(rawBase);
		const stem = (currentExt ? rawBase.slice(0, -currentExt.length) : rawBase).trim();
		if (stem.length > 0) return `${stem}.${ext}`;
	}
	return `${prefix}-${index + 1}.${ext}`;
}

export async function prepareStoredToolImage(
	bytes: Uint8Array,
	mimeType: string,
	processor: ImageProcessor | undefined,
): Promise<{ bytes: Uint8Array; mimeType: string; note?: string }> {
	if (processor === undefined) return { bytes, mimeType };
	const dims = probeImageDimensions(bytes);
	const fitsRaw =
		INLINE_TYPES.has(mimeType) &&
		bytes.byteLength <= TOOL_IMAGE_MAX_BYTES &&
		dims !== undefined &&
		dims.width <= TOOL_IMAGE_MAX_EDGE &&
		dims.height <= TOOL_IMAGE_MAX_EDGE;
	if (fitsRaw) return { bytes, mimeType };

	try {
		const prepared = await processor.prepare(bytes, mimeType, TRANSCRIPT_IMAGE_LIMITS);
		if (prepared !== undefined) {
			const encoded = Buffer.from(prepared.data, "base64");
			const notes: string[] = [];
			if (prepared.convertedFrom) notes.push(`converted from ${prepared.convertedFrom} to ${prepared.mimeType}`);
			if (prepared.resized) {
				notes.push(
					`resized from ${prepared.resized.from.width}x${prepared.resized.from.height} to ${prepared.resized.to.width}x${prepared.resized.to.height}`,
				);
			}
			return {
				bytes: encoded,
				mimeType: prepared.mimeType,
				...(notes.length === 0 ? {} : { note: `Stored screenshot (${notes.join(", ")}).` }),
			};
		}
	} catch {
		// Fall back to storing the original bytes rather than dropping a tool image.
	}
	return { bytes, mimeType };
}

export type TranscriptImagesExtensionOptions = {
	projectId: string;
	files: ChatFileStore;
	images?: ImageProcessor | undefined;
};

/**
 * Extension installed on every conversation of a project (coordinators, threads, workers):
 * 1. `afterTool`: caps & stores model-issued tool-result images in `ChatFileStore`, leaving a small reference in SQLite.
 * 2. `beforeRequest`: hydrates referenced images back into standard inline `ImageContent` blocks for the model.
 */
export function createTranscriptImagesExtension(options: TranscriptImagesExtensionOptions): Extension {
	const { projectId, files, images: processor } = options;
	return defineExtension({
		name: TRANSCRIPT_IMAGES_EXTENSION_NAME,
		hooks: [
			hook(ToolTask, {
				afterTool: async (call, result, api) => {
					// Nested calls never append to the transcript; scripts still need the raw image block.
					if (call.parent !== undefined) return undefined;
					const output = result.output;
					if (!Array.isArray(output) || !output.some(isInlineImageBlock)) return undefined;

					const hintPath =
						call.name === "read" && typeof (call.arguments as { path?: unknown } | undefined)?.path === "string"
							? (call.arguments as { path: string }).path
							: undefined;

					const nextOutput: (TextContent | ImageContent | TranscriptImageRef)[] = [];
					const diagnostics: ToolDiagnostic[] = [];
					let imageIndex = 0;

					for (const block of output) {
						if (!isInlineImageBlock(block)) {
							nextOutput.push(block);
							continue;
						}
						const rawBytes = Buffer.from(block.data, "base64");
						const prepared = await prepareStoredToolImage(rawBytes, block.mimeType, processor);
						const fileName = imageFileName(prepared.mimeType, imageIndex++, hintPath);
						const stored = await files.putBytes(
							projectId,
							Number(api.conversationId),
							fileName,
							prepared.mimeType,
							prepared.bytes,
						);
						const ref: TranscriptImageRef = {
							type: "image",
							mimeType: stored.mimeType,
							url: stored.url,
							attachmentId: stored.id,
							size: stored.size,
							name: stored.name,
						};
						nextOutput.push(ref);
						if (prepared.note) diagnostics.push({ severity: "info", code: "image", message: prepared.note });
					}

					return {
						...result,
						output: nextOutput as unknown as typeof result.output,
						...(diagnostics.length === 0 ? {} : { diagnostics: [...(result.diagnostics ?? []), ...diagnostics] }),
					};
				},
			}),
			hook(GenerationTask, {
				beforeRequest: async ({ messages }) => {
					const hydrated = await hydrateMessageImages(messages, projectId, files);
					return hydrated === messages ? undefined : { messages: hydrated };
				},
			}),
		],
	});
}

/**
 * Replaces `TranscriptImageRef` blocks in model messages with standard inline `{ type: "image", data, mimeType }`
 * blocks read from `ChatFileStore`. Returns the exact input array reference when nothing needed hydration.
 */
export async function hydrateMessageImages(
	messages: readonly Message[],
	projectId: string,
	files: ChatFileStore,
): Promise<readonly Message[]> {
	let needsHydration = false;
	for (const message of messages) {
		if ((message.role === "toolResult" || message.role === "user") && Array.isArray(message.content)) {
			if (message.content.some(isTranscriptImageRef)) {
				needsHydration = true;
				break;
			}
		}
	}
	if (!needsHydration) return messages;

	const hydrated: Message[] = [];
	for (const message of messages) {
		if ((message.role !== "toolResult" && message.role !== "user") || !Array.isArray(message.content)) {
			hydrated.push(message);
			continue;
		}
		if (!message.content.some(isTranscriptImageRef)) {
			hydrated.push(message);
			continue;
		}
		const content: (TextContent | ImageContent)[] = [];
		for (const block of message.content) {
			if (!isTranscriptImageRef(block)) {
				content.push(block as TextContent | ImageContent);
				continue;
			}
			const parsed = parseAttachmentUrl(block.url);
			const loaded =
				parsed !== undefined && parsed.projectId === projectId
					? await files.readBytes(projectId, parsed.conversationId, parsed.attachmentId)
					: undefined;
			if (loaded !== undefined) {
				content.push({
					type: "image",
					data: Buffer.from(loaded.bytes).toString("base64"),
					mimeType: block.mimeType,
				});
			} else {
				content.push({
					type: "text",
					text: `[Image attachment ${block.name ?? block.attachmentId} is no longer available.]`,
				});
			}
		}
		hydrated.push({ ...message, content } as Message);
	}
	return hydrated;
}

/** An image the wire hands back inline to a client that cannot read references: no more than a pasted image holds. */
const WIRE_INLINE_IMAGE_MAX_BYTES = INPUT_IMAGE_MAX_BYTES;
/** All images of one entry together. */
const WIRE_INLINE_ENTRY_MAX_BYTES = INPUT_IMAGES_MAX_BYTES;

/**
 * For a client that did not say `transcript-image-refs` in `hello`: replaces the stored `TranscriptImageRef` blocks of an
 * entry with inline base64 images, the shape older clients draw. A file that is gone becomes a short text; an image over
 * the bounds stays a reference, which such a client skips. The entry is returned as is when it holds no reference.
 */
export async function inlineEntryImages(entry: EntryRecord, projectId: string, files: ChatFileStore): Promise<EntryRecord> {
	if (entry.kind !== "pi.tool-result" && entry.kind !== "pi.user" && entry.kind !== "kemiri.owner-chat") return entry;
	const model = Array.isArray(entry.model) ? entry.model : undefined;
	const dataRecord = typeof entry.data === "object" && entry.data !== null ? (entry.data as Record<string, unknown>) : undefined;
	const peerContent = Array.isArray(dataRecord?.peerDisplayContent) ? dataRecord.peerDisplayContent : undefined;
	const holdsRef = (content: unknown) => Array.isArray(content) && content.some(isTranscriptImageRef);
	const modelHasRef = model?.some(message => typeof message === "object" && message !== null && holdsRef((message as { content?: unknown }).content)) === true;
	const peerHasRef = peerContent !== undefined && holdsRef(peerContent);
	if (!modelHasRef && !peerHasRef) return entry;

	let budget = WIRE_INLINE_ENTRY_MAX_BYTES;
	const inlineBlocks = async (blocks: readonly unknown[]): Promise<unknown[]> => {
		const next: unknown[] = [];
		for (const block of blocks) {
			const parsed = isTranscriptImageRef(block) ? parseAttachmentUrl(block.url) : undefined;
			if (!isTranscriptImageRef(block) || parsed === undefined || parsed.projectId !== projectId) {
				next.push(block);
				continue;
			}
			if ((block.size ?? 0) > WIRE_INLINE_IMAGE_MAX_BYTES || (block.size ?? 0) > budget) {
				next.push(block);
				continue;
			}
			const loaded = await files.readBytes(projectId, parsed.conversationId, parsed.attachmentId).catch(() => undefined);
			if (loaded === undefined) {
				next.push({ type: "text", text: `[Image attachment ${block.name ?? block.attachmentId} is no longer available.]` });
			} else if (loaded.bytes.byteLength > WIRE_INLINE_IMAGE_MAX_BYTES || loaded.bytes.byteLength > budget) {
				next.push(block);
			} else {
				budget -= loaded.bytes.byteLength;
				next.push({ type: "image", data: Buffer.from(loaded.bytes).toString("base64"), mimeType: block.mimeType });
			}
		}
		return next;
	};

	let nextModel = entry.model;
	if (modelHasRef && model !== undefined) {
		const messages: unknown[] = [];
		for (const message of model) {
			const content = typeof message === "object" && message !== null ? (message as { content?: unknown }).content : undefined;
			messages.push(holdsRef(content) ? { ...(message as object), content: await inlineBlocks(content as unknown[]) } : message);
		}
		nextModel = messages;
	}
	const nextData = peerHasRef && dataRecord !== undefined && peerContent !== undefined
		? { ...dataRecord, peerDisplayContent: await inlineBlocks(peerContent) }
		: entry.data;
	return { ...entry, ...(nextModel === entry.model ? {} : { model: nextModel }), ...(nextData === entry.data ? {} : { data: nextData }) };
}

/**
 * Bounded per-entry cache for lazily externalized legacy wire entries.
 * Committed durable entries are immutable, so caching by `(projectId, conversationId, entryId)` keeps repeated
 * `WatchWindow.update()` ticks O(1) with zero repeated base64 decoding or filesystem work.
 */
export class WireImageExternalizer {
	readonly #cache = new Map<string, EntryRecord>();
	readonly #maxEntries: number;

	constructor(maxEntries = 1000) {
		this.#maxEntries = maxEntries;
	}

	async externalize(entry: EntryRecord, projectId: string, files: ChatFileStore): Promise<EntryRecord> {
		if (entry.kind !== "pi.tool-result" && entry.kind !== "pi.user") return entry;
		const model = Array.isArray(entry.model) ? entry.model : undefined;
		let hasInline = false;
		if (model !== undefined) {
			for (const message of model) {
				if (typeof message !== "object" || message === null) continue;
				const content = (message as { content?: unknown }).content;
				if (Array.isArray(content) && content.some(isInlineImageBlock)) {
					hasInline = true;
					break;
				}
			}
		}
		const dataRecord = typeof entry.data === "object" && entry.data !== null ? (entry.data as Record<string, unknown>) : undefined;
		const peerContent = Array.isArray(dataRecord?.peerDisplayContent) ? dataRecord.peerDisplayContent : undefined;
		const hasPeerInline = peerContent !== undefined && peerContent.some(isInlineImageBlock);
		if (!hasInline && !hasPeerInline) return entry;

		const key = `${projectId}:${entry.conversationId}:${entry.id}`;
		const cached = this.#cache.get(key);
		if (cached !== undefined) return cached;

		const prefix = entry.kind === "pi.user" ? "image" : "tool-image";
		let imageIndex = 0;
		let complete = true;
		const externalizeBlocks = async (blocks: readonly unknown[]): Promise<unknown[]> => {
			const nextContent: unknown[] = [];
			for (const block of blocks) {
				if (!isInlineImageBlock(block)) {
					nextContent.push(block);
					continue;
				}
				const bytes = Buffer.from(block.data, "base64");
				const fileName = imageFileName(block.mimeType, imageIndex++, undefined, prefix);
				let stored: Awaited<ReturnType<ChatFileStore["putBytes"]>>;
				try {
					stored = await files.putBytes(projectId, entry.conversationId, fileName, block.mimeType, bytes);
				} catch {
					// A full or read-only data directory must not break the view: this image stays inline, and a later read retries.
					complete = false;
					nextContent.push(block);
					continue;
				}
				const ref: TranscriptImageRef = {
					type: "image",
					mimeType: stored.mimeType,
					url: stored.url,
					attachmentId: stored.id,
					size: stored.size,
					name: stored.name,
				};
				nextContent.push(ref);
			}
			return nextContent;
		};

		let nextModel = entry.model;
		if (hasInline && model !== undefined) {
			const updated: unknown[] = [];
			for (const message of model) {
				if (typeof message !== "object" || message === null) {
					updated.push(message);
					continue;
				}
				const record = message as { content?: unknown; toolName?: unknown };
				if (!Array.isArray(record.content) || !record.content.some(isInlineImageBlock)) {
					updated.push(message);
					continue;
				}
				updated.push({ ...record, content: await externalizeBlocks(record.content) });
			}
			nextModel = updated;
		}

		let nextData = entry.data;
		if (hasPeerInline && dataRecord !== undefined && peerContent !== undefined) {
			nextData = { ...dataRecord, peerDisplayContent: await externalizeBlocks(peerContent) };
		}

		const result: EntryRecord = {
			...entry,
			...(nextModel === entry.model ? {} : { model: nextModel }),
			...(nextData === entry.data ? {} : { data: nextData }),
		};
		if (!complete) return result;
		this.#cache.set(key, result);
		while (this.#cache.size > this.#maxEntries) {
			const oldest = this.#cache.keys().next().value;
			if (oldest === undefined) break;
			this.#cache.delete(oldest);
		}
		return result;
	}
}
