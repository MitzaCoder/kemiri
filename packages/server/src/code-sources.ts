import { CODE_SOURCE_DISTANCE_CAP, type CodeRoot, type CodeSource, type CodeSourcesListResponse } from "@kemiri/protocol";
import { lstat, readdir, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { resolveCodeRoot } from "./code-root.ts";
import { CodeSourceLanding } from "./code-source-landing.ts";
import { isCodePath, resolveCodePath } from "./code-path.ts";
import { ServerError } from "./errors.ts";
import { findGitWorktree, gitHashPattern, jjCheckoutCommit, withScratchIndex, worktreeGit, type WorktreeGit } from "./git-worktree.ts";
import { nulRecords, RevisionFiles } from "./revision-files.ts";
import type { ProjectManager } from "./runtime.ts";
import { gitIntegrationTip, gitRepository, runVcsCommand } from "./task-changes.ts";

const MAX_SOURCES = 256;
const MAX_PATH_BYTES = 8 * 1024 * 1024;
const MAX_CHANGED_PATHS = 20_000;
const text = async (git: WorktreeGit, args: string[]) => (await git(args)).stdout.toString().trim();
const revisionRoot = (commit: string): CodeRoot => ({ kind: "revision", commit });

async function repository(manager: ProjectManager, projectId: string, signal?: AbortSignal) {
 const project = await manager.store.require(projectId);
 const gitDir = await gitRepository(project.path, true, signal);
 const git = gitDir ? worktreeGit(project.path, gitDir) : undefined;
 return { project, git, gitDir };
}

const revisionReaders = new Map<string, RevisionFiles>();
export async function revisionFiles(manager: ProjectManager, projectId: string, signal?: AbortSignal) {
 const { project, git, gitDir } = await repository(manager, projectId, signal);
 if (!git || !gitDir) throw new ServerError("not_found", "This project has no Git repository");
 const key = `${gitDir}\0${project.path}`;
 let reader = revisionReaders.get(key);
 if (!reader) {
  if (revisionReaders.size >= 8) revisionReaders.delete(revisionReaders.keys().next().value!);
  reader = new RevisionFiles(git); revisionReaders.set(key, reader);
 }
 return reader;
}

async function integration(git: WorktreeGit, configured: string | null | undefined) {
 return (await gitIntegrationTip(args => text(git, args), configured))?.tip;
}

async function commitAtCheckout(root: string, signal?: AbortSignal, withTime = false) {
 const worktree = await findGitWorktree(root, signal);
 if (!worktree) return;
 if (withTime && worktree.jj) {
  const result = await runVcsCommand("jj", ["--ignore-working-copy", "--at-op=@", "log", "--no-graph", "-r", "@", "-T", 'parents.map(|p| p.commit_id()).join(" ") ++ "\\t" ++ parents.map(|p| p.committer().timestamp().format("%Y-%m-%dT%H:%M:%S%:z")).join(" ") ++ "\\t" ++ committer.timestamp().format("%Y-%m-%dT%H:%M:%S%:z")'], root, 4096, false, { signal });
  const [parents, parentTimes, workingCopyAt] = result.stdout.toString().trim().split("\t");
  const commit = parents?.split(" ")[0];
  if (!commit || !gitHashPattern.test(commit)) return;
  return { worktree, commit, workingCopyAt, committedAt: parentTimes?.split(" ")[0] };
 }
 const commit = worktree.jj ? await jjCheckoutCommit(root, true, signal) : await text(worktreeGit(root, worktree.gitDir, undefined, signal), ["rev-parse", "--verify", "HEAD"]);
 if (!gitHashPattern.test(commit)) return;
 return { worktree, commit, workingCopyAt: undefined, committedAt: undefined };
}

async function withCheckoutIndex<T>(root: string, checkout: NonNullable<Awaited<ReturnType<typeof commitAtCheckout>>>, read: (git: WorktreeGit) => Promise<T>, signal?: AbortSignal) {
 return checkout.worktree.colocated && !checkout.worktree.jj ? read(worktreeGit(root, checkout.worktree.gitDir, undefined, signal)) :
  withScratchIndex(root, checkout.worktree.gitDir, checkout.commit, read, signal);
}

async function changedOnDisk(git: WorktreeGit, base: string) {
 const [tracked, untracked] = await Promise.all([
  git(["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-only", "-z", base, "--"], { maxBytes: MAX_PATH_BYTES, keepPrefix: true }),
  git(["ls-files", "--others", "--exclude-standard", "-z"], { maxBytes: MAX_PATH_BYTES, keepPrefix: true }),
 ]);
 return boundedPaths([...nulRecords(tracked.stdout), ...nulRecords(untracked.stdout)], tracked.truncated || untracked.truncated);
}
async function uncommittedPaths(git: WorktreeGit) {
 const result = await git(["status", "--porcelain=v1", "--no-renames", "--untracked-files=all", "-z"], { maxBytes: MAX_PATH_BYTES, keepPrefix: true });
 return boundedPaths(Array.from(nulRecords(result.stdout), record => record.slice(3)), result.truncated);
}
function boundedPaths(paths: Iterable<string>, truncated: boolean) {
 const unique = new Set<string>();
 for (const path of paths) {
  if (!path || !isCodePath(path)) continue;
  if (unique.size >= MAX_CHANGED_PATHS) { truncated = true; break; }
  unique.add(path);
 }
 return { paths: [...unique], truncated };
}

async function directoryIds(dir: string) {
 return (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter(entry => entry.isDirectory() && /^[\w-]{1,200}$/.test(entry.name)).map(entry => entry.name).sort();
}

async function branchSources(path: string, git: WorktreeGit): Promise<CodeSource[]> {
 const refs = (await git(["for-each-ref", `--count=${MAX_SOURCES}`, "--format=%(refname)%09%(objectname)", "refs/heads", "refs/remotes"], { maxBytes: 256 * 1024 })).stdout.toString();
 const branches = new Map<string, string>();
 for (const line of refs.split("\n")) {
  const [ref, commit] = line.split("\t");
  if (ref && commit && gitHashPattern.test(commit)) branches.set(ref.replace(/^refs\/(heads|remotes)\//, ""), commit);
 }
 if (await findGitWorktree(path).then(root => root?.jj)) {
  // Local bookmarks can be newer than their exported Git refs. Do not snapshot or export them.
  const output = await runVcsCommand("jj", ["--ignore-working-copy", "--at-op=@", "bookmark", "list", "-T", 'name ++ "\\t" ++ if(conflict, "", normal_target.commit_id()) ++ "\\n"'], path, 256 * 1024, true).catch(() => undefined);
  for (const line of output?.stdout.toString().split("\n") ?? []) {
   const [name, commit] = line.split("\t");
   if (name && commit && gitHashPattern.test(commit)) branches.set(name, commit);
  }
 }
 return [...branches].slice(0, MAX_SOURCES).map(([label, commit]) => ({ root: revisionRoot(commit), label, group: "branch", commit }));
}

export async function resolveCodeSource(manager: ProjectManager, projectId: string, revision: string): Promise<CodeSource> {
 const { project, git } = await repository(manager, projectId);
 if (!git) throw new ServerError("not_found", "This project has no Git repository");
 const input = revision.trim();
 // Accept names, Git IDs and jj change IDs but not a revision expression that could expand a large revset.
 if (!/^[\w./@-]{1,256}$/.test(input) || input.startsWith("-") || input.includes("..")) throw new ServerError("bad_request", "Enter a branch, bookmark, commit or change ID");
 let commit = await text(git, ["rev-parse", "--verify", "--end-of-options", `${input}^{commit}`]).catch(() => "");
 if (!gitHashPattern.test(commit) && await findGitWorktree(project.path).then(root => root?.jj)) {
  // Quote the single symbol, so the input cannot be interpreted as a jj revset expression.
  commit = (await runVcsCommand("jj", ["--ignore-working-copy", "--at-op=@", "log", "--no-graph", "-r", `\"${input}\"`, "-T", 'commit_id ++ "\\n"'], project.path, 4096).catch(() => undefined))?.stdout.toString().trim() ?? "";
 }
 if (!gitHashPattern.test(commit)) throw new ServerError("not_found", "No unique revision matches that name");
 return { root: revisionRoot(commit), label: input, group: "branch", commit };
}

function newestTime(...times: (string | undefined)[]) {
 const newest = Math.max(...times.map(time => time ? Date.parse(time) : -Infinity).filter(Number.isFinite));
 return Number.isFinite(newest) ? new Date(newest).toISOString() : undefined;
}

async function dirtyChangeTime(root: string, paths: string[], signal: AbortSignal) {
 let newest = -Infinity;
 for (const path of paths) {
  if (signal.aborted) break;
  // A deleted file has no mtime; use its nearest surviving parent directory.
  // Resolve parents inside the checkout, never follow a changed file symlink.
  let parent = dirname(path);
  while (true) {
   const directory = await resolveCodePath(root, parent).catch(() => undefined);
   if (directory) {
    const info = await lstat(parent === dirname(path) ? join(directory, path.split("/").at(-1)!) : directory).catch(() => undefined)
     ?? await lstat(directory).catch(() => undefined);
    if (info) newest = Math.max(newest, info.mtimeMs);
    break;
   }
   if (parent === ".") break;
   parent = dirname(parent);
  }
 }
 return Number.isFinite(newest) ? new Date(newest).toISOString() : undefined;
}

const commitTimes = new Map<string, string>();
const distanceByHeads = new Map<string, { ahead: number; behind: number }>();
const DISTANCE_TIMEOUT_MS = 2000;

/** Cache only completed counts; a timed-out walk may succeed on a later refresh. */
export async function codeSourceDistance(path: string, gitDir: string, main: string, commit: string, deadline: AbortSignal) {
 const key = `${gitDir}\0${main}\0${commit}`;
 let counts = distanceByHeads.get(key);
 if (!counts) {
  const git = worktreeGit(path, gitDir, undefined, AbortSignal.any([deadline, AbortSignal.timeout(DISTANCE_TIMEOUT_MS)]));
  const output = await text(git, ["rev-list", "--left-right", "--count", `${main}...${commit}`]).catch(() => "");
  if (!/^\d+\s+\d+$/.test(output)) return;
  const [behind, ahead] = output.split(/\s+/).map(Number) as [number, number];
  if (!Number.isSafeInteger(ahead) || !Number.isSafeInteger(behind)) return;
  counts = { ahead, behind };
  distanceByHeads.set(key, counts);
  if (distanceByHeads.size > 4096) distanceByHeads.delete(distanceByHeads.keys().next().value!);
 }
 return { ...counts, distance: {
  ahead: Math.min(counts.ahead, CODE_SOURCE_DISTANCE_CAP), behind: Math.min(counts.behind, CODE_SOURCE_DISTANCE_CAP),
  aheadCapped: counts.ahead > CODE_SOURCE_DISTANCE_CAP, behindCapped: counts.behind > CODE_SOURCE_DISTANCE_CAP,
 } };
}
function sortedSources(sources: CodeSource[]) {
 const groups = [...new Set(sources.map(source => source.group))];
 return sources.sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group) || (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? ""));
}

type SourceCatalog = Omit<CodeSourcesListResponse, "type" | "id">;
const scansByManager = new WeakMap<ProjectManager, Map<string, Promise<SourceCatalog>>>();
/** Concurrent viewers share an in-flight scan; a new explicit refresh reads fresh facts. */
export function listCodeSources(manager: ProjectManager, projectId: string): Promise<SourceCatalog> {
 let scans = scansByManager.get(manager);
 if (!scans) { scans = new Map(); scansByManager.set(manager, scans); }
 const pending = scans.get(projectId);
 if (pending) return pending;
 const scan = collectCodeSources(manager, projectId);
 scans.set(projectId, scan);
 const finished = () => { if (scans.get(projectId) === scan) scans.delete(projectId); };
 void scan.then(finished, finished);
 return scan;
}

async function collectCodeSources(manager: ProjectManager, projectId: string): Promise<SourceCatalog> {
 const { project, git, gitDir } = await repository(manager, projectId);
 const { runtime } = await manager.open(projectId);
 const [{ workers }, threads, board] = await Promise.all([runtime.workers.list(), runtime.threads.list(true), runtime.board.get(true)]);
 const tasks = new Map(board.tasks.map(task => [task.id, task]));
 const sources: CodeSource[] = [{ root: { kind: "project" }, label: "Project folder", group: "project" }];
 const paths = new Map<string, string>([["project", project.path]]);
 const threadsDir = join(manager.store.projectDir(projectId), "threads");
 const dirs = [{ dir: manager.store.workspacesDir(projectId), prefix: "" }];
 for (const id of (await directoryIds(threadsDir)).slice(0, MAX_SOURCES)) dirs.push({ dir: join(threadsDir, id, "workers"), prefix: `${id}/` });
 const workerByPath = new Map(workers.filter(worker => worker.workspacePath).map(worker => [worker.workspacePath!, worker]));
 let truncated = false;
 for (const { dir, prefix } of dirs) {
  for (const name of await directoryIds(dir)) {
   if (sources.length >= MAX_SOURCES) { truncated = true; break; }
   const path = join(dir, name);
   if (await realpath(path).catch(() => undefined) !== path || !await lstat(join(path, ".jj")).then(info => info.isDirectory(), () => false)) continue;
   const worker = workerByPath.get(path), task = worker?.taskId ? tasks.get(worker.taskId) : undefined;
   const root: CodeRoot = { kind: "workspace", workspaceId: prefix + name };
   paths.set(prefix + name, path);
   sources.push({ root, label: task?.title ?? worker?.title ?? name, group: worker?.status === "running" ? "working" : "leftover",
    workerId: worker?.id, taskId: worker?.taskId ?? undefined, taskState: task?.state?.kind, lastUsedAt: newestTime(worker?.updatedAt), threadId: worker?.threadId ?? (prefix ? prefix.slice(0, -1) : "main"),
    step: worker?.status === "running" ? task?.live?.plan?.find(step => step.status === "doing")?.text ?? task?.live?.pulse?.label ?? "Working" : undefined });
  }
 }
 for (const thread of threads) {
  if (thread.main || sources.length >= MAX_SOURCES) continue;
  const root: CodeRoot = { kind: "thread", threadId: thread.id };
  const path = await resolveCodeRoot(manager, projectId, root).catch(() => undefined);
  if (!path) continue;
  paths.set(`thread:${thread.id}`, path);
  sources.push({ root, label: thread.title, group: "background", threadId: thread.id, taskId: thread.taskId ?? undefined, taskState: thread.taskId ? tasks.get(thread.taskId)?.state?.kind : undefined, lastUsedAt: newestTime(thread.updatedAt) });
 }
 if (!git) return { sources: sortedSources(sources), truncated };
 const [main, branches] = await Promise.all([integration(git, project.integrationRef), branchSources(project.path, git)]);
 if (branches.length >= MAX_SOURCES) truncated = true;
 sources.push(...branches);
 // Reuse counts for checkouts at the same commit. Work through rows in a small pool, not 51 parallel Git scans.
 const deadline = AbortSignal.timeout(12_000);
 const scanGit = worktreeGit(project.path, gitDir!, undefined, deadline);
 let ledger: ReturnType<typeof runtime.taskChanges.changeSetLedger> | undefined;
 const landing = main ? new CodeSourceLanding(project.path, gitDir!, main, scanGit, deadline, () => ledger ??= runtime.taskChanges.changeSetLedger(gitDir!)) : undefined;
 const commitTime = async (commit: string) => {
  const key = `${gitDir}\0${commit}`;
  const cached = commitTimes.get(key);
  if (cached) return cached;
  const time = await text(scanGit, ["show", "-s", "--format=%cI", commit]);
  commitTimes.set(key, time);
  if (commitTimes.size > 4096) commitTimes.delete(commitTimes.keys().next().value!);
  return time;
 };
 const counts = new Map<string, ReturnType<typeof codeSourceDistance>>();
 const distance = (commit: string) => {
  if (!main) return Promise.resolve(undefined);
  let result = counts.get(commit);
  if (!result) {
   result = codeSourceDistance(project.path, gitDir!, main, commit, deadline);
   counts.set(commit, result);
  }
  return result;
 };
 // Surface the work that is happening now before measuring older checkouts.
 const priority = (source: CodeSource) => source.group === "working" ? 0 : source.group === "project" ? 1 : source.group === "background" ? 2 : source.group === "branch" ? 4 : 3;
 const scanOrder = [...sources].sort((a, b) => priority(a) - priority(b));
 let next = 0;
 await Promise.all(Array.from({ length: 6 }, async () => {
  while (next < sources.length && !deadline.aborted) {
   const source = scanOrder[next++]!;
   try {
    if (source.root.kind === "revision") {
     const [delta, time] = await Promise.all([distance(source.root.commit), commitTime(source.root.commit)]);
     Object.assign(source, delta);
     source.lastUsedAt = newestTime(time);
     if (delta) source.landedOnMain = delta.ahead === 0;
    }
    else {
     const path = source.root.kind === "project" ? project.path : source.root.kind === "workspace" ? paths.get(source.root.workspaceId) : source.root.kind === "thread" ? paths.get(`thread:${source.root.threadId}`) : undefined;
     if (!path) continue;
     if (source.root.kind === "workspace" && await gitRepository(path, true, deadline) !== gitDir) continue;
     const checkout = await commitAtCheckout(path, deadline, true);
     if (!checkout) continue;
     source.commit = checkout.commit;
     const [delta, dirty, time] = await Promise.all([distance(checkout.commit), withCheckoutIndex(path, checkout, uncommittedPaths, deadline), checkout.committedAt ?? commitTime(checkout.commit)]);
     Object.assign(source, delta);
     if (!dirty.truncated) source.uncommitted = dirty.paths.length;
     source.readAt = new Date().toISOString();
     source.lastUsedAt = newestTime(source.lastUsedAt, time, checkout.workingCopyAt, await dirtyChangeTime(path, dirty.paths, deadline));
     if (delta && landing) source.landedOnMain = await landing.landed(checkout.commit, delta.ahead, delta.behind, source.taskId);
    }
   } catch { /* Metadata can be unavailable for stale or busy checkouts. Keep the source selectable. */ }
   if (source.group === "leftover" && (source.landedOnMain !== true || source.uncommitted !== 0)) source.group = "finished";
  }
 }));
 // A time-limited scan must not imply that unmeasured workspaces are clean or integrated.
 for (const source of sources) if (source.group === "leftover" && (source.ahead === undefined || source.uncommitted === undefined)) source.group = "finished";
 return { sources: sortedSources(sources), integration: main ? revisionRoot(main) : undefined, truncated: truncated || deadline.aborted || next < sources.length };
}

export async function changedCodePaths(manager: ProjectManager, projectId: string, root: CodeRoot) {
 const { git, project } = await repository(manager, projectId);
 if (!git) return { paths: [], truncated: false };
 const main = await integration(git, project.integrationRef);
 if (!main) return { paths: [], truncated: false };
 if (root.kind === "revision") {
  const { stdout, truncated } = await git(["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-only", "-z", main, root.commit, "--"], { maxBytes: MAX_PATH_BYTES, keepPrefix: true });
  return { ...boundedPaths(nulRecords(stdout), truncated), integration: revisionRoot(main) };
 }
 const path = await resolveCodeRoot(manager, projectId, root);
 const checkout = await commitAtCheckout(path);
 return checkout ? { ...await withScratchIndex(path, checkout.worktree.gitDir, main, index => changedOnDisk(index, main)), integration: revisionRoot(main) } : { paths: [], truncated: false };
}
