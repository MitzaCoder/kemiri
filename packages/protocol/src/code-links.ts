import { type Static, Type } from 'typebox';
import type { ImageContent, TextContent } from './common.ts';
import type { TranscriptImageRef } from './images.ts';
import { CodeRootSchema, type CodeRoot } from './project-files.ts';
import { ChangeVersionPairSchema } from './project-changes.ts';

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
/**
 * The last colon followed by digits separates lines from the path, allowing colons inside relative filenames. A
 * trailing `:column` after the lines (`src/a.ts:10:5`, the compiler and stack trace form) is accepted and dropped.
 */
export function parseCodeReference(value: string): CodeReference | undefined {
	const match = /^(.+?):([\d-]+)(?::[1-9]\d{0,8})?(?:@([a-f\d]+))?$/iu.exec(value);
	if (!match || !validFilePath(match[1]!) || /[\r\n]/.test(match[1]!)) return;
	const lines = parseCodeLines(match[2]!);
	const commit = match[3] === undefined ? undefined : codeCommit(match[3]);
	if (!lines || (match[3] !== undefined && !commit)) return;
	return { path: match[1]!, ...lines, ...(commit ? { commit } : {}) };
}
export function formatCodeReference(reference: CodeReference): string {
	return `${reference.path}:${reference.line}${reference.endLine === undefined ? '' : `-${reference.endLine}`}${reference.commit ? `@${reference.commit}` : ''}`;
}
const SOURCE_EXTENSIONS = new Set(`ts tsx mts cts js jsx mjs cjs svelte vue astro css scss sass less html htm xml svg json jsonc json5 yaml yml toml ini cfg conf env lock md mdx txt rst adoc tex csv tsv sql graphql gql proto
	py pyi ipynb rb php pl pm lua r jl ex exs erl hs ml mli clj cljs scala sc java kt kts groovy gradle swift m mm c h cc cpp cxx hpp hh hxx cs fs vb go rs zig nim dart d
	sh bash zsh fish ps1 bat cmd mk cmake nix tf hcl dockerfile gitignore gitattributes editorconfig diff patch log`.split(/\s+/));
