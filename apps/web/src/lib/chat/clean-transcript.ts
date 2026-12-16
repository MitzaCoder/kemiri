import { turnText, type TranscriptItem } from '../transcript.ts';

type Turn = Extract<TranscriptItem, { kind: 'turn' }>;
export type ActivityGroup = { key: string; checks: number; items: TranscriptItem[] };
export type ActivityFold = { kind: 'fold'; key: string; groups: ActivityGroup[]; headline: TranscriptItem; more: number; start?: number; end?: number };
export type CleanRow = TranscriptItem | ActivityFold | { kind: 'reply'; key: string; turn: Turn; before: TranscriptItem[] } |
	{ kind: 'work'; key: string; items: TranscriptItem[] } | { kind: 'working'; key: string; count: number };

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

function quiet(turn: Turn, legacy: boolean): boolean {
	const text = turnText(turn.parts).trim();
	if (text === '[quiet]') return turn.parts.every(p => p.type === 'thinking' || (p.type === 'text' && !p.answerId) || (p.type === 'tool' && !p.isError));
	if (!legacy) return false;
	// Err on the side of showing an answer. In particular a board call may have asked a question.
	return text.length <= 80 && !/[?？\n]|[.!。！]\s*\S|\b(failed|failure|stopped|blocked|error|please|confirm|choose|approve|need(?:s)? (?:you|help))\b/i.test(text)
		&& turn.parts.every(p => p.type === 'thinking' || (p.type === 'text' && !p.answerId) ||
			(p.type === 'tool' && !p.isError && ['worker_peek', 'worker_list', 'read'].includes(p.name)));
}

function priority(item: TranscriptItem): number {
	if (item.kind === 'report') return 3;
	if (item.kind === 'threadMessage' || item.kind === 'thread') return 2;
	if (item.kind === 'checkin') return 0;
	return 1;
}

/** Project existing rows only. Never change the transcript, its keys, or the parts used by Advanced. */
export function cleanTranscript(items: readonly TranscriptItem[], viewing = 'main', running = false, peer?: string): CleanRow[] {
	const rows: CleanRow[] = [];
	let fold: ActivityFold | undefined;
	let before: TranscriptItem[] = [];
	let after: 'legacy' | 'labelled' | undefined;
	let activeSteps = 0;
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
		if (running && !(item.kind === 'user' && item.waiting)) {
			if (item.kind === 'turn') activeSteps = stepCount(before) + stepCount([item]);
			else if (item.kind === 'threadMessage' && item.message.from === viewing) activeSteps++;
			else activeSteps = 0;
		}
		const prompt = after;
		after = item.kind === 'checkin' ? (item.labelled ? 'labelled' : 'legacy')
			: item.kind === 'report' && item.ok ? 'labelled' : undefined;
		if (item.kind === 'threadMessage' && item.message.from === viewing) {
			before.push(item);
		} else if (item.kind === 'checkin' || item.kind === 'board' || item.kind === 'reports' || item.kind === 'threadMessage'
			|| (item.kind === 'thread' && item.notice.kind === 'message') || (item.kind === 'report' && item.ok)) {
			activity(item);
		} else if (item.kind === 'turn') {
			if (prompt && !before.length && fold && quiet(item, prompt === 'legacy')) {
				fold.groups.at(-1)!.items.push(item);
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
	if (!running || disclosureTarget(before, peer)) flushWork();
	if (running) rows.push({ kind: 'working', key: 'clean-working', count: activeSteps });
	return rows;
}
