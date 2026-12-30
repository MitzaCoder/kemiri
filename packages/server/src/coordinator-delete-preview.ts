import { apply, type Op } from "@earendil-works/chord/delta";
import { ROOT_CONVERSATION_ID, type JsonObject } from "@earendil-works/pi-durable";
import type { SqliteExecutor } from "@earendil-works/pi-durable/storage/sqlite";
import type { Answer, BoardTask, LandingTurn, ThreadMessage, ThreadsDeletePreviewResponse } from "@kemiri/protocol";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AdminCommands } from "./admin.ts";
import type { ArtifactStore } from "./artifacts.ts";
import type { BoardState, TaskHistoryState } from "./board.ts";
import type { ChatFileStore } from "./chat-files.ts";
import type { DraftStore } from "./drafts.ts";
import { ServerError } from "./errors.ts";
import { isMemoryFileId, type MemoryStore, parseMemoryFile } from "./memory.ts";
import type { Notifier } from "./notifications.ts";
import type { RequestLogStore } from "./request-log-store.ts";
import type { ScheduleStore } from "./schedules.ts";
import { openReadOnlySessionDatabase } from "./session-schema.ts";
import { stateKind } from "./state-identity.ts";
import { THREAD_MESSAGE_ENTRY } from "./thread-messages.ts";
import type { StoredThreadsState } from "./threads.ts";
import type { WorkerBrowserService } from "./worker-browser.ts";
import type { WorkersState } from "./workers.ts";

type Preview = Omit<ThreadsDeletePreviewResponse, "type" | "id">;
type Stores = {
	sessionPath: string; files: ChatFileStore; browsers: WorkerBrowserService;
	artifacts: ArtifactStore; memory: MemoryStore; schedules: ScheduleStore;
	drafts: DraftStore | undefined; admin: AdminCommands | undefined;
	log: RequestLogStore | undefined; notifications: Notifier | undefined;
};

function ids(values: Iterable<string>) {
	const ids = [...new Set(values)];
	return { ids, count: ids.length };
}
function counted<T>(items: T[]) { return { items, count: items.length }; }
function missing(error: unknown) {
	if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	return undefined;
}

// Opening a runtime can resume agents and sweep files. Replay current documents in one
// read-only transaction instead, including documents of archived threads and paused jobs.
export async function snapshot<T>(tx: SqliteExecutor, kind: string, owner: number = ROOT_CONVERSATION_ID, key = ""): Promise<T | undefined> {
	const doc = await tx.get<{ id: number }>(`SELECT id FROM documents WHERE kind = ? AND scope_kind = 'conversation'
		AND owner_id = ? AND key_value = ? AND retired_at IS NULL`, kind, owner, key);
	if (!doc) return undefined;
	const base = await tx.get<{ seq: number; version: number; content: string }>(
		"SELECT seq, version, content FROM document_revisions WHERE document_id = ? AND kind = 'base' ORDER BY seq DESC LIMIT 1", doc.id);
	if (!base) throw new Error(`Missing base for ${kind}`);
	let value: JsonObject = JSON.parse(base.content), cursor = base.seq;
	for (;;) {
		const page = await tx.all<{ seq: number; version: number; content: string }>(
			"SELECT seq, version, content FROM document_revisions WHERE document_id = ? AND seq > ? ORDER BY seq LIMIT 64", doc.id, cursor);
		for (const row of page) {
			if (row.version !== base.version) throw new Error(`Invalid revision chain for ${kind}`);
			value = apply(value, JSON.parse(row.content) as Op[]);
			cursor = row.seq;
		}
		if (page.length < 64) return value as T;
	}
}

/** A job's tasks belong to its parent coordinator. Request ownership wins over part ownership. */
export function deletionTasks(tasks: readonly BoardTask[], owners: ReadonlySet<string>, coordinatorOf: (id: string) => string) {
	const byId = new Map(tasks.map(t => [t.id, t]));
	const owns = (task: BoardTask) => owners.has(task.ownerThreadId ?? "main");
	const requests: string[] = [], parts: string[] = [], others: string[] = [], open: string[] = [];
	const handBack: Preview["changed"]["handBack"]["items"] = [];
	for (const task of tasks) {
		let root = task;
		const seen = new Set<string>();
		while (root.parent) {
			const parent = byId.get(root.parent);
			if (!parent || seen.has(parent.id)) throw new Error(`Invalid request ancestry for ${task.id}`);
			seen.add(parent.id);
			root = parent;
		}
		if (owns(root)) {
			(task.parent ? parts : requests).push(task.id);
			if (!owns(task)) others.push(task.id);
			if (task.status !== "done" && task.status !== "dropped") open.push(task.id);
		} else if (owns(task)) {
			handBack.push({ taskId: task.id, requestId: root.id, to: coordinatorOf(root.ownerThreadId ?? "main") });
		}
	}
	const removed = new Set([...requests, ...parts]);
	const links: Preview["changed"]["links"]["items"] = [], blockers: Preview["changed"]["blockers"]["items"] = [];
	for (const task of tasks) {
		if (removed.has(task.id)) continue;
		for (const targetId of task.blockedBy) if (removed.has(targetId)) blockers.push({ taskId: task.id, targetId });
		for (const targetId of task.related ?? []) if (removed.has(targetId)) links.push({ taskId: task.id, targetId, kind: "related" });
		if (task.foundWhile && removed.has(task.foundWhile)) links.push({ taskId: task.id, targetId: task.foundWhile, kind: "foundWhile" });
	}
	return { removed, erased: { requests: ids(requests), parts: ids(parts), partsOwnedByOthers: ids(others), openTasks: ids(open) },
		changed: { handBack: counted(handBack), links: counted(links), blockers: counted(blockers) } };
}

