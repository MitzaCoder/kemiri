/**
 * Synthetic backend for the task page: an invented bakery with one task in every state the page draws, including several
 * workers on one request, twenty parts, two workers on one task and an old Markdown report. Quiet workers turn quiet two minutes after the
 * start. Run from the repository root with Bun. DEMO_ORIGINS lists the web origins allowed to use it, DEMO_PICTURES a folder of PNG and WebM files to attach.
 * SIGUSR1 finishes the part "Print the pick-up list"; SIGUSR2 ticks a plan step of the web shop part; SIGHUP saves a
 * picture for the Android part.
 */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import { LiveDoc, type TaskId } from '@earendil-works/pi-durable';
import type { BoardActivityActor, BoardTaskInput } from '@kemiri/protocol';
import { addDecision, askQuestion, coordinatorWriter, foldTaskLiveIn, openBoard, saveTask, settleQuestion, workerWriter, writeReportIn, type ReportWrite } from '../src/board.ts';
import { activityTracking, endActivitySource } from '../src/task-activity.ts';
import { WorkersDoc } from '../src/workers.ts';
import { createSetup, TestClient } from '../test/support.ts';

const setup = await createSetup({ allowedOrigins: (process.env.DEMO_ORIGINS ?? 'http://localhost:5210').split(','), terminals: false });
setup.faux.setResponses(Array.from({ length: 40 }, () => fauxAssistantMessage('Synthetic demo ready.')));
const client = await TestClient.open(setup.server);
await client.hello();
const added = await client.request({ type: 'projects.add', path: setup.projectDir });
if (added.type !== 'projects.add') throw new Error('Could not add the synthetic project');
const projectId = added.project.id;
await client.request({ type: 'projects.configure', projectId, name: 'Lumen Bakery', coordinatorModel: { provider: 'faux', modelId: 'faux-1' } });
const { runtime } = await setup.server.manager.open(projectId);
const mainId = runtime.conversation.id;
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
let serial = 0;
const commit = <Result>(change: Parameters<typeof runtime.harness.commit<Result>>[0]) => runtime.harness.commit(change, BACKGROUND_CONTEXT);

type TaskSeed = Partial<BoardTaskInput> & { title: string };
async function addTask(seed: TaskSeed): Promise<string> {
	return commit(async tx => saveTask(await openBoard(tx, mainId), {
		task: { description: '', acceptance: null, status: 'todo', blockedBy: [], blockedReason: null, writeScopes: [], ...seed },
		author: 'user', now: at(0),
	}).after.id);
}
const setStatus = (taskId: string, change: Partial<BoardTaskInput>) => commit(async tx => {
	const board = await openBoard(tx, mainId);
	const { title, description, acceptance, blockedBy, blockedReason, writeScopes, status, goal, revision } = board.tasks.find(row => row.id === taskId)!;
	saveTask(board, { taskId, expectedRevision: revision, task: { title, description, acceptance, blockedBy, blockedReason, writeScopes, status, goal, ...change }, author: 'user', now: at(0) });
});
const report = (taskId: string, write: Partial<ReportWrite>, by = coordinatorWriter('main')) => commit(tx => writeReportIn(tx, mainId, {
	taskId, sections: {}, by, ...write,
}, `task-page-demo:${++serial}`, at(0), { store: setup.server.artifacts, projectId }));

/** Workers whose command printed nothing since they started, and the ones that wait for an approval. */
const silentConversations = new Set<number>();
const approvalConversations = new Map<number, string>();
const demoStart = Date.now();
setup.server.commandMeter.running = (_projectId, conversationId) => [{ startedAt: demoStart, reportsOutput: true, ...(silentConversations.has(conversationId) ? {} : { lastOutputAt: Date.now() }) }];
// The real queue needs sign-in, which this backend does without. Only the wait it reports matters here.
setup.server.manager.admin = { close() {}, refresh() {}, waitOf: (_projectId: string, conversationId: number) => {
	const since = approvalConversations.get(conversationId);
	return since ? { kind: 'approval', text: 'your approval of an administrator command', since } : undefined;
} } as unknown as typeof setup.server.manager.admin;

