import type { HarnessClient } from '@kemiri/client';
import type { ThreadsDeletionEvent } from '@kemiri/protocol';
import { tick } from 'svelte';
import { projectsNav } from './projects-nav.svelte.js';
import { draftKey, forgetDrafts } from './drafts.js';

// One operation per project. Listen before hello: replay can arrive before any chat mounts.
export class CoordinatorDeletions {
	active = $state.raw<ThreadsDeletionEvent[]>([]);
	removed = $state.raw<ReadonlyMap<string, Set<string>>>(new Map());
	notice = $state('');

	constructor(private client: HarnessClient, backendId: string) {
		client.onCoordinatorDeletion(event => {
			const { projectId, status, threadIds } = event;
			this.active = this.active.filter(row => row.projectId !== projectId);
			if (status === 'pending' || status === 'deleting') this.active = [...this.active, event];
			if (status === 'failed') this.notice = 'Coordinator deletion failed. Check Manage coordinators.';
			if (status !== 'deleted') return;
			if (event.cleanupPending) this.notice = 'Coordinator deleted. The backend still has files to clean up.';
			this.removed = new Map(this.removed).set(projectId, new Set([...(this.removed.get(projectId) ?? []), ...threadIds]));
			// Let the old composer finish its teardown before clearing its last saved draft.
			void tick().then(() => {
				for (const id of threadIds) projectsNav.forgetCoordinator(backendId, projectId, id);
				try { forgetDrafts(localStorage, threadIds.map(id => draftKey(backendId, projectId, id))); } catch { /* Optional storage. */ }
			});
		});
		client.subscribe(state => { if (state.status !== 'ready') this.active = []; });
	}

	async undo({ projectId, threadId, operationId }: ThreadsDeletionEvent) {
		try { await this.client.undoCoordinatorDeletion(projectId, threadId, operationId); }
		catch (error) { this.notice = error instanceof Error ? error.message : String(error); }
	}
}
