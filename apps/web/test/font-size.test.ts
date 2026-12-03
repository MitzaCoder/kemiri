import { describe, expect, test } from 'bun:test';
import { parseFontSize, FONT_SIZES } from '../src/lib/font-size.ts';

describe('device font sizes', () => {
	for (const kind of ['code', 'terminal'] as const) {
		test(`${kind} parses whole pixel choices and preserves automatic`, () => {
			const { min, max } = FONT_SIZES[kind];
			for (const invalid of [null, 'auto', '', '13px', '13.5', 'Infinity', ' 13']) expect(parseFontSize(kind, invalid)).toBeNull();
			for (let size = min; size <= max; size++) expect(parseFontSize(kind, String(size))).toBe(size);
			expect(parseFontSize(kind, '-20')).toBe(min);
			expect(parseFontSize(kind, '999')).toBe(max);
		});
	}
});
