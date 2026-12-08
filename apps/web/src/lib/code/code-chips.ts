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

/** The old composer stored its automatic whole-file reference alongside Ask ranges.
 * These unqualified file references are view context, not a selected draft attachment. */
export function draftCodeAnchors(anchors: readonly CodeContextAnchor[] = []): CodeContextAnchor[] {
 return anchors.filter(anchor => anchor.startLine !== undefined || anchor.side !== undefined);
}

/** Taking back a queued message is an explicit attachment of its original context. */
export function restoredMessageCodeAnchors(anchors: readonly CodeContextAnchor[]): CodeContextAnchor[] {
 return anchors.map(anchor => anchor.startLine === undefined && anchor.side === undefined ? {...anchor, side:'file'} : anchor);
}

export function openFileChipKey(anchor: CodeContextAnchor | undefined): string | undefined {
 return anchor && JSON.stringify([anchor.path,anchor.source]);
}

/** Only explicit attachments belong to synced drafts. The current file adds a ninth candidate,
 * included only when there is room and that exact whole-file reference is not already attached. */
export function codeChipsForMessage(anchors: readonly CodeContextAnchor[], openFile: CodeContextAnchor | undefined, dismissedFileKey?: string): CodeContextAnchor[] {
 const key = openFileChipKey(openFile);
 if (!openFile || key === dismissedFileKey || anchors.length >= 8 || anchors.some(anchor => anchor.startLine === undefined && openFileChipKey(anchor) === key)) return [...anchors];
 return [...anchors,openFile];
}
