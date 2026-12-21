import { test, expect } from 'bun:test';
import type { EntryRecord } from '@earendil-works/pi-durable';
import { maskSecrets, rebuild } from '../src/inspector.ts';

test('index closes ranges on compaction, retains tail, and never includes raw text', async () => {
	const assistant = {
		kind: 'pi.assistant',
		model: [
			{
				role: 'assistant',
				content: [
					{ type: 'thinking', thinking: 'private' },
					{ type: 'text', text: 'yes' },
				],
				timestamp: 12,
				model: 'fixture',
				usage: { input: 120, cacheRead: 30 },
			},
		],
	};
	async function* transcript() {
		const data = [
			{
				kind: 'pi.system',
				model: [{ role: 'system', sections: { skills: 'private' }, toolsAdded: [{ name: 'read', parameters: {} }] }],
			},
			assistant,
			{ kind: 'pi.compaction', head: 2, model: [{ role: 'user', content: 'summary' }] },
			{ kind: 'pi.system', model: [{ role: 'system', sections: { context: 'private' } }] },
			assistant,
		];
		for (const [index, entry] of data.entries())
			yield { id: index + 1, conversationId: 1, ...entry } as unknown as EntryRecord;
	}
	const { requests, parts } = await rebuild(
		transcript(),
		'p',
		1,
		{ threadId: 'main', workerId: null, kind: 'main', taskId: null, scheduleId: null },
		[],
	);
	expect(requests.map((r) => [r.prompt, r.summary])).toEqual([
		[150, false],
		[150, true],
	]);
	expect(parts.map((p) => [p.kind, p.from, p.until])).toEqual([
		['skills', 0, 1],
		['tools', 0, 1],
		['thinking', 1, 2],
		['reply', 1, 2],
		['summary', 1, 2],
		['files', 1, 2],
	]);
	expect(JSON.stringify(parts)).not.toContain('private');
});
test('likely secrets default to a masked copy', () => {
	for (const sample of [
		'PAYMENTS_KEY=private',
		'Bearer private',
		'{"access_token": "private"}',
		'https://account:private@example.com',
		'sk-private',
	])
		expect(maskSecrets(sample)).not.toContain('private');
});

import { createSetup, TestClient } from './support.ts';

test('computer switch is off by default, survives restart, and rejects forwarded anonymous clients', async () => {
	const fixture = await createSetup();
	const client = await TestClient.open(fixture.server);
	await client.hello();
	const target = { projectId: 'unknown', threadId: 'main' };
	expect(await client.request({ type: 'inspector' })).toMatchObject({ enabled: false });
	expect(await client.request({ type: 'inspector', target })).toMatchObject({ type: 'error' });
	expect(await client.request({ type: 'inspector', enable: true })).toMatchObject({ enabled: true });
	client.close();
	const server = await fixture.restart();
	const owner = await TestClient.open(server);
	await owner.hello();
	expect(await owner.request({ type: 'inspector' })).toMatchObject({ enabled: true });
	const forwarded = await TestClient.open(server, { headers: { 'x-forwarded-for': '192.0.2.1' } });
	await forwarded.hello();
	expect(await forwarded.request({ type: 'inspector', enable: false })).toMatchObject({ type: 'error' });
	forwarded.close();
	expect(await owner.request({ type: 'inspector', enable: false })).toMatchObject({ enabled: false });
	owner.close();
});

test('a summary identifies the cut entries independently of the visible request ranges', async () => {
	const assistant = {
		kind: 'pi.assistant',
		model: [{ role: 'assistant', content: [{ type: 'text', text: 'last reply' }], model: 'demo', timestamp: 10 }],
	};
	async function* transcript() {
		const data = [
			{ kind: 'pi.user', model: [{ role: 'user', content: 'private message' }] },
			assistant,
			{ kind: 'pi.user', model: [{ role: 'user', content: 'private message' }] },
			{ kind: 'pi.compaction', head: 3, model: [{ role: 'user', content: 'short summary' }] },
			assistant,
		];
		for (const [i, entry] of data.entries()) yield { id: i + 1, conversationId: 1, ...entry } as unknown as EntryRecord;
	}
	const timeline = await rebuild(
		transcript(),
		'demo',
		1,
		{ threadId: 'main', kind: 'main', workerId: null, scheduleId: null, taskId: null },
		[],
	);
	expect(timeline.requests[1]?.replaced?.map((p) => p.entry)).toEqual([1, 2]);
	expect(timeline.parts[0]?.contentId).toBe(timeline.parts[1]?.contentId);
	expect(JSON.stringify(timeline)).not.toContain('private message');
});

