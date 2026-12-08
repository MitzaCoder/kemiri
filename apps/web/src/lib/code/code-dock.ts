import { getContext, setContext, type Snippet } from 'svelte';
import type { CodeContextAnchor } from '@kemiri/protocol';
export type DockTab = 'chat' | 'review' | 'timeline';
export type ReaderPanel = { body: Snippet; ask: (anchors: CodeContextAnchor[], preset?: string) => void; openFile: (anchor?: CodeContextAnchor) => void; focus: () => void };
export type CodeDock = {
 register(tab: 'review' | 'timeline', body: Snippet): () => void;
 registerReader(reader: ReaderPanel): () => void;
 open(tab: DockTab): void;
 close(): void;
};
const key = Symbol('code dock');
export function provideCodeDock(dock: CodeDock) { setContext(key, dock); }
export function useCodeDock() { return getContext<CodeDock | undefined>(key); }
