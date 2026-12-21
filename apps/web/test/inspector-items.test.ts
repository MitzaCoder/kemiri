import { test, expect } from 'bun:test';
import { columns, type Part } from '../src/lib/inspector.js';
import { inventory, findings, sortItems } from '../src/lib/inspector-items.js';
const p = (kind: string, label: string, contentId: number, from = 0, until = 3): Part => ({
	kind,
	label,
	contentId,
	from,
	until,
	entry: 1,
	position: 1,
	index: 0,
	source: 'Recording',
	bytes: 100,
});
function inspect(parts: Part[]) {
	const requests = columns({
		family: [],
		parts,
		requests: [100, 300, 200].map((prompt, i) => ({
			at: i,
			prompt,
			model: 'fixture',
			wake: 'user',
			summary: i === 2,
			startWorker: false,
			read: 0,
			write: 0,
			output: 0,
			readCost: 0.1,
			newCost: 0.3,
			cost: i === 2 ? undefined : 1,
			miss: 0,
			reason: '',
		})),
	});
	const items = inventory(parts, requests);
	return { items, hints: findings(items, requests) };
}
test('item shares integrate changes in prompt size and exclude output price; unknown stays unknown', () => {
	const { items } = inspect([p('tools', 'read', 1), p('results', 'read', 2, 0, 2)]);
	expect(items[1]).toMatchObject({ sent: 2, size: 100, carried: 200, first: 1, last: 2, cost: 0.4 });
	expect(items[0].cost).toBeUndefined();
	expect(sortItems(items, 'cost', true)[0]).toBe(items[1]);
	expect(sortItems(items, 'first', false)[0]).toBe(items[0]);
});
test('a recording boundary alone is not a repeat; concurrent copies are', () => {
	const parts = [p('results', 'read', 1, 0, 1), p('results', 'read', 1, 1)];
	expect(inspect(parts).items[0].repeats).toBe(1);
	const { items, hints } = inspect([...parts, p('results', 'read', 1, 2), p('results', 'read', 2)]);
	expect(items[2].repeats).toBe(2);
	expect(items[3].repeats).toBe(1);
	expect(hints[0].title).toContain('2 times');
});
test('evidence links exclude called tools, distinguish replaced sections and respect summary cuts', () => {
	const { hints } = inspect([
		p('tools', 'board', 1),
		p('tools', 'read', 2),
		p('calls', 'read', 3),
		p('files', 'context', 4, 0, 2),
		p('files', 'context', 5, 1),
		p('skills', 'skills', 6),
	]);
	expect(hints.find((h) => h.title.includes('no matching'))?.items.map((i) => i.name)).toEqual(['board']);
	expect(hints.find((h) => h.title.includes('context'))?.detail).toContain('summary followed at #3');
	expect(hints.some((h) => h.title.includes('no read'))).toBeFalse();
	expect(
		inspect([p('files', 'context', 1, 0, 1), p('files', 'context', 2, 1)]).hints.some((h) =>
			h.title.includes('versions'),
		),
	).toBeFalse();
});
