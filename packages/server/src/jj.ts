/**
 * The little jj the harness needs itself: workspace isolation for workers. Everything else (merging, reviewing,
 * resolving conflicts) is the coordinator's work through the usual tools.
 */
import { childEnvironment } from "./child-environment.ts";
import { execFile } from "node:child_process";
import { realpath, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { afterQueuedOperation } from "./queued-operation.ts";

// Parallel worker tools may mutate the same Git-backed jj repository. jj's packed-ref
// export can race even when the workspace names differ; keep our mutations in order.
const workspaceMutations = new Map<string, Promise<unknown>>();

function serializeWorkspaceMutation<T>(repo: string, work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
	const previous = workspaceMutations.get(repo) ?? Promise.resolve();
	const result = afterQueuedOperation(previous, work, signal);
	const settled = result.catch(() => undefined);
	const tail = previous.then(() => settled);
	workspaceMutations.set(repo, tail);
	void tail.then(() => {
		if (workspaceMutations.get(repo) === tail) workspaceMutations.delete(repo);
	});
	return result;
}

export class JjError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "JjError";
	}
}

function run(args: readonly string[], cwd: string, signal?: AbortSignal): Promise<{ stdout: string; stderr: string }> {
	signal?.throwIfAborted();
	return new Promise((resolve, reject) => {
		const child = execFile(
			"jj",
			["--no-pager", "--color=never", ...args],
			{ cwd, env: childEnvironment(), timeout: 60_000, killSignal: "SIGKILL", maxBuffer: 4 * 1024 * 1024, encoding: "utf8" },
			(error, stdout, stderr) => {
				signal?.removeEventListener("abort", killOnAbort);
				if (signal?.aborted) return reject(signal.reason);
				if (error === null) {
					resolve({ stdout, stderr });
					return;
				}
				const code = (error as NodeJS.ErrnoException).code;
				if (code === "ENOENT") {
					reject(new JjError("jj is not installed on this machine, so workspace isolation is unavailable"));
					return;
				}
				const detail = stderr.trim() || stdout.trim() || error.message;
				reject(new JjError(`jj ${args.join(" ")} failed in ${cwd}: ${detail}`));
			},
		);
		// Keep the workspace operation pending until jj exits, not just until the signal is sent.
		const killOnAbort = () => child.kill("SIGKILL");
		signal?.addEventListener("abort", killOnAbort, { once: true });
	});
}

async function exists(path: string): Promise<boolean> {
	return stat(path).then(
		() => true,
		() => false,
	);
}

/** The repository's root, or undefined when `path` is not inside a jj repository. */
export async function jjRoot(path: string, signal?: AbortSignal): Promise<string | undefined> {
	try {
		const { stdout } = await run(["root", "--ignore-working-copy"], path, signal);
		return stdout.trim().length > 0 ? stdout.trim() : undefined;
	} catch (error) {
		if (error instanceof JjError) return undefined;
		throw error;
	}
}

/** Create the workspace unless it is already registered and checked out, so a rerun after a crash is harmless. */
export async function ensureJjWorkspace(options: {
	repo: string;
	/** Workspace name inside the repository; unique per repository. */
	name: string;
	/** Absolute directory of the new working copy, outside the repository. */
	path: string;
	/** Where the new working copy starts; `@` is the checkout the coordinator sees, uncommitted edits included. */
	revision?: string;
}): Promise<void> {
	return serializeWorkspaceMutation(options.repo, () => createWorkspace(options));
}

async function createWorkspace(options: { repo: string; name: string; path: string; revision?: string }): Promise<void> {
	const { repo, name, path } = options;
	const listed = await run(["workspace", "list"], repo);
	const registered = listed.stdout
		.split("\n")
		.some((line) => line.startsWith(`${name}:`));

	if (registered) {
		if (await exists(path)) return;
		// Registered but its directory is gone: drop the stale name and recreate it.
		await run(["workspace", "forget", name], repo);
	} else if (await exists(path)) {
		await rm(path, { recursive: true, force: true });
	}

	await run(["workspace", "add", path, "--name", name, "--revision", options.revision ?? "@"], repo);
}

/** The revision a newly created workspace branched from, without snapshotting or changing its checkout. */
export async function jjWorkspaceRevision(path: string): Promise<string> {
	return (await run(["log", "--ignore-working-copy", "--no-graph", "-r", "@-", "-T", "commit_id"], path)).stdout.trim();
}

/**
 * Check once at a worker turn boundary, when none of its tools is running. A normal jj read snapshots edits;
 * if stale, update-stale snapshots at the old operation, then may leave that snapshot in a different version
 * of the change instead of the checkout. Never silently call that a clean recovery: name those commits.
 * An unavailable old operation is deliberately not auto-recovered: we cannot account for its snapshot safely.
 */
