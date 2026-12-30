/**
 * The workers of a task as the task page shows them: how many work, how many are quiet, and what each does now.
 * A server with `task-workers` sends these facts for every worker. Without it they come from the older live data, which
 * knows the plan and the running command of one worker per task and never says that a worker is quiet.
 */
import { workerReasonText } from '@kemiri/client';
import type { BoardLivePlanStep, BoardTask, BoardTaskWorker, BoardWorkerCounts, WorkerSummary } from '@kemiri/protocol';
import { formatTime } from './time-format.js';
import { isSettled } from './tasks.js';

type TaskWithWorkers = Pick<BoardTask, 'id' | 'status' | 'state' | 'live' | 'workerIds' | 'partsDigest' | 'workers'>;

export const isActiveWorker = (worker: BoardTaskWorker): boolean => ['working', 'quiet', 'waiting'].includes(worker.state);

export function latestEndedWorker(workers: readonly BoardTaskWorker[]): BoardTaskWorker | undefined {
	return workers.filter(worker => !isActiveWorker(worker)).toSorted((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? ''))[0];
}

/** This task's own workers, never those of its parts: active ones first, then the ones that ended. */
export function workersOnTask(task: TaskWithWorkers, projectWorkers: readonly WorkerSummary[], serverSendsWorkers: boolean): readonly BoardTaskWorker[] {
	// The server lists workers only while a task is open; the project's own list still leads to the chats of a closed one.
	return serverSendsWorkers && !isSettled(task.status) ? task.workers ?? [] : workersFromLiveData(task, projectWorkers);
}

function workersFromLiveData(task: TaskWithWorkers, projectWorkers: readonly WorkerSummary[]): BoardTaskWorker[] {
	const settled = isSettled(task.status);
	const activity = settled ? undefined : task.state?.runningWork ?? (task.state?.kind === 'working' ? task.state.sentence : undefined);
	const actor = activity?.kind === 'working' && activity.actor?.kind === 'worker' ? activity.actor : undefined;
	const threadOf = (worker: WorkerSummary) => worker.threadId ?? 'main';
	const actorSummary = actor && projectWorkers.find(worker => worker.id === actor.name && worker.conversationId === actor.conversationId && threadOf(worker) === actor.threadId);
	// A request repeats the running work of its parts; that worker belongs to the part.
	const ownActor = actor && (actorSummary?.taskId ? actorSummary.taskId === task.id : !task.partsDigest?.parts.length) ? actor : undefined;
	const workers: BoardTaskWorker[] = [];
	if (ownActor && activity) workers.push({
		id: `${ownActor.threadId}:${ownActor.conversationId}`, name: ownActor.name, threadId: ownActor.threadId, conversationId: ownActor.conversationId,
		title: actorSummary?.title ?? '', ...(actorSummary ? { model: actorSummary.model } : {}), state: 'working',
		// The activity's time moves with each phase. Only a first run surely began when the worker was created.
		runStartedAt: actorSummary && actorSummary.lastReport === null ? actorSummary.createdAt : activity.since,
		...(task.live?.pulse ? { pulse: task.live.pulse } : {}), ...(task.live?.plan ? { plan: task.live.plan } : {}),
	});
	for (const worker of projectWorkers) {
		if (worker.taskId !== task.id && !task.workerIds.includes(worker.id)) continue;
		if (ownActor && worker === actorSummary) continue;
		const running = !settled && worker.status === 'running' && worker.taskId === task.id;
		workers.push({
			id: `${threadOf(worker)}:${worker.conversationId}`, name: worker.id, threadId: threadOf(worker), conversationId: worker.conversationId,
			title: worker.title, model: worker.model,
			state: running ? 'working' : worker.status === 'failed' ? 'failed' : worker.status === 'stopped' ? 'stopped' : 'finished',
			...(running ? worker.lastReport === null ? { runStartedAt: worker.createdAt } : {} : { endedAt: worker.updatedAt }),
			...(worker.failure ? { failure: worker.failure } : {}),
		});
	}
	const rank = (worker: BoardTaskWorker) => isActiveWorker(worker) ? 0 : worker.state === 'failed' ? 1 : 2;
	return workers.sort((a, b) => rank(a) - rank(b) || (rank(a) ? (b.endedAt ?? '').localeCompare(a.endedAt ?? '') : (a.runStartedAt ?? '').localeCompare(b.runStartedAt ?? '')));
}

