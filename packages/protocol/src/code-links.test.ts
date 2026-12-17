import { expect, test } from 'bun:test';
import { fileReferences, formatCodeReference, parseCodeHref, parseCodeReference, parseInlineCodeReference } from './code-links.ts';

test('code references use inclusive one-based lines and optional Git IDs', () => {
	for (const text of ['src/oven.ts:8', 'src/oven.ts:8-12', 'src/oven.ts:8-12@deadbeef', 'src/oven:timer.ts:5-5', 'docs/recipe notes.md:2']) {
		const reference = parseCodeReference(text);
		expect(reference).toBeDefined();
		expect(formatCodeReference(reference!)).toBe(text);
	}
	expect(parseCodeReference('src/oven.ts:1-2@ABCDEF')).toEqual({ path: 'src/oven.ts', line: 1, endLine: 2, commit: 'abcdef' });
});
test('invalid lines, roots and commit expressions do not produce links', () => {
	for (const text of ['src/a.ts:0', 'src/a.ts:2-1', 'src/a.ts:1-0', 'src/a.ts:1000000000', 'src/a.ts:1@main', 'src/a.ts:1@abc', 'src/a.ts:1@abcd~1', 'C:/src/a.ts:1', 'C:src/a.ts:1', 'C:\\src\\a.ts:1', '/src/a.ts:1', '../src/a.ts:1', 'src/.git/config:1', 'src/.jj/repo:1', 'https://example.test/a.ts:1']) {
		expect(parseCodeReference(text)).toBeUndefined();
		expect(fileReferences(text)).toEqual([]);
	}
});
test('prose recognition preserves offsets, labels and punctuation', () => {
	const text = 'Read `src/oven:timer.ts:8-12@deadbeef`, then (README.md:2).';
	const references = fileReferences(text);
	expect(references.map(ref => text.slice(ref.offset, ref.offset + ref.label.length))).toEqual(['src/oven:timer.ts:8-12@deadbeef', 'README.md:2']);
	expect(references[0]).toMatchObject({ path: 'src/oven:timer.ts', line: 8, endLine: 12, commit: 'deadbeef' });
});
test('addresses, hosts and versions are not code references, and a trailing column is dropped', () => {
	for (const text of ['127.0.0.1:5173', 'example.com:443', 'localhost:3000', 'v0.1.0-pilot.8:3', '1.4.4:2', '12:30', 'Tag v1.2.3:4 and host.test:8080.']) {
		expect(fileReferences(text)).toEqual([]);
		expect(parseInlineCodeReference(text)).toBeUndefined();
	}
	expect(parseCodeReference('src/foo.ts:10:5')).toEqual({ path: 'src/foo.ts', line: 10 });
	expect(parseCodeReference('src/foo.ts:10-12:5@deadbeef')).toEqual({ path: 'src/foo.ts', line: 10, endLine: 12, commit: 'deadbeef' });
	const text = 'at src/foo.ts:10:5, (README.md:2:1) and Makefile:3';
	expect(fileReferences(text).map(ref => ({ label: ref.label, path: ref.path, line: ref.line }))).toEqual([
		{ label: 'src/foo.ts:10:5', path: 'src/foo.ts', line: 10 }, { label: 'README.md:2:1', path: 'README.md', line: 2 },
	]);
	expect(parseInlineCodeReference('src/foo.ts:10:5')).toMatchObject({ path: 'src/foo.ts', line: 10 });
	expect(parseInlineCodeReference('bin/kemiri:3')).toMatchObject({ path: 'bin/kemiri', line: 3 });
});
test('artifact links decode a relative path and never accept other schemes or project IDs', () => {
	expect(parseCodeHref('kemiri:code/docs/recipe%20notes.md?at=deadbeef#L2-L5')).toEqual({ path: 'docs/recipe notes.md', line: 2, endLine: 5, commit: 'deadbeef' });
	for (const href of ['kemiri:code/%2e%2e/src/a.ts#L1', 'kemiri:code/C%3A/a.ts#L1', 'kemiri:code/src/.git/config#L1', 'kemiri:code/src/a.ts?project=other#L1', 'kemiri:code/src/a.ts#L3-L1', 'kemiri:code/%zz#L1', 'https://example.test/src/a.ts#L1']) expect(parseCodeHref(href)).toBeUndefined();
});

import { codeContextError, formatCodeContext, withCodeContext } from './code-links.ts';
test('pins the exact explicit code context before the question without reading files', () => {
 const anchors = [{path:'src/example.ts',source:{kind:'project' as const},side:'file' as const,startLine:2,endLine:3,quotedText:'one\ntwo'}, {path:'src/other.ts',source:{kind:'revision' as const,commit:'a'.repeat(40)}}];
 const block = '[code 1] src/example.ts:2-3 · file\nsource: project folder · uncommitted edits included\n> one\n> two\n\n[code 2] src/other.ts · whole file\nsource: revision ' + 'a'.repeat(40);
 expect(formatCodeContext(anchors)).toBe(block);
 expect(withCodeContext('Why?',anchors)).toBe(block+'\n\nWhy?');
 expect(codeContextError(anchors)).toBeUndefined();
 expect(codeContextError([{...anchors[0]!,path:'../outside.ts'}])).toBeDefined();
 expect(codeContextError([{...anchors[0]!,endLine:4}])).toBeDefined();
 expect(codeContextError([{path:'secret.ts',source:{kind:'project'},quotedText:'not a reference'}])).toBeDefined();
});

test('task comparison context names exact version hashes, not a mutable task alone', () => {
 const versions = {before:'a'.repeat(40),after:'b'.repeat(40)};
 const anchor = {path:'src/example.ts',source:{kind:'part' as const,taskId:'T1',partId:'T2',versions}};
 expect(formatCodeContext([anchor])).toContain(`task "T1" · part "T2" · versions ${versions.before} → ${versions.after}`);
 expect(codeContextError([anchor])).toBeUndefined();
 expect(codeContextError([{...anchor,source:{...anchor.source,commitHash:versions.after}}])).toBeDefined();
});
