/**
 * Synthetic backend for the Needs you numbers: an invented bakery with seven requests that need the owner in General and
 * two in Shop. One request has steps, two questions and a warning at three depths, and a closed task still had a warning
 * open. SIGUSR1 asks one question about no task and one about a closed task. Run from the repository root with Bun. DEMO_ORIGINS lists the web origins allowed to use it, DEMO_OUTPUT where
 * the address goes.
 */
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux';
import type { BoardTaskInput } from '@kemiri/protocol';
import { askQuestion, coordinatorWriter, openBoard, saveTask, writeReport } from '../src/board.ts';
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
const shop = await runtime.threads.create({ title: 'Shop', area: 'The web shop and its orders.', color: '#d2688c' }, 'demo-shop');

await runtime.harness.commit(async tx => {
	const board = await openBoard(tx, runtime.conversation.id);
	let minute = 0;
	const now = () => new Date(Date.now() - (120 - minute++) * 60_000).toISOString();
	const task = (title: string, input: Partial<BoardTaskInput> = {}, owner: string | null = null) => saveTask(board, { author: 'user', now: now(), ownerThreadId: owner,
		task: { title, description: '', acceptance: null, status: 'in_progress', blockedBy: [], blockedReason: null, writeScopes: [], ...input } }).after.id;
	const steps = (taskId: string, text: string) => writeReport(board, { taskId, now: now(), by: coordinatorWriter('main'), sections: { steps: `1. ${text}` } });
	const ask = (taskId: string | null, text: string, kind: 'question' | 'warning' = 'question', threadId = 'main') => askQuestion(board, { text, options: [], taskId, now: now(), threadId, kind });

	const opening = task('Plan the shop opening');
	const provider = task('Choose the payment provider', { parent: opening });
	const reader = task('Test the card reader', { parent: provider });
	steps(opening, 'Try one order at the till.');
	ask(opening, 'Which day should the shop open?');
	ask(provider, 'Which payment provider do you prefer?');
	ask(reader, 'The card reader needs a second to wake up.', 'warning');
	const together = task('Bake together with friends');
	const table = task('Lay the long table', { parent: together });
	steps(together, 'Invite two friends.');
	ask(table, 'Is a table for eight enough?');
	for (const title of ['Paint the sign above the door', 'Print the winter menu', 'Hang the new lamps', 'Clean the big oven']) steps(task(title), 'Look at the result.');
	ask(task('Order the flour for spring'), 'Rye or wheat this time?');
	const sold = task('Sell the old scales');
	ask(sold, 'The buyer pays in cash.', 'warning');
	const row = board.tasks.find(entry => entry.id === sold)!;
	saveTask(board, { author: 'user', now: now(), taskId: sold, expectedRevision: row.revision, task: { ...row, status: 'done' } });

	const orders = task('Show the orders on one page', {}, shop.id);
	ask(orders, 'Newest order first?', 'question', shop.id);
	ask(orders, 'Old orders have no phone number.', 'warning', shop.id);
	task('Write the delivery page', { status: 'review' }, shop.id);
}, BACKGROUND_CONTEXT);
await client.request({ type: 'board.task.save', projectId, task: { title: 'Count the baskets', description: '', acceptance: null, status: 'todo', blockedBy: [], blockedReason: null, writeScopes: [] } });

process.on('SIGUSR1', () => { void runtime.harness.commit(async tx => {
	const board = await openBoard(tx, runtime.conversation.id);
	const sold = board.tasks.find(task => task.title === 'Sell the old scales')!;
	for (const [taskId, text] of [[null, 'Shall we open on Sunday?'], [sold.id, 'Keep the weights that came with the scales?']] as const) {
		askQuestion(board, { text, options: [], taskId, now: new Date().toISOString(), threadId: 'main' });
	}
}, BACKGROUND_CONTEXT); });
process.on('SIGTERM', async () => { client.close(); await setup.cleanup(); process.exit(0); });
await Bun.write(process.env.DEMO_OUTPUT ?? '/tmp/needs-you-demo.json', JSON.stringify({ url: setup.server.url, projectId, shop: shop.id, pid: process.pid }));
console.log(`Needs you demo ready: ${setup.server.url}`);
await new Promise(() => {});
