import { expect, test } from 'bun:test';
import type { NotificationAlert, ProjectActivity, ProjectSummary } from '@kemiri/protocol';
import { acknowledgeTabNews, attentionBadge, attentionTabTitle, hasTabNews, parseTabNewsSeen, tabIconUrl } from '../src/lib/attention-badge.js';
import { latestInboxRows } from '../src/lib/alert-inbox.js';
import { ALERT_RETENTION_MS, type AlertRow } from '../src/lib/alerts.js';
import { needsYouLinks, needsYouTotal, type ProjectAttentionLink } from '../src/lib/sidebar-attention.js';

const now = Date.parse('2026-01-01T00:00:00Z');
const unmuted = () => false;
const showing = { backendId: 'lab', projectId: 'shop' };
const emptyActivity: ProjectActivity = { coordinator: 'idle', runningWorkers: 0, lastReplyAt: null, lastReplyEntryId: null };
function project(id: string, activity: Partial<ProjectActivity> = {}): ProjectSummary {
	return { id, name: id, path: '/test', state: 'open', coordinator: { model: null, thinkingLevel: null }, checkIns: { enabled: true, intervalMinutes: 10 }, workerModels: [], activity: { ...emptyActivity, ...activity } };
}
const backends = [{ id: 'lab', name: 'Lab', ready: true, projects: [project('shop'), project('other')] }];
const defaults = { links: [], rows: [], news: false, backends, showing, muted: unmuted };
const link = (projectId: string, kind: ProjectAttentionLink['kind'], count: number) => ({ backendId: 'lab', projectId, kind, count });
function row(patch: Partial<NotificationAlert> = {}, marks: Partial<AlertRow> = {}): AlertRow {
	return { backendId: 'lab', read: false, done: false, dismissed: false, shown: false,
		alert: { kind: 'reply', level: 'important', projectId: 'shop', key: 'answer', tag: 'reply:shop', seq: 1, backendEpoch: 'epoch', at: new Date(now).toISOString(), ...patch } as NotificationAlert, ...marks };
}

test('every tab uses the live sidebar total, even for muted projects; looking does not clear it', () => {
	const sources = [{ ...backends[0]!, projects: [project('shop', { openQuestions: 1 }), project('other', { openQuestions: 3 })] }];
	const links = needsYouLinks(sources);
	const first = attentionBadge({ ...defaults, links, news: true, muted: () => true });
	const second = attentionBadge({ ...defaults, links, showing: { backendId: 'lab', projectId: 'other' } });
	expect(first.count).toBe(needsYouTotal(links));
	expect(second.count).toBe(first.count);
	expect(first.icon).toEqual(second.icon);
	expect(attentionTabTitle('Bakery · Kemiri', first.count, true)).toBe('(4) • Bakery · Kemiri');
	expect(attentionTabTitle('Bakery · Kemiri', first.count)).toBe('(4) Bakery · Kemiri');
	expect(attentionBadge({ ...defaults, links, enabled: false, news: true })).toEqual({ count: 0, news: false, icon: null });
});

test('badge outline and failure face follow the tab project; failure and total are global', () => {
	const links = [link('other', 'worker', 1), link('other', 'question', 12)];
	const other = attentionBadge({ ...defaults, links });
	const local = attentionBadge({ ...defaults, links, showing: { backendId: 'lab', projectId: 'other' } });
	expect(other.count).toBe(13);
	expect(other.icon).toEqual({ count: 10, failed: true, failedFace: false, elsewhere: true });
	expect(local.icon).toEqual({ count: 10, failed: true, failedFace: true, elsewhere: false });
	expect(decodeURIComponent(tabIconUrl(other.icon!))).toContain('9+</text>');
	expect(attentionBadge({ ...defaults, links: [link('other', 'question', 2)] }).icon).toEqual({ count: 2, failed: false, failedFace: false, elsewhere: true });
});

