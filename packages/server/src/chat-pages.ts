/**
 * The pages each chat shows as cards (`chat-pages`): which ones, where they stand in time, and pushes when that changes.
 *
 * Both answers and pushes come from the same rows, so the apps never decide what belongs to a chat. The rows come from
 * the store's small derived list, never from a scan of the artifact index.
 */
import type { ArtifactsChatPagesChangedEvent, ArtifactsChatPagesRequest, ChatPage, ThreadSummary } from "@kemiri/protocol";
import { noteSentence } from "./artifact-page-summary.ts";
import { PAGE_PICTURE_HEIGHT, PAGE_PICTURE_WIDTH } from "./artifact-page-renderer.ts";
import type { ArtifactStore } from "./artifacts.ts";
import type { ChatPageRow } from "./chat-page-rows.ts";
import { errorMessage, ServerError } from "./errors.ts";

const DEFAULT_LIMIT = 50;

export type FinishedJob = { threadId: string; title: string; parentThreadId: string; finishes: readonly string[] };
export type ChatPagesOptions = {
	artifacts: ArtifactStore;
	/** Jobs that reported to their parent chat at least once, with the times they did, oldest first. */
	finishedJobs: (projectId: string) => Promise<FinishedJob[]>;
	taskTitles: (projectId: string, taskIds: ReadonlySet<string>) => Promise<ReadonlyMap<string, string>>;
	log: (message: string) => void;
};
type PlacedRow = ChatPageRow & { at: string; job: ChatPage["job"] };
type Listener = (event: ArtifactsChatPagesChangedEvent) => void;
/** What the listeners of one chat know: every row of it, as last pushed or answered. */
type WatchedChat = { projectId: string; threadId: string; listeners: Set<Listener>; known: Map<string, string>; work: Promise<void> };

export class ChatPages {
	readonly #options: ChatPagesOptions;
	readonly #watched = new Map<string, WatchedChat>();
	readonly #jobStates = new Map<string, string>();

