/**
 * Synthetic coordinator switcher proof backend: the coordinators demo plus a working coordinator, a failed job (a spend
 * limit), a job needing the owner and finished jobs. Run from the repository root with Bun.
 */
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import { createSetup, TestClient } from '../test/support.ts';
import { askQuestion, openBoard, saveTask } from '../src/board.ts';
import { ThreadsDoc } from '../src/threads.ts';

const origins = (process.env.DEMO_ORIGINS ?? 'http://localhost:5173').split(',');
const setup = await createSetup({ allowedOrigins: origins, terminals: false });
const client = await TestClient.open(setup.server);
process.on('SIGTERM', async () => { client.close(); await setup.cleanup(); process.exit(0); });
await client.hello();
const added = await client.request({ type: 'projects.add', path: setup.projectDir });
if (added.type !== 'projects.add') throw new Error(JSON.stringify(added));
const projectId = added.project.id;
const model = { provider: 'faux', modelId: 'faux-1' };
await client.request({ type: 'projects.configure', projectId, name: 'Lumen Bakery', coordinatorModel: model, workerModels: [model] });
const { runtime } = await setup.server.manager.open(projectId);
await runtime.threads.update('main', { area: 'Bakery operations, planning, and work without a home.', color: '#7e8ca4' });
const shop = await runtime.threads.create({ title: 'Web shop', area: 'The storefront, seasonal menus, and online checkout.', color: '#5087dc', paths: ['apps/shop/**'] }, 'demo-shop');
const kitchen = await runtime.threads.create({ title: 'Kitchen API', area: 'Inventory and the order API used by the bakers.', color: '#279c8e' }, 'demo-kitchen');
const deliveries = await runtime.threads.create({ title: 'Deliveries', area: 'Pickup windows, courier routes, and packaging.', color: '#ba8036' }, 'demo-deliveries');
const marketing = await runtime.threads.create({ title: 'Marketing', area: 'Seasonal photography, newsletters, and the bakery story.', color: '#d2688c' }, 'demo-marketing');
const job = await runtime.threads.create({ title: 'Audit product photos', area: 'Check the image sizes for the spring menu.' }, 'demo-photo-audit');
const { menu, stock, route, deliveryJobTask } = await runtime.harness.commit(async tx => {
	const doc = await tx.doc(ThreadsDoc, runtime.conversation.id);
	doc.threads[job.id]!.kind = 'job';
	doc.threads[job.id]!.parentThreadId = shop.id;
	const board = await openBoard(tx, runtime.conversation.id);
	const now = new Date().toISOString();
	function task(title: string, ownerThreadId: string | null, status: 'todo' | 'in_progress' | 'blocked' | 'review' = 'todo', parent?: string, blockedBy: string[] = []) {
		return saveTask(board, { task: { title, description: 'A sample task for the spring market.', acceptance: null, status, blockedBy, blockedReason: null, writeScopes: [], parent, goal: 'change' }, ownerThreadId, author: 'user', now }).after.id;
	}
	const menu = task('Launch the spring preorder menu', shop.id, 'in_progress');
	const stock = task('Publish daily bake quantities', kitchen.id, 'in_progress', menu);
	task('Photograph the spring pastries', marketing.id, 'todo', menu);
	task('Show sold-out items at checkout', shop.id, 'blocked', undefined, [stock]);
	task('Polish the gift-note field', shop.id, 'review');
	const route = task('Confirm the Saturday pickup route', deliveries.id);
	const deliveryJobTask = task('Check courier pickup labels', deliveries.id);
	const newsletter = task('Draft the spring newsletter', marketing.id);
	const boxes = task('Choose the sample box supplier', null);
	task('Print the price cards', null);
	task('Check the allergy labels', kitchen.id);
	for (const [threadId, taskId, text, options] of [
		['main', boxes, 'Paper boxes or reusable tins?', ['Paper boxes', 'Reusable tins']],
		[shop.id, menu, 'Should sold-out pastries stay visible on the preorder menu?', ['Keep them visible', 'Hide them']],
		[kitchen.id, stock, 'How many extra loaves should we reserve for walk-ins?', ['Six loaves', 'Twelve loaves']],
		[deliveries.id, route, 'Open the first pickup window at eight or nine?', ['Eight', 'Nine']],
		[marketing.id, newsletter, 'Lead with the lemon buns or the cardamom knots?', ['Lemon buns', 'Cardamom knots']],
	] as const) askQuestion(board, { threadId, taskId, text, options, now });
	return { menu, stock, route, deliveryJobTask };
}, BACKGROUND_CONTEXT);
await runtime.threads.hold(marketing.id, true, 'demo-pause');
const send = (id: string, message: string, kind: 'request' | 'reply' | 'note', taskId: string, awaitReply = false) =>
	fauxAssistantMessage([fauxToolCall('thread_send', { id, message, kind, taskId, awaitReply })], { stopReason: 'toolUse' });