/** Only for an older server. A newer one counts itself and knows a worker that did two parts, or a part the board leaves out. */
export function countWorkers(workers: readonly BoardTaskWorker[]): BoardWorkerCounts {
	const counts: BoardWorkerCounts = { working: 0, quiet: 0, waiting: 0, failed: 0, finished: 0, stopped: 0, active: 0, total: workers.length };
	for (const worker of workers) {
		counts[worker.state]++;
		if (isActiveWorker(worker)) counts.active++;
	}
	return counts;
}

const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
const numberWord = (count: number) => NUMBER_WORDS[count] ?? String(count);

/** "Three workers", "One worker on 6 parts", "No worker right now". */
export function workersHeading(active: number, parts?: number): string {
	if (active === 0) return 'No worker right now';
	return `${numberWord(active)} ${active === 1 ? 'worker' : 'workers'}${parts ? ` on ${parts} ${parts === 1 ? 'part' : 'parts'}` : ''}`;
}

/** "Six parts, all done"; dropped parts are not counted but still said. */
export function finishedPartsHeading(done: number, total: number, dropped: number): string {
	const parts = `${numberWord(total)} ${total === 1 ? 'part' : 'parts'}`;
	return `${total === 0 ? 'No parts left' : done === total ? `${parts}, ${total === 1 ? '' : 'all '}done` : `${parts}, ${done} done`}${dropped ? `, ${dropped} dropped` : ''}`;
}

/** Whole minutes in words that read well in a sentence: "under a minute", "24 min", "1 h 12 min", "3 d 4 h". */
export function durationWords(since: string, until: number): string | undefined {
	const start = Date.parse(since);
	if (!Number.isFinite(start)) return undefined;
	return minutesWords(Math.floor(Math.max(0, until - start) / 60_000));
}
export function minutesWords(minutes: number): string {
	if (minutes < 1) return 'under a minute';
	if (minutes < 60) return `${minutes} min`;
	const hours = Math.floor(minutes / 60);
	const [count, unit, rest, restUnit] = hours < 24 ? [hours, 'h', minutes % 60, 'min'] : [Math.floor(hours / 24), 'd', hours % 24, 'h'];
	return rest ? `${count} ${unit} ${rest} ${restUnit}` : `${count} ${unit}`;
}

export type WorkerCountWords = { state: 'working' | 'quiet' | 'waiting' | 'failed'; text: string };
/** The line under the heading: only the states that occur. One quiet worker also says for how long. */
export function workerCountWords(counts: BoardWorkerCounts, workers: readonly BoardTaskWorker[], now: number): WorkerCountWords[] {
	const quietOnes = workers.filter(worker => worker.state === 'quiet');
	const quietFor = counts.quiet === 1 && quietOnes[0]?.quiet ? durationWords(quietOnes[0].quiet.since, now) : undefined;
	return (['working', 'quiet', 'waiting', 'failed'] as const).flatMap(state => counts[state] > 0
		? [{ state, text: `${counts[state]} ${state}${state === 'quiet' && quietFor ? ` for ${quietFor}` : ''}` }] : []);
}

/** Why a worker shows no progress, or undefined while it works. Quiet is a fact, not an error. */
export function workerReason(worker: BoardTaskWorker): string | undefined {
	return workerReasonText(worker, iso => formatTime(iso, { hour: '2-digit', minute: '2-digit' }));
}

/** The step a worker is on, or the one it starts next. */
export function currentPlanStep(plan: readonly BoardLivePlanStep[] | undefined): BoardLivePlanStep | undefined {
	return plan?.find(step => step.status === 'doing') ?? plan?.find(step => step.status === 'todo');
}
/** What a worker does now, in its own words where it gave some. */
export function currentWork(worker: BoardTaskWorker): string | undefined {
	return currentPlanStep(worker.plan)?.text ?? worker.pulse?.label;
}

export function workerTranscript(worker: BoardTaskWorker, projectWorkers: readonly WorkerSummary[]): WorkerSummary | undefined {
	return projectWorkers.find(summary => summary.id === worker.name && summary.conversationId === worker.conversationId && (summary.threadId ?? 'main') === worker.threadId);
}
