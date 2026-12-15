import { expect, test } from 'bun:test';
import type { ProjectStorageUsage, StorageSummary, StorageTotals } from '@kemiri/protocol';
import { diskGauge, diskSize, largestEntries, projectShares, storageKinds, workspaceRows } from '../src/lib/storage-summary.ts';

const totals: StorageTotals = {
	totalBytes: 120, workspaceBytes: 60, ignoredDirectoryBytes: 40, artifactBytes: 30, temporaryBytes: 20,
	conversationBytes: 10, upgradeCopyBytes: 0, agentToolBytes: 0, requestLogBytes: 0, releaseBytes: 0, attachmentBytes: 0, otherBytes: 0,
};
const measuredAt = '2026-01-01T10:00:00Z';
function project(name: string, bytes: number): ProjectStorageUsage {
	return {
		name, projectId: name, partial: false, totals: { ...totals, totalBytes: bytes + 2, workspaceBytes: bytes, temporaryBytes: 2 },
		largestArtifacts: [], upgradeCopies: [], workspaces: [{ id: 'worker:main/test', state: 'finished', label: 'Test',
			bytes, ignoredDirectoryBytes: null, updatedAt: measuredAt, measuredAt, keepReason: 'Work is not proven on main.' }],
	};
}
const summary: StorageSummary = {
	totals, measuredAt, partial: false, diskFreeBytes: 100, diskTotalBytes: 500, projects: [project('a', 10), project('b', 50)],
};

test('kinds are largest first without empty or double-counted ignored bytes', () => {
	const rows = storageKinds(totals);
	expect(rows.map(row => row.bytes)).toEqual([60, 30, 20, 10]);
	expect(rows.reduce((sum, row) => sum + row.bytes, 0)).toBe(totals.totalBytes);
	expect(diskSize(1024 ** 3)).toBe('1.0 GiB');
	expect(diskSize(0)).toBe('0 B');
});

test('shared costs appear once, including in mixed categories', () => {
	expect(projectShares(summary).map(row => row.bytes)).toEqual([56, 52, 12]);
	expect(projectShares(summary, 'temporaryBytes').map(row => row.bytes)).toEqual([16, 2, 2]);
	expect(projectShares(summary, 'workspaceBytes').map(row => row.projectId)).toEqual(['b', 'a']);
});

test('the disk gauge handles missing readings and totals across disks', () => {
	expect(diskGauge(summary, 120)?.other).toBe(280);
	expect(diskGauge(summary, 401)?.other).toBeNull();
	expect(diskGauge({ ...summary, diskFreeBytes: null }, 120)).toBeUndefined();
});

test('details retain project identity, sort globally, and bound the largest artifact list', () => {
	const rows = workspaceRows(summary.projects);
	expect(rows.map(row => row.projectId)).toEqual(['b', 'a']);
	expect(rows[0]?.keepReason).toBe('Work is not proven on main.');
	const projects = summary.projects.map(p => ({ ...p, largestArtifacts: Array.from({ length: 30 }, (_, i) => ({ id: String(i), label: 'Example', bytes: i })) }));
	const entries = largestEntries(projects, 'artifactBytes');
	expect(entries).toHaveLength(50);
	expect(entries[0]?.bytes).toBe(29);
});
