/**
 * Synthetic Info tab fixture ("Glance"): a bakery project with a coordinator that has a long history (summaries, cache
 * misses, a spend ledger) and a worker with a short one. Everything is invented; run it with Bun in an isolated HOME.
 *
 *   INFO_DEMO_ORIGIN=http://localhost:5301 bun packages/server/scripts/info-glance-demo.ts
 *
 * Writes `{ url, projectId, workerId, pid }` to `INFO_DEMO_OUTPUT` (default /tmp/info-glance-demo.json) and keeps
 * serving until it is stopped.
 */
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { UsageDoc } from '@earendil-works/pi-durable';
import type { AssistantMessage, UserMessage } from '@earendil-works/pi-ai';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createSetup, TestClient } from '../test/support.ts';

const origin = process.env.INFO_DEMO_ORIGIN ?? 'http://localhost:5301';
const output = process.env.INFO_DEMO_OUTPUT ?? '/tmp/info-glance-demo.json';
const cost = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };
const demo = fauxProvider({
	provider: 'demo',
	api: 'demo',
	models: [
		{ id: 'sonnet-demo', name: 'Sonnet 4.5', contextWindow: 1_000_000, cost, reasoning: true },
		{ id: 'haiku-demo', name: 'Haiku 4.5', contextWindow: 200_000, cost, reasoning: true },
	],
});
const coordinatorModel = { provider: 'demo', modelId: 'sonnet-demo' };
const workerModel = { provider: 'demo', modelId: 'haiku-demo' };
const setup = await createSetup({
	allowedOrigins: origin.split(','),
	terminals: false,
	boardEditDebounceMs: 3_600_000,
	configureModels: models => models.setProvider(demo.provider),
});