const actors = new Map<string, { actor: BoardActivityActor; taskId: string; conversationId: number }>();
/** Registers a worker with a transcript, a plan and results, without starting a real one. */
async function startWorker(taskId: string, name: string, options: {
	model: string; minutes: number; plan?: string[]; stepsDone?: number; command?: string; silent?: boolean; waitsForApproval?: boolean; results?: [minutesAgo: number, text: string][];
}): Promise<void> {
	const fixture = await runtime.harness.createConversation({ ownership: { kind: 'ownerless' } }, BACKGROUND_CONTEXT);
	if (options.silent) silentConversations.add(fixture.id);
	if (options.waitsForApproval) approvalConversations.set(fixture.id, at(3));
	const actor = await commit(async tx => {
		const call = fauxToolCall('bash', { command: 'bun test shop', intent: options.command ?? 'Run the shop tests' });
		const entry = await tx.appendEntry(fixture.id, { kind: 'pi.assistant', model: [fauxAssistantMessage([call], { stopReason: 'toolUse' })] });
		const live = await tx.doc(LiveDoc, fixture.id);
		live.run = { first: entry.id, taskId: 1 as TaskId, inputs: [], turns: 0 };
		live.tools = [{ callId: call.id, name: call.name, status: 'running', taskId: 2 as TaskId }];
		const actor = { id: `main:${fixture.id}:${entry.id}`, kind: 'worker', name, threadId: 'main', conversationId: fixture.id, runId: String(entry.id) } as const;
		const board = await openBoard(tx, mainId);
		const task = board.tasks.find(row => row.id === taskId)!;
		if (!task.workerIds.includes(name)) task.workerIds.push(name);
		activityTracking(board, taskId).sources[actor.id] = { actor, state: 'running', since: at(options.minutes), title: task.title };
		(await tx.doc(WorkersDoc, mainId)).workers[name] = {
			id: name, title: task.title, conversationId: fixture.id, status: 'running', taskId,
			isolation: 'shared', workspacePath: null, model: { provider: 'faux', modelId: options.model }, thinkingLevel: null,
			spawnedByCallId: null, createdAt: at(options.minutes), updatedAt: at(0), lastReport: null, failure: null, anchorTaskId: 1,
		};
		return actor;
	});
	actors.set(name, { actor, taskId, conversationId: fixture.id });
	for (const [minutesAgo, addResult] of options.results ?? []) {
		await commit(tx => writeReportIn(tx, mainId, { taskId, sections: {}, addResult, by: workerWriter('main', name) }, `task-page-demo:${++serial}`, at(minutesAgo)));
	}
	if (options.plan) await report(taskId, { planUpdate: {
		plan: options.plan.map((text, index) => ({ text, status: index < (options.stepsDone ?? 0) ? 'done' : index === (options.stepsDone ?? 0) ? 'doing' : 'todo' })),
	} }, workerWriter('main', name));
}
async function finishWorker(name: string, summary: string): Promise<void> {
	const { actor, taskId, conversationId } = actors.get(name)!;
	await report(taskId, { blocks: { summary: [{ kind: 'outcome', text: summary }] } });
	await commit(async tx => {
		const board = await openBoard(tx, mainId);
		const live = await tx.doc(LiveDoc, conversationId as never);
		delete live.run;
		delete live.tools;
		(await tx.doc(WorkersDoc, mainId)).workers[name]!.status = 'done';
		endActivitySource(activityTracking(board, taskId), actor.id, at(0));
		await foldTaskLiveIn(tx, mainId, board, taskId, actor.id, 'reported', at(0));
	});
	await setStatus(taskId, { status: 'done' });
}

