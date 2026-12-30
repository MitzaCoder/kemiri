/**
 * Artifacts: files a conversation keeps for the user (demo videos, screenshots, logs, reports), copied into the
 * project's store in the data directory and served over HTTP from signed URLs.
 *
 * Layout: `<data>/projects/<id>/artifacts/<artifactId>/<name>` holds version 1; later snapshots live under
 * `<artifactId>.versions/<number>/<name>`. `index.json` holds latest rows plus retained version metadata, newest last.
 * Copy into a partial directory and rename before publishing the index. Serialize the entire save per project.
 * Legacy rows are read as version 1 without rewriting their metadata or bytes.
 *
 * URLs: `/artifacts/<projectId>/<artifactId>?token=<expiry>.<disposition>.<hmac>`, the HMAC (SHA-256) over the project,
 * artifact, expiry and disposition with a secret kept in `<data>/artifacts-secret` (created on first use, mode 0600).
 * The token is the only authorization, so nothing is served without one that verifies (compared in constant time) and
 * has not expired. Responses honor one byte range (206), so a `<video>` seeks.
 */
import { type ChatPageRow, chatPageRows } from "./chat-page-rows.ts";
import { mediaPreview, removePreviews } from "./media-previews.ts";
import { type ArtifactPageSummary, readPageSummary, removePageSummary } from "./artifact-page-summary.ts";
import { ArtifactThumbnails, removePagePictures } from "./artifact-thumbnails.ts";
import { childEnvironment } from "./child-environment.ts";
import { serverSettings } from "./server-settings.ts";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { constants, createReadStream, createWriteStream, fstatSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { copyFile, mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import type { PartProofCount } from "@kemiri/protocol";
import { ARTIFACT_LIVING_VERSION_LIMIT, type Artifact, type ArtifactKind, type ArtifactsChangedEvent, isHtmlArtifact, normalizeTags } from "@kemiri/protocol";
import { isTourArtifact, type CodeTour } from "@kemiri/protocol";
import { ServerError, errorMessage } from "./errors.ts";
import { readJsonFile, writeFileAtomic, writeJsonFile } from "./fs-json.ts";
import { isOriginAllowed, normalizeOrigin } from "./origins.ts";

export const ARTIFACTS_DIR = "artifacts";
export const ARTIFACTS_INDEX_FILE = "index.json";
export const ARTIFACTS_SECRET_FILE = "artifacts-secret";
/** Bytes one artifact may have; `KEMIRI_ARTIFACT_MAX_BYTES` overrides it. */
export const DEFAULT_ARTIFACT_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const ARTIFACT_MAX_BYTES_ENV = "KEMIRI_ARTIFACT_MAX_BYTES";
/** How long an `artifacts.url` answer stays valid. */
export const DEFAULT_ARTIFACT_URL_TTL_MS = 10 * 60 * 1000;
export const DEFAULT_ARTIFACT_LIST_LIMIT = 100;
/** `ffprobe` gets this long to read a duration before the save goes on without one. */
const DURATION_PROBE_TIMEOUT_MS = 10_000;

/** The per-file cap from the environment: a positive whole number of bytes, else the default. */
export function resolveArtifactMaxBytes(env: Readonly<Record<string, string | undefined>> = serverSettings): number {
	const raw = env[ARTIFACT_MAX_BYTES_ENV]?.trim();
	if (raw === undefined || raw.length === 0) return DEFAULT_ARTIFACT_MAX_BYTES;
	const value = Number(raw);
	if (!Number.isSafeInteger(value) || value <= 0) {
		throw new Error(`${ARTIFACT_MAX_BYTES_ENV} must be a positive whole number of bytes, got "${raw}"`);
	}
	return value;
}

// --- MIME types and kinds ------------------------------------------------------------------------------------------

const MIME_BY_EXTENSION: Record<string, string> = {
	".webm": "video/webm",
	".mp4": "video/mp4",
	".m4v": "video/mp4",
	".mov": "video/quicktime",
	".mkv": "video/x-matroska",
	".avi": "video/x-msvideo",
	".ogv": "video/ogg",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".heic": "image/heic", ".heif": "image/heif", ".tif": "image/tiff", ".tiff": "image/tiff",
	".avif": "image/avif",
	".bmp": "image/bmp",
	".svg": "image/svg+xml",
	".ico": "image/x-icon",
	".mp3": "audio/mpeg",
	".m4a": "audio/mp4",
	".wav": "audio/wav",
	".ogg": "audio/ogg",
	".oga": "audio/ogg",
	".opus": "audio/ogg",
	".weba": "audio/webm",
	".flac": "audio/flac",
	".txt": "text/plain",
	".log": "text/plain",
	".md": "text/markdown",
	".csv": "text/csv",
	".tsv": "text/tab-separated-values",
	".html": "text/html",
	".htm": "text/html",
	".css": "text/css",
	".xml": "application/xml",
	".json": "application/json",
	".jsonl": "application/x-ndjson",
	".ndjson": "application/x-ndjson",
	".yaml": "application/yaml",
	".yml": "application/yaml",
	".js": "text/javascript",
	".ts": "text/plain",
	".diff": "text/x-diff",
	".patch": "text/x-diff",
	".pdf": "application/pdf",
	".zip": "application/zip",
	".gz": "application/gzip",
	".tar": "application/x-tar",
	".har": "application/json",
};

const TEXT_APPLICATION_TYPES = new Set([
	"application/json",
	"application/x-ndjson",
	"application/xml",
	"application/yaml",
]);

/** The type a file's first bytes announce, for the containers a video, image or audio file comes in. */
export function sniffMimeType(head: Uint8Array): string | undefined {
	const ascii = (from: number, to: number): string => String.fromCharCode(...head.subarray(from, to));
	const starts = (...bytes: number[]): boolean => bytes.every((byte, index) => head[index] === byte);
	if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
	if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
	if (ascii(0, 4) === "GIF8") return "image/gif";
	if (ascii(0, 4) === "RIFF") {
		const form = ascii(8, 12);
		if (form === "WEBP") return "image/webp";
		if (form === "AVI ") return "video/x-msvideo";
		if (form === "WAVE") return "audio/wav";
	}
	// Matroska and WebM share the EBML header; the extension tells them apart.
	if (starts(0x1a, 0x45, 0xdf, 0xa3)) return "video/webm";
	if (ascii(4, 8) === "ftyp") {
		const brand = ascii(8, 12);
		if (brand === "qt  ") return "video/quicktime";
		if (brand === "M4A " || brand === "M4B ") return "audio/mp4";
		if (/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(brand)) return "image/heif";
		if (brand === "avif" || brand === "avis") return "image/avif";
		return "video/mp4";
	}
	if (ascii(0, 4) === "OggS") return "audio/ogg";
	if (ascii(0, 4) === "fLaC") return "audio/flac";
	if (ascii(0, 3) === "ID3") return "audio/mpeg";
	if (ascii(0, 5) === "%PDF-") return "application/pdf";
	return undefined;
}

/** Containers whose header does not say whether they hold video or audio, or which of the family they are. */
const AMBIGUOUS_CONTAINERS = new Set(["video/webm", "video/mp4", "audio/mp4", "audio/ogg"]);

/**
 * The MIME type of a file from its name and first bytes. The bytes win over the extension (a PNG saved as `.jpg` is a
 * PNG, a `.txt` that is a WebM is a video), except for a container that holds either video or audio, where a media
 * extension is more precise (`.mkv` over the WebM header, `.weba` over video, `.ogv` over audio). Unknown files with
 * no NUL in their head are plain text.
 */
export function detectMimeType(name: string, head: Uint8Array): string {
	const byExtension = MIME_BY_EXTENSION[extname(name).toLowerCase()];
	const sniffed = sniffMimeType(head);
	if (sniffed !== undefined) {
		const isMedia = (type: string): boolean => type.startsWith("audio/") || type.startsWith("video/");
		return byExtension !== undefined && AMBIGUOUS_CONTAINERS.has(sniffed) && isMedia(byExtension)
			? byExtension
			: sniffed;
	}
	if (byExtension !== undefined) return byExtension;
	return head.includes(0) ? "application/octet-stream" : "text/plain";
}

/** How the app shows a type: play, view, read, or download. */
export function artifactKind(mimeType: string): ArtifactKind {
	if (mimeType.startsWith("video/")) return "video";
	if (mimeType.startsWith("image/")) return "image";
	if (mimeType.startsWith("audio/")) return "audio";
	if (mimeType.startsWith("text/") || TEXT_APPLICATION_TYPES.has(mimeType)) return "text";
	return "file";
}

/** A video or audio file's length from `ffprobe`, or null when it is not installed, fails, or takes too long. */
export async function probeDurationSeconds(path: string): Promise<number | null> {
	const ffprobe = Bun.which("ffprobe");
	if (ffprobe === null) return null;
	try {
		const child = Bun.spawn(
			[ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path],
			{
				env: childEnvironment(),
				stdout: "pipe",
				stderr: "ignore",
				stdin: "ignore",
			},
		);
		const timer = setTimeout(() => child.kill(), DURATION_PROBE_TIMEOUT_MS);
		const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited]).finally(() =>
			clearTimeout(timer),
		);
		const seconds = Number(text.trim());
		return code === 0 && Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
	} catch {
		return null;
	}
}

