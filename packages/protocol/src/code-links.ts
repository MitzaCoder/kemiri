import type { CodeRoot } from './project-files.ts';

/** One-based inclusive lines. A commit suffix is a Git object ID or an unambiguous hex prefix, never a ref expression. */
export type CodeReference = { path: string; line: number; endLine?: number; commit?: string };
/** Diff sources are reserved for the diff viewer; never interpret them as a working file. */
export type CodeAnchorSource = CodeRoot | { kind: 'part'; taskId: string; partId: string } | { kind: 'pull'; ref: string };
export type CodeAnchor = CodeReference & { source?: CodeAnchorSource; side?: 'before' | 'after' };

export function fileLine(value: unknown): number | undefined {
	if (typeof value !== 'number' && (typeof value !== 'string' || !/^[1-9]\d{0,8}$/.test(value))) return;
	const line = Number(value);
	return Number.isSafeInteger(line) && line > 0 && line <= 999_999_999 ? line : undefined;
}
export function validFilePath(path: string): boolean {
	return path.length > 0 && path.length <= 4096 && new TextEncoder().encode(path).length <= 4096 && !/^[a-z]:/i.test(path) && !/[\\\0]/.test(path) &&
		path.split('/').every(part => part && !/^(?:\.{1,2}|\.(?:git|jj))$/i.test(part));
}
export function codeCommit(value: string): string | undefined {
	return /^[a-f\d]{4,64}$/i.test(value) ? value.toLowerCase() : undefined;
}
export function parseCodeLines(value: string): Pick<CodeReference, 'line' | 'endLine'> | undefined {
	const match = /^([1-9]\d{0,8})(?:-([1-9]\d{0,8}))?$/.exec(value);
	if (!match) return;
	const line = fileLine(match[1])!, endLine = fileLine(match[2]);
	if (endLine !== undefined && endLine < line) return;
	return { line, ...(endLine === undefined ? {} : { endLine }) };
}
/** The last colon separates lines from the path, allowing colons inside relative filenames. */
export function parseCodeReference(value: string): CodeReference | undefined {
	const match = /^(.+):([\d-]+)(?:@([a-f\d]+))?$/iu.exec(value);
	if (!match || !validFilePath(match[1]!) || /[\r\n]/.test(match[1]!)) return;
	const lines = parseCodeLines(match[2]!);
	const commit = match[3] === undefined ? undefined : codeCommit(match[3]);
	if (!lines || (match[3] !== undefined && !commit)) return;
	return { path: match[1]!, ...lines, ...(commit ? { commit } : {}) };
}
export function formatCodeReference(reference: CodeReference): string {
	return `${reference.path}:${reference.line}${reference.endLine === undefined ? '' : `-${reference.endLine}`}${reference.commit ? `@${reference.commit}` : ''}`;
}
/** Prose recognition is deliberately narrower than explicit links (no spaces, ordinary filename characters, slash or dot). */
export function fileReferences(text: string) {
	const pattern = /(?:^|[\s(`\["'])((?:[\p{L}\p{N}._@:-]+\/)*[\p{L}\p{N}._@:-]+:[\d-]+(?:@[a-f\d]+)?)(?=$|[\s)`\]"',;.!?])/giu;
	return [...text.matchAll(pattern)].flatMap(match => {
		const label = match[1]!, reference = parseCodeReference(label);
		if (!reference || !/[/.]/.test(reference.path)) return [];
		return [{ ...reference, label, offset: match.index + match[0].length - label.length }];
	});
}
/** App-local link form, not an OS protocol. Encode each path segment independently. */
export function parseCodeHref(href: string): CodeReference | undefined {
	const match = /^kemiri:code\/([^?#]+)(?:\?at=([a-f\d]+))?#L([\d]+)(?:-L([\d]+))?$/i.exec(href);
	if (!match) return;
	try {
		const path = match[1]!.split('/').map(segment => decodeURIComponent(segment)).join('/');
		return parseCodeReference(`${path}:${match[3]}${match[4] ? `-${match[4]}` : ''}${match[2] ? `@${match[2]}` : ''}`);
	} catch { return; }
}