async function failWorker(name: string, failure: string): Promise<void> {
	const { actor, taskId, conversationId } = actors.get(name)!;
	await commit(async tx => {
		const live = await tx.doc(LiveDoc, conversationId as never);
		delete live.run;
		delete live.tools;
		const worker = (await tx.doc(WorkersDoc, mainId)).workers[name]!;
		worker.status = 'failed';
		worker.failure = failure;
		Object.assign(activityTracking(await openBoard(tx, mainId), taskId).sources[actor.id]!, { state: 'failed', since: at(0), failure });
	});
}

const pictures = process.env.DEMO_PICTURES;
const fallbackPicture = new URL('./fixtures/booking-replay.png', import.meta.url).pathname;
async function attach(taskId: string, files: [file: string, title: string, note: string, tags: string[]][]): Promise<void> {
	for (const [file, title, note, tags] of files) {
		const sourcePath = join(setup.projectDir, `${++serial}-${file.endsWith('.webm') && !pictures ? file.replace('.webm', '.png') : file}`);
		await Bun.write(sourcePath, Bun.file(pictures ? join(pictures, file) : fallbackPicture));
		await setup.server.artifacts.save({ projectId, sourcePath, title, note, tags, threadId: 'main', workerId: null, taskId });
	}
}

const orderAhead = {
	title: 'Let customers order ahead and pick up their bread without standing in line',
	goal: 'Customers choose a time, pay, and find their bag ready.',
	description: 'Customers stand in line on Saturday for bread they already know they want. Let them order ahead, choose when they come, and find the bag ready. It has to work in the web shop and in the app.',
	acceptance: 'A customer can choose and change a pick-up time; A full time cannot be sold twice; The counter has its list before opening',
} satisfies TaskSeed;
const webPlan = ['Read how the basket works today', 'Draw the times as a grid', 'Keep the chosen time while paying', 'Show full times as taken, with the next free one', 'Test with the keyboard and a narrow window', 'Take pictures and hand over'];