import { RequestLogStore } from '../src/request-log-store.ts';
import { ConversationRequests } from '../src/request-log.ts';

test('worker comparisons bridge a rebuilt prompt and a recorded summary without exposing text hashes', async () => {
	const store = RequestLogStore.open(':memory:');
	const identity = { kind: 'worker' as const, threadId: 'area', workerId: 'review', taskId: null, scheduleId: null };
	const log = new ConversationRequests({ projectId: 'demo', conversationId: 42, identity });
	const prompt = { role: 'system', sections: { skills: 'fixture instructions' } };
	const summary = { role: 'user', content: 'summary text' };
	const reply = (timestamp: number) => ({
		role: 'assistant',
		content: [{ type: 'text', text: 'noted' }],
		model: 'demo',
		timestamp,
	});
	async function* transcript() {
		const data = [
			{ kind: 'pi.system', model: [prompt] },
			{ kind: 'pi.user', model: [{ role: 'user', content: 'worker brief' }] },
			{ kind: 'pi.assistant', model: [reply(1)] },
			{ kind: 'pi.compaction', head: 3, model: [summary] },
			{ kind: 'pi.system', model: [prompt] },
			{ kind: 'pi.assistant', model: [reply(2)] },
		];
		for (const [i, entry] of data.entries())
			yield { id: i + 1, conversationId: 42, ...entry } as unknown as EntryRecord;
	}
	try {
		const id = store.insert(
			log.request(reply(2), { wake: 'continue', source: 'live', changes: null, retention: 'long' }),
		);
		const messages = [prompt, summary, reply(1)];
		store.recordings.save(id, { messages, payload: { messages }, retention: 'long' });
		const t = await rebuild(transcript(), 'demo', 42, identity, store.inspectorRows('demo', 42), store.recordings);
		expect(t.requests.map((q) => q.recordingId)).toEqual([undefined, id]);
		expect(t.requests[1]?.replaced?.map((p) => p.entry)).toEqual([2]);
		const sections = t.parts.filter((p) => p.kind === 'skills');
		expect(sections).toHaveLength(2);
		expect(sections[0]!.contentId).toBeNumber();
		expect(sections[0]!.contentId).toEqual(sections[1]!.contentId);
		expect(t.parts.find((p) => p.kind === 'summary')?.recordingId).toBe(id);
		expect(JSON.stringify(t)).not.toContain(Bun.SHA256.hash('fixture instructions', 'hex'));
	} finally {
		store.close();
	}
});

test('outside agents expose the stored exchange and final answer, not an estimated prompt', async () => {
	async function* history() {
		yield {
			id: 1,
			kind: 'input',
			conversationId: 3,
			model: [{ role: 'user', content: 'Brief' }],
		} as unknown as EntryRecord;
		yield {
			id: 2,
			kind: 'pi.assistant',
			conversationId: 3,
			model: [
				{
					role: 'assistant',
					api: 'official-agent',
					model: 'fixture',
					content: [{ type: 'text', text: 'All done' }],
					timestamp: 14,
				},
			],
		} as unknown as EntryRecord;
	}
	const result = await rebuild(
		history(),
		'p',
		3,
		{ kind: 'worker', threadId: 'main', workerId: 'worker', taskId: null, scheduleId: null },
		[],
	);
	expect(result.requests).toEqual([]);
	expect(result.outside?.map((p) => p.kind)).toEqual(['harness', 'reply']);
	expect(JSON.stringify(result)).not.toContain('All done');
});
