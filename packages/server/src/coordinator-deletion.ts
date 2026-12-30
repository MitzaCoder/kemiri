import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId, SetTimer } from "@earendil-works/pi-durable";
import type { ThreadsDeleteRequest, ThreadsDeletionEvent, ThreadsUndoDeleteRequest } from "@kemiri/protocol";
import { ServerError } from "./errors.ts";
import type { ProjectManager, ProjectRuntime } from "./runtime.ts";
import type { DraftStore } from "./drafts.ts";
import { commitDeletion, finishDeletion } from "./coordinator-removal.ts";

const UNDO_MS = 10_000;
type Pending = { runtime: ProjectRuntime; event: ThreadsDeletionEvent; cancel: () => void };

/** A project has one deletion at a time: two overlapping requests could disagree about shared parts. */
export class CoordinatorDeletions {
	readonly #pending = new Map<string, Pending>();
	readonly #busy = new Set<string>();
	readonly #operations = new Set<Promise<unknown>>();
	#closed = false;
	constructor(readonly manager: ProjectManager, readonly options: {
		emit: ((event: ThreadsDeletionEvent) => void) | undefined; now: () => number;
		setTimer: SetTimer | undefined; drafts: DraftStore | undefined; log: (message: string) => void;
	}) {}

	events() { return [...this.#pending.values()].map(p => p.event); }
	async shutdown() {
		this.#closed = true;
		for (const p of this.#pending.values()) p.cancel();
		await Promise.allSettled([...this.#operations]);
		this.#pending.clear();
	}

	#track<T>(promise: Promise<T>) {
		this.#operations.add(promise);
		return promise.finally(() => this.#operations.delete(promise));
	}

	request(request: ThreadsDeleteRequest | ThreadsUndoDeleteRequest) {
		if (this.#closed || this.#busy.has(request.projectId)) throw new ServerError("bad_request", "Deletion already in progress.");
		this.#busy.add(request.projectId);
		return this.#track(this.#change(request).finally(() => this.#busy.delete(request.projectId)));
	}

	async #change(request: ThreadsDeleteRequest | ThreadsUndoDeleteRequest): Promise<ThreadsDeletionEvent> {
		const { threadId, projectId, operationId } = request;
		if (threadId === "main") throw new ServerError("bad_request", "General cannot be deleted.");
		const pending = this.#pending.get(projectId);
		if (pending) {
			const { event, runtime } = pending;
			if (event.operationId !== operationId || event.threadId !== threadId || event.status !== "pending" || this.options.now() >= Date.parse(event.deadline)) {
				throw new ServerError("bad_request", "This deletion cannot be changed.");
			}
			if (request.type === "threads.delete") return event;
			pending.cancel();
			try {
				await runtime.threads.hold(threadId, false, operationId, "undo");
				return this.#emit(pending, "cancelled");
			} finally { this.#release(pending); }
		}
		if (this.manager.projectDeletions?.isPending(projectId)) throw new ServerError("bad_request", "This project is being deleted.");
		if (request.type === "threads.undoDelete") throw new ServerError("bad_request", "No pending deletion.");
		const { runtime } = await this.manager.open(projectId);
		const preview = await this.manager.deletePreview(projectId, threadId, this.options.drafts);
		const threadIds = [...new Set(preview.erased.chats.items.map(c => c.threadId))];
		for (const id of threadIds) runtime.coordinators.deleting.add(id);
		try {
			await runtime.threads.hold(threadId, true, operationId, "pause");
			if (this.#closed) throw new ServerError("bad_request", "Server stopping.");
			const event: ThreadsDeletionEvent = { type: "threads.deletion", status: "pending", threadId, operationId, projectId,
				removeSoleWriterNotes: request.removeSoleWriterNotes ?? false,
				keepOpenTasks: request.keepOpenTasks ?? false, deadline: new Date(this.options.now() + UNDO_MS).toISOString(),
				threadIds, conversationIds: preview.erased.chats.items.map(c => c.conversationId) };
			const start = () => {
				if (this.#closed || this.#pending.get(projectId) !== item || item.event.status !== "pending") return;
				this.#emit(item, "deleting");
				void this.#track(this.#finish(item));
			};
			const item: Pending = { runtime, event, cancel: () => {} };
			const cancel = this.options.setTimer?.(start, UNDO_MS, { background: true });
			if (cancel) item.cancel = cancel;
			else {
				const timer = setTimeout(start, UNDO_MS);
				item.cancel = () => clearTimeout(timer);
			}
			this.#pending.set(projectId, item);
			return this.#emit(item, "pending");
		} catch (error) {
			for (const id of threadIds) runtime.coordinators.deleting.delete(id);
			throw error;
		}
	}

	#emit(pending: Pending, status: ThreadsDeletionEvent["status"]) {
		pending.event = { ...pending.event, status };
		this.options.emit?.(pending.event);
		return pending.event;
	}
	#release({ runtime, event }: Pending) {
		this.#pending.delete(event.projectId);
		if (!event.cleanupPending) for (const id of event.threadIds) runtime.coordinators.deleting.delete(id);
	}

	async #finish(pending: Pending) {
		const { event, runtime } = pending;
		const { projectId, threadId, operationId } = event;
		try {
			// Inventory again after admission closed. Abort parent turns before children; no worker can be
			// spawned between enumeration and retirement. Do not release a job's task as stopThread would.
			const preview = await this.manager.deletePreview(projectId, threadId, this.options.drafts);
			const chats = preview.erased.chats.items;
			event.threadIds = [...new Set(chats.map(c => c.threadId))];
			event.conversationIds = chats.map(c => c.conversationId);
			for (const id of event.threadIds) runtime.coordinators.deleting.add(id);
			for (const chat of chats) {
				const conversation = await runtime.harness.conversation(chat.conversationId as ConversationId, BACKGROUND_CONTEXT);
				await conversation?.abort(BACKGROUND_CONTEXT, { background: true });
			}
			const cleanup = await commitDeletion(runtime, event, preview, this.options.now());
			try {
				await finishDeletion(this.manager, runtime, cleanup);
			} catch {
				event.cleanupPending = true;
				this.options.log("Coordinator cleanup pending.");
			}
			this.#emit(pending, "deleted");
		} catch {
			this.options.log("Coordinator deletion failed.");
			await runtime.threads.hold(threadId, false, operationId, "undo").catch(() => undefined);
			this.#emit(pending, "failed");
		} finally { this.#release(pending); }
	}
}
