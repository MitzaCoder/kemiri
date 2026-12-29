import { createServer } from 'vite';
import { expect, test } from 'bun:test';
import type { BoardTimelineEntry } from '@kemiri/protocol';
import { loadTimelineOrder, orderedTimeline, saveTimelineOrder, timelineDay, timelineDetail, timelineStatus, timelineTone, TIMELINE_ORDER_STORAGE_KEY } from '../src/lib/task-timeline.js';

const entries: BoardTimelineEntry[] = [
	{ at: '2026-11-02T14:00:00Z', kind: 'status', label: 'todo → in_progress' },
	{ at: '2026-11-03T14:00:00Z', kind: 'worker', label: 'Worker lens reported' },
	{ at: '2026-11-03T14:00:00Z', kind: 'milestone', label: 'Preview ready' }
];
test('orders a copy, including equal-time events, in both directions', () => {
	expect(orderedTimeline(entries, 'newest')).toEqual([entries[2]!, entries[1]!, entries[0]!]);
	expect(orderedTimeline([entries[1]!, entries[0]!], 'oldest')).toEqual(entries.slice(0, 2));
	expect(entries[0]!.label).toBe('todo → in_progress');
	expect(orderedTimeline([], 'newest')).toEqual([]);
});
test('defaults to newest and persists a global choice with unavailable-storage fallback', () => {
	let stored: string | null = null;
	const storage = { getItem: (key: string) => { expect(key).toBe(TIMELINE_ORDER_STORAGE_KEY); return stored; }, setItem: (key: string, value: string) => { expect(key.startsWith('aiki.')).toBe(true); stored = value; } };
	expect(loadTimelineOrder(storage)).toBe('newest');
	saveTimelineOrder(storage, 'oldest');
	expect(loadTimelineOrder(storage)).toBe('oldest');
	saveTimelineOrder(storage, 'newest');
	expect(loadTimelineOrder(storage)).toBe('newest');
	expect(loadTimelineOrder({ getItem: () => { throw Error('Unavailable'); } })).toBe('newest');
	expect(() => saveTimelineOrder({ setItem: () => { throw Error('Unavailable'); } }, 'oldest')).not.toThrow();
	stored = 'invalid'; expect(loadTimelineOrder(storage)).toBe('newest');
});
test('groups by local calendar day, not elapsed hours', () => {
	const now = new Date(2026, 10, 3, 0, 5).getTime();
	expect(timelineDay(new Date(2026, 10, 3).toISOString(), now)).toBe('Today');
	expect(timelineDay(new Date(2026, 10, 2, 23, 59).toISOString(), now)).toBe('Yesterday');
	expect(timelineDay(new Date(2026, 9, 1).toISOString(), now)).not.toBe('Yesterday');
});
test('status chips, secondary summaries and event tones keep meaning', () => {
	expect(timelineStatus(entries[0]!.label)).toEqual(['todo', 'in progress']);
	expect(timelineStatus('Imported history')).toBeUndefined();
	expect(timelineDetail('**Checked** the map.\n\nNext: contrast.')).toBe('Checked the map. Next: contrast.');
	expect(timelineTone(entries[1]!)).toBe('success');
	expect(timelineTone({ ...entries[1]!, label: 'Worker lens failed' })).toBe('danger');
});
test('the merged Activity lives in The record after Your notes', async () => {
	const source = await Bun.file(new URL('../src/lib/components/task-view/ClassicTaskView.svelte', import.meta.url)).text();
	const record = source.slice(source.indexOf('aria-label="The record"'), source.indexOf('<aside'));
	expect(record).toContain('row="request" title="The request"');
	expect(record).toContain('row="activity" title="Activity"');
	expect(record).toContain('<TaskActivity');
	expect(record).not.toContain('<TaskTimeline');
	expect(record).not.toContain('<TaskHistory');
	expect(source.indexOf('aria-label="Your notes"')).toBeLessThan(source.indexOf('aria-label="The record"'));
});

test('a finished run shows its time line in the activity row, and older runs do not', async () => {
	const vite = await createServer({ root: import.meta.dir + '/..', server: { middlewareMode: true }, logLevel: 'error' });
	try {
		const { default: TaskActivity } = await vite.ssrLoadModule('/src/lib/components/TaskActivity.svelte');
		const { render } = await vite.ssrLoadModule('svelte/server');
		const line = '68 min: 50% browser, 22% checks, 19% model, 9% other';
		const fact = { id: 'run', at: '2026-05-14T09:00:00Z', endAt: '2026-05-14T10:08:00Z', kind: 'worker', group: 'work', source: 'worker', outcome: 'reported', label: 'fern worked 68 minutes', revision: 1, factCount: 1, live: { lines: [] } };
		const show = (entry: object) => render(TaskActivity, { props: { board: undefined, task: { id: 'T1', snapshots: 0 }, loading: false, error: undefined, writerName: () => '', workerHref: () => undefined, taskHref: () => '#',
			sources: { groups: [{ entries: [entry] }], questions: [], decisions: [], feedback: [], workers: [], deliveryShown: false, taskLiveEnabled: true } } }).body as string;
		expect(show({ ...fact, timeSplit: { line, ms: { model: 1 } } })).toContain(line);
		expect(show(fact)).toContain('fern worked 68 minutes');
		expect(show(fact)).not.toContain('data-run-time');
	} finally { await vite.close(); }
}, 30_000);
