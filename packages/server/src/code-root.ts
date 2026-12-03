import { MAIN_THREAD_ID, type CodeRoot } from "@kemiri/protocol";
import { join } from "node:path";
import { gitRepository } from "./task-changes.ts";
import { lstat, realpath, stat } from "node:fs/promises";
import { sameInode } from "./code-path.ts";
import { ServerError } from "./errors.ts";
import type { ProjectManager } from "./runtime.ts";

/** Resolve only server-owned checkout records. Never revive a removed checkout or accept a client path. */
export async function resolveCodeRoot(manager: Pick<ProjectManager, "store" | "open">, projectId: string, root: CodeRoot, signal?: AbortSignal): Promise<string> {
	let checkout: string | null | undefined;
	if (root.kind === "project") {
		checkout = (await manager.store.require(projectId)).path;
	} else if (root.kind === "workspace") {
		const parts = root.workspaceId.split("/");
		if (![1, 2].includes(parts.length) || parts.some(part => !/^[\w-]{1,200}$/.test(part))) throw new ServerError("not_found", "No such workspace");
		const base = parts.length === 1 ? manager.store.workspacesDir(projectId) : join(manager.store.projectDir(projectId), "threads", parts[0]!, "workers");
		checkout = join(base, parts.at(-1)!);
		// No aliases into another checkout, including through intermediate directory links.
		if (await realpath(checkout).catch(() => undefined) !== checkout ||
			!await lstat(join(checkout, ".jj")).then(info => info.isDirectory(), () => false)) checkout = undefined;
		if (checkout) {
			const repository = await gitRepository((await manager.store.require(projectId)).path, true, signal);
			if (!repository || await gitRepository(checkout, true, signal) !== repository) checkout = undefined;
		}
	} else if (root.kind === "revision") {
		throw new ServerError("bad_request", "A revision is not a working checkout");
	} else {
		const { runtime } = await manager.open(projectId);
		if (root.kind === "worker") {
			const { workers } = await runtime.workers.list();
			const matches = workers.filter(worker => worker.id === root.workerId);
			// IDs are coordinator-local. Do not silently choose a checkout if two threads used the same ID.
			if (matches.length === 1 && matches[0]?.isolation === "workspace") checkout = matches[0].workspacePath;
		} else if (root.threadId !== MAIN_THREAD_ID) {
			checkout = (await runtime.threads.record(root.threadId))?.checkout;
		}
	}
	if (checkout) {
		const recorded = await lstat(checkout).catch(() => undefined);
		if (recorded?.isDirectory()) {
			const resolved = await realpath(checkout).catch(() => undefined);
			const canonical = resolved && await stat(resolved).catch(() => undefined);
			if (resolved && canonical && sameInode(recorded, canonical)) return resolved;
		}
	}
	throw new ServerError("not_found", "No checkout for this code root");
}
