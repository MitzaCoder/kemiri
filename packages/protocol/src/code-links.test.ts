import { expect, test } from 'bun:test';
import { fileReferences, formatCodeReference, parseCodeHref, parseCodeReference } from './code-links.ts';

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
test('artifact links decode a relative path and never accept other schemes or project IDs', () => {
	expect(parseCodeHref('kemiri:code/docs/recipe%20notes.md?at=deadbeef#L2-L5')).toEqual({ path: 'docs/recipe notes.md', line: 2, endLine: 5, commit: 'deadbeef' });
	for (const href of ['kemiri:code/%2e%2e/src/a.ts#L1', 'kemiri:code/C%3A/a.ts#L1', 'kemiri:code/src/.git/config#L1', 'kemiri:code/src/a.ts?project=other#L1', 'kemiri:code/src/a.ts#L3-L1', 'kemiri:code/%zz#L1', 'https://example.test/src/a.ts#L1']) expect(parseCodeHref(href)).toBeUndefined();
});
