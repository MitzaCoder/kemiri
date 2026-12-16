import { expect, test } from 'bun:test';
import { cleanTranscript, disclosureTarget, isQuietText, stepCount, stripQuietMarker, visibleReplyText } from '../src/lib/chat/clean-transcript.ts';
import { buildTranscript, type TranscriptItem } from '../src/lib/transcript.ts';

const cases = await Bun.file(new URL('../../../fixtures/clean-chat.json', import.meta.url)).json() as {
	name: string; items: TranscriptItem[]; viewing?: string; running?: boolean; expected: unknown[]; shown?: string[];
}[];
const keys = (items: TranscriptItem[]) => items.map(item => item.key);
for (const fixture of cases) test(fixture.name, () => {
	const rows = cleanTranscript(fixture.items, fixture.viewing, fixture.running);
	expect(rows.map(row => {
		switch (row.kind) {
			case 'fold': return { fold: row.headline.key, groups: row.groups.map(group => keys(group.items)), more: row.more, start: row.start, end: row.end };
			case 'reply': return { reply: row.key, before: keys(row.before), steps: stepCount([...row.before, row.turn]) };
			case 'working': return { working: row.count };
			case 'work': return { work: keys(row.items) };
			default: return row.key;
		}
	})).toEqual(fixture.expected);
	if (fixture.shown) expect(rows.flatMap(row => row.kind === 'reply' ? [visibleReplyText(row.turn.parts)] : [])).toEqual(fixture.shown);
});

test('the quiet marker needs one short line with no question or warning, and never shows', () => {
	for (const text of ['[quiet]', ' [quiet] ', '[quiet] unison next.', '[qui', '[']) expect(isQuietText(text)).toBe(true);
	for (const text of ['', 'Done. [quiet]', '[quiet] Should I merge?', '[quiet] Warning: low disk', '[quiet] a\nb', '[quiet] Done. Next']) expect(isQuietText(text)).toBe(false);
	expect(stripQuietMarker('[quiet]  Should I merge?')).toBe('Should I merge?');
	expect(stripQuietMarker('  [quie')).toBe('');
	expect(stripQuietMarker('[1] item')).toBe('[1] item');
	expect(stripQuietMarker('Done. [quiet]')).toBe('Done. [quiet]');
});

test('prepending history preserves the gap and merged check keys', () => {
	const all = cases[0]!.items;
	const full = cleanTranscript(all)[1]!;
	const tail = cleanTranscript(all.slice(4))[0]!;
	if (full.kind !== 'fold' || tail.kind !== 'fold') throw Error('missing fold');
	expect(full.key).toBe(tail.key);
	expect(full.groups[0]!.key).toBe(tail.groups[0]!.key);
});

test('a linked answer opens both the fold and its merged checks', () => {
	const rows = cleanTranscript(buildTranscript(['[check-in]\nA', 'On track.', '[check-in]\nB'].map((text, i) => {
		const role = i === 1 ? 'assistant' : 'user';
		return { conversationId: 1, id: i + 1, kind: `pi.${role}`, model: [{ role, content: [{ type: 'text', text }] }] };
	}), undefined, { entryAnchor: 2 }));
	const row = rows[0]!;
	if (row.kind !== 'fold') throw Error('missing fold');
	expect(disclosureTarget(row.groups.flatMap(group => group.items))).toBe('entry-2');
	expect(disclosureTarget(row.groups[0]!.items)).toBe('entry-2');
});

test('incoming and outgoing links expand the correct disclosure', () => {
	const fixture = cases[1]!;
	const [reply, fold] = cleanTranscript(fixture.items, fixture.viewing);
	if (reply?.kind !== 'reply' || fold?.kind !== 'fold') throw Error('missing reply or fold');
	expect(disclosureTarget(reply.before, 'sent')).toBe('sent');
	expect(disclosureTarget(fold.groups[0]!.items, 'in')).toBe('in');
});

