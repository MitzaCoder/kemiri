/** What a project's store holds, counted for the deletion preview. Runs on a storage worker thread: a store can be gigabytes. */
import { ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import type { Answer } from "@kemiri/protocol";
import type { BoardState } from "./board.ts";
import { snapshot } from "./coordinator-delete-preview.ts";
import { openReadOnlySessionDatabase } from "./session-schema.ts";
import { stateKind } from "./state-identity.ts";
import type { StoredThreadsState } from "./threads.ts";
import type { WorkersState } from "./workers.ts";

export type InventoryWorkspace = { kind: "coordinator" | "job" | "worker"; label: string; path: string; name: string; jj: boolean };
export type ProjectInventory = {
	coordinators: number; jobs: number; workers: number; messages: number;
	requests: number; parts: number; openTasks: number; answers: number; questions: number;
	workerIds: string[]; workspaces: InventoryWorkspace[]; lastConversationId: number;
	running: { coordinators: number; jobs: number; workers: number };
};

export async function readProjectInventory(path: string): Promise<ProjectInventory> {
	const db = openReadOnlySessionDatabase(path);
	return db.transaction(async tx => {
		const threads = Object.values((await snapshot<StoredThreadsState>(tx, stateKind("threads")))?.threads ?? {});
		const board = await snapshot<BoardState>(tx, stateKind("board"));
		const answers = await snapshot<{ answers?: Record<string, Answer> }>(tx, stateKind("answers"));
		const counts = await tx.get<{ messages: number; last: number | null }>("SELECT (SELECT count(*) FROM entries) AS messages, (SELECT max(id) FROM conversations) AS last");
		const isRunning = async (conversationId: number) => !!(await snapshot<{ run?: unknown }>(tx, "pi.live", conversationId))?.run;
		const workspaces: InventoryWorkspace[] = [], workerIds: string[] = [];
		const running = { coordinators: Number(await isRunning(ROOT_CONVERSATION_ID)), jobs: 0, workers: 0 };
		let coordinators = 1, jobs = 0, workers = 0;
		const addWorkers = async (owner: number, prefix: string) => {
			for (const worker of Object.values((await snapshot<WorkersState>(tx, stateKind("workers"), owner))?.workers ?? {})) {
				workers++;
				workerIds.push(worker.id);
				if (worker.status === "running") running.workers++;
				if (worker.isolation === "workspace" && worker.workspacePath) workspaces.push({ kind: "worker", label: worker.title || worker.id, path: worker.workspacePath, name: `${prefix}${worker.id}`, jj: true });
			}
		};
		await addWorkers(ROOT_CONVERSATION_ID, "harness-");
		for (const thread of threads) {
			const coordinator = thread.kind === "coordinator";
			if (coordinator) coordinators++; else jobs++;
			if (await isRunning(thread.conversationId) || (!coordinator && thread.status === "running")) running[coordinator ? "coordinators" : "jobs"]++;
			workspaces.push({ kind: coordinator ? "coordinator" : "job", label: thread.title, path: thread.checkout, name: `harness-thread-${thread.id}`, jj: thread.checkoutKind === "jj" });
			await addWorkers(thread.conversationId, `harness-${thread.id}-`);
		}
		const tasks = board?.tasks ?? [];
		return {
			coordinators, jobs, workers, messages: counts?.messages ?? 0,
			requests: tasks.filter(task => !task.parent).length, parts: tasks.filter(task => task.parent).length,
			openTasks: tasks.filter(task => task.status !== "done" && task.status !== "dropped").length,
			answers: Object.keys(answers?.answers ?? {}).length, questions: board?.questions?.length ?? 0,
			workerIds, workspaces, lastConversationId: counts?.last ?? 0, running,
		};
	}).finally(() => db.close());
}
