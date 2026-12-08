import { createHash } from 'node:crypto';
import { CodeTourSchema, isCodeTour, parseCodeReference, type CodeTour, type TourStep } from '@kemiri/protocol';
import { Errors } from 'typebox/value';
import { RevisionFiles } from './revision-files.ts';
import { gitRepository } from './task-changes.ts';
import { worktreeGit } from './git-worktree.ts';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

/** Validate only immutable Git blobs through the existing Files reader. Never run project code. */
export async function validateCodeTour(input: unknown, reader: Pick<RevisionFiles, 'read'>): Promise<CodeTour> {
 if (!isCodeTour(input)) {
  const error = [...Errors(CodeTourSchema, input)][0];
  throw new Error(`Invalid tour at ${error?.instancePath || '/'}: ${error?.message ?? 'expected kemiri.tour/1'}`);
 }
 const tour = structuredClone(input);
 const stepIds = new Set<string>();
 const mainIds = new Set(tour.path.map(step => step.id));
 const lanes = new Set(tour.lanes?.map(lane => lane.id));
 if (lanes.size !== (tour.lanes?.length ?? 0)) throw new Error('Duplicate lane ID.');
 const contents = new Map<string, string>();
 const files = new Map<string, Awaited<ReturnType<RevisionFiles['read']>>>();
 async function verify(step: TourStep, previous: TourStep | undefined, earlier: TourStep[], first: boolean) {
  const fail = (message: string): never => { throw new Error(`Step ${step.id}: ${message}`); };
  if (stepIds.has(step.id)) fail('Duplicate step ID.');
  stepIds.add(step.id);
  if (step.lane && !lanes.has(step.lane)) fail(`Unknown lane ${step.lane}.`);
  if (first !== (step.arrive?.kind === 'start')) fail('Only the first main step must have arrive.kind start.');
  delete step.pin;
  if (step.at) {
   const { path, lines: [start, end], expect } = step.at;
   if (!parseCodeReference(`${path}:${start}-${end}@${tour.commit}`)) fail(`Invalid anchor ${path}:${start}-${end}.`);
   let result = files.get(path);
   if (!result) {
    result = await reader.read(tour.commit, path, false).catch(error => fail(`${path}@${tour.commit}: ${error instanceof Error ? error.message : String(error)}`));
    files.set(path, result);
   }
   if (result.text === undefined || !result.hash) return fail(`${path} is not readable non-sensitive text.`);
   const lines = result.text.split(/\r\n|\r|\n/);
   if (end > lines.length) fail(`${path}:${start}-${end} exceeds ${lines.length} lines.`);
   if (!lines[start - 1]?.includes(expect)) fail(`${path}:${start} does not contain expect ${JSON.stringify(expect)}.`);
   const quote = lines.slice(start - 1, end).join('\n');
   contents.set(step.id, quote);
   step.pin = { fileHash: result.hash, rangeHash: hash(quote), quote };
  }
  if (step.arrive) {
   const { kind, via } = step.arrive;
   step.arrive.found = false;
   if (via !== undefined) {
    if (!previous || !contents.get(previous.id)?.includes(via)) fail(`via ${JSON.stringify(via)} is not in the preceding step ${previous?.id ?? '(none)'}.`);
    step.arrive.found = true;
   }
   if (kind === 'crosses' && (!step.lane || !previous?.lane || step.lane === previous.lane)) fail('crosses must change lanes.');
   if (kind === 'continues' && (!step.at || step.at.path !== previous?.at?.path || step.at.lines[0] <= previous.at.lines[1])) fail('continues must move forward in the same file.');
   if (kind === 'returns' && (!step.at?.symbol || !earlier.some(old => old.at?.path === step.at?.path && old.at?.symbol === step.at?.symbol))) fail('returns must name an earlier file and symbol.');
  }
  if (step.loop && !earlier.some(old => old.id === step.loop?.backTo)) fail(`Loop target ${step.loop.backTo} is not earlier in this path.`);
 }
 for (const [index, step] of tour.path.entries()) {
  await verify(step, tour.path[index - 1], tour.path.slice(0, index), index === 0);
  for (const side of step.sides ?? []) {
   if (side.rejoin !== null && !mainIds.has(side.rejoin)) throw new Error(`Step ${step.id}: unknown rejoin ${side.rejoin}.`);
   if (side.kind === 'detour' && side.rejoin !== step.id) throw new Error(`Step ${step.id}: a detour must rejoin its parent.`);
   for (const [index, child] of side.path.entries()) await verify(child, index ? side.path[index - 1] : step, [step, ...side.path.slice(0, index)], false);
  }
 }
 if (!contents.size) throw new Error('A tour must have at least one code anchor.');
 tour.base = { root: 'project', commit: tour.commit, uncommitted: false };
 return tour;
}

export async function validateProjectTour(input: unknown, projectPath: string): Promise<CodeTour> {
 const gitDir = await gitRepository(projectPath, true);
 if (!gitDir) throw new Error('This project has no Git repository.');
 return validateCodeTour(input, new RevisionFiles(worktreeGit(projectPath, gitDir)));
}

export const TOUR_SAVE_GUIDANCE = 'For a request to explain a path through code, read only (never run the code). Save a task artifact named *.tour.json. JSON fields: format "kemiri.tour/1", title, summary, method "reading", commit (full Git ID), optional lanes [{id,label}], path [{id,title,body,lane?,at?:{path,lines:[start,end],symbol?,expect:first-line text},arrive?:{kind,via?:exact text in previous range},sides?:[{kind:detour|branch|error,title,when?,rejoin:step ID or null,path:[steps without sides]}],loop?:{backTo,label}}]. First main step arrive.kind=start; later kinds calls, returns, continues, emits, async, crosses, throws. No commands. Server checks anchors and via text, supplies base and pin hashes, and refuses invalid tours. Use a taskId.';