// --- the store -----------------------------------------------------------------------------------------------------

export type TaskArtifactSave = { id: string; taskId: string; conversationId: number; runId: string; at: string };
type ArtifactIndex = { version: 1; artifacts: Artifact[]; receipts?: Record<string, string>; taskSaves?: TaskArtifactSave[]; conversationScopes?: Record<string, ConversationScope> };
type ConversationScope = Pick<Artifact, "threadId" | "workerId">;
/** Most recent snapshots retained per artifact; numbering never resets. */
export const ARTIFACT_VERSION_LIMIT = 20;

function snapshots(artifact: Artifact): NonNullable<Artifact["versions"]> {
	const { versions, living: _living, pinned: _pinned, laterTaskIds: _laterTaskIds, ...snapshot } = artifact;
	return versions ?? [{ ...snapshot, id: `${artifact.id}~1`, version: 1, versionCount: 1 }];
}

export function withVersions(artifact: Artifact): Artifact {
	return { ...artifact, version: artifact.version ?? 1, versionCount: artifact.versionCount ?? 1, versions: snapshots(artifact) };
}

export type ArtifactSaveInput = {
	projectId: string;
	/** An absolute path the caller already checked it may read. */
	sourcePath: string;
	/** A scoped caller keeps its checked descriptor open through the save; do not reopen its path. */
	sourceFd?: number;
	signal?: AbortSignal;
	title?: string | null;
	note?: string | null;
	threadId: string;
	workerId: string | null;
	taskId: string | null;
	/** Free-form tags; normalised on save (`normalizeTags`). */
	tags?: readonly string[];
	/** The agent's sign for the chat. A new version without one keeps the previous sign. */
	showInChat?: boolean;
	/** Memoized save-operation ID: a durable replay finds its snapshot instead of appending another version. */
	artifactId?: string;
	/** Stable ID to continue, separate from the durable save receipt. */
	continueArtifactId?: string;
	liveRun?: Pick<TaskArtifactSave, "conversationId" | "runId">;
};

export type ArtifactListFilter = {
	artifactId?: string;
	threadId?: string;
	workerId?: string;
	taskId?: string;
	limit?: number;
	catalogue?: boolean;
};

export type ArtifactStoreOptions = {
	dataDir: string;
	validateTour?: (projectId: string, input: unknown) => Promise<CodeTour>;
	/** Bytes one file may have. Default: `KEMIRI_ARTIFACT_MAX_BYTES`, else 2 GiB. */
	maxFileBytes?: number;
	/** Reads a video's or audio file's duration. Default: `ffprobe` when it is on PATH. */
	probeDuration?: (path: string) => Promise<number | null>;
	now?: () => number;
	/** Every save and delete, for the `artifacts.changed` push. */
	onChange?: (event: ArtifactsChangedEvent) => void;
	log?: (message: string) => void;
};

/** A new artifact ID: time-ordered, so IDs sort like the rows, then random. */
export function newArtifactId(now = Date.now()): string {
	return `${now.toString(36)}-${randomBytes(5).toString("hex")}`;
}

