import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChatFileStore } from '../src/chat-files.ts';
import { createRecordingTables, InspectorRecordings } from '../src/inspector-recordings.ts';
import { RequestLogStore } from '../src/request-log-store.ts';
import { ConversationRequests } from '../src/request-log.ts';

const scope = { projectId: 'demo', conversationId: 1 };

test('the Wire view, and so its copy, masks cookies and quoted secrets like the parts do', async () => {
	const root = mkdtempSync(join(tmpdir(), 'recording-mask-'));
	const store = RequestLogStore.open(join(root, 'requests.sqlite'));
	const log = new ConversationRequests({
		...scope,
		identity: { kind: 'main', threadId: 'main', workerId: null, scheduleId: null, taskId: null },
	});
	try {
		const command = `curl -H "Cookie: a=alpha; b=bravo" -d '{"password": "charlie \\"delta\\" echo"}' https://example.test`;
		const messages = [{ role: 'user', content: command }];
		const payload = {
			messages,
			input: [
				{ type: 'function_call', arguments: JSON.stringify({ command }) },
				{ type: 'tool_use', input: { headers: { 'Set-Cookie': ['c=foxtrot', 'd=golf'] } } },
			],
		};
		const id = store.insert(
			log.request({ timestamp: 1 }, { wake: 'user', retention: 'long', changes: null, source: 'live' }),
		);
		store.recordings.save(id, { messages, payload, http: JSON.stringify(payload, null, 2), retention: 'long' });
		const wire = await store.recordings.wire(scope, id, new ChatFileStore(root), false);
		expect(wire.masked).toBe(true);
		for (const word of ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf']) expect(wire.text).not.toContain(word);
		expect(wire.text).toContain('https://example.test');
	} finally {
		store.close();
		rmSync(root, { recursive: true, force: true });
	}
});
test('recordings share content, include send-time dates and point to existing image attachments', async () => {
	const root = mkdtempSync(join(tmpdir(), 'recording-'));
	const files = new ChatFileStore(root);
	const store = RequestLogStore.open(join(root, 'requests.sqlite'));
	const log = new ConversationRequests({
		...scope,
		identity: { kind: 'main', threadId: 'main', workerId: null, scheduleId: null, taskId: null },
	});
	try {
		const date = 'Today is Monday, 21 December 2026.\n\n';
		const value = 'PAYMENTS_KEY=sample-value';
		const bytes = Buffer.from('fixture pixels');
		const data = bytes.toString('base64');
		const file = await files.putBytes('demo', 1, 'sample.png', 'image/png', bytes);
		const messages = [
			{
				role: 'user',
				content: [
					{ type: 'text', text: date + value },
					{ type: 'image', data, mimeType: 'image/png' },
				],
			},
		];
		const payload = {
			model: 'fixture',
			messages,
			temperature: 0,
			input: [{ image_url: `data:image/png;base64,${data}` }],
		};
		const day = 86400000;
		for (const at of [1, day + 1]) {
			const id = store.insert(
				log.request({ timestamp: at }, { wake: 'user', retention: 'long', changes: null, source: 'live' }),
			);
			store.recordings.save(id, { messages, payload, http: JSON.stringify(payload, null, 2), retention: 'long' });
		}
		const db = new Database(join(root, 'requests.sqlite'));
		const blobs = () =>
			db.query<{ uses: number; content: Uint8Array }, []>('SELECT uses,content FROM inspector_parts').all();
		expect(blobs().every((row) => row.uses === 2)).toBe(true);
		expect(
			blobs()
				.map((row) => Buffer.from(Bun.zstdDecompressSync(row.content)).toString())
				.join(''),
		).not.toContain(data);
		const wire = await store.recordings.wire(scope, 1, files, false);
		expect(wire).toMatchObject({ http: true, match: true, masked: true, images: 2 });
		expect(wire.text).not.toContain('sample-value');
		expect(wire.text).toContain(file.id);
		expect(store.recordings.part(scope, 1, 0)).toBe(date);
		expect(store.recordings.part(scope, 1, 1)).toBe(value);
		expect(store.recordings.part({ ...scope, conversationId: 2 }, 1, 1)).toBeUndefined();
		expect(store.prune(day * 90 + 2)).toBe(1);
		expect(store.recordings.part(scope, 1, 1)).toBeUndefined();
		expect(store.recordings.part(scope, 2, 1)).toBe(value);
		expect(blobs().every((row) => row.uses === 1)).toBe(true);
		await files.removeConversation('demo', 1);
		expect(await store.recordings.wire(scope, 2, files, true)).toMatchObject({ missing: true, match: false });
		store.recordings.forget('demo', [1]);
		expect(blobs()).toHaveLength(0);
		db.close();
	} finally {
		store.close();
		rmSync(root, { recursive: true, force: true });
	}
});

test('storage slope for 2,000 requests/day with a rolling 700 kB prompt and 13 kB new text', () => {
	const db = new Database(':memory:');
	createRecordingTables(db);
	const recordings = new InspectorRecordings(db);
	let seed = 127;
	function block(i: number) {
		const content = Array.from({ length: 220 }, (_, j) => {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			return `case ${i}_${j}: return formatInvoice(order.items[${seed % 500}], taxRate, '${seed.toString(16)}');\n`;
		})
			.join('')
			.slice(0, 13000);
		return { role: 'user', content };
	}
	const messages = Array.from({ length: 54 }, (_, i) => block(i));
	const size = () => Number(Object.values(db.query('PRAGMA page_count').get() as object)[0]) * 4096;
	const save = (i: number) => {
		const payload = { model: 'fixture', messages, temperature: 0.5 };
		recordings.save(i, { messages, payload, http: JSON.stringify(payload), retention: 'long' });
	};
	save(1);
	const initial = size();
	const count = 100;
	for (let i = 2; i <= count + 1; i++) {
		messages.shift();
		messages.push(block(i + 53));
		save(i);
	}
	const daily = ((size() - initial) * 2000) / count;
	console.log(`Inspector storage: ${initial} bytes initial, ${daily} bytes/day projected (SQLite pages)`);
	expect(daily).toBeLessThan(12_000_000);
	db.close();
}, 60000);

test('standing counts distinct requests by role, excludes internal calls and scopes project brief samples', () => {
	const store = RequestLogStore.open(':memory:');
	const main = { kind: 'main' as const, threadId: 'main', workerId: null, scheduleId: null, taskId: null };
	const worker = { ...main, kind: 'worker' as const, workerId: 'design' };
	try {
		for (const [i, conversationId] of [1, 2, 2, 2].entries()) {
			const log = new ConversationRequests({
				...scope,
				conversationId,
				identity: conversationId === 1 ? main : worker,
			});
			const row = log.request({ timestamp: i + 1 }, { wake: 'user', retention: 'long', changes: null, source: 'live' });
			const id = store.insert(i === 3 ? { ...row, purpose: 'compaction' } : row);
			const messages = [
				{
					role: 'system',
					sections: {
						skills: 'One',
						instructions: conversationId === 1 ? 'Rules' : 'Rules<project-brief>Check</project-brief>',
					},
				},
				{ role: 'system', sections: { skills: 'One' } },
			];
			store.recordings.save(id, { messages, payload: { messages }, retention: 'long' });
		}
		const known = new Map<number, typeof main | typeof worker>([
			[1, main],
			[2, worker],
		]);
		const result = store.recordings.standing('demo', known);
		expect(result).toMatchObject({ coordinator: 1, worker: 2 });
		expect(result.parts).toHaveLength(3);
		const brief = result.parts.find((p) => p.label === 'Project brief')!;
		for (const part of result.parts) expect(part).toMatchObject({ coordinator: part === brief ? 0 : 1, worker: 2 });
		expect(brief.workerId).toBe('design');
		expect(store.recordings.part(scope, brief.recordingId, brief.index)).toBeUndefined();
		expect(store.recordings.part({ ...scope, conversationId: 2 }, brief.recordingId, brief.index)).toBe(
			'<project-brief>Check</project-brief>',
		);
		expect(store.recordings.standing('another', known).parts).toEqual([]);
	} finally {
		store.close();
	}
});
