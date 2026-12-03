import type { CodeSource, CodeSourcesListResponse } from '@kemiri/protocol';

export function filterCodeSources(sources: readonly CodeSource[], filter: string): CodeSource[] {
	const query = filter.trim().toLowerCase();
	return sources.filter(row => `${row.label} ${row.workerId ?? ''} ${row.taskId ?? ''}`.toLowerCase().includes(query));
}

/** Status of the catalog, separate from its rows so a refresh can keep the previous list visible. */
export function sourceListNotice(catalog: CodeSourcesListResponse | undefined, matchingCount: number, loading: boolean, problem?: string) {
	if (loading) return { role: 'status', message: catalog ? 'Refreshing sources…' : 'Reading workspace facts…' } as const;
	if (problem) return { role: 'alert', message: `Could not load sources. Refresh to try again. ${problem}` } as const;
	if (!catalog) return { role: 'status', message: 'No sources loaded. Refresh to try again.' } as const;
	if (!catalog.sources.length) return { role: 'status', message: 'No sources found. Refresh to try again.' } as const;
	if (!matchingCount) return { role: 'status', message: 'No sources match the filter.' } as const;
	return undefined;
}
