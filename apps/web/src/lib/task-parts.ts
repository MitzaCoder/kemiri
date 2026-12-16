import type { BoardTask, BoardTaskState } from '@kemiri/protocol';

export type PartTone = 'done' | 'working' | 'needs-you' | 'other';
export function partTone(kind: BoardTaskState['kind']): PartTone {
	if (kind === 'done') return 'done';
	if (kind === 'working') return 'working';
	if (['failed', 'answer_needed', 'steps_needed', 'review'].includes(kind)) return 'needs-you';
	return 'other';
}

/** Stable colour order, with proportional shares rather than tiny segments above twelve parts. */
export function taskPartProgress(task: Pick<BoardTask, 'id' | 'subtaskStates' | 'partsDigest'>) {
	const states = (task.partsDigest?.parts.filter(part => part.parentId === task.id).map(part => part.state) ?? task.subtaskStates)?.filter(kind => kind !== 'dropped');
	if (!states?.length) return undefined;
	const tones: PartTone[] = ['done', 'working', 'needs-you', 'other'];
	const counts = tones.map(tone => ({ tone, count: states.filter(kind => partTone(kind) === tone).length }));
	const [done, working, needsYou] = counts.map(group => group.count);
	const text = `${done} of ${states.length} parts done${working ? ` · ${working} working` : ''}${needsYou ? ` · ${needsYou} needs you` : ''}`;
	return segmentedProgress(text, counts, states.length);
}

type ProgressTask = Pick<BoardTask, 'id' | 'subtaskStates' | 'partsDigest' | 'subtasks' | 'subtaskCount' | 'live'>;

export function taskPlanProgress(task: ProgressTask) {
	const plan = task.live?.planProgress;
	if (!plan || task.subtasks?.length || task.subtaskCount || task.subtaskStates?.length || task.partsDigest?.parts.length) return undefined;
	return segmentedProgress(`${plan.done} of ${plan.total} plan steps done`, [
		{ tone: 'done', count: plan.done },
		{ tone: 'working', count: plan.doing },
		{ tone: 'other', count: plan.total - plan.done - plan.doing },
	], plan.total);
}

export function taskRowProgress(task: ProgressTask) {
	return taskPartProgress(task) ?? taskPlanProgress(task);
}

function segmentedProgress(text: string, counts: { tone: PartTone; count: number }[], total: number) {
	const segments = total > 12 ? counts.filter(group => group.count > 0) : counts.flatMap(group => Array.from({ length: group.count }, () => ({ tone: group.tone, count: 1 })));
	return { text, segments, proportional: total > 12 };
}

export function taskUsesPartsSentence(task: Pick<BoardTask, 'id' | 'state' | 'subtaskStates' | 'partsDigest'>): boolean {
	return !!taskPartProgress(task) && (task.state?.group === 'in_progress' || task.state?.group === 'todo');
}
