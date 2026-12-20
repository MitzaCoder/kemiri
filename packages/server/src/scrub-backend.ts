import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { AdminRequest, NotificationRecentEntry } from "@kemiri/protocol";
import type { ScrubTargets } from "./coordinator-removal.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import type { HeldEvent } from "./notifications.ts";
import type { NotificationClearQueue } from "./notification-clears.ts";
import { LEGACY_REQUEST_LOG_FILE, REQUEST_LOG_FILE, RequestLogStore } from "./request-log-store.ts";
import { compactDatabase, exclusiveDatabase, removeSqliteCopy } from "./scrub-sqlite.ts";

function anonymizeUsage(file: string, project: string, targets: ScrubTargets) {
	const db = exclusiveDatabase(file);
	try {
		db.transaction(() => {
			const chats = JSON.stringify(targets.conversationIds), threads = JSON.stringify(targets.threadIds);
			for (const table of ["cache_warm_snapshots", "cache_warm_stretches", "prompt_state"]) {
				db.query(`DELETE FROM ${table} WHERE project_id=? AND conversation_id IN (SELECT value FROM json_each(?))`).run(project, chats);
			}
			const match = "project_id=? AND thread_id IN (SELECT value FROM json_each(?))";
			db.query(`UPDATE requests SET conversation_id=0, thread_id=NULL, worker_id=NULL, task_id=NULL, schedule_id=NULL,
				changes=NULL, wake=NULL WHERE (${match}) OR (project_id=? AND conversation_id IN (SELECT value FROM json_each(?)))`)
				.run(project, threads, project, chats);
			// Rollups outlive individual requests. Merge on the actual unique index (including nullable dimensions)
			// instead of rebuilding from the retained window or colliding with an already anonymous bucket.
			db.query(`INSERT INTO usage_rollup (day, minute, project_id, role, provider, model, billing, period_id,
				requests, input, cache_read, cache_write, output, cost, unpriced_requests)
				SELECT day, minute, project_id, role, provider, model, billing, period_id,
				requests, input, cache_read, cache_write, output, cost, unpriced_requests FROM usage_rollup WHERE ${match}
				ON CONFLICT DO UPDATE SET requests=requests+excluded.requests, input=input+excluded.input,
				cache_read=cache_read+excluded.cache_read, cache_write=cache_write+excluded.cache_write,
				output=output+excluded.output, cost=cost+excluded.cost, unpriced_requests=unpriced_requests+excluded.unpriced_requests`)
				.run(project, threads);
			db.query(`DELETE FROM usage_rollup WHERE ${match}`).run(project, threads);
		}).exclusive();
		compactDatabase(db);
	} finally { db.close(); }
}

export async function scrubBackend(dataDir: string, project: string, targets: ScrubTargets, configuredLog?: string) {
	const file = join(dataDir, REQUEST_LOG_FILE), legacy = join(dataDir, LEGACY_REQUEST_LOG_FILE);
	if (configuredLog && resolve(configuredLog) === resolve(legacy)) throw new Error("Active legacy log");
	if (RequestLogStore.copyLegacy(legacy, file)) RequestLogStore.open(file).close();
	for (const path of new Set([resolve(file), resolve(configuredLog ?? file)])) if (existsSync(path)) anonymizeUsage(path, project, targets);
	removeSqliteCopy(legacy);

	const ids = new Set([...targets.threadIds, ...targets.scheduleIds, ...targets.taskIds, ...targets.questionIds, ...targets.answerIds]);
	const related = (key?: string) => {
		const parts = key?.split(/[:@]/) ?? [];
		return (parts.includes(project) && parts.some(part => ids.has(part))) || (parts[0] === "schedule" && targets.scheduleIds.includes(parts[1] ?? ""));
	};
	const matches = (item: { projectId?: string | null; conversationId?: number; threadId?: string | null; coordinatorId?: string;
		taskId?: string | null; scheduleId?: string | null; answerId?: string; questionId?: string }) => item.projectId === project &&
		(targets.conversationIds.includes(item.conversationId ?? -1) || targets.threadIds.includes(item.threadId ?? "") ||
		 targets.threadIds.includes(item.coordinatorId ?? "") || targets.taskIds.includes(item.taskId ?? "") ||
		 targets.questionIds.includes(item.questionId ?? "") || targets.answerIds.includes(item.answerId ?? "") || targets.scheduleIds.includes(item.scheduleId ?? ""));
	const admin = join(dataDir, "admin", "requests.json");
	const state = await readJsonFile(admin) as { requests: AdminRequest[] } | undefined;
	if (state) {
		state.requests = state.requests.filter(row => row.projectId !== project ||
			(!targets.conversationIds.includes(row.conversationId) && !targets.threadIds.includes(row.threadId ?? "")));
		await writeJsonFile(admin, state);
	}
	const recent = join(dataDir, "notifications", "recent.json");
	const feed = await readJsonFile(recent) as { events: NotificationRecentEntry[] } | undefined;
	if (feed) {
		feed.events = feed.events.filter(row => {
			if (row.type === "alert") return !matches(row.alert) && !(row.alert.projectId === project && targets.alerts.includes(row.alert.seq));
			row.tags = row.tags.filter(tag => !related(tag));
			return row.tags.length > 0;
		});
		await writeJsonFile(recent, feed);
	}
	const path = join(dataDir, "notifications", "state.json");
	const push = await readJsonFile(path) as { held?: HeldEvent[]; notified?: string[]; cards?: ReturnType<NotificationClearQueue["snapshot"]> } | undefined;
	if (push) {
		if (push.notified) push.notified = push.notified.filter(key => !related(key));
		if (push.held) push.held = push.held.filter(row => !matches(row.event));
		if (push.cards) {
			push.cards.posted = push.cards.posted.filter(row => !matches(row.card));
			push.cards.waiting = push.cards.waiting.filter(({ target }) => !related(target.key) && !related(target.tag));
		}
		await writeJsonFile(path, push);
	}
}
