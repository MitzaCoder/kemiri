import { lstat, realpath } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";
import { gitHashPattern, withScratchIndex, worktreeGit, type WorktreeGit } from "./git-worktree.ts";
import { buildRoots } from "./storage-build-cleanup.ts";
import { gitRepository, integrationCommit, runVcsCommand, VcsCommandError, verbatimPatchIdSupported } from "./task-changes.ts";

export const WORK_NOT_PROVEN_ON_MAIN = "Not all its work is proven to be on main.";
/** Landing could only have been shown by comparing patches, which this Git cannot do exactly. */
export const WORK_NEEDS_NEWER_GIT = `${WORK_NOT_PROVEN_ON_MAIN} Comparing rewritten changes needs Git 2.38 or newer on this backend.`;
export const NO_INTEGRATION_BRANCH = "No integration branch is configured, so landing cannot be proven.";
/** Anything ignored by Git that is not a proven generated build folder may be the owner's only copy (.env, databases, notes). */
export const LOCAL_FILES_KEPT = "It has ignored local files outside generated build folders.";
/** True for a reason that means "not landed", whichever Git compared it. */
export const isUnlanded = (reason: string | null) => reason === WORK_NOT_PROVEN_ON_MAIN || reason === WORK_NEEDS_NEWER_GIT;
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

async function landed(git: WorktreeGit, main: string, parent: string): Promise<boolean | "needs-newer-git"> {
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
 // Whitespace-insensitive patch identities could call different content the same. Without an exact one, never guess.
 if (!await verbatimPatchIdSupported()) return "needs-newer-git";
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

/** Whether the checkout holds anything Git ignores other than a build folder that Kemiri can prove is regenerated.
 * Never trust an ignore rule alone: ignored is where .env files, local databases and personal notes live. */
async function hasLocalFiles(path: string, repo: string, parent: string, projectPath: string, integrationRef: string | null | undefined, signal: AbortSignal) {
 const marker = await lstat(join(path, ".git")).catch(error => error.code === "ENOENT" ? undefined : Promise.reject(error));
 if (marker && !marker.isFile()) return true; // A repository of its own is not ours to delete.
 const listed = await withScratchIndex(path, repo, parent, async git => {
  const ignored = await git(["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "--no-empty-directory", "-z", "--", ".", ":(exclude).jj"]);
  return ignored.truncated ? undefined : new TextDecoder("utf-8", { fatal: true }).decode(ignored.stdout).split("\0").filter(Boolean);
 }, signal);
 if (!listed) return true;
 if (!listed.length) return false;
 let roots: string[] = [];
 try { roots = await buildRoots(path, projectPath, signal, undefined, integrationRef); }
 catch { signal.throwIfAborted(); } // Anything unproven is local data.
 const generated = new Set(roots.map(root => `${root}/`));
 return listed.some(entry => !generated.has(entry));
}

/** How much of a workspace is only there, for a person to read. Undefined parts could not be told. Reads only. */
export async function workspaceWorkCounts(projectPath: string, path: string, signal: AbortSignal, integrationRef?: string | null): Promise<{ files?: number; commits?: number }> {
 const counts: { files?: number; commits?: number } = {};
 try {
  const repo = await gitRepository(path, true, signal);
  if (!repo) return counts;
  const parent = (await runVcsCommand("jj", ["--ignore-working-copy", "log", "--no-graph", "-r", "@-", "--limit", "1", "-T", "commit_id"], path, undefined, false, { signal })).stdout.toString().trim();
  if (!gitHashPattern.test(parent)) return counts;
  counts.files = await withScratchIndex(path, repo, parent, async git => {
   const [tracked, untracked] = await Promise.all([
    git(["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--ignore-submodules=none", "--name-only", "-z", parent, "--"]),
    git(["ls-files", "--others", "--exclude-standard", "-z", "--", ".", ":(exclude).jj"]),
   ]);
   return [tracked, untracked].reduce((sum, { stdout }) => sum + stdout.toString().split("\0").filter(Boolean).length, 0);
  }, signal);
  const main = integrationRef === null ? undefined : await integrationCommit(projectPath, integrationRef, signal);
  if (main && gitHashPattern.test(main)) counts.commits = (await runVcsCommand("jj", ["--ignore-working-copy", "log", "--no-graph", "-r", `(${main}..@-) ~ empty()`, "-T", `"x"`], path, undefined, false, { signal })).stdout.toString().trim().length;
 } catch { /* What was counted so far. */ }
 return counts;
}

/** Read-only proof for the actual workspace and its latest registered revision. Never snapshots or updates stale copies. */
export async function workspaceWorkReason(projectPath: string, path: string, directory: string, name: string, signal: AbortSignal,
 /** The project's `integrationRef`: `auto` (or unset), `null` for none, or a full ref. */
 integrationRef?: string | null): Promise<string | null> {
 try {
  signal.throwIfAborted();
  if (!within(path, directory) || await realpath(path) !== path || await realpath(directory) !== directory ||
   !(await lstat(join(path, ".jj"))).isDirectory()) return "Its managed jj workspace could not be verified.";
  const projectRoot = await realpath(projectPath);
  if (path === projectRoot || within(projectRoot, path) || within(path, projectRoot)) return "It is inside or contains the project checkout.";
  const repo = await gitRepository(projectPath, true, signal);
  if (!repo || await gitRepository(path, true, signal) !== repo) return "Its jj repository could not be verified.";
  const jj = async (cwd: string, args: string[], op = "@") => (await runVcsCommand("jj", ["--ignore-working-copy", `--at-op=${op}`, ...args], cwd, undefined, false, { signal })).stdout.toString().trim();
  if (integrationRef === null) return NO_INTEGRATION_BRANCH;
  const main = await integrationCommit(projectPath, integrationRef, signal);
  if (!main || !gitHashPattern.test(main)) return "The project's integration branch could not be verified.";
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
  let needsNewerGit = false;
  for (const parent of new Set([latest.parent, onDisk.parent])) {
   const proof = await landed(git, main, parent);
   if (proof === "needs-newer-git") needsNewerGit = true;
   else if (!proof) return WORK_NOT_PROVEN_ON_MAIN;
  }
  if (needsNewerGit) return WORK_NEEDS_NEWER_GIT;
  // Only now: unlanded work is reported as such first, so its generated folders can still be reviewed.
  if (await hasLocalFiles(path, repo, onDisk.parent, projectPath, integrationRef, signal)) return LOCAL_FILES_KEPT;
  return null;
 } catch (error) {
  if (signal.aborted) return signal.reason?.name === "TimeoutError" ? "Cleanup check timed out." : "Cleanup check was canceled.";
  if (error instanceof VcsCommandError && error.reason === "timeout") return "Cleanup check timed out.";
  if (error instanceof VcsCommandError && error.reason === "output_limit") return "Workspace history exceeded the check limit.";
  return "Its work on main could not be verified.";
 }
}
