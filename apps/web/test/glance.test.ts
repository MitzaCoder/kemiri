import { expect, test } from 'bun:test';
import type { ContextStats, ConversationContext, ContextUsage } from '@kemiri/protocol';
import {
	activityFacts,
	activityView,
	bigCount,
	compactTokens,
	contextBlockView,
	funFacts,
	glanceNumbers,
	quietLabel,
	sawView,
	toolBars,
	instructionsMeta,
	promptMakeup,
	skillsMeta,
	spendNumbers,
	spendTotals,
	startedLabel,
	summariesRow,
	toolsMeta,
	worthALookRow
} from '../src/lib/glance.ts';

const usage = (overrides: Partial<ContextUsage> = {}): ContextUsage => ({
	contextTokens: 412_000,
	contextWindow: 1_000_000,
	backgroundAt: 500_000,
	blockingAt: 750_000,
	compactions: 12,
	lastCompactionAt: '2026-12-01T09:00:00.000Z',
	compacting: false,
	...overrides
});

test('token counts read short, with M from a million', () => {
	expect(compactTokens(840)).toBe('840');
	expect(compactTokens(500_000)).toBe('500k');
	expect(compactTokens(1_000_000)).toBe('1M');
	expect(compactTokens(1_500_000)).toBe('1.5M');
	expect(bigCount(6240)).toBe('6,240');
	expect(bigCount(1_900_000_000)).toBe('1.9B');
	expect(bigCount(4_100_000)).toBe('4.1M');
});

test('the context block says how far the next summary is, with both marks named', () => {
	const view = contextBlockView(usage());
	expect(view).toMatchObject({ measured: true, percentLabel: '41%', tokens: '412k', window: '1M' });
	expect(view.marks.map((mark) => [mark.label, mark.percent, mark.hard])).toEqual([
		['summary starts · 500k', 50, false],
		['waits · 750k', 75, true]
	]);
	expect(view.note).toBe('88k to go before the next summary starts.');
});

test('the context block tells when a summary is due or the next message waits', () => {
	expect(contextBlockView(usage({ contextTokens: 520_000 })).note).toContain('A summary is due');
	expect(contextBlockView(usage({ contextTokens: 760_000 })).note).toBe('The next message waits for a summary.');
	expect(contextBlockView(usage({ contextTokens: null })).note).toBe('Nothing sent yet.');
	expect(contextBlockView(usage({ contextTokens: null })).percentLabel).toBe('0%');
});

test('with no model there is no window to measure', () => {
	const view = contextBlockView(usage({ contextWindow: null, backgroundAt: null, blockingAt: null }));
	expect(view.measured).toBe(false);
	expect(view.marks).toEqual([]);
});

test('the summaries row counts them and says when the last one was', () => {
	const now = Date.parse('2026-12-01T12:00:00.000Z');
	expect(summariesRow(usage(), now).value).toBe('12 so far · last 3 h ago');
	expect(summariesRow(usage({ compactions: 0, lastCompactionAt: null }), now).value).toBe('None yet');
	expect(summariesRow(usage(), now).more).toContain('500k');
});

test('the worth-a-look row is amber only for misses with no clear cause', () => {
	const totals = {
		misses: 3,
		missedTokens: 212_000,
		missedCost: 1.84,
		unexplained: 3,
		unexplainedTokens: 212_000,
		unexplainedCost: 1.84,
		lastUnexplainedAt: '2026-12-01T09:00:00.000Z'
	};
	const warn = worthALookRow(totals);
	expect(warn).toMatchObject({ label: 'Worth a look', tone: 'warn', usageLink: true });
	expect(warn?.value).toBe('3 cache misses with no clear cause · about $1.84');
	expect(warn?.more).toContain('not a bill');
	const calm = worthALookRow({ ...totals, misses: 1, unexplained: 0, unexplainedTokens: 0, unexplainedCost: 0 });
	expect(calm).toMatchObject({ label: 'Cache misses', tone: 'neutral' });
	expect(calm?.usageLink).toBeUndefined();
	expect(worthALookRow({ ...totals, misses: 0, unexplained: 0 })).toBeUndefined();
	expect(worthALookRow(undefined)).toBeUndefined();
});

