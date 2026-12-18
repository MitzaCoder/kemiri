import { expect, test } from 'bun:test';
import type { NotificationAlert } from '@kemiri/protocol';
import { createServer } from 'vite';
import { alertHref, settingsAlertReason } from '../src/lib/alert-target.js';
import type { AlertRow } from '../src/lib/alerts.js';
import { groupInboxWorkerReports, inboxRequestsByTask, inboxCoordinatorLabel, inboxDayGroups, inboxHeadline, inboxUnreadCount, latestInboxRows } from '../src/lib/alert-inbox.js';

const now = new Date(2026, 0, 9, 12);
const localDate = (day: number, hour = 0) => new Date(2026, 0, day, hour).toISOString();
function row(alert: Partial<NotificationAlert> = {}, marks: Partial<Omit<AlertRow, 'alert'>> = {}): AlertRow {
	return { backendId: 'lab', read: false, shown: false, done: false, dismissed: false, ...marks,
		alert: { seq: 1, backendEpoch: 'initial-epoch', key: 'question', tag: 'question', level: 'urgent', kind: 'board_question',
			at: localDate(9, 8), title: 'Recipe API · Planner', body: 'Which units should the import use?', projectId: 'recipes',
			backendKey: 'server-key', coordinatorId: 'planner', workerId: null, scheduleId: null, ...alert } };
}

test('one item per backend and tag keeps the most recent wording and read/done state', () => {
	const old = row({}, { read: true });
	const latest = row({ seq: 2, key: 'question-revised', body: 'Which volume?', at: localDate(9, 7) }, { done: true });
	const other = row({ at: localDate(9, 10) }, { backendId: 'studio', read: true });
	const rows = latestInboxRows([old, other, latest]);
	expect(rows).toEqual([other, latest]);
	expect(inboxUnreadCount(rows)).toBe(0);
});

test('an epoch change compares the newest row from each epoch by time, not sequence', () => {
	const older = row({ seq: 100, at: localDate(7) });
	const restarted = row({ seq: 1, backendEpoch: 'new-epoch', at: localDate(8) });
	expect(latestInboxRows([restarted, older])).toEqual([restarted]);
});

test('groups newest first into local calendar days including the midnight boundaries', () => {
	const today = row({ tag: 'today', at: localDate(9) });
	const yesterday = row({ tag: 'yesterday', at: localDate(8) });
	const earlier = row({ tag: 'earlier', at: localDate(7, 23) });
	expect(inboxDayGroups(latestInboxRows([yesterday, earlier, today]), 'all', now.getTime())).toEqual([
		{ day: 'Today', rows: [today] }, { day: 'Yesterday', rows: [yesterday] }, { day: 'Earlier', rows: [earlier] },
	]);
});

test('filtering keeps unresolved urgent and important items, failures, and known finished kinds', () => {
	const question = row();
	const done = row({ kind: 'task_review', level: 'important', tag: 'review' }, { done: true });
	const failure = row({ kind: 'worker_failed', level: 'important', tag: 'failure' });
	const maintenance = row({ kind: 'maintenance_failed', level: 'info', tag: 'maintenance' });
	const finished = row({ kind: 'thread_finished', level: 'info', tag: 'done' });
	const rows = latestInboxRows([question, failure, done, maintenance, finished]);
	const matches = (filter: 'needs-me' | 'failures' | 'finished') => new Set(inboxDayGroups(rows, filter, now.getTime()).flatMap(group => group.rows));
	expect(matches('needs-me')).toEqual(new Set([question, failure]));
	expect(matches('failures')).toEqual(new Set([failure, maintenance]));
	expect(matches('finished')).toEqual(new Set([finished]));
});

test('headline and source metadata put the actual question first', () => {
	const { alert } = row();
	expect(inboxHeadline(alert)).toBe('Which units should the import use?');
	expect(inboxCoordinatorLabel(alert, 'Recipe API')).toBe('Planner');
	expect(inboxCoordinatorLabel({ ...alert, title: 'Question · Recipe API' }, 'Recipe API')).toBeUndefined();
});


test('the Inbox keeps the model mismatch visible after the pop-up goes away', () => {
	const body = 'OpenCode Go lists DeepSeek V4.1 Flash 1215, but Kemiri shows DeepSeek V4.1 Flash 1214.';
	const { alert } = row({ kind: 'model_catalog_drift', body });
	expect(inboxHeadline(alert)).toBe(body);
});

