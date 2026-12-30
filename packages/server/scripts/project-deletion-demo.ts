/**
 * Synthetic backend for the screens that delete a whole project. Run from the repository root with Bun. Everything is
 * in a new temporary folder, removed at the end. DEMO_ORIGINS lists the web origins allowed to connect.
 *
 * Projects: Orchard (running and unlanded work), Orchard tools (same repository), Old notes (archived), Empty box,
 * Broken store (its store cannot be opened), Locked in (cannot be deleted, `blocked`).
 *
 * The control address printed at start plays the parts a screen cannot cause itself:
 *   POST /delete?project=<name>   another device starts a deletion   POST /undo?project=<name>   and undoes it
 *   POST /fail?on=1|0             the next deletions fail before anything is removed ("failed")
 *   POST /hold?on=1|0             files stay "still erasing" until released
 *   POST /problem?on=1|0          erasing reports a problem and keeps trying
 *   POST /restart                 restarts the backend on the same port (cancels an open Undo)
 *   GET  /state                   projects and the deletions under way
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { childEnvironment } from '../src/child-environment.ts';
import { createSetup, TestClient } from '../test/support.ts';

const setup = await createSetup({ allowedOrigins: (process.env.DEMO_ORIGINS ?? 'http://localhost:5173').split(','), terminals: false, reusePortOnRestart: true, projectDeletionRetryMs: 2_000 });
if (!setup.dataDir.startsWith(setup.root)) throw new Error('Not a temporary data directory');
const model = { provider: 'faux', modelId: 'faux-1' };
const ids = new Map<string, string>();
let client = await TestClient.open(setup.server);
await client.hello();

async function run(cwd: string, ...args: string[]) {
	const child = Bun.spawn(['jj', '--config', 'user.name=Demo', '--config', 'user.email=demo@example.com', ...args], { cwd, env: childEnvironment(), stdout: 'ignore', stderr: 'pipe', timeout: 60_000 });
	const error = await new Response(child.stderr).text();
	if (await child.exited) throw new Error(error);
}
async function repository(name: string) {
	const folder = join(setup.root, name);
	await mkdir(join(folder, 'tools'), { recursive: true });
	await writeFile(join(folder, 'README.md'), `# ${name}\n`);
	await writeFile(join(folder, 'tools', 'press.txt'), 'press\n');
	await run(folder, 'git', 'init');
	await run(folder, 'commit', '-m', 'start');
	await run(folder, 'bookmark', 'create', 'main', '-r', '@-');
	return folder;
}
async function add(name: string, path: string) {
	await mkdir(path, { recursive: true });
	const added = await client.request({ type: 'projects.add', path });
	if (added.type !== 'projects.add') throw new Error(JSON.stringify(added));
	await client.request({ type: 'projects.configure', projectId: added.project.id, name, coordinatorModel: model, workerModels: [model] });
	ids.set(name, added.project.id);
	return added.project.id;
}

const code = await repository('orchard');
const orchard = await add('Orchard', code);
await add('Orchard tools', join(code, 'tools'));
const notes = await add('Old notes', join(setup.root, 'notes'));
await client.request({ type: 'projects.configure', projectId: notes, archived: true });
await add('Empty box', join(setup.root, 'box'));
const broken = await add('Broken store', join(setup.root, 'broken'));
await add('Locked in', setup.dataDir);

const { runtime } = await setup.server.manager.open(orchard);
for (const [title, state] of [['Picking', 'uncommitted'], ['Pressing', 'unlanded'], ['Selling', 'clean']] as const) {
	const { id } = await runtime.threads.create({ title, area: `${title} apples.` }, `demo-${title}`);
	const checkout = (await runtime.threads.record(id))!.checkout;
	if (state === 'clean') continue;
	await writeFile(join(checkout, 'done.txt'), 'done\n');
	await run(checkout, 'commit', '-m', `${title}: finished, not landed`);
	if (state === 'uncommitted') await writeFile(join(checkout, 'open.txt'), 'open\n');
}
for (const title of ['Repair the press', 'Order bottles', 'Paint the shed']) await client.request({ type: 'board.task.save', projectId: orchard, task: { title, description: '', acceptance: null, status: 'todo', blockedBy: [], blockedReason: null, writeScopes: [], goal: 'change' } });
const memory = join(setup.dataDir, 'projects', orchard, 'memory');
await mkdir(memory, { recursive: true });
await writeFile(join(memory, 'apples.md'), '---\ntitle: Apples\n---\nApples are red.\n');
await setup.server.memory.write({ target: { scope: 'global' }, fileId: 'fruit', title: 'Fruit', text: 'Fruit bruises easily.', create: true, source: { projectId: orchard, conversationId: 1, entryId: null } });

async function breakStore() {
	for (const end of ['', '-wal', '-shm']) await rm(join(setup.dataDir, 'projects', broken, `session.sqlite${end}`), { force: true });
	await writeFile(join(setup.dataDir, 'projects', broken, 'session.sqlite'), 'not a store');
}
async function connect() {
	client = await TestClient.open(setup.server);
	await client.hello();
	arm();
	// General of Orchard thinks until the project is deleted.
	setup.faux.setResponses(Array.from({ length: 20 }, () => (_: unknown, options?: { signal?: AbortSignal }) => new Promise<never>((_, reject) => options?.signal?.addEventListener('abort', () => reject(new Error('stopped'))))));
	await setup.server.manager.open(orchard).then(() => client.request({ type: 'conversation.submit', projectId: orchard, threadId: 'main', requestId: crypto.randomUUID(), content: 'Count the apples.' })).catch(() => undefined);
}
let release = () => {}, held: Promise<void> | undefined, problem = false;
/** Stands in for a slow disk and for a part that cannot be finished. */
function arm() {
	const { notifications } = setup.server, forget = notifications.forgetProject.bind(notifications);
	notifications.forgetProject = async (projectId: string) => {
		await held;
		if (problem) throw new Error('synthetic problem');
		await forget(projectId);
	};
}
await setup.restart();
await breakStore();
await connect();

