const BREAK_AFTER = new Set(',/?&=:;_');
const INLINE_COPY_MIN_CHARACTERS = 40;
const SHORT_CODE_MAX_LINES = 3;
const FOLD_AFTER_ROWS = 6;
export const FOLDED_CODE_ROWS = 4;

/** Offsets between UTF-16 code units, including boundaries between syntax-highlighted spans. */
export function valueBreakOffsets(text: string): number[] {
	const offsets: number[] = [];
	for (let offset = 0; offset <= text.length; offset += 1) {
		if (text[offset] === '.' || BREAK_AFTER.has(text[offset - 1] ?? '')) offsets.push(offset);
	}
	return offsets;
}

type CommaSeparatedRange = { start: number; end: number; grouped: boolean };

/** Prefer wrapping compact comma lists between entries before trying breaks within an entry. */
export function commaSeparatedRanges(text: string): CommaSeparatedRange[] {
	const ranges: CommaSeparatedRange[] = [];
	let cursor = 0;
	for (const match of text.matchAll(/\S+/g)) {
		const comma = match[0].indexOf(',');
		if (comma < 0 || comma === match[0].length - 1) continue;
		const end = match.index + match[0].length;
		if (cursor < match.index) ranges.push({ start: cursor, end: match.index, grouped: false });
		let start = match.index;
		for (let offset = start; offset < end; offset += 1) {
			if (text[offset] === ',') {
				ranges.push({ start, end: offset + 1, grouped: true });
				start = offset + 1;
			}
		}
		if (start < end) ranges.push({ start, end, grouped: true });
		cursor = end;
	}
	if (cursor < text.length || !ranges.length) ranges.push({ start: cursor, end: text.length, grouped: false });
	return ranges;
}

export function valueCharacterCount(text: string): number {
	let count = 0;
	for (const _ of text) count += 1;
	return count;
}

export function inlineCodeHasCopy(text: string): boolean {
	return valueCharacterCount(text) >= INLINE_COPY_MIN_CHARACTERS;
}

export function shortCodeWraps(text: string): boolean {
	return text.split(/\r\n|\n|\r/, SHORT_CODE_MAX_LINES + 1).length <= SHORT_CODE_MAX_LINES;
}

export function codeExceedsFoldRows(height: number, rowHeight: number): boolean {
	return rowHeight > 0 && Math.round(height / rowHeight) > FOLD_AFTER_ROWS;
}
