import { describe, expect, it } from 'bun:test';
import { diffComparisonFromUrl, withChanges } from '../src/lib/code/project-changes.js';
import { citationHref } from '../src/lib/code/code-citation.js';
import { codeRangeChip, hiddenCodePath, codeChipsForMessage, draftCodeAnchors, openFileChipKey, restoredMessageCodeAnchors } from '../src/lib/code/code-chips.js';
import { codeLineDocument } from '../src/lib/code/code-review.js';
import type { CodeContextAnchor } from '@kemiri/protocol';
const root = { kind: 'project' } as const;
const url = new URL('https://example.test/project?file=other.ts');
const reference = {path: 'src/example.ts',line: 3,endLine:4};
describe('code chips', () => {
 it('keeps the exact range and omits large quotes', () => {
  expect(codeRangeChip(codeLineDocument('one\ntwo\nthree'), 'a.ts', root, 'file', 2, 3)).toMatchObject({quotedText:'two\nthree',startLine:2,endLine:3});
  expect(codeRangeChip(codeLineDocument('x'.repeat(4001)), 'a.ts', root, 'file', 1, 1).quotedText).toBeUndefined();
  expect(hiddenCodePath('.private/file.ts')).toBe(true);
  expect(hiddenCodePath('src/credentials.json')).toBe(true);
 });
 it('opens the diff side that contains the cited range, not a working file', () => {
  const source = {kind:'working',root} as const;
  const anchors: CodeContextAnchor[] = [{path:reference.path,source,side:'before',startLine:3,endLine:3},{path:reference.path,source,side:'after',startLine:3,endLine:4}];
  expect(citationHref(url,reference,anchors,root)).toBe('/project?changes=working&root=project&diffPath=src%2Fexample.ts&diffLine=3-4&diffSide=after');
  expect(citationHref(url,reference,[anchors[0]!],root)).toContain('diffSide=before');
 });
 it('keeps the source checkout or task part', () => {
  expect(citationHref(url,reference,[{path:reference.path,source:{kind:'worker',workerId:'w'}}],root)).toContain('root=worker%3Aw');
  expect(citationHref(url,reference,[{path:reference.path,source:{kind:'part',taskId:'T1',partId:'T2'},side:'after'}],root)).toContain('changes=T1&part=T2');
 });
 it('preserves exact historical comparison hashes on a task part citation', () => {
  const versions = {before:'a'.repeat(40),after:'b'.repeat(40)};
  const href = citationHref(url, reference, [{path:reference.path,source:{kind:'part',taskId:'T1',partId:'T2',versions},side:'before'}],root);
  const linked = new URL(href,url);
  expect(diffComparisonFromUrl(linked)).toEqual({versions});
  expect(linked.searchParams.get('part')).toBe('T2');
  expect(linked.searchParams.get('diffSide')).toBe('before');
  expect(diffComparisonFromUrl(new URL(withChanges(linked),url))).toBeUndefined();
  expect(diffComparisonFromUrl(new URL('https://example.test/?diffBefore=abc&diffAfter=def'))).toBeUndefined();
  const single = citationHref(url,reference,[{path:reference.path,source:{kind:'part',taskId:'T1',partId:'T1',commitHash:versions.after}}],root);
  expect(diffComparisonFromUrl(new URL(single,url))).toEqual({commitHash:versions.after});
 });
});

describe('automatic file chip', () => {
 const first: CodeContextAnchor = {path:'src/first.ts',source:root};
 const second: CodeContextAnchor = {path:'src/second.ts',source:root};
 const ask = codeRangeChip(codeLineDocument('first\nsecond'), first.path, root, 'file', 2, 2);
 it('discards legacy automatic draft references but retains selected ranges on reload and remote draft sync', () => {
  const draft = draftCodeAnchors([first, ask, second]);
  expect(draft).toEqual([ask]);
  expect(codeChipsForMessage(draft, first)).toEqual([ask, first]);
  expect(codeChipsForMessage(draft, second)).toEqual([ask, second]);
  expect(codeChipsForMessage(draft, undefined)).toEqual([ask]);
  expect(draft).toEqual([ask]); // viewing and sending never mutate the stored draft
 });
 it('allows removing the current file without removing Ask chips', () => {
  expect(codeChipsForMessage([ask], first, openFileChipKey(first))).toEqual([ask]);
  expect(codeChipsForMessage([ask], second, openFileChipKey(first))).toEqual([ask, second]);
 });
 it('preserves a whole-file reference explicitly restored from a queued message without duplicating it', () => {
  const restored = restoredMessageCodeAnchors([first, ask]);
  expect(draftCodeAnchors(restored)).toEqual(restored);
  expect(codeChipsForMessage(restored, first)).toEqual(restored);
  expect(codeChipsForMessage(restored, second)).toEqual([...restored, second]);
 });
 it('never evicts a selected chip to make room for the automatic reference', () => {
  const selected = Array.from({length:8}, (_, index) => ({...ask,path:`src/file${index}.ts`}));
  expect(codeChipsForMessage(selected, first)).toEqual(selected);
 });
});