test('worker reports fold by request within a day without mixing projects or backends', () => {
	const request = { id: 'T1', title: 'Publish the menu' };
	const byTask = inboxRequestsByTask([request, { id: 'T2', title: 'Edit the menu', requestId: 'T1', parent: 'T1' },
		{ id: 'T3', title: 'Check the prices', requestId: 'T1', parent: 'T2' }]);
	const direct = row({ tag: 'request-report', kind: 'worker_report', taskId: 'T1' });
	const nested = row({ tag: 'nested-report', kind: 'worker_report', taskId: 'T3' }, { read: true });
	const elsewhere = row({ tag: 'other-project', kind: 'worker_report', taskId: 'T2', projectId: 'other' });
	const otherBackend = row({ tag: 'other-backend', kind: 'worker_report', taskId: 'T2' }, { backendId: 'other' });
	const old = row({ tag: 'old-backend', kind: 'worker_report', taskId: 'T2' }, { backendId: 'old' });
	const failure = row({ kind: 'worker_failed', taskId: 'T2' });
	const rows = [direct, failure, nested, elsewhere, otherBackend, old];
	const grouped = groupInboxWorkerReports(rows, ({ backendId, alert }) => backendId === 'old' ? undefined : byTask.get(alert.taskId ?? ''));
	expect(grouped.map(entry => entry.kind === 'worker-reports' ? entry.rows : [entry.row])).toEqual([[direct, nested], [failure], [elsewhere], [otherBackend], [old]]);
	expect(grouped[0]).toMatchObject({ request });
	expect(groupInboxWorkerReports(rows, () => undefined).map(entry => entry.kind)).toEqual(rows.map(() => 'alert'));
});

test('computer alerts open a named section on the receiving computer with an explanation', () => {
	for (const [kind, section] of [['disk_low', 'storage'], ['deploy_problem', 'overview'], ['login_prompt', 'accounts'],
		['maintenance_failed', 'you'], ['compaction_failed', 'advanced']] as const) {
		expect(alertHref(row({ kind, projectId: null }))).toBe(`/settings/backends/lab/${section}?alert=${kind}`);
		expect(settingsAlertReason(section, kind)).toBeTruthy();
		expect(settingsAlertReason('devices', kind)).toBeUndefined();
	}
	for (const kind of ['usage_limit_reached', 'usage_drain_warning', 'usage_drain_paused'] as const) {
		expect(alertHref(row({ kind }))).toBe('/usage?computer=lab');
	}
	expect(alertHref(row({ kind: 'deploy_problem' }))).toBeUndefined();
	expect(alertHref(row({ kind: 'schedule_problem', scheduleId: 'clock' }))).toEndWith('/settings#schedule-clock');
	expect(alertHref(row({ kind: 'worker_failed', workerId: 'baker' }))).toEndWith('/workers/baker');
	expect(alertHref(row({ kind: 'task_steps', taskId: 'T3' }))).toEndWith('?task=T3&notice=chat#task-steps');
	expect(alertHref(row({ kind: 'board_question', taskId: 'T3', questionId: 'Q2', threadId: 'job' }))).toEndWith('/threads/planner?task=T3&notice=chat#task-question-Q2');
	expect(alertHref(row({ kind: 'later_back' }))).toEndWith('/recipes#later');
	expect(alertHref(row({ kind: 'board_question', questionId: 'Q3' }))).toEndWith('/recipes/threads/planner?question=Q3&notice=chat');
});

test('model changes open locally and render every model and impact, not just the preview', async () => {
	const modelChanges = ['New', 'Removed', 'Renamed'].map(heading => ({ heading, models: [`${heading} A`, `${heading} B`], impact: `${heading} advice` }));
	const item = row({ kind: 'model_catalog_drift', projectId: null, modelChanges });
	expect(alertHref(item)).toBeUndefined();
	const vite = await createServer({ root: import.meta.dir + '/..', server: { middlewareMode: true, ws: false }, logLevel: 'error' });
	try {
		const { default: ModelChanges } = await vite.ssrLoadModule('/src/lib/components/alerts/ModelChanges.svelte');
		const { render } = await vite.ssrLoadModule('svelte/server');
		const html = render(ModelChanges, { props: { alert: item.alert } }).body;
		for (const group of modelChanges) for (const text of [group.heading, ...group.models, group.impact]) expect(html).toContain(text);
		expect(render(ModelChanges, { props: { alert: row().alert } }).body).toContain('older alert');
	} finally { await vite.close(); }
}, 20000);
