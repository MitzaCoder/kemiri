import { expect, test } from 'bun:test';
import { codeLinkSuffixMatches } from '../src/lib/code/link-fallback.js';
import type { FilesFindResponse } from '@kemiri/protocol';

const response: Omit<FilesFindResponse, 'type' | 'id'> = { entries: [{ path: 'module/nested/sample.ts', kind: 'file', ranges: [] }], indexedCount: 1, matchCount: 1, truncated: false, cancelled: false, suffixMatch: true };
test('only a complete exact suffix lookup can open a missing citation automatically', () => {
	const path = 'nested/sample.ts';
	expect(codeLinkSuffixMatches(path, response)?.unique).toBe('module/nested/sample.ts');
	expect(codeLinkSuffixMatches(path, { ...response, suffixMatch: undefined })).toBeUndefined();
	expect(codeLinkSuffixMatches(path, { ...response, cancelled: true })).toBeUndefined();
	expect(codeLinkSuffixMatches(path, { ...response, truncated: true })?.unique).toBeUndefined();
	expect(codeLinkSuffixMatches(path, { ...response, entries: [] })?.paths).toEqual([]);
	const multiple = codeLinkSuffixMatches(path, { ...response, matchCount: 2, entries: [...response.entries, { path: 'other/nested/sample.ts', kind: 'file', ranges: [] }] });
	expect(multiple?.paths).toHaveLength(2);
	expect(multiple?.unique).toBeUndefined();
});