const ARTIFACT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** A file name safe to keep as one path segment: no separators or control characters, never `.` or `..`. */
export function artifactFileName(path: string): string {
	const name = basename(path)
		.replace(/[\u0000-\u001f\u007f/\\]/g, "_")
		.trim();
	return name.length === 0 || name === "." || name === ".." ? "artifact" : name;
}

export class ArtifactStore {
	readonly dataDir: string;
	readonly maxFileBytes: number;
	readonly #validateTour: ArtifactStoreOptions["validateTour"];
	readonly #probeDuration: (path: string) => Promise<number | null>;
	readonly #now: () => number;
	readonly #taskSaveListeners = new Map<string, Set<() => void>>();
	readonly #onChange: ((event: ArtifactsChangedEvent) => void) | undefined;
	readonly #log: (message: string) => void;
	/** The tail of each project's write queue. */
	readonly thumbnails = new ArtifactThumbnails();
	readonly #writes = new Map<string, Promise<unknown>>();
	/** The few rows of each index that chats show, valid for exactly one index file. */
	readonly #chatPageRows = new Map<string, { file: string; rows: Promise<ChatPageRow[]> }>();

	constructor(options: ArtifactStoreOptions) {
		this.dataDir = options.dataDir;
		this.#validateTour = options.validateTour;
		this.maxFileBytes = options.maxFileBytes ?? resolveArtifactMaxBytes();
		this.#probeDuration = options.probeDuration ?? probeDurationSeconds;
		this.#now = options.now ?? Date.now;
		this.#onChange = options.onChange;
		this.#log = options.log ?? (() => undefined);
	}

	dir(projectId: string): string {
		return join(this.dataDir, "projects", projectId, ARTIFACTS_DIR);
	}

	filePath(artifact: Artifact): string {
		const rootId = artifact.id.split("~")[0]!;
		const version = artifact.version ?? 1;
		return version === 1
			? join(this.dir(artifact.projectId), rootId, artifact.name)
			: join(this.dir(artifact.projectId), `${rootId}.versions`, String(version), artifact.name);
	}

	/** One sentence and the first headings of an HTML artifact version, for a card. Undefined for any other file. */
	async pageSummary(artifact: Artifact): Promise<ArtifactPageSummary | undefined> {
		if (artifact.kind !== "text" || !isHtmlArtifact(artifact)) return undefined;
		return readPageSummary(this.filePath(artifact), artifact.note);
	}

