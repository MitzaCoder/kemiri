import type { CodeSource, CodeSourcesListResponse } from '@kemiri/protocol';
import { codeRootKey } from './file-location.js';

export function filterCodeSources(sources: readonly CodeSource[], filter: string, taskTitles?: ReadonlyMap<string, string>): CodeSource[] {
	const query = filter.trim().toLowerCase();
	return sources.filter(row => [row.label, row.workerId, row.taskId, row.commit, codeRootKey(row.root), row.taskId && taskTitles?.get(row.taskId)].some(value => value?.toLowerCase().includes(query)));
}

/** Status of the catalog, separate from its rows so a refresh can keep the previous list visible. */
export function sourceListNotice(catalog: CodeSourcesListResponse | undefined, matchingCount: number, loading: boolean, problem?: string) {
	if (loading) return { role: 'status', message: catalog ? 'Checking sources…' : 'Reading workspace facts…' } as const;
	if (problem) return { role: 'alert', message: `Could not load sources. Use Check again. ${problem}` } as const;
	if (!catalog) return { role: 'status', message: 'No sources loaded. Use Check again.' } as const;
	if (!catalog.sources.length) return { role: 'status', message: 'No sources found. Use Check again.' } as const;
	if (!matchingCount) return { role: 'status', message: 'No sources match the filter.' } as const;
	return undefined;
}
