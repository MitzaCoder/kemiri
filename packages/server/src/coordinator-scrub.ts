import { apply, type Op } from "@earendil-works/chord/delta";
import { ROOT_CONVERSATION_ID, type JsonObject } from "@earendil-works/pi-durable";
import type { Database } from "bun:sqlite";
import { openBunSqliteReadOnly } from "./sqlite-readonly.ts";
import { existsSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { namesMemoryWriter, type PendingCoordinatorNote } from "./coordinator-notes.ts";
import type { RemovalState, ScrubTargets } from "./coordinator-removal.ts";
import type { ProjectStore } from "./projects.ts";
import { compactClosedLog, requestLogFiles, scrubBackend } from "./scrub-backend.ts";
import { exclusiveDatabase, removeSqliteCopy, replaceWithCompactCopy, scrubStage, type FreeBytes } from "./scrub-sqlite.ts";
import { stateKind } from "./state-identity.ts";

const journalKind = "kemiri.coordinator-removal";
function journalId(db: Database) {
	if (!db.query("SELECT 1 FROM sqlite_schema WHERE name='documents'").get()) return;
	return db.query<{ id: number }, [string, number]>(`SELECT id FROM documents WHERE kind=? AND scope_kind='conversation'
		AND owner_id=? AND retired_at IS NULL`).get(journalKind, ROOT_CONVERSATION_ID)?.id;
}

// Read the latest base and apply only its tail, exactly as pi-durable does. Never rebase a rewindable agent document.
function materialize(db: Database, id: number, observe?: (value: JsonObject) => void) {
	const base = db.query<{ seq: number; version: number; content: string }, [number]>(
		"SELECT seq, version, content FROM document_revisions WHERE document_id=? AND kind='base' ORDER BY seq DESC LIMIT 1").get(id);
	if (!base) throw new Error("Missing document base");
	let value = JSON.parse(base.content) as JsonObject;
	let seq = base.seq;
	observe?.(value);
	for (const row of db.query<{ seq: number; version: number; kind: string; content: string }, [number, number]>(
		"SELECT * FROM document_revisions WHERE document_id=? AND seq>? ORDER BY seq").iterate(id, seq)) {
		if (row.version !== base.version || row.kind !== "delta") throw new Error("Unexpected document revision");
		value = apply(value, JSON.parse(row.content) as Op[]);
		seq = row.seq;
		observe?.(value);
	}
	return { value, seq, version: base.version };
}

function targetsFor(db: Database, journal: RemovalState): ScrubTargets {
	const records = journal.scrub ?? [];
	const chats = journal.retiredChats;
	if (!chats.length || chats.some(id => !Number.isSafeInteger(id) || id <= ROOT_CONVERSATION_ID)) throw new Error("Invalid retired chat");
	const count = db.query("SELECT count(*) FROM conversations WHERE id IN (SELECT value FROM json_each(?))").values(JSON.stringify(chats))[0]?.[0];
	if (count !== new Set(chats).size) throw new Error("Unknown retired chat");
	const ids = new Set(records.flatMap(r => r.threadIds));
	// The original pause journal contained only conversation IDs. Recover thread identities from structured
	// ownership in older rosters, not by guessing from names in free text.
	const roster = db.query<{ id: number }, [string, number]>("SELECT id FROM documents WHERE kind=? AND owner_id=? AND retired_at IS NULL")
		.get(stateKind("threads"), ROOT_CONVERSATION_ID);
	if (!roster) throw new Error("Missing roster");
	const { value } = materialize(db, roster.id, snapshot => {
		for (const [id, row] of Object.entries(snapshot.threads as Record<string, { conversationId: number }>)) {
			if (chats.includes(row.conversationId)) ids.add(id);
		}
	});
	if (!ids.size || ids.has("main") || [...ids].some(id => Object.hasOwn(value.threads as object, id))) throw new Error("Ambiguous ownership");
	return { threadIds: [...ids], conversationIds: chats, taskIds: records.flatMap(r => r.taskIds),
		answerIds: records.flatMap(r => r.answerIds), questionIds: records.flatMap(r => r.questionIds),
		scheduleIds: records.flatMap(r => r.scheduleIds), alerts: records.flatMap(r => r.alerts) };
}

function compactDocuments(db: Database, threads: string[]) {
	const docs = db.query<{ id: number; kind: string }, []>(`SELECT id,kind FROM documents WHERE retired_at IS NULL AND json_extract(record,'$.history')='latest'`).all();
	for (const { id, kind } of docs) {
		const { value, seq, version } = materialize(db, id);
		// Earlier deletion commits could leave writer notices queued under topic keys.
		if (kind === "kemiri.pending-coordinator-notes") {
			value.notes = (value.notes as PendingCoordinatorNote[]).filter(n => n.channel !== "memory" || !namesMemoryWriter(n.line, threads));
		}
		db.query("DELETE FROM document_revisions WHERE document_id=?").run(id);
		db.query("INSERT INTO document_revisions(document_id,seq,kind,version,content) VALUES (?,?,'base',?,?)")
			.run(id, seq, version, JSON.stringify(value));
	}
}

// A send is stored twice: the arguments in an assistant call and the receipt in its paired result.
// Keep the pair valid for model replay. Start calls learn the assigned ID only in their result.
function cleanThreadTools(db: Database, threads: string[]) {
	const update = db.query("UPDATE entries SET record=? WHERE id=?");
	const calls = new Set<string>();
	const candidates = db.query<{ id: number; record: string }, []>(`SELECT id,record FROM entries
		WHERE instr(record,'"thread_') OR instr(record,'"coordinator_start"') ORDER BY id DESC`);
	for (const { id, record } of candidates.iterate()) {
		const entry = JSON.parse(record);
		let changed = false;
		for (const message of entry.model ?? []) {
			if (message.role === "toolResult" && (message.toolName?.startsWith("thread_") || message.toolName === "coordinator_start")) {
				if (threads.includes(message.details?.threadId)) {
					calls.add(JSON.stringify([entry.conversationId, message.toolCallId]));
					delete message.details;
					message.content = [{ type: "text", text: "" }];
					changed = true;
				} else if (message.toolName === "thread_list") {
					for (const block of message.content) if (block.type === "text") {
						const parts = block.text.split("\n\n").filter((line: string) => !threads.some(t => line.startsWith(`${t} — `)));
						block.text = parts.join("\n\n");
						changed = true;
					}
				}
			}
			if (message.role === "assistant") for (const block of message.content) {
				if (block.type !== "toolCall") continue;
				if (calls.delete(JSON.stringify([entry.conversationId, block.id])) ||
					(block.name?.startsWith("thread_") && threads.includes(block.arguments?.id))) {
					block.arguments = {};
					changed = true;
				}
			}
		}
		if (changed) update.run(JSON.stringify(entry), id);
	}
}

// Other transcripts keep their linked entry positions and ordinary chat text. Discard structured peer payloads,
// including copies embedded in context edits and roster notices that prepended a message to the same turn.
function cleanDeliveries(db: Database, hidden: number[], targets: ScrubTargets) {
	const ids = JSON.stringify(hidden);
	const update = db.query("UPDATE entries SET record=? WHERE id=?");
	const rows = db.query<{ id: number; record: string }, [string]>(`SELECT id,record FROM entries WHERE id IN (SELECT value FROM json_each(?))
		OR instr(record,'"edits"') OR instr(record,'"kemiri.coordinator-note"')`);
	for (const { id, record } of rows.iterate(ids)) {
		const entry = JSON.parse(record);
		if (hidden.includes(id)) {
			const content = entry.data?.peerDisplayContent;
			const model = content ? [{ role: "user", content, timestamp: entry.model?.[0]?.timestamp ?? 0 }] : [];
			update.run(JSON.stringify({ id, conversationId: entry.conversationId, head: entry.head, kind: "pi.user", model }), id);
			continue;
		}
		const edits = entry.edits as { target: number; messages?: { content: unknown }[] }[] | undefined;
		if (edits) entry.edits = edits.filter(edit => !hidden.includes(edit.target));
		if (entry.kind === "kemiri.peer-redaction" && !entry.edits?.length) {
			delete entry.edits;
			entry.kind = "pi.user";
		}
		if (entry.kind === "kemiri.coordinator-note") {
			const mentions = (s: unknown) => typeof s === "string" && targets.threadIds.some(t => s.includes(`(${t})`) || s.includes(`[from ${t}]`));
			const writerNotice = (m: { content: unknown }) => typeof m.content === "string" && m.content.startsWith("[memory] ") && namesMemoryWriter(m.content, targets.threadIds);
			const attributed = entry.model?.some(writerNotice) || edits?.some(e => e.messages?.slice(0, -1).some(writerNotice));
			if (mentions(entry.data?.summary) || (entry.data?.channel === "memory" && attributed)) {
				delete entry.data; delete entry.model; entry.kind = "pi.user";
			}
			for (const edit of entry.edits ?? []) if (edit.messages) {
				// The last message is the user's own input, not a generated notice.
				edit.messages = edit.messages.filter((m: { content: unknown }, i: number) => i === edit.messages.length - 1 || (!mentions(m.content) && !writerNotice(m)));
			}
		}
		if (JSON.stringify(entry) !== record) update.run(JSON.stringify(entry), id);
	}
}

function eraseRows(db: Database, journal: RemovalState, targets: ScrubTargets, journalId: number) {
	// IDs come from a single allocator. Keep its high-water marks unchanged, including across restart.
	db.exec("CREATE TEMP TABLE erased(id INTEGER PRIMARY KEY)");
	db.query("INSERT INTO erased SELECT value FROM json_each(?)").run(JSON.stringify(targets.conversationIds));
	// A kickoff lives on General, but its input belongs to the new conversation.
	db.query(`INSERT OR IGNORE INTO erased SELECT id FROM tasks WHERE kind=? AND json_extract(record,'$.input.conversationId') IN erased`)
		.run(stateKind("thread-kickoff"));
	db.exec(`INSERT OR IGNORE INTO erased SELECT owner_task_id FROM conversations WHERE id IN erased AND owner_task_id IS NOT NULL;
		INSERT OR IGNORE INTO erased SELECT id FROM tasks WHERE conversation_id IN erased;
		INSERT OR IGNORE INTO erased SELECT id FROM entries WHERE conversation_id IN erased;
		INSERT OR IGNORE INTO erased SELECT id FROM submissions WHERE conversation_id IN erased;
		INSERT OR IGNORE INTO erased SELECT id FROM documents WHERE scope_kind IN ('conversation','task') AND owner_id IN erased;`);
	db.query(`INSERT OR IGNORE INTO erased SELECT id FROM documents WHERE kind=? AND retired_at IS NOT NULL AND
		(key_value IN (SELECT value FROM json_each(?)) OR NOT EXISTS (SELECT 1 FROM document_revisions WHERE document_id=documents.id))`)
		.run(stateKind("board-history"), JSON.stringify(targets.taskIds));
	db.query("INSERT INTO erased VALUES (?)").run(journalId);
	db.query(`INSERT OR IGNORE INTO erased SELECT id FROM submissions WHERE json_extract(record,'$.entry') IN (SELECT value FROM json_each(?))
		AND request_id LIKE 'thread-message:%'`).run(JSON.stringify(journal.hiddenEntries));
	db.exec("DELETE FROM document_revisions WHERE document_id IN erased");
	for (const table of ["entries", "submissions", "documents", "tasks", "conversations", "record_ids"]) db.exec(`DELETE FROM ${table} WHERE id IN erased`);
	cleanDeliveries(db, journal.hiddenEntries, targets);
	cleanThreadTools(db, targets.threadIds);
	compactDocuments(db, targets.threadIds);
	if (db.query("SELECT 1 FROM sqlite_schema WHERE name='kemiri_upgrade_copies'").get()) db.exec("DELETE FROM kemiri_upgrade_copies");
}

/** Rollback copies, and what an interrupted copy or restore left: each holds the store as it was before the erase. */
function removeOldCopies(path: string) {
	const prefix = basename(path);
	for (const name of readdirSync(dirname(path))) {
		if (!name.startsWith(prefix)) continue;
		const rest = name.slice(prefix.length);
		const copy = /^\.(?:pre-pi-\d+\.\d+\.\d+|schema-\d+-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-[a-f0-9-]{36})\.backup/.exec(rest)?.[0];
		if (copy && /^(?:-(?:wal|shm|journal))?$/.test(rest.slice(copy.length))) removeSqliteCopy(join(dirname(path), prefix + copy));
		else if ((copy && /^\.[a-f0-9-]{36}\.partial$/.test(rest.slice(copy.length))) || /^\.restoring-\d+$/.test(rest)) {
			rmSync(join(dirname(path), name), { recursive: true, force: true });
		}
	}
}

/** The committed removal of a session still to be erased, read without changing the store. */
function pendingJournal(db: Database) {
	const id = journalId(db);
	if (id === undefined) return;
	if (db.query("SELECT version FROM durable_schema WHERE singleton=1").values()[0]?.[0] !== 3) throw new Error("Unsupported schema");
	const journal = materialize(db, id).value as RemovalState;
	// File cleanup still needs this journal. Let runtime open retry it before a subsequent startup.
	if (journal.cleanup.length) throw new Error("Pending file cleanup");
	return { id, journal, targets: targetsFor(db, journal) };
}

/**
 * The part of an erase that runs at startup, before any store is in use: removes the backend's own records and says
 * whether the session still needs `scrubSessionFile`. It reads only the removal journal and the roster, and changes only
 * the deleted rows, so it does not grow with the size of the session.
 */
export async function prepareScrub(store: ProjectStore, projectId: string, configuredLog?: string): Promise<boolean> {
	const path = store.sessionPath(projectId);
	if (!existsSync(path)) return false;
	rmSync(scrubStage(path), { recursive: true, force: true });
	const db = openBunSqliteReadOnly(path, { strict: true });
	let targets: ScrubTargets | undefined;
	try { targets = pendingJournal(db)?.targets; } finally { db.close(); }
	// A crash after COMMIT needs no identities to finish the physical pass.
	if (!targets) return existsSync(`${path}.compact`);
	await scrubBackend(store.dataDir, projectId, targets, configuredLog);
	return true;
}

/**
 * Erase a closed session: first the rows, in one transaction, then every trace of them on disk. It takes as long as the
 * store is large, so the server runs it on a worker thread. Safe to repeat after an interruption or a full disk.
 */
export function scrubSessionFile(path: string, freeBytes?: FreeBytes) {
	const retry = `${path}.compact`;
	const db = exclusiveDatabase(path);
	try {
		const pending = pendingJournal(db);
		if (pending) {
			if (!existsSync(retry)) writeFileSync(retry, "", { flag: "wx", mode: 0o600 });
			db.transaction(() => eraseRows(db, pending.journal, pending.targets, pending.id)).exclusive();
		}
		replaceWithCompactCopy(db, path, freeBytes);
		removeOldCopies(path);
		unlinkSync(retry);
	} finally { db.close(); }
}

/** Both halves at once, for a data directory no server is using. */
export async function scrubSession(store: ProjectStore, projectId: string, configuredLog?: string) {
	if (!await prepareScrub(store, projectId, configuredLog)) return;
	scrubSessionFile(store.sessionPath(projectId));
	for (const file of requestLogFiles(store.dataDir, configuredLog)) compactClosedLog(file);
}
