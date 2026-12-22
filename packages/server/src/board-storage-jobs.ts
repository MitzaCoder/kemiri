import { Worker } from "node:worker_threads";
import { serverSettings } from "./server-settings.ts";
import { packagedResources } from "./packaged-resources.ts";
import { LowDiskSpaceError } from "./errors.ts";
import { adoptWorkerUpgradeEvent, observingSessionUpgrades } from "./session-schema.ts";
import type { BoardMaintenance } from "./board-checkpoint.ts";
import type { BoardStorageRequest, BoardStorageResults } from "./board-storage-worker.ts";

/** One job at a time avoids competing reads of a legacy board and concurrent multi-gigabyte VACUUMs. */
export class BoardStorageJobs {
	readonly #maintenance = new Map<string, Promise<BoardMaintenance | undefined>>();
	readonly #workers = new Set<Worker>();
	#tail: Promise<unknown> = Promise.resolve();
	#closed = false;

	maintain(path: string, overview = false): Promise<BoardMaintenance | undefined> {
		const pending = this.#maintenance.get(path);
		if (pending) return pending;
		const job = (async () => {
			if (!(await Bun.file(path).exists())) return;
			return this.run({ type: "maintenance", path, overview });
		})();
		this.#maintenance.set(path, job);
		void job.then(result => {
			if (!result || result.vacuumDeferred) this.#maintenance.delete(path);
		}, () => this.#maintenance.delete(path));
		return job;
	}

	run<Request extends BoardStorageRequest>(request: Request): Promise<BoardStorageResults[Request["type"]]> {
		if (this.#closed) return Promise.reject(new Error("Board storage jobs are closed"));
		const job = this.#tail.then(() => this.#run(request));
		this.#tail = job.catch(() => undefined);
		return job;
	}

	async close(): Promise<void> {
		this.#closed = true;
		await this.#tail;
	}

	/** Terminate any active storage worker threads if graceful shutdown timed out. */
	forceClose(): void {
		this.#closed = true;
		for (const worker of [...this.#workers]) {
			this.#workers.delete(worker);
			void worker.terminate().catch(() => undefined);
		}
	}

	async #run<Request extends BoardStorageRequest>(request: Request): Promise<BoardStorageResults[Request["type"]]> {
		const worker = new Worker(packagedResources.boardWorker ?? new URL("./board-storage-worker.ts", import.meta.url).pathname, {
			workerData: { request, observe: observingSessionUpgrades(), stateNamespace: serverSettings.KEMIRI_STATE_NAMESPACE, sqliteTmpDir: serverSettings.SQLITE_TMPDIR },
		});
		this.#workers.add(worker);
		try {
			return await new Promise((resolve, reject) => {
				worker.on("message", reply => {
					if ("upgrade" in reply) {
						let recorded = false;
						try { adoptWorkerUpgradeEvent(reply.upgrade); recorded = true; }
						catch (error) { reject(error); }
						finally {
							Atomics.store(reply.ack, 0, recorded ? 1 : -1);
							Atomics.notify(reply.ack, 0);
						}
					}
					else if ("error" in reply) reject(reply.shortage ? new LowDiskSpaceError(reply.shortage) : new Error(reply.error));
					else resolve(reply.result);
				});
				worker.once("error", reject);
				worker.once("exit", code => reject(new Error(`Board storage worker exited before replying (${code})`)));
			});
		} finally {
			this.#workers.delete(worker);
			await worker.terminate();
		}
	}
}
