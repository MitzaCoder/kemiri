/**
 * Project storage: what a project's worker workspaces and background-thread checkouts take on disk, and removing the
 * finished ones (`projects.storage`, `projects.storage.clean`).
 *
 * The items are the directories themselves, not the records: main's worker workspaces (`<project>/workspaces/<worker>`),
 * each thread's checkout (`<project>/threads/<thread>/checkout`) and its workers' workspaces
 * (`<project>/threads/<thread>/workers/<worker>`). A directory whose worker the list no longer remembers is listed too,
 * since that is exactly what piles up. Cleanup requires a known, inactive worker, a closed task (or no task),
 * and read-only proof of landing. Thread checkouts are only removed by explicit thread archival. Sizes come from an
 * asynchronous walk and are cached for a few minutes, so a request never blocks the event loop on a big tree.
 */
import { MAIN_THREAD_ID, type StorageItem, type BoardTask } from "@kemiri/protocol";
import type { Dirent } from "node:fs";
import { lstat, readdir, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { InboxDoc, LiveDoc, type ConversationId } from "@earendil-works/pi-durable";
import { BoardDoc } from "./board.ts";
import { readForgottenWorkspaceRecords } from "./worker-workspace-history.ts";
import { CLEANUP_TIMEOUT_MS, workspaceWorkReason } from "./workspace-cleanup.ts";
import { errorMessage } from "./errors.ts";
import { jjRoot, removeJjWorkspace } from "./jj.ts";
import type { ThreadRecord, ThreadService } from "./threads.ts";
import { type WorkerRecord, type WorkerService, WorkersDoc } from "./workers.ts";

/** How long a measured size is reused. */
export const STORAGE_CACHE_MS = 3 * 60_000;
/** A directory no worker claims is only removable once it is this old: a spawn creates it before it records the worker. */
export const ORPHAN_GRACE_MS = 10 * 60_000;

/** One directory and everything known about it, before its size. */
type Candidate = {
	id: string;
	kind: "worker" | "thread";
	label: string;
	path: string;
	removable: boolean;
	/** Why it may not be removed, when it may not. */
	reason: string | null;
	updatedAt: string;
	/** How to remove it: the jj workspace to forget, if any, and the record to update. */
	jjName: string | null;
	threadId: string;
	worker: { conversationId: number; workerId: string; workerConversationId: number } | null;
};

async function directories(path: string): Promise<Dirent[]> {
	try {
		return (await readdir(path, { withFileTypes: true })).filter((entry) => entry.isDirectory());
	} catch {
		return [];
	}
}

/**
 * The bytes a tree takes on disk, symlinks not followed. Each directory's entries are read and measured in one batch
 * of awaits, so a large tree yields to the event loop all along.
 */
export async function treeBytes(path: string, signal?: AbortSignal): Promise<number> {
	let total = 0;
	const pending = [path];
	while (pending.length > 0) {
		signal?.throwIfAborted();
		const directory = pending.pop() as string;
		let entries: Dirent[];
		try {
			entries = await readdir(directory, { withFileTypes: true });
		} catch {
			continue;
		}
		const sizes = await Promise.all(
			entries.map(async (entry) => {
				const child = join(directory, entry.name);
				if (entry.isDirectory()) pending.push(child);
				try {
					const info = await lstat(child);
					return info.blocks > 0 ? info.blocks * 512 : info.size;
				} catch {
					return 0;
				}
			}),
		);
		for (const size of sizes) total += size;
	}
	return total;
}

function isFinishedThread(record: ThreadRecord | undefined): boolean {
	return record !== undefined && (record.archived || record.status === "done" || record.status === "stopped");
}

/** An idle worker with no closed task is still available for another message. Unknown history is not proof. */
export function workerCleanupReason(record: WorkerRecord | undefined, tasks: readonly Pick<BoardTask, "id" | "status">[]): string | null {
 if (!record) return "Its worker or task history is missing.";
 if (record.status === "running") return "Its worker is running.";
 if (record.taskId) {
  const task = tasks.find(task => task.id === record.taskId);
  if (!task) return "Its task history is missing.";
  if (task.status !== "done" && task.status !== "dropped") return "Its task is not closed.";
 } else if (record.status !== "done") return "Its worker has not been released.";
 return null;
}

export type ProjectStorageOptions = {
	/** The project checkout, whose jj repository the workspaces belong to. */
	projectPath: () => string;
	/** Main's worker workspaces. */
	workspacesDir: string;
	/** Every background thread's directory: its checkout and its workers' workspaces. */
	threadsDir: string;
	workers: WorkerService;
	threads: ThreadService;
	now: () => number;
	log: (message: string) => void;
};

export class ProjectStorage {
	readonly #options: ProjectStorageOptions;
	readonly #shutdown = new AbortController();
 #sweepRequested = false;
	#sweep: Promise<unknown> | undefined;
	readonly #sizes = new Map<string, { bytes: number; at: number }>();
	/** One clean or archive removal at a time, so two never fight over the same directory. */
	#removing: Promise<unknown> = Promise.resolve();

	constructor(options: ProjectStorageOptions) {
		this.#options = options;
	}

 /** Restore only durable, released records pruned by older releases, never invent a task for an orphan. */
 async restoreForgottenWorkers(sessionPath: string): Promise<void> {
  const signal = AbortSignal.any([this.#shutdown.signal, AbortSignal.timeout(CLEANUP_TIMEOUT_MS)]);
  const roots = [{ owner: this.#options.workers.mainId, directory: this.#options.workspacesDir }];
  for (const thread of Object.values((await this.#options.threads.state()).threads)) {
   roots.push({ owner: thread.conversationId, directory: join(this.#options.threadsDir, thread.id, "workers") });
  }
  for (const { owner, directory } of roots) {
   signal.throwIfAborted();
   const entries = await directories(directory);
   if (!entries.length) continue;
   const current = (await this.#options.workers.state(BACKGROUND_CONTEXT, owner)).workers;
   const paths = new Map(entries.filter(entry => !current[entry.name]).map(entry => [entry.name, join(directory, entry.name)]));
   const recovered = await readForgottenWorkspaceRecords(sessionPath, WorkersDoc.definition.kind, owner, paths, signal);
   if (!recovered.length) continue;
   await this.#options.workers.harness.commit(async tx => {
    signal.throwIfAborted();
    const doc = await tx.doc(WorkersDoc, owner as ConversationId);
    for (const record of recovered) if (!doc.workers[record.id]) doc.workers[record.id] = record;
   }, BACKGROUND_CONTEXT);
  }
 }

	async list(): Promise<{ totalBytes: number; items: StorageItem[]; measuredAt: string }> {
		const candidates = await this.#candidates(AbortSignal.timeout(CLEANUP_TIMEOUT_MS));
		const now = this.#options.now();
		const items: StorageItem[] = [];
		let measuredAt = now;
		for (const candidate of candidates) {
			const bytes = await this.#size(candidate.path, now);
			measuredAt = Math.min(measuredAt, bytes.at);
			items.push({
				id: candidate.id,
				kind: candidate.kind,
				label: candidate.label,
				path: candidate.path,
				bytes: bytes.bytes,
				removable: candidate.removable,
				updatedAt: candidate.updatedAt,
			});
		}
		items.sort((left, right) => right.bytes - left.bytes || left.id.localeCompare(right.id));
		return {
			totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
			items,
			measuredAt: new Date(measuredAt).toISOString(),
		};
	}

	/** Remove the named items, or every removable one; the state is read again first, so a running one is refused. */
	async clean(itemIds?: readonly string[], automatic = false): Promise<{
		removed: string[];
		freedBytes: number;
		refused: { id: string; reason: string }[];
	}> {
		const run = this.#removing.then(async () => {
			const signal = AbortSignal.any([this.#shutdown.signal, AbortSignal.timeout(CLEANUP_TIMEOUT_MS)]);
			const candidates = new Map((await this.#candidates(signal, false, false)).map((candidate) => [candidate.id, candidate]));
			const wanted = itemIds ?? [...candidates.values()].filter((candidate) => candidate.removable).map((candidate) => candidate.id);
			const removed: string[] = [];
			const refused: { id: string; reason: string }[] = [];
			let freedBytes = 0;
			for (const id of wanted) {
				const candidate = candidates.get(id);
				if (candidate === undefined) {
					refused.push({ id, reason: "No such workspace." });
					continue;
				}
				if (!candidate.removable) {
					refused.push({ id, reason: candidate.reason ?? "It is still in use." });
					continue;
				}
				try {
					signal.throwIfAborted();
					const bytes = automatic ? this.#sizes.get(candidate.path)?.bytes ?? 0 : (await this.#size(candidate.path, this.#options.now(), signal)).bytes;
					await this.#remove(candidate, signal);
					freedBytes += bytes;
				} catch (error) {
					refused.push({ id, reason: `Could not remove it: ${errorMessage(error)}` });
					continue;
				}
				removed.push(id);
			}
			return { removed, freedBytes, refused };
		});
		this.#removing = run.catch(() => undefined);
		return run;
	}

 /** Lifecycle notifications can arrive in bursts. One sweep at a time, with no disk-size walk. */
 sweep(): Promise<unknown> {
  if (this.#shutdown.signal.aborted) return Promise.resolve();
  this.#sweepRequested = true;
  if (!this.#sweep) {
   this.#sweep = (async () => {
    while (this.#sweepRequested && !this.#shutdown.signal.aborted) {
     this.#sweepRequested = false;
     await this.clean(undefined, true).catch(error => this.#options.log(`workspace cleanup: ${errorMessage(error)}`));
    }
   })().finally(() => { this.#sweep = undefined; });
  }
  return this.#sweep;
 }

 async stop(): Promise<void> {
  this.#shutdown.abort();
  await this.#sweep;
  await this.#removing;
 }

	/** An archived thread's checkout and its workers' workspaces go with it; running workers are left alone. */
	async removeThread(threadId: string): Promise<void> {
		const run = this.#removing.then(async () => {
			for (const candidate of await this.#candidates(AbortSignal.timeout(CLEANUP_TIMEOUT_MS), true)) {
				if (candidate.threadId !== threadId || !candidate.removable) continue;
				await this.#remove(candidate, AbortSignal.timeout(CLEANUP_TIMEOUT_MS), candidate.kind === "thread").catch((error: unknown) => {
					this.#options.log(`storage: could not remove ${candidate.path}: ${errorMessage(error)}`);
				});
			}
		});
		this.#removing = run.catch(() => undefined);
		return run;
	}

	async #size(path: string, now: number, signal?: AbortSignal): Promise<{ bytes: number; at: number }> {
		const cached = this.#sizes.get(path);
		if (cached !== undefined && now - cached.at < STORAGE_CACHE_MS) return cached;
		const measured = { bytes: await treeBytes(path, signal), at: now };
		this.#sizes.set(path, measured);
		return measured;
	}

 async #remove(candidate: Candidate, signal: AbortSignal, archive = false): Promise<void> {
  return this.#options.workers.withWorkspaceOperation(candidate.path, async () => {
   const worker = candidate.worker;
   let retire: (() => Promise<void>) | undefined;
   if (candidate.kind === "worker") {
    if (!worker) throw new Error("Its worker history is missing.");
    const record = (await this.#options.workers.state(BACKGROUND_CONTEXT, worker.conversationId)).workers[worker.workerId];
    const tasks = (await this.#options.workers.harness.snapshot(BoardDoc, this.#options.workers.mainId as ConversationId, BACKGROUND_CONTEXT))?.tasks ?? [];
    if (record?.conversationId !== worker.workerConversationId || record.workspacePath !== candidate.path) throw new Error("Its worker changed.");
    const reason = workerCleanupReason(record, tasks) ?? await this.#runningReason(record);
    if (reason) throw new Error(reason);
    const unlanded = await workspaceWorkReason(this.#options.projectPath(), candidate.path, dirname(candidate.path), candidate.jjName!, signal);
    if (unlanded) throw new Error(unlanded);
    await this.#options.workers.recordWorkspaceChanges(candidate.path, record, candidate.threadId, signal);
    // Retire atomically before deletion. The normal worker-send transaction can no longer admit another run.
    retire = () => this.#options.workers.withReportAdmission(worker.workerConversationId, () => this.#options.workers.harness.commit(async tx => {
     const current = (await tx.doc(WorkersDoc, worker.conversationId as ConversationId)).workers[worker.workerId];
     const board = await tx.doc(BoardDoc, this.#options.workers.mainId as ConversationId);
     if (current?.conversationId !== record.conversationId || current.workspacePath !== candidate.path || workerCleanupReason(current, board.tasks)) throw new Error("Its worker or task changed.");
     const live = await tx.doc(LiveDoc, current.conversationId as ConversationId);
     const inbox = await tx.doc(InboxDoc, current.conversationId as ConversationId);
     if (live.run || inbox.items.some(item => item.mode !== "write")) throw new Error("Its worker is still active.");
     signal.throwIfAborted();
     current.status = "done";
    }, BACKGROUND_CONTEXT));
   } else if (!archive) throw new Error("Thread checkouts are kept.");
   const repo = candidate.jjName === null ? undefined : await jjRoot(this.#options.projectPath(), signal);
   if (repo !== undefined && candidate.jjName !== null) {
    await removeJjWorkspace({ repo, name: candidate.jjName, path: candidate.path, signal, beforeRemove: worker ? async () => {
     const reason = await workspaceWorkReason(this.#options.projectPath(), candidate.path, dirname(candidate.path), candidate.jjName!, signal);
     if (reason) throw new Error(reason);
     await retire?.();
    } : undefined });
   } else if (archive) {
    await rm(candidate.path, { recursive: true, force: true });
   } else throw new Error("Its jj repository is unavailable.");
   this.#options.log(`storage: removed ${candidate.path}: ${archive ? "thread archived" : "worker inactive, task closed or absent, work on main and no uncommitted edits"}`);
   this.#sizes.delete(candidate.path);
   await this.#options.workers.workspaceRemoved(candidate.path, signal).catch(error => this.#options.log(`storage: could not clear removed workspace provenance: ${errorMessage(error)}`));
   if (!worker) return;
   await this.#options.workers.harness.commit(async tx => {
    const current = (await tx.doc(WorkersDoc, worker.conversationId as ConversationId)).workers[worker.workerId];
    if (current?.conversationId !== worker.workerConversationId || current.workspacePath !== candidate.path || current.status !== "done") return;
    current.workspacePath = null;
    current.updatedAt = new Date(this.#options.now()).toISOString();
   }, BACKGROUND_CONTEXT);
  });
 }

 async #runningReason(record: WorkerRecord): Promise<string | null> {
  const live = await this.#options.workers.harness.snapshot(LiveDoc, record.conversationId as ConversationId, BACKGROUND_CONTEXT);
  const inbox = await this.#options.workers.harness.snapshot(InboxDoc, record.conversationId as ConversationId, BACKGROUND_CONTEXT);
  return live?.run || inbox?.items.some(item => item.mode !== "write") ? "Its worker is still active." : null;
 }

	async #candidates(signal: AbortSignal, archive = false, checkWork = true): Promise<Candidate[]> {
		const now = this.#options.now();
		const threads = (await this.#options.threads.state()).threads;
		const candidates: Candidate[] = [];
		const tasks = (await this.#options.workers.harness.snapshot(BoardDoc, this.#options.workers.mainId as ConversationId, BACKGROUND_CONTEXT))?.tasks ?? [];

		const addWorkers = async (input: {
			threadId: string;
			dir: string;
			prefix: string;
			conversationId: number | null;
					}): Promise<void> => {
			const records =
				input.conversationId === null
					? {}
					: (await this.#options.workers.state(BACKGROUND_CONTEXT, input.conversationId)).workers;
			for (const entry of await directories(input.dir)) {
				const path = join(input.dir, entry.name);
				const record: WorkerRecord | undefined = Object.values(records).find(
					(candidate) => candidate.workspacePath === path || candidate.id === entry.name,
				);
				const modified = await stat(path).then((info) => info.mtimeMs).catch(() => now);
    let reason: string | null = null;
    if (this.#options.workers.workspaceOperationPending(path)) reason = "Its workspace is busy.";
    else if (record?.workspacePath !== path || record.id !== entry.name || record.isolation !== "workspace") reason = "Its worker or task history is missing.";
    else if (signal.aborted) reason = "Cleanup check timed out.";
    else {
     reason = workerCleanupReason(record, tasks);
     if (!reason && record) reason = await this.#runningReason(record);
     if (!reason && checkWork) reason = await workspaceWorkReason(this.#options.projectPath(), path, input.dir, `${input.prefix}${entry.name}`, signal);
    }
				candidates.push({
					id: `worker:${input.threadId}/${entry.name}`,
					kind: "worker",
					label: record?.title ?? entry.name,
					path,
					removable: reason === null,
					reason,
					updatedAt: record?.updatedAt ?? new Date(modified).toISOString(),
					jjName: `${input.prefix}${entry.name}`,
					threadId: input.threadId,
					worker: record === undefined || input.conversationId === null ? null : { conversationId: input.conversationId, workerId: record.id, workerConversationId: record.conversationId },
				});
			}
		};

		await addWorkers({
			threadId: MAIN_THREAD_ID,
			dir: this.#options.workspacesDir,
			prefix: "harness-",
			conversationId: this.#options.workers.mainId,
		});
		for (const entry of await directories(this.#options.threadsDir)) {
			const threadId = entry.name;
			const record = threads[threadId];
			const checkout = join(this.#options.threadsDir, threadId, "checkout");
			const exists = await stat(checkout).then((info) => info.isDirectory()).catch(() => false);
			if (exists) {
				const modified = await stat(checkout).then((info) => info.mtimeMs).catch(() => now);
				const reason =
					!archive ? "Thread checkouts are kept." : record === undefined
						? now - modified < ORPHAN_GRACE_MS
							? "It was just created."
							: null
						: isFinishedThread(record)
							? null
							: `Its thread is ${record.status}.`;
				candidates.push({
					id: `thread:${threadId}`,
					kind: "thread",
					label: record?.title ?? threadId,
					path: checkout,
					removable: reason === null,
					reason,
					updatedAt: record?.updatedAt ?? new Date(modified).toISOString(),
					jjName: record === undefined || record.checkoutKind === "jj" ? `harness-thread-${threadId}` : null,
					threadId,
					worker: null,
				});
			}
			await addWorkers({
				threadId,
				dir: join(this.#options.threadsDir, threadId, "workers"),
				prefix: `harness-${threadId}-`,
				conversationId: record?.conversationId ?? null,
			});
		}
		return candidates;
	}
}
