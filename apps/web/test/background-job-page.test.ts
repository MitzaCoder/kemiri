import { expect, test } from 'bun:test';
import type { ThreadSummary, BoardQuestion } from '@kemiri/protocol';
import { backgroundJobFacts, jobReportNote, jobStateLine, openBackgroundJobLabel, workerStateLine } from '../src/lib/background-job-page.ts';
import { inThread } from '../src/lib/threads.ts';
const now = Date.parse('2026-11-16T12:00:00Z');
const thread = (changes: Partial<ThreadSummary> = {}): ThreadSummary => ({id:'photo',title:'Photo library audit',state:'working',status:'running',startedBy:'main',createdAt:new Date(now-7200000).toISOString(),updatedAt:new Date(now-3600000).toISOString(),finishedAt:null,runningWorkers:0,openQuestions:0,...changes} as ThreadSummary);
const source = (name: string) => Bun.file(new URL(`../src/lib/components/${name}.svelte`,import.meta.url)).text();

test('the job menu names its starter, time and report destination', () => {
 const main = backgroundJobFacts(thread(),now);
 expect(main.origin).toBe('Started by Main chat 2 h ago');
 expect(main.outcome).toBeUndefined();
 expect(backgroundJobFacts(thread({startedBy:'user'}),now).origin).toContain('Started by you');
 expect(backgroundJobFacts(thread({startedBy:'schedule'}),now,'Nightly inventory').origin).toContain('Started by schedule Nightly inventory');
 expect(backgroundJobFacts(thread({startedBy:'schedule'}),now).origin).toContain('schedule');
});

test('every state has accurate outcome and Stop availability, including legacy servers', () => {
 for(const state of ['needs_you','working','paused','failed','finished','stopped'] as const){
  const view=backgroundJobFacts(thread({state}),now);
  expect(view.canStop).toBe(state!=='finished'&&state!=='stopped');
  if(state==='failed') { expect(view.outcome).toContain('Failed'); expect(view.outcome).toContain('retry'); }
  else if(state==='finished') expect(view.outcome).toContain('Its report is in Main chat');
  else if(state==='stopped') expect(view.outcome).toContain('Main chat keeps what it reported so far');
  else expect(view.outcome).toBeUndefined();
 }
 expect(backgroundJobFacts(thread({state:undefined,status:'done'}),now).canStop).toBe(false);
 expect(backgroundJobFacts(thread({state:'finished',finishedAt:new Date(now-7200000).toISOString()}),now).outcome).toContain('Finished 2 h ago');
});

test('the line under a job title is one short state, with the parent after it', () => {
 expect(jobStateLine('working','General').line).toBe('Working · for General');
 expect(jobStateLine('needs_you','General')).toMatchObject({line:'Needs you · for General',tone:'needs',short:'Needs you'});
 expect(jobStateLine('finished','General')).toMatchObject({line:'Finished · report is in General',tone:'finished'});
 expect(jobStateLine('stopped','General').tone).toBe('idle');
 expect(jobStateLine('failed','General').tone).toBe('failed');
 expect(workerStateLine('running','Tidy the export').line).toBe('Working · for Tidy the export');
 expect(workerStateLine('done','Tidy the export').line).toBe('Finished · report is in Tidy the export');
 expect(jobReportNote('General',true)).toBe('General sees only this job’s report, not what you write here.');
 expect(jobReportNote('Main chat',false)).toContain('The main chat does not see what you write here');
});

test('job questions exclude other askers', () => {
 const questions = [{id:'Q1',threadId:'photo'},{id:'Q2',threadId:'photo'},{id:'Q3',threadId:'main'},{id:'Q4',threadId:'catalogue'}] as BoardQuestion[];
 const own=questions.filter(question=>inThread(question,'photo'));
 expect(own.map(question=>question.id)).toEqual(["Q1","Q2"]);
});

test('the job bar owns the state line, the This job actions, the amber question and the typing note', async () => {
 const chat=await source('ProjectChat'), question=await source('JobQuestionLine'), panel=await source('BackgroundPanel'), stop=await source('ThreadStopDialog'), switcher=await source('ConversationSwitcher');
 expect(chat).not.toContain('<BackgroundJobBand');
 expect(chat).not.toContain('Background job of');
 expect(chat).not.toContain('<DiskBanner');
 expect(chat).not.toContain("BoardQuestionPin");
 expect(chat).toContain('<JobQuestionLine');
 expect(chat).toContain('data-this-job');
 expect(chat).toContain('Open {parentTitle}');
 expect(chat).toContain('Keep as coordinator');
 expect(chat).toContain('Stop job');
 expect(chat).toContain('text-(--chat-danger)');
 expect(chat).toContain('jobLine={jobState && supportsCoordinators ? jobLineSnippet : undefined}');
 expect(chat).toContain('.job-dock:focus-within .job-note-line');
 expect(chat).toContain('data-disk-dot');
 expect(switcher).toContain('{#if !roster && !jobLine}');
 expect(question).toContain('Waiting for your answer');
 expect(question).toContain('compact strip');
 expect(question).toContain('taskFieldsEnabled={board.taskFieldsEnabled}');
 expect(question).toContain('board.answer(question.id, question.revision, answer)');
 expect(question).toContain('+{waiting.length - 1} more');
 expect(panel).toContain('<ThreadStopButton');
 expect(stop).toContain('Its running turn and its workers are aborted');
 expect(stop).toContain('Keep it running');
 expect(stop).toContain('disabled={busy}');
 expect(stop).toContain('threads.stopThread(thread.id)');
});

test('a worker page shares the Clean view and chat view choice, and stays read-only', async () => {
 const worker=await source('WorkerTranscript');
 expect(worker).toContain("clean={chatView.current === 'clean'}");
 expect(worker).toContain('<ChatViewSwitch');
 expect(worker).toContain('Read-only. Steer it from');
 expect(worker).toContain('data-this-worker');
 expect(worker).not.toContain('<Composer');
});

test('sidebar identifies only the open job, with live title or ID fallback', async () => {
 expect(openBackgroundJobLabel(undefined,[thread()])).toBeUndefined();
 expect(openBackgroundJobLabel('main',[thread()])).toBeUndefined();
 expect(openBackgroundJobLabel('photo',[thread()])).toBe('Open: Photo library audit');
 expect(openBackgroundJobLabel('unknown',[])).toBe('Open: unknown');
 const sidebar=await source('ProjectsSidebar');
 expect(sidebar).toContain('isCurrent(backend.id, project.id) && openJob');
 expect(sidebar).toContain('data-open-background-job');
 expect(sidebar).toContain('watch.stop()');
});
