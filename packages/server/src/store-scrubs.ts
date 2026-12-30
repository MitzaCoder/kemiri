/**
 * Erases deleted coordinators' data from closed stores while the server is already answering. Startup only removes the
 * backend's own records; the session erase and every rewrite, which grow with the store, run here on a worker thread, one
 * at a time. A project is never open while its store is rewritten: opening one that is waiting erases it first.
 */
import { existsSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { BoardStorageJobs } from "./board-storage-jobs.ts";
import { prepareScrub } from "./coordinator-scrub.ts";
import { ServerError } from "./errors.ts";
import type { ProjectStore } from "./projects.ts";
import type { RequestLogStore } from "./request-log-store.ts";
import { logRewriteMarker, requestLogFiles } from "./scrub-backend.ts";
import { LowDiskSpace, scrubStage } from "./scrub-sqlite.ts";

/** How long a client's request waits before it is told the project is busy. Under the health checks' five seconds. */
const CLIENT_WAIT_MS = 3_000;
const INCOMPLETE = "Storage cleanup incomplete. Will retry at next startup.";

export type StoreScrubsOptions = {
	store: ProjectStore;
	/** The request log the server was given a path for, if any. */
	requestLogFile?: string;
	log: (message: string) => void;
	/** True while an update is being checked and may still need the copies an erase removes. */
	paused: () => boolean;
	clientWaitMs?: number;
	pollMs?: number;
};

export type StoreScrubHooks = {
	/** The request log this server has open, if it opened one. */
	requestLog?: () => RequestLogStore | undefined;
	/** Nothing is running that would write to the request log while it is copied. */
	idle?: () => Promise<boolean>;
	lowSpace?: (projectId: string, neededBytes: number) => void;
};

export class StoreScrubs {
	readonly #options: StoreScrubsOptions;
	/** Projects whose session still has to be erased, and that have not been opened. */
	readonly #pending = new Set<string>();
	readonly #running = new Map<string, Promise<void>>();
	/** Its own queue: a long erase must not hold up the board maintenance other projects need to open. */
	readonly #jobs = new BoardStorageJobs();
	readonly #stopping = new AbortController();
	#hooks: StoreScrubHooks = {};
	#tail: Promise<void> = Promise.resolve();
	#background: Promise<void> = Promise.resolve();

	private constructor(options: StoreScrubsOptions) { this.#options = options; }

	/** Before any runtime, board reader, usage writer or notification buffer opens. */
	static async prepare(options: StoreScrubsOptions): Promise<StoreScrubs> {
		const scrubs = new StoreScrubs(options);
		for (const project of await options.store.list()) {
			try {
				if (await prepareScrub(options.store, project.id, options.requestLogFile)) scrubs.#pending.add(project.id);
			} catch { options.log(INCOMPLETE); }
		}
		return scrubs;
	}

	/** Once clients are admitted: erase what is pending, then rewrite the request logs. */
	start(hooks: StoreScrubHooks = {}): void {
		this.#hooks = hooks;
		this.#background = this.#drain().catch(() => { if (!this.#stopping.signal.aborted) this.#options.log(INCOMPLETE); });
	}

	pending(projectId: string): boolean { return this.#pending.has(projectId) || this.#running.has(projectId); }

	/** The erase of this project that is queued or running, so that nothing else touches its store meanwhile. */
	running(projectId: string): Promise<void> | undefined { return this.#running.get(projectId); }

	/** Every erase queued or running now. */
	async settled(): Promise<void> { await this.#tail; }

	/** Rewrite the request log once more: rows of a deleted project were just removed from it. */
	rewriteLogs(): void {
		const files = requestLogFiles(this.#options.store.dataDir, this.#options.requestLogFile).filter(file => existsSync(file));
		for (const file of files) if (!existsSync(logRewriteMarker(file))) writeFileSync(logRewriteMarker(file), "", { mode: 0o600 });
		this.#background = this.#background.then(async () => { for (const file of files) await this.#rewriteLog(file); }).catch(() => undefined);
	}

	/** The background pass, for tests. */
	async finished(): Promise<void> { await this.#background; await this.#tail; }

	/**
	 * Called before a project's session is opened. Erases it first if it is waiting, unless an update is being checked:
	 * then it opens as it is and waits for the next start. A patient caller waits for the end; a client is told to retry.
	 */
	beforeOpen(projectId: string, patient: boolean): Promise<void> | undefined {
		let job = this.#running.get(projectId);
		if (!job && this.#pending.has(projectId)) {
			if (this.#options.paused()) this.#pending.delete(projectId);
			else job = this.#enqueue(projectId);
		}
		return job && this.#wait(job, patient);
	}

	/** Called before reading a session without opening its project. */
	beforeRead(projectId: string): Promise<void> | undefined {
		const job = this.#running.get(projectId);
		return job && this.#wait(job, false);
	}

	async stop(): Promise<void> {
		this.#stopping.abort();
		this.#pending.clear();
		await Promise.race([this.#tail, sleep(1_000, undefined, { ref: false })]);
		// Every step is safe to interrupt, and the marker makes the next start finish it.
		this.#jobs.forceClose();
	}

	async #wait(job: Promise<void>, patient: boolean) {
		await this.#waitFor(job, patient);
		// Whoever waited must not go on to open a project of a server that is closing.
		if (this.#stopping.signal.aborted) throw new ServerError("bad_request", "Kemiri is stopping.");
	}

	async #waitFor(job: Promise<void>, patient: boolean) {
		if (patient) return job;
		const done = new AbortController();
		const late = sleep(this.#options.clientWaitMs ?? CLIENT_WAIT_MS, true, { signal: done.signal }).catch(() => false);
		try {
			if (await Promise.race([job.then(() => false), late])) {
				throw new ServerError("project_busy", "Kemiri is erasing a deleted coordinator's data from this project. It opens again in a moment.");
			}
		} finally { done.abort(); }
	}

	#enqueue(projectId: string): Promise<void> {
		this.#pending.delete(projectId);
		const job = this.#tail.then(async () => {
			try {
				if (this.#stopping.signal.aborted) return;
				await this.#jobs.run({ type: "scrub", path: this.#options.store.sessionPath(projectId) });
				this.#options.log("kemiri: storage cleanup finished");
			} catch (error) {
				if (this.#stopping.signal.aborted) return;
				const needed = neededBytes(error);
				if (needed !== undefined) this.#hooks.lowSpace?.(projectId, needed);
				this.#options.log(needed === undefined ? INCOMPLETE : `Storage cleanup needs ${needed} bytes of free disk space. Will retry at next startup.`);
			} finally { this.#running.delete(projectId); }
		});
		this.#running.set(projectId, job);
		this.#tail = job;
		return job;
	}

	async #pause() {
		await sleep(this.#options.pollMs ?? 5_000, undefined, { signal: this.#stopping.signal, ref: false }).catch(() => undefined);
	}

	async #drain() {
		while (!this.#stopping.signal.aborted) {
			for (const id of this.#pending) if (this.#options.store.isGone(id)) this.#pending.delete(id);
			const next = this.#pending.values().next().value;
			if (this.#options.paused()) await this.#pause();
			else if (next !== undefined) await this.#enqueue(next);
			else break;
		}
		for (const file of requestLogFiles(this.#options.store.dataDir, this.#options.requestLogFile)) await this.#rewriteLog(file);
	}

	/**
	 * The request log stays in use: copy it on a worker while the server writes on, then swap the copy in only if nothing
	 * was written meanwhile. A busy server tries again later, and every start tries again while the marker is there.
	 */
	async #rewriteLog(file: string) {
		const marker = logRewriteMarker(file), copy = `${file}.scrubbed`;
		// Short at first: startup itself writes a little. Doubling keeps a large, busy log from being copied over and over.
		let delay = 1_000;
		while (existsSync(marker) && !this.#stopping.signal.aborted) {
			rmSync(copy, { force: true });
			if (this.#options.paused() || !(await this.#hooks.idle?.() ?? true)) { await this.#pause(); continue; }
			const live = this.#hooks.requestLog?.();
			try {
				if (!existsSync(file) || !live || resolve(live.file) !== file) {
					await this.#jobs.run({ type: "scrub-closed-log", path: file });
					return;
				}
				const stamp = live.writeStamp();
				await this.#jobs.run({ type: "copy-log", path: file, copy });
				if (this.#stopping.signal.aborted) return;
				if (live.replaceFile(copy, stamp)) {
					rmSync(scrubStage(file), { recursive: true, force: true });
					unlinkSync(marker);
					return;
				}
			} catch (error) {
				if (!this.#stopping.signal.aborted) this.#options.log(neededBytes(error) === undefined ? INCOMPLETE : "Storage cleanup needs more free disk space. Will retry at next startup.");
				return;
			} finally { rmSync(copy, { force: true }); }
			await sleep(delay, undefined, { signal: this.#stopping.signal, ref: false }).catch(() => undefined);
			delay = Math.min(delay * 2, 600_000);
		}
	}
}

/** Errors cross the worker as their message. */
function neededBytes(error: unknown): number | undefined {
	if (error instanceof LowDiskSpace) return error.neededBytes;
	const found = /Not enough free disk space: (\d+)/.exec(error instanceof Error ? error.message : "");
	return found ? Number(found[1]) : undefined;
}
