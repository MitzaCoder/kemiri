import { codeCommit, parseCodeLines, validFilePath, type CodeRoot } from '@kemiri/protocol';
export { fileLine, fileReferences, validFilePath } from '@kemiri/protocol';

export const PROJECT_ROOT: CodeRoot = { kind: 'project' };
export type FileLocation = { root: CodeRoot; path: string; line?: number; endLine?: number; commit?: string };
export const codeRootKey = (root: CodeRoot): string => root.kind === 'project' ? 'project' : root.kind === 'worker' ? `worker:${root.workerId}` : root.kind === 'thread' ? `thread:${root.threadId}` : root.kind === 'workspace' ? `workspace:${root.workspaceId}` : `revision:${root.commit}`;
export function parseCodeRoot(value: string | null): CodeRoot | undefined {
	if (!value || value === 'project') return PROJECT_ROOT;
	const workspace = /^workspace:([\w-]{1,200}(?:\/[\w-]{1,200})?)$/.exec(value);
	if (workspace) return { kind: 'workspace', workspaceId: workspace[1]! };
	const revision = /^revision:([a-f0-9]{40}|[a-f0-9]{64})$/.exec(value);
	if (revision) return { kind: 'revision', commit: revision[1]! };
	const match = /^(worker|thread):([\w-]{1,200})$/.exec(value);
	return !match ? undefined : match[1] === 'worker' ? { kind: 'worker', workerId: match[2]! } : { kind: 'thread', threadId: match[2]! };
}
export function pathInCheckout(path: string, checkout?: string): string | undefined {
	const prefix = checkout?.replace(/[/\\]+$/, '').replaceAll('\\', '/');
	const candidate = path.replaceAll('\\', '/');
	const relative = prefix && candidate.startsWith(`${prefix}/`) ? candidate.slice(prefix.length + 1) : candidate.replace(/^\.\//, '');
	return validFilePath(relative) ? relative : undefined;
}
export function fileFromUrl(url: { searchParams: Pick<URLSearchParams, 'get'> }): FileLocation | undefined {
	const path = url.searchParams.get('file');
	const root = parseCodeRoot(url.searchParams.get('fileRoot') ?? url.searchParams.get('root'));
	if (path === null || !root || (path !== '' && !validFilePath(path))) return;
	const value = url.searchParams.get('line');
	const lines = path && value ? parseCodeLines(value) : undefined;
	const at = url.searchParams.get('at');
	const commit = at === null ? undefined : codeCommit(at);
	if ((value && !lines) || (at !== null && !commit)) return;
	return { root, path, line: lines?.line, ...(lines?.endLine === undefined ? {} : { endLine: lines.endLine }), ...(commit ? { commit } : {}) };
}
export function withFile(url: Pick<URL, 'pathname' | 'search' | 'hash'>, file?: FileLocation): string {
	const params = new URLSearchParams(url.search);
	const working = params.get('changes') === 'working';
	params.delete('tour'); params.delete('step'); params.delete('tourCurrent'); params.delete('file'); params.delete('line'); params.delete('fileRoot'); params.delete('at');
	if (!working) params.delete('root');
	if (file) {
		params.set('file', file.path);
		if (file.line) params.set('line', `${file.line}${file.endLine === undefined ? '' : `-${file.endLine}`}`);
		if (file.commit) params.set('at', file.commit);
		const root = codeRootKey(file.root);
		// Keep a working link pinned when the Files tab browses another checkout.
		if (working) { if (params.get('root') !== root) params.set('fileRoot', root); }
		else if (file.root.kind !== 'project') params.set('root', root);
	}
	return url.pathname + (params.size ? `?${params}` : '') + url.hash;
}
