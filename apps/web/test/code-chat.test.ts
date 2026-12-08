import { expect, test } from 'bun:test';
import type { BoardTask } from '@kemiri/protocol';
import { chatShortcut, codeChatRecipient, codeChatStatus, codeTaskId, codeViewOpen, dockWidth } from '../src/lib/code/code-chat.js';

const url = (query: string) => new URL(`https://example.test/project?${query}`);
const features = ['project-files', 'project-changes', 'project-changes-working', 'task-code-review', 'task-change-sets', 'task-review-files', 'pull-diffs'];

test('code view uses the existing URL sources and capabilities', () => {
	for (const query of ['file=', 'file=source.ts', 'changes=T2', 'changes=working&root=worker:writer', 'changes=tasks', 'pullReview=example']) {
		expect(codeViewOpen(url(query), features)).toBe(true);
		expect(codeViewOpen(url(query), [])).toBe(false);
	}
	expect(codeViewOpen(url('task=T1'), features)).toBe(false);
	expect(codeViewOpen(url('file=../source.ts'), features)).toBe(false);
});

test('task changes choose their coordinator over the route chat and attach the selected part', () => {
	const tasks = [{ id: 'T1' }, { id: 'T2', coordinatorId: 'billing' }] as BoardTask[];
	expect(codeTaskId(url('task=T1&changes=T2'))).toBe('T2');
	expect(codeTaskId(url('task=T1&file=source.ts'))).toBe('T1');
	expect(codeTaskId(url('file=source.ts'))).toBeUndefined();
	expect(codeChatRecipient('T2', tasks, 'main')).toBe('billing');
	expect(codeChatRecipient('T1', tasks, 'billing')).toBe('main');
	expect(codeChatRecipient(undefined, tasks, 'background')).toBe('background');
});

test('peek and pill choose a single indication, prioritizing attention and failure', () => {
	const reply = { reply: 'The answer.\nSecond line.', unread: true };
	expect(codeChatStatus({ ...reply, needsYou: true, error: true, busy: true })).toBe('Needs you');
	expect(codeChatStatus({ ...reply, error: true, busy: true })).toBe('Error · open chat');
	expect(codeChatStatus({ ...reply, busy: true, tool: 'Reading source' })).toBe('Working · Reading source');
	expect(codeChatStatus(reply)).toBe('New · The answer. Second line.');
	expect(codeChatStatus({})).toBe('Chat');
});

test('dock width is bounded and Alt+M does not consume other Alt shortcuts', () => {
	expect(dockWidth(200, 1440)).toBe(320);
	expect(dockWidth(800, 1200)).toBe(480);
	expect(dockWidth(800, 1600)).toBe(560);
	const key = { code: 'KeyM', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false };
	expect(chatShortcut(key)).toBe(true);
	for (const code of ['KeyC', 'KeyJ', 'Digit1', 'BracketLeft', 'ArrowDown', 'KeyN']) expect(chatShortcut({ ...key, code })).toBe(false);
	expect(chatShortcut({ ...key, shiftKey: true })).toBe(false);
});
