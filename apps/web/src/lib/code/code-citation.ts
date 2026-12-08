import type { CodeContextAnchor, CodeReference, CodeRoot } from '@kemiri/protocol';
import { withChanges } from './project-changes.js';
import { withFile } from './file-location.js';
import { citationAnchor } from './code-chips.js';
export function citationHref(url: URL, reference: CodeReference, anchors: readonly CodeContextAnchor[], fallback: CodeRoot): string {
 const anchor = citationAnchor(reference, anchors);
 if (!anchor) return withFile(url, { root: fallback, ...reference });
 const source = anchor.source;
 const target = new URL(withChanges(new URL(withFile(url), url.href)), url.href);
 for (const key of ['diffPath','diffLine','diffSide','diffBefore','diffAfter','diffCommit','part','pull','pullReview']) target.searchParams.delete(key);
 if (source.kind === 'working' || source.kind === 'commit' || source.kind === 'part' || source.kind === 'pull') {
  if (source.kind === 'pull') target.searchParams.set('pullReview', source.ref);
  else {
   const changed = source.kind === 'commit' ? { kind: 'commit' as const, hash: source.commit } : source.kind === 'part' ? { kind: 'task' as const, taskId: source.taskId } : source;
   const location = new URL(withChanges(target, changed), url.href);
   target.search = location.search;
   if (source.kind === 'part') {
    if (source.partId !== source.taskId) target.searchParams.set('part', source.partId);
    if (source.versions) { target.searchParams.set('diffBefore', source.versions.before); target.searchParams.set('diffAfter', source.versions.after); }
    else if (source.commitHash) target.searchParams.set('diffCommit', source.commitHash);
   }
  }
  target.searchParams.set('diffPath', reference.path);
  target.searchParams.set('diffLine', `${reference.line}${reference.endLine === undefined ? '' : '-'+reference.endLine}`);
  target.searchParams.set('diffSide', anchor.side === 'before' ? 'before' : 'after');
  return target.pathname + target.search + target.hash;
 }
 return withFile(target, { root: source, ...reference });
}
