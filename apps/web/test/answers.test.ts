import { expect, test } from 'bun:test';
import { createServer } from 'vite';
import { notificationUrl } from '@kemiri/client';
import { LEGACY_HARNESS_FEATURES, type Answer, type BoardTask, type EntryRecord } from '@kemiri/protocol';
import { answerFromUrl, answerPreview, answerRequests, answersByReply, answersSupported, answersBulkReadSupported, groupAnswers, hasUnreadAnswers, taskQuestionRow, scopedAnswerRows, visibleUnreadAnswerIds, markVisibleAnswersRead, undoMarkedAnswers, answerTaskPrefix, answerAskedQuestion } from '../src/lib/answers.ts';
import { visibleSidebarTabs } from '../src/lib/sidebar.ts';
import { buildTranscript } from '../src/lib/transcript.ts';

const day = (date: number, hour: number) => new Date(2026, 10, date, hour).toISOString();
const now = Date.parse(day(20, 21));
function answer(id: string, fields: Partial<Answer> = {}): Answer {
	return { id, at: day(20, 8), title: 'Recipe archive', question: 'How much room is left?', answer: 'About 24 GB.',
		coordinatorId: 'main', coordinatorTitle: 'General', filedBy: 'harness', related: [], read: true, pinned: false, exchanges: [], ...fields };
}

test('groups pinned answers first and sorts each local day newest first with numeric ID tie-breaks', () => {
	const rows = [answer('A1', { at: day(13, 12), pinned: true }), answer('A3'), answer('A4', { at: day(20, 9) }),
		answer('A5', { at: day(19, 23) }), answer('A6', { at: day(18, 9) }), answer('A12'), answer('A7', { pinned: true })];
	const groups = groupAnswers(rows, now);
	expect(groups.map(group => group.label).slice(0, 3)).toEqual(['Pinned', 'Today', 'Yesterday']);
	expect(groups.map(group => group.answers.map(row => row.id))).toEqual([['A7', 'A1'], ['A4', 'A12', 'A3'], ['A5'], ['A6']]);
	expect(groupAnswers([], now)).toEqual([]);
	expect(answerPreview('**24 GB** free.\n\nSee [details](https://example.test).')).toBe('24 GB free. See details.');
});

test('only an advertised feature shows the tab, and its dot reflects even pinned or filtered-out unread answers', () => {
	expect(answersSupported(undefined)).toBe(false);
	expect(answersSupported(LEGACY_HARNESS_FEATURES)).toBe(false);
	expect(visibleSidebarTabs(feature => feature === 'board', { answers: true })).toEqual(['board']);
	expect(visibleSidebarTabs(feature => ['board', 'answers', 'threads'].includes(feature), { answers: true, background: true })).toEqual(['board', 'answers', 'background']);
	const read = answer('A1');
	const unread = answer('A2', { pinned: true, read: false });
	expect(hasUnreadAnswers([read])).toBe(false);
	expect(hasUnreadAnswers([read, unread])).toBe(true);
	expect(hasUnreadAnswers([read, { ...unread, read: true }])).toBe(false);
});

test('answer search sends its query without changing the full-list subscription', async () => {
	const requests: unknown[] = [];
	const api = answerRequests({ request: (async request => {
		requests.push(request);
		return { type: 'answers.list', answers: [answer('A3')] };
	}) as Parameters<typeof answerRequests>[0]['request'] }, 'bakery');
	await api.list(undefined, true);
	expect((await api.list('  recipe archive  ')).answers.map(row => row.id)).toEqual(['A3']);
	await api.list(undefined, false);
	expect(requests).toEqual([
		{ type: 'answers.list', projectId: 'bakery', subscribe: true },
		{ type: 'answers.list', projectId: 'bakery', query: 'recipe archive' },
		{ type: 'answers.list', projectId: 'bakery', subscribe: false },
	]);
});

