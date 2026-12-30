/** Which sections the task page shows and in which order. Only the work moves: first while it runs, last when it ended. */
import type { BoardFeedbackCounts, BoardReportCheck, BoardTask, BoardTaskTimelineResponse, ReportBlockSection } from '@kemiri/protocol';
import { Lexer } from 'marked';
import { relativeTime } from '../relative-time.js';
import { hasReportSection, readReportSection, type TaskReportSections } from '../report-sections.js';
import type { LinkGroupKind } from '../task-relations.js';
import { minutesWords } from '../task-workers.js';
import { isSettled } from '../tasks.js';

export type TaskPageStage = 'notStarted' | 'underWay' | 'blocked' | 'finished';
export type TaskPageSection = 'request' | 'work' | 'apps' | 'files' | 'report' | 'notDone' | 'next' | 'details';

type StagedTask = Pick<BoardTask, 'status' | 'state' | 'report'>;

export function taskPageStage(task: StagedTask, hasParts: boolean, activeWorkers: number): TaskPageStage {
	if (isSettled(task.status)) return 'finished';
	if (activeWorkers > 0 || task.state?.liveWorkSince) return 'underWay';
	if (task.status === 'review' || task.status === 'waiting') return 'finished';
	const blocked = task.status === 'blocked' || task.state?.kind === 'blocked_by_task' || task.state?.kind === 'failed';
	const hasReport = (['summary', 'results', 'notDone'] as const).some(section => hasReportSection(task.report, section));
	if (blocked && !hasParts && hasReport) return 'blocked';
	if (task.status === 'todo' || (blocked && !hasParts)) return hasReport ? 'underWay' : 'notStarted';
	return 'underWay';
}

const SECTION_ORDER: Record<TaskPageStage, readonly TaskPageSection[]> = {
	notStarted: ['request', 'work', 'apps', 'files', 'report', 'notDone', 'next', 'details'],
	underWay: ['work', 'apps', 'files', 'report', 'notDone', 'next', 'details'],
	blocked: ['apps', 'files', 'report', 'notDone', 'next', 'work', 'details'],
	finished: ['apps', 'files', 'report', 'notDone', 'next', 'work', 'details'],
};
export const taskPageSections = (stage: TaskPageStage): readonly TaskPageSection[] => SECTION_ORDER[stage];

/** A report with headings of its own needs none from the page. */
export function hasOwnHeadings(report: Partial<TaskReportSections>, section: ReportBlockSection = 'results'): boolean {
	const content = readReportSection(report, section);
	if (content.kind === 'blocks' && content.blocks.some(block => block.kind === 'heading')) return true;
	const sources = content.kind === 'mirror' ? [content.markdown] : content.blocks.flatMap(block => block.kind === 'markdown' ? [block.text] : []);
	return sources.some(source => Lexer.lex(source, { gfm: true }).some(token => token.type === 'heading'));
}
export function reportHeading(report: Partial<TaskReportSections>, stage: TaskPageStage): string | undefined {
	if (hasOwnHeadings(report)) return undefined;
	return stage === 'finished' ? 'Result' : 'So far';
}

/** Next as one line under the parts, when it is short enough for that; a longer plan keeps its own section. */
export function nextAsOneLine(report: TaskReportSections): string | undefined {
	const content = readReportSection(report, 'next');
	const lines = content.kind === 'blocks' ? content.blocks.flatMap(block => 'text' in block ? [block.text] : []) : content.markdown.split('\n').filter(line => line.trim());
	const [line] = lines;
	return lines.length === 1 && line && !/^\s*(?:[-+*]|\d+[.)]|#{1,6}|>|\||`{3})\s/.test(line) ? line : undefined;
}

// --- the visible fact on each details row ----------------------------------------------------------------------

const some = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A check that covers several cases counts each of them. */
export function checksFact(checks: readonly BoardReportCheck[]): { text: string; failed: boolean } {
	const total = (result: BoardReportCheck['result']) => checks.filter(check => check.result === result).reduce((sum, check) => sum + Math.max(1, check.count ?? 1), 0);
	const failed = checks.filter(check => check.result === 'failed').length;
	const passed = total('passed');
	return { text: [failed ? `${failed} failed` : '', passed ? `${passed.toLocaleString()} passed` : ''].filter(Boolean).join(', '), failed: failed > 0 };
}

export function deliveryFact(delivery: BoardTaskTimelineResponse['delivery'], verdict: 'approve' | 'request-changes' | undefined): string {
	const count = delivery?.commits.length ?? 0;
	const landed = delivery?.integration?.landed ?? 0;
	const place = !delivery ? '' : delivery.deployment === 'live' ? 'Live' : delivery.deployment === 'pending' ? 'Not fully live' : delivery.deployment === 'failed' ? 'Deploy failed'
		: !delivery.integration ? some(count, 'commit') : landed === count ? 'Merged' : landed ? `${landed} of ${count} commits merged` : `${some(count, 'commit')}, not merged`;
	return capitalized([place, verdict === 'approve' ? 'code approved' : verdict ? 'code changes requested' : ''].filter(Boolean).join(', '));
}

export function notesFact(counts: BoardFeedbackCounts | undefined, entries: number): string {
	const waiting = (counts?.open ?? 0) + (counts?.handling ?? 0);
	if (waiting) return `${some(waiting, 'note')} waiting for an answer`;
	return counts?.addressed ? `${counts.addressed} answered` : some(entries, 'note');
}

export function linkedTasksFact(groups: readonly { kind: LinkGroupKind; items: readonly unknown[] }[]): string {
	const words: Record<LinkGroupKind, (count: number) => string> = {
		blockedBy: count => `waits for ${count}`, blocks: count => `blocks ${count}`, ledTo: count => `${count} found on the way`,
		foundWhile: () => 'found during another task', related: count => `${count} related`, parent: () => 'part of a request', subtasks: count => some(count, 'part'),
	};
	const text = (Object.keys(words) as LinkGroupKind[]).flatMap(kind => {
		const count = groups.find(group => group.kind === kind)?.items.length ?? 0;
		return count ? [words[kind](count)] : [];
	}).slice(0, 2).join(', ');
	return capitalized(text);
}

export function activityFact(updatedAt: string, now: number, messages: number): string {
	return `Last change ${relativeTime(updatedAt, now)}${messages ? `, ${some(messages, 'message')}` : ''}`;
}

export function timeFact(minutes: number | undefined, workers: number, started: boolean): string {
	return [minutes ? minutesWords(minutes) : '', workers ? some(workers, 'worker') : ''].filter(Boolean).join(', ') || (started ? 'No time recorded' : 'Nothing used yet');
}