async function sessionInventory(tx: SqliteExecutor, threadId: string) {
	const roster = (await snapshot<StoredThreadsState>(tx, stateKind("threads")))?.threads ?? {};
	const target = roster[threadId];
	if (target?.kind !== "coordinator") throw new ServerError("bad_request", "Choose a coordinator other than General.");
	const jobs = Object.values(roster).filter(t => t.kind !== "coordinator" && t.parentThreadId === threadId);
	const threads = new Set([threadId, ...jobs.map(job => job.id)]);
	const chats: Preview["erased"]["chats"]["items"] = [];
	const directories: { path: string; id: string; checkout: boolean; jj: boolean }[] = [];
	async function addChat(kind: "coordinator" | "job" | "worker", threadId: string, conversationId: number, running: boolean, held: number, workerId?: string) {
		const counts = await tx.get<{ messageCount: number; queuedCount: number }>(`SELECT
			(SELECT count(*) FROM entries WHERE conversation_id = ? AND json_array_length(record, '$.model') > 0) AS messageCount,
			(SELECT count(*) FROM submissions WHERE conversation_id = ? AND status = 'queued') AS queuedCount`, conversationId, conversationId);
		chats.push({ kind, threadId, conversationId, ...(workerId ? { workerId } : {}), running,
			messageCount: counts!.messageCount, queuedCount: counts!.queuedCount + held });
	}
	for (const thread of [target, ...jobs]) {
		const live = await snapshot<{ run?: unknown }>(tx, "pi.live", thread.conversationId);
		await addChat(thread === target ? "coordinator" : "job", thread.id, thread.conversationId, !!live?.run || (thread !== target && thread.status === "running"), thread.heldInputs?.length ?? 0);
		directories.push({ path: thread.checkout, id: thread.id, checkout: true, jj: thread.checkoutKind === "jj" });
		const workers = await snapshot<WorkersState>(tx, stateKind("workers"), thread.conversationId);
		for (const worker of Object.values(workers?.workers ?? {})) {
			await addChat("worker", thread.id, worker.conversationId, worker.status === "running", 0, worker.id);
			if (worker.isolation === "workspace" && worker.workspacePath) directories.push({ path: worker.workspacePath, id: String(worker.conversationId), checkout: false, jj: true });
		}
		// Finished workers can fall off the roster. Their durable anchor still identifies the parent,
		// even after a later worker reuses the name. Never infer ownership from a name alone.
		const anchored = await tx.all<{ id: number }>(`SELECT c.id FROM conversations c JOIN tasks t ON t.id = c.owner_task_id
			WHERE c.owner_conversation_id = ? AND t.kind = ?`, thread.conversationId, stateKind("worker-anchor"));
		for (const { id } of anchored) {
			if (!chats.some(c => c.conversationId === id)) await addChat("worker", thread.id, id, false, 0);
		}
	}
	const board = await snapshot<BoardState>(tx, stateKind("board"));
	const tasks = deletionTasks(board?.tasks ?? [], threads, id => {
		const thread = roster[id];
		return thread && thread.kind !== "coordinator" ? thread.parentThreadId ?? "main" : id;
	});
	const handedAway: string[] = [];
	for (const task of board?.tasks ?? []) {
		if (tasks.removed.has(task.id) || threads.has(task.ownerThreadId ?? "main")) continue;
		const history = await snapshot<TaskHistoryState>(tx, stateKind("board-history"), ROOT_CONVERSATION_ID, task.id);
		// Ownership facts store the two IDs in a fixed label, not in the free-form task text.
		if (history?.timelineEntries?.some(e => e.source === "ownership" && [...threads].some(id =>
			e.label.startsWith(`Handed from ${id} to `) || e.label === `Released by ${id}` ||
			e.label === `Claimed by ${id}` || (e.label.startsWith("Handed from ") && e.label.endsWith(` to ${id}`))))) handedAway.push(task.id);
	}
	function onBoard(rows: { id: string; taskId: string | null; threadId?: string }[]) {
		const erased: string[] = [], changed: string[] = [];
		for (const row of rows) {
			if (row.taskId && tasks.removed.has(row.taskId)) erased.push(row.id);
			else if (threads.has(row.threadId ?? "main")) (row.taskId ? changed : erased).push(row.id);
		}
		return { erased: ids(erased), changed: ids(changed) };
	}
	const questions = onBoard(board?.questions ?? []), decisions = onBoard(board?.decisions ?? []);
	const answers = await snapshot<{ answers?: Record<string, Answer> }>(tx, stateKind("answers"));
	const erasedAnswers: string[] = [], changedAnswers: string[] = [];
	for (const answer of Object.values(answers?.answers ?? {})) {
		if (threads.has(answer.coordinatorId)) erasedAnswers.push(answer.id);
		else if (answer.taskId && tasks.removed.has(answer.taskId) || answer.exchanges?.some(e => threads.has(e.coordinatorId))) changedAnswers.push(answer.id);
	}
	const messages = (await snapshot<{ messages: ThreadMessage[] }>(tx, stateKind("thread-messages")))?.messages ?? [];
	const peers = messages.filter(m => threads.has(m.from) || threads.has(m.to));
	// The bounded peer log can lose an older message that is still in a surviving chat.
	const peerChats = new Map<number, string>([[ROOT_CONVERSATION_ID, "main"]]);
	for (const thread of Object.values(roster)) if (!threads.has(thread.id)) peerChats.set(thread.conversationId, thread.id);
	const blankIn = peers.filter(m => !threads.has(m.to)).map(m => m.to);
	const deliveries = await tx.all<{ conversationId: number }>(`SELECT DISTINCT conversation_id AS conversationId FROM entries
		WHERE conversation_id IN (SELECT value FROM json_each(?)) AND json_extract(record, '$.kind') = ?
		AND json_extract(record, '$.data.sourceId') IN (SELECT value FROM json_each(?))`,
		JSON.stringify([...peerChats.keys()]), THREAD_MESSAGE_ENTRY, JSON.stringify([...threads]));
	for (const delivery of deliveries) blankIn.push(peerChats.get(delivery.conversationId)!);
	const turn = await snapshot<LandingTurn>(tx, "kemiri.landing-turn");
	const position = turn?.queue.findIndex(q => q.coordinatorId === threadId) ?? -1;
	return { threads, directories, removed: tasks.removed, handedAway: ids(handedAway),
		erased: { ...tasks.erased, questions: questions.erased, decisions: decisions.erased, answers: ids(erasedAnswers),
			peerMessages: ids(peers.map(m => m.id)), chats: { ...counted(chats), jobs: jobs.length, workers: chats.length - threads.size,
				messageCount: chats.reduce((sum, c) => sum + c.messageCount, 0), queuedCount: chats.reduce((sum, c) => sum + c.queuedCount, 0),
				runningTurn: chats[0]!.running, runningJobs: chats.filter(c => c.kind === "job" && c.running).length,
				runningWorkers: chats.filter(c => c.kind === "worker" && c.running).length } },
		changed: { ...tasks.changed, questions: questions.changed, decisions: decisions.changed, answers: ids(changedAnswers),
			landingPosition: turn?.holder?.coordinatorId === threadId ? 0 : position < 0 ? -1 : position + 1,
			peerChats: ids(blankIn),
			waitingForReply: ids(peers.filter(m => m.awaitReply && !m.replied && !threads.has(m.from)).map(m => m.from)) } };
}