const textOf = (content: unknown) => typeof content === 'string' ? content : Array.isArray(content) ? content.map((part: any) => part.text ?? '').join('') : '';
const call = (name: string, args: object) => fauxAssistantMessage([fauxToolCall(name, args as never)], { stopReason: 'toolUse' });
const start = (title: string, taskId: string, onFinish: 'record' | 'review' = 'record') => call('thread_start', { title, brief: 'Work on the sample bakery job.', taskId, onFinish });
setup.faux.setResponses(Array.from({ length: 200 }, () => async request => {
	const system = request.messages.filter((m: any) => m.role === 'system').map((m: any) => m.sections ? Object.values(m.sections).join('\n') : textOf(m.content)).join('\n');
	const job = /You are the background thread "([^"]+)"/.exec(system)?.[1];
	const tail = request.messages.findLast(message => message.role !== 'system') as any;
	const tool = tail?.role === 'toolResult' ? tail.toolName : undefined;
	if (job === 'import-the-autumn-menu') return fauxAssistantMessage('', { stopReason: 'error', errorMessage: '429 {"type":"error","error":{"type":"rate_limit_error","message":"You have reached your monthly spend limit."}}' });
	if (job === 'try-a-one-page-checkout') { if (tool === undefined) return call('bash', { command: 'sleep 100000' }); await new Promise(() => {}); }
	if (job === 'sort-the-allergen-cards') return tool === 'board' ? fauxAssistantMessage('Waiting for the answer.') : call('board', { action: 'ask', text: 'Should nut-free cards be printed in green or blue?', options: ['Green', 'Blue'] });
	if (job) return tool === 'thread_finish' ? fauxAssistantMessage('Done.') : call('thread_finish', { summary: 'Finished the sample job.' });
	const last = request.messages.findLast(message => message.role !== 'system');
	const text = last && 'content' in last && typeof last.content === 'string' ? last.content : '';
	if (tool === 'thread_start' || text.startsWith('[thread ')) return fauxAssistantMessage('Noted.');
	if (text === 'Rebuild the checkout page.') return call('bash', { command: 'sleep 100000' });
	const jobs: Record<string, [string, string]> = { 'Speed up the menu page.': ['Speed up the menu page', menu], 'Tidy the basket styles.': ['Tidy the basket styles', menu], 'Try a one-page checkout.': ['Try a one-page checkout', menu], 'Import the autumn menu.': ['Import the autumn menu', stock], 'Sort the allergen cards.': ['Sort the allergen cards', stock] };
	if (jobs[text]) return start(...jobs[text]);
	if (text === 'Start the pickup label audit.') return fauxAssistantMessage([fauxToolCall('thread_start', { title: 'Audit pickup labels', brief: 'Check the synthetic labels for Saturday’s pickup windows.', taskId: deliveryJobTask, onFinish: 'record' })], { stopReason: 'toolUse' });
	if (text.includes('How is the spring preorder menu')) return send(kitchen.id, 'What bake quantities can the preorder menu show?', 'request', stock, true);
	if (text.includes('What bake quantities can the preorder menu show?')) return send(shop.id, 'The first batch will have 24 lemon buns and 18 cardamom knots.', 'reply', stock);
	if (text.includes('Could you check the pickup labels?')) return send(kitchen.id, 'Can the kitchen confirm the new pickup labels?', 'request', menu, true);
	if (text === 'Release the landing turn.') return fauxAssistantMessage([fauxToolCall('project_turn', { action: 'release' })], { stopReason: 'toolUse' });
	if (text.includes('Share the preorder note.')) return send(shop.id, 'Saturday preorders close at 6 pm on Friday.', 'note', menu);
	if (text.includes('Ask the kitchen for a live update.')) return send(kitchen.id, 'Do we have enough paper bags for the spring pickup?', 'request', menu, true);
	return fauxAssistantMessage('');
}));
async function submit(threadId: string, requestId: string, content: string) {
	await client.request({ type: 'conversation.submit', projectId, threadId, requestId, content });
	await (await runtime.threads.conversation(threadId)).waitForIdle(BACKGROUND_CONTEXT);
}
await submit(shop.id, 'demo-greeting', 'How is the spring preorder menu coming along?');
await (await runtime.threads.conversation(kitchen.id)).waitForIdle(BACKGROUND_CONTEXT);
await (await runtime.threads.conversation(shop.id)).waitForIdle(BACKGROUND_CONTEXT);
await submit(shop.id, 'demo-awaiting', 'Could you check the pickup labels?');
await (await runtime.threads.conversation(kitchen.id)).waitForIdle(BACKGROUND_CONTEXT);
await submit(kitchen.id, 'demo-note', 'Share the preorder note.');
await runtime.threads.projectTurn(shop.id, { action: 'take', taskId: menu }, 'demo-shop-turn');
await runtime.threads.projectTurn(kitchen.id, { action: 'take', taskId: stock }, 'demo-kitchen-turn');
await runtime.threads.projectTurn(deliveries.id, { action: 'take', taskId: route }, 'demo-deliveries-turn');
await runtime.schedules.save({ title: 'Check ingredient stock', brief: 'Read the sample stock list and flag low quantities.',
	ownerThreadId: kitchen.id, spec: { kind: 'weekly', time: '09:00', days: [1, 2, 3, 4, 5] },
	model: null, thinkingLevel: null, isolation: 'shared', onReport: 'record', enabled: true }, { createdBy: 'user' });
