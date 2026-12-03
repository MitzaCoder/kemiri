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
	const previous = path[index - 1] ?? "";
	const letter = path[index] ?? "";
	if ("-_. ".includes(previous)) return 8;
	if ((/[a-z]/.test(previous) && /[A-Z]/.test(letter)) || (!/\d/.test(previous) && /\d/.test(letter))) return 7;
	return 0;
}

/** Ordered subsequence, preferring compact basename matches and word boundaries. Earlier words are context.
 * Try greedy matches in both directions to catch both prefixes and later camel/dash boundaries without a DP table. */
export function matchPath(entry: SearchablePath, words: readonly string[]): PathMatch | undefined {
	if (!words.length) return { score: 0, ranges: [] };
	const { path, lower, nameStart, searchStart } = entry;
	const lastWord = words[words.length - 1]!;
	const lastLetter = lastWord[lastWord.length - 1]!;
	if (lower.lastIndexOf(lastLetter) < nameStart) return undefined;
	// A basename prefix is the highest-scoring alignment for a single word. Most short queries use this fast path.
	if (words.length === 1 && lower.startsWith(lastWord, nameStart)) {
		let score = 16 * lastWord.length + 20 + 10 * (lastWord.length - 1) + (nameStart + lastWord.length === lower.length ? 20 : 0);
		for (let i = 1; i < lastWord.length; i++) score += boundary(path, nameStart + i, nameStart);
		return { score, ranges: [{ start: nameStart, end: nameStart + lastWord.length }] };
	}
	// For multiple words, a final basename prefix plus preceding context has the same maximal score.
	if (words.length > 1 && lower.startsWith(lastWord, nameStart)) {
		let cursor = searchStart;
		const ranges: MatchRange[] = [];
		let score = 0;
		let foundContext = true;
		for (const word of words.slice(0, -1)) {
			if (word.includes("/")) { foundContext = false; break; }
			for (let i = 0; i < word.length; i++) {
				const offset = lower.indexOf(word[i]!, cursor);
				if (offset < 0 || offset >= nameStart) { foundContext = false; break; }
				const last = ranges.at(-1);
				if (last?.end === offset) last.end++;
				else ranges.push({ start: offset, end: offset + 1 });
				cursor = offset + 1;
				score += 6;
			}
			if (!foundContext) break;
		}
		if (foundContext) {
			score += 16 * lastWord.length + 20 + 10 * (lastWord.length - 1) + (nameStart + lastWord.length === lower.length ? 20 : 0);
			for (let i = 1; i < lastWord.length; i++) score += boundary(path, nameStart + i, nameStart);
			ranges.push({ start: nameStart, end: nameStart + lastWord.length });
			return { score, ranges };
		}
	}
	let cursor = searchStart;
	for (const word of words) {
		for (let i = 0; i < word.length; i++) {
			cursor = lower.indexOf(word[i]!, cursor) + 1;
			if (!cursor) return undefined;
		}
	}
	let best: PathMatch | undefined;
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
		if (best && best.score >= score) return;
		const ranges: MatchRange[] = [];
		for (const offset of offsets) {
			const last = ranges.at(-1);
			if (last?.end === offset) last.end++;
			else ranges.push({ start: offset, end: offset + 1 });
		}
		best = { score, ranges };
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
