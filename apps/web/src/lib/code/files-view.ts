import type { CodeRoot, FileListEntry, FilesListResponse, FilesReadResponse } from '@kemiri/protocol';
import { codeRootKey, PROJECT_ROOT } from './file-location.js';

export type FileListing = Omit<FilesListResponse, 'type' | 'id'>;
export type ReadFile = Omit<FilesReadResponse, 'type' | 'id'>;
export type RootChoice = { root: CodeRoot; label: string };
export function fileRootChoices(project: string, workers: readonly { id: string; title: string; workspacePath: string | null }[],
	threads: readonly { id: string; title: string; main: boolean; archived: boolean }[]): RootChoice[] {
	return [ { root: PROJECT_ROOT, label: project },
		...workers.filter(worker => worker.workspacePath).map(({ id, title }) => ({ root: { kind: 'worker' as const, workerId: id }, label: `Workspace · ${title || id}` })),
		...threads.filter(thread => !thread.main && !thread.archived).map(({ id, title }) => ({ root: { kind: 'thread' as const, threadId: id }, label: `Thread · ${title || id}` })) ];
}
export function folderKey(root: CodeRoot, path: string, hidden: boolean): string { return JSON.stringify([codeRootKey(root), path, hidden]); }
export type FileTreeRow = { path: string; parent: string; entry: FileListEntry; depth: number };
export function treeRows(directory: string, listing: (path: string) => FileListing | undefined, expanded: ReadonlySet<string>, depth = 1): FileTreeRow[] {
	return (listing(directory)?.entries ?? []).flatMap(entry => {
		const path = directory ? `${directory}/${entry.name}` : entry.name;
		return [{ path, parent: directory, entry, depth }, ...(entry.kind === 'dir' && expanded.has(path) ? treeRows(path, listing, expanded, depth + 1) : [])];
	});
}
export const parentFolder = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** Only the root and parent directories of the file need listings. */
export function fileAncestorFolders(path: string): string[] {
	const folders = [''];
	for (let parent = parentFolder(path); parent; parent = parentFolder(parent)) folders.push(parent);
	return folders;
}

/** Share the lazy folder cache with manual browsing, but abandon obsolete reveals. */
export async function revealFileAncestors(path: string, list: (folder: string) => Promise<void>, signal: AbortSignal,
	expand: (folders: readonly string[]) => void) {
	const folders = fileAncestorFolders(path);
	await Promise.all(folders.map(list));
	if (!signal.aborted) expand(folders.filter(Boolean));
}

/** Missing entries in a complete listing are distinct from pending or truncated listings. */
export function fileTreeVisibility(path: string, listing: (folder: string) => FileListing | undefined): 'visible' | 'absent' | 'unknown' {
	let parent = '';
	const segments = path.split('/');
	for (const [index, name] of segments.entries()) {
		const folder = listing(parent);
		if (!folder) return 'unknown';
		const entry = folder.entries.find(entry => entry.name === name);
		if (!entry) return folder.truncated ? 'unknown' : 'absent';
		if (index < segments.length - 1 && entry.kind !== 'dir') return 'absent';
		parent = parent ? `${parent}/${name}` : name;
	}
	return 'visible';
}

export function fileTreeNote(visibility: ReturnType<typeof fileTreeVisibility>, opened: boolean, missing: boolean, showHidden: boolean): string {
	if (missing) return 'Opened file is not in this folder listing.';
	if (visibility !== 'absent' || !opened) return '';
	return showHidden ? 'Opened file is not in this folder listing.' : 'Hidden file, shown because it was opened';
}

/** Scroll the rail only; do not focus a row or shift any outer scrolling surface. */
export function scrollTreeRowIntoView(rail: HTMLElement, row: HTMLElement, coveredTop = 0) {
	const viewport = rail.getBoundingClientRect(), bounds = row.getBoundingClientRect();
	const top = viewport.top + rail.clientTop + coveredTop, bottom = viewport.top + rail.clientTop + rail.clientHeight;
	if (bounds.top < top) rail.scrollTop += bounds.top - top;
	else if (bounds.bottom > bottom) rail.scrollTop += bounds.bottom - bottom;
}
export function fileReadState(file: ReadFile) {
	if (file.sensitive) return { kind: 'sensitive' } as const;
	if (file.binary) return { kind: 'binary', mimeType: file.mimeType ?? 'application/octet-stream' } as const;
	if (file.tooLarge) return { kind: 'too-large', size: file.size } as const;
	if (file.text !== undefined && file.hash) return { kind: 'text', text: file.text, hash: file.hash } as const;
	return { kind: 'unavailable' } as const;
}
export function searchCursor(index: number, delta: number, count: number): number {
	return !count ? -1 : index < 0 ? (delta < 0 ? count - 1 : 0) : (index + count + delta) % count;
}
