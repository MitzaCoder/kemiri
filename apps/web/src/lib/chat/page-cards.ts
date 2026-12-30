import { chatPageCards, type ChatPageCard, type ChatPageMessage } from '@kemiri/client';
import type { Artifact, ChatPage } from '@kemiri/protocol';
import type { TranscriptItem } from '../transcript.ts';
import { rowTime } from './admin-transcript.ts';
import type { CleanRow } from './clean-transcript.ts';

export type PageCardRow = { kind: 'pages'; key: string; card: ChatPageCard };
export type ChatRow = CleanRow | PageCardRow;

/**
 * When a row began, in milliseconds. A reply began with the steps it carries. What is still being written, and a message
 * that waits on this device, comes after everything that has happened: its own clock may be wrong.
 */
export function rowStart(row: CleanRow): number | undefined {
	switch (row.kind) {
		case 'fold': return row.start;
		case 'reply': return firstTime([...row.before, row.turn]);
		case 'work': return firstTime(row.items);
		case 'working': return Infinity;
		case 'user': return row.waiting ? Infinity : row.timestamp;
		default: return rowTime(row);
	}
}

function firstTime(items: readonly TranscriptItem[]): number | undefined {
	for (const item of items) {
		const time = rowTime(item);
		if (time !== undefined) return time;
	}
	return undefined;
}

/** The time of the oldest loaded row: pages before it belong to history that is not loaded. */
export function oldestRowTime(items: readonly TranscriptItem[]): number | undefined {
	return firstTime(items.filter(item => !(item.kind === 'user' && item.waiting)));
}

/** The messages that separate cards, from the Clean rows in both views, so a card is the same card in both. */
export function pageMessages(cleanRows: readonly CleanRow[]): ChatPageMessage[] {
	return cleanRows.flatMap((row): ChatPageMessage[] => {
		if (row.kind !== 'reply' && row.kind !== 'user') return [];
		if (row.kind === 'user' && row.waiting?.state === 'withdrawn') return [];
		const time = rowStart(row);
		if (time === undefined) return [];
		return [{ at: new Date(Math.min(time, 8.64e15)).toISOString(), owner: row.kind === 'user' && !row.nonOwner }];
	});
}

/**
 * Put the cards between the rows of a view, after folding, so a card never splits the fold. `fixtures/chat-page-rows.json`
 * is the contract with Android:
 * - a job's card stands directly after that job's finished notice;
 * - any other card before the first row that began after it, but after a fold that stands there;
 * - `full` leaves out what the chat's own coordinator saved, because its save already has a card in the full view.
 */
export function placePageCards(rows: readonly CleanRow[], cleanRows: readonly CleanRow[], pages: readonly ChatPage[], full = false): readonly ChatRow[] {
	const oldest = rows.map(rowStart).find(time => time !== undefined);
	if (oldest === undefined || !pages.length) return rows;
	const cards = chatPageCards(pages.filter(page => Date.parse(page.at) >= oldest && !(full && page.workerId === null && page.job === null)), pageMessages(cleanRows));
	if (!cards.length) return rows;
	const before = new Map<number, PageCardRow[]>();
	for (const card of cards) {
		const at = Date.parse(card.at);
		const job = card.pages[0]!.job?.threadId;
		const notice = job === undefined ? -1 : rows.findIndex(row => row.kind === 'thread' && row.notice.kind === 'finished' && row.threadId === job && (row.timestamp ?? 0) >= at);
		let index = notice + 1;
		if (notice < 0) {
			index = rows.findIndex(row => (rowStart(row) ?? -Infinity) > at);
			if (index < 0) index = rows.length;
			else if (rows[index]!.kind === 'fold') index++;
		}
		before.set(index, [...(before.get(index) ?? []), { kind: 'pages', key: card.key, card }]);
	}
	return Array.from({ length: rows.length + 1 }, (_, index): ChatRow[] => [...(before.get(index) ?? []), ...(index < rows.length ? [rows[index]!] : [])]).flat();
}

/** The record the shared viewer, thumbnail, Discuss and Pin take. The viewer reads the full one itself. */
export function pageArtifact(page: ChatPage, projectId: string, threadId: string): Artifact {
	const { artifactId, version, latestVersion, name, title, kind, mimeType, size, durationSeconds, workerId, taskId, savedAt } = page;
	const snapshot = { projectId, name, title, note: null, kind, mimeType, size, durationSeconds, threadId, workerId, taskId, sourcePath: '', createdAt: savedAt, version, versionCount: latestVersion };
	return { ...snapshot, id: artifactId, pinned: page.pinned, versions: [{ ...snapshot, id: page.id }] };
}
