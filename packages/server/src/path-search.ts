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
	return fold(query.trim()).replace(/\\/g, "/").split(/\s+/)
		.map(word => word.replace(/\/{2,}/g, "/").replace(/^(?:[.~]\/)+/, "").replace(/^\/|\/$/g, "")).filter(Boolean);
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

type QueryPart = { text: string; afterSlash: boolean };
type PathEvaluator = (entry: SearchablePath, ranges?: MatchRange[]) => number | undefined;

/** Prepare the matching strategy once per query, rather than once per indexed path. */
export function pathScorer(words: readonly string[]) {
	const evaluate: PathEvaluator = words.some(word => word.includes("/"))
		? segmentEvaluator(words) : (entry, ranges) => evaluatePath(entry, words, ranges);
	return {
		score: (entry: SearchablePath) => evaluate(entry),
		match(entry: SearchablePath): PathMatch | undefined {
			const ranges: MatchRange[] = [];
			const score = evaluate(entry, ranges);
			return score === undefined ? undefined : { score, ranges };
		},
	};
}

export function matchPath(entry: SearchablePath, words: readonly string[]): PathMatch | undefined {
	return pathScorer(words).match(entry);
}

const NO_MATCH = -Infinity;
const skippedFolders = (gap: number) => 2 * Math.min(4, gap);

type Placement = { score: number; end: number; ranges?: MatchRange[] };

/** A segment's earliest scattered match leaves the most room for the next word. Contiguous
 * placements may score higher, so retain those too when the next word can share this segment. */
function folderPlacements(entry: SearchablePath, text: string, from: number, start: number, end: number,
	keepEnds: boolean, highlight: boolean): Placement[] {
	const { path, lower } = entry;
	const placements: Placement[] = [];
	let best = NO_MATCH;
	function offer(score: number, end: number, ranges?: MatchRange[]) {
		if (!keepEnds && score <= best) return;
		if (!keepEnds) placements.length = 0;
		best = Math.max(best, score);
		placements.push({ score, end, ranges });
	}
	for (let at = lower.indexOf(text, from); at >= 0 && at + text.length <= end; at = lower.indexOf(text, at + 1)) {
		const matchEnd = at + text.length;
		const bonus = at === start ? (matchEnd === end ? 16 : 6) : boundary(path, at, start) ? 3 : 0;
		offer(6 * text.length + bonus, matchEnd, highlight ? [{ start: at, end: matchEnd }] : undefined);
		if (!keepEnds && at === start) return placements;
	}
	if (keepEnds || !placements.length) {
		let cursor = from;
		const ranges = highlight ? [] as MatchRange[] : undefined;
		for (let i = 0; i < text.length; i++) {
			const at = lower.indexOf(text[i]!, cursor);
			if (at < 0 || at >= end) return placements;
			if (ranges) appendOffset(ranges, at);
			cursor = at + 1;
		}
		offer(6 * text.length - 2, cursor, ranges);
	}
	return placements;
}

/** A slash crosses one or more segment boundaries. A space can also continue inside a segment.
 * Keep the best placement per part and segment, plus nondominated end offsets when a space follows. */
function segmentEvaluator(words: readonly string[]): PathEvaluator {
	const parts: QueryPart[] = words.flatMap(word => word.split("/").map((text, i) => ({ text, afterSlash: i > 0 })));
	const last = parts.length - 1;
	const nameWords = [parts[last]!.text];
	const letters = words.join(""); // Including slash boundaries makes this a stronger necessary filter.
	return (entry, ranges) => {
		const { lower, nameStart, searchStart } = entry;
		let cursor = searchStart;
		for (let i = 0; i < letters.length; i++) {
			cursor = lower.indexOf(letters[i]!, cursor) + 1;
			if (!cursor) return undefined;
		}
		// Reject candidates whose name cannot contain the last part before building the table.
		const nameEntry = { ...entry, searchStart: nameStart };
		const nameScore = evaluatePath(nameEntry, nameWords);
		if (nameScore === undefined) return undefined;
		const starts = [searchStart];
		for (let slash = lower.indexOf("/", searchStart); slash >= 0 && slash < nameStart; slash = lower.indexOf("/", slash + 1)) starts.push(slash + 1);
		const nameSegment = starts.length - 1;
		let previous: Placement[][] = [];
		for (let part = 0; part <= last; part++) {
			const { text, afterSlash } = parts[part]!;
			const keepEnds = part < last && !parts[part + 1]!.afterSlash;
			const row: Placement[][] = [];
			for (let segment = part === last ? nameSegment : 0; segment <= nameSegment; segment++) {
				const start = starts[segment]!, end = segment === nameSegment ? lower.length : starts[segment + 1]! - 1;
				const candidates: Placement[] = [];
				function place(base: Placement, from: number) {
					if (part === last) {
						const nameRanges = ranges ? [] as MatchRange[] : undefined;
						const score = from === nameStart && !ranges ? nameScore : evaluatePath({ ...nameEntry, searchStart: from }, nameWords, nameRanges);
						if (score !== undefined) candidates.push({ score: base.score + score, end, ranges: ranges && [...(base.ranges ?? []), ...nameRanges!] });
					} else {
						for (const placement of folderPlacements(entry, text, from, start, end, keepEnds, !!ranges)) {
							candidates.push({ score: base.score + placement.score, end: placement.end,
								ranges: ranges && [...(base.ranges ?? []), ...placement.ranges!] });
						}
					}
				}
				let bestEarlier: Placement | undefined = part === 0 ? { score: -Math.min(8, segment), end: start } : undefined;
				for (let earlier = 0; part > 0 && earlier < segment; earlier++) {
					for (const placement of previous[earlier] ?? []) {
						const score = placement.score - (afterSlash ? skippedFolders(segment - earlier - 1) : 0);
						if (!bestEarlier || score > bestEarlier.score) bestEarlier = { ...placement, score };
					}
				}
				if (bestEarlier) place(bestEarlier, start);
				if (part > 0 && !afterSlash) for (const placement of previous[segment] ?? []) place(placement, placement.end);
				// An earlier same-segment ending with at least as many points dominates a later one.
				candidates.sort(keepEnds ? (a, b) => a.end - b.end || b.score - a.score : (a, b) => b.score - a.score);
				let best = NO_MATCH;
				row[segment] = candidates.filter(candidate => {
					if (candidate.score <= best) return false;
					best = candidate.score;
					return true;
				});
			}
			previous = row;
		}
		const best = previous[nameSegment]?.[0];
		if (!best) return undefined;
		if (ranges) for (const range of best.ranges!) for (let offset = range.start; offset < range.end; offset++) appendOffset(ranges, offset);
		return best.score;
	};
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
	if (words.length === 1 && searchStart <= nameStart && lower.startsWith(lastWord, nameStart)) {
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
	for (let end = lower.lastIndexOf(lastLetter); end >= Math.max(nameStart, searchStart); end = lower.lastIndexOf(lastLetter, end - 1)) {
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
