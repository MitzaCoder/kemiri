import type { BrowserNavigateRequest, BrowserTab } from '@kemiri/protocol';

export type Navigate = (action: BrowserNavigateRequest['action'], targetPageId?: number, url?: string) => void;
export type PagePoint = { x: number; y: number };
export const taskName = (tab: BrowserTab) => [tab.taskId, tab.label].filter(Boolean).join(' ') || 'Agent';
export const driverName = (tab: BrowserTab, mine?: boolean, name?: string) =>
	mine ? name || 'This device' : tab.control?.label || (tab.driver === 'agent' ? 'Agent' : 'Nobody');

export function webAddress(text: string) {
	try {
		const url = new URL(/^[a-z][a-z+\d.-]*:(?!\d)/i.test(text.trim()) ? text.trim() : `https://${text.trim()}`);
		if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url;
	} catch { /* Invalid addresses are corrected in place. */ }
	return undefined;
}
