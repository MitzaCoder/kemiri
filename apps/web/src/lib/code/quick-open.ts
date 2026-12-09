import { MAX_FILE_FIND_RECENT, type CodeRoot, type PathMatchRange } from '@kemiri/protocol';
import { codeRootKey, fileLine, validFilePath } from './file-location.js';
import { searchCursor } from './files-view.js';

/** A trailing colon and optional line/column are navigation hints, not search text. */
export function parseQuickOpenQuery(input: string): { query: string; line?: number } {
	const text = input.trim();
	const suffix = /^(.*?):(\d+)(?::\d*)?$/.exec(text);
	if (suffix) {
		const line = fileLine(suffix[2]);
		const query = suffix[1]!.trim();
		return query && line ? { query, line } : { query: text };
	}
	return { query: text.endsWith(':') ? text.slice(0, -1).trimEnd() : text };
}

export function recentFilesKey(backendId: string, projectId: string, root: CodeRoot): string {
	return `kemiri.quick-open.recent.v1:${JSON.stringify([backendId, projectId, codeRootKey(root)])}`;
}

function normalizeRecentPaths(paths: unknown): string[] {
	if (!Array.isArray(paths)) return [];
	return [...new Set(paths.filter((path): path is string => typeof path === 'string' && validFilePath(path)))].slice(0, MAX_FILE_FIND_RECENT);
}

export function loadRecentFiles(key: string, storage?: Pick<Storage, 'getItem'>): string[] {
	try { return normalizeRecentPaths(JSON.parse((storage ?? localStorage).getItem(key) ?? '[]')); }
	catch { return []; }
}

export function rememberRecentFile(paths: readonly string[], path: string): string[] {
	return normalizeRecentPaths([path, ...paths]);
}

export function saveRecentFiles(key: string, paths: readonly string[], storage?: Pick<Storage, 'setItem'>): void {
	try { (storage ?? localStorage).setItem(key, JSON.stringify(normalizeRecentPaths(paths))); }
	catch { /* Storage can be unavailable; the current view still keeps its session recents. */ }
}

export function isHiddenFilePath(path: string): boolean {
	return path.split('/').some(part => part.startsWith('.'));
}

type QuickOpenKeyboardEvent = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'defaultPrevented' | 'isComposing'>;
function isQuickOpenChord(event: QuickOpenKeyboardEvent): boolean {
	return !event.altKey && !event.shiftKey && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p';
}
export function isQuickOpenShortcut(event: QuickOpenKeyboardEvent): boolean {
	return !event.defaultPrevented && !event.isComposing && isQuickOpenChord(event);
}

export function handleQuickOpenKeydown(event: QuickOpenKeyboardEvent & Pick<KeyboardEvent, 'preventDefault' | 'stopPropagation'>, open: () => void) {
	if (!isQuickOpenChord(event)) return;
	event.preventDefault(); event.stopPropagation();
	if (!event.isComposing) open();
}

/** The code view owns Ctrl/Cmd+P even when focus is in its sibling chat dock. */
export function captureQuickOpen(_element: HTMLElement, open: (() => void) | undefined) {
	function shortcut(event: KeyboardEvent) { if(open)handleQuickOpenKeydown(event, open); }
	window.addEventListener('keydown', shortcut, true);
	return { update(next: (() => void) | undefined) { open = next; }, destroy() { window.removeEventListener('keydown', shortcut, true); } };
}

export type QuickOpenKeyAction = { kind: 'close' } | { kind: 'move' | 'select'; index: number };
export function quickOpenKeyAction(key: string, selectedIndex: number, count: number): QuickOpenKeyAction | undefined {
	if (key === 'Escape') return { kind: 'close' };
	if (key === 'ArrowDown' || key === 'ArrowUp') return { kind: 'move', index: searchCursor(selectedIndex, key === 'ArrowDown' ? 1 : -1, count) };
	if (key === 'Enter' && count) return { kind: 'select', index: Math.max(0, Math.min(count - 1, selectedIndex)) };
}

export type HighlightPart = { text: string; matched: boolean };
/** Split one displayed portion of a path, retaining server offsets into the full path. */
export function highlightPathPart(path: string, ranges: readonly PathMatchRange[], start = 0, end = path.length): HighlightPart[] {
	const parts: HighlightPart[] = [];
	let offset = start;
	for (const range of ranges) {
		const from = Math.max(offset, range.start);
		const to = Math.min(end, range.end);
		if (to <= from) continue;
		if (from > offset) parts.push({ text: path.slice(offset, from), matched: false });
		parts.push({ text: path.slice(from, to), matched: true });
		offset = to;
	}
	if (offset < end) parts.push({ text: path.slice(offset, end), matched: false });
	return parts;
}

export function folderAncestors(path: string): string[] {
	const segments = path.split('/');
	return segments.map((_, index) => segments.slice(0, index + 1).join('/'));
}
