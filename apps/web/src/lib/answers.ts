import type { Answer, AnswerWork, BoardTask, HarnessFeature, TaskAnswerQuestion } from '@kemiri/protocol';
import type { HarnessClient } from '@kemiri/client';
import { taskCoordinator } from './coordinators.js';

export function answersSupported(features: readonly (HarnessFeature | string)[] | undefined): boolean {
	return features?.includes('answers') === true;
}

export function answersWorkAndTasksSupported(features: readonly (HarnessFeature | string)[] | undefined): boolean {
	return answersSupported(features) && features?.includes('answers-work-and-tasks') === true;
}

export function answersBulkReadSupported(features: readonly (HarnessFeature | string)[] | undefined): boolean {
	return answersSupported(features) && features?.includes('answers-bulk-read') === true;
}

export function canCopyToAnswers(task: Pick<BoardTask, 'parent' | 'status'>, supported: boolean): boolean {
	return supported && !task.parent && (task.status === 'done' || task.status === 'dropped');
}

export function answerWorkLabel(work: AnswerWork, at: string, now: number): string {
	const state = work.status === 'failed' ? 'Worker failed' : work.status === 'stopped' ? 'Worker stopped' :
		work.status === 'awaiting_reply' ? 'Awaiting reply' : work.status === 'unavailable' ? 'Worker unavailable' : 'Working';
	const minutes = state === 'Working' ? Math.max(work.elapsedMinutes ?? 0, Math.floor((now - Date.parse(at)) / 60_000)) : undefined;
	return [state, work.workerId, minutes === undefined ? undefined : `${minutes} min`].filter(Boolean).join(' · ');
}

export type TaskQuestionRow = TaskAnswerQuestion & { id: string; title: string; pinned: false };
export function taskQuestionRow(question: TaskAnswerQuestion): TaskQuestionRow {
	return { ...question, id: `${question.taskId}:${question.feedbackId}`, title: question.title ?? question.question.trim().split(/\r?\n/, 1)[0]!, pinned: false };
}

export function answerFromUrl(url: { searchParams: Pick<URLSearchParams, 'get'> }): string | undefined {
	const id = url.searchParams.get('answer');
	return id && /^A[1-9]\d*$/.test(id) ? id : undefined;
}

export type AnswerRow = Answer | TaskQuestionRow;
export type AnswerGrouping = 'inbox' | 'day' | 'task';
export const ANSWER_GROUPINGS: readonly { id: AnswerGrouping; label: string }[] = [
	{ id: 'inbox', label: 'Inbox' }, { id: 'day', label: 'By day' }, { id: 'task', label: 'By task' },
];

const ANSWER_GROUPING_KEY = 'kemiri.answers.grouping.v1';
export function loadAnswerGrouping(): AnswerGrouping {
	try { const value = localStorage.getItem(ANSWER_GROUPING_KEY); return value === 'day' || value === 'task' ? value : 'inbox'; }
	catch { return 'inbox'; }
}
export function saveAnswerGrouping(grouping: AnswerGrouping): void {
	try { localStorage.setItem(ANSWER_GROUPING_KEY, grouping); } catch { /* Storage is optional. */ }
}

export function isUnreadAnswer(row: AnswerRow): boolean {
	return 'read' in row && !row.working && !row.read;
}
export function answerTaskId(row: AnswerRow): string | undefined {
	return row.taskId ?? ('related' in row ? row.related[0] : undefined);
}
export function answerCoordinatorId(row: AnswerRow, tasks: readonly BoardTask[]): string | undefined {
	if ('coordinatorId' in row) return row.coordinatorId;
	const task = tasks.find(task => task.id === row.taskId);
	return task ? taskCoordinator(task) : undefined;
}
export function scopedAnswerRows(rows: readonly AnswerRow[], tasks: readonly BoardTask[], coordinatorId?: string): AnswerRow[] {
	return rows.filter(row => coordinatorId === undefined || answerCoordinatorId(row, tasks) === coordinatorId);
}
export function visibleUnreadAnswerIds(rows: readonly AnswerRow[]): string[] {
	return rows.filter(isUnreadAnswer).map(row => row.id);
}

