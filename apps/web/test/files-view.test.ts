import { expect, test } from 'bun:test';
import { fileFromUrl, fileReferences, pathInCheckout, PROJECT_ROOT, withFile } from '../src/lib/code/file-location.js';
import { fileReadState, fileRootChoices, folderKey, searchCursor, treeRows, fileAncestorFolders, fileTreeVisibility, fileTreeNote, revealFileAncestors, scrollTreeRowIntoView, type FileListing } from '../src/lib/code/files-view.js';
import { anchorCodeLines, codeLineDocument, codeReviewKey, formatCodeReview, type CodeReviewSource } from '../src/lib/code/code-review.js';

const metadata = { size: 12, modifiedAt: '2026-01-01T00:00:00Z' };
const worker = { kind: 'worker', workerId: 'bread-baker' } as const;
test('file links retain task context and support named roots and a line', () => {
	const url = new URL('https://bakery.example.test/project?task=T4');
	const file = { root: worker, path: 'docs/cake recipe.md', line: 17 };
	expect(fileFromUrl(new URL(withFile(url, file), url))).toEqual(file);
	expect(fileFromUrl(new URL('?file=&root=project', url))).toEqual({ root: PROJECT_ROOT, path: '', line: undefined });
	expect(fileFromUrl(new URL('?file=../bread', url))).toBeUndefined();
	expect(fileFromUrl(new URL('?file=src/bread&root=worker:../bread', url))).toBeUndefined();
	expect(withFile(new URL(withFile(url, file), url))).toBe('/project?task=T4');
});
test('path references exclude URLs, traversal and absolute paths', () => {
	expect(fileReferences('Try (src/oven.ts:8) and `README.md:3`. https://bakery.example.test/x:4 ../missing.txt:2').map(reference => [reference.path, reference.line])).toEqual([['src/oven.ts', 8], ['README.md', 3]]);
	expect(pathInCheckout('/checkout/src/oven.ts', '/checkout')).toBe('src/oven.ts');
	expect(pathInCheckout('/checkout-other/src/oven.ts', '/checkout')).toBeUndefined();
});
test('tree flattens opened folders only and separates hidden and checkout caches', () => {
	const root: FileListing = { entries: [{ name: 'src', kind: 'dir', ...metadata }], truncated: false };
	const child: FileListing = { entries: [{ name: 'oven.ts', kind: 'file', ...metadata }], truncated: true };
	const requested: string[] = [];
	const listing = (path: string) => { requested.push(path); return path ? child : root; };
	expect(treeRows('', listing, new Set()).map(row => row.path)).toEqual(['src']);
	expect(requested).toEqual(['']);
	expect(treeRows('', listing, new Set(['src'])).map(row => [row.path, row.depth])).toEqual([['src', 1], ['src/oven.ts', 2]]);
	expect(child.truncated).toBe(true);
	expect(folderKey(worker, 'src', false)).not.toBe(folderKey(worker, 'src', true));
	expect(folderKey(worker, 'src', false)).not.toBe(folderKey(PROJECT_ROOT, 'src', false));
});
test('opening a deep file requests only its ancestors in parallel and preserves manually opened folders', async () => {
	const requested: string[] = [];
	const pending: (() => void)[] = [];
	let expanded = new Set(['docs']);
	const reveal = revealFileAncestors('src/services/storage/cache.ts', path => {
		requested.push(path);
		return new Promise<void>(resolve => pending.push(resolve));
	}, new AbortController().signal, folders => { expanded = new Set([...expanded, ...folders]); });
	expect(requested).toEqual(fileAncestorFolders('src/services/storage/cache.ts'));
	expect(new Set(requested)).toEqual(new Set(['', 'src', 'src/services', 'src/services/storage']));
	expanded.add('examples'); // opened while the file's ancestors are loading
	pending.forEach(resolve => resolve());
	await reveal;
	expect(expanded).toEqual(new Set(['docs', 'examples', 'src', 'src/services', 'src/services/storage']));
});
test('an obsolete reveal cannot expand the old file after another opens', async () => {
	const old = new AbortController();
	let finish!: () => void;
	const pending = new Promise<void>(resolve => { finish = resolve; });
	const expanded: string[][] = [];
	const first = revealFileAncestors('old/deep/file.ts', () => pending, old.signal, folders => expanded.push([...folders]));
	old.abort();
	await revealFileAncestors('new/file.ts', async () => {}, new AbortController().signal, folders => expanded.push([...folders]));
	finish(); await first;
	expect(expanded).toEqual([['new']]);
});
test('hidden or absent entries are distinct from incomplete listings', () => {
	const root: FileListing = { entries: [{ name: 'src', kind: 'dir', ...metadata }], truncated: false };
	const child: FileListing = { entries: [], truncated: false };
	const visibility = fileTreeVisibility('src/.hidden', path => path ? child : root);
	expect(visibility).toBe('absent');
	expect(fileTreeNote(visibility, true, false, false)).toBe('Hidden file, shown because it was opened');
	expect(fileTreeNote('unknown', true, false, false)).toBe('');
	expect(fileTreeNote('visible', false, true, false)).toBe('Opened file is not in this folder listing.');
	expect(fileTreeVisibility('src/.hidden', path => path ? { ...child, truncated: true } : root)).toBe('unknown');
	expect(fileTreeVisibility('src/.hidden', path => path ? undefined : root)).toBe('unknown');
	expect(fileTreeVisibility('src/.hidden', path => path ? { ...child, entries: [{name: '.hidden', kind: 'file', ...metadata}] } : root)).toBe('visible');
});
test('revealing a row only scrolls the tree when needed and does not focus it', () => {
	const rail = { scrollTop: 50, clientTop: 0, clientHeight: 100, getBoundingClientRect: () => ({ top: 10 }) } as unknown as HTMLElement;
	const row = (top: number, bottom: number) => ({ getBoundingClientRect: () => ({ top, bottom }), focus: () => { throw Error('must not steal focus'); } }) as unknown as HTMLElement;
	scrollTreeRowIntoView(rail, row(20, 40)); expect(rail.scrollTop).toBe(50);
	scrollTreeRowIntoView(rail, row(100, 120)); expect(rail.scrollTop).toBe(60);
	scrollTreeRowIntoView(rail, row(0, 20)); expect(rail.scrollTop).toBe(50);
});
test('root picker only offers workers with a workspace and active named background roots', () => {
	const roots = fileRootChoices('Bakery', [{ id: 'bread-baker', title: 'Bake bread', workspacePath: '/fixture/bread' }, {id:'shared',title:'Shared',workspacePath:null}], [
		{id:'main',title:'Main',main:true,archived:false}, {id:'bread',title:'Bread notes',main:false,archived:false}, {id:'closed',title:'Old',main:false,archived:true}]);
	expect(roots.map(choice => choice.root)).toEqual([PROJECT_ROOT, worker, {kind:'thread',threadId:'bread'}]);
});
test('search navigation wraps and empty results have no active option', () => {
	expect([searchCursor(-1, 1, 0), searchCursor(-1, -1, 4), searchCursor(3, 1, 4), searchCursor(0, -1, 4)]).toEqual([-1, 3, 0, 3]);
});
test('read state prioritizes sensitive metadata and preserves the version hash for review', () => {
	const source: CodeReviewSource = { kind: 'file', root: 'project', path: 'oven.ts', hash: 'a'.repeat(64) };
	expect(fileReadState({ ...metadata, sensitive:true,text:'not shown',hash:source.hash })).toEqual({kind:'sensitive'});
	expect(fileReadState({...metadata,binary:true,mimeType:'image/png'})).toEqual({kind:'binary',mimeType:'image/png'});
	expect(fileReadState({...metadata,size:2000000,tooLarge:true})).toEqual({kind:'too-large',size:2000000});
	const anchor = anchorCodeLines(codeLineDocument('first\n  bake()'), source.path, 'file', 2, 2)!;
	expect(formatCodeReview(source, {overall:'',comments:[{id:'one',source,anchor,note:'Check timing.'}]})).toContain(`oven.ts@${source.hash})\n\n1. Note · oven.ts · file line 2`);
	expect(codeReviewKey('fixture','bakery',source)).toBe(codeReviewKey('fixture','bakery',{...source,hash:'b'.repeat(64)}));
});