test('the spend ledger adds up every model and tool, and ignores what is not a ledger', () => {
	const doc = {
		models: {
			'a/one': { input: 100, output: 50, cacheRead: 800, cacheWrite: 100, cost: { total: 1.5 } },
			'a/two': { input: 0, output: 10, cacheRead: 0, cacheWrite: 0, cost: { total: 0.25 } }
		},
		tools: { read: { input: 5, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } } }
	};
	expect(spendTotals(doc)).toEqual({ read: 1005, written: 60, cacheRead: 800, cost: 1.75 });
	expect(spendTotals({ models: {}, tools: {} })).toBeUndefined();
	expect(spendTotals(undefined)).toBeUndefined();
	expect(spendTotals({ models: { x: 'nope' } })).toBeUndefined();
	expect(spendNumbers(spendTotals(doc))).toEqual([
		{ value: '1,005', label: 'tokens read' },
		{ value: '60', label: 'tokens written' },
		{ value: '80%', label: 'read from the cache' },
		{ value: '$1.75', label: 'of work at API prices' }
	]);
	expect(spendNumbers(undefined)).toEqual([]);
});

test('facts are only told when the data says them', () => {
	expect(funFacts({})).toEqual([]);
	const facts = funFacts({
		spend: { read: 1_000_000, written: 4_100_000, cacheRead: 900_000, cost: 812 },
		usage: usage()
	});
	expect(facts).toContain('It has written about 3.1 million words: roughly 30 novels.');
	expect(facts).toContain('Nine of every ten tokens it read came from the cache.');
	expect(facts).toContain('Right now it holds about 310,000 words in mind: roughly 3 novels.');
	expect(facts).toContain('It has summarised its own history 12 times.');
	expect(funFacts({ spend: { read: 10, written: 100, cacheRead: 0, cost: 0 } })).toEqual([]);
});

const context = (overrides: Partial<ConversationContext> = {}): ConversationContext => ({
	projectId: 'project-1',
	workerId: null,
	cwd: '/work/bakery',
	projectPath: '/work/bakery',
	homeDir: '/work',
	systemPrompt: `${'x'.repeat(4000)}<available_skills>${'s'.repeat(800)}</available_skills>${'y'.repeat(400)}`,
	tools: [],
	contextFiles: [
		{ path: '/work/bakery/AGENTS.md', scope: 'project', kind: 'agents', content: 'a'.repeat(400) },
		{ path: '/work/.config/kemiri/models/m.md', scope: 'global', kind: 'model', content: 'm'.repeat(80) }
	],
	skills: [],
	...overrides
});

test('the prompt make-up splits instructions, model notes and the skills block out of the whole', () => {
	const makeup = promptMakeup(context(), 100_000);
	const by = Object.fromEntries(makeup.parts.map((part) => [part.key, part.tokens]));
	expect(by.instructions).toBe(100);
	expect(by.model).toBe(20);
	expect(by.skills).toBe(Math.ceil(('<available_skills></available_skills>'.length + 800) / 4));
	expect(makeup.tokens).toBe(Math.ceil(context().systemPrompt.length / 4));
	expect(makeup.parts.reduce((sum, part) => sum + part.tokens, 0)).toBe(makeup.tokens);
	expect(makeup.tokensLabel).toBe(`about ${compactTokens(makeup.tokens)} tokens`);
	expect(makeup.shareLabel).toBe('1% of the window');
	expect(promptMakeup(context(), null).shareLabel).toBe('');
});

test('row summaries read as one short line', () => {
	expect(instructionsMeta(3, '4.8 KB')).toBe('3 files · 4.8 KB');
	expect(instructionsMeta(1, '2.0 KB')).toBe('1 file · 2.0 KB');
	expect(instructionsMeta(0, '0 B')).toBe('none');
	expect(skillsMeta(31, 2, 0)).toBe('31 offered · 2 read');
	expect(skillsMeta(31, 2, 4)).toBe('31 offered · 2 read · 4 held back');
	expect(toolsMeta(24, 6)).toBe('24 in 6 groups');
	expect(toolsMeta(3, 1)).toBe('3 in 1 group');
});

test('a start reads as today at a time, yesterday or a date', () => {
	const now = new Date(2026, 11, 17, 16, 0).getTime();
	expect(startedLabel(new Date(2026, 11, 17, 14, 2).toISOString(), now)).toMatch(/^Started today at /);
	expect(startedLabel(new Date(2026, 11, 16, 23, 0).toISOString(), now)).toBe('Started yesterday');
	expect(startedLabel(new Date(2026, 8, 14, 12, 0).toISOString(), now)).toBe('Started 14 September');
	expect(startedLabel('not a date', now)).toBeUndefined();
});

