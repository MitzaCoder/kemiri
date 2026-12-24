import { expect, test } from 'bun:test';
import { showTaskReview, titleAboveBody } from '../src/lib/task-view/header.js';

test('review requires both a supported backend and at least one linked commit', () => {
	const delivery = { commits: ['a'.repeat(40)] };
	expect(showTaskReview(true, undefined)).toBe(false);
	expect(showTaskReview(true, { commits: [] })).toBe(false);
	expect(showTaskReview(false, delivery)).toBe(false);
	expect(showTaskReview(true, delivery)).toBe(true);
});

test('the bar takes the title only when its last line clears the scrollport', () => {
	const rootBounds = { top: 52 } as DOMRectReadOnly;
	const at = (bottom: number) => titleAboveBody({ rootBounds, boundingClientRect: { bottom } as DOMRectReadOnly });
	expect(at(800)).toBe(false);
	expect(at(52.5)).toBe(false);
	expect(at(52)).toBe(true);
	expect(at(-20)).toBe(true);
	expect(at(53)).toBe(false);
});
