/** Ignore is necessary, never sufficient. Only known package/build roots next to tracked manifests
 * qualify. In particular databases, local configuration and arbitrary ignored directories aren't roots. */
import type { BoardTask } from "@kemiri/protocol";
import { lstat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { gitHashPattern, worktreeGit } from "./git-worktree.ts";
import { gitRepository, integrationCommit, runVcsCommand } from "./task-changes.ts";
import { DAY, owned, requireSafe } from "./storage-cleanup-files.ts";
import type { WorkerRecord } from "./workers.ts";

export function finishedForWeek(worker: Pick<WorkerRecord, "taskId" | "status" | "updatedAt">,
	task: Pick<BoardTask, "id" | "status" | "settledAt"> | undefined, now: number) {
	return (worker.status === "idle" || worker.status === "done") && !!task && task.id === worker.taskId &&
		(task.status === "done" || task.status === "dropped") && !!task.settledAt &&
		Math.max(Date.parse(worker.updatedAt), Date.parse(task.settledAt)) <= now - 7 * DAY;
}

const generated = [
	{ manifest: /(^|\/)package\.json$/, name: "node_modules", markers: [".bun", ".pnpm", ".package-lock.json"] },
	{ manifest: /(^|\/)build\.gradle(\.kts)?$/, name: "build", markers: ["intermediates", "generated", "kotlin"] },
	{ manifest: /(^|\/)svelte\.config\.[cm]?[jt]s$/, name: ".svelte-kit", markers: ["generated"] },
];

/** Called only after the clean checkout and worker checks. Include both jj snapshots, the project's integration
 * tip (`integrationRef`, `auto` by default) and the workspace Git index: check-ignore --no-index alone would
 * happily discard tracked files. */
export async function buildRoots(root: string, project: string, signal: AbortSignal, kept?: (path: string, reason: string) => void,
	integrationRef?: string | null) {
	const repo = await gitRepository(root, true, signal);
	requireSafe(repo && repo === await gitRepository(project, true, signal), "Workspace repository changed.");
	const git = worktreeGit(root, repo, undefined, signal);
	const debug = await runVcsCommand("jj", ["--ignore-working-copy", "--at-op=@", "debug", "working-copy"], root, undefined, true, { signal });
	const operation = /^Current operation: OperationId\("([a-f0-9]+)"\)/m.exec(debug.stdout.toString())?.[1];
	requireSafe(operation, "Unknown working copy.");
	const tracked = new Set<string>();
	const manifests = new Set<string>();
	const revisions = new Set<string>();
	const integration = await integrationCommit(project, integrationRef, signal);
	requireSafe(integration && gitHashPattern.test(integration), "Unknown integration revision.");
	for (const [op, rev] of [[operation, "@"], ["@", "@"], ["@", "integration"]] as const) {
		const hash = rev === "integration" ? integration : (await runVcsCommand("jj", ["--ignore-working-copy", `--at-op=${op}`, "log", "--no-graph", "-r", rev, "-T", "commit_id"], root, undefined, false, { signal })).stdout.toString().trim();
		requireSafe(gitHashPattern.test(hash), "Unknown checkout revision.");
		if (revisions.has(hash)) continue;
		const paths = (await git(["ls-tree", "-rz", "--name-only", hash])).stdout;
		for (const name of new TextDecoder("utf-8", { fatal: true }).decode(paths).split("\0")) {
			tracked.add(name);
			if (rev === "@" && op === operation && /^[\w./-]+$/.test(name) && !name.split("/").includes("..")) manifests.add(name);
		}
		revisions.add(hash);
	}
	// Use the linked worktree's own index when colocated; non-colocated jj workspaces have no local .git index.
	const gitMarker = await lstat(join(root, ".git")).catch(error => error.code === "ENOENT" ? undefined : Promise.reject(error));
	if (gitMarker) {
		requireSafe(gitMarker.isFile() || gitMarker.isDirectory(), "Invalid workspace Git marker.");
		const index = await runVcsCommand("git", ["-c", "core.fsmonitor=false", "ls-files", "--cached", "-z"], root, undefined, false, { signal });
		for (const name of new TextDecoder("utf-8", { fatal: true }).decode(index.stdout).split("\0")) tracked.add(name);
	}
	const trackedFolded = [...tracked].map(item => item.toLowerCase());
	const roots = new Set<string>();
	for (const file of manifests) for (const { manifest, name, markers } of generated) {
		if (!manifest.test(file)) continue;
		const path = join(dirname(file), name);
		const abs = join(root, path);
		if (!(await lstat(abs).catch(() => undefined))?.isDirectory()) continue;
		const folded = path.toLowerCase();
		if (trackedFolded.some(item => item === folded || item.startsWith(folded + "/"))) {
			kept?.(abs, "Folder includes tracked files.");
			continue;
		}
		if (!(await owned(abs)).isDirectory()) continue;
		let found = false;
		for (const marker of markers) {
			const info = await lstat(join(abs, marker)).catch(() => undefined);
			if (info && (info.isFile() || info.isDirectory())) found = true;
		}
		if (!found) {
			kept?.(abs, "No generated output marker.");
			continue;
		}
		const match = await runVcsCommand("git", ["-c", "core.fsmonitor=false", `--git-dir=${repo}`, `--work-tree=${root}`,
			"check-ignore", "--no-index", "--verbose", "-z", "--stdin"], root, undefined, false, { stdin: path + "\0", acceptExitCode: 1, signal });
		const [source, , pattern, matched] = match.stdout.toString().split("\0");
		if (!source || !/(^|\/)\.gitignore$/.test(source) || !manifests.has(source) || !pattern || pattern.startsWith("!") || matched !== path) {
			kept?.(abs, "No matching ignore rule from a tracked file.");
			continue;
		}
		if (!(await owned(join(root, source))).isFile()) continue;
		const blob = (await git(["hash-object", "--no-filters", "--", source])).stdout.toString().trim();
		const rules = (await git(["rev-parse", ...[...revisions].map(hash => `${hash}:${source}`)])).stdout.toString().trim().split("\n");
		if (rules.length === revisions.size && rules.every(hash => hash === blob)) roots.add(path);
		else kept?.(abs, "Ignore rules changed between checkouts.");
	}
	return [...roots];
}