test('answer actions use the correct project, answer and request types', async () => {
	const requests: unknown[] = [];
	const api = answerRequests({ request: (async request => {
		requests.push(request);
		return { type: request.type, answer: answer('A3'), taskId: 'T9' };
	}) as Parameters<typeof answerRequests>[0]['request'] }, 'bakery');
	await api.update('A3', { read: true });
	await api.update('A3', { pinned: true });
	await api.update('A3', { pinned: false });
	await api.ask('A3', 'again');
	await api.ask('A3', 'follow-up', 'Which files can be removed?');
	expect(await api.turnIntoTask('A3')).toBe('T9');
	await api.delete('A3');
	expect(requests).toEqual([
		{ type: 'answers.update', projectId: 'bakery', answerId: 'A3', read: true },
		{ type: 'answers.update', projectId: 'bakery', answerId: 'A3', pinned: true },
		{ type: 'answers.update', projectId: 'bakery', answerId: 'A3', pinned: false },
		{ type: 'answers.ask', projectId: 'bakery', answerId: 'A3', requestId: 'again' },
		{ type: 'answers.ask', projectId: 'bakery', answerId: 'A3', requestId: 'follow-up', question: 'Which files can be removed?' },
		{ type: 'answers.turnIntoTask', projectId: 'bakery', answerId: 'A3' },
		{ type: 'answers.delete', projectId: 'bakery', answerId: 'A3' },
	]);
});

test('the chat chip only attaches once to a filed reply from its own coordinator, including earlier replies', () => {
	const row = answer('A3', { entryId: 12, exchanges: [{ ...answer('A3'), entryId: 11 }] });
	const reply = (id: number): EntryRecord => ({ id, conversationId: 1, kind: 'pi.assistant',
		model: [{ role: 'assistant', content: [{ type: 'text', text: 'First paragraph' }, { type: 'text', text: 'Second paragraph' }] }] });
	const entries = [reply(10), reply(11), reply(12)];
	const chips = (answerReplies?: ReadonlyMap<number, string>) => buildTranscript(entries, undefined, { answerReplies })
		.flatMap(item => item.kind === 'turn' ? item.parts : []).filter(part => part.type === 'text' && part.answerId);
	expect(chips(answersByReply([row], 'main'))).toHaveLength(2);
	expect(chips(answersByReply([row], 'other'))).toHaveLength(0);
	expect(chips()).toHaveLength(0);
});

test('asked-again inputs show only the owner question, not the instruction sent to the model', () => {
	const question = 'Which previews can be removed?';
	const entries: EntryRecord[] = [{ id: 1, conversationId: 1, kind: 'pi.user', data: { answerId: 'A3', ownerQuestion: question },
		model: [{ role: 'user', content: `[answer A3] File the reply as A3.\n\n${question}` }] }];
	expect(buildTranscript(entries, undefined)).toMatchObject([{ kind: 'user', text: question }]);
});

test('pop-up and inbox reply links target the answer instead of the chat, but legacy replies stay anchored', () => {
	const reply = { backendKey: 'demo', projectId: 'bakery', workerId: null, scheduleId: null, kind: 'reply' as const,
		coordinatorId: 'editor', entryId: 23, taskId: 'T1' };
	const href = notificationUrl({ ...reply, answerId: 'A3' });
	expect(href).toBe('/b/demo/projects/bakery/threads/editor?answer=A3&notice=chat');
	expect(answerFromUrl(new URL(href, 'https://example.test'))).toBe('A3');
	const legacyHref = '/b/demo/projects/bakery/threads/editor?task=T1&notice=chat#entry-23';
	expect(notificationUrl(reply)).toBe(legacyHref);
	expect(notificationUrl({ ...reply, kind: 'worker_report', answerId: 'A3' })).toBe(legacyHref);
	expect(notificationUrl({ ...reply, answerId: '../x' })).toBe(legacyHref);
});


