/** One short-lived selection per authenticated connection. No path, size, age or eligibility
 * supplied by a client (or the disk measurer) is ever used to remove anything. */
import type { CleanupEntry, CleanupReviewResponse, CleanupApplyResponse, CleanupApplyRequest } from "@kemiri/protocol";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, readdir, realpath, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { artifactCopyFolder } from "./artifact-copy.ts";
import { ServerError, errorMessage } from "./errors.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import type { ProjectStorage } from "./storage.ts";
import type { ProjectManager } from "./runtime.ts";
import { verifyUpgradeCopy } from "./session-schema.ts";
import { buildRoots } from "./storage-build-cleanup.ts";
import { buildProof, CleanupRefusal, copyProof, DAY, owned, removeReviewed, requireSafe, type FileProof } from "./storage-cleanup-files.ts";

// Release policy, not a feature flag supplied by a client. Even a pre-existing setting cannot
// authorize unattended deletion during the review-only release.
const REVIEW_ONLY_RELEASE = true;
const REVIEW_LIFETIME = 15 * 60_000;
type Action = { workspace?: string; entry: CleanupEntry; remove: () => Promise<void> };
type BuildWorker = Awaited<ReturnType<ProjectStorage["buildWorkers"]>>[number];
type Review = { id: string; expires: number; actions: Action[]; automaticAvailable: boolean };
type CleanupOptions = {
	manager: Pick<ProjectManager, "store" | "artifacts" | "openProjectStorage">;
	log: (message: string) => void;
	signal: AbortSignal;
	refresh?: (workspaces: string[]) => void;
	now?: () => number;
	tempDir?: string;
};

async function hashFile(path: string, signal: AbortSignal) {
	const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		requireSafe((await handle.stat()).isFile(), "Not a regular file.");
		const hash = createHash("sha256");
		const buffer = Buffer.allocUnsafe(64 * 1024);
		while (true) {
			signal.throwIfAborted();
			const { bytesRead } = await handle.read(buffer, 0, buffer.length);
			if (bytesRead === 0) break;
			hash.update(buffer.subarray(0, bytesRead));
		}
		return hash.digest("hex");
	} finally { await handle.close(); }
}

/** Retained version plus the same bytes, never just a matching prefix under /tmp. A modified
 * artifact_read copy may be the only copy of an edit. Extra files are not ours either. */
export async function verifyTempCopy(path: string, original: string, now: number, signal: AbortSignal) {
	const directory = await owned(dirname(path));
	const names = await readdir(dirname(path));
	requireSafe(directory.isDirectory() && (directory.mode & 0o077) === 0 && names.length === 1 && names[0] === basename(path), "Not a private single-copy directory.");
	const proof = await copyProof(path, now - 7 * DAY);
	const source = await owned(original);
	requireSafe(source.isFile() && source.size === (await owned(path)).size && await hashFile(original, signal) === await hashFile(path, signal), "The editable copy differs from the saved version.");
	requireSafe((await copyProof(path, now - 7 * DAY)).digest === proof.digest, "The copy changed while checking it.");
	return proof;
}

export class StorageCleanup {
	#review?: Review;
	readonly #now: () => number;
	constructor(private readonly options: CleanupOptions) {
		this.#now = options.now ?? Date.now;
	}