const blocker = join(setup.dataDir, 'deleted-projects');
const control = Bun.serve({ hostname: '127.0.0.1', port: Number(process.env.DEMO_CONTROL_PORT ?? 0), async fetch(request) {
	const url = new URL(request.url), on = url.searchParams.get('on') !== '0';
	const projectId = ids.get(url.searchParams.get('project') ?? '');
	const { projectDeletions } = setup.server;
	switch (url.pathname) {
		case '/delete': return projectId ? Response.json(await client.request({ type: 'projects.delete', projectId, operationId: `other-${projectId}` })) : new Response('Unknown project\n', { status: 404 });
		case '/undo': return projectId ? Response.json(await client.request({ type: 'projects.undoDelete', projectId, operationId: projectDeletions.events().find(event => event.projectId === projectId)?.operationId ?? 'none' })) : new Response('Unknown project\n', { status: 404 });
		case '/fail': await (on ? writeFile(blocker, 'in the way') : rm(blocker, { force: true })); return new Response('ok\n');
		case '/hold': release(); held = on ? new Promise(resolve => { release = resolve; }) : undefined; return new Response('ok\n');
		case '/problem': problem = on; return new Response('ok\n');
		case '/restart': release(); held = undefined; client.close(); await setup.restart(); await connect(); return new Response('ok\n');
		case '/state': return Response.json({ projects: Object.fromEntries(ids), deletions: projectDeletions.events() });
		default: return new Response('Unknown\n', { status: 404 });
	}
} });
const stop = async () => { release(); client.close(); control.stop(true); await setup.cleanup(); process.exit(0); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
console.log(`backend ${setup.server.url}\ncontrol http://127.0.0.1:${control.port}\ndata    ${setup.dataDir}`);