// Instruction files, system prompt files and skills the prompt is built from.
await writeFile(join(setup.projectDir, 'AGENTS.md'), '# Bakery\n\n- Use Bun for everything.\n- Prices are stored in cents.\n- Never email real customers from tests.\n');
await writeFile(join(setup.agentDir, 'AGENTS.md'), '# Everywhere\n\n- Plain words in everything the owner reads.\n- Small commits with a clear subject.\n');
await writeFile(join(setup.configDir, 'APPEND_SYSTEM.md'), 'Keep the board current. Put anything the owner must act on in the task report first.\n');
const skills: [string, string][] = [
	['agent-browser', 'Drive or check a web UI headless and capture screenshots as proof.'],
	['html-artifacts', 'Create polished HTML reports, proof indexes and dashboards.'],
	['serve-apps', 'Publish a live HTTP app and give the owner an address to open.'],
	['dough-calculator', 'Scale a bread recipe by baker percentages for a given batch size.'],
	['price-cards', 'Print shelf price cards from the menu in cents.'],
	['allergy-labels', 'Check ingredient lists against the fourteen allergens before printing a label.'],
	['courier-routes', 'Plan Saturday pickup routes from the order list.'],
	['newsletter', 'Draft the seasonal newsletter from the menu and the photo list.'],
	['stock-count', 'Read the daily bake quantities and flag low stock.'],
	['gift-notes', 'Format the gift-note field for the packing slip.'],
];
for (const [name, description] of skills) {
	const directory = join(setup.agentDir, 'skills', name);
	await mkdir(directory, { recursive: true });
	await writeFile(join(directory, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n\nSynthetic instructions for ${name}.\n`);
}

const client = await TestClient.open(setup.server);
await client.hello();
const added = await client.request({ type: 'projects.add', path: setup.projectDir });
if (added.type !== 'projects.add') throw new Error(JSON.stringify(added));
const projectId = added.project.id;
await client.request({
	type: 'projects.configure',
	projectId,
	name: 'bakery',
	coordinatorModel,
	coordinatorThinkingLevel: 'high',
	workerModels: [{ ...workerModel, thinkingLevel: 'medium' }],
});
const { runtime } = await setup.server.manager.open(projectId);
await runtime.threads.update('main', { title: 'Storefront', area: 'The online shop: menu, orders and checkout.', color: '#5087dc' });
const task = await runtime.board.saveTask(
	{ task: { title: 'Fix the rounding of the checkout total', description: 'A synthetic task.', acceptance: null, status: 'todo', blockedBy: [], blockedReason: null, writeScopes: [] } },
	'user',
);

// Synthetic history first: summaries, a ledger and cache misses. The context's size comes from the real exchange below.
const now = Date.now();
const minutes = (count: number) => count * 60_000;
type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };
function reply(at: number, model: string, usage: Usage, content: AssistantMessage['content']): AssistantMessage {
	const total = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
	const price = (tokens: number, rate: number) => (tokens * rate) / 1_000_000;
	const parts = {
		input: price(usage.input, cost.input),
		output: price(usage.output, cost.output),
		cacheRead: price(usage.cacheRead, cost.cacheRead),
		cacheWrite: price(usage.cacheWrite, cost.cacheWrite),
	};
	return {
		role: 'assistant' as const,
		api: 'demo',
		provider: 'demo',
		model,
		timestamp: at,
		stopReason: 'stop' as const,
		content,
		usage: { ...usage, totalTokens: total, cost: { ...parts, total: parts.input + parts.output + parts.cacheRead + parts.cacheWrite } },
	};
}
const text = (value: string) => [{ type: 'text' as const, text: value }];
const user = (at: number, value: string): UserMessage => ({ role: 'user', timestamp: at, content: text(value) });

await runtime.harness.commit(async tx => {
	const id = runtime.conversation.id;
	const summary = (at: number, n: number) =>
		tx.appendEntry(id, { kind: 'pi.compaction', data: { reason: 'threshold' }, model: [user(at, `Summary ${n}: the menu, the orders table and the checkout flow were reviewed.`)] });
	// A steady working rhythm, then three requests whose prompt changed for no reason: unexplained cache misses.
	let at = now - minutes(60 * 24 * 6);
	for (let n = 1; n <= 9; n++) {
		await tx.appendEntry(id, { kind: 'pi.user', model: [user(at, `Step ${n}: keep going with the storefront.`)] });
		const calls = [...Array(4)].map((_, i) => ({ type: 'toolCall' as const, id: `call-${n}-${i}`, name: ['board', 'worker_send', 'read', 'bash'][i % (n % 3 === 0 ? 4 : 2)]!, arguments: {} }));
		await tx.appendEntry(id, { kind: 'pi.assistant', model: [reply(at + 1000, 'sonnet-demo', { input: 1200, output: 900, cacheRead: 60_000 * n, cacheWrite: 6000, }, [...text(`Done with step ${n}.`), ...calls])] });
		for (const call of calls) {
			await tx.appendEntry(id, { kind: 'pi.tool-result', model: [{ role: 'toolResult', toolCallId: call.id, toolName: call.name, content: text('ok'), isError: false, timestamp: at + 1500 }] });
		}
		await summary(at + 2000, n);
		at += minutes(60 * 16);
	}
	let prompt = 70_000;
	for (let n = 0; n < 4; n++) {
		const t = now - minutes(60 * 30) + minutes(n * 3);
		await tx.appendEntry(id, { kind: 'pi.user', model: [user(t, 'Check the order totals.')] });
		await tx.appendEntry(id, {
			kind: 'pi.assistant',
			model: [reply(t + 1000, 'sonnet-demo', n === 0 ? { input: 800, output: 700, cacheRead: prompt, cacheWrite: 0 } : { input: 800, output: 700, cacheRead: 0, cacheWrite: prompt }, text('Checked the totals.'))],
		});
		prompt += 300;
	}
	await summary(now - minutes(60 * 3), 10);
	await summary(now - minutes(60 * 3) + 1000, 11);
	await summary(now - minutes(60 * 3) + 2000, 12);
	const last = now - minutes(12);
	await tx.appendEntry(id, { kind: 'pi.user', model: [user(last, 'What is left on the checkout?')] });
	await tx.appendEntry(id, {
		kind: 'pi.assistant',
		model: [reply(last + 1000, 'sonnet-demo', { input: 2000, output: 2000, cacheRead: 400_000, cacheWrite: 8000 }, text('Two things: the gift note and the rounding.'))],
	});
	// What this conversation has cost so far, at API prices.
	const ledger = (await tx.doc(UsageDoc, id)) as { models: Record<string, unknown> };
	ledger.models['demo/sonnet-demo'] = {
		input: 18_000_000, output: 4_100_000, cacheRead: 1_820_000_000, cacheWrite: 60_000_000, totalTokens: 1_902_100_000,
		cost: { input: 54, output: 61.5, cacheRead: 546, cacheWrite: 150.3, total: 811.8 },
	};
}, BACKGROUND_CONTEXT);

// One real delegation, so a worker exists with its own conversation. Long messages make the contexts as full as the
// numbers below say: the faux model counts four characters a token.
const pad = (chars: number) => 'The total is rounded half a cent down. '.repeat(Math.ceil(chars / 39)).slice(0, chars);
demo.setResponses(
	Array.from({ length: 20 }, () => request => {
		const last = request.messages.findLast(message => message.role !== 'system');
		const text = last && 'content' in last && typeof last.content === 'string' ? last.content : '';
		if (text.includes('Delegate the checkout fix')) {
			return fauxAssistantMessage(
				[fauxToolCall('worker_spawn', { id: 'checkout-total', task: `Fix the rounding of the checkout total. ${pad(380_000)}`, taskId: task.id, isolation: 'shared', title: 'Checkout total fix' })],
				{ stopReason: 'toolUse' },
			);
		}
		return fauxAssistantMessage('Noted.');
	}),
);
await client.request({ type: 'conversation.submit', projectId, requestId: 'demo-delegate', content: `Delegate the checkout fix. ${pad(1_200_000)}` });
const until = async (check: () => Promise<boolean>) => {
	for (let i = 0; i < 200; i++) {
		if (await check()) return;
		await Bun.sleep(100);
	}
	throw new Error('Timed out');
};
let worker: { id: string; conversationId: number } | undefined;
await until(async () => {
	const listed = await client.request({ type: 'workers.list', projectId });
	worker = listed.type === 'workers.list' ? listed.workers[0] : undefined;
	return worker !== undefined;
});
// The worker's report wakes the coordinator, which answers; wait until it has, and a little longer.
if (worker === undefined) throw new Error('No worker');
for (let round = 0; round < 3; round++) {
	await runtime.conversation.waitForIdle(BACKGROUND_CONTEXT);
	await Bun.sleep(2500);
}

await runtime.harness.commit(async tx => {
	const id = worker!.conversationId as never;
	const start = now - minutes(60 * 2 + 14);
	for (let n = 0; n < 6; n++) {
		const t = start + minutes(n * 20);
		await tx.appendEntry(id, { kind: 'pi.user', model: [user(t, 'Keep going.')] });
		await tx.appendEntry(id, { kind: 'pi.assistant', model: [reply(t + 1000, 'haiku-demo', { input: 600, output: 500, cacheRead: 100_000 + 2000 * n, cacheWrite: 1000 }, text('Edited the rounding.'))] });
	}
	const ledger = (await tx.doc(UsageDoc, id)) as { models: Record<string, unknown> };
	ledger.models['demo/haiku-demo'] = {
		input: 1_600_000, output: 212_000, cacheRead: 16_000_000, cacheWrite: 600_000, totalTokens: 18_412_000,
		cost: { input: 4.8, output: 3.2, cacheRead: 4.8, cacheWrite: 2.25, total: 9.4 },
	};
}, BACKGROUND_CONTEXT);

// The request log: a month of requests a day with one very busy day and a quiet night, and a week of prompt sizes that
// climb and drop at each summary.
const log = setup.server.requestLog;
if (log === undefined) throw new Error('No request log');
let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
function logRequest(conversationId: number, kind: 'main' | 'worker', at: number, promptTokens: number, model: string): void {
	const input = Math.round(random() * 8000);
	const firstTokenMs = 180 + Math.round(random() * 100 + input / (2 + Math.sin(at / 90000000)));
	log!.store.insert({
		firstTokenMs, streamEndMs: firstTokenMs + Math.round((kind === 'worker' ? 3500 : 7000) * (0.6 + random())),
		at: Math.round(at), projectId, conversationId, kind, threadId: 'main', workerId: kind === 'worker' ? worker!.id : null, taskId: kind === 'worker' ? task.id : null, scheduleId: null,
		provider: 'demo', model, stopReason: 'stop', input, cacheRead: Math.max(0, promptTokens - input), cacheWrite: 0, cacheWrite1h: 0, output: 600, cost: 0.04,
		costInput: 0, costCacheRead: 0, costCacheWrite: 0, costOutput: 0, promptTokens, idleMs: null, missTokens: 0, missCost: 0, missReason: null, wake: 'user',
		retention: 'long', changes: [], source: 'live', durationMs: null,
	});
}
for (let back = 29; back >= 1; back--) {
	const requests = back === 18 ? 412 : back % 7 === 0 || back % 7 === 6 ? 25 + Math.round(random() * 30) : 90 + Math.round(random() * 140);
	for (let i = 0; i < requests; i++) logRequest(Number(runtime.conversation.id), 'main', now - back * 86_400_000 + (9 + (i / requests) * 9) * 3_600_000 - 12 * 3_600_000, 60_000, 'sonnet-demo');
}
const week = 7 * 86_400_000;
for (let i = 0; i < 400; i++) {
	const climb = (i % 80) / 80;
	logRequest(Number(runtime.conversation.id), 'main', now - week + (i / 400) * week * 0.97, Math.round(50_000 + climb * 440_000 + random() * 8_000), 'sonnet-demo');
}
for (let i = 0; i < 40; i++) logRequest(Number(worker.conversationId), 'worker', now - 2 * 3_600_000 + i * 150_000, Math.round(20_000 + (i / 40) * 80_000), 'haiku-demo');

await Bun.write(output, JSON.stringify({ url: setup.server.url, projectId, workerId: worker.id, taskId: task.id, pid: process.pid, root: setup.root }));
console.log(`Synthetic Info tab fixture ready: ${output}`);
let closing = false;
async function close() {
	if (closing) return;
	closing = true;
	client.close();
	await setup.cleanup();
	process.exit(0);
}
process.on('SIGTERM', close);
process.on('SIGINT', close);
await new Promise(() => {});