async function memoryInventory(memory: MemoryStore, projectId: string, threads: Set<string>, conversations: Set<number>) {
	const notes: { scope: string; fileId: string }[] = [], soleWriter: typeof notes = [], commits: string[] = [];
	for (const target of [{ scope: "project", projectId }, { scope: "global" }] as const) {
		const store = memory.scope(target);
		const owned = (project: string | null | undefined, conversation: number | null | undefined, coordinator?: string) =>
			project === projectId && (conversations.has(conversation ?? -1) || threads.has(coordinator ?? ""));
		const written = new Set<string>(), shared = new Set<string>();
		for (const change of await store.storedHistory()) {
			const ours = owned(change.source?.projectId, change.source?.conversationId, change.coordinatorId);
			if (ours) commits.push(change.commit);
			for (const file of change.files) (ours ? written : shared).add(file);
		}
		for (const entry of await readdir(store.dir, { withFileTypes: true }).catch(missing) ?? []) {
			if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
			const fileId = entry.name.slice(0, -3);
			if (!isMemoryFileId(fileId)) continue;
			const text = await readFile(join(store.dir, entry.name), "utf8");
			const { source } = parseMemoryFile(fileId, text, "");
			const current = owned(source?.projectId, source?.conversationId, source?.coordinatorId);
			if (!current && !written.has(fileId)) continue;
			const note = { scope: target.scope, fileId };
			notes.push(note);
			if (current && written.has(fileId) && !shared.has(fileId)) soleWriter.push(note);
		}
	}
	return { memoryNotes: counted(notes), soleWriterNotes: counted(soleWriter), memoryCommits: ids(commits) };
}

