import { createHash } from 'node:crypto';
import { isCodeTour, isTourArtifact, parseCodeReference, tourSteps, type CodeRoot, type CodeTour, type TourStepMatch } from '@kemiri/protocol';
import { readFile } from 'node:fs/promises';
import { resolveCodeRoot } from './code-root.ts';
import { revisionFiles } from './code-sources.ts';
import { findGitWorktree, jjCheckoutCommit, withScratchIndex, worktreeGit, type WorktreeGit } from './git-worktree.ts';
import { ProjectFiles } from './project-files.ts';
import { nulRecords } from './revision-files.ts';
import { ServerError } from './errors.ts';
import { gitRepository } from './task-changes.ts';
import type { ProjectManager } from './runtime.ts';

const hash = (quote: string) => createHash('sha256').update(quote).digest('hex');
type ReadText = Awaited<ReturnType<ProjectFiles['read']>>;
type Candidate = { path: string; hash: string; lines: string[] };

/** Exact whole-line ranges only. A duplicate match elsewhere is never silently followed. */
function exactRanges(candidate: Candidate, quote: string, count: number) {
 const text = `\n${candidate.lines.join('\n')}\n`, needle = `\n${quote}\n`;
 const first = text.indexOf(needle);
 if (first < 0) return [];
 const startLine = text.slice(0, first).split('\n').length;
 const location = { path: candidate.path, startLine, endLine: startLine + count - 1, fileHash: candidate.hash };
 // One character after the first start also catches overlapping identical line ranges.
 return text.indexOf(needle, first + 1) < 0 ? [location] : [location, location];
}

/** Find a unique ordered boundary pair near the original lines; it is only a stale preview, not an anchor. */
function staleLocation(candidate: Candidate, oldLines: string[], start: number, end: number) {
 const before = oldLines[0], after = oldLines.at(-1);
 const starts: number[] = [], ends: number[] = [];
 // Limit the approximate preview to nearby lines. Exact relocation still searches the entire file.
 const first = Math.max(0, start - 1 - oldLines.length), last = Math.min(candidate.lines.length, end + oldLines.length);
 for (let index = first; index < last; index++) {
  if (candidate.lines[index] === before) starts.push(index);
  if (candidate.lines[index] === after) ends.push(index);
 }
 if (starts.length === 1 && ends.length === 1 && starts[0]! <= ends[0]!) {
  const range = candidate.lines.slice(starts[0]!, ends[0]! + 1);
  // Count matching lines in order without treating a repeated line as multiple matches.
  const positions = new Map<string, number[]>();
  oldLines.forEach((line, i) => { const indexes = positions.get(line) ?? []; indexes.push(i); positions.set(line, indexes); });
  let cursor = 0, matches = 0;
  for (const line of range) {
   const indexes = positions.get(line); if (!indexes) continue;
   let low = 0, high = indexes.length;
   while (low < high) { const middle = (low + high) >>> 1; if (indexes[middle]! < cursor) low = middle + 1; else high = middle; }
   if (low < indexes.length) { matches++; cursor = indexes[low]! + 1; }
  }
  if (matches > oldLines.length / 2) return { path: candidate.path, startLine: starts[0]! + 1, endLine: ends[0]! + 1, fileHash: candidate.hash };
 }
 const startLine = Math.min(start, candidate.lines.length);
 return { path: candidate.path, startLine, endLine: Math.min(Math.max(startLine, end), candidate.lines.length), fileHash: candidate.hash };
}

