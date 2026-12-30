/** The one-page task view: section order in each state, worker counts and words, old reports and the reading place. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { createServer, type ViteDevServer } from 'vite';
import type { BoardQuestion, BoardTask, BoardTaskState, BoardTaskWorker, BoardWorkerCounts, PartsDigest, WorkerSummary } from '@kemiri/protocol';
import { taskDetailFields, taskNeedsYou } from '../src/lib/task-details.js';
import { partRows, workOnTask } from '../src/lib/task-part-rows.js';
import { checksFact, deliveryFact, linkedTasksFact, nextAsOneLine, notesFact, reportHeading, taskPageStage, timeFact } from '../src/lib/task-view/page-sections.js';
import { readingBlock } from '../src/lib/task-view/reading-place.js';
import { countWorkers, durationWords, finishedPartsHeading, minutesWords, workerCountWords, workersHeading, workersOnTask } from '../src/lib/task-workers.js';

const at = (minutes: number) => new Date(Date.UTC(2026, 5, 1, 12, minutes)).toISOString();
const now = Date.parse(at(30));
const state = (kind: BoardTaskState['kind'], extra: Partial<BoardTaskState> = {}): BoardTaskState => ({ kind, group: 'in_progress', since: at(0), refs: [], ...extra });
const working = state('working', { liveWorkSince: at(0) });
function task(id: string, overrides: Partial<BoardTask> = {}): BoardTask {
	return {
		id, title: `Bake ${id}`, revision: 1, description: `Description of ${id}`, acceptance: null, status: 'in_progress', goal: null, refs: [], blockedBy: [], blockedReason: null,
		writeScopes: [], workerIds: [], scheduleId: null, report: { now: '', results: '', next: '', revision: 0, updatedAt: null, updatedBy: null },
		snapshots: 0, order: Number(id.slice(1)), createdBy: 'user', updatedBy: 'user', createdAt: at(0), updatedAt: at(0), settledAt: null, archived: false,
		...overrides,
	};
}
const report = (sections: Partial<BoardTask['report']>): BoardTask['report'] => ({ ...task('T1').report, ...sections });
const worker = (id: number, overrides: Partial<BoardTaskWorker> = {}): BoardTaskWorker => ({
	id: `main:${id}`, name: `internal-name-${id}`, threadId: 'main', conversationId: id, title: 'Bake', model: { provider: 'demo', modelId: 'demo-1' },
	runStartedAt: at(10), state: 'working', plan: [{ text: 'Knead the dough', status: 'done' }, { text: 'Heat the oven', status: 'doing' }, { text: 'Bake it', status: 'todo' }], ...overrides,
});
const counts = (change: Partial<BoardWorkerCounts>): BoardWorkerCounts => ({ ...countWorkers([]), ...change });
type PartState = BoardTaskState['kind'];
const digest = (states: PartState[]): PartsDigest => ({
	parts: states.map((state, index) => ({ id: `T${index + 2}`, parentId: 'T1', title: `Part ${index + 1}`, state, summary: state === 'done' ? `**Result ${index + 1}**\nMore` : '', checks: { total: 0, passed: 0, failed: 0 }, notDoneCount: 0 })),
	done: states.filter(state => state === 'done').length, total: states.length, working: 0, needsOwner: 0,
});
const question: BoardQuestion = { id: 'Q1', revision: 1, taskId: 'T1', text: 'Tins or paper?', status: 'open', answer: null, kind: 'question', options: [], askedAt: at(5), answeredAt: null };

let vite: ViteDevServer;
let renderPage: (model: object) => string;
const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
beforeAll(async () => {
	Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });
	// Without a window the sanitizer is only a factory, and another test file may have loaded it so already.
	const { default: sanitizer } = await import('dompurify');
	if (!sanitizer.isSupported) Object.assign(sanitizer, sanitizer(new JSDOM().window as never));
	vite = await createServer({ root: import.meta.dir + '/..', server: { middlewareMode: true, ws: false }, logLevel: 'error' });
	const { default: RequestPartView } = await vite.ssrLoadModule('/test/fixtures/RequestPartView.svelte');
	const { render } = await vite.ssrLoadModule('svelte/server');
	renderPage = model => render(RequestPartView, { props: { model } }).body;
}, 30_000);
afterAll(async () => {
	if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
	else Reflect.deleteProperty(globalThis, 'localStorage');
	await vite.close();
});

function page(shown: BoardTask, options: { tasks?: BoardTask[]; questions?: BoardQuestion[]; files?: number; serverSendsWorkers?: boolean; projectWorkers?: WorkerSummary[]; partPage?: object } = {}): string {
	const { tasks = [], questions = [], files = 0, serverSendsWorkers = true, projectWorkers = [], partPage } = options;
	const blockers = tasks.filter(row => shown.blockedBy.includes(row.id)).map(({ id, title }) => ({ id, title }));
	return renderPage({
		partPage, task: shown, tasks: [shown, ...tasks], canClose: true, needsYou: taskNeedsYou(shown, questions, blockers.length > 0, true), questionAskedBy: () => undefined,
		fields: taskDetailFields(shown, true), taskFieldsEnabled: true, blockers, work: workOnTask({ task: shown, digest: shown.partsDigest, tasks, partProof: [], projectWorkers, serverSendsWorkers }),
		backend: { id: 'demo', name: 'host', ready: true, supports: () => false, projects: [], adminRequests: [] }, projectId: 'demo', viewTaskKey: shown.id,
		artifacts: Array.from({ length: files }, (_, index) => ({ id: `file-${index}`, name: `notes-${index}.txt`, title: `Notes ${index}`, kind: 'file', mimeType: 'text/plain', size: 10, tags: [], projectId: 'demo', taskId: shown.id, createdAt: at(1) })),
		derivedNotDone: [], decided: [], taskWorkers: [], projectWorkers, questions, feedbackEntries: [], supportsLinks: false, activeWorkersOn: (row: BoardTask) => workersOnTask(row, projectWorkers, serverSendsWorkers).length,
		taskHref: (id: string) => `/project?task=${id}`, workerTranscriptHref: (row: WorkerSummary) => `/workers/${row.id}`, registerQuoteScope: () => undefined,
	});
}
const marks = { needs: 'id="task-needs-you"', waitsFor: 'aria-label="Waits for"', request: 'data-reading-block="request"', work: 'data-task-work', files: 'data-reading-block="files"', report: 'data-task-report', notDone: 'data-reading-block="notDone"', next: 'data-reading-block="next"', details: 'id="task-details-heading"' };
/** The sections the page drew, top to bottom. */
const sections = (html: string) => Object.entries(marks).map(([name, mark]) => ({ name, position: html.indexOf(mark) })).filter(({ position }) => position >= 0).sort((a, b) => a.position - b.position).map(({ name }) => name);
/** What a reader sees or hears: no markup and no attributes, where internal names may stand in links. */
const words = (html: string) => html.replace(/<!--.*?-->/gs, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('section order', () => {
	const written = report({ results: 'The oven is warm.', notDone: 'No cake yet.' });
	const oneWorker = { workers: [worker(1)], workerCounts: counts({ working: 1, active: 1, total: 1 }) };

	test('while work runs: work, files, so far, details', () => {
		const html = page(task('T1', { state: working, report: written, ...oneWorker }), { files: 2 });
		expect(sections(html)).toEqual(['work', 'files', 'report', 'notDone', 'details']);
		expect(html).toMatch(/<h2[^>]*>So far</);
	});
	test('waiting for the reader: the question first, then as while work runs', () => {
		const html = page(task('T1', { state: state('answer_needed', { group: 'needs_you', liveWorkSince: at(0) }), report: written, ...oneWorker }), { files: 1, questions: [question] });
		expect(sections(html)).toEqual(['needs', 'work', 'files', 'report', 'notDone', 'details']);
	});
	test('finished or in review: files, result, not done, parts, details', () => {
		const parts = { partsDigest: digest(['done', 'done']), workerCounts: counts({ finished: 3, total: 3 }) };
		const done = page(task('T1', { status: 'done', state: state('done', { group: 'closed' }), report: written, ...parts }), { files: 1 });
		expect(sections(done)).toEqual(['files', 'report', 'notDone', 'work', 'details']);
		expect(done).toMatch(/<h2[^>]*>Result</);
		expect(words(done)).toContain('Two parts, all done 3 workers');
		const review = page(task('T1', { status: 'review', state: state('review', { group: 'needs_you' }), report: { ...written, next: 'Taste the bread.' }, ...parts }), { files: 1 });
		expect(sections(review)).toEqual(['needs', 'files', 'report', 'notDone', 'work', 'details']);
		expect(words(review)).toContain('Check the work Taste the bread.');
	});
	test('blocked by another task: an untinted block with that task and its workers', () => {
		const flour = task('T9', { title: 'Buy the flour', state: working, workers: [worker(3)] });
		const html = page(task('T1', { status: 'todo', state: state('blocked_by_task', { group: 'waiting', refs: ['T9'] }), blockedBy: ['T9'], report: written }), { tasks: [flour], files: 1 });
		expect(sections(html)).toEqual(['waitsFor', 'files', 'report', 'notDone', 'details']);
		expect(words(html)).toMatch(/Waits for another task Buy the flour Working ?, 1 worker/);
	});
	test('failed: the tinted card says why, once, without the worker name', () => {
		const failed = worker(1, { state: 'failed', failure: 'The oven is cold', endedAt: at(20), plan: undefined });
		const html = page(task('T1', { state: state('failed', { group: 'needs_you', sentence: { kind: 'failure', text: 'Failed: internal-name-1 failed: The oven is cold', since: at(20), refs: [] } }), workers: [failed], workerCounts: counts({ failed: 1, total: 1 }) }));
		expect(sections(html)[0]).toBe('needs');
		expect(words(html)).toContain('Needs you Failed: The oven is cold');
		expect(words(html)).not.toContain('internal-name');
	});
	test('not started: the whole request and Done when; a task with nothing says so', () => {
		const html = page(task('T1', { status: 'todo', state: state('todo', { group: 'todo' }), acceptance: 'Bread on the shelf; Oven off' }));
		expect(sections(html)).toEqual(['request', 'details']);
		expect(words(html)).toContain('Description of T1 Done when Bread on the shelf Oven off Nobody works on this yet.');
		expect(html).not.toContain('data-reading-block="details:request"');
		expect(words(page(task('T1', { status: 'todo', description: '' })))).toContain('No request was written.');
	});
	test('the stage follows live work before the stored status', () => {
		expect(taskPageStage(task('T1', { status: 'review', state: working }), false, 0)).toBe('underWay');
		expect(taskPageStage(task('T1', { status: 'done', state: working }), false, 2)).toBe('finished');
		expect(taskPageStage(task('T1', { status: 'waiting' }), false, 0)).toBe('finished');
		expect(taskPageStage(task('T1', { status: 'todo', report: written }), false, 0)).toBe('underWay');
	});
	test('headings go down one level at a time from the title', () => {
		const levels = [...page(task('T1', { state: working, report: written, ...oneWorker }), { files: 1 }).matchAll(/<h([1-6])[\s>]|aria-level="(\d)"/g)].map(match => Number(match[1] ?? match[2]));
		expect(levels[0]).toBe(1);
		levels.forEach((level, index) => { if (index) expect(level - levels[index - 1]!).toBeLessThanOrEqual(1); });
	});
});

describe('workers and parts', () => {
	const parts = digest(['done', 'working', 'working', 'blocked_by_task', 'todo', 'failed']);
	const rows = [
		task('T3', { state: working, workers: [worker(3)] }),
		task('T4', { state: working, workers: [worker(4, { state: 'quiet', quiet: { kind: 'command', text: 'Its command has printed nothing', since: at(16) } })] }),
		task('T5', { status: 'todo', state: state('blocked_by_task', { refs: ['T3'] }), blockedBy: ['T3'] }),
		task('T6', { status: 'todo', state: state('todo') }),
		task('T7', { state: state('failed'), workers: [worker(7, { state: 'failed', failure: 'No flour left', endedAt: at(20) })] }),
	];
	const request = task('T1', { state: working, partsDigest: parts, report: report({ next: 'Taste the bread.' }), workerCounts: counts({ working: 1, quiet: 1, failed: 1, finished: 1, active: 2, total: 4 }) });

	test('one list counts the workers, puts active parts first and says why the others wait', () => {
		const html = page(request, { tasks: rows });
		const text = words(html);
		expect(text).toContain('Two workers on 6 parts 1 done');
		expect(text).toMatch(/1 working 1 quiet for \S+/);
		expect(text).toContain('1 failed');
		expect([...html.matchAll(/data-work-row="(T\d)"/g)].map(match => match[1])).toEqual(['T3', 'T4', 'T7', 'T5', 'T6', 'T2']);
		expect(text).toContain('Working: Part 2 Heat the oven');
		expect(text).toMatch(/Quiet: Part 3 Its command has printed nothing since \d\d:\d\d( [AP]M)?\. Heat the oven 1 of 3 steps done/);
		expect(text).toContain('Failed: Part 6 Failed: No flour left');
		expect(text).toContain('Waits for “Bake T3”');
		expect(text).toContain('Part 1 Result 1');
		expect(text).toContain('Next Taste the bread.');
	});
	test('no internal names, step counts, zero checks or "is working … ago"', () => {
		const text = words(page(request, { tasks: rows }));
		expect(text).not.toMatch(/internal-name|\d+ steps\b(?! done)|\b0 (checks|files|done)|is working|stuck/);
	});
	test('a tick or a new pulse never moves a row; a change of state does', () => {
		const order = (tasks: BoardTask[], states = parts) => partRows({ digest: states, tasks, partProof: [], workersOf: row => row.workers ?? [] }).map(row => row.id);
		const before = order(rows);
		const ticked = rows.map(row => row.id === 'T4' ? { ...row, workers: [worker(4, { runStartedAt: at(29), pulse: { label: 'Running tests', since: at(29) } })] } : row);
		expect(order(ticked)).toEqual(before);
		const finished = { ...parts, parts: parts.parts.map(part => part.id === 'T3' ? { ...part, state: 'done' as const } : part) };
		expect(order(rows, finished)).toEqual(['T4', 'T7', 'T5', 'T6', 'T2', 'T3']);
	});
	test('one worker shows its plan open; two workers on one task get a row each, named by their step', () => {
		const solo = page(task('T1', { state: working, workers: [worker(1)], workerCounts: counts({ working: 1, active: 1, total: 1 }) }));
		expect(words(solo)).toMatch(/One worker for \S+/);
		expect(solo).toContain('aria-label="Plan steps"');
		const two = page(task('T1', { state: working, workers: [worker(1, { title: 'Bake T1' }), worker(2, { title: 'Bake T1', plan: [{ text: 'Set the table', status: 'doing' }] })], workerCounts: counts({ working: 2, active: 2, total: 2 }) }));
		expect(words(two)).toContain('Two workers 2 working Working: Heat the oven');
		expect(words(two)).toContain('Working: Set the table');
	});
	test('twenty parts fold the finished ones beyond six, never the others', () => {
		const states = Array.from({ length: 20 }, (_, index): PartState => index < 12 ? 'done' : 'todo');
		const html = page(task('T1', { partsDigest: digest(states) }));
		expect(html.match(/data-work-row=/g)).toHaveLength(8 + 6);
		expect(words(html)).toContain('Show 6 more finished parts');
	});
	test('the server counts; only an older server is counted for', () => {
		const shown = { ...request, workerCounts: counts({ working: 1, active: 1, total: 9 }) };
		expect(workOnTask({ task: shown, digest: parts, tasks: rows, partProof: [], projectWorkers: [], serverSendsWorkers: true }).counts).toBe(shown.workerCounts);
	});

	const summary = (id: string, conversationId: number, taskId: string, change: Partial<WorkerSummary> = {}): WorkerSummary => ({
		id, taskId, conversationId, threadId: 'main', title: 'Bake', status: 'running', model: { provider: 'demo', modelId: 'demo-1' }, thinkingLevel: null, isolation: 'shared', workspacePath: null,
		spawnedByCallId: null, createdAt: at(2), updatedAt: at(9), lastReport: null, failure: null, ...change,
	});
	test('an older server still gives the plan of the main worker, every running worker and their number', () => {
		const actor = { id: 'main:11:1', kind: 'worker' as const, name: 'web', threadId: 'main', conversationId: 11, runId: '1' };
		const activity = { kind: 'working' as const, text: 'web is testing', since: at(8), refs: [actor.id], actor };
		const part = task('T2', { state: { ...working, runningWork: activity, sentence: activity }, workerIds: ['web', 'tester'], live: { lines: [], plan: worker(1).plan } });
		const older = task('T1', { state: { ...working, runningWork: activity }, partsDigest: digest(['working', 'done']) });
		const projectWorkers = [summary('web', 11, 'T2'), summary('tester', 12, 'T2', { lastReport: 'Tested once.' }), summary('other', 13, 'T9')];
		const work = workOnTask({ task: older, digest: older.partsDigest, tasks: [part], partProof: [], projectWorkers, serverSendsWorkers: false });
		expect(work.ownWorkers).toEqual([]);
		expect(work.partWorkers.map(({ name, plan, runStartedAt }) => [name, plan?.length, runStartedAt])).toEqual([['tester', undefined, undefined], ['web', 3, at(2)]]);
		expect(work.counts).toMatchObject({ working: 2, quiet: 0, active: 2 });
	});
	test('words for counts and times', () => {
		expect([workersHeading(0, 6), workersHeading(1), workersHeading(3, 6), workersHeading(14, 1)]).toEqual(['No worker right now', 'One worker', 'Three workers on 6 parts', '14 workers on 1 part']);
		expect([finishedPartsHeading(6, 6, 0), finishedPartsHeading(1, 1, 0), finishedPartsHeading(4, 5, 2)]).toEqual(['Six parts, all done', 'One part, done', 'Five parts, 4 done, 2 dropped']);
		const quiet = worker(1, { state: 'quiet', quiet: { kind: 'command', text: 'Its command has printed nothing', since: at(16) } });
		expect(workerCountWords(counts({ working: 2, quiet: 1, waiting: 1, failed: 1 }), [quiet], now).map(count => count.text)).toEqual(['2 working', '1 quiet for 14 min', '1 waiting', '1 failed']);
		expect(workerCountWords(counts({ quiet: 2 }), [quiet, quiet], now).map(count => count.text)).toEqual(['2 quiet']);
		expect([minutesWords(0), minutesWords(59), minutesWords(60), minutesWords(72), minutesWords(60 * 25)]).toEqual(['under a minute', '59 min', '1 h', '1 h 12 min', '1 d 1 h']);
		expect(durationWords('not a time', now)).toBeUndefined();
	});
});

describe('linked tasks', () => {
	const row = 'data-reading-block="details:links"';
	test('parts stand only in their list; the row counts the other links', () => {
		const request = { state: working, partsDigest: digest(['working', 'todo']), subtasks: ['T2', 'T3'] };
		expect(page(task('T1', request))).not.toContain(row);
		const linked = page(task('T1', { ...request, blocks: ['T8'] }), { tasks: [task('T8')] });
		expect(linked).toContain(row);
		expect(words(linked)).toContain('Linked tasks Blocks 1');
		expect(words(linked)).not.toContain('Linked tasks 2 parts');
	});
	test('a part links to its request in the header, not in the row', () => {
		const html = page(task('T2', { parent: 'T1' }), { partPage: { requestId: 'T1', requestTitle: 'Open the bakery', position: '1 of 2' } });
		expect(html).not.toContain(row);
		expect(html).toMatch(/<a[^>]*task-request-link[^>]*href="\/project\?task=T1"|<a[^>]*href="\/project\?task=T1"[^>]*task-request-link/);
	});
	test('without that header link the row names the request', () => {
		expect(words(page(task('T2', { parent: 'T1' })))).toContain('Linked tasks Part of a request');
	});
});

describe('reports', () => {
	test('an old finding reads as a paragraph with a bold start, and nothing says What you get', () => {
		const blocks = { results: [{ kind: 'finding' as const, title: 'Your place is kept', text: 'The list moves nothing.' }, { kind: 'risk' as const, title: 'Really?', text: 'After a restart it starts at the top.' }] };
		const html = page(task('T1', { status: 'done', report: report({ results: '**Your place is kept**', blocks }) }));
		expect(words(html)).toContain('Result Your place is kept. The list moves nothing.');
		expect(html).toMatch(/<strong[^>]*>Your place is kept\.<\/strong>/);
		expect(html).toMatch(/<strong[^>]*>Really\?<\/strong>/);
		expect(html).not.toMatch(/<h\d[^>]*>Your place is kept/);
		expect(html).not.toContain('What you get');
	});
	test('a report with its own headings gets none from the page', () => {
		const own = report({ results: 'A line.\n\n### What the counter gets\n\nA list.' });
		expect(reportHeading(own, 'finished')).toBeUndefined();
		expect(reportHeading(report({ results: '**Cause:** no flour. # not a heading' }), 'underWay')).toBe('So far');
		expect(page(task('T1', { status: 'done', report: own }))).toContain('aria-label="Report"');
	});
	test('headings, text, lists and a table are drawn as written', () => {
		const blocks = { results: [
			{ kind: 'heading' as const, text: 'What customers see' }, { kind: 'text' as const, text: 'They choose a **time**.' }, { kind: 'list' as const, items: ['Bread', 'Rolls'] },
			{ kind: 'table' as const, columns: ['Day', 'Orders', 'Note'], rows: [['Friday', '120', 'Rain'], ['Saturday', '-', '']] },
		] };
		const html = page(task('T1', { status: 'done', report: report({ results: '### What customers see', blocks }) }));
		expect(html).toMatch(/<h3[^>]*>What customers see<\/h3>/);
		expect(words(html)).toContain('What customers see They choose a time . Bread Rolls Day Orders Note Friday 120 Rain Saturday -');
		expect(html).toMatch(/<th scope="col" class="[^"]*\bnumeric/);
		expect(html.match(/<th scope="row"/g)).toHaveLength(2);
		expect(html).toContain('aria-label="Report"');
	});
	test('the summary replaces the goal once finished, and stands beside it before', () => {
		const shown = { goal: 'Fresh bread at seven.', report: report({ summary: 'Bread is on the shelf.' }) };
		expect(words(page(task('T1', { status: 'done', ...shown })))).not.toContain('Fresh bread at seven.');
		expect(words(page(task('T1', shown)))).toContain('Fresh bread at seven. Bread is on the shelf.');
	});
	test('only a short Next fits in one line', () => {
		expect(nextAsOneLine(report({ next: 'Taste the bread.' }))).toBe('Taste the bread.');
		expect(nextAsOneLine(report({ next: '- Taste it' }))).toBeUndefined();
		expect(nextAsOneLine(report({ next: 'Taste it.\n\nThen sell it.' }))).toBeUndefined();
	});
});

