import { lstat, realpath } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";
import { gitHashPattern, withScratchIndex, worktreeGit, type WorktreeGit } from "./git-worktree.ts";
import { gitRepository, runVcsCommand, VcsCommandError } from "./task-changes.ts";

export const WORK_NOT_PROVEN_ON_MAIN = "Not all its work is proven to be on main.";
export const CLEANUP_HISTORY_LIMIT = 512;
export const CLEANUP_TIMEOUT_MS = 60_000;

/** Unlike a change ID or evolution link, a patch identity must also preserve the content of the change. */
async function patchIdentities(git: WorktreeGit, hashes: string[]) {
 const patches = new Map<string, string>();
 for (let offset = 0; offset < hashes.length; offset += 32) {
  const batch = hashes.slice(offset, offset + 32);
  const identities = await git(["log", "--no-walk=unsorted", "--no-notes", "--no-show-signature", "--format=commit %H", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--ignore-submodules=none", "--binary", "--full-index", "-p", ...batch, "--"], { verbatimPatchId: true });
  for (const line of identities.stdout.toString().trim().split("\n").filter(Boolean)) {
   const [patch, hash] = line.split(" ");
   if (!patch || !gitHashPattern.test(patch) || !hash || !batch.includes(hash) || patches.has(hash)) throw new Error("Invalid patch identity");
   patches.set(hash, patch);
  }
 }
 return patches;
}

async function landed(git: WorktreeGit, main: string, parent: string) {
 if (parent === main) return true;
 const text = async (args: string[]) => (await git(args)).stdout.toString().trim();
 const exclusive = (await text(["rev-list", `--max-count=${CLEANUP_HISTORY_LIMIT + 1}`, parent, `^${main}`])).split("\n").filter(Boolean);
 if (!exclusive.length) return true;
 // An identical tree also proves the result of a squash, regardless of the commit IDs.
 if (await text(["rev-parse", `${parent}^{tree}`]) === await text(["rev-parse", `${main}^{tree}`])) return true;
 if (exclusive.length > CLEANUP_HISTORY_LIMIT) return false;
 const work: string[] = [];
 for (const hash of exclusive) {
  const parents = (await text(["show", "-s", "--format=%P", hash])).split(" ").filter(Boolean);
  if (parents.length !== 1) return false; // Merges need a content proof, not a cherry comparison.
  if (await text(["rev-parse", `${hash}^{tree}`]) !== await text(["rev-parse", `${parents[0]}^{tree}`])) work.push(hash);
 }
 if (!work.length) return true;
 // Squashed commits may share a main commit with unrelated work. Compare every workspace-touched path,
 // not merely the paths with a net diff (a reverted path still needs a content proof).
 const base = await text(["merge-base", "--all", main, parent]);
 if (gitHashPattern.test(base)) {
  const touched = await git(["diff-tree", "--stdin", "--no-commit-id", "-r", "--no-renames", "--ignore-submodules=none", "--name-only", "-z"], { stdin: work.join("\n") + "\n" });
  const paths = [...new Set(touched.stdout.toString().split("\0").filter(Boolean))];
  if (paths.length && paths.length <= 512 && Buffer.from(touched.stdout.toString()).equals(touched.stdout)) {
   const changes = await git(["diff", "--raw", "--no-renames", "--ignore-submodules=none", "-z", parent, main, "--", ...paths.map(path => `:(literal)${path}`)]);
   if (!changes.stdout.length) return true;
  }
 }
 const mainCommits = (await text(["rev-list", "--no-merges", `--max-count=${CLEANUP_HISTORY_LIMIT}`, main, `^${parent}`])).split("\n").filter(Boolean);
 const patches = await patchIdentities(git, [...work, ...mainCommits]);
 const mainPatches = new Set(mainCommits.map(hash => patches.get(hash)).filter(Boolean));
 if (work.every(hash => patches.has(hash) && mainPatches.has(patches.get(hash)))) return true;
 // A squash can combine several commits into one patch, even if unrelated work has since moved main ahead.
 if (!gitHashPattern.test(base)) return false;
 const aggregate = await git(["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--ignore-submodules=none", "--binary", "--full-index", base, parent, "--"], { verbatimPatchId: true });
 const patch = aggregate.stdout.toString().trim().split(" ")[0];
 return !!patch && gitHashPattern.test(patch) && mainPatches.has(patch);
}

function within(path: string, directory: string) {
 const child = relative(directory, path);
 return child !== "" && child !== ".." && !child.startsWith("../") && !isAbsolute(child);
}

/** Read-only proof for the actual workspace and its latest registered revision. Never snapshots or updates stale copies. */
export async function workspaceWorkReason(projectPath: string, path: string, directory: string, name: string, signal: AbortSignal): Promise<string | null> {
 try {
  signal.throwIfAborted();
  if (!within(path, directory) || await realpath(path) !== path || await realpath(directory) !== directory ||
   !(await lstat(join(path, ".jj"))).isDirectory()) return "Its managed jj workspace could not be verified.";
  const projectRoot = await realpath(projectPath);
  if (path === projectRoot || within(projectRoot, path) || within(path, projectRoot)) return "It is inside or contains the project checkout.";
  const repo = await gitRepository(projectPath, true, signal);
  if (!repo || await gitRepository(path, true, signal) !== repo) return "Its jj repository could not be verified.";
  const jj = async (cwd: string, args: string[], op = "@") => (await runVcsCommand("jj", ["--ignore-working-copy", `--at-op=${op}`, ...args], cwd, undefined, false, { signal })).stdout.toString().trim();
  const main = await jj(projectPath, ["log", "--no-graph", "-r", "main", "-T", 'commit_id ++ "\\n"']);
  if (!gitHashPattern.test(main)) return "Main could not be verified.";
  const checkout = async (operation: string) => {
   const output = await jj(path, ["log", "--no-graph", "-r", "@", "-T", 'working_copies.map(|w| w.name()).join(" ") ++ "\\t" ++ parents.map(|p| p.commit_id()).join(" ") ++ "\\t" ++ empty ++ "\\t" ++ conflict'], operation);
   const [names, parent, empty, conflict] = output.split("\t");
   if (conflict === "true") return null;
   if (names !== name || !parent || !gitHashPattern.test(parent) || conflict !== "false") throw new Error("Unverified working copy");
   return { parent, empty: empty === "true" };
  };
  const latest = await checkout("@");
  // A stale checkout may still contain edits relative to its older snapshot, even if its latest @ is empty.
  const debug = await runVcsCommand("jj", ["--ignore-working-copy", "--at-op=@", "debug", "working-copy"], path, undefined, true, { signal });
  const operation = /^Current operation: OperationId\("([a-f0-9]+)"\)/m.exec(debug.stdout.toString())?.[1];
  if (!operation) return "Its working copy could not be verified.";
  const onDisk = await checkout(operation);
  if (!latest || !onDisk) return "It has unresolved conflicts.";
  if (!latest.empty || !onDisk.empty) return "It has uncommitted edits.";
  const dirty = await withScratchIndex(path, repo, onDisk.parent, async git => {
   const [tracked, untracked] = await Promise.all([
    git(["-c", "core.fileMode=true", "-c", "core.symlinks=true", "diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--ignore-submodules=none", "--name-only", "-z", onDisk.parent, "--"]),
    git(["ls-files", "--others", "--exclude-standard", "-z", "--", ".", ":(exclude).jj"]),
   ]);
   return tracked.truncated || untracked.truncated || tracked.stdout.length > 0 || untracked.stdout.length > 0;
  }, signal);
  if (dirty) return "It has uncommitted edits.";
  const git = worktreeGit(path, repo, undefined, signal);
  for (const parent of new Set([latest.parent, onDisk.parent])) {
   if (!await landed(git, main, parent)) return WORK_NOT_PROVEN_ON_MAIN;
  }
  return null;
 } catch (error) {
  if (signal.aborted) return signal.reason?.name === "TimeoutError" ? "Cleanup check timed out." : "Cleanup check was canceled.";
  if (error instanceof VcsCommandError && error.reason === "timeout") return "Cleanup check timed out.";
  if (error instanceof VcsCommandError && error.reason === "output_limit") return "Workspace history exceeded the check limit.";
  return "Its work on main could not be verified.";
 }
}