/** The same request twice: once with everybody at work, once waiting for an answer. */
async function seedOrderAhead(suffix: string, androidWorks: boolean) {
	const request = await addTask({ ...orderAhead, status: 'in_progress' });
	const part = (title: string, extra: Partial<BoardTaskInput> = {}) => addTask({ title, parent: request, ...extra });
	const server = await part('Save pick-up orders and times on the server', { status: 'in_progress' });
	const web = await part('Let customers choose a pick-up time in the web shop', { status: 'in_progress' });
	const android = await part('The same choice in the Android app', { status: 'in_progress' });
	const list = await part('Print the pick-up list for the counter every morning, sorted by time and with the allergy notes on top', { status: 'in_progress' });
	const remind = await part('Send a reminder an hour before pick-up', { blockedBy: [web] });
	await part('Check everything on a busy Saturday with 400 orders', { blockedBy: [web, android, list, remind] });
	await startWorker(server, `oven${suffix}`, { model: 'sonnet-5', minutes: 78 });
	await report(server, { mergeChecks: [{ name: 'Orders survive a restart', result: 'passed', count: 6 }, { name: 'A time cannot be sold twice', result: 'passed', count: 3 }] });
	await finishWorker(`oven${suffix}`, 'Orders keep their pick-up time, also after a restart.');
	await startWorker(web, `rye${suffix}`, { model: 'opus-5.6', minutes: 24, command: 'Run the shop tests', plan: webPlan, stepsDone: 3,
		results: [[15, 'The grid of times works, and three layouts are saved to compare.'], [6, 'The chosen time now survives a payment that fails and is tried again.']] });
	if (androidWorks) await startWorker(android, `spelt${suffix}`, { model: 'gpt-6.3', minutes: 52, silent: true, command: 'Run the pick-up tests in the emulator', stepsDone: 4,
		plan: ['Bring over the times from the server', 'Build the grid of times', 'Keep the time while paying', 'Fit large text on a small phone', 'Run the pick-up tests in the emulator'],
		results: [[16, 'Large text fits on the smallest phone without cutting a time.']] });
	await startWorker(list, `malt${suffix}`, { model: 'sonnet-5', minutes: 9, command: 'Print an example list', stepsDone: 2,
		plan: ['Agree on what the counter needs to see', 'Sort by time and put allergies first', 'Print it at six, or when somebody asks', 'Test an empty morning and a full one'],
		results: [[3, 'Allergy notes print first and in bold.']] });
	await report(request, {
		blocks: { results: [
			{ kind: 'outcome', text: 'Orders with a pick-up time are saved and safe. The web shop shows the times, and the app follows it closely.' },
			{ kind: 'outcome', text: 'A time is **fifteen minutes** long and takes twelve orders, as you asked.' },
		], next: [{ kind: 'nextAction', text: 'General merges the web shop part, then starts the reminder.' }] },
		mergeChecks: [{ name: 'The basket keeps its bread', result: 'passed', count: 9 }],
	});
	await attach(request, [
		['slots-a.png', 'Three ways to show pick-up times', 'The grid is the recommended one.', ['web', 'light']],
		['shop-b.png', 'Choosing a pick-up time in the web shop', 'Before.', ['web', 'light', 'before']],
		['shop-a.png', 'Choosing a pick-up time in the web shop', 'After.', ['web', 'light', 'after']],
		['phone-a.png', 'Pick-up times in the Android app', '', ['android', 'phone', 'light']],
	]);
	await attach(android, [['phone-a.png', 'Large text on a small phone', '', ['android', 'phone', 'light']]]);
	await commit(async tx => {
		const board = await openBoard(tx, mainId);
		const question = askQuestion(board, { text: 'How long is one pick-up time?', options: ['Ten minutes', 'Fifteen minutes'], taskId: request, threadId: 'main', now: at(90) });
		settleQuestion(board, { questionId: question.id, answer: 'Fifteen minutes. Ten was too tight for the counter.', now: at(80), actor: 'user' });
		addDecision(board, { text: 'One time takes twelve orders.', why: 'The counter can pack twelve bags in fifteen minutes.', taskId: request, threadId: 'main', now: at(70) });
	});
	return { request, web, android };
}
const crew = await seedOrderAhead('', true);
const needs = await seedOrderAhead('-2', false);
await commit(async tx => { askQuestion(await openBoard(tx, mainId), {
	text: 'Until when may a customer still cancel?\n\nThe counter bakes to order from five in the morning. A later limit means some bread is thrown away.', options: [],
	choices: [
		{ label: 'Until 18:00 the day before', effect: 'Nothing is baked for nobody. Late changes go by phone.', recommended: true },
		{ label: 'Until one hour before pick-up', effect: 'Friendlier, and about six loaves a week are lost.' },
		{ label: 'No cancelling', effect: 'Simplest. Customers can still move the time.' },
	], taskId: needs.request, threadId: 'main', now: at(4),
}); });

/** One worker in each state. */
const mixed = await addTask({ title: 'Get the summer market stall ready', goal: 'The stall opens on the first Saturday of June.', status: 'in_progress' });
for (const [title, name, options] of [
	['Choose the bread for warm days', 'stall-1', { minutes: 14, stepsDone: 1 }],
	['Print the price signs', 'stall-2', { minutes: 26, stepsDone: 2, silent: true }],
	['Set up the card reader', 'stall-3', { minutes: 11, stepsDone: 1, waitsForApproval: true }],
	['Order the paper bags', 'stall-4', { minutes: 8, stepsDone: 0 }],
] as const) {
	const part = await addTask({ title, parent: mixed, status: 'in_progress' });
	await startWorker(part, name, { model: 'sonnet-5', plan: ['Read the notes from last year', 'Prepare it', 'Try it at the stall'], ...options });
}
await failWorker('stall-4', 'The model did not answer after five tries.');

