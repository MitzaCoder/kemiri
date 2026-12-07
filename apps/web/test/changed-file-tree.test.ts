import { describe, expect, test } from 'bun:test';
import { buildChangedFileTree, changedFileTotals, matchesChangedFile, middleTruncate, nextUnviewed, orderChangedFiles, type ChangedFileEntry } from '../src/lib/code/changed-file-tree.js';

const entry = (path: string, viewed = false, key = path): ChangedFileEntry => ({ key, file: {path, status:'modified', additions:2, deletions:1, binary:false}, viewed });
const pathOf = (entry: ChangedFileEntry) => entry.file.path;

describe('changed-file tree', () => {
 test('joins only single-child chains with no files and retains all descendant files', () => {
  const files = ['src/app/features/catalog/a.ts','src/app/features/catalog/nested/leaf/b.ts','src/app/features/billing/c.ts'].map(path=>entry(path));
  const tree = buildChangedFileTree(files,pathOf);
  expect(tree).toHaveLength(1);
  const root = tree[0]!;
  expect(root.kind).toBe('folder');
  if (root.kind !== 'folder') throw new Error('expected folder');
  expect(root.name).toBe('src/app/features');
  expect(root.files.map(pathOf)).toEqual([files[2]!.file.path,files[1]!.file.path,files[0]!.file.path]);
  const catalog = root.children[1]!;
  if(catalog.kind!=='folder')throw new Error('expected folder');
  expect(catalog.name).toBe('catalog');
  expect(catalog.children[0]).toMatchObject({kind:'folder',name:'nested/leaf',path:'src/app/features/catalog/nested/leaf'});
 });
 test('folder totals include viewed and hidden descendants',()=>{
  const tree=buildChangedFileTree([entry('src/a',true),entry('src/nested/b')],pathOf);
  const folder=tree[0]!;
  if(folder.kind!=='folder')throw new Error('expected folder');
  expect(changedFileTotals(folder.files)).toEqual({files:2,viewed:1,additions:4,deletions:2});
 });
 test('folders before files recursively, case-sensitive UTF-16 names, stable equal paths', () => {
  const paths=['root.ts','src/a.ts','src/z/b.ts','src/Z/a.ts','a.txt','src/a.ts','Other/x','src/é.ts','src/A.ts'];
  const files=paths.map((path,i)=>entry(path,false,String(i)));
  expect(orderChangedFiles(files,pathOf).map(row=>row.key)).toEqual(['6','3','2','8','1','5','7','4','0']);
  expect(orderChangedFiles([],pathOf)).toEqual([]);
 });
 test('middle cut preserves extension and distinguishing tail', () => {
  expect(middleTruncate('Receipt.ts',20)).toBe('Receipt.ts');
  expect(middleTruncate('CustomerPurchaseReceiptDetails.ts',18)).toBe('Custo…ptDetails.ts');
  expect(middleTruncate('A😀B😀C.ts',6)).toBe('A…C.ts');
  expect(middleTruncate('abcdef',1)).toBe('…');
  expect(middleTruncate('abcdef',0)).toBe('');
 });
 test('fuzzy filter matches full paths without reordering and keeps the selected viewed file', () => {
  const row=entry('src/billing/ReceiptDetails.spec.ts',true);
  expect(matchesChangedFile(row,'blg rdt',false)).toBe(true);
  expect(matchesChangedFile(row,'missing',false)).toBe(false);
  expect(matchesChangedFile(row,'',true)).toBe(false);
  expect(matchesChangedFile(row,'spec',true,row.key)).toBe(true);
  expect(matchesChangedFile(row,'missing',true,row.key)).toBe(false);
 });
 test('next unviewed follows full order and wraps without changing viewed marks', () => {
  const a=entry('a'),b=entry('b',true),c=entry('c');
  expect(nextUnviewed([a,b,c],a.key)).toBe(c);
  expect(nextUnviewed([a,b,c],c.key)).toBe(a);
  expect(nextUnviewed([b],b.key)).toBeUndefined();
  expect(nextUnviewed([])).toBeUndefined();
 });
});
