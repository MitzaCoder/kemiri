/** Taking the workspaces Kemiri added to a repository off its list. The only change a deletion makes in a code folder. */
import { forgetJjWorkspace, jjRoot } from "./jj.ts";
import { runHostCommand } from "./host-commands.ts";
import { isWithin } from "./project-erase.ts";

const TIMEOUT_MS = 60_000;

/**
 * Forgets the jj workspaces and git worktrees whose recorded folder lay in one of `erased`. Nothing else is touched:
 * commits, branches and other workspaces stay. The folders themselves may already be gone.
 */
export async function forgetProjectWorkspaces(codeFolder: string, erased: readonly string[]): Promise<void> {
	const ours = (path: string) => erased.some(folder => path !== folder && isWithin(path, folder));
	const run = (command: "jj" | "git", args: string[]) => runHostCommand(command, args, { cwd: codeFolder, timeoutMs: TIMEOUT_MS });
	const repo = await jjRoot(codeFolder).catch(() => undefined);
	if (repo) {
		const listed = await run("jj", ["--no-pager", "--color=never", "workspace", "list", "--ignore-working-copy", "-T", 'name ++ "\\n"']);
		if (listed.exitCode !== 0) throw new Error("Could not read the repository's workspaces.");
		for (const name of listed.stdout.split("\n").filter(Boolean)) {
			// Unknown to an old repository: without its folder, nobody can tell whose workspace it is, so it stays.
			const root = await run("jj", ["--no-pager", "--color=never", "workspace", "root", "--ignore-working-copy", "--name", name]);
			if (root.exitCode === 0 && ours(root.stdout.trim())) await forgetJjWorkspace(repo, name);
		}
	}
	const worktrees = await run("git", ["worktree", "list", "--porcelain", "-z"]);
	if (worktrees.exitCode !== 0) return; // No git here.
	for (const field of worktrees.stdout.split("\0")) {
		const path = field.startsWith("worktree ") ? field.slice("worktree ".length) : undefined;
		if (path === undefined || !ours(path)) continue;
		// Twice: also a locked one. Its folder is already gone or about to be erased.
		const removed = await run("git", ["worktree", "remove", "--force", "--force", path]);
		if (removed.exitCode !== 0) throw new Error("Could not take a worktree off the repository's list.");
	}
}