const listJump = {
	title: 'Stop the order list from jumping to the top when a new order arrives while somebody is reading it',
	description: 'When I read an order and a new one comes in, the list jumps to the top. I lose my place, ten times each morning.',
	goal: 'The counter can read an order to the end.', acceptance: 'The list stays where it is; New orders still show at once',
} satisfies TaskSeed;
const solo = await addTask({ ...listJump, status: 'in_progress', foundWhile: crew.request });
await startWorker(solo, 'barley', { model: 'opus-5.6', minutes: 12, command: 'Run the list tests', stepsDone: 2,
	plan: ['Show the jump in a test', 'Find what moves the list', 'Keep the place when an order arrives', 'Try it on the counter tablet', 'Take before and after recordings'],
	results: [[7, 'A test now shows the jump each time.'], [2, 'The list was redrawn from the start with every new order.']] });
await attach(solo, [['jump.webm', 'Reading order 31 while three new orders come in', '', ['web', 'light']]]);

const pair = await addTask({ title: 'Move the shop to the new card reader', goal: 'Paying by card takes one tap.', description: 'Move the shop to the new card reader.', status: 'in_progress' });
await startWorker(pair, 'oat', { model: 'opus-5.6', minutes: 31, command: 'Pay with a test card', plan: ['Read the reader manual', 'Connect the reader', 'Pay with a test card'], stepsDone: 2 });
await startWorker(pair, 'corn', { model: 'sonnet-5', minutes: 8, command: 'Print a receipt', plan: ['Draw the receipt', 'Print a receipt', 'Check the tax line', 'Hand over'], stepsDone: 1 });

const review = await addTask({ ...listJump, status: 'in_progress' });
await report(review, { blocks: {
	summary: [{ kind: 'outcome', text: 'The list now stays where it is. New orders wait behind a small button at the top.' }],
	results: [
		{ kind: 'finding', title: 'Your place is kept', text: 'The list only adds the new orders and moves nothing you are reading.' },
		{ kind: 'finding', title: 'New orders still show', text: 'A button at the top says how many came in, and one tap goes there.' },
		{ kind: 'finding', title: 'Sound unchanged', text: 'The bell for a new order rings as before.' },
		{ kind: 'risk', title: 'One exception', text: 'After a restart the list still starts at the top.' },
	],
}, sections: { next: '1. Open Orders and scroll down to an older order.\n2. Send a test order from the web shop.' },
	mergeChecks: [{ name: 'The list keeps its place', result: 'passed', count: 4 }, { name: 'The bell rings once', result: 'failed', count: 1, note: 'It rang twice on the old tablet.' }] });
await attach(review, [
	['jump-b.png', 'The order list keeps its place when a new order arrives', 'Before.', ['web', 'light', 'before']],
	['jump-a.png', 'The order list keeps its place when a new order arrives', 'After.', ['web', 'light', 'after']],
	['jump.webm', 'Reading order 31 while three new orders come in', '', ['web', 'light']],
]);
await setStatus(review, { status: 'review' });