test('a live check becomes a visible reply once it is substantive', () => {
	for (const text of ['Testing. Found a problem.', 'x'.repeat(81), 'Worker failed.', 'Please choose a branch.']) {
		const rows = cleanTranscript([{ kind: 'checkin', key: 'c', body: 'task T1' },
			{ kind: 'turn', key: 'a', streaming: true, parts: [{ type: 'text', key: 'p0', text }] }], 'main', true);
		expect(rows.map(r => r.kind)).toEqual(['fold', 'reply']);
	}
});

test('a work-log link renders its tool through both the check-in and steps disclosures', async () => {
	const { createServer } = await import('vite');
	const { mkdtemp, rm } = await import('node:fs/promises');
	const { tmpdir } = await import('node:os');
	const directory = await mkdtemp(`${tmpdir()}/kemiri-chat-links-`);
	const vite = await createServer({ root: import.meta.dir + '/..', cacheDir: directory, server: { middlewareMode: true, hmr: false }, logLevel: 'error' });
	try {
		const { default: TranscriptColumn } = await vite.ssrLoadModule('/src/lib/components/chat/TranscriptColumn.svelte');
		const { render } = await vite.ssrLoadModule('svelte/server');
		for (const checked of [false, true]) for (const linked of [false, true]) {
			const items = buildTranscript([
				{ id: 1, conversationId: 1, kind: 'pi.user', model: [{ role: 'user', content: checked ? '[check-in]\nA' : '' }] },
				{ id: 2, conversationId: 1, kind: 'pi.assistant', model: [{ role: 'assistant', content: [{ type: 'toolCall', id: 'one', name: 'read', arguments: { path: 'example.ts' } }] }] },
				{ id: 3, conversationId: 1, kind: 'pi.assistant', model: [{ role: 'assistant', content: [], stopReason: checked ? 'stop' : 'aborted' }] },
			], undefined, linked ? { entryAnchor: 2 } : {});
			const html = render(TranscriptColumn, { props: { clean: true, items } }).body;
			expect(html.includes('id="entry-2"')).toBe(linked);
			expect(html.includes('example.ts')).toBe(linked);
		}
	} finally { await vite.close(); await rm(directory, { recursive: true, force: true }); }
}, 20_000);

test('labels override conflicting prefixes; only exact quiet replies fold on new checks and reports', () => {
	function rows(harnessInput: string | undefined, reply: string, text = '[board] moved') {
		return cleanTranscript(buildTranscript([
			{ conversationId: 1, id: 1, kind: 'pi.user', data: { harnessInput, sourceId: 'reader' }, model: [{ role: 'user', content: text }] },
			{ conversationId: 1, id: 2, kind: 'pi.assistant', model: [{ role: 'assistant', content: [{ type: 'text', text: reply }] }] },
		])).map(row => row.kind === 'fold' ? row.headline.kind : row.kind);
	}
	for (const kind of ['checkin', 'report']) {
		expect(rows(kind, '[quiet]')).toEqual([kind]);
		expect(rows(kind, 'Done.')).toEqual([kind, 'reply']);
		expect(rows(kind, '[quiet] Should I merge?')).toEqual([kind, 'reply']);
		expect(rows(kind, '[quiet] unison next.')).toEqual([kind]);
	}
	expect(rows('owner', '[quiet]')).toEqual(['user']);
	expect(rows('failure', '[quiet]')).toEqual(['report']);
	expect(rows('reports', '[quiet]')).toEqual(['reports']);
	expect(rows('message', '[quiet]')).toEqual(['thread']);
	expect(rows(undefined, 'Progressing.', '[check-in]\nA')).toEqual(['checkin']);
});


test('an open question cannot hide a new run or its live steps', () => {
	const call = { type: 'tool', key: 'p', callId: '1', name: 'read', status: 'running', diagnostics: [] } as const;
	const turn = { kind: 'turn' as const, key: 'live', parts: [{ ...call, diagnostics: [] }] };
	expect(cleanTranscript([turn], 'main', true, true)).toMatchObject([
		{ kind: 'working', count: 1, status: 'Reading files…', items: [turn] }
	]);
	const done = { ...turn, parts: [{ ...call, diagnostics: [], status: 'done' as const }] };
	expect(cleanTranscript([done], 'main', true)[0]).toMatchObject({ status: 'Thinking…', count: 1 });
	expect(cleanTranscript([done])[0]?.kind).toBe('work');
});