const stats = (overrides: Partial<ContextStats> = {}): ContextStats => ({
	startedAt: '2026-09-10T10:00:00.000Z',
	requests: 6240,
	toolCalls: 9870,
	topTools: [
		{ name: 'board', count: 2410 },
		{ name: 'read', count: 980 }
	],
	workersStarted: 318,
	messagesSinceSummary: 118,
	toolCallsSinceSummary: 2310,
	summaryTimes: ['2026-12-01T01:00:00.000Z', '2026-12-01T06:00:00.000Z', '2026-12-01T09:00:00.000Z'],
	savedByCache: 4860,
	...overrides
});

test('the figures come in the design order from the ledger and the stats together', () => {
	const now = Date.parse('2026-12-16T10:00:00.000Z');
	const spend = { read: 1_900_000_000, written: 4_100_000, cacheRead: 1_824_000_000, cost: 812 };
	expect(glanceNumbers(spend, stats(), now).map((number) => `${number.value} ${number.label}`)).toEqual([
		'97 days old',
		'6,240 requests',
		'1.9B tokens read',
		'4.1M tokens written',
		'96% read from the cache',
		'$812 of work at API prices',
		'$4,860 saved by the cache',
		'318 workers started',
		'9,870 tool calls'
	]);
	expect(glanceNumbers(undefined, undefined, now)).toEqual([]);
	expect(glanceNumbers(undefined, stats({ savedByCache: null, workersStarted: 0 }), now).map((n) => n.label)).toEqual([
		'old',
		'requests',
		'tool calls'
	]);
});

test('the summaries row tells what happened since and when the latest ones were', () => {
	const now = Date.parse('2026-12-01T12:00:00.000Z');
	const row = summariesRow(usage(), now, stats());
	expect(row.more).toContain('Since the last one: 118 messages and 2,310 tool calls.');
	expect(row.more).toContain('The latest were 3 h ago, 6 h ago, 11 h ago.');
	expect(summariesRow(usage({ compactions: 0, lastCompactionAt: null }), now, stats({ summaryTimes: [] })).more).toContain('So far:');
});

test('requests a day become bars with the busiest marked, and quiet stretches read plainly', () => {
	const days = Array.from({ length: 30 }, (_, index) => ({ day: `2026-11-${String(index + 1).padStart(2, '0')}`, requests: index === 12 ? 412 : 40 }));
	const view = activityView({ days, busiest: { day: '2026-11-13', requests: 412 }, longestQuietMs: 19 * 3_600_000, contextOverTime: [] });
	expect(view?.bars).toHaveLength(30);
	expect(view?.bars.filter((bar) => bar.peak)).toHaveLength(1);
	expect(view?.peak).toBe('Busiest: 13 Nov, 412 requests');
	expect(activityView({ days: days.map((day) => ({ ...day, requests: 0 })), busiest: null, longestQuietMs: null, contextOverTime: [] })).toBeUndefined();
	expect(activityFacts({ days, busiest: { day: '2026-11-13', requests: 412 }, longestQuietMs: 19 * 3_600_000, contextOverTime: [] })).toEqual([
		'Its busiest day was 13 Nov, with 412 requests.',
		'Its longest quiet stretch was 19 hours.'
	]);
	expect(quietLabel(3 * 86_400_000)).toBe('3 days');
	expect(toolBars(stats())).toEqual([
		{ name: 'board', count: '2,410', share: 100 },
		{ name: 'read', count: '980', share: (980 / 2410) * 100 }
	]);
});

test('the week sawtooth draws the line, its fill and the soft limit', () => {
	const points = [0, 1, 2, 3, 4].map((index) => ({ at: index * 1000, tokens: [100_000, 400_000, 480_000, 90_000, 200_000][index]! }));
	const view = sawView(points, usage());
	expect(view?.line.startsWith('M0.0 ')).toBe(true);
	expect(view?.area.endsWith('Z')).toBe(true);
	expect(view?.guide).toBeGreaterThan(0);
	expect(sawView(points.slice(0, 2), usage())).toBeUndefined();
	expect(sawView(undefined, usage())).toBeUndefined();
});