const done = await addTask({ ...orderAhead, status: 'in_progress' });
const finishedParts: [title: string, summary: string][] = [
	['Save pick-up orders and times on the server', 'Orders keep their pick-up time, also after a restart.'],
	['Let customers choose a pick-up time in the web shop', 'Customers pick a time from a grid, and full times show the next free one.'],
	['The same choice in the Android app', 'The app shows the same grid, also with large text on a small phone.'],
	['Print the pick-up list for the counter every morning', 'The counter gets its list at six, with allergy notes on top.'],
	['Send a reminder an hour before pick-up', 'Customers get one message an hour before, and a new one if they move the time.'],
	['Check everything on a busy Saturday with 400 orders', 'No time was sold twice in 400 orders.'],
];
for (const [index, [title, summary]] of finishedParts.entries()) {
	const part = await addTask({ title, parent: done, status: 'in_progress' });
	await startWorker(part, `loaf-${index + 1}`, { model: index % 2 ? 'opus-5.6' : 'sonnet-5', minutes: 20 + index * 7 });
	await finishWorker(`loaf-${index + 1}`, summary);
}
await attach(done, [
	['shop-b.png', 'Choosing a pick-up time in the web shop', 'Before.', ['web', 'light', 'before']],
	['shop-a.png', 'Choosing a pick-up time in the web shop', 'After.', ['web', 'light', 'after']],
	['phone-a.png', 'Ordering two loaves on a phone', '', ['android', 'phone', 'light']],
	['list-a.png', 'The list the counter prints at six in the morning', '', ['paper']],
	['full-a.png', 'A full morning offers the next free time', '', ['web', 'light']],
	['remind-a.png', 'The reminder an hour before pick-up', '', ['android', 'phone', 'light']],
	['report-a.png', 'Orders in each quarter of an hour on a busy Saturday', 'Four hundred orders in one morning, with no time sold twice.', ['web', 'light']],
]);
await report(done, { blocks: {
	summary: [{ kind: 'outcome', text: 'Customers can order ahead in the web shop and in the app. It is live, and a busy Saturday went through without a double booking.' }],
	notDone: [
		{ kind: 'risk', title: 'Paying at the counter', text: 'An order made ahead cannot be paid at the counter yet.' },
		{ kind: 'risk', title: 'Foreign phone numbers', text: 'The reminder was not tried with a foreign phone number.' },
	],
}, sections: { results: '### What customers see\n\nAfter the basket they choose a time from a grid. A full time is grey and names the next free one. They can **change the time** until 18:00 the day before.\n\nAn hour before pick-up they get one message with a code for the counter.\n\n### What the counter gets\n\nA list at six in the morning, sorted by time, with allergy notes on top. It can be printed again at any moment.\n\n### The busy Saturday\n\n| | Before | Now |\n| --- | ---: | ---: |\n| Longest wait for a page | 2.1 s | 0.4 s |\n| Orders in the busiest minute | 9 | 31 |\n| Times sold twice | | None |' }, mergeChecks: [{ name: 'A time cannot be sold twice', result: 'passed', count: 12 }, { name: 'The shop and the app agree', result: 'passed', count: 11 }] });
await setStatus(done, { status: 'done' });

const logo = await addTask({ title: 'Agree on the new logo with the printer', status: 'in_progress', description: 'Two proofs came back too dark.' });
await startWorker(logo, 'poppy', { model: 'sonnet-5', minutes: 5, plan: ['Send the third proof', 'Compare the colours', 'Sign it off'], stepsDone: 0 });
const blocked = await addTask({ title: 'Print the gift cards with the new logo', goal: 'The cards are on the counter before the holidays.', description: 'Print 200 gift cards with the new logo, on the thick paper.', acceptance: '200 cards on the counter by the 20th', blockedBy: [logo] });
await report(blocked, { blocks: { results: [{ kind: 'outcome', text: 'The card is laid out and waits only for the logo. Printing takes two days once it is there.' }] } });
await attach(blocked, [['card-a.png', 'The gift card with the old logo, ready for the new one', '', ['paper']]]);

const failed = await addTask({ title: 'Send the weekly order to the mill', description: 'Send the weekly order to the mill.', status: 'blocked', blockedReason: 'The mill closed its old order address. Choose the new one in Settings, Suppliers.' });
const fresh = await addTask({ title: 'Let a bakery close for a day without losing the orders that were already made for it', foundWhile: crew.request,
	description: 'A baker was ill last week and we had to call eleven customers. Let the owner close a day in the shop settings. Everyone with an order for that day gets a message and can choose another day or their money back.',
	acceptance: 'The owner closes a day in two taps; Every customer gets one message; Nobody can order for a closed day' });
const empty = await addTask({ title: 'Sweep the floor' });

const many = await addTask({ title: `Open twenty new shops before the summer, ${'each with its own oven, its own opening hours and its own delivery round, '.repeat(3)}and keep the old ones running`, status: 'in_progress' });
for (let index = 1; index <= 20; index++) {
	const part = await addTask({ title: `Open shop ${index}`, parent: many, status: index < 12 ? 'in_progress' : 'todo' });
	if (index >= 12) continue;
	await startWorker(part, `shop-${index}`, { model: 'sonnet-5', minutes: index * 3, plan: ['Find a place', 'Build the oven', 'Bake the first bread'], stepsDone: index % 3 });
	if (index < 7) await finishWorker(`shop-${index}`, `Shop ${index} is open.`);
}

