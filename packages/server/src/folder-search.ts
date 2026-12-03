import { Worker } from "node:worker_threads";
import { homedir } from "node:os";
import type { FilesystemSearchRequest } from "@kemiri/protocol";
import { packagedResources } from "./packaged-resources.ts";
import type { FolderSearchAnswer, FolderSearchJob, FolderSearchReply } from "./folder-search-worker.ts";

export const FOLDER_INDEX_IDLE_MS = 10 * 60_000;
export const cancelledFolderSearch = (): FolderSearchAnswer => ({ entries: [], indexedCount: 0, matchCount: 0, building: false, truncated: false, cancelled: true });

type PendingSearch = { resolve: (answer: FolderSearchAnswer) => void; reject: (error: Error) => void; cleanup: () => void };

/** Shared by all connections on one server. Only the worker holds the index. */
export class FolderSearch {
	#worker?: Worker;
	#idleTimer?: ReturnType<typeof setTimeout>;
	#sequence = 0;
	#pending = new Map<number, PendingSearch>();
	#closed = false;
	constructor(private readonly home = homedir(), private readonly idleMs = FOLDER_INDEX_IDLE_MS, private readonly refreshAfterMs = 30_000) {}

	get hasIndexWorker(): boolean { return this.#worker !== undefined; }

	search(request: Omit<FilesystemSearchRequest, "type" | "id">, projects: ReadonlyMap<string, string>, signal: AbortSignal): Promise<FolderSearchAnswer> {
		if (signal.aborted) return Promise.resolve(cancelledFolderSearch());
		if (this.#closed) return Promise.reject(new Error("Folder search is closed"));
		const worker = this.#worker ?? this.#startWorker();
		const jobId = ++this.#sequence;
		clearTimeout(this.#idleTimer);
		return new Promise((resolve, reject) => {
			const abort = () => {
				if (!this.#pending.delete(jobId)) return;
				cleanup();
				worker.postMessage({ kind: "cancel", jobId } satisfies FolderSearchJob);
				resolve(cancelledFolderSearch());
				this.#armIdleTimer();
			};
			const cleanup = () => signal.removeEventListener("abort", abort);
			this.#pending.set(jobId, { resolve, reject, cleanup });
			signal.addEventListener("abort", abort, { once: true });
			worker.postMessage({ kind: "search", jobId, request, projects: [...projects] } satisfies FolderSearchJob);
		});
	}

	invalidate(): void { this.#worker?.postMessage({ kind: "invalidate" } satisfies FolderSearchJob); }

	#startWorker(): Worker {
		const worker = new Worker(packagedResources.folderSearchWorker ?? new URL("./folder-search-worker.ts", import.meta.url).pathname,
			{ workerData: { home: this.home, refreshAfterMs: this.refreshAfterMs } });
		this.#worker = worker;
		worker.on("message", (reply: FolderSearchReply) => {
			if (worker !== this.#worker) return;
			const pending = this.#pending.get(reply.jobId);
			if (!pending) return;
			this.#pending.delete(reply.jobId);
			pending.cleanup();
			if ("failed" in reply) pending.reject(new Error("Folder search failed"));
			else pending.resolve(reply.answer);
			this.#armIdleTimer();
		});
		const failed = () => { if (worker === this.#worker) void this.#dropWorker(); };
		worker.on("error", failed);
		worker.on("exit", failed);
		return worker;
	}

	#armIdleTimer(): void {
		if (this.#pending.size || !this.#worker) return;
		clearTimeout(this.#idleTimer);
		this.#idleTimer = setTimeout(() => void this.#dropWorker(), this.idleMs);
		this.#idleTimer.unref?.();
	}

	async #dropWorker(): Promise<void> {
		clearTimeout(this.#idleTimer);
		const worker = this.#worker;
		this.#worker = undefined;
		for (const pending of this.#pending.values()) {
			pending.cleanup();
			pending.reject(new Error("Folder search worker stopped"));
		}
		this.#pending.clear();
		await worker?.terminate();
	}

	async close(): Promise<void> {
		this.#closed = true;
		await this.#dropWorker();
	}
}
