import { threadState, type BoardQuestion, type ThreadSummary } from '@kemiri/protocol';
import { isMainThread } from '@kemiri/client';
import { projectHref, threadHref } from './backends.js';
import { coordinatorBadges } from './coordinators.js';
import { compactRelativeTime } from './relative-time.js';
import { backgroundJobPresentation, partitionFinishedJobs } from './threads.js';

export function conversationChoices(threads: readonly ThreadSummary[], backendId: string, projectId: string, currentThreadId: string | undefined, now: number) {
	const grouped = partitionFinishedJobs(threads.filter(thread => !thread.archived), now);
	const row = (thread: ThreadSummary) => ({ title: thread.title || thread.id, href: threadHref(backendId, projectId, thread.id), current: thread.id === currentThreadId, thread });
	return {
		main: { title: 'Main chat', href: projectHref(backendId, projectId), current: isMainThread(currentThreadId) },
		visible: grouped.visible.map(row), finished: grouped.finished.map(row)
	};
}

/** Native links handle Enter; these keys move focus through the menu's actionable rows. */
export function conversationMenuIndex(key: string, index: number, count: number): number | undefined {
	if (!count) return undefined;
	if (key === 'Home') return 0;
	if (key === 'End') return count - 1;
	if (key === 'ArrowDown') return (index + 1 + count) % count;
	if (key === 'ArrowUp') return index < 0 ? count - 1 : (index - 1 + count) % count;
	return undefined;
}

/** What a job's second line says when the backend predates `failureLine`. It never shows the raw error. */
export const FAILURE_LINE_FALLBACK = 'It stopped because of an error. Message it to try again.';

/**
 * A coordinator's one quiet line. It starts with "N open": open requests where the backend reports them, else open
 * tasks. On chat-work backends the review count takes priority, followed by who builds. Activity follows only while the coordinator works, and a pause or a failure says so.
 */
export function coordinatorQuietLine(thread: ThreadSummary, openRequests?: number, workLabel?: string): string {
	const badges = coordinatorBadges(thread);
	const open = openRequests ?? thread.openTasks;
	const doing = thread.archived ? 'Archived' : thread.status === 'failed' ? 'Failed' : badges.paused ? 'Paused' : badges.working ? thread.current?.trim() || 'Working' : '';
	const review = workLabel && thread.attention?.review;
	const count = review ? `${review} to review` : open ? `${open} open` : open === 0 && !doing ? 'All clear' : '';
	return [count, workLabel, doing].filter(Boolean).join(' · ');
}

/** The glyph a job row leads with. */
export type JobGlyph = 'working' | 'failed' | 'needs_you' | 'finished' | 'quiet';

/** One job on one line (glyph, title, age). Only Failed and Needs you add a coloured word and a plain second line. */
export function switcherJob(thread: ThreadSummary, questions: readonly BoardQuestion[], now: number) {
	const state = thread.state ?? threadState(thread);
	const settled = state === 'finished' || state === 'stopped';
	const age = compactRelativeTime((settled ? thread.finishedAt : null) ?? thread.updatedAt, now);
	const word = state === 'failed' ? 'Failed' : state === 'needs_you' ? 'Needs you' : undefined;
	const line = state === 'failed' ? thread.failureLine?.trim() || FAILURE_LINE_FALLBACK
		: state === 'needs_you' ? backgroundJobPresentation(thread, questions, now).line : undefined;
	const glyph: JobGlyph = state === 'working' ? 'working' : state === 'failed' ? 'failed' : state === 'needs_you' ? 'needs_you' : settled ? 'finished' : 'quiet';
	return { state, settled, age, word, line, glyph };
}