export async function previewCoordinatorDeletion(projectId: string, threadId: string, stores: Stores): Promise<Preview> {
	if (threadId === "main") throw new ServerError("bad_request", "General cannot be deleted.");
	const db = openReadOnlySessionDatabase(stores.sessionPath);
	const session = await db.transaction(tx => sessionInventory(tx, threadId)).finally(() => db.close());
	const { threads, removed, erased, changed } = session;
	const conversations = new Set(erased.chats.items.map(c => c.conversationId));
	const attachments: Preview["erased"]["attachments"]["items"] = [], profiles: string[] = [];
	for (const conversationId of conversations) {
		const directory = stores.files.directory(projectId, conversationId);
		for (const file of await readdir(directory, { withFileTypes: true }).catch(missing) ?? []) {
			if (file.isDirectory() && /^[a-f0-9]{32}$/.test(file.name)) attachments.push({ conversationId, id: file.name });
		}
		if (await stores.browsers.proofDirectory(projectId, conversationId)) profiles.push(String(conversationId));
	}
	const checkouts: string[] = [], workspaces: string[] = [];
	// A plain folder moves to `saved-changes` whole. A jj workspace is removed, and jj never holds what git ignores.
	let ignoredFiles = false;
	for (const dir of session.directories) {
		if (!(await lstat(dir.path).catch(missing))?.isDirectory()) continue;
		(dir.checkout ? checkouts : workspaces).push(dir.id);
		ignoredFiles ||= dir.jj;
	}
	const drafts = await stores.drafts?.storedDrafts(projectId) ?? [];
	const retained = new Set(drafts.filter(d => !threads.has(d.threadId)).flatMap(d => d.content?.attachments?.map(a => a.id) ?? []));
	const ownDrafts = drafts.filter(d => threads.has(d.threadId) && d.content);
	const draftAttachments = ids(ownDrafts.flatMap(d => d.content?.attachments?.map(a => a.id) ?? []).filter(id => !retained.has(id)));
	const artifacts: string[] = [], versions: string[] = [], edited: string[] = [];
	for (const artifact of await stores.artifacts.list(projectId, { limit: Infinity })) {
		const all = artifact.versions ?? [];
		const owned = all.filter(v => threads.has(v.threadId) || removed.has(v.madeForTaskId ?? v.taskId ?? ""));
		versions.push(...owned.map(v => v.id));
		if (owned.length && owned.length === all.length) artifacts.push(artifact.id);
		else if (owned.length || artifact.laterTaskIds?.some(id => removed.has(id))) edited.push(artifact.id);
	}
	const schedules = (await stores.schedules.list(projectId)).filter(s => threads.has(s.ownerThreadId ?? "main")).map(s => s.id);
	const { memoryNotes, soleWriterNotes, memoryCommits } = await memoryInventory(stores.memory, projectId, threads, conversations);
	const requestLogRows = stores.log?.conversationRowIds(projectId, conversations, threads) ?? [];
	const alerts = (stores.notifications?.storedAlerts() ?? []).filter(a => a.projectId === projectId && (
		threads.has(a.threadId ?? "") || threads.has(a.coordinatorId ?? "") || removed.has(a.taskId ?? "") ||
		schedules.includes(a.scheduleId ?? "") || artifacts.includes(a.artifactId ?? "") || erased.answers.ids.includes(a.answerId ?? "") ||
		erased.questions.ids.includes(a.questionId ?? "")));
	return { projectId, threadId,
		erased: { ...erased, schedules: ids(schedules), attachments: counted(attachments), drafts: ids(ownDrafts.map(d => d.threadId)), draftAttachments,
			artifacts: ids(artifacts), artifactVersions: ids(versions), checkouts: ids(checkouts), workspaces: ids(workspaces),
			browserProfiles: ids(profiles), alerts: ids(alerts.map(a => String(a.seq))), adminRequests: ids(stores.admin?.requestIdsFor(projectId, conversations) ?? []),
			ignoredFiles },
		changed: { ...changed, artifacts: ids(edited), memoryCommits, requestLogRows: { ids: requestLogRows, count: requestLogRows.length } },
		kept: { handedAway: session.handedAway, memoryNotes, soleWriterNotes } };
}
