import { lstat, mkdir, readdir, realpath, rename, rm, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { childEnvironment } from "./child-environment.ts";
import { saveAndRemoveWorkspace } from "./jj.ts";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { defineDoc, InboxDoc, LiveDoc, type ConversationId, type Cursor, type SubmissionId, type EntryRecord, type Tx } from "@earendil-works/pi-durable";
import type { ThreadsDeletionEvent, ThreadsDeletePreviewResponse } from "@kemiri/protocol";
import { AnswersDoc } from "./answers.ts";
import { openBoard, TaskHistoryDoc, touchByHarness, type BoardState, type TaskHistoryState } from "./board.ts";
import { deletionTasks } from "./coordinator-delete-preview.ts";
import { namesMemoryWriter, PendingCoordinatorNotes } from "./coordinator-notes.ts";
import { OverviewRecordsDoc } from "./overview-records.ts";
import type { ProjectManager, ProjectRuntime } from "./runtime.ts";
import { ThreadMessagesDoc } from "./thread-messages.ts";
import { ThreadsDoc } from "./threads.ts";
import { WorkersDoc } from "./workers.ts";

// The journal lives in the same commit as the roster change. Only physical cleanup remains after that commit.
export type DeletionCleanup = {
	id: string; threadIds: string[]; conversationIds: number[]; taskIds: string[]; answerIds: string[];
	removeSoleWriterNotes?: boolean;
	questionIds: string[]; scheduleIds: string[]; alerts: number[];
	workspaces: { threadId: string; workerId?: string; jj: boolean }[];
};
export type ScrubTargets = Pick<DeletionCleanup, "threadIds" | "conversationIds" | "taskIds" | "answerIds" | "questionIds" | "scheduleIds" | "alerts">;
export type RemovalState = { scrub?: ScrubTargets[]; cleanup: DeletionCleanup[]; hiddenEntries: number[]; retiredChats: number[] };
export const RemovalDoc = defineDoc<RemovalState>({
	kind: "kemiri.coordinator-removal", scope: "conversation", version: 1, history: "latest", fork: "initial",
	initial: () => ({ cleanup: [], hiddenEntries: [], retiredChats: [] }), checkpointWhen: () => true,
});

const anonymous = "a deleted coordinator";
function anonymizeWriters(value: unknown, threads: Set<string>) {
	if (!value || typeof value !== "object") return;
	const record = value as Record<string, unknown>;
	if (typeof record.threadId === "string" && threads.has(record.threadId)) {
		record.threadId = anonymous;
		if ("workerId" in record) record.workerId = null;
	}
	if (typeof record.coordinatorId === "string" && threads.has(record.coordinatorId)) record.coordinatorId = anonymous;
	for (const child of Object.values(record)) anonymizeWriters(child, threads);
}

function cleanHistory(history: TaskHistoryState, threads: Set<string>, messageIds: Set<string>, removed: Set<string>) {
	if (history.timelineEntries) history.timelineEntries = history.timelineEntries.filter(entry => {
		if (entry.ref && (messageIds.has(entry.ref) || removed.has(entry.ref))) return false;
		if (entry.actor && threads.has(entry.actor.threadId)) {
			delete entry.actor;
			delete entry.live;
			entry.label = "Work by a deleted coordinator";
			delete entry.detail;
		}
		if (entry.source === "ownership") entry.label = entry.label.split(" ").map(word => threads.has(word) ? anonymous : word).join(" ");
		return true;
	});
	if (history.events) history.events = history.events.filter(e => !e.ref || (!removed.has(e.ref) && !messageIds.has(e.ref)));
	anonymizeWriters(history, threads);
}

function trimBoardIndexes(board: BoardState, threads: Set<string>, chats: Set<number>, removed: Set<string>, questions: Set<string>) {
	for (const id of removed) {
		for (const index of [board.reportAudit?.coverage, board.partDropReasons, board.taskClosures, board.taskActivity, board.reportTracking, board.taskStepsNotices,
			board.taskReviewNoticeTurns, board.latestTaskDeploy, board.inProgress, board.taskWatcherPublications]) if (index) delete index[id];
	}
	for (const id of questions) {
		for (const index of [board.questionWaitReturns, board.outsideModelApprovals, board.acpInteractions, board.clarificationReminders]) if (index) delete index[id];
	}
	for (const id of threads) {
		for (const index of [board.chatDetailCounts, board.taskFocus, board.reportInFlight, board.chatDetailWrites, board.reportChatCandidates]) if (index) delete index[id];
	}
	for (const [id, task] of Object.entries(board.taskFocus ?? {})) if (removed.has(task)) delete board.taskFocus![id];
	for (const [id, job] of Object.entries(board.taskWatcherJobs ?? {})) if (removed.has(job.taskId) || threads.has(job.source.threadId)) delete board.taskWatcherJobs![id];
	for (const tracking of Object.values(board.taskActivity ?? {})) {
		for (const [id, source] of Object.entries(tracking.sources)) if (threads.has(source.actor.threadId)) delete tracking.sources[id];
		if (tracking.liveLines) tracking.liveLines = tracking.liveLines.filter(line => !line.actor || !threads.has(line.actor.threadId));
	}
	for (const tracking of Object.values(board.reportTracking ?? {})) if (tracking.inFlight && threads.has(tracking.inFlight.owner)) delete tracking.inFlight;
	for (const [id, turn] of Object.entries(board.taskReviewNoticeTurns ?? {})) if (chats.has(turn.conversationId)) delete board.taskReviewNoticeTurns![id];
	for (const [id, notice] of Object.entries(board.taskStepsNotices ?? {})) if (threads.has(notice.coordinatorId ?? "") || chats.has(notice.turn?.conversationId ?? -1)) delete board.taskStepsNotices![id];
	if (board.pausedNotices) board.pausedNotices = board.pausedNotices.filter(n => !threads.has(n.owner) && !removed.has(n.taskId));
	if (board.userMoveNotices) board.userMoveNotices = board.userMoveNotices.filter(n => !threads.has(n.target) && ![...threads].some(id => n.content.includes(id)));
	if (board.reportOutbox) board.reportOutbox = board.reportOutbox.filter(row => !threads.has(row.owner) && !row.admissions.some(a => removed.has(a.taskId)));
	if (board.waitingReturns) board.waitingReturns = board.waitingReturns.filter(row => !removed.has(row.task.id) && !threads.has(row.task.ownerThreadId ?? ""));
	for (const id of [...removed, ...questions]) {
		if (board.laterTimes) delete board.laterTimes[id];
		if (board.laterUrgent) delete board.laterUrgent[id];
	}
}

/** Identify peer inputs by durable provenance only. A paused batch can also contain ordinary owner text. */
function isPeer(data: unknown, threads: Set<string>, messages: Set<string>) {
	const labels = data as { sourceId?: string; threadMessageId?: string; threadMessageIds?: string[]; harnessInput?: string } | undefined;
	return !!labels && ((labels.harnessInput === "message" && threads.has(labels.sourceId ?? "")) || messages.has(labels.threadMessageId ?? "") || labels.threadMessageIds?.some(id => messages.has(id)));
}

async function peerEntries(tx: Tx, conversationId: ConversationId, threads: Set<string>, messages: Set<string>) {
	const entries: EntryRecord[] = [];
	let cursor: Cursor | undefined;
	do {
		const page = await tx.scanEntries({ conversationId }, 128, cursor);
		for (const entry of page.items) if (isPeer(entry.data, threads, messages)) entries.push(entry);
		cursor = page.next;
	} while (cursor);
	return entries;
}

export async function commitDeletion(runtime: ProjectRuntime, event: ThreadsDeletionEvent,
	preview: Omit<ThreadsDeletePreviewResponse, "type" | "id">, now: number): Promise<DeletionCleanup> {
	const main = runtime.conversation.id;
	const threads = new Set(event.threadIds), chats = new Set(event.conversationIds);
	const id = crypto.randomUUID();
	const result = await runtime.harness.commit(async tx => {
		const roster = await tx.doc(ThreadsDoc, main);
		if (roster.threads[event.threadId]?.deletePause?.operationId !== event.operationId) throw new Error("Deletion pause changed");
		const owner = (thread: string) => roster.threads[thread]?.kind === "coordinator" ? thread : roster.threads[thread]?.parentThreadId ?? "main";
		const board = await openBoard(tx, main);
		const plan = deletionTasks(board.tasks, threads, owner);
		const removed = plan.removed;
		const saved = new Set(event.keepOpenTasks ? plan.erased.openTasks.ids : []);
		for (const task of saved) removed.delete(task);
		const returned = new Map(plan.changed.handBack.items.map(item => [item.taskId, item.to]));
		const messages = await tx.doc(ThreadMessagesDoc, main);
		const peers = messages.messages.filter(m => threads.has(m.from) || threads.has(m.to));
		const messageIds = new Set(peers.map(m => m.id));
		const notices = new Map<string, Set<string>>();
		function notify(target: string, text: string) {
			const lines = notices.get(target) ?? new Set<string>();
			lines.add(text);
			notices.set(target, lines);
		}
		for (const message of peers) if (!threads.has(message.from) && message.awaitReply && !message.replied) notify(owner(message.from), "A coordinator was deleted.");
		messages.messages = messages.messages.filter(m => !messageIds.has(m.id));
		for (const message of messages.messages) if (message.taskId && removed.has(message.taskId)) delete message.taskId;

		const answers = await tx.doc(AnswersDoc, main);
		const answerIds = new Set<string>();
		for (const row of Object.values(answers.answers ?? {})) {
			if (threads.has(row.coordinatorId)) { answerIds.add(row.id); delete answers.answers![row.id]; continue; }
			if (row.taskId && removed.has(row.taskId)) delete row.taskId;
			if (row.exchanges) row.exchanges = row.exchanges.filter(x => !threads.has(x.coordinatorId));
		}
		for (const row of Object.values(answers.answers ?? {})) if (row.related) row.related = row.related.filter(key => !answerIds.has(key));
		const overview = await tx.doc(OverviewRecordsDoc, main);
		for (const key of removed) {
			delete overview.tasks[key];
			await tx.retireDoc(TaskHistoryDoc, main, key);
		}
		for (const record of Object.values(overview.tasks)) for (const [key, run] of Object.entries(record.runs ?? {})) {
			if (chats.has(run.conversationId ?? -1)) delete record.runs![key];
		}
		const schedules = new Set(preview.erased.schedules.ids);
		board.tasks = board.tasks.filter(task => !removed.has(task.id));
		for (const task of board.tasks) {
			const revision = task.revision;
			const before = JSON.stringify(task);
			if (saved.has(task.id) || returned.has(task.id)) {
				const to = returned.get(task.id) ?? "main";
				task.ownerThreadId = to === "main" ? null : to;
				if (task.status === "in_progress") touchByHarness(board, task, "todo", new Date(now).toISOString());
				if (task.parent && removed.has(task.parent)) delete task.parent;
			}
			if (task.scheduleId && schedules.has(task.scheduleId)) task.scheduleId = null;
			if (task.fromAnswer && answerIds.has(task.fromAnswer)) delete task.fromAnswer;
			if (task.foundWhile && removed.has(task.foundWhile)) delete task.foundWhile;
			if (task.related) task.related = task.related.filter(key => !removed.has(key));
			if (task.blockedBy.some(key => removed.has(key))) {
				task.blockedBy = task.blockedBy.filter(key => !removed.has(key));
				notify(owner(task.ownerThreadId ?? "main"), `${task.id} no longer waits for a deleted task.`);
			}
			anonymizeWriters(task.report, threads);
			const history = await tx.doc(TaskHistoryDoc, main, task.id, null) as TaskHistoryState;
			const prior = JSON.stringify(history);
			cleanHistory(history, threads, messageIds, removed);
			if (prior !== JSON.stringify(history)) task.timelineRevision = history.revision = (history.revision ?? 0) + 1;
			if (task.revision === revision && before !== JSON.stringify(task)) touchByHarness(board, task, task.status, new Date(now).toISOString());
		}
		const keepRecord = (row: { threadId?: string; taskId: string | null }) => {
			if (row.taskId && removed.has(row.taskId)) return false;
			if (!threads.has(row.threadId ?? "")) return true;
			if (!row.taskId) return false;
			delete row.threadId;
			return true;
		};
		const questions = new Set<string>();
		board.questions = board.questions.filter(q => { if (keepRecord(q)) return true; questions.add(q.id); return false; });
		board.decisions = board.decisions.filter(keepRecord);
		trimBoardIndexes(board, threads, chats, removed, questions);
		board.updatedAt = new Date(now).toISOString();
		board.userMoveNotices ??= [];
		for (const [target, lines] of notices) board.userMoveNotices.push({ target, content: `[board] ${[...lines].join(" ")}`, requestId: `board-change:${id}:${target}` });

		const cleanup: DeletionCleanup = { id, threadIds: [...threads], conversationIds: [...chats], taskIds: [...removed],
			removeSoleWriterNotes: event.removeSoleWriterNotes ?? false,
			answerIds: [...answerIds], questionIds: [...questions], scheduleIds: [...schedules], alerts: preview.erased.alerts.ids.map(Number), workspaces: [] };
		for (const thread of Object.values(roster.threads)) {
			if (!threads.has(thread.id)) {
				if (owner(thread.id) === event.threadId) throw new Error("Job added during deletion");
				if (thread.heldInputs) thread.heldInputs = thread.heldInputs.filter(item => !isPeer(item.entry?.data, threads, messageIds));
				if (thread.taskId && removed.has(thread.taskId)) thread.taskId = null;
				continue;
			}
			const workers = await tx.doc(WorkersDoc, thread.conversationId as ConversationId);
			for (const worker of Object.values(workers.workers)) {
				if (!chats.has(worker.conversationId)) throw new Error("Worker added during deletion");
				if (worker.workspacePath && worker.isolation === "workspace") cleanup.workspaces.push({ threadId: thread.id, workerId: worker.id, jj: true });
			}
			workers.workers = {};
			cleanup.workspaces.push({ threadId: thread.id, jj: thread.checkoutKind === "jj" });
		}
		const journal = await tx.doc(RemovalDoc, main);
		const edits = new Map<ConversationId, EntryRecord[]>();
		const settle: SubmissionId[] = [];
		for (const place of runtime.coordinators.places()) {
			const cid = place.conversationId as ConversationId;
			if (chats.has(cid)) continue;
			const notes = await tx.doc(PendingCoordinatorNotes, cid);
			notes.notes = notes.notes.filter(n => n.channel === "memory" ? !namesMemoryWriter(n.line, event.threadIds)
				: !event.threadIds.some(t => n.key.startsWith(`${t}:`)));
			const inbox = await tx.doc(InboxDoc, cid);
			for (const input of inbox.items) if (isPeer(input.entry?.data, threads, messageIds)) settle.push(input.id);
			inbox.items = inbox.items.filter(input => !settle.includes(input.id));
			const deliveries = await peerEntries(tx, cid, threads, messageIds);
			if (deliveries.length) edits.set(cid, deliveries);
		}
		for (const cid of chats) {
			const live = await tx.doc(LiveDoc, cid as ConversationId);
			if (live.run) throw new Error("Conversation still running");
			const inbox = await tx.doc(InboxDoc, cid as ConversationId);
			settle.push(...inbox.items.map(item => item.id));
			inbox.items = [];
		}
		const hidden = [...edits.values()].flat().map(e => e.id);
		journal.hiddenEntries.push(...hidden);
		journal.retiredChats.push(...chats);
		journal.cleanup.push(cleanup);
		journal.scrub ??= [];
		const { id: _operation, workspaces: _files, ...targets } = cleanup;
		journal.scrub.push(targets);
		await runtime.threads.removeFromRoster(tx, roster, event.threadId, threads, removed);
		for (const [cid, entries] of edits) {
			await tx.appendEntry(cid, { kind: "kemiri.peer-redaction", edits: entries.map(entry => {
				const ordinary = (entry.data as { peerDisplayContent?: string } | undefined)?.peerDisplayContent;
				return ordinary ? { target: entry.id, action: "replace" as const, messages: [{ role: "user" as const, content: ordinary, timestamp: now }] }
					: { target: entry.id, action: "omit" as const };
			}) });
		}
		for (const submission of settle) tx.settleSubmission(submission, { status: "unanswered", reason: "deleted" });
		return { cleanup, hidden };
	}, BACKGROUND_CONTEXT);
	for (const entry of result.hidden) runtime.coordinators.hiddenEntries.add(entry);
	await runtime.threads.detachDeleted(threads);
	runtime.harness.resume();
	await runtime.board.deliverUserMoveNotices();
	return result.cleanup;
}

/** The folder at `parts` below `root`, or the first link or file found where one of its folders belongs. */
async function findThreadFolder(root: string, parts: readonly string[]) {
	let path = root;
	for (const part of parts) {
		path = join(path, part);
		const info = await lstat(path).catch(error => { if (error.code !== "ENOENT") throw error; });
		if (!info) return undefined;
		if (!info.isDirectory()) return { path, directory: false };
	}
	return { path, directory: true };
}

/** Move a folder, or a link without following it, into the project's private `saved-changes`. */
async function moveToSavedChanges(projectData: string, path: string) {
	const saved = join(projectData, "saved-changes");
	await mkdir(saved, { recursive: true, mode: 0o700 });
	const target = join(saved, crypto.randomUUID());
	await rename(path, target).catch(async error => {
		if (error.code !== "EXDEV") throw error;
		// The folder is on another disk than the private area: copy it there, then drop what can be dropped.
		const copy = Bun.spawn(["cp", "-a", "--", path, target], { env: childEnvironment(), stdout: "ignore", stderr: "ignore" });
		if (await copy.exited !== 0) {
			await rm(target, { recursive: true, force: true });
			throw error;
		}
		await rm(path, { recursive: true, force: true }).catch(() => undefined);
	});
}

/** Derive every removal path from trusted project storage, never from a saved arbitrary path. */
export async function finishDeletion(manager: ProjectManager, runtime: ProjectRuntime, cleanup: DeletionCleanup) {
	const projectId = runtime.project.id;
	const threads = new Set(cleanup.threadIds), tasks = new Set(cleanup.taskIds), chats = new Set(cleanup.conversationIds);
	await manager.removeCoordinatorRecords(projectId, cleanup);
	await manager.artifacts.removeCoordinator(projectId, threads, tasks, chats);
	for (const cid of chats) {
		await manager.files.removeConversation(projectId, cid);
		await manager.browsers.cleanup(projectId, cid, true);
	}
	const projectData = manager.store.projectDir(projectId);
	const root = join(projectData, "threads");
	for (const { threadId, workerId, jj } of cleanup.workspaces) {
		if (![threadId, workerId ?? "checkout"].every(part => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(part))) throw new Error("Invalid workspace identity");
		const parts = workerId ? [threadId, "workers", workerId] : [threadId, "checkout"];
		await runtime.workers.withWorkspaceOperation(join(root, ...parts), async () => {
			const found = await findThreadFolder(root, parts);
			if (!found) return;
			const { path, directory } = found;
			// Never follow a link: it may lead to the project or to any other folder of the owner.
			if (!directory) await moveToSavedChanges(projectData, path);
			else if (jj) {
				// The data folder itself may be reached through a link.
				const name = workerId ? `harness-${threadId}-${workerId}` : `harness-thread-${threadId}`;
				if (!await saveAndRemoveWorkspace(runtime.project.path, name, await realpath(path))) await moveToSavedChanges(projectData, path);
			} else if ((await readdir(path)).length) {
				// A plain directory has no revision store. Preserve edits instead of silently deleting them.
				await moveToSavedChanges(projectData, path);
			} else await rmdir(path);
		});
	}
	await runtime.harness.commit(async tx => {
		const journal = await tx.doc(RemovalDoc, runtime.conversation.id);
		journal.cleanup = journal.cleanup.filter(row => row.id !== cleanup.id);
	}, BACKGROUND_CONTEXT);
	for (const thread of threads) runtime.coordinators.deleting.delete(thread);
}
