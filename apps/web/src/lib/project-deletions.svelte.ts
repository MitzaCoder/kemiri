import type { HarnessClient } from '@kemiri/client';
import type { ProjectsDeletionEvent } from '@kemiri/protocol';

const NOTICE_MS = 6_000;
/** Most erases are over sooner than this, and need no word about freeing space. */
const SLOW_ERASE_MS = 1_500;

export type ProjectDeletionNotice = { operationId: string; name: string; status: 'cancelled' | 'failed' | 'deleted'; erasing: boolean; problem?: string };

/**
 * One computer's project deletions, as every tab shows them. Subscribed before hello, because deletions under way are
 * sent again right after it, also to a page that was reloaded.
 */
export class ProjectDeletions {
	/** Counting down, or past Undo and not yet gone. */
	active = $state.raw<ProjectsDeletionEvent[]>([]);
	notices = $state.raw<ProjectDeletionNotice[]>([]);
	/** Deleted while this page is open. `here`: this tab asked for it, so it leaves the project by itself. */
	removed = $state.raw<ReadonlyMap<string, { name: string; here: boolean }>>(new Map());
	error = $state('');
	readonly #started = new Set<string>();
	readonly #dismissed = new Set<string>();
	readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();

	constructor(private client: HarnessClient, private onremoved: (projectId: string, name: string) => void) {
		client.onProjectDeletion(event => this.#receive(event));
		// A restart cancels a countdown without a word, and one that goes on is sent again.
		client.subscribe(state => {
			if (state.status === 'ready') return;
			this.active = [];
			this.notices = this.notices.filter(notice => !notice.erasing);
		});
	}

	of(projectId: string): ProjectsDeletionEvent | undefined { return this.active.find(event => event.projectId === projectId); }

	async start(projectId: string, operationId: string): Promise<void> {
		this.#started.add(operationId);
		this.error = '';
		await this.client.deleteProject(projectId, operationId);
	}

	async undo({ projectId, operationId }: ProjectsDeletionEvent): Promise<void> {
		this.error = '';
		try { await this.client.undoProjectDeletion(projectId, operationId); }
		catch (error) { this.error = error instanceof Error ? error.message : String(error); }
	}

	dismiss(operationId: string): void {
		this.#dismissed.add(operationId);
		this.#drop(operationId);
	}

	#drop(operationId: string): void {
		this.#later(operationId, undefined);
		this.notices = this.notices.filter(notice => notice.operationId !== operationId);
	}

	#later(operationId: string, run: (() => void) | undefined, ms = NOTICE_MS): void {
		clearTimeout(this.#timers.get(operationId));
		if (run) this.#timers.set(operationId, setTimeout(run, ms));
		else this.#timers.delete(operationId);
	}

	#notice(notice: ProjectDeletionNotice): void {
		if (this.#dismissed.has(notice.operationId)) return;
		const at = this.notices.findIndex(({ operationId }) => operationId === notice.operationId);
		this.notices = at < 0 ? [...this.notices, notice] : this.notices.with(at, notice);
	}

	#receive(event: ProjectsDeletionEvent): void {
		const { projectId, operationId, status, problem } = event;
		const name = event.name || 'A project';
		this.active = this.active.filter(row => row.projectId !== projectId);
		if (status === 'pending' || status === 'deleting') { this.active = [...this.active, event]; return; }
		const notice = { operationId, name, status, erasing: false, ...(problem ? { problem } : {}) };
		if (status !== 'deleted') {
			this.#notice(notice);
			if (status === 'cancelled') this.#later(operationId, () => this.#drop(operationId));
			return;
		}
		if (!this.removed.has(projectId)) {
			this.removed = new Map(this.removed).set(projectId, { name, here: this.#started.has(operationId) });
			this.onremoved(projectId, event.name);
		}
		if (!event.erasing) {
			const waited = this.notices.some(row => row.operationId === operationId);
			// The end of an erase that this page never heard the start of is not news.
			if (waited) { this.#notice(notice); this.#later(operationId, () => this.#drop(operationId)); }
			return;
		}
		const erasing = { ...notice, erasing: true };
		if (problem || this.notices.some(row => row.operationId === operationId && row.erasing)) { this.#later(operationId, undefined); this.#notice(erasing); return; }
		this.#notice(notice);
		this.#later(operationId, () => this.#notice(erasing), SLOW_ERASE_MS);
	}
}
