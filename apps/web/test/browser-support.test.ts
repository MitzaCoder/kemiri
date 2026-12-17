import { expect, test } from 'bun:test';
import { anySignal, userActivationActive } from '../src/lib/browser-support.js';

test('combined signals abort with the first source, even without AbortSignal.any', () => {
	const original = (AbortSignal as { any?: unknown }).any;
	try {
		for (const native of [true, false]) {
			if (!native) (AbortSignal as { any?: unknown }).any = undefined;
			const first = new AbortController();
			const second = new AbortController();
			const combined = anySignal([first.signal, second.signal]);
			expect(combined.aborted).toBe(false);
			second.abort(new Error('second'));
			expect(combined.aborted).toBe(true);
			expect((combined.reason as Error).message).toBe('second');
			const already = new AbortController();
			already.abort();
			expect(anySignal([new AbortController().signal, already.signal]).aborted).toBe(true);
		}
	} finally {
		(AbortSignal as { any?: unknown }).any = original;
	}
});

test('a browser without user activation tracking still allows code links', () => {
	expect(userActivationActive({})).toBe(true);
	expect(userActivationActive({ userActivation: { isActive: false } })).toBe(false);
	expect(userActivationActive({ userActivation: { isActive: true } })).toBe(true);
});
