/** The rows of "Three workers on 6 parts": each part of a request with its workers, active ones first. */
import type { BoardTask, BoardTaskState, BoardTaskWorker, BoardWorkerCounts, PartProofCount, PartsDigest, WorkerSummary } from '@kemiri/protocol';
import { firstLine } from './tasks.js';
import { countWorkers, isActiveWorker, latestEndedWorker, workerReason, workersOnTask } from './task-workers.js';

export type PartStanding = 'active' | 'needs_you' | 'failed' | 'idle' | 'waiting' | 'done' | 'dropped';
export type PartRow = {
	id: string;
	title: string;
	standing: PartStanding;
	state: BoardTaskState['kind'];
	/** Why nothing moves, or the one-line result of a finished part. */
	note?: string;
	/** The part this one belongs to, when it is not a direct part of the request. */
	parentTitle?: string;
	/** Active workers of this part; empty once it is finished. */
	activeWorkers: readonly BoardTaskWorker[];
	latestEndedWorker?: BoardTaskWorker;
	/** The part's row on the board; absent when it was archived. */
	task?: BoardTask;
	/** Check and file counts, without the zeros. */
	facts: string[];
	failedChecks: number;
};

const STANDING_ORDER: readonly PartStanding[] = ['active', 'failed', 'needs_you', 'idle', 'waiting', 'done', 'dropped'];
/** Finished parts shown before the rest folds away. */
export const DONE_PARTS_SHOWN = 6;

type PartsSource = {
	digest: PartsDigest;
	tasks: readonly BoardTask[];
	partProof: readonly PartProofCount[];
	workersOf: (task: BoardTask) => readonly BoardTaskWorker[];
};

/** Order depends only on each part's standing and the server's order, so a tick or a new minute never moves a row. */
export function partRows({ digest, tasks, partProof, workersOf }: PartsSource): PartRow[] {
	const taskById = new Map(tasks.map(task => [task.id, task]));
	const partById = new Map(digest.parts.map(part => [part.id, part]));
	const directParent = digest.parts.find(part => !partById.has(part.parentId))?.parentId;
	const proofByPart = new Map(partProof.map(proof => [proof.partId, proof]));
	const rows = digest.parts.map((part): PartRow => {
		const task = taskById.get(part.id);
		const closed = part.state === 'done' || part.state === 'dropped';
		const workers = task ? workersOf(task) : [];
		const activeWorkers = closed ? [] : workers.filter(isActiveWorker);
		const endedWorker = latestEndedWorker(workers);
		const standing = partStanding(part.state, activeWorkers.length > 0, task);
		return {
			id: part.id, title: part.title, standing, state: part.state, activeWorkers, task,
			latestEndedWorker: endedWorker,
			note: standing === 'failed' && endedWorker?.state === 'failed' ? workerReason(endedWorker) : partNote(part, standing, task, digest, taskById),
			parentTitle: part.parentId === directParent ? undefined : partById.get(part.parentId)?.title,
			facts: partFacts(part.checks, proofByPart.get(part.id)), failedChecks: part.checks.failed,
		};
	});
	return STANDING_ORDER.flatMap(standing => rows.filter(row => row.standing === standing));
}

function partStanding(kind: BoardTaskState['kind'], hasActiveWorker: boolean, task: BoardTask | undefined): PartStanding {
	if (kind === 'done' || kind === 'dropped') return kind;
	// A deploy, or work on this part's own parts, is live without a worker of its own.
	if (hasActiveWorker || (kind === 'working' && task?.state?.liveWorkSince)) return 'active';
	if (kind === 'failed') return 'failed';
	if (kind === 'answer_needed' || kind === 'steps_needed' || kind === 'review') return 'needs_you';
	if (kind === 'working' || kind === 'paused' || kind === 'clarifying') return 'idle';
	return 'waiting';
}

