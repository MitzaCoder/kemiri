import type { ProjectStorageUsage, StorageSummary, StorageTotals } from '@kemiri/protocol';

/** Binary units throughout, including the thin disk gauge. */
export function diskSize(bytes: number): string {
	const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
	let unit = 0;
	while (bytes >= 1024 && unit < units.length - 1) { bytes /= 1024; unit++; }
	return `${bytes.toFixed(unit > 0 && bytes < 100 ? 1 : 0)} ${units[unit]}`;
}

// Ignored directories are a subset, not an extra slice. Keep colors stable when size order changes.
export type StorageKind = Exclude<keyof StorageTotals, 'totalBytes' | 'ignoredDirectoryBytes'>;
const categories = {
	workspaceBytes: ['Workspaces', 'Working copies for workers and background jobs.', '#6662ff'],
	conversationBytes: ['Conversations', 'Chats and transcripts. Never removed automatically.', '#16b7c8'],
	temporaryBytes: ['Temporary files', 'Editable artifact copies and worker browser files.', '#e9b000'],
	artifactBytes: ['Artifacts', 'Saved files and retained versions. Artifacts stay until deleted.', '#d94ae5'],
	upgradeCopyBytes: ['Upgrade backups', 'Safety copies made before conversation store upgrades.', '#ff8b38'],
	agentToolBytes: ['Agent tools and profiles', 'Browser tools, agent installations and private profiles.', '#9187b7'],
	releaseBytes: ['Releases', 'Installed versions of the backend.', '#4d91ed'],
	attachmentBytes: ['Attachments', 'Files attached to conversations and drafts.', '#42b584'],
	requestLogBytes: ['Request logs', 'Records of model requests and usage.', '#e56379'],
	otherBytes: ['Other data', 'Settings, memory and other Kemiri files.', '#9698a5'],
} satisfies Record<StorageKind, [string, string, string]>;

export function storageKinds(totals: StorageTotals) {
	return (Object.keys(categories) as StorageKind[]).map(kind => {
		const [label, hint, color] = categories[kind];
		return { kind, label, hint, color, bytes: totals[kind] };
	}).filter(row => row.bytes > 0).sort((a, b) => b.bytes - a.bytes);
}

/** Shared storage is the remainder, including computer-only costs within a mixed category like temp. */
export function projectShares(summary: StorageSummary, kind: StorageKind | 'totalBytes' = 'totalBytes') {
	const rows = summary.projects.map(project => ({ projectId: project.projectId, label: project.name, bytes: project.totals[kind] }));
	const shared = summary.totals[kind] - rows.reduce((sum, row) => sum + row.bytes, 0);
	if (shared > 0) rows.push({ projectId: '', label: 'Shared on this computer', bytes: shared });
	return rows.filter(row => row.bytes > 0).sort((a, b) => b.bytes - a.bytes);
}

export function diskGauge(summary: StorageSummary, used: number) {
	const { diskTotalBytes: total, diskFreeBytes: free } = summary;
	if (!total || free === null) return;
	// Never draw an impossible proportion if storage spans more than one filesystem.
	return { total, free, other: total >= free + used ? total - free - used : null };
}

export function workspaceRows(projects: ProjectStorageUsage[]) {
	return projects.flatMap(project => project.workspaces.map(workspace => ({
		...workspace, projectId: project.projectId, projectName: project.name,
	}))).sort((a, b) => b.bytes - a.bytes);
}

export function largestEntries(projects: ProjectStorageUsage[], kind: 'artifactBytes' | 'upgradeCopyBytes') {
	return projects.flatMap(project => (kind === 'artifactBytes' ? project.largestArtifacts : project.upgradeCopies)
		.map(entry => ({ ...entry, projectId: project.projectId, projectName: project.name })))
		.sort((a, b) => b.bytes - a.bytes).slice(0, 50);
}