test('each details row carries a fact', () => {
	const check = { name: 'Taste', result: 'passed' as const, at: at(0) };
	expect(checksFact([{ ...check, count: 6 }, check])).toEqual({ text: '7 passed', failed: false });
	expect(checksFact([{ ...check, count: 6 }, { ...check, result: 'failed', count: 3 }])).toEqual({ text: '1 failed, 6 passed', failed: true });
	const commits = ['a', 'b'];
	expect(deliveryFact({ commits, deployment: 'live' }, 'approve')).toBe('Live, code approved');
	expect(deliveryFact({ commits, integration: { ref: 'main', landed: 1 } }, undefined)).toBe('1 of 2 commits merged');
	expect(deliveryFact({ commits, integration: { ref: 'main', landed: 0 } }, undefined)).toBe('2 commits, not merged');
	expect(deliveryFact(undefined, 'request-changes')).toBe('Code changes requested');
	expect(notesFact({ open: 1, handling: 1, addressed: 3, dismissed: 0 }, 5)).toBe('2 notes waiting for an answer');
	expect(notesFact({ open: 0, handling: 0, addressed: 3, dismissed: 0 }, 3)).toBe('3 answered');
	expect(linkedTasksFact([{ kind: 'ledTo', items: [1] }, { kind: 'blocks', items: [1, 2] }, { kind: 'related', items: [1] }])).toBe('Blocks 2, 1 found on the way');
	expect([timeFact(36, 1, true), timeFact(undefined, 0, false), timeFact(undefined, 0, true)]).toEqual(['36 min, 1 worker', 'Nothing used yet', 'No time recorded']);
});

test('the reading place holds on to the focused block in view, otherwise to the innermost first one that did not move itself', () => {
	const blocks = [{ id: 'work', top: -200, bottom: 400 }, { id: 'row:T2', top: -200, bottom: -100 }, { id: 'row:T3', top: -100, bottom: 60 }, { id: 'row:T4', top: 60, bottom: 160 }, { id: 'files', top: 400, bottom: 900 }];
	const held = (top: number, moved: string[] = [], focused?: string) => readingBlock(blocks, { top, bottom: top + 300 }, new Set(moved), focused)?.id;
	expect([held(50), held(50, ['row:T3']), held(500), held(1000)]).toEqual(['row:T3', 'row:T4', 'files', undefined]);
	// Focus counts only on a block that is in view and stayed.
	expect([held(50, [], 'row:T4'), held(50, ['row:T4'], 'row:T4'), held(50, [], 'row:T2'), held(50, [], 'files')]).toEqual(['row:T4', 'row:T3', 'row:T3', 'row:T3']);
});
