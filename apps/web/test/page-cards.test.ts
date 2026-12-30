import { afterAll, expect, test } from 'bun:test';
import type { HarnessClient } from '@kemiri/client';
import type { ChatPage } from '@kemiri/protocol';
import { cleanTranscript } from '../src/lib/chat/clean-transcript.ts';
import { pageMessages, placePageCards } from '../src/lib/chat/page-cards.ts';
import type { TranscriptItem } from '../src/lib/transcript.ts';

const cases = await Bun.file(new URL('../../../fixtures/chat-page-rows.json', import.meta.url)).json() as {
	name: string; items: TranscriptItem[]; pages: ChatPage[]; clean: string[]; full?: string[];
}[];
for (const { name, items, pages, clean, full } of cases) test(name, () => {
	const rows = cleanTranscript(items);
	expect(placePageCards(rows, rows, pages).map(row => row.kind === 'fold' ? 'fold' : row.key)).toEqual(clean);
	if (full) expect(placePageCards(items, rows, pages, true).map(row => row.key)).toEqual(full);
});

test('a message still waiting on this device folds the card, whatever its clock says', () => {
	const page = cases[0]!.pages[0]!;
	const items = [...cases[0]!.items.slice(0, 2), { ...cases[0]!.items[0]!, key: 'waiting', timestamp: 1, waiting: { state: 'waiting' } } as unknown as TranscriptItem];
	const rows = cleanTranscript(items);
	expect(pageMessages(rows).at(-1)!.owner).toBe(true);
	const placed = placePageCards(rows, rows, [page]);
	expect(placed.map(row => row.kind)).toEqual(['user', 'reply', 'pages', 'user']);
	expect(placed[2]!.kind === 'pages' && placed[2]!.card.folded).toBe(true);
});

// --- the feed: Svelte state is plain values here ---------------------------------------------------------------------
const previous = Object.getOwnPropertyDescriptor(globalThis, '$state');
Object.defineProperty(globalThis, '$state', { configurable: true, value: Object.assign((value: unknown) => value, { raw: (value: unknown) => value }) });
afterAll(() => { if (previous) Object.defineProperty(globalThis, '$state', previous); else Reflect.deleteProperty(globalThis, '$state'); });
const { ChatPageFeed } = await import('../src/lib/chat/page-feed.svelte.ts');

function fake() {
	const asked: { range: unknown; answer: (pages: ChatPage[]) => void }[] = [];
	let push: (event: unknown) => void = () => {};
	let status: (state: { status: string }) => void = () => {};
	const client = {
		connected: true,
		onChatPagesChanged: (listener: typeof push) => { push = listener; return () => {}; },
		subscribe: (listener: typeof status) => { status = listener; return () => {}; },
		listChatPages: (_project: string, _thread: string, range: unknown) => new Promise<ChatPage[]>(answer => asked.push({ range, answer })),
	} as unknown as HarnessClient;
	const settle = () => new Promise(resolve => setTimeout(resolve));
	return { client, asked, settle, push: (pages: ChatPage[], removed: string[] = []) => push({ projectId: 'p', threadId: 'main', pages, removed }), status: (value: string) => status({ status: value }) };
}
const at = (minute: number) => Date.UTC(2026, 0, 1, 10, minute);
const page = (id: string, minute: number) => ({ ...cases[0]!.pages[0]!, id: `${id}~1`, artifactId: id, at: new Date(at(minute)).toISOString() });
const ids = (pages: readonly ChatPage[]) => pages.map(entry => entry.artifactId).sort();

test('a chat asks once, then only for older history, and never again for what it has', async () => {
	const { client, asked, settle, push } = fake();
	const feed = new ChatPageFeed(client, 'p', 'main');
	feed.cover(at(10));
	feed.cover(at(10));
	expect(asked.map(entry => entry.range)).toEqual([{ since: new Date(at(10)).toISOString() }]);
	push([page('pushed', 12)]); // while the answer is on its way
	asked[0]!.answer([page('a', 11)]);
	await settle();
	expect(ids(feed.pages)).toEqual(['a', 'pushed']);
	feed.cover(at(20)); // shown again, with newer rows only
	expect(asked).toHaveLength(1);
	feed.cover(at(5));
	expect(asked[1]!.range).toEqual({ since: new Date(at(5)).toISOString(), before: new Date(at(10)).toISOString() });
	asked[1]!.answer([page('old', 6)]);
	await settle();
	expect(ids(feed.pages)).toEqual(['a', 'old', 'pushed']);
	push([page('ancient', 1)], ['a~1']);
	expect(ids(feed.pages)).toEqual(['old', 'pushed']);
	feed.stop();
});

test('after a reconnect the whole range is asked again and replaces what was there', async () => {
	const { client, asked, settle, status } = fake();
	const feed = new ChatPageFeed(client, 'p', 'main');
	feed.cover(at(10));
	asked[0]!.answer([page('deleted-meanwhile', 11)]);
	await settle();
	status('closed');
	status('ready');
	status('ready');
	expect(asked).toHaveLength(2);
	expect(asked[1]!.range).toEqual({ since: new Date(at(10)).toISOString() });
	asked[1]!.answer([page('b', 12)]);
	await settle();
	expect(ids(feed.pages)).toEqual(['b']);
	feed.stop();
});
