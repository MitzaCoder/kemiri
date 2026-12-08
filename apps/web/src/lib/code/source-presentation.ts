import type { BoardTask, CodeSource, ThreadSummary, WorkerSummary } from '@kemiri/protocol';
import { filterCodeSources } from './source-picker.js';
import { taskMascots, type TaskMascotKind } from '../generated/task-mascot.js';

export type SourceTask = Pick<BoardTask, 'id' | 'title' | 'status' | 'state' | 'archived'>;
export const SOURCE_GROUPS = [
 { key: 'project', label: 'Project' },
 { key: 'working', label: 'Working now' },
 { key: 'finished', label: 'Finished, not on main yet' },
 { key: 'background', label: 'Background jobs' },
 { key: 'branch', label: 'Branches' },
 { key: 'leftover', label: 'Old workspaces' },
] as const;
type SourceGroup = typeof SOURCE_GROUPS[number]['key'];
type TaskKind = NonNullable<CodeSource['taskState']>;
const statusKinds: Record<BoardTask['status'], TaskKind> = { todo: 'todo', in_progress: 'working', blocked: 'blocked_by_task', review: 'review', waiting: 'waiting_outside', done: 'done', dropped: 'dropped' };
const stateWords: Record<TaskKind, string> = {
 failed: 'Failed', answer_needed: 'Answer needed', steps_needed: 'Your steps', clarifying: 'Clarifying', review: 'In review', working: 'Working', paused: 'Paused', blocked_by_task: 'Blocked', waiting_outside: 'Waiting', todo: 'To do', done: 'Task done', dropped: 'Task dropped',
};
function taskKind(row: CodeSource, factsSupported: boolean, task?: SourceTask): TaskKind | undefined {
 return (factsSupported ? row.taskState : undefined) ?? task?.state?.kind ?? (task ? statusKinds[task.status] : undefined);
}
function commitCount(count: number, capped = false) { return `${capped ? 'over ' : ''}${count.toLocaleString('en-US')} commit${count === 1 ? '' : 's'}`; }
export function behindCount(row: CodeSource | undefined) {
 return row?.distance ? commitCount(row.distance.behind, row.distance.behindCapped) : row?.behind === undefined ? 'Not checked yet' : commitCount(row.behind);
}
export const OLDER_CODE_HINT = 'Code here may be older than main';
export function uncommittedSentence(count: number) { return `${count} file${count === 1 ? '' : 's'} not committed`; }
export function editActionLabel(count: number) { return `See the ${count} edit${count === 1 ? '' : 's'}`; }