	/** Copy a file into the store and record it; a rerun with the same `artifactId` returns the row it saved. */
	async save(input: ArtifactSaveInput): Promise<Artifact> {
		const id = input.artifactId ?? newArtifactId(this.#now());
		if (!ARTIFACT_ID_PATTERN.test(id)) throw new ServerError("bad_request", `Invalid artifact ID "${id}"`);
		const pruned: Artifact[] = [];
		let changed: Artifact | undefined;
		const saved = await this.#write(input.projectId, async (index) => {
			const replay = index.receipts?.[id];
			if (replay !== undefined) {
				const root = index.artifacts.find((row) => row.id === replay.split("~")[0]);
				if (root !== undefined) {
					const snapshot = root.versions?.find((row) => row.id === replay);
					return snapshot === undefined || snapshot.version === root.version
						? withVersions(root) : { ...snapshot, id: root.id };
				}
			}
			// Legacy tool calls used the stable artifact ID as their memoized receipt.
			const legacyReplay = index.artifacts.find((row) => row.id === id);
			if (legacyReplay !== undefined) return withVersions(legacyReplay);
			const name = artifactFileName(input.sourcePath);
			let previous: Artifact | undefined;
			if (input.continueArtifactId !== undefined) {
				previous = index.artifacts.find((row) => row.id === input.continueArtifactId);
				if (previous === undefined) throw new ServerError("unknown_artifact", `No artifact "${input.continueArtifactId}" in this project`, { artifactId: input.continueArtifactId });
			} else {
				const named = index.artifacts.filter((row) => row.name === name);
				previous = named.findLast((row) => {
					if (row.taskId !== input.taskId) return false;
					if (input.taskId !== null) return true;
					const scope = index.conversationScopes?.[row.id] ?? row;
					return scope.threadId === input.threadId && scope.workerId === input.workerId;
				});
				const taskId = input.taskId;
				if (taskId !== null) previous ??= named.findLast((row) => row.laterTaskIds?.includes(taskId));
			}
			input.signal?.throwIfAborted();
			const source = input.sourceFd === undefined ? await stat(input.sourcePath) : fstatSync(input.sourceFd);
			if (!source.isFile()) throw new ServerError("bad_request", `${input.sourcePath} is not a regular file`);
			this.#refuseSize(source.size, input.sourcePath);

			const homeTaskId = previous === undefined ? input.taskId : previous.taskId;
			const madeForTaskId = input.taskId !== null && input.taskId !== homeTaskId ? input.taskId : undefined;
			const priorMetadata = input.continueArtifactId === undefined ? undefined : previous;
			const tags = normalizeTags(input.tags ?? priorMetadata?.tags);
			const showInChat = input.showInChat ?? previous?.showInChat;
			const rootId = previous?.id ?? id;
			const version = (previous?.versionCount ?? previous?.version ?? (previous === undefined ? 0 : 1)) + 1;
			const dir = this.dir(input.projectId);
			const partial = join(dir, `${id}.partial`);
			const final = version === 1 ? join(dir, rootId) : join(dir, `${rootId}.versions`, String(version));
			await mkdir(partial, { recursive: true, mode: 0o700 });
			let artifact: Artifact;
			try {
				const copy = join(partial, name);
				// A copy, never a move: the file stays where the conversation left it.
				if (input.sourceFd === undefined) await copyFile(input.sourcePath, copy, constants.COPYFILE_FICLONE);
				else await pipeline(
					createReadStream(input.sourcePath, { fd: input.sourceFd, autoClose: false, start: 0, end: this.maxFileBytes }),
					createWriteStream(copy, { mode: 0o600 }),
					{ signal: input.signal },
				);
				// The source may have grown since it was measured.
				let tour: CodeTour | undefined;
				if (isTourArtifact({ name })) {
					if (!this.#validateTour) throw new ServerError("bad_request", "Code tours require project files.");
					if (!input.taskId) throw new ServerError("bad_request", "Code tours need a taskId.");
					this.#refuseSize((await stat(copy)).size, input.sourcePath);
					try { tour = await this.#validateTour(input.projectId, JSON.parse(await readFile(copy, "utf8"))); }
					catch (error) { throw new ServerError("bad_request", `Tour refused: ${errorMessage(error)}`); }
					await writeFile(copy, JSON.stringify(tour, null, 2));
				}
				const size = (await stat(copy)).size;
				this.#refuseSize(size, input.sourcePath);
				const mimeType = detectMimeType(name, await readHead(copy));
				const kind = artifactKind(mimeType);
				if (previous?.pinned && (kind !== "text" || !isHtmlArtifact({ name, mimeType }))) {
					throw new ServerError("bad_request", "Unpin this HTML artifact before replacing it with a different file type.");
				}
				const durationSeconds = kind === "video" || kind === "audio" ? await this.#probeDuration(copy) : null;
				artifact = {
					id: rootId,
					version,
					versionCount: version,
					projectId: input.projectId,
					name,
					title: input.title === undefined ? tour?.title ?? priorMetadata?.title ?? null : input.title,
					note: input.note === undefined ? priorMetadata?.note ?? null : input.note,
					kind,
					mimeType,
					size,
					durationSeconds,
					threadId: input.threadId,
					workerId: input.workerId,
					taskId: homeTaskId,
					...(madeForTaskId === undefined ? {} : { madeForTaskId }),
					sourcePath: input.sourcePath,
					...(tags.length === 0 ? {} : { tags }),
					...(showInChat === undefined ? {} : { showInChat }),
					createdAt: new Date(this.#now()).toISOString(),
				};
				await mkdir(join(final, ".."), { recursive: true, mode: 0o700 });
				input.signal?.throwIfAborted();
				await rm(final, { recursive: true, force: true });
				await rename(partial, final);
			} catch (error) {
				await rm(partial, { recursive: true, force: true }).catch(() => undefined);
				throw error;
			}
			const retained = [...(previous === undefined ? [] : snapshots(previous)), { ...artifact, id: `${rootId}~${version}` }];
			if (previous?.living !== undefined) artifact.living = previous.living;
			if (previous?.pinned) artifact.pinned = true;
			const laterTaskIds = previous?.laterTaskIds ?? [];
			if (madeForTaskId !== undefined && !laterTaskIds.includes(madeForTaskId)) artifact.laterTaskIds = [...laterTaskIds, madeForTaskId];
			else if (laterTaskIds.length > 0) artifact.laterTaskIds = laterTaskIds;
			if (previous?.taskId === null && (previous.threadId !== input.threadId || previous.workerId !== input.workerId)) {
				(index.conversationScopes ??= {})[rootId] ??= { threadId: previous.threadId, workerId: previous.workerId };
			}
			const versionLimit = artifact.living === undefined ? ARTIFACT_VERSION_LIMIT : ARTIFACT_LIVING_VERSION_LIMIT;
			if (artifact.pinned) artifact.versions = retained;
			else {
				pruned.push(...retained.slice(0, -versionLimit));
				artifact.versions = retained.slice(-versionLimit);
			}
			if (previous !== undefined) index.artifacts.splice(index.artifacts.indexOf(previous), 1);
			index.artifacts.push(artifact);
			(index.receipts ??= {})[id] = `${rootId}~${version}`;
			if (input.taskId && input.liveRun) {
				index.taskSaves ??= [];
				index.taskSaves.push({ id, taskId: input.taskId, ...input.liveRun, at: artifact.createdAt });
			}
			changed = artifact;
			return artifact;
		});
		if (changed !== undefined) {
			this.#emit({ type: "artifacts.changed", projectId: input.projectId, artifact: changed, deleted: false });
			if (input.taskId && input.liveRun) for (const listener of this.#taskSaveListeners.get(input.projectId) ?? []) {
    try { listener(); } catch (error) { this.#log(`artifacts: task save listener failed: ${errorMessage(error)}`); }
   }
		}
		// Publish before pruning: failure/crash may retain extra bytes, never lose referenced bytes.
		for (const snapshot of pruned) {
			if ((snapshot.version ?? 1) === 1) {
				const file = this.filePath(snapshot);
				await Promise.all([removePreviews(file), removePagePictures(file), removePageSummary(file)]).catch(() => {});
			}
			await rm((snapshot.version ?? 1) === 1 ? this.filePath(snapshot) : dirname(this.filePath(snapshot)), { force: true, recursive: true }).catch((error: unknown) => this.#log(`artifacts: prune failed: ${errorMessage(error)}`));
		}
		return saved;
	}

	async taskSaves(projectId: string): Promise<readonly TaskArtifactSave[]> {
		return (await this.#read(projectId)).taskSaves ?? [];
	}

	watchTaskSaves(projectId: string, listener: () => void): () => void {
		const listeners = this.#taskSaveListeners.get(projectId) ?? new Set();
		this.#taskSaveListeners.set(projectId, listeners);
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
			if (!listeners.size) this.#taskSaveListeners.delete(projectId);
		};
	}

	/** Newest first, narrowed by every filter given. Task-scoped lists and catalogues are uncapped by default. */
	async list(projectId: string, filter: ArtifactListFilter = {}): Promise<Artifact[]> {
		return (await this.listTaskEvidence(projectId, filter, [])).artifacts;
	}

	/** Part proof counts are computed before limits and filters, from the same catalogue read as the list. */
	async listTaskEvidence(projectId: string, filter: ArtifactListFilter, partIds: readonly string[]): Promise<{ artifacts: Artifact[]; partProof?: PartProofCount[] }> {
		const index = await this.#read(projectId);
		const proofByPart = new Map<string, PartProofCount>(partIds.map(partId => [partId, { partId, images: 0, videos: 0, html: 0, files: 0 }]));
		const matching: Artifact[] = [];
		for (const artifact of index.artifacts) {
			const attributedParts = proofByPart.size ? [artifact.taskId, ...(artifact.laterTaskIds ?? [])]
				.filter((id): id is string => id !== null && proofByPart.has(id)) : [];
			if (attributedParts.length) {
				const kind = artifact.kind === "image" ? "images" : artifact.kind === "video" ? "videos" : isHtmlArtifact(artifact) ? "html" : "files";
				for (const partId of attributedParts) proofByPart.get(partId)![kind]++;
			}
			if ((filter.artifactId === undefined || artifact.id === filter.artifactId) &&
				(filter.threadId === undefined || artifact.threadId === filter.threadId) &&
				(filter.workerId === undefined || artifact.workerId === filter.workerId) &&
				(filter.taskId === undefined || artifact.taskId === filter.taskId || artifact.laterTaskIds?.includes(filter.taskId) || attributedParts.length)) {
				matching.push(attributedParts.length ? { ...artifact, partIds: attributedParts } : artifact);
			}
		}
		const limit = filter.limit ?? (filter.taskId === undefined && !filter.catalogue ? DEFAULT_ARTIFACT_LIST_LIMIT : undefined);
		const artifacts = matching.reverse().slice(0, limit).map(filter.catalogue ? ({ versions: _versions, ...latest }) => latest : withVersions);
		return { artifacts, ...(proofByPart.size ? { partProof: [...proofByPart.values()] } : {}) };
	}

	/**
	 * The versions chats show, oldest save first. The index is read once and again only when its file is another one, so
	 * a request costs one `stat`. A write through this store hands over the rows without reading the file back.
	 */
	async chatPageRows(projectId: string): Promise<readonly ChatPageRow[]> {
		const file = await this.#indexFile(projectId);
		const known = this.#chatPageRows.get(projectId);
		if (known?.file === file) return known.rows;
		const rows = this.#read(projectId).then(({ artifacts }) => chatPageRows(artifacts));
		this.#chatPageRows.set(projectId, { file, rows });
		rows.catch(() => { if (this.#chatPageRows.get(projectId)?.rows === rows) this.#chatPageRows.delete(projectId); });
		return rows;
	}

	/** Every write replaces the index with a new file, so these tell two states apart. */
	async #indexFile(projectId: string): Promise<string> {
		const info = await stat(join(this.dir(projectId), ARTIFACTS_INDEX_FILE), { bigint: true }).catch(() => undefined);
		return info === undefined ? "none" : `${info.ino}:${info.mtimeNs}:${info.size}`;
	}

	/** Uncapped latest rows for cross-project paging. Only hydrate version metadata on the page. */
	async libraryRows(projectId: string): Promise<Artifact[]> {
		return (await this.#read(projectId)).artifacts;
	}

	async get(projectId: string, artifactId: string): Promise<Artifact | undefined> {
		const [rootId, version] = artifactId.split("~");
		const artifact = (await this.#read(projectId)).artifacts.find((row) => row.id === rootId);
		if (artifact === undefined) return undefined;
		return version === undefined ? withVersions(artifact) : snapshots(artifact).find((row) => row.id === artifactId);
	}

	async require(projectId: string, artifactId: string): Promise<Artifact> {
		const artifact = await this.get(projectId, artifactId);
		if (artifact === undefined) {
			throw new ServerError("unknown_artifact", `No artifact "${artifactId}" in this project`, { artifactId });
		}
		return artifact;
	}

	/** Update catalogue metadata without changing the latest-save time. */
	async update(projectId: string, artifactId: string, changes: { tags?: readonly string[] | undefined; living?: boolean | undefined; pinned?: boolean | undefined }): Promise<Artifact> {
		if (changes.tags === undefined && changes.living === undefined && changes.pinned === undefined) throw new ServerError("bad_request", "Give tags, living or pinned to update an artifact.");
		const artifact = await this.#write(projectId, (index) => {
			const row = index.artifacts.find((candidate) => candidate.id === artifactId);
			if (row === undefined) throw new ServerError("unknown_artifact", `No artifact "${artifactId}" in this project`, { artifactId });
			if (changes.pinned === true) {
				if (row.kind !== "text" || !isHtmlArtifact(row)) throw new ServerError("bad_request", "Only HTML artifacts can be pinned.");
				row.pinned = true;
			} else if (changes.pinned === false) delete row.pinned;
			if (changes.tags !== undefined) {
				const tags = normalizeTags(changes.tags);
				const latest = row.versions?.at(-1);
				for (const snapshot of latest === undefined ? [row] : [row, latest]) {
					if (tags.length === 0) delete snapshot.tags;
					else snapshot.tags = tags;
				}
			}
			if (changes.living === true) row.living ??= { since: new Date(this.#now()).toISOString() };
			else if (changes.living === false) delete row.living;
			return withVersions(row);
		});
		this.#emit({ type: "artifacts.changed", projectId, artifact, deleted: false });
		return artifact;
	}

	/** Remove only the affected versions. Keep version numbers stable when the newest save disappears. */
	async removeCoordinator(projectId: string, threads: Set<string>, tasks: Set<string>, chats: Set<number>) {
		const events = await this.#write(projectId, async index => {
			const events: { artifact: Artifact; deleted?: true }[] = [];
			const removed = new Set<string>();
			const kept: Artifact[] = [];
			for (const artifact of index.artifacts) {
				const all = snapshots(artifact);
				const versions = all.filter(v => !threads.has(v.threadId) && !tasks.has(v.madeForTaskId ?? v.taskId ?? ""));
				const later = artifact.laterTaskIds?.filter(key => !tasks.has(key));
				if (versions.length === all.length && later?.length === artifact.laterTaskIds?.length && !tasks.has(artifact.taskId ?? "")) {
					kept.push(artifact);
					continue;
				}
				if (!ARTIFACT_ID_PATTERN.test(artifact.id)) throw new Error("Invalid artifact ID");
				for (const version of all) if (!versions.includes(version)) {
					removed.add(version.id);
					const path = (version.version ?? 1) === 1 ? join(this.dir(projectId), artifact.id)
						: join(this.dir(projectId), `${artifact.id}.versions`, String(version.version));
					await rm(path, { recursive: true, force: true });
				}
				const latest = versions.at(-1);
				if (!latest) {
					await rm(join(this.dir(projectId), `${artifact.id}.versions`), { recursive: true, force: true });
					events.push({ artifact, deleted: true });
					continue;
				}
				for (const row of versions) if (tasks.has(row.taskId ?? "")) row.taskId = null;
				const next: Artifact = { ...latest, id: artifact.id, versions, versionCount: artifact.versionCount ?? artifact.version ?? 1,
					...(later ? { laterTaskIds: later } : {}), ...(artifact.pinned ? { pinned: true } : {}), ...(artifact.living ? { living: artifact.living } : {}) };
				kept.push(next);
				events.push({ artifact: next });
			}
			index.artifacts = kept;
			for (const [key, address] of Object.entries(index.receipts ?? {})) if (removed.has(address)) delete index.receipts![key];
			for (const [key, scope] of Object.entries(index.conversationScopes ?? {})) if (threads.has(scope.threadId) || !kept.some(a => a.id === key)) delete index.conversationScopes![key];
			if (index.taskSaves) index.taskSaves = index.taskSaves.filter(row => !tasks.has(row.taskId) && !chats.has(row.conversationId));
			return events;
		});
		for (const event of events) this.#emit({ type: "artifacts.changed", projectId, deleted: false, ...event });
	}

	/** Drop the row, then the bytes; a crash between them leaves an unlisted directory, never a row without bytes. */
	async delete(projectId: string, artifactId: string): Promise<Artifact> {
		const artifact = await this.#write(projectId, (index) => {
			const at = index.artifacts.findIndex((candidate) => candidate.id === artifactId);
			if (at === -1) {
				throw new ServerError("unknown_artifact", `No artifact "${artifactId}" in this project`, { artifactId });
			}
			for (const [receipt, address] of Object.entries(index.receipts ?? {})) {
				if (address.split("~")[0] === artifactId) delete index.receipts![receipt];
			}
			if (index.conversationScopes !== undefined) delete index.conversationScopes[artifactId];
			return index.artifacts.splice(at, 1)[0] as Artifact;
		});
		for (const directory of [artifact.id, `${artifact.id}.versions`]) {
			await rm(join(this.dir(projectId), directory), { recursive: true, force: true }).catch((error: unknown) => {
				this.#log(`project ${projectId}: could not remove artifact ${artifact.id}: ${errorMessage(error)}`);
			});
		}
		this.#emit({ type: "artifacts.changed", projectId, artifact, deleted: true });
		return artifact;
	}

	#refuseSize(size: number, path: string): void {
		if (size > this.maxFileBytes) {
			throw new ServerError(
				"bad_request",
				`${path} is ${size} bytes, over the ${this.maxFileBytes} byte limit for one artifact`,
			);
		}
	}

	async #read(projectId: string): Promise<ArtifactIndex> {
		const value = (await readJsonFile(join(this.dir(projectId), ARTIFACTS_INDEX_FILE))) as ArtifactIndex | undefined;
		return value === undefined ? { version: 1, artifacts: [] } : { ...value, version: 1, artifacts: value.artifacts ?? [] };
	}

	async #write<T>(projectId: string, change: (index: ArtifactIndex) => T | Promise<T>): Promise<T> {
		const previous = this.#writes.get(projectId) ?? Promise.resolve();
		const next = previous
			.catch(() => undefined)
			.then(async () => {
				const index = await this.#read(projectId);
				const result = await change(index);
				await writeJsonFile(join(this.dir(projectId), ARTIFACTS_INDEX_FILE), index);
				if (this.#chatPageRows.has(projectId)) {
					this.#chatPageRows.set(projectId, { file: await this.#indexFile(projectId), rows: Promise.resolve(chatPageRows(index.artifacts)) });
				}
				return result;
			});
		this.#writes.set(projectId, next);
		return next;
	}

	#emit(event: ArtifactsChangedEvent): void {
		try {
			this.#onChange?.(event);
		} catch (error) {
			this.#log(`artifacts: change listener failed: ${errorMessage(error)}`);
		}
	}
}

