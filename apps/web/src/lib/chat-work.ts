import type { ModelInfo, ModelRef, ThreadSummary } from '@kemiri/protocol';
import type { ProjectThreads } from './threads.svelte.js';
import { shortModelLabel } from './models.js';

export const WORK_QUESTION = 'Who does the work';
export const BUILDS_ITSELF = 'Builds itself';

/** The same answers in the composer, creation and edit dialogs, and Main chat settings. */
export function workOption(title: string, direct: boolean) {
	const name = title.trim() || 'This chat';
	return direct ? {
		label: `${name} itself`,
		hint: 'It builds in this chat.',
		description: 'Reads, edits and runs commands in this chat. No workers, no background jobs.'
	} : {
		label: 'Workers',
		hint: 'It plans and reviews.',
		description: `${name} plans and reviews. Workers build in chats of their own.`
	};
}

export function workFields(supported: boolean, direct: boolean, editing?: ThreadSummary) {
	if (!supported || (editing && (editing.work === 'direct') === direct)) return {};
	return { work: direct ? 'direct' as const : 'delegated' as const };
}

export async function saveChatWork(store: Pick<ProjectThreads, 'updateCoordinator' | 'actionError'> | undefined, id: string, direct: boolean) {
	if (!store || !await store.updateCoordinator(id, { work: direct ? 'direct' : 'delegated' })) {
		return store?.actionError?.message ?? 'Could not change who does the work.';
	}
}

/** The visible mark and the sidebar link's accessible name use the same condition. */
export function sidebarWorkMark(supported: boolean, thread: ThreadSummary) {
	return supported && thread.work === 'direct' ? BUILDS_ITSELF : undefined;
}

export function builderLabel(thread: ThreadSummary, defaultModel: ModelRef | undefined, models: readonly ModelInfo[]) {
	if (thread.work === 'direct') return BUILDS_ITSELF;
	const model = thread.workerModel ?? defaultModel;
	return model ? `${shortModelLabel(model, models, model.modelId)} builds` : 'Workers';
}