test('renders task questions, working and failed errands, and the closed request copy action', async () => {
	const vite = await createServer({ root: import.meta.dir + '/..', server: { middlewareMode: true }, logLevel: 'error' });
	try {
		const { default: AnswerListRow } = await vite.ssrLoadModule('/src/lib/components/answers/AnswerListRow.svelte');
		const { default: CopyToAnswers } = await vite.ssrLoadModule('/src/lib/components/answers/CopyToAnswers.svelte');
		const { render } = await vite.ssrLoadModule('svelte/server');
		const at = '2026-11-11T10:00:00Z';
		const rows = [
			{ ...answer('A1', { at }), title: 'Refresh the menu preview', working: { workerId: 'menu-preview', status: 'running', elapsedMinutes: 2 } },
			{ ...answer('A2', { at }), title: 'Sync the print queue', working: { workerId: 'print-queue', status: 'failed', elapsedMinutes: 1 } },
			taskQuestionRow({ taskId: 'T1', feedbackId: 'F5', at, question: 'Can I print the old recipe cards?', note: 'Choose Print from the recipe.' }),
		];
		const html = rows.map(row => render(AnswerListRow, { props: {
			row, tasks: [], pathname: '/project', taskHref: (id: string) => `/project?task=${id}`,
			now: Date.parse(at) + 120_000, onnavigate() {}, onleave() {},
		} }).body).join('');
		expect(html).toContain('Can I print the old recipe cards?');
		expect(html).toContain('Choose Print from the recipe.');
		expect(html.match(/href="\/project\?task=T1"/g)).toHaveLength(2);
		expect(html).toContain('Working · menu-preview · 2 min');
		expect(html).toContain('data-task-mascot-slot="working"');
		expect(html).toContain('Worker failed · print-queue');
		const copy = (status: string, parent: string | null = null, supported = true) => render(CopyToAnswers, {
			props: { task: { id: 'T1', status, parent }, supported, copy: async () => 'A3' },
		}).body;
		for (const status of ['done', 'dropped']) expect(copy(status)).toContain('Copy to Answers');
		for (const html of [copy('review'), copy('done', 'T2'), copy('done', null, false)]) expect(html).not.toContain('Copy to Answers');
	} finally { await vite.close(); }
}, 20_000);

test('copies a closed task through the Answers API', async () => {
	const api = answerRequests({ request: (async request => {
		expect(request).toEqual({ type: 'answers.copyFromTask', projectId: 'bakery', taskId: 'T1' });
		return { type: 'answers.copyFromTask', answerId: 'A9' };
	}) as Parameters<typeof answerRequests>[0]['request'] }, 'bakery');
	expect(await api.copyFromTask('T1')).toBe('A9');
});


test('inbox, day and task grouping keep pinned answers first and show each row exactly once', () => {
	const rows = [answer('A1', { pinned: true, read: false }), answer('A2', { working: { workerId: 'printer' }, read: false }),
		answer('A3', { at: day(20, 13), read: false, related: ['T2'] }), answer('A4', { at: day(19, 12), read: false }),
		answer('A5', { at: day(20, 10), taskId: 'T2' }),
		taskQuestionRow({ taskId: 'T2', feedbackId: 'F1', question: '```\nError\n```\nCan this work?', title: 'Can this work?', at: day(20, 9) }),
		taskQuestionRow({ taskId: 'T3', feedbackId: 'F1', question: 'Why?', at: day(19, 3) })];
	const by = (grouping: 'inbox' | 'day' | 'task') => groupAnswers(rows, now, grouping).map(group => [group.label, group.answers.map(row => row.id)]);
	expect(by('inbox')).toEqual([['Pinned', ['A1']], ['Working', ['A2']], ['Unread', ['A3', 'A4']], ['Today', ['A5', 'T2:F1']], ['Yesterday', ['T3:F1']]]);
	expect(by('day')).toEqual([['Pinned', ['A1']], ['Today', ['A3', 'A5', 'T2:F1', 'A2']], ['Yesterday', ['A4', 'T3:F1']]]);
	expect(by('task')).toEqual([['Pinned', ['A1']], ['T2', ['A3', 'A5', 'T2:F1']], ['T3', ['T3:F1']], ['No task', ['A2', 'A4']]]);
	expect(rows[5]?.title).toBe('Can this work?');
	expect(rows[6]?.title).toBe('Why?');
});

