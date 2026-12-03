import type { BoardFeedback, BoardTask, ChangeVersionPair, ChangedFile, ChangeRequestSource, ReviewedChangeVersion, TaskChangeSetEntry, TaskCodeReviewCommentDraft, TaskCodeReviewDraft, TaskCodeReviewScope, TaskCodeReviewState, TaskCodeViewedMark } from '@kemiri/protocol';
import { codeLineDocument, reanchorCodeLines, type CodeComment, type CodeReviewSource, type CodeSide } from './code-review.js';
import type { ChangeFile } from './project-changes.js';

export const taskReviewSupported = (features: readonly string[] | undefined) => !!features?.includes('task-change-sets') && features.includes('task-code-review') && features.includes('task-review-files');
export const reviewTargetId = (scope: TaskCodeReviewScope) => scope.kind === 'part' ? scope.partId : scope.taskId;
export const changeStateLabel: Record<TaskChangeSetEntry['state'], string> = { 'on-main': 'On main', waiting: 'Waiting', abandoned: 'Abandoned', reverted: 'Reverted' };
export const reviewVerdictLabel = { comment: 'Comment', approve: 'Approved', 'request-changes': 'Changes requested' } as const;

export function taskReviewScope(taskId: string, tasks: readonly BoardTask[]): TaskCodeReviewScope {
 let root = tasks.find(task => task.id === taskId);
 if (!root) {
  const request = tasks.find(task => task.partsDigest?.parts.some(part => part.id === taskId));
  if (request) return { kind: 'part', taskId: request.id, partId: taskId };
 }
 const seen = new Set<string>();
 while (root?.parent && !seen.has(root.id)) {
  seen.add(root.id);
  const parent = tasks.find(task => task.id === root!.parent);
  if (!parent) return { kind: 'part', taskId: root.requestId ?? root.parent, partId: taskId };
  root = parent;
 }
 return root && root.id !== taskId ? { kind: 'part', taskId: root.id, partId: taskId } : { kind: 'task', taskId };
}

export function reviewedVersions(changes: readonly TaskChangeSetEntry[]): ReviewedChangeVersion[] {
 return changes.flatMap(change => change.selectedHash ? [{ changeKey: change.key, hash: change.selectedHash }] : []);
}
export function reviewVersionKey(versions: readonly ReviewedChangeVersion[]): string {
 return JSON.stringify(versions.map(({ changeKey, hash }) => [changeKey, hash]).sort((left, right) => left[0]!.localeCompare(right[0]!)));
}
export function reviewStateLabel(state: TaskCodeReviewState | undefined, current?: readonly ReviewedChangeVersion[]): string {
 if (!state) return 'Not reviewed';
 if (state.verdict === 'request-changes') return 'Changes requested';
 return current && reviewVersionKey(state.versions) !== reviewVersionKey(current) ? 'Approved earlier' : 'Approved';
}

export type ReviewComparison = { key: string; subject: string; versions?: ChangeVersionPair; commitHash?: string; partIds: string[] };
/** Compare only the active versions that were new or changed after the reviewed snapshot. */
export function comparisonsSinceReview(changes: readonly TaskChangeSetEntry[], previous: readonly ReviewedChangeVersion[]): ReviewComparison[] {
 const byKey = new Map(previous.map(version => [version.changeKey, version.hash]));
 const result = new Map<string, ReviewComparison>();
 for (const change of changes) {
  const after = change.selectedHash;
  if (!after) continue;
  const before = byKey.get(change.key);
  if (before === after) continue;
  const pair = before ? { before, after } : undefined;
  const key = pair ? `${before}:${after}` : after;
  const existing = result.get(key);
  if (existing) existing.partIds = [...new Set([...existing.partIds, ...change.partIds])];
  else result.set(key, { key, subject: change.subject, ...(pair ? { versions: pair } : { commitHash: after }), partIds: change.partIds });
 }
 return [...result.values()];
}

