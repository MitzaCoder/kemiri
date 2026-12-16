import { isMainThread } from '@kemiri/client';
import { threadState, type ThreadState, type ThreadSummary, type WorkerStatus } from '@kemiri/protocol';
import { relativeTime } from './relative-time.js';

export type JobBarTone = 'working' | 'needs' | 'finished' | 'idle' | 'failed';

/** What the one small line under a job's title says. `short` drops the parent's name for a narrow title. */
export function jobStateLine(state: ThreadState, parentTitle: string): { label: string; short: string; line: string; tone: JobBarTone } {
	const label = { needs_you: 'Needs you', working: 'Working', paused: 'Paused', failed: 'Failed', finished: 'Finished', stopped: 'Stopped' }[state];
	const tone: JobBarTone = state === 'needs_you' ? 'needs' : state === 'working' ? 'working' : state === 'finished' ? 'finished' : state === 'failed' ? 'failed' : 'idle';
	return { label, short: label, tone, line: state === 'finished' ? `Finished · report is in ${parentTitle}` : `${label} · for ${parentTitle}` };
}

/** The facts and notes in the "This job" group of More actions. */
export function backgroundJobFacts(thread: ThreadSummary, now: number, scheduleName?: string, parentTitle = 'Main chat'): { origin: string; outcome: string | undefined; canStop: boolean } {
	const starter = thread.startedBy === 'schedule' ? (scheduleName ? `schedule ${scheduleName}` : 'a schedule') : thread.startedBy === 'user' ? 'you' : parentTitle;
	const state = thread.state ?? threadState(thread);
	const ended = relativeTime(thread.finishedAt ?? thread.updatedAt, now);
	const outcome = state === 'finished' ? `Finished ${ended}. Its report is in ${parentTitle}.`
		: state === 'stopped' ? `Stopped ${ended}. ${parentTitle} keeps what it reported so far.`
		: state === 'failed' ? `Failed ${ended}. Send a message to retry.`
		: undefined;
	return { origin: `Started by ${starter} ${relativeTime(thread.createdAt, now)}`, outcome, canStop: state !== 'finished' && state !== 'stopped' };
}

/** Said under the message box while the owner types, and again under "This job". */
export function jobReportNote(parentTitle: string, hasCoordinators: boolean): string {
	return hasCoordinators ? `${parentTitle} sees only this job’s report, not what you write here.` : "The main chat does not see what you write here, only the job's report.";
}

export function openBackgroundJobLabel(threadId: string | undefined, threads: readonly ThreadSummary[]): string | undefined {
	if (isMainThread(threadId)) return undefined;
	return `Open: ${threads.find(thread => thread.id === threadId)?.title || threadId}`;
}

/** The line under a worker page's title, the same shape as a job's. */
export function workerStateLine(status: WorkerStatus, parentTitle: string): { label: string; line: string; tone: JobBarTone } {
	const label = { running: 'Working', idle: 'Idle', failed: 'Failed', stopped: 'Stopped', done: 'Finished' }[status];
	const tone: JobBarTone = status === 'running' ? 'working' : status === 'done' ? 'finished' : status === 'failed' ? 'failed' : 'idle';
	return { label, tone, line: status === 'done' ? `Finished · report is in ${parentTitle}` : `${label} · for ${parentTitle}` };
}