test('bulk read uses only displayed unread answer IDs, and Undo reuses exactly the returned IDs', async () => {
	const tasks = [{ id: 'T2', coordinatorId: 'kitchen' }] as BoardTask[];
	const rows = [answer('A1', { read: false, pinned: true }), answer('A2', { read: false }), answer('A3', { coordinatorId: 'kitchen', read: false }),
		answer('A4'), answer('A5', { read: false, working: { workerId: 'printer' } }),
		taskQuestionRow({ taskId: 'T2', feedbackId: 'F1', question: 'Where is the archive?', at: day(20, 8) })];
	// A search excludes A2. Scope excludes the Kitchen answer and task question; neither working nor read rows count.
	const searched = rows.filter(row => row.id !== 'A2');
	const visible = scopedAnswerRows(searched, tasks, 'main');
	expect(visible.map(row => row.id)).toEqual(['A1', 'A4', 'A5']);
	expect(visibleUnreadAnswerIds(visible)).toEqual(['A1']);
	expect(scopedAnswerRows(rows, tasks, 'kitchen').map(row => row.id)).toEqual(['A3', 'T2:F1']);
	// A missing task's coordinator is unknown, so do not misattribute its question to General.
	expect(scopedAnswerRows(rows, [], 'main').map(row => row.id)).not.toContain('T2:F1');
	expect(scopedAnswerRows(rows, [], undefined).map(row => row.id)).toContain('T2:F1');
	const calls: unknown[] = [];
	const api = answerRequests({ request: (async request => {
		calls.push(request);
		return { type: 'answers.setRead', answerIds: ['A1'] };
	}) as Parameters<typeof answerRequests>[0]['request'] }, 'bakery');
	const acknowledged = await markVisibleAnswersRead(visible, api.setRead);
	// The current list and coordinator can change while the toast is still visible.
	rows.push(answer('A6', { read: false }));
	await undoMarkedAnswers(acknowledged, api.setRead);
	await markVisibleAnswersRead([answer('A4')], api.setRead);
	expect(calls).toEqual([
		{ type: 'answers.setRead', projectId: 'bakery', answerIds: ['A1'], read: true },
		{ type: 'answers.setRead', projectId: 'bakery', answerIds: ['A1'], read: false },
	]);
	expect(answersBulkReadSupported(['answers'])).toBe(false);
	expect(answersBulkReadSupported(['answers-bulk-read'])).toBe(false);
	expect(answersBulkReadSupported(['answers', 'answers-bulk-read'])).toBe(true);
});

test('Undo honors a partial acknowledgement when an answer was deleted before bulk read', async () => {
	const requested = [answer('A1', { read: false }), answer('A2', { read: false })];
	const calls: unknown[] = [];
	const setRead = async (ids: readonly string[], read: boolean) => { calls.push({ ids, read }); return ['A2']; };
	await undoMarkedAnswers(await markVisibleAnswersRead(requested, setRead), setRead);
	expect(calls).toEqual([{ ids: ['A1', 'A2'], read: true }, { ids: ['A2'], read: false }]);
});

test('task chips distinguish converted answers and copied reports', () => {
	expect(answerTaskPrefix(answer('A1', { taskId: 'T2', questionEntryId: 11 }), 'T2')).toBe('Now');
	expect(answerTaskPrefix(answer('A1', { taskId: 'T2' }), 'T2')).toBe('From');
	expect(answerTaskPrefix(answer('A1', { related: ['T2'] }), 'T2')).toBeUndefined();
});

test('the asked question shows only when it says more than the title', () => {
	expect(answerAskedQuestion(answer('A1', { title: 'How much room is left?', question: '  How much   room is left? ' }))).toBeUndefined();
	expect(answerAskedQuestion(answer('A1', { title: 'Recipe archive', question: 'How much room is left?' }))).toBe('How much room is left?');
	expect(answerAskedQuestion(answer('A1', { title: 'Recipe archive', question: '   ' }))).toBeUndefined();
});

test('a long task title shortens but the state stays whole, in the chip and in the page row', async () => {
	const vite = await createServer({ root: import.meta.dir + '/..', server: { middlewareMode: true }, logLevel: 'error' });
	try {
		const { default: AnswerTaskChip } = await vite.ssrLoadModule('/src/lib/components/answers/AnswerTaskChip.svelte');
		const { default: AnswerTaskRow } = await vite.ssrLoadModule('/src/lib/components/answers/AnswerTaskRow.svelte');
		const { render } = await vite.ssrLoadModule('svelte/server');
		const task = { id: 'T2', title: 'Move the print previews and the oldest recipe photos to the shared cold storage drive before the next release', status: 'in_progress' } as BoardTask;
		const props = { id: 'T2', task, href: '/project?task=T2', prefix: 'Now', onclick() {} };
		const chip = render(AnswerTaskChip, { props: { ...props, showTitle: true } }).body;
		expect(chip).toContain('min-w-0 truncate');
		expect(chip).toMatch(/<span class="shrink-0">[^<]*· [^<]+<\/span>/);
		const row = render(AnswerTaskRow, { props }).body;
		expect(row).toMatch(/class="truncate[^"]*">Move the print previews/);
		expect(row).toMatch(/whitespace-nowrap[^>]*>Now <span class="font-mono[^"]*">T2<\/span> · Working/);
	} finally { await vite.close(); }
});