type SetAnswersRead = (ids: readonly string[], read: boolean) => Promise<string[]>;
/** Capture exactly the IDs in the displayed rows, never the whole catalogue or a later search result. */
export async function markVisibleAnswersRead(rows: readonly AnswerRow[], setRead: SetAnswersRead): Promise<string[]> {
	const ids = visibleUnreadAnswerIds(rows);
	return ids.length ? setRead(ids, true) : [];
}
export async function undoMarkedAnswers(ids: readonly string[], setRead: SetAnswersRead): Promise<string[]> {
	return ids.length ? setRead(ids, false) : [];
}

export type AnswerGroup = { id: string; label: string; kind: 'pinned' | 'working' | 'unread' | 'day' | 'task'; taskId?: string; answers: AnswerRow[] };
export function groupAnswers(rows: readonly AnswerRow[], now: number, grouping: AnswerGrouping = 'inbox'): AnswerGroup[] {
	const sorted = [...rows].sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id, undefined, { numeric: true }));
	const groups = new Map<string, AnswerGroup>();
	function append(row: AnswerRow, kind: AnswerGroup['kind'], label: string, taskId?: string) {
		const id = `${kind}:${taskId ?? label}`;
		const existing = groups.get(id);
		if (existing) existing.answers.push(row);
		else groups.set(id, { id, label, kind, taskId, answers: [row] });
	}
	for (const row of sorted.filter(row => row.pinned)) append(row, 'pinned', 'Pinned');
	const unpinned = sorted.filter(row => !row.pinned);
	if (grouping === 'inbox') {
		for (const row of unpinned) if ('working' in row && row.working) append(row, 'working', 'Working');
		for (const row of unpinned) if (isUnreadAnswer(row)) append(row, 'unread', 'Unread');
		for (const row of unpinned) if (!('working' in row && row.working) && !isUnreadAnswer(row)) append(row, 'day', answerDay(row.at, now));
	} else if (grouping === 'day') {
		for (const row of unpinned) append(row, 'day', answerDay(row.at, now));
	} else {
		for (const row of unpinned) {
			const taskId = answerTaskId(row);
			if (taskId) append(row, 'task', taskId, taskId);
		}
		for (const row of unpinned) if (!answerTaskId(row)) append(row, 'task', 'No task');
	}
	return [...groups.values()];
}

/** A copied request has no chat entry. A converted answer retains its original chat exchange. */
export function answerTaskPrefix(answer: Answer, taskId: string): 'Now' | 'From' | undefined {
	if (answer.taskId !== taskId) return;
	const original = answer.exchanges.at(-1) ?? answer;
	return original.filedBy === 'harness' && original.questionEntryId === undefined && original.entryId === undefined ? 'From' : 'Now';
}

/** The asked question, when it says more than the title does. A title taken from the question hides it. */
export function answerAskedQuestion(answer: Pick<Answer, 'title' | 'question'>): string | undefined {
	const words = (text: string) => text.trim().replace(/\s+/g, ' ');
	const question = answer.question?.trim();
	return question && words(question) !== words(answer.title) ? question : undefined;
}

export function answerDay(at: string, now: number): string {
	const date = new Date(at);
	const today = new Date(now);
	const yesterday = new Date(now);
	yesterday.setDate(yesterday.getDate() - 1);
	if (date.toDateString() === today.toDateString()) return 'Today';
	if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
	return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

export function answerPreview(markdown: string, query = ''): string {
	let fence: string | undefined;
	const lines = markdown.split(/\r?\n/).flatMap(raw => {
		const line = raw.trim();
		if (fence) { if (line.startsWith(fence)) fence = undefined; return []; }
		const opening = line.match(/^(`{3,}|~{3,})/);
		if (opening) { fence = opening[1]; return []; }
		if (/^#+\s/.test(line) || /^\|.*\|$/.test(line) || /^[:| -]+$/.test(line)) return [];
		return [line.replace(/^>\s*|^[-*+]\s+/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/(\*\*|__|`)(.*?)\1/g, '$2')];
	});
	const preview = lines.join(' ').trim().replace(/\s+/g, ' ');
	const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
	const positions = terms.map(term => preview.toLowerCase().indexOf(term)).filter(index => index >= 0);
	if (!positions.length) return preview;
	const match = Math.min(...positions);
	const start = match > 40 ? preview.lastIndexOf(' ', match - 20) + 1 : 0;
	return start ? `…${preview.slice(start)}` : preview;
}

