import { applyChatPagesChange, type HarnessClient } from '@kemiri/client';
import type { ArtifactsChatPagesChangedEvent, ChatPage } from '@kemiri/protocol';
import { SvelteMap } from 'svelte/reactivity';

const RETRY_MS = 5000;

/**
 * The pages of one chat for the history that is loaded. It asks once per range and then follows the pushes, so a chat
 * kept in the background does not ask again when it is shown. Nothing here is awaited by the transcript.
 */
export class ChatPageFeed {
	pages = $state.raw<readonly ChatPage[]>([]);
	loaded = $state(false);
	/** Pages that arrived while the chat was open, until their card has shown that. */
	readonly arrived = new Set<string>();
	readonly #client: HarnessClient;
	readonly #projectId: string;
	readonly #threadId: string;
	readonly #release: (() => void)[];
	/** Start of the range that is answered, and of the one that is wanted. */
	#since: string | undefined;
	#wanted: string | undefined;
	#stale = false;
	#asking = false;
	#ready: boolean;
	#stopped = false;
	#duringAnswer: ArtifactsChatPagesChangedEvent[] = [];
	#retry: ReturnType<typeof setTimeout> | undefined;

	constructor(client: HarnessClient, projectId: string, threadId: string) {
		this.#client = client;
		this.#projectId = projectId;
		this.#threadId = threadId;
		this.#ready = client.connected;
		this.#release = [
			client.onChatPagesChanged(event => {
				if (event.projectId !== projectId || event.threadId !== threadId) return;
				if (this.#asking) this.#duringAnswer.push(event);
				if (this.#since === undefined) return;
				const known = new Set(this.pages.map(page => page.id));
				for (const page of event.pages) if (!known.has(page.id)) this.arrived.add(page.id);
				this.pages = applyChatPagesChange(this.pages, event, this.#since);
			}),
			// A new socket has no subscription, and what was pushed meanwhile is lost.
			client.subscribe(({ status }) => {
				const ready = status === 'ready';
				if (ready && !this.#ready && this.#since !== undefined) this.#stale = true;
				this.#ready = ready;
				if (ready) void this.#ask();
			}),
		];
	}

	/** Have every page from this time on. Asks only for what is missing. */
	cover(oldest: number): void {
		const since = new Date(oldest).toISOString();
		if (this.#wanted !== undefined && since >= this.#wanted) return;
		this.#wanted = since;
		void this.#ask();
	}

	async #ask(): Promise<void> {
		if (this.#asking || this.#stopped || !this.#ready || this.#wanted === undefined || (!this.#stale && this.#since === this.#wanted)) return;
		this.#asking = true;
		this.#duringAnswer = [];
		clearTimeout(this.#retry);
		const since = this.#wanted;
		const again = this.#stale || this.#since === undefined;
		this.#stale = false;
		try {
			const pages = await this.#client.listChatPages(this.#projectId, this.#threadId, { since, ...(again ? {} : { before: this.#since! }) });
			if (this.#stopped) return;
			let next = applyChatPagesChange(again ? [] : this.pages, { pages, removed: [] }, since);
			for (const event of this.#duringAnswer) next = applyChatPagesChange(next, event, since);
			this.#since = since;
			this.pages = next;
			this.loaded = true;
		} catch {
			if (again) this.#stale = this.#since !== undefined;
			this.#retry = setTimeout(() => void this.#ask(), RETRY_MS);
			return;
		} finally { this.#asking = false; }
		void this.#ask();
	}

	stop(): void {
		this.#stopped = true;
		clearTimeout(this.#retry);
		for (const release of this.#release) release();
	}
}

// --- what this device remembers -----------------------------------------------------------------------------------

const FOLDS_KEY = 'kemiri.page-card-folds';
const MAX_FOLDS = 200;
function storedFolds(): [string, boolean][] {
	try {
		const value: unknown = JSON.parse(localStorage.getItem(FOLDS_KEY) ?? '[]');
		return Array.isArray(value) ? value.filter((entry): entry is [string, boolean] => Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'boolean') : [];
	} catch { return []; }
}
const folds = new SvelteMap<string, boolean>(storedFolds());

/** The reader's own choice, else what the chat says. */
export function isFolded(card: { key: string; folded: boolean }): boolean { return folds.get(card.key) ?? card.folded; }

/** Only a choice that differs from the chat's is kept, so a card put back as it was folds after the next message. */
export function setFolded(card: { key: string; folded: boolean }, folded: boolean): void {
	folds.delete(card.key);
	if (folded !== card.folded) folds.set(card.key, folded);
	for (const key of folds.keys()) { if (folds.size <= MAX_FOLDS) break; folds.delete(key); }
	try { localStorage.setItem(FOLDS_KEY, JSON.stringify([...folds])); } catch { /* It stays for this visit. */ }
}

/** Signed addresses whose picture has loaded, per page and size, so showing it again asks for nothing. */
export const loadedPictures = new Map<string, string>();