/** An old backend's positive ahead count may be a rewritten commit, not unlanded work. */
function landing(row: CodeSource, factsSupported: boolean): boolean | undefined {
 return factsSupported ? row.landedOnMain : row.ahead === 0 ? true : undefined;
}
function commitSentence(row: CodeSource, factsSupported: boolean) {
 const landed = landing(row, factsSupported);
 if (row.distance) {
  const { ahead, behind, aheadCapped } = row.distance;
  if (!ahead && !behind) return 'Up to date with main';
  const parts = [landed === true && ahead > 0 ? 'Work landed on main' : '',
   ahead > 0 ? `${commitCount(ahead, aheadCapped)} ${landed === false ? 'not on main yet' : 'ahead'}` : '',
   behind > 0 ? `${behindCount(row)} behind main` : ''];
  return parts.filter(Boolean).join(' · ');
 }
 if (row.group === 'project' || row.group === 'branch') {
  if (row.ahead === undefined || row.behind === undefined) return 'Not checked yet';
  const parts = [row.ahead > 0 ? `${commitCount(row.ahead)} not on main yet` : '', row.behind > 0 ? `${commitCount(row.behind)} behind main` : ''].filter(Boolean);
  return parts.join(' · ') || 'Same as main';
 }
 if (landed === true) return row.ahead === 0 && row.behind === 0 ? 'Same as main' : 'Landed on main';
 if (landed === false) return row.ahead ? `${commitCount(row.ahead)} not on main yet` : 'Not on main yet';
 return 'Not checked yet';
}
export function sourcePresentation(row: CodeSource | undefined, factsSupported: boolean, task?: SourceTask, includeEdits = true) {
 if (!row) return { title: '', sentence: 'Not checked yet', dirty: undefined, mascot: undefined, group: 'project' as SourceGroup, unlanded: false, olderCodeHint: undefined };
 const kind = taskKind(row, factsSupported, task);
 const landed = landing(row, factsSupported);
 const group: SourceGroup = row.group === 'project' || row.group === 'branch' || row.group === 'background' || row.group === 'working' ? row.group
  : !row.taskId || kind === 'done' || kind === 'dropped' || landed === true || (!factsSupported && !task) ? 'leftover' : 'finished';
 const status = task?.state?.group === 'later' ? 'Later' : kind ? stateWords[kind] : row.group === 'working' ? 'Working' : row.group === 'background' ? 'Background job' : group === 'leftover' && !row.taskId ? 'No task' : undefined;
 const commit = row.group === 'working' && row.step ? [row.step, row.distance && commitSentence(row, factsSupported)].filter(Boolean).join(' · ') : commitSentence(row, factsSupported);
 const olderCodeHint = row.root.kind !== 'revision' && (row.distance?.behind ?? 0) > 50 ? OLDER_CODE_HINT : undefined;
 const sentence = [status, commit].filter(Boolean).join(' · ');
 const mascot: TaskMascotKind | undefined = kind && task?.state?.group !== 'later' && !task?.archived && !taskMascots[kind].quietRow ? kind : undefined;
 return { title: task?.title ?? row.label, sentence, dirty: includeEdits && row.uncommitted ? uncommittedSentence(row.uncommitted) : undefined, mascot, group, unlanded: landed === false, olderCodeHint };
}

export function groupedSources(sources: readonly CodeSource[], factsSupported: boolean, tasks: readonly SourceTask[], query: string) {
 const byId = new Map(tasks.map(task => [task.id, task]));
 const entries = filterCodeSources(sources, query, new Map(tasks.map(task => [task.id, task.title]))).map(row => {
  const task = row.taskId ? byId.get(row.taskId) : undefined;
  return { row, task, ...sourcePresentation(row, factsSupported, task) };
 });
 return SOURCE_GROUPS.map(group => ({ ...group, rows: entries.filter(entry => entry.group === group.key).sort((a, b) => {
  // Keep old work that needs attention first, then newest first in every group.
  const warning = group.key === 'leftover' ? Number(b.unlanded || !!b.dirty) - Number(a.unlanded || !!a.dirty) : 0;
  return warning || (b.row.lastUsedAt ?? '').localeCompare(a.row.lastUsedAt ?? '');
 }) }));
}

export function commitSearch(query: string, matchingCount: number, canResolve: boolean) {
 const revision = query.trim();
 return canResolve && matchingCount === 0 && /^(?:[0-9a-f]{6,64}|[k-z]{6,32})$/i.test(revision) ? revision : undefined;
}

export function legacyCodeSources(workers: readonly WorkerSummary[], threads: readonly ThreadSummary[]): CodeSource[] {
 return [{ root: { kind: 'project' }, label: 'Project folder', group: 'project' },
  ...workers.filter(worker => worker.workspacePath).map((worker): CodeSource => ({ root: { kind: 'worker', workerId: worker.id }, label: worker.title || worker.id, group: worker.status === 'running' ? 'working' : 'finished', taskId: worker.taskId ?? undefined, workerId: worker.id, threadId: worker.threadId ?? 'main', lastUsedAt: worker.updatedAt })),
  ...threads.filter(thread => !thread.main && !thread.archived).map((thread): CodeSource => ({ root: { kind: 'thread', threadId: thread.id }, label: thread.title || thread.id, group: 'background', threadId: thread.id, taskId: thread.taskId ?? undefined, lastUsedAt: thread.updatedAt }))];
}

export const CLEANUP_SOURCE_DRAFT = 'Please check the old workspaces for this project. Clean up copies whose work is on main and that have no uncommitted edits. Keep anything that has unlanded or uncommitted work, and report what remains.';