	constructor(options: ChatPagesOptions) { this.#options = options; }

	/** One range of a chat's pages, newest first. `listener` hears about every later change to the chat. */
	async list(request: Pick<ArtifactsChatPagesRequest, "projectId" | "threadId" | "since" | "before" | "limit">, listener?: Listener): Promise<{ pages: ChatPage[]; nextBefore: string | null }> {
		const { projectId, threadId } = request;
		const [since, before] = [instant(request.since), instant(request.before)];
		if (listener) await this.#watch(projectId, threadId, listener);
		const rows = (await this.#rows(projectId, threadId))
			.filter(({ at }) => (since === undefined || Date.parse(at) >= since) && (before === undefined || Date.parse(at) < before))
			.reverse();
		let end = Math.min(request.limit ?? DEFAULT_LIMIT, rows.length);
		// A time cannot point between two pages of the same instant, for example those of one job.
		while (end > 0 && end < rows.length && rows[end - 1]!.at === rows[end]!.at) end++;
		return { pages: await this.#pages(projectId, rows.slice(0, end)), nextBefore: end < rows.length ? rows[end - 1]!.at : null };
	}

	forget(listener: Listener): void {
		for (const [key, chat] of this.#watched) {
			chat.listeners.delete(listener);
			if (!chat.listeners.size) this.#watched.delete(key);
		}
	}

	/** An artifact was saved, changed, pruned or deleted. */
	artifactsChanged(projectId: string): void {
		for (const chat of this.#watched.values()) if (chat.projectId === projectId) this.#refresh(chat);
	}

	/** Threads change many times a minute. Only a job that finished, moved or changed its name moves pages. */
	threadsChanged(projectId: string, threads: readonly ThreadSummary[]): void {
		const state = JSON.stringify(threads.flatMap(({ id, title, kind, parentThreadId, finishedAt }) =>
			kind === "job" || finishedAt ? [[id, title, kind, parentThreadId, finishedAt]] : []));
		if (this.#jobStates.get(projectId) === state) return;
		this.#jobStates.set(projectId, state);
		this.artifactsChanged(projectId);
	}

	async #watch(projectId: string, threadId: string, listener: Listener): Promise<void> {
		const key = JSON.stringify([projectId, threadId]);
		let chat = this.#watched.get(key);
		if (chat) { chat.listeners.add(listener); return chat.work; }
		const added: WatchedChat = chat = { projectId, threadId, listeners: new Set([listener]), known: new Map(), work: Promise.resolve() };
		this.#watched.set(key, added);
		const first = this.#rows(projectId, threadId).then(rows => { added.known = fingerprints(rows); });
		added.work = first.catch(() => {});
		try { await first; } catch (error) {
			if (this.#watched.get(key) === added) this.#watched.delete(key);
			throw error;
		}
	}

	/** One comparison at a time per chat, so pushes keep the order of the changes. */
	#refresh(chat: WatchedChat): void {
		chat.work = chat.work.then(async () => {
			const rows = await this.#rows(chat.projectId, chat.threadId);
			const current = fingerprints(rows);
			const changed = rows.filter(row => chat.known.get(row.id) !== current.get(row.id));
			const removed = [...chat.known.keys()].filter(id => !current.has(id));
			if (!changed.length && !removed.length) return;
			const pages = await this.#pages(chat.projectId, changed);
			chat.known = current;
			const event = { type: "artifacts.chatPages.changed", projectId: chat.projectId, threadId: chat.threadId, pages, removed } as const;
			for (const listener of [...chat.listeners]) {
				try { listener(event); } catch (error) { this.#options.log(`chat pages: listener failed: ${errorMessage(error)}`); }
			}
		}).catch((error: unknown) => this.#options.log(`chat pages: ${errorMessage(error)}`));
	}

	/** Every row of a chat in the order it shows them, oldest first. */
	async #rows(projectId: string, threadId: string): Promise<PlacedRow[]> {
		const [rows, jobs] = await Promise.all([this.#options.artifacts.chatPageRows(projectId), this.#options.finishedJobs(projectId)]);
		const children = new Map(jobs.flatMap(job => job.parentThreadId === threadId ? [[job.threadId, job]] : []));
		return rows.flatMap((row): PlacedRow[] => {
			const { createdAt, threadId: owner } = row.artifact;
			if (owner === threadId) return [{ ...row, at: createdAt, job: null }];
			const job = children.get(owner);
			// A job can work again and finish again. Its first report after the save brought the page.
			const at = job?.finishes.find(time => time >= createdAt);
			return job && at ? [{ ...row, at, job: { threadId: job.threadId, title: job.title } }] : [];
		}).sort((left, right) => left.at.localeCompare(right.at)); // Stable: equal times keep the order of the saves.
	}

	async #pages(projectId: string, rows: readonly PlacedRow[]): Promise<ChatPage[]> {
		const taskIds = new Set(rows.flatMap(({ artifact }) => madeFor(artifact) ?? []));
		const titles = taskIds.size ? await this.#options.taskTitles(projectId, taskIds) : new Map<string, string>();
		return Promise.all(rows.map(async (row): Promise<ChatPage> => {
			const { artifact, job, at } = row;
			// The first save of an old artifact has the plain ID in the index. The address is always explicit here.
			const summary = await this.#options.artifacts.pageSummary(artifact);
			const taskId = madeFor(artifact);
			const picture = summary !== undefined && !await this.#options.artifacts.thumbnails.unavailable(this.#options.artifacts.filePath(artifact), artifact.size);
			const sentence = summary === undefined ? noteSentence(artifact.note) : summary.sentence;
			return {
				id: row.id, artifactId: row.id.split("~")[0]!, version: row.version, at, savedAt: artifact.createdAt,
				title: row.title, sentence: sentence || null, headings: summary?.headings ?? [],
				name: artifact.name, kind: artifact.kind, mimeType: artifact.mimeType, size: artifact.size, durationSeconds: artifact.durationSeconds,
				picture: picture ? { width: PAGE_PICTURE_WIDTH, height: PAGE_PICTURE_HEIGHT } : null,
				workerId: artifact.workerId, taskId, taskTitle: (taskId !== null && titles.get(taskId)) || null,
				group: job ? `job:${job.threadId}:${at}` : taskId !== null ? `task:${taskId}` : `page:${row.id.split("~")[0]}`,
				latestVersion: row.latestVersion, pinned: row.pinned, job,
			};
		}));
	}
}

function madeFor(artifact: ChatPageRow["artifact"]): string | null { return artifact.madeForTaskId ?? artifact.taskId; }

function fingerprints(rows: readonly PlacedRow[]): Map<string, string> {
	return new Map(rows.map(({ id, at, title, job, latestVersion, pinned, artifact }) =>
		[id, JSON.stringify([at, job, latestVersion, pinned, title, artifact.note, madeFor(artifact)])]));
}

function instant(value: string | undefined): number | undefined {
	if (value === undefined) return undefined;
	const time = Date.parse(value);
	if (Number.isNaN(time)) throw new ServerError("bad_request", `Not a time: ${value}`);
	return time;
}
