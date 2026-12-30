import type { Board, BoardDeltaEvent } from "@kemiri/protocol";

type RowsDelta<Row> = { upsert?: Row[]; remove?: string[]; order?: string[] };

function applyRowsDelta<Row extends { id: string }>(rows: Row[], delta: RowsDelta<Row> | undefined): Row[] {
	if (!delta) return rows;
	const byId = new Map(rows.map(row => [row.id, row]));
	for (const id of delta.remove ?? []) byId.delete(id);
	for (const row of delta.upsert ?? []) byId.set(row.id, row);
	return delta.order ? delta.order.map(id => byId.get(id)!) : [...byId.values()];
}

export function applyBoardDelta(before: Board, delta: BoardDeltaEvent): Board | undefined {
	let tasks = applyRowsDelta(before.tasks, delta.tasks);
	if (delta.taskLive) {
		const liveByTask = new Map(delta.taskLive.map(({ taskId, ...live }) => [taskId, live]));
		tasks = tasks.map(task => {
			const changes = liveByTask.get(task.id);
			if (!changes || !task.live) return task;
			liveByTask.delete(task.id);
			const { lines, ...metadata } = changes;
			return { ...task, live: { ...metadata, lines: applyRowsDelta(task.live.lines, lines) } };
		});
		if (liveByTask.size) return undefined;
	}
	if (delta.taskWorkers) {
		const workersByTask = new Map(delta.taskWorkers.map(change => [change.taskId, change]));
		tasks = tasks.map(task => {
			const change = workersByTask.get(task.id);
			if (!change) return task;
			workersByTask.delete(task.id);
			const { workers: beforeWorkers = [], workerCounts: _counts, ...rest } = task;
			const workers = applyRowsDelta(beforeWorkers, change.workers);
			return { ...rest, ...(workers.length ? { workers } : {}), ...(change.workerCounts ? { workerCounts: change.workerCounts } : {}) };
		});
		if (workersByTask.size) return undefined;
	}
	const archivedLinks = applyRowsDelta(before.archivedLinks ?? [], delta.archivedLinks);
	return {
		tasks,
		questions: applyRowsDelta(before.questions, delta.questions),
		decisions: applyRowsDelta(before.decisions, delta.decisions),
		...(archivedLinks.length ? { archivedLinks } : {}),
		updatedAt: delta.updatedAt,
	};
}