const markdownReport = await addTask({ title: 'Find out why the flour runs out on Fridays', description: 'The flour runs out on Fridays. Find out why.', status: 'in_progress' });
await report(markdownReport, { sections: { results: '**Cause:** the Friday order is counted on Wednesday, before the café adds its own.\n\n- The café orders on Thursday.\n- The mill delivers once a week.\n\nThe order now closes on Thursday evening.', notDone: 'The café has not seen the new time yet.' } });
await setStatus(markdownReport, { status: 'done' });

/** Tasks that differ only in their files. */
const saveFile = async (taskId: string, name: string, content: string, title: string | null, tags: string[] = []) => {
	const sourcePath = join(setup.projectDir, name);
	await Bun.write(sourcePath, content);
	return (await setup.server.artifacts.save({ projectId, sourcePath, title, note: null, tags, threadId: 'main', workerId: null, taskId })).id;
};
const page = (title: string, colour: string) => `<!doctype html><title>${title}</title><body style="margin:0;font:28px system-ui;background:#fffaf2;color:#2b1a10"><h1 style="padding:48px 64px;margin:0;background:${colour};color:white">${title}</h1><p style="padding:24px 64px">The Friday order is counted on Wednesday, before the cafe adds its own.</p><p style="padding:0 64px">Move the count to Thursday evening.</p></body>`;
const finishedTask = async (title: string, results = 'It is finished.') => {
	const id = await addTask({ title, description: title, status: 'in_progress' });
	await report(id, { sections: { results } });
	return id;
};
const pageFirst = await finishedTask('Study why the flour runs out on Fridays', 'The order is counted too early. The page shows the days.');
await saveFile(pageFirst, 'old-idea.html', page('A first idea', '#7a4a1c'), 'A first idea for the flour count');
await attach(pageFirst, [
	['shop-b.png', 'The order form before', '', ['web', 'light', 'before']],
	['shop-a.png', 'The order form after', '', ['web', 'light', 'after']],
	['jump.webm', 'Counting on Thursday', '', ['web', 'after']],
	['tall-a.png', 'The count on a phone', '', ['android', 'phone', 'after']],
]);
await saveFile(pageFirst, 'flour.html', page('Why the flour runs out', '#b5542a'), 'Why the flour runs out on Fridays, with the days compared');
await saveFile(pageFirst, 'mill-orders.csv', 'day,sacks\nWednesday,12\nFriday,19\n', 'What the mill sent in March');
await saveFile(pageFirst, 'count.log', 'Wednesday 18:00 counted 12 sacks\n'.repeat(40), 'The count of one week');
await saveFile(pageFirst, 'notes.md', '# Notes\n\nThe cafe orders on Thursday.', null);
const citedPictures = await finishedTask('Put the prices on the shelf cards');
await attach(citedPictures, [
	['card-a.png', 'The first shelf card', '', ['paper']],
	['shop-b.png', 'The shelf in the shop', '', ['web', 'before']],
	['shop-a.png', 'The shelf in the shop', '', ['web', 'after']],
	['tall-a.png', 'The shelf card on a phone', '', ['phone', 'after']],
]);
const cardFile = async (title: string) => (await setup.server.artifacts.list(projectId, { taskId: citedPictures })).find(row => row.title === title && !row.tags?.includes('before'))!.id;
await report(citedPictures, { blocks: { results: [
	{ kind: 'outcome', text: 'Every shelf card shows its price.' },
	{ kind: 'proof', text: 'The card on a phone.', artifactRef: { artifactId: await cardFile('The shelf card on a phone') } },
	{ kind: 'proof', text: 'The first card, printed.', artifactRef: { artifactId: await cardFile('The first shelf card') } },
] } });
const onePicture = await finishedTask('Paint the sign above the door');
await attach(onePicture, [['card-a.png', 'The sign in the evening light', 'Painted twice, so it lasts the winter.', []]]);
const twoPictures = await finishedTask('Show the opening hours on a phone');
await attach(twoPictures, [['tall-b.png', 'Opening hours on a phone', '', ['phone', 'before']], ['tall-a.png', 'Opening hours on a phone', '', ['phone', 'after']], ['shop-a.png', 'Opening hours in the web shop', '', ['web', 'after']]]);
const onlyRecording = await finishedTask('Make the order list calm');
await attach(onlyRecording, [['jump.webm', 'The list stays still while orders arrive', '', ['web', 'after']]]);
const longPicture = await finishedTask('Print the whole price list');
await attach(longPicture, [['long-a.png', 'The whole price list on one page', '', ['web', 'after']]]);
const onlyLog = await finishedTask('Move the orders to the new computer');
await saveFile(onlyLog, 'move.log', '12:00 moved 400 orders\n'.repeat(300), 'The move, minute by minute');
const lostFile = await finishedTask('Find the old price list');
await attach(lostFile, [['list-a.png', 'The price list of last year', '', ['after']], ['full-a.png', 'The price list of this year', '', ['after']], ['remind-a.png', 'The note on the back', '', []]]);
for (const row of await setup.server.artifacts.list(projectId, { taskId: lostFile })) if (row.title !== 'The price list of this year') await rm(join(setup.dataDir, 'projects', projectId, 'artifacts', row.id), { recursive: true });
const manyFiles = await finishedTask('Rebuild every page of the shop');
await attach(manyFiles, Array.from({ length: 40 }, (_, index): [string, string, string, string[]][] => (['light', 'dark'] as const).flatMap((theme): [string, string, string, string[]][] => [
	['shop-b.png', `Page ${index + 1} of the shop`, '', ['web', theme, `page-${index + 1}`, 'before']], ['shop-a.png', `Page ${index + 1} of the shop`, '', ['web', theme, `page-${index + 1}`, 'after']],
])).flat().slice(0, 150));
await attach(manyFiles, [['jump.webm', 'A walk through all pages', '', ['web', 'after']], ...Array.from({ length: 10 }, (_, index): [string, string, string, string[]] => ['tall-a.png', `Page ${index + 1} on a phone`, '', ['phone', 'after']])]);
await saveFile(manyFiles, 'pages.html', page('Every page, before and after', '#b5542a'), 'Every page of the shop, before and after');
await saveFile(manyFiles, 'build.log', 'built page\n'.repeat(80), 'The build of all pages');
await saveFile(manyFiles, 'pages.md', '# Pages', 'What changed on each page');
for (const id of [pageFirst, citedPictures, longPicture, onePicture, twoPictures, onlyRecording, onlyLog, lostFile, manyFiles]) await setStatus(id, { status: 'done' });

process.on('SIGHUP', () => { void attach(crew.android, [['full-a.png', 'A full morning in the app', '', ['android', 'light', 'after']]]); });
process.on('SIGUSR1', () => { void finishWorker('malt', 'The counter gets its list at six, with allergy notes on top.'); });
let ticked = 3;
process.on('SIGUSR2', () => { void report(crew.web, { planUpdate: { tick: [++ticked] } }, workerWriter('main', 'rye')); });
process.on('SIGTERM', async () => { client.close(); await setup.cleanup(); process.exit(0); });
const tasks = { crew: crew.request, part: crew.web, solo, pair, needs: needs.request, mixed, review, done, blocked, failed, fresh, empty, many, markdownReport, pageFirst, citedPictures, longPicture, onePicture, twoPictures, onlyRecording, onlyLog, lostFile, manyFiles };
await Bun.write(process.env.DEMO_OUTPUT ?? '/tmp/task-page-demo.json', JSON.stringify({ url: setup.server.url, projectId, tasks, pid: process.pid }));
console.log(`Task page demo ready: ${setup.server.url}`);
await new Promise(() => {});