test('workspace and immutable revision links have distinct stable roots', () => {
 const url = new URL('https://example.invalid/project?task=T4');
 const roots = [{kind:'workspace',workspaceId:'job/baker'}, {kind:'revision',commit:'a'.repeat(40)}] as const;
 for (const root of roots) {
  const file = {root, path:'src/oven.ts', line:7};
  expect(fileFromUrl(new URL(withFile(url,file),url))).toEqual(file);
 }
 expect(folderKey(roots[0], '', false)).not.toBe(folderKey(roots[1], '', false));
 expect(fileFromUrl(new URL('?file=&root=workspace:../baker',url))).toBeUndefined();
 expect(fileFromUrl(new URL('?file=&root=revision:main',url))).toBeUndefined();
});

test('range and commit references survive URL round trips; invalid ranges do not open a file', () => {
 const url = new URL('https://example.test/project?task=T4');
 const file = {root: PROJECT_ROOT, path:'src/oven:timer.ts', line:7, endLine:11, commit:'deadbeef'};
 const href = withFile(url, file);
 expect(href).toContain('line=7-11');
 expect(fileFromUrl(new URL(href,url))).toEqual(file);
 expect(withFile(new URL(href,url))).toBe('/project?task=T4');
 for (const range of ['0','3-1','1-0','1-','1-1000000000']) expect(fileFromUrl(new URL(`?file=src/oven.ts&line=${range}`,url))).toBeUndefined();
});