await runtime.schedules.save({ title: 'Review the market checklist', brief: 'Read the bakery’s synthetic weekly checklist.',
	spec: { kind: 'weekly', time: '10:00', days: [5] }, model: null, thinkingLevel: null,
	isolation: 'shared', onReport: 'record', enabled: false }, { createdBy: 'user' });
await submit(deliveries.id, 'demo-delivery-job', 'Start the pickup label audit.');
await (await runtime.threads.conversation('audit-pickup-labels')).waitForIdle(BACKGROUND_CONTEXT);
for (const [id, message] of [[shop.id, 'Speed up the menu page.'], [shop.id, 'Tidy the basket styles.'], [shop.id, 'Try a one-page checkout.'], [kitchen.id, 'Import the autumn menu.'], [kitchen.id, 'Sort the allergen cards.']] as const) await submit(id, `switcher-${message}`, message);
await Bun.sleep(4000);
await client.request({ type: 'conversation.submit', projectId, threadId: shop.id, requestId: 'switcher-working', content: 'Rebuild the checkout page.' });
await Bun.sleep(1500);
await Bun.write(process.env.DEMO_OUTPUT ?? '/tmp/switcher-demo.json', JSON.stringify({ url: setup.server.url, projectId, shop: shop.id, kitchen: kitchen.id, deliveries: deliveries.id, job: 'audit-pickup-labels', task: stock, pid: process.pid }));
console.log('Coordinator demo ready');
await new Promise(() => {});