export type TaskReviewFile = { key: string; file: ChangedFile; source: ChangeRequestSource; versions?: ChangeVersionPair; commitHash?: string; label?: string };
export function reviewFileRows(files: readonly ChangedFile[], taskId: string, comparison?: ReviewComparison): TaskReviewFile[] {
 return files.map(file => ({ key: JSON.stringify([comparison?.key, file.commitHash, file.path]), file,
  source: comparison?.commitHash ? { kind: 'commit', hash: comparison.commitHash } : { kind: 'task', taskId },
  ...(comparison?.versions ? { versions: comparison.versions } : {}), ...(file.commitHash ? { commitHash: file.commitHash } : {}),
  ...(comparison ? { label: comparison.subject } : file.perCommit ? { label: `Per commit · ${file.commitHash?.slice(0, 8) ?? ''}` } : {}),
 }));
}
export function groupReviewFiles(rows: readonly TaskReviewFile[], parts: readonly { id: string; title: string }[]) {
 const order = new Map(parts.map((part, index) => [part.id, index]));
 const title = new Map(parts.map(part => [part.id, part.title]));
 const groups = new Map<string, { key: string; title: string; partIds: string[]; rows: TaskReviewFile[] }>();
 for (const row of rows) {
  const ids = [...(row.file.partIds ?? [])].sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
  const key = ids.join(',');
  const group = groups.get(key) ?? { key, title: ids.length ? ids.map(id => title.get(id) ?? id).join(' · ') : 'On the task itself', partIds: ids, rows: [] };
  group.rows.push(row); groups.set(key, group);
 }
 return [...groups.values()].sort((a, b) => (order.get(a.partIds[0] ?? '') ?? Infinity) - (order.get(b.partIds[0] ?? '') ?? Infinity));
}

export function draftToComments(draft: TaskCodeReviewDraft, source: CodeReviewSource): CodeComment[] {
 return draft.comments.map((comment, index) => ({ id: `draft-${index}-${crypto.randomUUID()}`, source,
  anchor: { path: comment.path, side: comment.side, startLine: comment.startLine, endLine: comment.endLine, quotedText: comment.quotedText, contentHash: comment.contentHash },
  intent: comment.intent, note: comment.note, replacement: comment.replacement, outdated: comment.outdated }));
}
export function commentToDraft(comment: CodeComment): TaskCodeReviewCommentDraft {
 const { path, side, startLine, endLine, quotedText, contentHash } = comment.anchor;
 if (!contentHash || side === 'file') throw new Error('Read the file before saving this comment.');
 return { path, side, startLine, endLine, quotedText, contentHash, note: comment.note,
  ...(comment.intent ? { intent: comment.intent } : {}), ...(comment.replacement !== undefined ? { replacement: comment.replacement } : {}), ...(comment.outdated ? { outdated: true } : {}) };
}
export const isFileViewed = (row: TaskReviewFile, marks: readonly TaskCodeViewedMark[]) => !!row.file.contentHash && marks.some(mark => mark.path === row.file.path && mark.contentHash === row.file.contentHash);

/** Keep sent anchors immutable. Display the exact old side in version comparisons or reanchor a matching quote. */
export function sentCommentsForFile(reviews: readonly BoardFeedback[], source: CodeReviewSource, row: TaskReviewFile, file: ChangeFile): CodeComment[] {
 return reviews.flatMap(entry => (entry.codeReview?.comments ?? []).filter(comment => comment.path === row.file.path || comment.path === row.file.previousPath).map(comment => {
  const original = { path: row.file.path, side: comment.side as CodeSide, startLine: comment.startLine, endLine: comment.endLine, quotedText: comment.quotedText, contentHash: comment.contentHash };
  const exactSide = (['before', 'after'] as const).find(side => file[side]?.hash === comment.contentHash);
  const displaySide = exactSide ?? comment.side;
  const text = file[displaySide]?.text;
  const anchor = text === undefined ? undefined : reanchorCodeLines(codeLineDocument(text), { ...original, side: displaySide });
  return { id: `sent-${entry.id}-${comment.number}`, source, anchor: anchor ?? original, note: comment.note, intent: comment.intent, replacement: comment.replacement, outdated: !anchor,
   sent: { feedbackId: entry.id, number: comment.number, state: comment.state, reply: comment.reply, at: entry.at } };
 }));
}

export function reviewRuns(changes: readonly TaskChangeSetEntry[]) {
 const runs = new Map<string, { key: string; at?: string; workspace?: string; runId?: string; versions: { subject: string; hash: string; changeKey: string }[] }>();
 for (const change of changes) for (const version of change.versions) {
  if (!version.firstSeen && !version.runId) continue;
  const key = version.runId ?? `${version.workspace ?? ''}:${version.firstSeen ?? version.hash}`;
  const run = runs.get(key) ?? { key, at: version.firstSeen, workspace: version.workspace, runId: version.runId, versions: [] };
  if (version.firstSeen && (!run.at || version.firstSeen < run.at)) run.at = version.firstSeen;
  if (!run.versions.some(row => row.hash === version.hash)) run.versions.push({ subject: change.subject, hash: version.hash, changeKey: change.key });
  runs.set(key, run);
 }
 return [...runs.values()].sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
}
