import type { FailedRelease, ReleaseUpdateState, ReleaseUpdatesSetRequest } from "@kemiri/protocol";
import { compareReleaseVersions, fetchYankedTags, releaseChannel, RELEASES_API, selectChannelRelease, type PublishedRelease, type UpdateChannel } from "../../protocol/src/release-versions.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { validFailedVersions } from "./update-failures.ts";

export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60_000;
export const UPDATE_STARTUP_DELAY_MS = 60_000;
type SavedChecks = {
	enabled: boolean | null;
	dismissedVersion: string | null;
	nextCheckAt: number;
	etag: string | null;
	stable: PublishedRelease | null;
	pilot: PublishedRelease | null;
	rc?: PublishedRelease | null;
	yanked?: string[];
	/** Exact tags that failed on this computer. Written by this service, and by the supervisor while no server runs. */
	failedVersions?: Record<string, FailedRelease>;
};
export type ReleaseUpdateOptions = {
	report?: () => string;
	file: string;
	installedVersion?: string | null;
	channel?: UpdateChannel;
	transport?: typeof fetch;
	now?: () => number;
	onChange?: () => void;
};

/** One backend-wide, persisted daily budget, including failures and restarts. No tokens, gh CLI, retries or log noise. */
export class ReleaseUpdates {
	readonly #options: ReleaseUpdateOptions;
	readonly #now: () => number;
	#saved: SavedChecks = { enabled: null, dismissedVersion: null, nextCheckAt: 0, etag: null, stable: null, pilot: null };
	#timer: ReturnType<typeof setTimeout> | undefined;
	#checking: Promise<void> | undefined;
	#writing: Promise<void> = Promise.resolve();
	#closed = false;
	#abort: AbortController | undefined;

