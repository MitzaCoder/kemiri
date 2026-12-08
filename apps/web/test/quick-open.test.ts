import { expect, test } from 'bun:test';
import { folderAncestors, handleQuickOpenKeydown, highlightPathPart, isHiddenFilePath, isQuickOpenShortcut, loadRecentFiles, parseQuickOpenQuery, quickOpenKeyAction, recentFilesKey, rememberRecentFile, saveRecentFiles } from '../src/lib/code/quick-open.js';

test('quick open strips line and column hints, including incomplete hints', () => {
	expect(parseQuickOpenQuery(' tst:42 ')).toEqual({ query: 'tst', line: 42 });
	expect(parseQuickOpenQuery('src task:999999999')).toEqual({ query: 'src task', line: 999999999 });
	for (const query of ['tst:0', 'tst:-1', 'tst:1.5', 'tst:1000000000', ':42', 'tst:0042', 'tst:42 other']) {
		expect(parseQuickOpenQuery(query)).toEqual({ query });
	}
	expect(parseQuickOpenQuery('web/card.ts:')).toEqual({ query: 'web/card.ts' });
	for (const suffix of [':12', ':12:', ':12:5']) {
		expect(parseQuickOpenQuery('web/card.ts' + suffix)).toEqual({ query: 'web/card.ts', line: 12 });
	}
	expect(parseQuickOpenQuery('src:old/file:1:5')).toEqual({ query: 'src:old/file', line: 1 });
	expect(parseQuickOpenQuery('  ')).toEqual({ query: '' });
});

test('recents are newest-first, validated, deduplicated, bounded and scoped to backend, project and source', () => {
	const store = new Map<string, string>();
	const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } };
	const project = { kind: 'project' } as const;
	const key = recentFilesKey('example', 'project-a', project);
	const otherKeys = [recentFilesKey('other', 'project-a', project), recentFilesKey('example', 'project-b', project), recentFilesKey('example', 'project-a', { kind: 'workspace', workspaceId: 'example' }), recentFilesKey('example', 'project-a', { kind: 'revision', commit: 'a'.repeat(40) })];
	const paths = Array.from({ length: 60 }, (_, i) => `src/file-${i}.ts`);
	const remembered = rememberRecentFile(paths, 'src/file-23.ts');
	expect(remembered).toHaveLength(50);
	expect(remembered.slice(0, 2)).toEqual(['src/file-23.ts', 'src/file-0.ts']);
	expect(new Set(remembered).size).toBe(50);
	saveRecentFiles(key, remembered, storage);
	expect(loadRecentFiles(key, storage)).toEqual(remembered);
	for (const other of otherKeys) expect(loadRecentFiles(other, storage)).toEqual([]);
	storage.setItem(key, JSON.stringify(['src/good.ts', '../outside', 17, '.git/config', 'src/good.ts', '.hidden.ts']));
	expect(loadRecentFiles(key, storage)).toEqual(['src/good.ts', '.hidden.ts']);
	storage.setItem(key, 'broken');
	expect(loadRecentFiles(key, storage)).toEqual([]);
	expect(loadRecentFiles(key, { getItem() { throw Error('unavailable'); } })).toEqual([]);
	expect(isHiddenFilePath('src/.hidden/note.ts')).toBe(true);
	expect(isHiddenFilePath('src/notes.md')).toBe(false);
});

test('quick-open keyboard actions wrap, choose the selected row, and leave unrelated keys alone', () => {
	const key = { key: 'p', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, isComposing: false };
	expect(isQuickOpenShortcut(key)).toBe(true);
	expect(isQuickOpenShortcut({ ...key, ctrlKey: false, metaKey: true, key: 'P' })).toBe(true);
	for (const change of [{ ctrlKey: false }, { shiftKey: true }, { altKey: true }, { defaultPrevented: true }, { isComposing: true }, { key: 'f' }]) {
		expect(isQuickOpenShortcut({ ...key, ...change })).toBe(false);
	}
	expect(quickOpenKeyAction('ArrowDown', 0, 3)).toEqual({ kind: 'move', index: 1 });
	expect(quickOpenKeyAction('ArrowDown', 2, 3)).toEqual({ kind: 'move', index: 0 });
	expect(quickOpenKeyAction('ArrowUp', 0, 3)).toEqual({ kind: 'move', index: 2 });
	expect(quickOpenKeyAction('Enter', 2, 3)).toEqual({ kind: 'select', index: 2 });
	expect(quickOpenKeyAction('Enter', -1, 3)).toEqual({ kind: 'select', index: 0 });
	expect(quickOpenKeyAction('ArrowDown', -1, 0)).toEqual({ kind: 'move', index: -1 });
	expect(quickOpenKeyAction('Enter', -1, 0)).toBeUndefined();
	expect(quickOpenKeyAction('Escape', -1, 0)).toEqual({ kind: 'close' });
	expect(quickOpenKeyAction('Home', 1, 3)).toBeUndefined();
});

test('path highlights preserve UTF-16 ranges across the folder and basename', () => {
	const path = 'src/😀App.ts';
	const ranges = [{ start: 0, end: 1 }, { start: 4, end: 7 }];
	expect(highlightPathPart(path, ranges, 0, 3)).toEqual([{ text: 's', matched: true }, { text: 'rc', matched: false }]);
	expect(highlightPathPart(path, ranges, 4)).toEqual([{ text: '😀A', matched: true }, { text: 'pp.ts', matched: false }]);
	expect(highlightPathPart(path, [], 4)).toEqual([{ text: '😀App.ts', matched: false }]);
	expect(folderAncestors('src/lib/tasks')).toEqual(['src', 'src/lib', 'src/lib/tasks']);
});


test('the code view prevents print for both shortcuts regardless of focus and even during composition', () => {
	for (const chord of [{ ctrlKey: true, metaKey: false }, { ctrlKey: false, metaKey: true }]) {
		let prevented = 0, stopped = 0, opened = 0;
		const key = { key: 'p', ...chord, altKey: false, shiftKey: false, defaultPrevented: false, isComposing: false,
			preventDefault: () => prevented++, stopPropagation: () => stopped++ };
		handleQuickOpenKeydown(key, () => opened++);
		handleQuickOpenKeydown({ ...key, isComposing: true }, () => opened++);
		handleQuickOpenKeydown({ ...key, shiftKey: true }, () => opened++);
		expect([prevented, stopped, opened]).toEqual([2, 2, 1]);
	}
});
