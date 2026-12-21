import { standing, type Part } from './inspector.js';

export type PartPair = { before: Part; after: Part; oldIndex: number; newIndex: number; retained: boolean };
const isStanding = (part: Part) => standing.some(([kind]) => kind === part.kind);
const group = (p: Part) => `${p.kind}:${p.label}`;
const key = (p: Part) => `${group(p)}:${p.contentId ?? `${p.source}:${p.entry}:${p.index}`}`;

// Find a longest increasing subsequence of old positions. Inserting a message at
// the front shifts every index but doesn't change the order of the retained parts.
function moves(matches: PartPair[]) {
	const tails: number[] = [];
	const previous: number[] = [];
	for (const [index, pair] of matches.entries()) {
		let low = 0,
			high = tails.length;
		while (low < high) {
			const mid = (low + high) >>> 1;
			if (matches[tails[mid]!]!.oldIndex < pair.oldIndex) low = mid + 1;
			else high = mid;
		}
		previous.push(tails[low - 1] ?? -1);
		tails[low] = index;
	}
	const stable = new Set<number>();
	for (let i = tails.at(-1) ?? -1; i >= 0; i = previous[i]!) stable.add(i);
	return matches.filter((_, i) => !stable.has(i));
}

export function compareParts(before: Part[], after: Part[], summary: boolean) {
	const available = new Map<string, number[]>();
	const lastStanding = new Map<string, number>();
	for (const [i, p] of before.entries()) {
		const id = key(p),
			list = available.get(id) ?? [];
		list.push(i);
		available.set(id, list);
		if (isStanding(p)) lastStanding.set(group(p), i);
	}
	// A summary cuts the oldest occurrences, not the newest. Keep duplicate calls
	// and results separate instead of collapsing their equal hashes into a set.
	if (!summary) for (const indices of available.values()) indices.reverse();
	const matches: PartPair[] = [],
		changed: PartPair[] = [],
		added: Part[] = [];
	const used = new Set<number>();
	const matched = new Set<number>();
	for (let n = 0; n < after.length; n++) {
		const newIndex = summary ? after.length - 1 - n : n;
		const p = after[newIndex]!;
		const oldIndex = available.get(key(p))?.pop();
		if (oldIndex === undefined) continue;
		matches.push({ oldIndex, newIndex, before: before[oldIndex]!, after: p, retained: false });
		used.add(oldIndex);
		matched.add(newIndex);
	}
	if (summary) matches.reverse();
	// A system update usually appends the new declaration without removing the
	// previous one. Show the difference but keep the earlier bytes in the total.
	// Rebuilt edits keep a durable target; recordings keep a slot in the sent
	// stack. Never pair ordinary messages across a reset of the summary prefix.
	const slot = (p: Part) => `${p.recordingId ? 'sent' : 'entry'}:${p.position}:${group(p)}`;
	const edited = new Map<string, number[]>();
	for (const [i, p] of before.entries()) {
		if (used.has(i)) continue;
		const positions = edited.get(slot(p)) ?? [];
		positions.push(i);
		edited.set(slot(p), positions);
	}
	for (const positions of edited.values()) positions.reverse();
	for (const [i, p] of after.entries()) {
		if (matched.has(i)) continue;
		const oldIndex = isStanding(p) ? lastStanding.get(group(p)) : summary ? undefined : edited.get(slot(p))?.pop();
		if (oldIndex === undefined || key(p) === key(before[oldIndex]!)) {
			added.push(p);
			continue;
		}
		changed.push({ before: before[oldIndex]!, after: p, oldIndex, newIndex: i, retained: used.has(oldIndex) });
		used.add(oldIndex);
	}
	const moved = moves(matches);
	const removed = before.filter((_, i) => !used.has(i));
	let prefix = 0;
	while (prefix < before.length && prefix < after.length && key(before[prefix]!) === key(after[prefix]!)) prefix++;
	const first =
		prefix === before.length && prefix === after.length
			? undefined
			: { index: prefix, before: before[prefix], after: after[prefix] };
	return { added, removed, changed, moved, first, unchanged: matches.length - moved.length };
}
