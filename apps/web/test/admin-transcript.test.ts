import { expect, test } from 'bun:test';
import type { AdminRequest } from '@kemiri/protocol';
import type { ToolPart, TranscriptItem } from '../src/lib/transcript.ts';
import { placeAdminRequests } from '../src/lib/chat/admin-transcript.ts';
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
