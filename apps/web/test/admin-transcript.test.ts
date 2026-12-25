import { expect, test } from 'bun:test';
import type { AdminRequest } from '@kemiri/protocol';
import type { ToolPart, TranscriptItem } from '../src/lib/transcript.ts';
import { placeAdminRequests, placeByFinishTime } from '../src/lib/chat/admin-transcript.ts';
import { cleanTranscript } from '../src/lib/chat/clean-transcript.ts';

const request = { requestId: 'req', threadId: 'main', callId: 'one', status: 'waiting' } as AdminRequest;
const call: ToolPart = { type: 'tool', key: 'call', name: 'sudo', callId: 'one', status: 'running', diagnostics: [] };
const turn: TranscriptItem = { kind: 'turn', key: 'turn', parts: [call] };

test('a waiting card stays visible before any reply, even with steps collapsed', () => {
	const placed = placeAdminRequests([turn], [request]);
	expect(placed.remaining.size).toBe(0);
	const rows = cleanTranscript(placed.items, 'main', true);
	expect(rows.map(row => row.kind)).toEqual(['reply', 'working']);
});

test('completed cards follow their calls, not finish time or arrival order', () => {
	const { callId, ...legacy } = request;
	const other = { ...request, workerId: 'worker' };
	const script = { ...request, requestId: 'nested', callId: 'script/1' };
	const placed = placeAdminRequests([{ ...turn, parts: [
		{ ...call, status: 'done', output: JSON.stringify({ requestId: legacy.requestId }) },
		{ type: 'text', key: 'answer', text: 'Finished.' },
		{ ...call, name: 'codemode', key: 'script', callId: 'script' },
	] }], [script, other, { ...legacy, status: 'ran' }]);
	expect([...placed.remaining]).toEqual([other]);
	const [reply] = cleanTranscript(placed.items);
	expect(reply?.kind === 'reply' && reply.turn.parts.map(p => p.key)).toEqual(['call', 'admin:req', 'answer', 'script', 'admin:nested']);
});

const time = (minute: number) => Date.UTC(2026, 0, 1, 10, minute);
const report = (minute: number): TranscriptItem => ({ kind: 'report', key: `report-${minute}`, workerId: 'bed', ok: true, body: 'Ready.', timestamp: time(minute) });
const checkIn = (minute: number): TranscriptItem => ({ kind: 'checkin', key: `check-${minute}`, body: 'Running.', labelled: true, timestamp: time(minute) });
const board = (minute: number): TranscriptItem => ({ kind: 'board', key: `board-${minute}`, summary: 'Moved.', body: 'Moved.', timestamp: time(minute) });
const reply = (minute: number): TranscriptItem => ({ kind: 'turn', key: `turn-${minute}`, timestamp: time(minute), parts: [{ type: 'text', key: 'p0', text: 'Noted. The plan is in the shared table now.' }] });
const finished = (minute: number, extra: Partial<AdminRequest> = {}) =>
	({ ...request, status: 'ran', finishedAt: new Date(time(minute)).toISOString(), ...extra }) as AdminRequest;
const page = [report(10), reply(11), checkIn(20), board(30), reply(31)];
/** Both steps as the chat runs them, as row keys and the cards below the last row. */
function place(items: TranscriptItem[], requests: AdminRequest[], live = true) {
	const atCalls = placeAdminRequests(items, requests);
	const { items: placed, atEnd } = placeByFinishTime(atCalls.items, atCalls.remaining, live);
	return { placed, keys: placed.map(item => item.key), atEnd: atEnd.map(r => r.requestId) };
}

test('a request that finished before a page of only automatic messages is not drawn', () => {
	const { keys, atEnd } = place(page, [finished(5)]);
	expect(keys).toEqual(page.map(item => item.key));
	expect(atEnd).toEqual([]);
});

test('loading the earlier page brings the card back at its call', () => {
	const asked: TranscriptItem = { ...turn, timestamp: time(1) } as TranscriptItem;
	const { placed, atEnd } = place([asked, ...page], [finished(5)]);
	expect(placed[0]?.kind === 'turn' && placed[0].parts.map(p => p.key)).toEqual(['call', 'admin:req']);
	expect(placed).toHaveLength(page.length + 1);
	expect(atEnd).toEqual([]);
});

test('a request from another chat goes before the next newer row of any kind', () => {
	const worker = { workerId: 'pump' };
	const { placed, keys, atEnd } = place(page, [finished(25, { ...worker, requestId: 'b' }), finished(22, { ...worker, requestId: 'a' }), finished(15, { ...worker, requestId: 'c' })]);
	expect(keys).toEqual(['report-10', 'turn-11', 'admin:c', 'check-20', 'admin:a', 'admin:b', 'board-30', 'turn-31']);
	expect(atEnd).toEqual([]);
	// Clean view folds the automatic rows, never the card.
	expect(cleanTranscript(placed).map(row => row.key)).toEqual(['fold:report-10', 'turn-11', 'admin:c', 'fold:check-20', 'admin:a', 'admin:b', 'fold:board-30', 'turn-31']);
});

test('an unfinished request stays below the last row', () => {
	const waiting = { ...request, createdAt: new Date(time(1)).toISOString() };
	expect(place(page, [waiting, { ...waiting, requestId: 'run', status: 'running' }]).atEnd).toEqual(['req', 'run']);
	expect(place([], [waiting], false).atEnd).toEqual(['req']);
});

test('a card stays when it finishes and moves up as soon as anything newer arrives', () => {
	const before = place(page, [{ ...request }]);
	const after = place(page, [finished(40)]);
	expect(after).toEqual(before);
	for (const newer of [report(41), checkIn(41), board(41), reply(41)]) {
		const moved = place([...page, newer], [finished(40)]);
		expect(moved.keys.slice(-2)).toEqual(['admin:req', newer.key]);
		expect(moved.atEnd).toEqual([]);
	}
});

test('an empty chat keeps a card that just finished, and draws none while its first page loads', () => {
	expect(place([], [finished(40)]).atEnd).toEqual(['req']);
	expect(place([], [finished(40)], false).atEnd).toEqual([]);
});

test('a message still waiting to be placed does not count as loaded history', () => {
	const sending: TranscriptItem = { kind: 'user', key: 'input-1', text: 'Hello', images: [], timestamp: time(50), waiting: { state: 'sending' } };
	expect(place([sending], [finished(40)]).keys).toEqual(['admin:req', 'input-1']);
});