function partNote(part: PartsDigest['parts'][number], standing: PartStanding, task: BoardTask | undefined, digest: PartsDigest, taskById: ReadonlyMap<string, BoardTask>): string | undefined {
	switch (part.state) {
		case 'done': return firstLine(part.summary, 200) || undefined;
		case 'dropped': return part.dropReason ? `Dropped: ${firstLine(part.dropReason, 200)}` : 'Dropped';
		case 'failed': return task?.state?.sentence?.text ?? (task?.blockedReason ? `Failed: ${firstLine(task.blockedReason, 200)}` : 'Failed');
		case 'answer_needed': return 'Waits for your answer';
		case 'steps_needed': return 'Waits for your steps';
		case 'review': return 'Ready for you to check';
		case 'clarifying': return 'An agent is answering your question';
		case 'waiting_outside': return task?.state?.sentence?.text ?? 'Waiting';
		case 'blocked_by_task': return blockedNote(part, task, digest, taskById);
		case 'todo': return 'Not started';
	}
	if (standing === 'idle') return 'No worker right now';
	if (task?.state?.runningWork?.kind === 'deploy') return task.state.runningWork.text;
	return undefined;
}

function blockedNote(part: PartsDigest['parts'][number], task: BoardTask | undefined, digest: PartsDigest, taskById: ReadonlyMap<string, BoardTask>): string {
	const blockers = task?.state?.kind === 'blocked_by_task' ? task.state.refs : task?.blockedBy ?? [];
	const others = digest.parts.filter(other => other.id !== part.id && other.state !== 'done' && other.state !== 'dropped');
	if (blockers.length > 1 && others.every(other => blockers.includes(other.id))) return 'Starts when the other parts are done';
	const title = blockers[0] && (taskById.get(blockers[0])?.title ?? digest.parts.find(other => other.id === blockers[0])?.title ?? blockers[0]);
	if (!title) return 'Waits for another task';
	return `Waits for “${title}”${blockers.length > 1 ? ` and ${blockers.length - 1} more` : ''}`;
}

function partFacts(checks: PartsDigest['parts'][number]['checks'], proof: PartProofCount | undefined): string[] {
	const count = (total: number, noun: string) => total ? [`${total} ${noun}${total === 1 ? '' : 's'}`] : [];
	return [
		...(checks.passed ? [`${checks.passed} ${checks.passed === 1 ? 'check' : 'checks'} passed`] : []),
		...(proof ? [...count(proof.images, 'picture'), ...count(proof.videos, 'recording'), ...count(proof.html, 'page'), ...count(proof.files, 'file')] : []),
	];
}

export function partCounts(rows: readonly PartRow[]) {
	const dropped = rows.filter(row => row.standing === 'dropped').length;
	return { done: rows.filter(row => row.standing === 'done').length, dropped, total: rows.length - dropped };
}

export type TaskWork = {
	/** This task's own workers, active ones first, then the ones that ended. */
	ownWorkers: readonly BoardTaskWorker[];
	parts: readonly PartRow[];
	/** The active workers of the parts. */
	partWorkers: readonly BoardTaskWorker[];
	/** Workers on the task and all its parts. `total` also counts the ones that ended. */
	counts: BoardWorkerCounts;
};

export function workOnTask({ task, digest, tasks, partProof, projectWorkers, serverSendsWorkers }: {
	task: BoardTask;
	digest: PartsDigest | undefined;
	tasks: readonly BoardTask[];
	partProof: readonly PartProofCount[];
	projectWorkers: readonly WorkerSummary[];
	serverSendsWorkers: boolean;
}): TaskWork {
	const workersOf = (row: BoardTask) => workersOnTask(row, projectWorkers, serverSendsWorkers);
	const ownWorkers = workersOf(task);
	const parts = digest ? partRows({ digest, tasks, partProof, workersOf }) : [];
	const partWorkers = parts.flatMap(part => part.activeWorkers);
	return { ownWorkers, parts, partWorkers, counts: serverSendsWorkers ? task.workerCounts ?? countWorkers([]) : countFromLiveData() };

	function countFromLiveData(): BoardWorkerCounts {
		// An old failure counts only while the task or part it belongs to has not moved on.
		const latestFailures = [...(task.state?.kind === 'failed' ? [latestEndedWorker(ownWorkers)] : []), ...parts.filter(part => part.standing === 'failed').map(part => part.latestEndedWorker)]
			.flatMap(worker => worker?.state === 'failed' ? [worker] : []);
		const counts = countWorkers([...ownWorkers.filter(isActiveWorker), ...partWorkers, ...latestFailures]);
		const everOnTask = new Set([...task.workerIds, ...parts.flatMap(part => part.task?.workerIds ?? [])]).size;
		return { ...counts, total: Math.max(counts.total, everOnTask) };
	}
}
