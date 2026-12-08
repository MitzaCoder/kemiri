import { getContext, setContext } from 'svelte';
import type { CodeContextAnchor, CodeReference }  from '@kemiri/protocol';
import type { LineDocument, CodeSide } from './code-review.js';
import { anchorCodeLines } from './code-review.js';

const key = Symbol('code chips');
type CodeChips = { enabled(): boolean; openFile(anchor?: CodeContextAnchor): void; ask(anchors: CodeContextAnchor[], preset?: string): void };
export function provideCodeChips(chips: CodeChips) { setContext(key, chips); }
export function useCodeChips() { return getContext<CodeChips | undefined>(key); }
export function hiddenCodePath(path: string) {
 return path.split('/').some(part => part.startsWith('.')) || /^(?:\.env.*|id_.*|\.netrc|\.npmrc)$|\.(?:pem|key)$|credentials/i.test(path.split('/').at(-1) ?? '');
}
export function codeRangeChip(doc: LineDocument, path: string, source: CodeContextAnchor['source'], side: CodeSide, startLine: number, endLine: number, contentHash?: string): CodeContextAnchor {
 return { path, source, side, startLine, endLine, ...(anchorCodeLines(doc, path, side, startLine, endLine) ?? {}), ...(contentHash ? { contentHash } : {}) };
}

export function citationAnchor(reference: CodeReference, anchors: readonly CodeContextAnchor[]): CodeContextAnchor | undefined {
 if (reference.commit) return;
 const matches = anchors.filter(anchor => anchor.path === reference.path);
 const covering = matches.filter(anchor => anchor.startLine !== undefined && reference.line >= anchor.startLine && (reference.endLine ?? reference.line) <= (anchor.endLine ?? anchor.startLine));
 return covering.find(anchor => anchor.side === 'after') ?? covering[0] ?? matches.find(anchor => anchor.startLine !== undefined && anchor.side === 'after') ?? matches.find(anchor => anchor.startLine !== undefined) ?? matches[0] ?? anchors[0];
}