export function answerTime(at: string): string {
	return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));
}

export function answerRowTime(at: string, now: number, dayGroup: boolean): string {
	if (dayGroup || answerDay(at, now) === 'Today') return answerTime(at);
	return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(at));
}

export function answerWhen(at: string, now: number): string {
	const day = answerDay(at, now);
	return `${day === 'Today' || day === 'Yesterday' ? day.toLowerCase() : day} ${answerTime(at)}`;
}

export function hasUnreadAnswers(answers: readonly Answer[]): boolean {
	return answers.some(answer => !answer.working && !answer.read);
}

/** Entry IDs are local to a coordinator's transcript. Earlier replies still link to the same answer. */
export function answersByReply(answers: readonly Answer[], coordinatorId: string): Map<number, string> {
	const ids = new Map<number, string>();
	for (const answer of answers) for (const exchange of [answer, ...answer.exchanges]) {
		if (exchange.coordinatorId === coordinatorId && exchange.entryId !== undefined) ids.set(exchange.entryId, answer.id);
	}
	return ids;
}

export function answerRequests(client: Pick<HarnessClient, 'request'>, projectId: string) {
	return {
		async list(query?: string, subscribe?: boolean): Promise<{ answers: Answer[]; taskQuestions: TaskAnswerQuestion[] }> {
			const reply = await client.request({ type: 'answers.list', projectId, query: query?.trim() || undefined, subscribe });
			if (reply.type !== 'answers.list') throw unexpectedReply(reply);
			return { answers: reply.answers, taskQuestions: reply.taskQuestions ?? [] };
		},
		async update(answerId: string, fields: { pinned?: boolean; read?: boolean }): Promise<Answer> {
			const reply = await client.request({ type: 'answers.update', projectId, answerId, ...fields });
			if (reply.type !== 'answers.update') throw unexpectedReply(reply);
			return reply.answer;
		},
		async setRead(answerIds: readonly string[], read: boolean): Promise<string[]> {
			const reply = await client.request({ type: 'answers.setRead', projectId, answerIds: [...answerIds], read });
			if (reply.type !== 'answers.setRead') throw unexpectedReply(reply);
			return reply.answerIds;
		},
		async ask(answerId: string, requestId: string, question?: string): Promise<void> {
			const reply = await client.request({ type: 'answers.ask', projectId, answerId, requestId, question });
			if (reply.type !== 'answers.ask') throw unexpectedReply(reply);
		},
		async turnIntoTask(answerId: string): Promise<string> {
			const reply = await client.request({ type: 'answers.turnIntoTask', projectId, answerId });
			if (reply.type !== 'answers.turnIntoTask') throw unexpectedReply(reply);
			return reply.taskId;
		},
		async copyFromTask(taskId: string): Promise<string> {
			const reply = await client.request({ type: 'answers.copyFromTask', projectId, taskId });
			if (reply.type !== 'answers.copyFromTask') throw unexpectedReply(reply);
			return reply.answerId;
		},
		async delete(answerId: string): Promise<void> {
			const reply = await client.request({ type: 'answers.delete', projectId, answerId });
			if (reply.type !== 'answers.delete') throw unexpectedReply(reply);
		},
	};
}

function unexpectedReply(reply: { type: string; error?: { message: string } }): Error {
	return new Error(reply.error?.message ?? 'Unexpected reply from the backend.');
}
