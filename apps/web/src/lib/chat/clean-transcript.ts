import { runApprovalQuestionId } from '../workers.ts';
import { turnText, type TranscriptItem, type TurnPart } from '../transcript.ts';

type Turn = Extract<TranscriptItem, { kind: 'turn' }>;
export type ActivityGroup = { key: string; checks: number; items: TranscriptItem[] };
export type ActivityFold = { kind: 'fold'; key: string; groups: ActivityGroup[]; headline: TranscriptItem; more: number; start?: number; end?: number };
export type CleanRow = TranscriptItem | ActivityFold | { kind: 'reply'; key: string; turn: Turn; before: TranscriptItem[] } |
	{ kind: 'work'; key: string; items: TranscriptItem[] } | { kind: 'working'; key: string; count: number; status: string; items: TranscriptItem[] };

export function stepCount(items: readonly TranscriptItem[]): number {
	return items.reduce((n, item) => n + (item.kind === 'turn' ? item.parts.filter(p => p.type === 'tool').length : Number(item.kind === 'threadMessage')), 0);
}

/** A link should open every enclosing disclosure, including a merged run of checks. */
export function disclosureTarget(items: readonly TranscriptItem[], peer?: string): string | undefined {
	for (const item of items) {
		if (item.kind === 'threadMessage') {
			if (item.entryAnchor !== undefined) return `entry-${item.entryAnchor}`;
			if (item.message.id === peer) return peer;
		}
		if (item.kind === 'turn') for (const part of item.parts) {
			if ('entryAnchor' in part && part.entryAnchor !== undefined) return `entry-${part.entryAnchor}`;
		}
	}
}

export const QUIET_MARKER = '[quiet]';
/** One short line with no question, action or warning in it. Shared by the quiet marker and the legacy check-in rule. */
const needsAttention = /[?？\n]|[.!。！]\s*\S|\b(failed|failure|stopped|blocked|error|please|confirm|choose|approve|warn(?:ing|ed)?|need(?:s)? (?:you|help))\b/i;

/** The marker, or the start of it while a reply streams ("[qui"), is never shown. */
export function stripQuietMarker(text: string): string {
	const start = text.trimStart();
	if (start.startsWith(QUIET_MARKER)) return start.slice(QUIET_MARKER.length).trimStart();
	const head = start.trimEnd();
	return head && QUIET_MARKER.startsWith(head) ? '' : text;
}

/** A reply that is only the marker, a streaming piece of it, or the marker and one short line that needs nothing. */
export function isQuietText(text: string): boolean {
	const trimmed = text.trim();
	if (!trimmed) return false;
	if (QUIET_MARKER.startsWith(trimmed)) return true;
	if (!trimmed.startsWith(QUIET_MARKER)) return false;
	const rest = trimmed.slice(QUIET_MARKER.length).trim();
	return rest.length <= 80 && !needsAttention.test(rest);
}

/** What a reply shows: its text without the marker. */
export function visibleReplyText(parts: readonly TurnPart[]): string {
	return stripQuietMarker(turnText(parts));
}

export function isQuietReply(parts: readonly TurnPart[]): boolean {
	return isQuietText(turnText(parts)) && parts.every(p => {
		if (p.type === 'tool') {
			const action = (p.arguments as { action?: string } | undefined)?.action;
			return !p.isError && !runApprovalQuestionId(p) && !(p.name === 'board' && (action === 'ask' || action === 'answer'));
		}
		return p.type === 'thinking' || (p.type === 'text' && !p.answerId);
	});
}

function quietLegacyCheck(turn: Turn): boolean {
	const text = turnText(turn.parts).trim();
	// Err on the side of showing an answer. In particular a board call may have asked a question.
	return text.length <= 80 && !needsAttention.test(text)
		&& turn.parts.every(p => p.type === 'thinking' || (p.type === 'text' && !p.answerId) ||
			(p.type === 'tool' && !p.isError && ['worker_peek', 'worker_list', 'read'].includes(p.name)));
}

function priority(item: TranscriptItem): number {
	if (item.kind === 'report') return 3;
	if (item.kind === 'threadMessage' || item.kind === 'thread') return 2;
	if (item.kind === 'checkin') return 0;
	return 1;
}

function toolActivity(name: string): string {
	switch (name) {
		case 'read': return 'Reading files…';
		case 'write': return 'Writing files…';
		case 'edit': return 'Editing files…';
		case 'bash': return 'Running a command…';
		case 'worker_spawn': return 'Starting a worker…';
		case 'worker_list': case 'worker_peek': return 'Checking on workers…';
		case 'thread_start': return 'Starting a job…';
		case 'thread_send': case 'worker_send': return 'Sending a message…';
		case 'artifact_save': return 'Saving files…';
		case 'codemode': return 'Running a script…';
		case 'board': return 'Checking the board…';
		default: return 'Working…';
	}
}

