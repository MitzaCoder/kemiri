import { expect, test } from 'bun:test';
import type { ThreadSummary } from '@kemiri/protocol';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { builderLabel, saveChatWork, sidebarWorkMark, workFields, workOption } from '../src/lib/chat-work.ts';
import { coordinatorQuietLine } from '../src/lib/conversation-switcher.ts';

const studio = { id: 'studio', title: 'Studio', kind: 'coordinator', status: 'idle', work: 'direct',
	attention: { review: 1, questions: 0, warnings: 0, failed: 0, steps: 0 } } as ThreadSummary;

test('creation names the chat as it is typed, and edits leave an unchanged choice alone', () => {
	expect(workOption(' ', true).label).toBe('This chat itself');
	expect(workOption('  Studio ', true).label).toBe('Studio itself');
	expect(workFields(true, false)).toEqual({ work: 'delegated' });
	expect(workFields(true, true)).toEqual({ work: 'direct' });
	expect(workFields(true, true, studio)).toEqual({});
	expect(workFields(true, false, studio)).toEqual({ work: 'delegated' });
	for (const direct of [true, false]) expect(workFields(false, direct)).toEqual({});
});

test('settings and picker send only the choice and return the server refusal verbatim', async () => {
	const reason = '1 worker still belongs to General. It can switch when it is finished and released.';
	const calls: unknown[] = [];
	const store = {
		updateCoordinator: async (...args: unknown[]) => { calls.push(args); return args[0] !== 'main'; },
		actionError: { threadId: 'main', message: reason }
	};
	expect(await saveChatWork(store, 'main', true)).toBe(reason);
	expect(await saveChatWork(store, 'studio', false)).toBeUndefined();
	expect(calls).toEqual([['main', { work: 'direct' }], ['studio', { work: 'delegated' }]]);
});

test('only direct chats on supporting backends get the accessible sidebar mark', () => {
	expect(sidebarWorkMark(true, studio)).toBe('Builds itself');
	expect(sidebarWorkMark(false, studio)).toBeUndefined();
	expect(sidebarWorkMark(true, { ...studio, work: 'delegated' })).toBeUndefined();
	expect(sidebarWorkMark(true, { ...studio, work: undefined })).toBeUndefined();
});

test('switcher names builders and worker defaults without changing older backend lines', () => {
	const model = { provider: 'sample', modelId: 'Sample 2' };
	expect(coordinatorQuietLine(studio, 1, builderLabel(studio, model, []))).toBe('1 to review · Builds itself');
	const delegated = { ...studio, work: undefined, attention: undefined };
	expect(coordinatorQuietLine(delegated, 0, builderLabel(delegated, model, []))).toBe('All clear · Sample 2 builds');
	expect(builderLabel({ ...delegated, workerModel: { ...model, modelId: 'Sample 3', thinkingLevel: null } }, model, [])).toBe('Sample 3 builds');
	expect(builderLabel(delegated, undefined, [])).toBe('Workers');
	expect(coordinatorQuietLine(studio, 1)).toBe('1 open');
});

test('creation and settings expose the selected answer to assistive technology', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'kemiri-work-choice-'));
	const vite = await createServer({ root: import.meta.dir + '/..', cacheDir: join(directory, 'cache'), server: { middlewareMode: true }, logLevel: 'error' });
	try {
		const { default: Choice } = await vite.ssrLoadModule('/src/lib/components/ChatWorkChoice.svelte');
		const { render } = await vite.ssrLoadModule('svelte/server');
		for (const direct of [false, true]) {
			const html = render(Choice, { props: { title: 'Studio', direct, compact: direct, onchange() {} } }).body;
			expect(html).toContain('aria-label="Who does the work"');
			const buttons = html.match(/<button[^>]*>.*?<\/button>/gs);
			expect(buttons).toHaveLength(2);
			expect(buttons[Number(direct)]).toContain('aria-pressed="true"');
			expect(buttons[Number(direct)]).toContain(direct ? 'Studio itself' : 'Workers');
		}
	} finally { await vite.close(); await rm(directory, { recursive: true, force: true }); }
}, 30000);
