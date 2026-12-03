import { describe, expect, test } from 'bun:test';
import type { CodeSourcesListResponse } from '@kemiri/protocol';
import { filterCodeSources, sourceListNotice } from '../src/lib/code/source-picker.js';

const catalog: CodeSourcesListResponse = {
	type: 'code.sources.list', id: 'sample', truncated: false,
	sources: [
		{ root: { kind: 'project' }, label: 'Project folder', group: 'project' },
		{ root: { kind: 'workspace', workspaceId: 'sample' }, label: 'Sample task', group: 'working', taskId: 'T12', workerId: 'sample-worker' },
	],
};

describe('Looking at source list', () => {
	test('filters labels, task and worker IDs without case or surrounding whitespace', () => {
		for (const query of [' SAMPLE TASK ', 't12', 'Sample-Worker']) expect(filterCodeSources(catalog.sources, query)).toEqual([catalog.sources[1]!]);
		expect(filterCodeSources(catalog.sources, '  ')).toEqual(catalog.sources);
		expect(filterCodeSources(catalog.sources, 'missing')).toEqual([]);
	});
	test('distinguishes initial loading, a refresh and a failed request', () => {
		expect(sourceListNotice(undefined, 0, true)?.message).toBe('Reading workspace facts…');
		expect(sourceListNotice(catalog, 2, true)?.message).toBe('Refreshing sources…');
		for (const previous of [undefined, catalog]) {
			expect(sourceListNotice(previous, previous?.sources.length ?? 0, false, 'Timed out')).toEqual({ role: 'alert', message: 'Could not load sources. Refresh to try again. Timed out' });
		}
	});
	test('distinguishes no response, empty catalog, unmatched filters and visible rows', () => {
		expect(sourceListNotice(undefined, 0, false)?.message).toContain('No sources loaded');
		expect(sourceListNotice({ ...catalog, sources: [] }, 0, false)?.message).toContain('No sources found');
		expect(sourceListNotice(catalog, 0, false)?.message).toBe('No sources match the filter.');
		expect(sourceListNotice(catalog, 1, false)).toBeUndefined();
	});
});
