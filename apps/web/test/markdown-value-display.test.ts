import { expect, test } from 'bun:test';
import { effectiveWrap } from '../src/lib/code-wrap.js';
import { plainValueParts } from '../src/lib/markdown/value-breaks.js';
import { codeExceedsFoldRows, FOLDED_CODE_ROWS, inlineCodeHasCopy, shortCodeWraps, valueBreakOffsets, valueCharacterCount } from '../src/lib/markdown/value-display.js';

test('marks breaks after the value separators and before dots without modifying text', () => {
	const value = 'a,b/c?d&e=f:g;h_i.j';
	const offsets = valueBreakOffsets(value);
	expect(offsets.map(offset => value.slice(offset - 1, offset + 1))).toEqual([',b', '/c', '?d', '&e', '=f', ':g', ';h', '_i', 'i.']);
	expect(valueBreakOffsets('example')).toEqual([]);
	expect(valueBreakOffsets('a,.b')).toEqual([2]);
	const source = '  LIST="mirror-01.example.com,mirror-02.example.com"\r\n\tvalue=<&🧪>  \n';
	const entries = plainValueParts(source, true);
	expect(entries.filter(entry => entry.grouped).map(entry => entry.parts.join(''))).toEqual([
		'LIST="mirror-01.example.com,', 'mirror-02.example.com"',
	]);
	expect(entries.flatMap(entry => entry.parts).join('')).toBe(source);
});

test('wraps short fences by default but never overrides the saved preference', () => {
	expect(shortCodeWraps('command')).toBe(true);
	expect(shortCodeWraps('a\r\nb\nc')).toBe(true);
	expect(shortCodeWraps('a\nb\nc\nd')).toBe(false);
	expect(effectiveWrap('scroll', shortCodeWraps('command'))).toBe(false);
	expect(effectiveWrap('wrap', shortCodeWraps('a\nb\nc\nd'))).toBe(true);
});

test('shows inline Copy at 40 characters and folds seven visual rows to four', () => {
	expect(inlineCodeHasCopy('a'.repeat(39))).toBe(false);
	expect(inlineCodeHasCopy('a'.repeat(39) + '🧪')).toBe(true);
	expect(valueCharacterCount('🧪a')).toBe(2);
	expect(codeExceedsFoldRows(6 * 21.45 + 0.02, 21.45)).toBe(false);
	expect(codeExceedsFoldRows(7 * 21.45 - 0.02, 21.45)).toBe(true);
	expect(FOLDED_CODE_ROWS).toBe(4);
});