export async function matchTourSteps(tour: CodeTour, read: (path: string) => Promise<ReadText>, renamed: ReadonlyMap<string, string>): Promise<TourStepMatch[]> {
 const files = new Map<string, Promise<{ candidate?: Candidate; missing?: boolean }>>();
 function file(path: string) {
  let pending = files.get(path);
  if (!pending) {
   pending = read(path).then(result => result.text === undefined || !result.hash ? {} : { candidate: { path, hash: result.hash, lines: result.text.split(/\r\n|\r|\n/) } }, error => ({ missing: error instanceof ServerError && error.code === 'not_found' }));
   files.set(path, pending);
  }
  return pending;
 }
 const matches: TourStepMatch[] = [];
 for (const step of tourSteps(tour)) {
  if (!step.at) continue;
  const { path, lines: [start, end] } = step.at;
  const pin = step.pin;
  if (!pin || !parseCodeReference(`${path}:${start}-${end}@${tour.commit}`) || hash(pin.quote) !== pin.rangeHash || pin.quote.split('\n').length !== end - start + 1) throw new ServerError('bad_request', `Step ${step.id} has no valid saved fingerprint.`);
  const original = await file(path);
  const candidate = original.candidate;
  if (candidate && end <= candidate.lines.length && (candidate.hash === pin.fileHash || candidate.lines.slice(start - 1, end).join('\n') === pin.quote)) {
   matches.push({ stepId: step.id, status: 'unchanged', location: { path, startLine: start, endLine: end, fileHash: candidate.hash } });
   continue;
  }
  const rename = renamed.get(path);
  const alternate = rename && rename !== path ? await file(rename) : undefined;
  const candidates = [candidate, alternate?.candidate].filter((row): row is Candidate => row !== undefined);
  const exact = candidates.flatMap(row => exactRanges(row, pin.quote, end - start + 1));
  if (exact.length === 1) { matches.push({ stepId: step.id, status: 'moved', location: exact[0]! }); continue; }
  const preview = candidates[0];
  matches.push({ stepId: step.id, status: 'stale', reason: exact.length > 1 ? 'ambiguous' : preview ? 'edited' : original.missing && (!alternate || alternate.missing) ? 'deleted' : 'unavailable',
   ...(preview ? { location: staleLocation(preview, pin.quote.split('\n'), start, end) } : {}) });
 }
 return matches;
}

export function parseTourRenames(bytes: Buffer): Map<string, string> {
 const records = [...nulRecords(bytes)], paths = new Map<string, string>();
 for (let i = 0; i + 2 < records.length; i += 3) {
  const [status, from, to] = records.slice(i, i + 3);
  if (/^R\d+$/.test(status!) && parseCodeReference(`${from}:1`) && parseCodeReference(`${to}:1`)) paths.set(from!, to!);
 }
 return paths;
}

async function renamePaths(git: WorktreeGit, commit: string, target?: string) {
 try {
  const {stdout, truncated} = await git(['diff', '--no-ext-diff', '--no-textconv', '--find-renames', '--name-status', '-z', '--diff-filter=R', commit, ...(target ? [target] : []), '--']);
  return truncated ? new Map<string, string>() : parseTourRenames(stdout);
 } catch { return new Map<string, string>(); } // A pruned base cannot yield rename information. Quotes remain usable.
}

export async function reanchorTour(manager: ProjectManager, files: ProjectFiles, projectId: string, artifactId: string, root: CodeRoot) {
 await manager.store.require(projectId);
 const artifact = await manager.artifacts.require(projectId, artifactId);
 if (!isTourArtifact(artifact)) throw new ServerError('bad_request', 'This artifact is not a code tour.');
 const tour: unknown = JSON.parse(await readFile(manager.artifacts.filePath(artifact), 'utf8'));
 if (!isCodeTour(tour) || !tour.base || tour.base.commit !== tour.commit) throw new ServerError('bad_request', 'Save a validated tour first.');
 const project = await manager.store.require(projectId);
 const gitDir = await gitRepository(project.path, true);
 if (!gitDir) throw new ServerError('not_found', 'This project has no Git repository.');
 let matches: TourStepMatch[];
 if (root.kind === 'revision') {
  const git = worktreeGit(project.path, gitDir);
  if (await git(['cat-file', '-t', root.commit], {maxBytes:64}).then(row => row.stdout.toString().trim(), () => '') !== 'commit') throw new ServerError('not_found', 'No such target commit.');
  const reader = await revisionFiles(manager, projectId);
  matches = await matchTourSteps(tour, path => reader.read(root.commit, path, false), await renamePaths(git, tour.commit, root.commit));
 } else {
  const checkout = await resolveCodeRoot(manager, projectId, root);
  const worktree = await findGitWorktree(checkout);
  const sharedRepository = worktree && await gitRepository(checkout, true) === gitDir;
  let renames = new Map<string, string>();
  if (sharedRepository) {
   if (worktree.colocated && !worktree.jj) renames = await renamePaths(worktreeGit(checkout, worktree.gitDir), tour.commit);
   else if (worktree.jj) renames = await withScratchIndex(checkout, worktree.gitDir, await jjCheckoutCommit(checkout, true), git => renamePaths(git, tour.commit));
  }
  matches = await matchTourSteps(tour, path => files.read(checkout, path, false), renames);
 }
 return { root, taskId: artifact.taskId ?? artifact.madeForTaskId ?? null, matches };
}
