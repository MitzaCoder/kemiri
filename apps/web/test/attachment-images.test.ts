import { expect, test } from 'bun:test';
import { loadImageOnce, type ImageEntry } from '../src/lib/chat/attachment-images.js';

// The transcript is rebuilt on every streamed token, so the same image list is offered again and again.
test('a failed or loading image is not requested again when the list is offered again', async () => {
	let reads = 0;
	let release: () => void = () => {};
	const gate = new Promise<void>(resolve => { release = resolve; });
	const entries: Record<string, ImageEntry> = {};
	const request = (key: string, read: () => Promise<Response>) => loadImageOnce(entries[key], key, 'attachments/a', 'image/png', () => { reads++; return read(); });
	const failing = () => Promise.reject(new Error('offline'));
	const slow = async () => { await gate; return new Response(new Uint8Array([1])); };

	// failed
	const first = request('failed-key', failing);
	expect(first).toBeDefined();
	entries['failed-key'] = { status: 'loading' };
	expect(request('failed-key', failing)).toBeUndefined();
	await first!.catch(() => { entries['failed-key'] = { status: 'failed' }; });
	for (let rebuild = 0; rebuild < 5; rebuild++) expect(request('failed-key', failing)).toBeUndefined();
	expect(reads).toBe(1);

	// loading
	const pending = request('slow-key', slow);
	entries['slow-key'] = { status: 'loading' };
	expect(request('slow-key', slow)).toBeUndefined();
	release();
	await pending;
	expect(reads).toBe(2);
});
