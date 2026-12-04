import { CHANGE_SET_LIMIT, readEvolution, readPatchIdentities, type ChangeSetLedger } from "./task-change-sets.ts";
import type { WorktreeGit } from "./git-worktree.ts";

// Only immutable facts are retained across refreshes. A new integration tip gets a new key.
const landingByHead = new Map<string, boolean>();
const CACHE_LIMIT = 4096;

/** A picker scan shares the main-side evolution read across all its checkouts. */
export class CodeSourceLanding {
 private evolutionQueue: Promise<unknown> = Promise.resolve();
 private mainEvolution = new Map<string, Promise<{ versions: Set<string>; complete: boolean }>>();
 constructor(private path: string, private repo: string, private main: string, private git: WorktreeGit,
  private signal: AbortSignal, private ledger: () => Promise<ChangeSetLedger>) {}

 private async hashes(args: string[]) {
  return (await this.git(["rev-list", ...args])).stdout.toString().trim().split("\n").filter(Boolean);
 }

 private async readPredecessors(hashes: string[]): Promise<{ versions: Set<string>; complete: boolean }> {
  const versions = new Set(hashes);
  try {
   const evolution = await readEvolution(this.path, hashes, this.signal, true);
   for (const [hash, previous] of evolution ?? []) {
    versions.add(hash);
    for (const predecessor of previous) versions.add(predecessor);
   }
   return { versions, complete: true };
  } catch {
   this.signal.throwIfAborted();
   // A heavily rewritten commit can exhaust the review limit. Retain what other batches prove.
   if (hashes.length === 1) return { versions, complete: false };
   const middle = Math.floor(hashes.length / 2);
   const left = await this.readPredecessors(hashes.slice(0, middle));
   const right = await this.readPredecessors(hashes.slice(middle));
   return { versions: new Set([...left.versions, ...right.versions]), complete: left.complete && right.complete };
  }
 }

 private async predecessors(hashes: string[]) {
  const missing = hashes.filter(hash => !this.mainEvolution.has(hash));
  for (let offset = 0; offset < missing.length; offset += 16) {
   const batch = missing.slice(offset, offset + 16);
   // Defer execution until all promises are registered, and share the result with overlapping ranges.
   const result = this.evolutionQueue.then(() => this.readPredecessors(batch));
   this.evolutionQueue = result.catch(() => undefined);
   for (const hash of batch) this.mainEvolution.set(hash, result);
  }
  const batches = await Promise.all(new Set(hashes.map(hash => this.mainEvolution.get(hash)!)));
  return { versions: new Set(batches.flatMap(batch => [...batch.versions])), complete: batches.every(batch => batch.complete) };
 }

 async landed(commit: string, ahead: number, behind: number, taskId?: string): Promise<boolean | undefined> {
  if (!ahead) return true;
  if (!behind) return false;
  if (ahead > CHANGE_SET_LIMIT) return undefined;
  const key = `${this.repo}\0${this.main}\0${commit}`;
  const cached = landingByHead.get(key);
  if (cached !== undefined) return cached;
  const landed = await this.compare(commit, behind, taskId);
  if (landed !== undefined) {
   landingByHead.set(key, landed);
   if (landingByHead.size > CACHE_LIMIT) landingByHead.delete(landingByHead.keys().next().value!);
  }
  return landed;
 }

 private async compare(commit: string, behind: number, taskId?: string) {
  const range = `${this.main}...${commit}`;
  // Git's cherry comparison covers duplicate/cherry-picked patches even without a jj predecessor.
  // Limit this diff walk to the same bounded range as task change sets.
  let waiting = await this.hashes(behind <= CHANGE_SET_LIMIT ? ["--right-only", "--cherry-pick", range] : ["--right-only", range]);
  if (!waiting.length) return true;
  // Evolution proves rebases and squashes that changed the patch. It is not enough for another
  // commit of the same task to be landed: every exclusive workspace commit must be represented.
  const candidates = await this.hashes([`--max-count=${CHANGE_SET_LIMIT}`, this.main, `^${commit}`]);
  const { versions, complete } = await this.predecessors(candidates);
  waiting = waiting.filter(hash => !versions.has(hash));
  if (!waiting.length) return true;
  if (behind <= CHANGE_SET_LIMIT) return complete ? false : undefined;
  // Older work may have landed outside the recent range. Use attributed versions as candidates,
  // never the task status or trailer alone as proof that a specific workspace's work landed.
  if (taskId) {
   const ledger = await this.ledger();
   const attributed = [...new Set(ledger.changes.filter(change => change.taskId === taskId)
    .flatMap(change => [...change.commits, ...(change.versions ?? []).map(version => version.hash)]))];
   if (attributed.length > CHANGE_SET_LIMIT) return undefined;
   const landed: string[] = [];
   for (const hash of attributed) {
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash)) continue;
    if (await this.git(["merge-base", "--is-ancestor", hash, this.main]).then(() => true, () => false)) landed.push(hash);
   }
   const olderVersions = await this.predecessors(landed);
   waiting = waiting.filter(hash => !olderVersions.versions.has(hash));
   if (!waiting.length) return true;
   const patches = await readPatchIdentities(this.repo, [...landed, ...waiting], this.signal);
   const landedPatches = new Set(landed.map(hash => patches.get(hash)).filter(Boolean));
   if (waiting.every(hash => landedPatches.has(patches.get(hash)))) return true;
  }
  // The bounded history couldn't establish either answer. Don't claim unlanded or clean.
  return undefined;
 }
}
