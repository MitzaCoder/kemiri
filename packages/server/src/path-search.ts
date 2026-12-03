import { basename } from "node:path";

export type MatchRange = { start: number; end: number };
export type PathMatch = { score: number; ranges: MatchRange[] };
export type SearchablePath = { path: string; nameStart: number; lower: string; searchStart: number };

function fold(text: string): string {
	const folded = text.toLowerCase();
	// Preserve UTF-16 offsets even when Unicode lowercasing would expand a character.
	return folded.length === text.length ? folded : text.replace(/[^]/g, letter => letter.toLowerCase().length === 1 ? letter.toLowerCase() : letter);
}
export function searchablePath(path: string, searchStart = 0): SearchablePath {
	return { path, lower: fold(path), searchStart, nameStart: path.length - basename(path).length };
}

export function pathQuery(query: string): string[] {
	return fold(query.trim()).split(/\s+/).filter(Boolean);
}

function boundary(path: string, index: number, nameStart: number): number {
	if (index === nameStart) return 10;
	const previous = path.charCodeAt(index - 1);
	const letter = path.charCodeAt(index);
	if (previous === 45 || previous === 95 || previous === 46 || previous === 32) return 8;
	if ((previous >= 97 && previous <= 122 && letter >= 65 && letter <= 90) ||
		(!(previous >= 48 && previous <= 57) && letter >= 48 && letter <= 57)) return 7;
	return 0;
}

function appendOffset(ranges: MatchRange[], offset: number): void {
	const last = ranges[ranges.length - 1];
	if (last?.end === offset) last.end++;
	else ranges.push({ start: offset, end: offset + 1 });
}

export function scorePath(entry: SearchablePath, words: readonly string[]): number | undefined {
	return evaluatePath(entry, words);
}

export function matchPath(entry: SearchablePath, words: readonly string[]): PathMatch | undefined {
	const ranges: MatchRange[] = [];
	const score = evaluatePath(entry, words, ranges);
	return score === undefined ? undefined : { score, ranges };
}

/** Ordered subsequence, preferring compact basename matches and word boundaries. Earlier words are context.
 * Try greedy matches in both directions to catch both prefixes and later camel/dash boundaries without a DP table. */
function evaluatePath(entry: SearchablePath, words: readonly string[], ranges?: MatchRange[]): number | undefined {
	if (!words.length) return 0;
	const { path, lower, nameStart, searchStart } = entry;
	const lastWord = words[words.length - 1]!;
	const lastLetter = lastWord[lastWord.length - 1]!;
	if (lower.lastIndexOf(lastLetter) < nameStart) return undefined;
	// A basename prefix is the highest-scoring alignment for a single word. Most short queries use this fast path.
	if (words.length === 1 && lower.startsWith(lastWord, nameStart)) {
		let score = 16 * lastWord.length + 20 + 10 * (lastWord.length - 1) + (nameStart + lastWord.length === lower.length ? 20 : 0);
		for (let i = 1; i < lastWord.length; i++) score += boundary(path, nameStart + i, nameStart);
		ranges?.push({ start: nameStart, end: nameStart + lastWord.length });
		return score;
	}
	// For multiple words, a final basename prefix plus preceding context has the same maximal score.
	if (words.length > 1 && lower.startsWith(lastWord, nameStart)) {
		let cursor = searchStart;
		let score = 0;
		let foundContext = true;
		for (let wordIndex = 0; wordIndex < words.length - 1; wordIndex++) {
			const word = words[wordIndex]!;
			if (word.includes("/")) { foundContext = false; break; }
			for (let i = 0; i < word.length; i++) {
				const offset = lower.indexOf(word[i]!, cursor);
				if (offset < 0 || offset >= nameStart) { foundContext = false; break; }
				if (ranges) appendOffset(ranges, offset);
				cursor = offset + 1;
				score += 6;
			}
			if (!foundContext) break;
		}
		if (foundContext) {
			score += 16 * lastWord.length + 20 + 10 * (lastWord.length - 1) + (nameStart + lastWord.length === lower.length ? 20 : 0);
			for (let i = 1; i < lastWord.length; i++) score += boundary(path, nameStart + i, nameStart);
			ranges?.push({ start: nameStart, end: nameStart + lastWord.length });
			return score;
		}
		if (ranges) ranges.length = 0;
	}
	let cursor = searchStart;
	for (const word of words) {
		for (let i = 0; i < word.length; i++) {
			cursor = lower.indexOf(word[i]!, cursor) + 1;
			if (!cursor) return undefined;
		}
	}
	let best: number | undefined;
	function consider(offsets: number[]): void {
		if (offsets.at(-1)! < nameStart) return;
		let score = 0;
		let offsetIndex = 0;
		for (const [wordIndex, word] of words.entries()) {
			let previous = -1;
			let runBonus = 0;
			const explicitSegments = word.includes("/");
			const wordStart = offsets[offsetIndex];
			for (let i = 0; i < word.length; i++) {
				const index = offsets[offsetIndex++]!;
				// A slash means the next segment, not any later folder in the path.
				if (explicitSegments && previous >= 0) {
					const slash = lower.indexOf("/", previous + 1);
					if (slash >= 0 && slash < index) return;
				}
				if (index >= nameStart && wordIndex === words.length - 1) {
					const bonus = boundary(path, index, nameStart);
					score += 16 + bonus * (i === 0 ? 2 : 1);
					if (previous >= 0 && index === previous + 1) score += 5 + runBonus;
					else {
						if (previous >= 0) score -= 3 + index - previous - 1;
						runBonus = Math.floor(bonus / 2);
					}
				} else {
					score += 6;
					runBonus = 0;
				}
				previous = index;
			}
			if (wordStart === nameStart && word === lower.slice(nameStart)) score += 20;
		}
		if (best !== undefined && best >= score) return;
		if (ranges) {
			ranges.length = 0;
			for (const offset of offsets) appendOffset(ranges, offset);
		}
		best = score;
	}
	const letters = words.join("");
	for (let start = lower.indexOf(letters[0]!, searchStart); start >= 0; start = lower.indexOf(letters[0]!, start + 1)) {
		const offsets = [start];
		for (let i = 1; i < letters.length; i++) {
			const next = lower.indexOf(letters[i]!, Math.max(offsets[i - 1]! + 1, i === letters.length - 1 ? nameStart : searchStart));
			if (next < 0) break;
			offsets.push(next);
		}
		if (offsets.length === letters.length) consider(offsets);
	}
	for (let end = lower.lastIndexOf(lastLetter); end >= nameStart; end = lower.lastIndexOf(lastLetter, end - 1)) {
		const offsets = [end];
		for (let i = letters.length - 2; i >= 0; i--) {
			const previous = offsets[offsets.length - 1]!;
			if (previous <= searchStart) break;
			const index = lower.lastIndexOf(letters[i]!, previous - 1);
			if (index < searchStart) break;
			offsets.push(index);
		}
		if (offsets.length === letters.length) consider(offsets.reverse());
		if (end === 0) break;
	}
	return best;
}