/** A board question can stay open across later runs. Follow the run until its answer or terminal notice. */
function liveActivity(item: TranscriptItem | undefined, waiting: boolean): string | undefined {
	if (item?.kind === 'turn') {
		const last = item.parts.findLast(part => part.type !== 'admin');
		if (last && last.type !== 'tool' && last.type !== 'thinking') return;
		const call = item.parts.findLast(p => p.type === 'tool' && p.status !== 'done');
		if (call?.type === 'tool') return toolActivity(call.nestedCalls?.findLast(c => c.status !== 'done')?.name ?? call.name);
	}
	if (item?.kind === 'notice') return;
	if (waiting && !item) return;
	return 'Thinking…';
}

/** Project existing rows only. Never change the transcript, its keys, or the parts used by Advanced. */
export function cleanTranscript(items: readonly TranscriptItem[], viewing = 'main', running = false, waiting = false): CleanRow[] {
	const rows: CleanRow[] = [];
	let fold: ActivityFold | undefined;
	let before: TranscriptItem[] = [];
	let afterLegacyCheck = false;
	let activeSteps = 0;
	let current: TranscriptItem | undefined;
	function activity(item: TranscriptItem) {
		const time = item.kind === 'threadMessage' ? Date.parse(item.message.at) : 'timestamp' in item ? item.timestamp : undefined;
		if (!fold) {
			fold = { kind: 'fold', key: '', groups: [], headline: item, more: 0 };
			rows.push(fold);
		} else {
			if (priority(item) && priority(fold.headline)) fold.more++;
			if (priority(item) >= priority(fold.headline)) fold.headline = item;
		}
		// The newest input survives a prepend, even when the page begins mid-run.
		fold.key = `fold:${item.key}`;
		if (time !== undefined && Number.isFinite(time)) { fold.start ??= time; fold.end = time; }
		let group = fold.groups.at(-1);
		if (!group?.checks || item.kind !== 'checkin') {
			group = { key: item.key, checks: 0, items: [] };
			fold.groups.push(group);
		}
		group.key = item.key;
		group.items.push(item);
		if (item.kind === 'checkin') group.checks++;
	}
	function flushWork() {
		if (before.length) rows.push({ kind: 'work', key: `work:${before.at(-1)!.key}`, items: before });
		before = [];
	}
	for (const item of items) {
		if (item.kind === 'cacheWarm' || item.kind === 'coordinatorNote') continue;
		// The card stands between the rows of its time. It is not something the chat's own agent did.
		if (item.kind === 'admin') {
			fold = undefined;
			flushWork();
			rows.push(item);
			continue;
		}
		if (running && !(item.kind === 'user' && item.waiting)) {
			current = item;
			if (item.kind === 'turn') activeSteps = stepCount(before) + stepCount([item]);
			else if (item.kind === 'threadMessage' && item.message.from === viewing) activeSteps++;
			else activeSteps = 0;
		}
		const legacyCheck = afterLegacyCheck;
		afterLegacyCheck = item.kind === 'checkin' && !item.labelled;
		if (item.kind === 'threadMessage' && item.message.from === viewing) {
			before.push(item);
		} else if (item.kind === 'checkin' || item.kind === 'board' || item.kind === 'reports' || item.kind === 'threadMessage'
			|| (item.kind === 'thread' && item.notice.kind === 'message') || (item.kind === 'report' && item.ok)) {
			activity(item);
		} else if (item.kind === 'turn') {
			if (isQuietReply(item.parts) || (legacyCheck && !before.length && quietLegacyCheck(item))) {
				if (fold) {
					fold.groups.at(-1)!.items.push(...before, item);
					before = [];
				} else if (item.parts.some(p => p.type === 'thinking' || p.type === 'tool')) {
					before.push(item);
				}
			} else if (item.parts.every(p => p.type === 'thinking' || p.type === 'tool')) {
				before.push(item);
			} else {
				fold = undefined;
				rows.push({ kind: 'reply', key: item.key, turn: item, before });
				before = [];
			}
		} else {
			fold = undefined;
			flushWork();
			rows.push(item);
		}
	}
	const status = running && liveActivity(current, waiting);
	if (!status) flushWork();
	else rows.push({ kind: 'working', key: 'clean-working', count: activeSteps, status, items: before });
	return rows;
}
