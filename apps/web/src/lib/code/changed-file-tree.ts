import type { ChangedFile } from '@kemiri/protocol';
import { fuzzyMatch } from '../search-fuzzy.js';

/** `rank` is the place in a pre-read's reading order (1 is first), shown as a small number beside the name. */
export type ChangedFileEntry = { key: string; file: ChangedFile; label?: string; viewed: boolean; canMarkViewed?: boolean; rank?: number };
export type ChangedFileGroup = { key: string; entries: ChangedFileEntry[] };
export type FileTreeNode<T> = { kind: 'file'; entry: T; name: string } | FolderTreeNode<T>;
export type FolderTreeNode<T> = { kind: 'folder'; path: string; name: string; children: FileTreeNode<T>[]; files: T[] };
type Directory<T> = { folders: Map<string, Directory<T>>; files: T[] };
const directory = <T>(): Directory<T> => ({ folders: new Map(), files: [] });
// UTF-16 code-unit order, case-sensitive and locale-independent (also Kotlin String.compareTo).
const compareNames = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** Depth first, folders before files at every level. Equal paths retain input order. */
export function buildChangedFileTree<T>(entries: readonly T[], pathOf: (entry: T) => string): FileTreeNode<T>[] {
 const root = directory<T>();
 for (const entry of entries) {
  let parent = root;
  for (const segment of pathOf(entry).split('/').slice(0, -1)) {
   if (!parent.folders.has(segment)) parent.folders.set(segment, directory<T>());
   parent = parent.folders.get(segment)!;
  }
  parent.files.push(entry);
 }
 function build(parent: Directory<T>, prefix: string): FileTreeNode<T>[] {
  const folders = [...parent.folders].sort(([a], [b]) => compareNames(a, b)).map(([segment, dir]): FolderTreeNode<T> => {
   let name = segment;
   while (!dir.files.length && dir.folders.size === 1) {
    const [childName, child] = dir.folders.entries().next().value!;
    name += '/' + childName;
    dir = child;
   }
   const path = prefix + name;
   const children = build(dir, path + '/');
   return { kind: 'folder', name, path, children, files: treeFileOrder(children) };
  });
  return [...folders, ...parent.files.slice().sort((a, b) => compareNames(basename(pathOf(a)), basename(pathOf(b)))).map(entry => ({ kind: 'file' as const, name: basename(pathOf(entry)), entry }))];
 }
 return build(root, '');
}
export function treeFileOrder<T>(nodes: readonly FileTreeNode<T>[]): T[] {
 return nodes.flatMap(node => node.kind === 'file' ? [node.entry] : node.files);
}
export function orderChangedFiles<T>(entries: readonly T[], pathOf: (entry: T) => string): T[] {
 return treeFileOrder(buildChangedFileTree(entries, pathOf));
}
export function changedFileTotals(entries: readonly ChangedFileEntry[]) {
 return entries.reduce((totals, entry) => ({ files: totals.files+1, viewed: totals.viewed+Number(entry.viewed), additions: totals.additions+entry.file.additions, deletions: totals.deletions+entry.file.deletions }), { files:0, viewed:0, additions:0, deletions:0 });
}
export function matchesChangedFile(entry: ChangedFileEntry, query: string, hideViewed: boolean, selectedKey?: string): boolean {
 return (!hideViewed || !entry.viewed || entry.key === selectedKey) && (!query.trim() || !!fuzzyMatch(entry.file.path, query));
}
export function nextUnviewed(entries: readonly ChangedFileEntry[], selectedKey?: string): ChangedFileEntry | undefined {
 const index = entries.findIndex(entry => entry.key === selectedKey);
 for (let step = 1; step <= entries.length; step++) {
  const entry = entries[(index + step) % entries.length]!;
  if (!entry.viewed) return entry;
 }
}
/** Retain more of the distinguishing end than the beginning, including the extension. */
export function middleTruncate(name: string, maxCharacters: number): string {
 const chars = Array.from(name);
 if (chars.length <= maxCharacters) return name;
 if (maxCharacters <= 1) return maxCharacters === 1 ? '…' : '';
 const dot = name.lastIndexOf('.');
 const extensionLength = dot > 0 ? Array.from(name.slice(dot)).length : 0;
 const tail = Math.min(maxCharacters - 1, Math.max(Math.ceil((maxCharacters - 1) * 0.65), extensionLength));
 return chars.slice(0, maxCharacters - tail - 1).join('') + '…' + chars.slice(-tail).join('');
}
