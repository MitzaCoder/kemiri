import { describe, expect, test } from 'bun:test';
import type { CodeSource } from '@kemiri/protocol';
import { CLEANUP_SOURCE_DRAFT, commitSearch, editActionLabel, groupedSources, sourcePresentation, type SourceTask } from '../src/lib/code/source-presentation.js';

const workspace = (overrides: Partial<CodeSource> = {}): CodeSource => ({
 root: { kind: 'workspace', workspaceId: 'reader' }, label: 'Worker title', group: 'finished', taskId: 'T12', workerId: 'reader',
 ahead: 2, behind: 18, uncommitted: 3, taskState: 'review', landedOnMain: false, ...overrides,
});
const task: SourceTask = { id: 'T12', title: 'Task title', status: 'review', archived: false };
const done: SourceTask = { ...task, status: 'done' };
const rowGroups = (rows: CodeSource[], facts = true, tasks: SourceTask[] = [], query = '') => groupedSources(rows, facts, tasks, query).filter(group => group.rows.length);

describe('Files source presentation', () => {
 test('uses one sentence for task state and landing, and isolates uncommitted edits', () => {
  expect(sourcePresentation(workspace(), true, task)).toMatchObject({ title: 'Task title', sentence: 'In review · 2 commits not on main yet', dirty: '3 files not committed', group: 'finished', unlanded: true, mascot: 'review' });
  expect(sourcePresentation(workspace(), true, task, false).dirty).toBeUndefined();
  expect(sourcePresentation(workspace({ uncommitted: 0 }), true).dirty).toBeUndefined();
  expect(sourcePresentation(workspace({ group: 'working', taskState: 'working', step: 'Running checks' }), true).sentence).toBe('Working · Running checks');
  expect(editActionLabel(1)).toBe('See the 1 edit');
  expect(editActionLabel(3)).toBe('See the 3 edits');
 });
 test('legacy source facts keep their comparison wording', () => {
  expect(sourcePresentation(workspace({ group: 'project', ahead: 0 }), true).sentence).toBe('In review · 18 commits behind main');
  expect(sourcePresentation({ root: { kind: 'revision', commit: 'a'.repeat(40) }, label: 'main', group: 'branch', ahead: 0, behind: 0 }, true).sentence).toBe('Same as main');
  expect(sourcePresentation(workspace({ ahead: 1, landedOnMain: true }), true).sentence).toBe('In review · Landed on main');
  expect(sourcePresentation(workspace({ group: 'background', taskId: undefined, taskState: undefined, ahead: 0, behind: 0, landedOnMain: true }), true).sentence).toBe('Background job · Same as main');
  expect(sourcePresentation(workspace({ landedOnMain: undefined }), true).sentence).toBe('In review · Not checked yet');
 });
 test('capped distances appear for every checkout even when landing is unknown or work is running', () => {
  const distance = { ahead: 1, behind: 1000, aheadCapped: false, behindCapped: true };
  const stale = workspace({ distance, landedOnMain: false });
  expect(sourcePresentation(stale, true)).toMatchObject({ sentence: 'In review · 1 commit not on main yet · over 1,000 commits behind main', olderCodeHint: 'Code here may be older than main' });
  expect(sourcePresentation({ ...stale, landedOnMain: undefined }, true).sentence).toContain('1 commit ahead · over 1,000 commits behind main');
  expect(sourcePresentation({ ...stale, landedOnMain: true }, true).sentence).toContain('Work landed on main · 1 commit ahead · over 1,000 commits behind main');
  expect(sourcePresentation({ ...stale, group: 'working', step: 'Running checks' }, true).sentence).toContain('Running checks · 1 commit not on main yet · over 1,000 commits behind main');
  expect(sourcePresentation({ ...stale, distance: { ...distance, behind: 50, behindCapped: false } }, true).olderCodeHint).toBeUndefined();
  expect(sourcePresentation({ ...stale, root: {kind: 'revision', commit: 'a'.repeat(40)} }, true).olderCodeHint).toBeUndefined();
  expect(sourcePresentation({ ...stale, distance: { ahead: 0, behind: 0, aheadCapped: false, behindCapped: false } }, true).sentence).toContain('Up to date with main');
 });
 test('active, pending, old, branch and project groups do not hide unknown or unlanded copies', () => {
  const rows = [
   workspace({ label: 'old unlanded', taskState: 'done' }),
   workspace({ label: 'landed open task', landedOnMain: true }),
   workspace({ label: 'orphan', taskId: undefined, taskState: undefined }),
   workspace({ label: 'unknown', landedOnMain: undefined }),
   workspace({ label: 'active', group: 'working', taskId: undefined }),
   workspace({ label: 'background', group: 'background' }),
   workspace({ label: 'branch', group: 'branch' }),
   workspace({ label: 'project', group: 'project' }),
  ];
  expect(rowGroups(rows).map(group => [group.key, group.rows.map(entry => entry.row.label)])).toEqual([
   ['project', ['project']], ['working', ['active']], ['finished', ['unknown']], ['background', ['background']], ['branch', ['branch']], ['leftover', ['old unlanded', 'landed open task', 'orphan']],
  ]);
  expect(sourcePresentation(rows[0]!, true).unlanded).toBe(true);
 });
 test('older backend uses board state instead of assuming raw Git distance proves unlanded work', () => {
  expect(sourcePresentation(workspace(), false, done)).toMatchObject({ group: 'leftover', sentence: 'Task done · Not checked yet', unlanded: false });
  expect(sourcePresentation(workspace(), false, task)).toMatchObject({ group: 'finished', sentence: 'In review · Not checked yet' });
  expect(sourcePresentation(workspace({ taskId: undefined }), false)).toMatchObject({ group: 'leftover', sentence: 'No task · Not checked yet' });
  expect(sourcePresentation(workspace({ landedOnMain: undefined, ahead: 0 }), false, done).sentence).toBe('Task done · Landed on main');
  expect(sourcePresentation(workspace(), false).group).toBe('leftover');
 });
 test('old workspaces needing attention come first, then groups are newest first', () => {
  const rows = [workspace({ label: 'old safe', taskState: 'done', uncommitted: 0, landedOnMain: true, lastUsedAt: '2026-11-20' }), workspace({ label: 'old pending', taskState: 'done', lastUsedAt: '2026-10-10' }), workspace({ label: 'older', lastUsedAt: '2026-11-01' }), workspace({ label: 'newer', lastUsedAt: '2026-12-01' })];
  const groups = rowGroups(rows);
  expect(groups[0]?.rows.map(row => row.title)).toEqual(['newer', 'older']);
  expect(groups[1]?.rows.map(row => row.title)).toEqual(['old pending', 'old safe']);
 });
 test('search includes folded groups, board title, task ID, worker and commit', () => {
  const old = workspace({ taskState: 'done', commit: 'a'.repeat(40) });
  for (const query of ['TASK TITLE', 'T12', 'reader', 'aaaaaa']) expect(rowGroups([old], true, [task], query)[0]?.rows[0]?.row).toBe(old);
  expect(rowGroups([old], true, [], 'missing')).toEqual([]);
  expect(commitSearch(' abcd123456 ', 0, true)).toBe('abcd123456');
  expect(commitSearch('zyxwvtsrqpnmkzyxwvtsrqpnmkzyxw', 0, true)).toBe('zyxwvtsrqpnmkzyxwvtsrqpnmkzyxw');
  expect(commitSearch('abcdef', 1, true)).toBeUndefined();
  expect(commitSearch('abcdef', 0, false)).toBeUndefined();
  expect(commitSearch('ordinary query', 0, true)).toBeUndefined();
 });
 test('cleanup draft asks for verification and retaining unsaved or unlanded work', () => {
  expect(CLEANUP_SOURCE_DRAFT).toContain('Keep anything that has unlanded or uncommitted work');
 });
});
