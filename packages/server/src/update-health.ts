import type { DiskShortage } from "./errors.ts";
import type { StoreFailure } from "./session-schema.ts";

/** What the installed supervisor reads over the owner socket while it checks and then watches a freshly started release. */

export type ServerHealth = {
	protocol: 1;
	installedVersion: string | null;
	startedAt: string;
	/** `starting`: still opening stores. `ready`: stores open and served. `open`: clients and background work are admitted. */
	stage: "starting" | "ready" | "open";
	/** Set only when the request asked for a deep check. */
	deep?: {
		projects: number;
		paged: number;
		/** `shortage` comes with `low_disk_space`: not a defect, but the release cannot be checked on that project yet. */
		failures: { projectId: string; code: string; message: string; defect: boolean; shortage?: DiskShortage }[];
	};
	/** Stores whose open failed in this process. A `defect` among them fails a release being checked. */
	storeOpenFailures: StoreFailure[];
	/** Unexpected request failures and the requests made, over the last minute. */
	requests: { total: number; internalErrors: number };
};

/** Counts requests and unexpected (internal) failures. Validation and provider errors are not systemic and never count. */
export class HealthCounters {
	readonly #events: { at: number; internal: boolean }[] = [];
	readonly #now: () => number;
	constructor(now: () => number = Date.now) { this.#now = now; }
	request(): void { this.#push(false); }
	internalError(): void { this.#push(true); }
	#push(internal: boolean): void {
		const now = this.#now();
		this.#events.push({ at: now, internal });
		this.#trim(now);
	}
	#trim(now: number): void {
		const keep = this.#events.findIndex(event => event.at > now - 60_000);
		if (keep < 0) this.#events.length = 0; else if (keep > 0) this.#events.splice(0, keep);
	}
	/** Requests made and how many of them failed unexpectedly, over the last minute. */
	recent(): { total: number; internalErrors: number } {
		this.#trim(this.#now());
		let internalErrors = 0;
		let total = 0;
		for (const event of this.#events) { if (event.internal) internalErrors++; else total++; }
		return { total, internalErrors };
	}
}

/** Same rule the supervisor applies: five unexpected failures in a minute, or most of at least five requests failing. */
export function systemicFailures(requests: ServerHealth["requests"]): boolean {
	if (requests.internalErrors >= 5) return true;
	return requests.total >= 5 && requests.internalErrors > requests.total / 2;
}
