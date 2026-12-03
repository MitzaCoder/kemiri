import { isNotificationFailure } from '@kemiri/client';
import type { ProjectSummary } from '@kemiri/protocol';
import { ALERT_RETENTION_MS, type AlertRow } from './alerts.js';
import { tabIconSvg, type TabIconState } from './generated/tab-icons.js';
import type { CurrentProject } from './projects.js';
import { needsYouTotal, type ProjectAttentionLink } from './sidebar-attention.js';

export const TAB_NEWS_SEEN_KEY = 'aiki.tab-news-seen.v1';
export type TabNewsSeen = Record<string, number>;
export type TabOriginMuted = (backendId: string, projectId: string | null) => boolean;

// Sequence, not just tag/key: a replacement alert is fresh news, including after a backend restart.
function newsId({ backendId, alert }: AlertRow): string {
	return JSON.stringify([backendId, alert.backendEpoch, alert.seq]);
}

function isNews({ alert, read, done }: AlertRow): boolean {
	return !read && !done && (alert.level !== 'inbox' || alert.kind === 'later_back' || isNotificationFailure(alert.kind));
}

export function hasTabNews(rows: readonly AlertRow[], seen: TabNewsSeen, muted: TabOriginMuted): boolean {
	return rows.some(row => isNews(row) && !(newsId(row) in seen) && !muted(row.backendId, row.alert.projectId));
}

/** Looking acknowledges tab news, not inbox rows or Needs you. Muted arrivals don't become delayed interruptions. */
export function acknowledgeTabNews(rows: readonly AlertRow[], seen: TabNewsSeen, focused: boolean, muted: TabOriginMuted): TabNewsSeen {
	let next = seen;
	for (const row of rows) {
		if (!isNews(row) || (!focused && !muted(row.backendId, row.alert.projectId))) continue;
		const id = newsId(row);
		if (id in next) continue;
		if (next === seen) next = { ...seen };
		next[id] = Date.parse(row.alert.at);
	}
	return next;
}

export function parseTabNewsSeen(raw: string | null, now: number): TabNewsSeen {
	try {
		const parsed: unknown = JSON.parse(raw ?? '{}');
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
		return Object.fromEntries(Object.entries(parsed).filter(([key, at]) => key.startsWith('[') && typeof at === 'number' && Number.isFinite(at) && at >= now - ALERT_RETENTION_MS));
	} catch { return {}; }
}

type AttentionLink = Pick<ProjectAttentionLink, 'backendId' | 'projectId' | 'count' | 'kind'>;
type TabBackend = { id: string; ready: boolean; projects: readonly ProjectSummary[] };

/** Only the route's project supplies the face and working arc. The total and problem/news marks are device-wide. */
export function attentionBadge({ links, rows, news, backends, showing, muted, enabled = true }: {
	links: readonly AttentionLink[]; rows: readonly AlertRow[]; news: boolean; backends: readonly TabBackend[];
	showing?: CurrentProject; muted: TabOriginMuted; enabled?: boolean;
}): { count: number; news: boolean; icon: TabIconState | null } {
	if (!enabled) return { count: 0, news: false, icon: null };
	const count = needsYouTotal(links);
	const inProject = (backendId: string, projectId: string | null) => !showing || (showing.backendId === backendId && showing.projectId === projectId);
	const problemLinks = links.filter(({ kind }) => kind === 'coordinator' || kind === 'worker' || kind === 'thread');
	const problems = rows.filter(({ alert, done }) => !done && (alert.level === 'urgent' || isNotificationFailure(alert.kind)));
	const failed = problemLinks.length > 0 || problems.length > 0;
	const failedFace = problemLinks.some(link => inProject(link.backendId, link.projectId)) || problems.some(row => inProject(row.backendId, row.alert.projectId));
	const elsewhere = count > 0 ? !links.some(link => inProject(link.backendId, link.projectId)) : failed && !failedFace;
	const backend = backends.find(entry => entry.id === showing?.backendId);
	const project = backend?.projects.find(entry => entry.id === showing?.projectId);
	const offline = showing ? !backend?.ready : backends.length > 0 && !backends.some(entry => entry.ready);
	const working = !!(backend?.ready && project && !project.archived && !muted(backend.id, project.id) && (
		project.activity?.coordinator === 'working' || (project.attention?.runningWorkers ?? project.activity?.runningWorkers ?? 0) > 0 || (project.activity?.backgroundJobs?.working ?? 0) > 0));
	// Resolve precedence now so hidden, lower-priority changes never redraw the icon.
	const icon: TabIconState = offline ? { offline: true }
		: failed || count > 0 ? { count: Math.min(count, 10), failed, failedFace, elsewhere }
		: news ? { news: true }
		: working ? { working: true }
		: {};
	return { count, news, icon };
}

export function attentionTabTitle(baseTitle: string, count: number, news = false): string {
	return `${count > 0 ? `(${count}) ` : ''}${news ? '• ' : ''}${baseTitle}`;
}

export function tabIconUrl(icon: TabIconState): string {
	return `data:image/svg+xml,${encodeURIComponent(tabIconSvg(icon))}`;
}