test('unresolved urgent and failure rows are red even if read or dismissed, with ! when there is no count', () => {
	for (const alert of [row({ level: 'urgent' }, { read: true, dismissed: true }), row({ kind: 'worker_failed' })]) {
		const badge = attentionBadge({ ...defaults, rows: [alert] });
		expect(badge.icon).toEqual({ count: 0, failed: true, failedFace: true, elsewhere: false });
		expect(decodeURIComponent(tabIconUrl(badge.icon!))).toContain('!</text>');
		expect(attentionBadge({ ...defaults, rows: [{ ...alert, done: true }] }).icon).toEqual({});
	}
});

test('icon precedence is offline, problem, count, news, working, idle; a mute suppresses working only', () => {
	const working = [{ ...backends[0]!, projects: [project('shop', { coordinator: 'working' })] }];
	const args = { ...defaults, backends: working };
	expect(attentionBadge(args).icon).toEqual({ working: true });
	expect(attentionBadge({ ...args, showing: undefined }).icon).toEqual({});
	expect(attentionBadge({ ...args, muted: () => true }).icon).toEqual({});
	expect(attentionBadge({ ...args, news: true }).icon).toEqual({ news: true });
	const links = [link('shop', 'review', 1)];
	expect(attentionBadge({ ...args, links, news: true }).icon).toMatchObject({ count: 1, failed: false });
	expect(attentionBadge({ ...args, links, rows: [row({ kind: 'thread_failed' })], news: true }).icon).toMatchObject({ count: 1, failed: true });
	expect(attentionBadge({ ...args, backends: [{ ...working[0]!, ready: false }], links, news: true }).icon).toEqual({ offline: true });
	for (const activity of [{ runningWorkers: 1 }, { backgroundJobs: { needsYou: 0, working: 1 } }]) {
		expect(attentionBadge({ ...defaults, backends: [{ ...backends[0]!, projects: [project('shop', activity)] }] }).icon).toEqual({ working: true });
	}
});

test('unseen news clears only when focused, without marking inbox read; later arrivals still raise it', () => {
	const rows = [row()];
	const unseen = {};
	expect(hasTabNews(rows, unseen, unmuted)).toBe(true);
	expect(acknowledgeTabNews(rows, unseen, false, unmuted)).toBe(unseen);
	const seen = acknowledgeTabNews(rows, unseen, true, unmuted);
	expect(hasTabNews(rows, seen, unmuted)).toBe(false);
	expect(rows[0]!.read).toBe(false);
	const loaded = parseTabNewsSeen(JSON.stringify(seen), now);
	expect(hasTabNews(rows, loaded, unmuted)).toBe(false);
	expect(hasTabNews(rows, {}, unmuted)).toBe(true); // Another device has independent marks.
	for (const next of [row({ seq: 2 }), row({ backendEpoch: 'new', at: new Date(now + 1).toISOString() }), row({}, { backendId: 'other' })]) {
		expect(hasTabNews(latestInboxRows([...rows, next]), seen, unmuted)).toBe(true);
	}
	expect(parseTabNewsSeen(JSON.stringify(seen), now + ALERT_RETENTION_MS + 1)).toEqual({});
	expect(parseTabNewsSeen('broken', now)).toEqual({});
});

test('news includes replies, finished work, questions, failures and returning Later; not quiet reports or settled/read rows', () => {
	for (const alert of [row(), row({ kind: 'work_finished', level: 'info' }), row({ kind: 'board_question', level: 'urgent' }), row({ kind: 'worker_failed' }), row({ kind: 'later_back', level: 'inbox' })]) {
		expect(hasTabNews([alert], {}, unmuted)).toBe(true);
	}
	for (const alert of [row({ kind: 'worker_report', level: 'inbox' }), row({}, { done: true }), row({}, { read: true })]) {
		expect(hasTabNews([alert], {}, unmuted)).toBe(false);
	}
	const rows = [row(), row({ seq: 2, projectId: 'other' })];
	const muted = (_backendId: string, projectId: string | null) => projectId === 'shop';
	const seen = acknowledgeTabNews(rows, {}, false, muted);
	expect(hasTabNews([rows[0]!], {}, muted)).toBe(false);
	expect(hasTabNews([rows[0]!], seen, unmuted)).toBe(false);
	expect(hasTabNews([rows[1]!], seen, muted)).toBe(true);
});