	get #settings() {
		return join(this.options.manager.store.dataDir, "storage-cleanup-settings.json");
	}

	async #automatic() {
		if (REVIEW_ONLY_RELEASE) return false;
		const setting = await readJsonFile(this.#settings) as { automatic?: unknown } | undefined;
		return setting?.automatic === true;
	}

	async runIfEnabled() {
		if (!await this.#automatic()) return;
		const review = await this.review();
		if (review.entries.length && await this.#automatic()) await this.apply({ reviewId: review.reviewId, itemIds: review.entries.map(entry => entry.id) });
	}

	#kept(path: string, error: unknown) {
		this.options.log(`storage cleanup: kept ${JSON.stringify(path)}: ${JSON.stringify(errorMessage(error))}`);
	}

	async #reviewBuild(project: { id: string; name: string }, storage: ProjectStorage, worker: BuildWorker, actions: Action[]) {
		const { signal, manager } = this.options;
		await storage.withBuildWorker(worker, async (repo, deadline, checkIdle, integrationRef) => {
			const checking = AbortSignal.any([signal, deadline]);
			for (const root of await buildRoots(worker.path, repo, checking, (path, reason) => this.#kept(path, reason), integrationRef)) {
				const path = join(worker.path, root);
				try {
					const proof = await buildProof(path, this.#now() - 7 * DAY, checking);
					await checkIdle();
					const entry: CleanupEntry = { id: randomUUID(), project: project.name, kind: "build", path, bytes: proof.bytes,
						label: `${worker.label} · ${root}`, reason: "Ignored build output or dependencies. Worker and closed task inactive for at least 7 days." };
					const remove = async () => {
						requireSafe(manager.openProjectStorage(project.id) === storage, "Project reopened. Review again.");
						await storage.withBuildWorker(worker, async (current, timeout, stillIdle, currentRef) => {
							const removing = AbortSignal.any([signal, timeout]);
							requireSafe(current === repo && (await buildRoots(worker.path, current, removing, undefined, currentRef)).includes(root), "Folder no longer qualifies.");
							await stillIdle();
							await removeReviewed(path, proof, removing, { cutoff: this.#now() - 7 * DAY, stillIdle, projectDir: manager.store.projectDir(project.id) });
						});
					};
					actions.push({ entry, remove, workspace: worker.path });
				} catch (error) { this.#kept(path, error); }
			}
		});
	}

	async review(projectId?: string): Promise<Omit<CleanupReviewResponse, "id" | "type">> {
		this.#review = undefined;
		const { manager, signal } = this.options;
		const tempDir = await realpath(this.options.tempDir ?? tmpdir());
		const projects = projectId ? [await manager.store.require(projectId)] : await manager.store.list();
		const actions: Action[] = [];
		const temp = new Set((await readdir(tempDir)).filter(name => name.startsWith("kemiri-artifact-read-")));
		for (const project of projects) {
			signal.throwIfAborted();
			const add = (kind: CleanupEntry["kind"], path: string, label: string, reason: string, proof: FileProof, remove: Action["remove"]) => {
				actions.push({ entry: { id: randomUUID(), project: project.name, kind, path, label, reason, bytes: proof.bytes }, remove });
			};
			const storage = manager.openProjectStorage(project.id);
			if (!storage) this.#kept(manager.store.projectDir(project.id), "Workspace history unavailable: project not open.");
			if (storage) for (const worker of await storage.buildWorkers((path, reason) => this.#kept(path, reason))) {
				signal.throwIfAborted();
				try { await this.#reviewBuild(project, storage, worker, actions); }
				catch (error) { this.#kept(worker.path, error); }
			}
			const dir = manager.store.projectDir(project.id);
			const session = manager.store.sessionPath(project.id);
			for (const name of await readdir(dir)) {
				if (!name.startsWith("session.sqlite.") || !name.endsWith(".backup")) continue;
				const path = join(dir, name);
				try {
					const proof = await copyProof(path, this.#now() - 14 * DAY);
					await verifyUpgradeCopy(session, path, this.#now());
					add("backup", path, name, "No store open errors for at least 14 days. Removing this backup gives up this rollback option.", proof, async () => {
						await verifyUpgradeCopy(session, path, this.#now());
						await removeReviewed(path, proof, signal);
					});
				} catch (error) { this.#kept(path, error); }
			}
			if (!temp.size) continue;
			for (const artifact of await manager.artifacts.libraryRows(project.id)) for (const version of artifact.versions ?? [artifact]) {
				const folder = artifactCopyFolder(manager.store.dataDir, project.id, artifact.id, version.version);
				if (!temp.delete(folder)) continue;
				const path = join(tempDir, folder, version.name);
				try {
					requireSafe(version.projectId === project.id && basename(version.name) === version.name && dirname(path) === join(tempDir, folder), "Invalid copy name.");
					const original = manager.artifacts.filePath(version);
					const proof = await verifyTempCopy(path, original, this.#now(), signal);
					add("temporary", path, version.name, "Unchanged temporary copy, at least 7 days old. The saved version stays.", proof, async () => {
						const retained = await manager.artifacts.get(project.id, `${artifact.id}~${version.version ?? 1}`);
						requireSafe(retained && manager.artifacts.filePath(retained) === original, "Saved version no longer retained.");
						requireSafe((await verifyTempCopy(path, original, this.#now(), signal)).digest === proof.digest, "Temporary copy changed.");
						await removeReviewed(path, proof, signal);
						await rmdir(dirname(path)).catch(() => undefined); // Never recursively delete a temp directory.
					});
				} catch (error) { this.#kept(path, error); }
			}
		}
		signal.throwIfAborted();
		const automatic = await this.#automatic();
		const automaticAvailable = !projectId && !REVIEW_ONLY_RELEASE;
		const reviewId = randomUUID();
		this.#review = { id: reviewId, actions, expires: this.#now() + REVIEW_LIFETIME, automaticAvailable };
		return { reviewId, entries: actions.map(action => action.entry).sort((a, b) => b.bytes - a.bytes), automatic, automaticAvailable };
	}

	async apply(request: Pick<CleanupApplyRequest, "reviewId" | "itemIds" | "automatic">): Promise<Omit<CleanupApplyResponse, "id" | "type">> {
		const review = this.#review;
		this.#review = undefined; // Single use, even on failure. Never retry a destructive action after reconnect.
		const selected = new Set(request.itemIds);
		if (!review || review.id !== request.reviewId || review.expires <= this.#now() ||
			selected.size !== request.itemIds.length || review.actions.filter(item => selected.has(item.entry.id)).length !== selected.size ||
			(request.automatic !== undefined && !review.automaticAvailable)) {
			this.options.log("storage cleanup: refused stale or invalid selection");
			throw new ServerError("bad_request", "Review the current cleanup list before confirming.");
		}
		if (request.automatic !== undefined) await writeJsonFile(this.#settings, { automatic: request.automatic });
		const removed: string[] = [], refused: { id: string; reason: string }[] = [];
		let freedBytes = 0;
		for (const { entry, remove } of review.actions) {
			if (!selected.has(entry.id)) continue;
			try {
				this.options.signal.throwIfAborted();
				await remove();
				this.options.log(`storage cleanup: removed ${JSON.stringify(entry.path)} (${entry.bytes} bytes): ${entry.reason}`);
				removed.push(entry.id);
				freedBytes += entry.bytes;
			} catch (error) {
				this.#kept(entry.path, error);
				refused.push({ id: entry.id, reason: error instanceof CleanupRefusal ? error.message : "Could not verify or remove this item." });
			}
		}
		if (removed.length) this.options.refresh?.(review.actions.flatMap(({ entry, workspace }) => workspace && removed.includes(entry.id) ? [workspace] : []));
		return { removed, freedBytes, refused };
	}
}
