import type { HarnessClient } from '@kemiri/client';
import type { BoardFeedback, ReviewedChangeVersion, TaskCodeReviewDraft, TaskCodeReviewScope, TaskCodeReviewVerdict, TaskCodeViewedMark } from '@kemiri/protocol';
import { CodeReviewSession } from './code-review-session.svelte.js';
import { commentToDraft, draftToComments, reviewTargetId, reviewVersionKey } from './task-code-review.js';
import { codeReviewKey, readCodeReview, writeCodeReview, type CodeAnchor, type CodeReviewSource } from './code-review.js';

function draftKey(draft: TaskCodeReviewDraft | null): string {
 return JSON.stringify(draft, (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}

/** One remote draft per scope. The existing line editor remains the comment composer. */
export class TaskReviewSession extends CodeReviewSession {
 verdict = $state<TaskCodeReviewVerdict>('comment');
 versions = $state<ReviewedChangeVersion[]>([]);
 currentVersions = $state<ReviewedChangeVersion[]>([]);
 currentVersionsKnown = $state(false);
 reviews = $state.raw<BoardFeedback[]>([]);
 viewed = $state.raw<TaskCodeViewedMark[]>([]);
 loaded = $state(false);
 saving = $state(false);
 conflict = $state(false);
 revision = $state(0);
 loadProblem = $state('');
 markProblem = $state('');
 private savedKey = 'null';
 private readonly editorKey: string;
 private timer?: ReturnType<typeof setTimeout>;
 private saveInFlight?: Promise<boolean>;
 private readGeneration = 0;
 private sendAttempt?: { key: string; requestId: string };
 private stopped = false;
 private markQueue = Promise.resolve();

 constructor(readonly scope: TaskCodeReviewScope, backendId: string, projectId: string, private readonly reviewClient: HarnessClient) {
  const id = reviewTargetId(scope);
  super({ kind: 'task', taskId: id }, backendId, projectId, reviewClient, id, undefined, false);
  this.editorKey = codeReviewKey(backendId,projectId,this.source) + ':editor';
 }
 get meaningful() { return this.verdict !== 'comment' || !!this.overall.trim() || this.comments.length > 0; }
 get canSend() { return this.loaded && this.currentVersionsKnown && !this.editor && !this.busy && !this.earlierDraft && !this.conflict && this.meaningful; }
 get earlierDraft() { return this.currentVersionsKnown && this.meaningful && reviewVersionKey(this.versions) !== reviewVersionKey(this.currentVersions); }
 get latestReview() { return this.reviews.find(entry => entry.codeReview); }
 private payload(): TaskCodeReviewDraft | null {
  if (!this.meaningful) return null;
  return { verdict: this.verdict, versions: this.versions.map(({ changeKey, hash }) => ({ changeKey, hash })), comments: this.comments.map(commentToDraft), overall: this.overall };
 }
 private applyDraft(draft: TaskCodeReviewDraft | null, revision: number) {
  this.revision = revision;
  this.comments = draft ? draftToComments(draft, this.source) : [];
  this.overall = draft?.overall ?? '';
  this.verdict = draft?.verdict ?? 'comment';
  this.versions = draft?.versions ?? this.currentVersions;
  this.savedKey = draftKey(draft);
  this.conflict = false;
  this.stored = true;
 }
 async refresh(reloadDraft = false): Promise<void> {
  const generation = ++this.readGeneration;
  try {
   const data = await this.reviewClient.getCodeReview(this.projectId, this.scope);
   if (this.stopped || generation !== this.readGeneration) return;
   this.reviews = data.reviews;
   this.viewed = data.viewed;
   if (!this.loaded || reloadDraft || (!this.saving && data.draftRevision > this.revision && !this.editor && draftKey(this.payload()) === this.savedKey)) {
    this.editor = !this.loaded && !reloadDraft ? readCodeReview(localStorage,this.editorKey).editor : undefined;
    this.applyDraft(data.draft, data.draftRevision);
    this.problem = '';
   }
   this.loaded = true;
   this.loadProblem = '';
  } catch (error) { if (!this.stopped && generation === this.readGeneration) this.loadProblem = error instanceof Error ? error.message : 'Could not read the review.'; }
 }
 setCurrentVersions(versions: ReviewedChangeVersion[]) {
  this.currentVersions = versions;
  this.currentVersionsKnown = true;
  if (!this.meaningful) this.versions = versions;
 }
 useCurrentVersions() { this.versions = this.currentVersions; this.problem = ''; }
 chooseVerdict(verdict: TaskCodeReviewVerdict, openTray = true) {
  if (!this.loaded || !this.currentVersionsKnown || this.busy) return;
  if (!this.meaningful) this.versions = this.currentVersions;
  this.verdict = verdict;
  this.status = '';
  this.trayOpen = openTray;
 }
 override start(source: CodeReviewSource, anchor: CodeAnchor, focus: () => void) {
  if (!this.loaded || !anchor.contentHash) return;
  if (!this.meaningful) this.versions = this.currentVersions;
  this.status = '';
  super.start(source, anchor, focus);
 }
 override add() { super.add(); void this.flush(); }
 override remove(id: string) { super.remove(id); void this.flush(); }
 override persist(): void {
  if (!this.loaded || this.stopped) return;
  writeCodeReview(localStorage,this.editorKey,{comments:[],overall:'',editor:this.editor});
  if (this.busy || this.conflict) return;
  try {
   const changed = draftKey(this.payload()) !== this.savedKey;
   if (!changed) return;
   this.status = '';
   this.stored = false;
   if (this.timer) clearTimeout(this.timer);
   this.timer = setTimeout(() => { this.timer = undefined; void this.flush(); }, 500);
  } catch (error) { this.problem = error instanceof Error ? error.message : 'Could not save the review.'; this.stored = false; }
 }
 async flush(): Promise<boolean> {
  if (this.timer) clearTimeout(this.timer);
  this.timer = undefined;
  if (!this.loaded || this.conflict) return !this.conflict;
  if (this.saveInFlight && !await this.saveInFlight) return false;
  let payload: TaskCodeReviewDraft | null;
  try { payload = this.payload(); } catch (error) { this.problem = error instanceof Error ? error.message : 'Could not save the review.'; return false; }
  const key = draftKey(payload);
  if (key === this.savedKey) { this.stored = true; return true; }
  this.saving = true;
  this.saveInFlight = (async () => {
   try {
    const result = await this.reviewClient.saveCodeReviewDraft(this.projectId, this.scope, this.revision, payload);
    this.revision = result.draftRevision;
    this.savedKey = draftKey(result.draft);
    this.stored = draftKey(this.payload()) === this.savedKey;
    this.problem = '';
    return true;
   } catch (error) {
    this.stored = false;
    this.conflict = !!error && typeof error === 'object' && 'code' in error && error.code === 'board_conflict';
    this.problem = error instanceof Error ? error.message : 'Could not save the review.';
    return false;
   } finally { this.saving = false; this.saveInFlight = undefined; }
  })();
  return this.saveInFlight;
 }
 override async send(): Promise<void> {
  if (!this.canSend) return;
  this.busy = true; this.problem = ''; this.status = '';
  try {
   if (!await this.flush()) return;
   const key = draftKey(this.payload());
   if (this.sendAttempt?.key !== key) this.sendAttempt = { key, requestId: `review-${crypto.randomUUID()}` };
   const result = await this.reviewClient.submitCodeReview(this.projectId, this.scope, this.revision, this.sendAttempt.requestId);
   this.reviews = [result.feedback, ...this.reviews.filter(entry => entry.id !== result.feedback.id)];
   this.applyDraft(result.draft, result.draftRevision);
   this.sendAttempt = undefined;
   this.trayOpen = false;
   this.status = 'Review sent to the coordinator.';
   void this.refresh();
  } catch (error) { this.problem = `${error instanceof Error ? error.message : 'Could not send the review.'} The draft is kept.`; }
  finally { this.busy = false; }
 }
 async setViewed(mark: TaskCodeViewedMark, viewed: boolean): Promise<void> {
  const save = this.markQueue.then(async () => {
   try { this.viewed = await this.reviewClient.setCodeViewed(this.projectId, this.scope, mark, viewed); this.markProblem = ''; }
   catch (error) { this.markProblem = error instanceof Error ? error.message : 'Could not save Viewed.'; }
  });
  this.markQueue = save;
  await save;
 }
 dispose() { this.stopped = true; this.readGeneration++; void this.flush(); }
}
