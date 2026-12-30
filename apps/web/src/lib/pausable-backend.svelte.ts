import type { ClientState, ConversationWatch, HarnessClient } from '@kemiri/client';
import type { BackendConnection } from './harness.svelte.ts';

const shared = new WeakMap<HarnessClient, HarnessClient>();
/** The computer's own client behind the one that a project's chats use, for finding the computer by its client. */
export function sharedClient(client: HarnessClient): HarnessClient { return shared.get(client) ?? client; }

/**
 * A computer as one project's chats see it, so all of them can be paused at once. To everything built on it a pause is
 * a lost connection that nobody is told about: what was read stays on the screen, no push arrives, and `resume` looks
 * like a reconnect, after which each reader catches up the way it always does. Transcripts continue from their last
 * entry. The computer itself stays connected, so badges, notifications and the project list are live throughout.
 *
 * Requests still go out while paused: a draft typed just before leaving has to be saved.
 */
export class PausableBackend {
	readonly client: HarnessClient;
	readonly backend: BackendConnection;
	#paused = false;
	/** The connection was lost during the pause, so even pushes that still arrive have left something out. */
	#missed = $state(false);
	readonly #source: BackendConnection;
	readonly #listeners = new Set<(state: ClientState) => void>();
	readonly #watches = new Set<ConversationWatch>();
	readonly #release: () => void;

	constructor(source: BackendConnection) {
		this.#source = source;
		this.client = this.#clientView(source.client);
		this.backend = this.#backendView(source);
		shared.set(this.client, source.client);
		this.#release = source.client.subscribe(state => {
			if (!this.#paused) this.#tell(state);
			else if (state.status !== 'ready') this.#missed = true;
		});
	}

	pause(): void {
		if (this.#paused) return;
		this.#paused = true;
		for (const watch of this.#live()) watch.pause();
	}

	resume(): void {
		if (!this.#paused) return;
		this.#paused = false;
		this.#missed = false;
		for (const watch of this.#live()) watch.resume();
		const state = this.#source.client.state;
		this.#tell({ ...state, status: 'reconnecting' });
		if (state.status !== 'reconnecting') this.#tell(state);
	}

	stop(): void { this.#release(); }

	#tell(state: ClientState): void {
		for (const listener of [...this.#listeners]) listener(state);
	}

	#live(): ConversationWatch[] {
		for (const watch of this.#watches) if (watch.status === 'stopped') this.#watches.delete(watch);
		return [...this.#watches];
	}

	#watch(watch: ConversationWatch): ConversationWatch {
		this.#live();
		this.#watches.add(watch);
		if (this.#paused) watch.pause();
		return watch;
	}

	#clientView(client: HarnessClient): HarnessClient {
		const own: Record<PropertyKey, unknown> = {
			subscribe: (listener: (state: ClientState) => void) => {
				this.#listeners.add(listener);
				return () => this.#listeners.delete(listener);
			},
			watchConversation: (...args: Parameters<HarnessClient['watchConversation']>) => this.#watch(client.watchConversation(...args)),
			watchWorkerConversation: (...args: Parameters<HarnessClient['watchWorkerConversation']>) => this.#watch(client.watchWorkerConversation(...args)),
			// Another device's draft is small, arrives anyway and must not be lost: the message box has nothing to catch up from.
			onDraftsChanged: client.onDraftsChanged.bind(client),
		};
		const methods = new Map<PropertyKey, unknown>();
		return new Proxy(client, {
			get: (target, key) => {
				if (key === 'connected') return !this.#paused && target.connected;
				if (key === 'state') return this.#paused ? { ...target.state, status: 'reconnecting' } : target.state;
				if (Object.hasOwn(own, key)) return own[key];
				// The class keeps private fields, so it must be itself that runs its getters and methods.
				const value: unknown = Reflect.get(target, key, target);
				if (typeof value !== 'function') return value;
				if (!methods.has(key)) methods.set(key, typeof key === 'string' && /^on[A-Z]/.test(key)
					? (listener: (...args: unknown[]) => void) => value.call(target, (...args: unknown[]) => { if (!this.#paused) listener(...args); })
					: value.bind(target));
				return methods.get(key);
			},
			set: (target, key, value) => Reflect.set(target, key, value, target),
		});
	}

	#backendView(source: BackendConnection): BackendConnection {
		const methods = new Map<PropertyKey, unknown>();
		const view: BackendConnection = new Proxy(source, {
			get: (target, key) => {
				if (key === 'client') return this.client;
				if (key === 'supportsDrafts') return !this.#missed && target.supportsDrafts;
				const value: unknown = Reflect.get(target, key, target);
				if (typeof value !== 'function') return value;
				// `watchBoard`, `watchProject` and the others only hand `this.client` to a reader.
				if (!methods.has(key)) methods.set(key, value.bind(typeof key === 'string' && /^watch[A-Z]/.test(key) ? view : target));
				return methods.get(key);
			},
			set: (target, key, value) => Reflect.set(target, key, value, target),
		});
		return view;
	}
}