	private constructor(options: ReleaseUpdateOptions) { this.#options = options; this.#now = options.now ?? Date.now; }
	static async create(options: ReleaseUpdateOptions): Promise<ReleaseUpdates> {
		const service = new ReleaseUpdates(options);
		// Corrupt/unreadable state fails closed: don't replace a disabled setting or reset a rate-limit budget.
		try {
			const raw = await readJsonFile(options.file);
			if (raw !== undefined) {
				if (!isSavedChecks(raw)) throw new Error("Invalid release update settings");
				service.#saved = raw;
				// Older installs cached every prerelease under pilot, including candidates.
				if (raw.pilot && releaseChannel(raw.pilot.version) === "rc") raw.pilot = null;
				if (raw.rc === undefined) raw.etag = null;
				// A damaged quarantine entry must not disable notices or reset the request budget; drop only that entry.
				const failed = validFailedVersions(raw.failedVersions);
				if (Object.keys(failed).length > 0) service.#saved.failedVersions = failed; else delete service.#saved.failedVersions;
			}
		} catch {
			// A broken optional notice must never prevent the backend starting, or reset its request budget.
			service.#saved.enabled = false;
			service.#saved.nextCheckAt = service.#now() + UPDATE_CHECK_INTERVAL_MS;
		}
		return service;
	}
	get state(): ReleaseUpdateState {
		const installedVersion = this.#options.installedVersion ?? null;
		const enabled = this.#saved.enabled ?? installedVersion !== null;
		const channel = this.#options.channel ?? releaseChannel(installedVersion ?? "v0.0.0-dev");
		const candidate = this.#saved[channel] ?? null;
		const failedVersions = this.#saved.failedVersions;
		// A failed tag is never offered again; the next newer tag still is.
		const quarantined = candidate !== null && failedVersions !== undefined && Object.hasOwn(failedVersions, candidate.version);
		return {
			schemaVersion: 1, enabled, installedVersion, channel,
			available: enabled && candidate && !quarantined && compareReleaseVersions(candidate.version, installedVersion ?? "v0.0.0-dev")! > 0 ? candidate : null,
			dismissedVersion: this.#saved.dismissedVersion,
			...(failedVersions !== undefined && Object.keys(failedVersions).length > 0 ? { failedVersions: structuredClone(failedVersions) } : {}),
		};
	}
	/** Set a release aside after it failed its self-test or startup checks. Keeps the first record for a tag. */
	async recordFailure(version: string, failure: Omit<FailedRelease, "failedAt">): Promise<void> {
		this.#saved.failedVersions ??= {};
		this.#saved.failedVersions[version] ??= { failedAt: new Date(this.#now()).toISOString(), ...failure };
		await this.#save();
		this.#options.onChange?.();
	}
	previewReport() { return this.#options.report?.(); }
	async set(change: Pick<ReleaseUpdatesSetRequest, "enabled" | "dismissVersion" | "allowVersion">): Promise<ReleaseUpdateState> {
		if (change.allowVersion && this.#saved.failedVersions) {
			delete this.#saved.failedVersions[change.allowVersion];
			if (this.#saved.dismissedVersion === change.allowVersion) this.#saved.dismissedVersion = null;
		}
		if (change.enabled !== undefined) this.#saved.enabled = change.enabled;
		if (change.dismissVersion !== undefined && change.dismissVersion === this.state.available?.version) this.#saved.dismissedVersion = change.dismissVersion;
		await this.#save();
		this.#options.onChange?.();
		this.start();
		return this.state;
	}
	start(): void {
		if (this.#timer) clearTimeout(this.#timer);
		if (this.#closed || !this.state.enabled) return;
		const delay = Math.max(UPDATE_STARTUP_DELAY_MS, this.#saved.nextCheckAt - this.#now());
		// Timeout's signed 32-bit range; a long Retry-After is re-evaluated without a request.
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			void this.check().catch(() => undefined).finally(() => this.start());
		}, Math.min(delay, 2_147_000_000));
		this.#timer.unref();
	}
	async stop(): Promise<void> {
		this.#closed = true;
		if (this.#timer) clearTimeout(this.#timer);
		this.#abort?.abort();
		await this.#checking?.catch(() => undefined);
		await this.#writing.catch(() => undefined);
	}
	async check(): Promise<void> {
		if (this.#checking) return this.#checking;
		if (this.#closed || !this.state.enabled || this.#now() < this.#saved.nextCheckAt) return;
		this.#checking = this.#check();
		try { await this.#checking; } finally { this.#checking = undefined; }
	}
	async #check(): Promise<void> {
		this.#saved.nextCheckAt = this.#now() + UPDATE_CHECK_INTERVAL_MS;
		// Persist before making the request, so a crash/restart can't cause a retry storm.
		await this.#save();
		if (this.#closed) return;
		this.#abort = new AbortController();
		try {
			const yanked = await fetchYankedTags(this.#options.transport, process.platform, this.#abort.signal);
			// A halt or reinstatement changes the best tag even on an unchanged GitHub feed.
			const tags = [...yanked].sort();
			if (JSON.stringify(tags) !== JSON.stringify(this.#saved.yanked ?? [])) this.#saved.etag = null;
			this.#saved.yanked = tags;
			for (const channel of ["stable", "pilot", "rc"] as const) {
				const cached = this.#saved[channel];
				if (cached && yanked.has(cached.version)) this.#saved[channel] = null;
			}
			const response = await (this.#options.transport ?? fetch)(RELEASES_API, {
				headers: { Accept: "application/vnd.github+json", "User-Agent": "Kemiri-release-check", "X-GitHub-Api-Version": "2022-11-28", ...(this.#saved.etag ? { "If-None-Match": this.#saved.etag } : {}) },
				signal: AbortSignal.any([this.#abort.signal, AbortSignal.timeout(15_000)]),
			});
			if (response.status === 403 || response.status === 429) {
				const retry = response.headers.get("retry-after");
				const retryAt = retry && /^\d+$/.test(retry) ? this.#now() + Number(retry) * 1000 : Date.parse(retry ?? "");
				const resetAt = Number(response.headers.get("x-ratelimit-reset")) * 1000;
				this.#saved.nextCheckAt = Math.max(this.#saved.nextCheckAt, Number.isFinite(retryAt) ? retryAt : 0, Number.isFinite(resetAt) ? resetAt : 0);
			} else if (response.ok) {
				const raw: unknown = await response.json();
				if (!Array.isArray(raw)) return;
				this.#saved.stable = selectChannelRelease(raw, "stable", yanked);
				this.#saved.pilot = selectChannelRelease(raw, "pilot", yanked);
				this.#saved.rc = selectChannelRelease(raw, "rc", yanked);
				this.#saved.etag = response.headers.get("etag");
			}
			// 304 keeps both cached candidates; all other HTTP failures simply wait another day.
		} catch { /* Offline, timeouts and bad JSON are intentionally silent. Keep the last valid cache. */ }
		finally {
			this.#abort = undefined;
			await this.#save();
			if (!this.#closed) this.#options.onChange?.();
		}
	}
	#save(): Promise<void> {
		const snapshot = structuredClone(this.#saved);
		this.#writing = this.#writing.catch(() => undefined).then(() => writeJsonFile(this.#options.file, snapshot));
		return this.#writing;
	}
}

function isSavedChecks(raw: unknown): raw is SavedChecks {
	if (!raw || typeof raw !== "object") return false;
	const value = raw as SavedChecks;
	const candidate = (release: PublishedRelease | null) => release === null || (release && typeof release.version === "string" && compareReleaseVersions(release.version, release.version) === 0 && ["aiki", "kemiri"].some(repo => release.notesUrl === `https://github.com/MitzaCoder/${repo}/releases/tag/${encodeURIComponent(release.version)}`));
	return (value.enabled === null || typeof value.enabled === "boolean") && (value.dismissedVersion === null || typeof value.dismissedVersion === "string") &&
		Number.isFinite(value.nextCheckAt) && value.nextCheckAt >= 0 && (value.etag === null || typeof value.etag === "string") && !!candidate(value.stable) && !!candidate(value.pilot) && (value.rc === undefined || !!candidate(value.rc));
}
