import { describe, expect, test } from 'bun:test';
import { glanceParts, ordinal, readingLabel, readingOrderRanks, readingStart, reviewGlance } from '../src/lib/code/pull-reading.js';

const reviews = (over: Partial<Parameters<typeof reviewGlance>[0]> = {}) => ({ approvedBy: [], changesRequestedBy: [], waitingOn: [], decision: null, ...over });

describe('pull request reading on a wide screen', () => {
 test('the glance line keeps state, checks, review and size', () => {
  expect(glanceParts({ state: 'open', checks: '12 passed, 1 running', review: 'Approved by 2, waiting on 1', additions: 214, deletions: 61, files: 9 }))
   .toEqual({ state: 'Open', checks: '12 passed, 1 running', review: 'Approved by 2, waiting on 1', size: '+214 −61 in 9 files' });
  expect(glanceParts({ state: 'merged', checks: 'No checks', review: 'Approved', additions: 1, deletions: 0, files: 1 }).size).toBe('+1 −0 in 1 file');
  expect(glanceParts({ state: 'open', checks: 'No checks', review: 'No reviews yet' }).size).toBe('');
 });
 test('the review is counted, not named, in the glance', () => {
  expect(reviewGlance(reviews({ approvedBy: ['a', 'b'], waitingOn: ['c'] }))).toBe('Approved by 2, waiting on 1');
  expect(reviewGlance(reviews({ changesRequestedBy: ['a'], approvedBy: ['b'], waitingOn: ['c', 'd'] }))).toBe('Changes requested by 1, approved by 1, waiting on 2');
  expect(reviewGlance(reviews({ decision: 'review_required' }))).toBe('Needs a review');
  expect(reviewGlance(reviews())).toBe('No reviews yet');
 });
 test('the button says Start reading until reading has started, then names the file', () => {
  expect(readingLabel(false, 'filter.ts')).toBe('Start reading');
  expect(readingLabel(true, 'filter.ts')).toBe('Keep reading · filter.ts');
  expect(readingLabel(true)).toBe('Start reading');
 });
 test('Start reading goes to the first file of the pre-read order, else the first text file', () => {
  const files = [{ path: 'logo.png', binary: true }, { path: 'a.ts' }, { path: 'b.ts' }];
  expect(readingStart(['b.ts', 'a.ts'], files)).toBe('b.ts');
  expect(readingStart(['gone.ts', 'a.ts'], files)).toBe('a.ts');
  expect(readingStart([], files)).toBe('a.ts');
  expect(readingStart([], [{ path: 'logo.png', binary: true }])).toBe('logo.png');
  expect(readingStart([], [])).toBeUndefined();
 });
 test('the reading order becomes small 1-based numbers and ordinals', () => {
  expect([...readingOrderRanks(['x.ts', 'y.ts'])]).toEqual([['x.ts', 1], ['y.ts', 2]]);
  expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd']);
 });
});
