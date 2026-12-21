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