/** A path is a clear code reference when it names a directory entry (has a slash) or carries a known source or text extension. Hosts, IPv4 addresses and versions are not. */
export function clearCodePath(path: string): boolean {
	if (path.includes('/')) return true;
	const dot = path.lastIndexOf('.');
	return dot >= 0 && SOURCE_EXTENSIONS.has(path.slice(dot + 1).toLowerCase());
}
/** Inline code is a reference only when it is a clear one: `127.0.0.1:5173` and `example.com:443` are addresses. */
export function parseInlineCodeReference(value: string): CodeReference | undefined {
	const reference = parseCodeReference(value);
	return reference && clearCodePath(reference.path) ? reference : undefined;
}
/** Prose recognition is deliberately narrower than explicit links (no spaces, ordinary filename characters, slash or dot). */
export function fileReferences(text: string) {
	const pattern = /(?:^|[\s(`\["'])((?:[\p{L}\p{N}._@:-]+\/)*[\p{L}\p{N}._@:-]+:[\d-]+(?::\d+)?(?:@[a-f\d]+)?)(?=$|[\s)`\]"',;.!?])/giu;
	return [...text.matchAll(pattern)].flatMap(match => {
		const label = match[1]!, reference = parseCodeReference(label);
		if (!reference || !clearCodePath(reference.path)) return [];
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

/** Chat context is a reference to a source, optionally with the exact selected lines. */
export const CodeContextSourceSchema = Type.Union([
 CodeRootSchema,
 Type.Object({ kind: Type.Literal('working'), root: CodeRootSchema }),
 Type.Object({ kind: Type.Literal('commit'), commit: Type.String({ pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' }) }),
 Type.Object({ kind: Type.Literal('part'), taskId: Type.String({ minLength: 1, maxLength: 128 }), partId: Type.String({ minLength: 1, maxLength: 128 }), versions: Type.Optional(ChangeVersionPairSchema), commitHash: Type.Optional(Type.String({ pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' })) }),
 Type.Object({ kind: Type.Literal('pull'), ref: Type.String({ minLength: 1, maxLength: 512 }) }),
]);
export const CodeContextAnchorSchema = Type.Object({
 path: Type.String({ minLength: 1, maxLength: 4096 }),
 source: CodeContextSourceSchema,
 side: Type.Optional(Type.Union([Type.Literal('file'), Type.Literal('before'), Type.Literal('after')])),
 startLine: Type.Optional(Type.Integer({ minimum: 1, maximum: 999_999_999 })),
 endLine: Type.Optional(Type.Integer({ minimum: 1, maximum: 999_999_999 })),
 quotedText: Type.Optional(Type.String({ maxLength: 4000 })),
 contentHash: Type.Optional(Type.String({ pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' })),
});
export type CodeContextAnchor = Static<typeof CodeContextAnchorSchema>;
export const CodeContextAnchorsSchema = Type.Array(CodeContextAnchorSchema, { maxItems: 8 });

export function codeContextError(anchors: readonly CodeContextAnchor[]): string | undefined {
 if (anchors.length > 8) return 'At most eight code chips can be sent.';
 for (const anchor of anchors) {
  if (!validFilePath(anchor.path) || /[\x00-\x1f\x7f]/.test(anchor.path)) return 'Invalid code chip path.';
  if (anchor.source.kind === 'part' && anchor.source.versions && anchor.source.commitHash) return 'A task comparison cannot name both a version pair and a commit.';
  const { startLine, endLine, quotedText } = anchor;
  if (startLine === undefined || endLine === undefined) {
   if (startLine !== endLine || quotedText !== undefined) return 'A file reference cannot include code text.';
  } else {
   if (!fileLine(startLine) || !fileLine(endLine) || endLine < startLine) return 'Invalid code chip range.';
   if (quotedText !== undefined && (endLine - startLine >= 100 || quotedText.length > 4000 || quotedText.split('\n').length !== endLine - startLine + 1)) return 'Invalid code chip quote.';
  }
 }
}
function codeContextSourceLabel(source: CodeContextAnchor['source']): string {
 switch (source.kind) {
  case 'project': return 'project folder · uncommitted edits included';
  case 'worker': return `worker ${JSON.stringify(source.workerId)} · uncommitted edits included`;
  case 'thread': return `thread ${JSON.stringify(source.threadId)} · uncommitted edits included`;
  case 'workspace': return `workspace ${JSON.stringify(source.workspaceId)} · uncommitted edits included`;
  case 'revision': return `revision ${source.commit}`;
  case 'commit': return `commit ${source.commit}`;
  case 'working': return `working changes · ${codeContextSourceLabel(source.root)}`;
  case 'part': return `task ${JSON.stringify(source.taskId)} · part ${JSON.stringify(source.partId)}` + (source.versions ? ` · versions ${source.versions.before} → ${source.versions.after}` : source.commitHash ? ` · commit ${source.commitHash}` : '');
  case 'pull': return `pull request ${JSON.stringify(source.ref)}`;
 }
}
export function formatCodeContext(anchors: readonly CodeContextAnchor[]): string {
 return anchors.map((anchor, index) => {
  const { path, source, startLine, endLine, side, quotedText, contentHash } = anchor;
  const link = startLine === undefined ? path : formatCodeReference({ path, line: startLine, endLine });
  return [`[code ${index + 1}] ${link}${side ? ` · ${side}` : ''}${startLine === undefined ? ' · whole file' : ''}`,
   `source: ${codeContextSourceLabel(source)}${contentHash ? ` · file ${contentHash.length === 64 ? 'sha256' : 'hash'} ${contentHash}` : ''}`,
   ...(quotedText === undefined ? [] : quotedText.split('\n').map(line => `> ${line}`))].join('\n');
 }).join('\n\n');
}
export function withCodeContext(content: string, anchors: readonly CodeContextAnchor[]): string;
export function withCodeContext(content: readonly (TextContent | ImageContent | TranscriptImageRef)[], anchors: readonly CodeContextAnchor[]): (TextContent | ImageContent | TranscriptImageRef)[];
export function withCodeContext(content: string | readonly (TextContent | ImageContent | TranscriptImageRef)[], anchors: readonly CodeContextAnchor[]): string | (TextContent | ImageContent | TranscriptImageRef)[];
export function withCodeContext(content: string | readonly (TextContent | ImageContent | TranscriptImageRef)[], anchors: readonly CodeContextAnchor[]): string | (TextContent | ImageContent | TranscriptImageRef)[] {
 if (!anchors.length) return typeof content === 'string' ? content : [...content];
 const prefix = formatCodeContext(anchors) + '\n\n';
 if (typeof content === 'string') return prefix + content;
 return [{ type: 'text', text: prefix }, ...content];
}
