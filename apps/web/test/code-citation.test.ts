import { describe, expect, it } from 'bun:test';
import { citationHref } from '../src/lib/code/code-citation.js';
import { codeRangeChip, hiddenCodePath } from '../src/lib/code/code-chips.js';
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
});
