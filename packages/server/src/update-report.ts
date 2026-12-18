import { DatabaseSync } from 'node:sqlite';
import { release } from 'node:os';
import { join } from 'node:path';
import { readFailedVersions } from './update-failures.ts';
import { readSelfUpdate } from './self-update.ts';

// Treat even the local journal as untrusted. Never include log lines, exception
// messages, paths, identifiers, URLs or the arbitrary summary/code fields.
const knownErrors = new Set(['SQLITE_CANTOPEN','SQLITE_ERROR','SQLITE_IOERR','SQLITE_READONLY','SQLITE_BUSY','SQLITE_FULL','SQLITE_CORRUPT','store_open_failed','timeout','page_failed','http_unreachable','crashed','crash_loop','internal_errors','manual','failed','interrupted']);
export function releaseLabel(value: unknown): string {
	return typeof value === 'string' && /^v?\d+\.\d+\.\d+(?:-(?:pilot|rc)\.\d+)?$/.test(value) ? value : 'unknown';
}
export function updateReport(root: string | undefined, data: string, version?: string | null): string {
	const db = new DatabaseSync(':memory:');
	let sqlite;
	try { sqlite = db.prepare('select sqlite_version() as version').get()?.version; } finally { db.close(); }
	const journal = root && readSelfUpdate(root);
	const errors = Object.entries(readFailedVersions(join(data, 'release-updates.json')))
		.sort(([,a],[,b]) => b.failedAt.localeCompare(a.failedAt)).slice(0, 10)
		.map(([tag, e]) => `- ${releaseLabel(tag)} · ${e.phase} · ${knownErrors.has(e.code) ? e.code : 'other'}`);
	return ['# Kemiri update report', '', `- Installed: ${releaseLabel(version)}`,
		`- OS: ${process.platform} ${release().match(/^[0-9.]+/)?.[0] ?? ''} (${process.arch})`,
		`- Bun: ${Bun.version} · SQLite: ${sqlite}`, '', '## Update journal',
		journal && /^(idle|preparing|waiting|restarting|checking|succeeded|rolled_back|failed|cancelled)$/.test(journal.phase)
			? `${releaseLabel(journal.fromVersion)} → ${releaseLabel(journal.toVersion)} · ${journal.phase}` : 'No recorded update',
		'', '## Recent update errors', ...(errors.length ? errors : ['None recorded'])].join('\n');
}