export async function keepJjWorkspaceCurrent(options: {
	repo: string;
	path: string;
	/** Persist recovery coordinates BEFORE a mutating attempt, so a restart cannot hide them or retry blindly. */
	beforeUpdate?: (recovery: { change: string; operation: string }) => Promise<void>;
}): Promise<string | undefined> {
	// Projects can point at a subdirectory; use the same root key as workspace creation/removal, without
	// snapshotting the coordinator's checkout as a side effect of a worker check.
	const repo = (await run(["root", "--ignore-working-copy"], options.repo)).stdout.trim();
	return serializeWorkspaceMutation(repo, async () => {
		const { path } = options;
		let stale: RegExpMatchArray | null;
		try {
			await run(["log", "--no-graph", "-r", "@", "-T", "commit_id"], path);
			return undefined;
		} catch (error) {
			stale = error instanceof JjError ? error.message.match(/working copy is stale \(not updated since operation ([0-9a-f]+)\)/i) : null;
			if (stale === null) throw error;
		}
		const operation = stale[1]!;
		// Resolve the OLD change, not the latest @: abandoning/squashing can replace the workspace's change ID.
		const change = (await run(["log", "--at-op", operation, "--no-graph", "-r", "@", "-T", "change_id"], path)).stdout.trim();
		if (!/^[k-z]+$/.test(change)) throw new JjError("Cannot identify the stale workspace's change; no update attempted.");
		await options.beforeUpdate?.({ change, operation });
		let output = "";
		try {
			const updated = await run(["workspace", "update-stale"], path);
			output = `${updated.stdout}${updated.stderr}`.trim();
			const checkout = (await run(["log", "--ignore-working-copy", "--no-graph", "-r", "@", "-T", "commit_id"], path)).stdout.trim();
			const versions = (await run([
				"log", "--ignore-working-copy", "--no-graph", "-r", `change_id(${change})`, "-T", 'commit_id ++ "\\n"',
			], path)).stdout.trim().split("\n").filter((id) => id.length > 0 && id !== checkout);
			const recovery = versions.length === 0 ? "" :
				` Other versions of your old change may contain your uncommitted edits, NOT in the working copy: ${versions.join(", ")}. Inspect them with \`jj show <commit-id>\` and restore the edits you need before continuing; the harness has not chosen or abandoned a version.`;
			const diagnostic = /warning|error|recovery/i.test(output) || (/divergent/i.test(output) && versions.length === 0)
				? ` jj reported: ${output}` : "";
			return `The harness ran \`jj workspace update-stale\` for your stale workspace.${recovery}${diagnostic}`;
		} catch (error) {
			throw new JjError(`${error instanceof Error ? error.message : String(error)}\n${output}\nWorkspace recovery was attempted once. Edits may be in another version of ${change}; inspect \`jj log -r 'change_id(${change})'\`. The old workspace operation was ${operation}. Do not assume the checkout contains all your edits.`);
		}
	});
}

/** Forget the workspace in the repository and delete its directory. Missing pieces are fine. */
export async function removeJjWorkspace(options: { repo: string; name: string; path: string; signal?: AbortSignal; beforeRemove?: () => Promise<void> }): Promise<void> {
	const { repo, name, path, signal } = options;
	return serializeWorkspaceMutation(repo, async () => {
		const listed = await run(["workspace", "list", "--ignore-working-copy"], repo, signal);
		const registered = listed.stdout.split("\n").some((line) => line.startsWith(`${name}:`));
		await options.beforeRemove?.();
		if (registered) await run(["workspace", "forget", "--ignore-working-copy", name], repo, signal);
		if (signal) {
			// fs.rm does not support cancellation. Wait for the child to exit before allowing path reuse.
			signal.throwIfAborted();
			const child = Bun.spawn(["rm", "-rf", "--", path], { env: childEnvironment(), stdout: "ignore", stderr: "ignore" });
			const cancel = () => child.kill("SIGKILL");
			signal.addEventListener("abort", cancel, { once: true });
			try {
				const code = await child.exited;
				signal.throwIfAborted();
				if (code !== 0) throw new Error(`Could not delete workspace directory (rm exited with ${code})`);
			} finally {
				signal.removeEventListener("abort", cancel);
			}
		} else {
			await rm(path, { recursive: true, force: true });
		}
	}, signal);
}

/** Take one workspace off the repository's list. Its commits stay, and its folder is not touched. */
export async function forgetJjWorkspace(repo: string, name: string): Promise<void> {
	await serializeWorkspaceMutation(repo, () => run(["workspace", "forget", "--ignore-working-copy", name], repo));
}

/** The default directory of a project's worker workspaces, kept out of the repository. */
export function workspacePath(workspacesDir: string, workerId: string): string {
	return join(workspacesDir, workerId);
}

/** Snapshot the checkout into the repository. False when the snapshot leaves out a file that git does not ignore. */
async function saveWorkingCopy(path: string): Promise<boolean> {
	// A rewrite from another workspace leaves this one stale. Recovery records its edits first; otherwise it does nothing.
	await run(["workspace", "update-stale"], path);
	// Left out: new files over the size limit, and every new file where automatic tracking is off.
	const status = await run(["status"], path);
	if (/^Untracked paths:/m.test(status.stdout) || status.stderr.includes("Refused to snapshot")) return false;
	const empty = async () => (await run(["log", "-r", "@", "--no-graph", "-T", "empty"], path)).stdout.trim() === "true";
	if (await empty()) return true;
	await run(["new"], path);
	return empty();
}

/**
 * Remove a deleted thread's checkout, at the real path `path`, once jj holds everything in it that git does not ignore.
 * False when it cannot: the folder is still there, and the caller moves it aside whole. No failure of jj may leave a
 * deletion unfinished, and the saved working-copy change is never abandoned.
 */
export async function saveAndRemoveWorkspace(project: string, name: string, path: string): Promise<boolean> {
	const repo = await jjRoot(project);
	if (!repo) return false;
	return serializeWorkspaceMutation(repo, async () => {
		// jj records real paths. A registration that points elsewhere, or none at all, is not this folder's to forget.
		const ours = await run(["workspace", "root", "--name", name, "--ignore-working-copy"], repo)
			.then(async ({ stdout }) => await realpath(stdout.trim()) === path)
			.catch(() => false);
		if (!ours) return false;
		const saved = await saveWorkingCopy(path).catch(() => false);
		// The change stays in the repository either way, and a registration left behind is harmless.
		await run(["workspace", "forget", "--ignore-working-copy", name], repo).catch(() => undefined);
		// Removal can fail on read-only folders or files of another user. What is left is then moved aside.
		return saved && rm(path, { recursive: true, force: true }).then(() => true, () => false);
	});
}
