import { expect, test } from 'bun:test';
import { compareParts } from '../src/lib/inspector-changes.js';
import type { Part } from '../src/lib/inspector.js';

function part(contentId: number, label = 'read', kind = 'tools', entry = contentId): Part {
	return {
		entry,
		index: 0,
		position: entry,
		contentId,
		bytes: 100,
		label,
		kind,
		source: 'pi.system',
		from: 0,
		until: 2,
	};
}
test('first request and mixed recording boundaries use content, not the source row or byte count', () => {
	const p = part(1);
	expect(compareParts([], [p], false).added).toEqual([p]);
	const recorded = { ...p, recordingId: 5, entry: 5, source: 'Recording' };
	expect(compareParts([p], [recorded], false).first).toBeUndefined();
	const updated = part(2);
	const c = compareParts([recorded], [updated], false);
	expect(c.changed).toMatchObject([{ before: recorded, after: updated, retained: false }]);
	expect(c.removed).toHaveLength(0);
	expect(c.first?.index).toBe(0);
});
test('an appended standing patch changes the definition but retains the original', () => {
	const first = part(1),
		next = part(2);
	const c = compareParts([first], [first, next], false);
	expect(c.changed[0]?.retained).toBe(true);
	expect(c.unchanged).toBe(1);
	expect(c.removed).toHaveLength(0);
});
test('a cut keeps the most recent duplicate history and does not report shifted indices as moves', () => {
	const old = part(1, 'read', 'results'),
		tail = part(1, 'read', 'results', 3),
		middle = part(2, 'reply', 'reply');
	const summary = part(4, 'Summary', 'summary');
	const c = compareParts([old, middle, tail], [summary, middle, tail], true);
	expect(c.removed).toEqual([old]);
	expect(c.added).toEqual([summary]);
	expect(c.moved).toHaveLength(0);
});
test('a reordered definition is a move, not an edit or a cache miss diagnosis', () => {
	const a = part(1, 'a'),
		b = part(2, 'b'),
		c = part(3, 'c');
	const result = compareParts([a, b, c], [c, a, b], false);
	expect(result.moved).toMatchObject([{ oldIndex: 2, newIndex: 0 }]);
	expect(result.changed).toHaveLength(0);
	expect(result.removed).toHaveLength(0);
	expect(result.added).toHaveLength(0);
});

test('a recorded edit pairs in-place history outside a summary, but a summary cuts the old history', () => {
	const old = { ...part(1, 'Reply', 'reply'), recordingId: 5, position: 12 };
	const update = { ...old, contentId: 2, recordingId: 6 };
	expect(compareParts([old], [update], false).changed).toMatchObject([{ before: old, after: update }]);
	const cut = compareParts([old], [update], true);
	expect(cut.added).toEqual([update]);
	expect(cut.removed).toEqual([old]);
});