async function readHead(path: string, bytes = 4096): Promise<Uint8Array> {
	const handle = await open(path, "r");
	try {
		const buffer = new Uint8Array(bytes);
		const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
		return buffer.subarray(0, bytesRead);
	} finally {
		await handle.close();
	}
}

// --- signed URLs ---------------------------------------------------------------------------------------------------

export type ArtifactDisposition = "inline" | "attachment";

/** The HMAC secret, created on first use and kept in the data directory so URLs survive a restart. */
export async function loadOrCreateArtifactSecret(dataDir: string): Promise<Buffer> {
	const path = join(dataDir, ARTIFACTS_SECRET_FILE);
	for (let attempt = 0; attempt < 2; attempt += 1) {
		let corrupt = false;
		try {
			const text = (await readFile(path, "utf8")).trim();
			if (/^[0-9a-f]{64}$/.test(text)) return Buffer.from(text, "hex");
			corrupt = true;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
		const secret = randomBytes(32);
		try {
			await writeFileAtomic(path, `${secret.toString("hex")}\n`, { mode: 0o600, exclusive: !corrupt });
			return secret;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
	}
	throw new Error(`Could not read or create artifact signing secret at ${path}`);
}

export class ArtifactUrlSigner {
	readonly #secret: Buffer;
	readonly #now: () => number;
	readonly ttlMs: number;
	readonly #sessionActive: ((sessionId: string) => boolean) | undefined;
	readonly #required: (() => boolean) | undefined;
	readonly #streams = new Map<string, Set<() => void>>();

	constructor(options: {
		secret: Buffer;
		now?: () => number;
		ttlMs?: number;
		sessionActive?: (sessionId: string) => boolean;
		required?: () => boolean;
	}) {
		this.#sessionActive = options.sessionActive;
		this.#required = options.required;
		this.#secret = options.secret;
		this.#now = options.now ?? Date.now;
		this.ttlMs = options.ttlMs ?? DEFAULT_ARTIFACT_URL_TTL_MS;
	}

	/** A path with its token, to put after the backend's origin, and when it stops working. */
	sign(
		projectId: string,
		artifactId: string,
		disposition: ArtifactDisposition,
		sessionId?: string,
	): { path: string; expiresAt: string } {
		const expires = Math.floor((this.#now() + this.ttlMs) / 1000);
		const flag = disposition === "attachment" ? "a" : "i";
		if (sessionId && !this.#sessionActive?.(sessionId)) throw new ServerError("auth_revoked", "auth_revoked");
		if (!sessionId && this.#required?.()) throw new ServerError("auth_required", "auth_required");
		const token = sessionId
			? `v2.${expires}.${flag}.${sessionId}.${this.#mac(projectId, artifactId, expires, flag, sessionId).toString("base64url")}`
			: `${expires}.${flag}.${this.#mac(projectId, artifactId, expires, flag).toString("base64url")}`;
		return {
			path: `/artifacts/${encodeURIComponent(projectId)}/${encodeURIComponent(artifactId)}?token=${token}`,
			expiresAt: new Date(expires * 1000).toISOString(),
		};
	}

	/** The disposition a valid, unexpired token grants for this artifact, or undefined. */
	verify(projectId: string, artifactId: string, token: string | null): ArtifactDisposition | undefined {
		if (token === null) return undefined;
		const sessionId = this.sessionId(token);
		if (sessionId && !this.#sessionActive?.(sessionId)) return undefined;
		if (!sessionId && this.#required?.()) return undefined;
		const match = sessionId
			? /^v2\.(\d{1,12})\.([ia])\.[a-f0-9]{32}\.([A-Za-z0-9_-]{43})$/.exec(token)
			: /^(\d{1,12})\.([ia])\.([A-Za-z0-9_-]{43})$/.exec(token);
		if (match === null) return undefined;
		const expires = Number(match[1]);
		const flag = match[2] as "i" | "a";
		const given = Buffer.from(match[3] as string, "base64url");
		// The last of 43 base64url characters carries only 4 bits of the 32-byte MAC, so decoding alone would accept
		// several spellings of one token: insist on the canonical one.
		if (given.toString("base64url") !== match[3]) return undefined;
		const expected = this.#mac(projectId, artifactId, expires, flag, sessionId);
		if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
		if (expires * 1000 <= this.#now()) return undefined;
		return flag === "a" ? "attachment" : "inline";
	}

	sessionId(token: string | null): string | undefined {
		return token?.match(/^v2\.\d{1,12}\.[ia]\.([a-f0-9]{32})\.[A-Za-z0-9_-]{43}$/)?.[1];
	}
	revoke(sessionId: string) {
		for (const abort of this.#streams.get(sessionId) ?? []) abort();
		this.#streams.delete(sessionId);
	}
	stream(file: Blob, sessionId: string | undefined): ReadableStream<Uint8Array> {
		if (!sessionId) return file.stream();
		const reader = file.stream().getReader();
		const streams = this.#streams.get(sessionId) ?? new Set<() => void>();
		this.#streams.set(sessionId, streams);
		let abort: () => void;
		const cleanup = () => {
			streams.delete(abort);
			if (!streams.size) this.#streams.delete(sessionId);
		};
		return new ReadableStream<Uint8Array>({
			start: (controller) => {
				abort = () => {
					void reader.cancel().catch(() => {});
					controller.error(new Error("auth_revoked"));
					cleanup();
				};
				streams.add(abort);
			},
			pull: async (controller) => {
				try {
					if (!this.#sessionActive?.(sessionId)) {
						abort();
						return;
					}
					const { done, value } = await reader.read();
					if (done) {
						controller.close();
						cleanup();
					} else controller.enqueue(value);
				} catch {
					cleanup();
					controller.error(new Error("artifact_stream_closed"));
				}
			},
			cancel: async () => {
				cleanup();
				await reader.cancel();
			},
		});
	}
	#mac(projectId: string, artifactId: string, expires: number, flag: string, sessionId?: string): Buffer {
		const payload = sessionId
			? `artifact-v2\n${projectId}\n${artifactId}\n${expires}\n${flag}\n${sessionId}`
			: `artifact\n${projectId}\n${artifactId}\n${expires}\n${flag}`;
		return createHmac("sha256", this.#secret).update(payload).digest();
	}
}

/**
 * Legacy optional/off origin derivation, for migration compatibility only: `KEMIRI_PUBLIC_URL` when set,
 * else the proxy's `X-Forwarded-Proto`/`X-Forwarded-Host` (Caddy sets both), else the request's own.
 */
export function requestOrigin(
	request: Request,
	env: Readonly<Record<string, string | undefined>> = serverSettings,
): string {
	const configured = env.KEMIRI_PUBLIC_URL?.trim();
	if (configured !== undefined && configured.length > 0) {
		const origin = normalizeOrigin(configured);
		if (origin !== undefined) return origin;
	}
	const url = new URL(request.url);
	const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
	const host =
		request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ?? request.headers.get("host") ?? url.host;
	return (
		normalizeOrigin(`${proto === "https" || proto === "http" ? proto : url.protocol.slice(0, -1)}://${host}`) ??
		url.origin
	);
}

// --- HTTP ----------------------------------------------------------------------------------------------------------

export const ARTIFACT_PATH_PREFIX = "/artifacts/";

/** CORS headers for an allowed browser origin; none for a request without one or from another origin. */
function corsHeaders(request: Request, allowedOrigins: readonly string[], exactOrigins = true): Record<string, string> {
	const origin = request.headers.get("origin");
	const headers: Record<string, string> = {
		vary: "Origin",
		"cache-control": "private, no-store",
		"referrer-policy": "no-referrer",
		"x-content-type-options": "nosniff",
	};
	if (origin === null || !isOriginAllowed(origin, allowedOrigins, exactOrigins)) return headers;
	return {
		...headers,
		"access-control-allow-origin": normalizeOrigin(origin) as string,
		"access-control-expose-headers": "Accept-Ranges, Content-Disposition, Content-Length, Content-Range, Content-Type",
	};
}

/** `filename` for ASCII clients and `filename*` with the real name. */
function contentDisposition(disposition: ArtifactDisposition, name: string): string {
	const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
	return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** One `bytes=` range of a file of `size` bytes, inclusive; `null` when unsatisfiable, `undefined` to send it all. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | null | undefined {
	if (header === null) return undefined;
	const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (match === null) return undefined;
	const [, from = "", to = ""] = match;
	if (from === "" && to === "") return undefined;
	if (from === "") {
		const suffix = Number(to);
		if (suffix === 0 || size === 0) return null;
		return { start: Math.max(0, size - suffix), end: size - 1 };
	}
	const start = Number(from);
	if (start >= size) return null;
	const end = to === "" ? size - 1 : Math.min(Number(to), size - 1);
	if (end < start) return null;
	return { start, end };
}

/**
 * Answers `GET`/`HEAD`/`OPTIONS /artifacts/<projectId>/<artifactId>?token=…`, or undefined for any other path. A
 * missing, tampered or expired token is 403 before anything about the artifact is read.
 */
export async function serveArtifact(
	request: Request,
	options: {
		store: ArtifactStore;
		signer: ArtifactUrlSigner;
		allowedOrigins: readonly string[];
		exactOrigins?: boolean;
		log?: (message: string) => void;
	},
): Promise<Response | undefined> {
	const url = new URL(request.url);
	if (!url.pathname.startsWith(ARTIFACT_PATH_PREFIX)) return undefined;
	const cors = corsHeaders(request, options.allowedOrigins, options.exactOrigins);
	const text = (status: number, body: string, extra: Record<string, string> = {}): Response =>
		new Response(body, { status, headers: { ...cors, "content-type": "text/plain; charset=utf-8", ...extra } });

	if (request.method === "OPTIONS") {
		return new Response(null, {
			status: 204,
			headers: {
				...cors,
				...("access-control-allow-origin" in cors
					? {
							"access-control-allow-methods": "GET, HEAD, OPTIONS",
							"access-control-allow-headers": "Range",
							"access-control-max-age": "600",
						}
					: {}),
			},
		});
	}
	if (request.method !== "GET" && request.method !== "HEAD")
		return text(405, "Method not allowed", { allow: "GET, HEAD, OPTIONS" });

	const parts = url.pathname.slice(ARTIFACT_PATH_PREFIX.length).split("/");
	if (parts.length !== 2) return text(404, "Not found");
	let projectId: string;
	let artifactId: string;
	try {
		projectId = decodeURIComponent(parts[0] as string);
		artifactId = decodeURIComponent(parts[1] as string);
	} catch {
		return text(404, "Not found");
	}
	const disposition = options.signer.verify(projectId, artifactId, url.searchParams.get("token"));
	if (disposition === undefined) return text(403, "Invalid or expired artifact token");

	try {
		const artifact = await options.store.get(projectId, artifactId);
		const file = artifact === undefined ? undefined : Bun.file(options.store.filePath(artifact));
		if (artifact === undefined || file === undefined || !(await file.exists())) return text(404, "No such artifact");

		if (options.signer.verify(projectId, artifactId, url.searchParams.get("token")) === undefined)
			return text(403, "Invalid or expired artifact token");
		const sessionId = options.signer.sessionId(url.searchParams.get("token"));
		const rendition = url.searchParams.get("rendition");
		if (rendition && disposition === "inline") {
			const picture = await mediaPreview(options.store.filePath(artifact), artifact, rendition, request.method === "GET");
			if (!picture) return text(404, "No preview");
			if (!options.signer.verify(projectId, artifactId, url.searchParams.get("token"))) return text(403, "Expired token");
			return new Response(request.method === "HEAD" ? null : options.signer.stream(picture, sessionId), { headers: {
				...cors, "content-type": "image/jpeg", "content-length": String(picture.size), "cache-control": "private, no-store", "x-content-type-options": "nosniff",
			} });
		}
		const size = url.searchParams.get("preview");
		if (size === "1" || size === "large") {
			if (artifact.kind !== "text" || !isHtmlArtifact(artifact)) return text(404, "No preview");
			const preview = await options.store.thumbnails.find(options.store.filePath(artifact), request.method === "GET", size === "large" ? "large" : "small");
			if (options.signer.verify(projectId, artifactId, url.searchParams.get("token")) === undefined)
				return text(403, "Invalid or expired artifact token");
			if (!preview) return text(404, "No preview");
			const picture = Bun.file(preview);
			if (!(await picture.exists())) return text(404, "No preview");
			return new Response(request.method === "HEAD" ? null : options.signer.stream(picture, sessionId), {
				headers: { ...cors, "content-type": "image/webp", "content-length": String(picture.size),
					"content-security-policy": "sandbox; default-src 'none'" },
			});
		}
		const fileSize = file.size;
		const headers: Record<string, string> = {
			...cors,
			"content-type": artifact.mimeType.startsWith("text/") ? `${artifact.mimeType}; charset=utf-8` : artifact.mimeType,
			"content-disposition": contentDisposition(
				["text/html", "image/svg+xml"].includes(artifact.mimeType) ? "attachment" : disposition,
				artifact.name,
			),
			"accept-ranges": "bytes",
			"cache-control": "private, no-store",
			"referrer-policy": "no-referrer",
			"x-content-type-options": "nosniff",
			// An HTML or SVG artifact must not run script on the backend's origin.
			"content-security-policy":
				"sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'",
		};
		const range = parseRange(request.headers.get("range"), fileSize);
		if (range === null) return text(416, "Range not satisfiable", { "content-range": `bytes */${fileSize}` });
		// Read small text responses before committing headers. A disk/read failure must be an HTTP
		// error with CORS, not a rejected body after a promised Content-Length ("Failed to fetch").
		const start = range?.start ?? 0;
		const end = range?.end ?? fileSize - 1;
		const length = Math.max(0, end - start + 1);
		if (artifact.kind === "text" && length <= 256 * 1024 && request.method !== "HEAD") {
			const bytes = await file.slice(start, end + 1).arrayBuffer();
			if (bytes.byteLength !== length) throw new Error("artifact_size_changed");
			if (options.signer.verify(projectId, artifactId, url.searchParams.get("token")) === undefined)
				return text(403, "Invalid or expired artifact token");
			headers["content-length"] = String(bytes.byteLength);
			if (range) headers["content-range"] = `bytes ${start}-${end}/${fileSize}`;
			return new Response(bytes, { status: range ? 206 : 200, headers });
		}
		if (range === undefined) {
			headers["content-length"] = String(fileSize);
			return new Response(request.method === "HEAD" ? null : options.signer.stream(file, sessionId), {
				status: 200,
				headers,
			});
		}
		headers["content-range"] = `bytes ${range.start}-${range.end}/${fileSize}`;
		headers["content-length"] = String(range.end - range.start + 1);
		return new Response(
			request.method === "HEAD" ? null : options.signer.stream(file.slice(range.start, range.end + 1), sessionId),
			{ status: 206, headers },
		);
	} catch {
		options.log?.(`artifacts: could not read ${projectId}/${artifactId}`);
		return text(500, "The backend could not read this artifact. Retry or save the file again.");
	}
}
