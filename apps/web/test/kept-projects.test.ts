import { afterAll, expect, test } from 'bun:test';
import type { ClientState } from '@kemiri/client';
import { keepProjects } from '../src/lib/kept-projects.ts';
import type { BackendConnection } from '../src/lib/harness.svelte.ts';

const project = (key: string) => ({ key });
const [bakery, garden, shop, shed, dock] = ['bakery', 'garden', 'shop', 'shed', 'dock'].map(project) as [Kept, Kept, Kept, Kept, Kept];
type Kept = { key: string };

test('the project on screen and the three before it keep their chats', () => {
	let kept: readonly Kept[] = [];
	for (const shown of [bakery, garden, shop, shed, dock]) kept = keepProjects(kept, shown, () => true);
	expect(kept).toEqual([garden, shop, shed, dock]);
	expect(keepProjects(kept, garden, () => true)).toEqual([shop, shed, dock, garden]);
	expect(keepProjects(kept, dock, () => true)).toBe(kept);
	// On a page without a chat, such as Settings, no project is shown.
	expect(keepProjects(kept, undefined, () => true)).toEqual([shop, shed, dock]);
});

test('a deleted project goes at once, and one opened afresh replaces its old self', () => {
	expect(keepProjects([bakery, garden, shop], shop, ({ key }) => key !== 'bakery')).toEqual([garden, shop]);
	const again = project('garden');
	expect(keepProjects([bakery, garden, shop], again, () => true)).toEqual([bakery, shop, again]);
});

// --- one project's pausable view of its computer: Svelte state is plain values here ----------------------------------
const previous = Object.getOwnPropertyDescriptor(globalThis, '$state');
Object.defineProperty(globalThis, '$state', { configurable: true, value: (value: unknown) => value });
afterAll(() => { if (previous) Object.defineProperty(globalThis, '$state', previous); else Reflect.deleteProperty(globalThis, '$state'); });
const { PausableBackend, sharedClient } = await import('../src/lib/pausable-backend.svelte.ts');

class FakeClient {
	#status: ClientState['status'] = 'ready';
	listeners = new Set<(state: ClientState) => void>();
	board: (value: string) => void = () => {};
	drafts: (value: string) => void = () => {};
	watches: { status: string; calls: string[]; pause(): void; resume(): void }[] = [];
	get state() { return { status: this.#status, attempt: 0 } as ClientState; }
	get connected() { return this.#status === 'ready'; }
	subscribe(listener: (state: ClientState) => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
	onBoardState(listener: (value: string) => void) { this.board = listener; return () => {}; }
	onDraftsChanged(listener: (value: string) => void) { this.drafts = listener; return () => {}; }
	watchConversation() {
		const calls: string[] = [];
		const watch = { status: 'live', calls, pause: () => { calls.push('pause'); }, resume: () => { calls.push('resume'); } };
		this.watches.push(watch);
		return watch;
	}
	writeDraft(text: string) { return `${this.#status}:${text}`; }
	go(status: ClientState['status']) { this.#status = status; for (const listener of this.listeners) listener(this.state); }
}
class FakeBackend {
	#name = 'Example computer';
	client = new FakeClient();
	get name() { return this.#name; }
	set name(value: string) { this.#name = value; }
	get supportsDrafts() { return this.client.connected; }
	watchBoard() { return this.client; }
	rename(name: string) { this.#name = name; }
}
function setup() {
	const source = new FakeBackend();
	const pausable = new PausableBackend(source as unknown as BackendConnection);
	return { source, pausable, backend: pausable.backend as unknown as FakeBackend, client: pausable.client as unknown as FakeClient };
}

test('a paused project hears nothing, still sends, and catches up as after a reconnect', () => {
	const { source, pausable, client } = setup();
	const heard: string[] = [];
	client.subscribe(state => heard.push(state.status));
	client.onBoardState(value => heard.push(value));
	client.onDraftsChanged(value => heard.push(value));
	const watch = client.watchConversation();
	source.client.board('board 1');
	pausable.pause();
	pausable.pause();
	expect(client.connected).toBe(false);
	source.client.board('board 2');
	source.client.drafts('draft from the phone');
	expect(client.writeDraft('typed before leaving')).toBe('ready:typed before leaving');
	pausable.resume();
	expect(client.connected).toBe(true);
	expect(heard).toEqual(['board 1', 'draft from the phone', 'reconnecting', 'ready']);
	expect(watch.calls).toEqual(['pause', 'resume']);
});

test('a connection lost and restored during the pause is noticed only on return', () => {
	const { source, pausable, backend, client } = setup();
	const heard: string[] = [];
	client.subscribe(state => heard.push(state.status));
	pausable.pause();
	source.client.go('reconnecting');
	source.client.go('ready');
	expect(heard).toEqual([]);
	expect(backend.supportsDrafts).toBe(false);
	pausable.resume();
	expect(heard).toEqual(['reconnecting', 'ready']);
	expect(backend.supportsDrafts).toBe(true);

	pausable.pause();
	source.client.go('reconnecting');
	pausable.resume();
	source.client.go('ready');
	expect(heard.slice(2)).toEqual(['reconnecting', 'ready']);
	pausable.stop();
	expect(source.client.listeners.size).toBe(0);
});

test('the view stands in for the computer: private fields, readers and finding it by its client', () => {
	const { source, backend, client } = setup();
	backend.name = 'Desk';
	expect(source.name).toBe('Desk');
	backend.rename('Shelf');
	expect(backend.name).toBe('Shelf');
	expect(backend.watchBoard()).toBe(client);
	expect(sharedClient(client as never)).toBe(source.client as never);
});
