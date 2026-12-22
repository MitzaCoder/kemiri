import { expect, test } from "bun:test";
import type { ProjectSummary, ProjectAttention } from "@kemiri/protocol";
import { attentionCount, compactAgo, coordinatorAttentionTone, needsYouLinks, projectAttentionActions, projectAttentionTone, projectLaterLinks, projectRunningWorkers, sidebarStatus } from "../src/lib/sidebar-attention.ts";
import { projectRow } from "../src/lib/projects.ts";
const empty: ProjectAttention = { questions: 0, warnings: 0, reviewTasks: 0, waitingTasks: 0, nextReturnAt: null, failedWorkers: 0, failedThreads: 0, runningWorkers: 0, questionTaskId: null, warningTaskId: null, reviewTaskId: null, failedWorkerTaskId: null, failedThreadId: null };
function project(id: string, attention?: Partial<ProjectAttention>): ProjectSummary {
	return { id, name: id, path: "/test", state: "open", coordinator: { model: { provider: "faux", modelId: "faux-1" }, thinkingLevel: null }, checkIns: { enabled: true, intervalMinutes: 10 }, workerModels: [], activity: { coordinator: "idle", runningWorkers: 0, lastReplyAt: null, lastReplyEntryId: null }, ...(attention ? { attention: { ...empty, ...attention } } : {}) };
}

test("project counts colour by failure, review-only, then anything else", () => {
	expect(projectAttentionTone(project("q", { questions: 1 }))).toBe("warn");
	expect(projectAttentionTone(project("s", { stepsTasks: 1 }))).toBe("warn");
	expect(projectAttentionTone(project("r", { reviewTasks: 2 }))).toBe("calm");
	expect(projectAttentionTone(project("f", { failedWorkers: 1 }))).toBe("bad");
	expect(projectAttentionTone(project("mix", { questions: 1, reviewTasks: 1 }))).toBe("warn");
	expect(projectAttentionTone(project("rf", { reviewTasks: 1, failedThreads: 1 }))).toBe("bad");
});

test("coordinator counts use the same colours, and running workers prefer the attention summary", () => {
	const attention = { questions: 0, warnings: 0, steps: 0, review: 0, failed: 0 };
	expect(coordinatorAttentionTone({ status: "idle", attention: { ...attention, questions: 1 } })).toBe("warn");
	expect(coordinatorAttentionTone({ status: "idle", attention: { ...attention, review: 2 } })).toBe("calm");
	expect(coordinatorAttentionTone({ status: "idle", attention: { ...attention, failed: 1 } })).toBe("bad");
	expect(coordinatorAttentionTone({ status: "failed", attention: { ...attention, review: 1 } })).toBe("bad");
	const busy = project("busy", { runningWorkers: 3 });
	expect(projectRunningWorkers(busy)).toBe(3);
	busy.activity!.runningWorkers = 1;
	expect(projectRunningWorkers(busy)).toBe(3);
});

test("quiet project ages read compactly, never as a negative age", () => {
	const now = Date.parse("2026-12-15T12:00:00Z");
	expect(compactAgo(new Date(now - 5_000).toISOString(), now)).toBe("now");
	expect(compactAgo(new Date(now - 4 * 60_000).toISOString(), now)).toBe("4m");
	expect(compactAgo(new Date(now - 3 * 3_600_000).toISOString(), now)).toBe("3h");
	expect(compactAgo(new Date(now - 38 * 86_400_000).toISOString(), now)).toBe("38d");
	expect(compactAgo(new Date(now + 60_000).toISOString(), now)).toBe("now");
	expect(compactAgo(null, now)).toBe("");
	expect(compactAgo(undefined, now)).toBe("");
	expect(compactAgo("not a time", now)).toBe("");
});

test("groups across backends, questions and failures lead, reviews last; equal priorities stay stable", () => {
	const links = needsYouLinks([
		{ id: "a", name: "Studio", projects: [project("review", { reviewTasks: 3, reviewTaskId: "T1" }), project("failure", { failedWorkers: 1, failedWorkerTaskId: "T2" })] },
		{ id: "b", name: "Remote", projects: [project("q", { questions: 2, warnings: 1, questionTaskId: "T3" }), project("also-q", { questions: 1 })] },
	]);
	expect(links.map((link) => `${link.projectName}/${link.kind}`)).toEqual(["q/question", "also-q/question", "q/warning", "failure/worker", "review/review"]);
	expect(links.reduce((sum, link) => sum + link.count, 0)).toBe(8);
	expect(links[0]?.href).toBe("/b/b/projects/q?task=T3");
	expect(links[3]?.href).toBe("/b/a/projects/failure?task=T2");
});

test("multiple signals in one project are not dropped or double-counted; archived projects stay out", () => {
	const all = project("all", { questions: 1, warnings: 2, failedWorkers: 3, failedThreads: 1, reviewTasks: 4 });
	all.activity!.coordinator = "failed";
	expect(attentionCount(all)).toBe(12);
	expect(projectAttentionActions(all).map((action) => action.kind)).toEqual(["question", "warning", "coordinator", "worker", "thread", "review"]);
	all.archived = true;
	expect(attentionCount(all)).toBe(0);
});

test("old servers use their question count and coordinator state, but invent no task totals", () => {
	const old = project("old");
	old.activity!.openQuestions = 2;
	old.activity!.coordinator = "failed";
	expect(projectAttentionActions(old).map((action) => action.label)).toEqual(["2 questions", "Coordinator failed"]);
	expect(attentionCount(old)).toBe(3);
	const fresh = project("empty", {});
	expect(projectAttentionActions(fresh)).toEqual([]);
});

test("steps count in the badge and link to the first steps task before review", () => {
	const shop = project("shop", { questions: 1, warnings: 1, stepsTasks: 1, stepsTaskId: "T7", reviewTasks: 1, reviewTaskId: "T3" });
	const backend = { id: "b", name: "Remote", projects: [shop] };
	const links = needsYouLinks([backend]);
	expect(attentionCount(shop)).toBe(4);
	expect(links.map(link => link.kind)).toEqual(["question", "warning", "steps", "review"]);
	expect(links[2]).toMatchObject({ count: 1, label: "1 with your steps", href: "/b/b/projects/shop?task=T7" });
	shop.attention!.stepsTasks = 2;
	delete shop.attention!.stepsTaskId;
	expect(needsYouLinks([backend])[2]).toMatchObject({ count: 2, label: "2 with your steps", href: "/b/b/projects/shop" });
});

test("waiting is calm until the server returns it to review; counts all threads' workers", () => {
	const waiting = project("wait", { waitingTasks: 2, nextReturnAt: "2026-11-16T09:00:00Z" });
	expect(attentionCount(waiting)).toBe(0);
	expect(sidebarStatus(waiting, projectRow(waiting, undefined, 0)).label).toStartWith("Returns ");
	waiting.attention!.reviewTasks = 1;
	expect(projectAttentionActions(waiting)[0]?.label).toBe("1 to review");
	const working = project("work", { runningWorkers: 2 });
	expect(sidebarStatus(working, projectRow(working, undefined, 0)).label).toBe("Working · 2 workers");
});

test("failed thread links preserve backend, project and thread identity", () => {
	const links = needsYouLinks([{ id: "b", name: "Remote", projects: [project("p", { failedThreads: 1, failedThreadId: "release" })] }]);
	expect(links[0]?.href).toBe("/b/b/projects/p/threads/release");
});


test("Later has its own project link and never contributes to the attention total", () => {
	const parked = project("bakery", { laterItems: 2, nextLaterAt: "2026-01-09T08:00:00Z" });
	const backends = [{ id: "b", name: "Demo", projects: [parked] }];
	expect(needsYouLinks(backends)).toEqual([]);
	expect(projectLaterLinks(backends)).toEqual([{ count: 2, name: "bakery", href: "/b/b/projects/bakery#later", next: "2026-01-09T08:00:00Z" }]);
	parked.archived = true;
	expect(projectLaterLinks(backends)).toEqual([]);
});

test("a scheduled PR and its review task share one Needs you row; Later stays out of the count", async () => {
	const { pullLaterLinks } = await import('../src/lib/sidebar-attention.ts');
	const row: import('@kemiri/protocol').PullRequestRow = { repo: 'example-org/bakery', url: 'https://github.com/example-org/bakery/pull/42', number: 42, title: 'Menu change', author: 'sample-reviewer', headBranch: 'menu', baseBranch: 'main', headSha: 'sha', description: '', draft: false, updatedAt: '2026-11-08T09:00:00Z', checks: 'SUCCESS', review: 'REVIEW_REQUIRED', waiting: true, own: false, projectIds: ['bakery'], additions: 1, deletions: 0, changedFiles: 1, attentionKey: 'request', laterRevision: 0, taskLinks: [{ projectId: 'bakery', taskId: 'T42', covered: true }] };
	const backend = { id: 'b', name: 'Studio', projects: [project('bakery', { reviewTasks: 1, reviewTaskId: 'T42' })], pullRequests: { account: 'sample-account', checkedAt: row.updatedAt, truncated: false, error: null, rows: [row] } };
	expect(needsYouLinks([backend])).toMatchObject([{ count: 1, label: 'Review #42 Menu change · T42', taskId: 'T42' }]);
	backend.projects = [project('bakery', {})];
	row.taskLinks = [];
	row.later = { until: '2026-11-09T09:00:00Z', since: row.updatedAt, times: 1, by: 'user' };
	expect(needsYouLinks([backend])).toEqual([]);
	expect(pullLaterLinks([backend])).toMatchObject([{ count: 1, pull: { later: row.later } }]);
	row.later = undefined; row.waiting = false; row.own = true; row.number = 43; row.review = 'CHANGES_REQUESTED'; row.title = 'Update opening hours';
	expect(needsYouLinks([backend])).toMatchObject([{label:'Changes requested on #43 Update opening hours'}]);
});

test("a project that failed to open is one row with the same count, so no list key repeats", () => {
	const failed = project("shut", { failedCoordinators: 1, failedCoordinatorId: "main" });
	failed.state = "failed";
	const links = needsYouLinks([{ id: "a", name: "Studio", projects: [failed] }]);
	expect(links.map((link) => `${link.label} ${link.count}`)).toEqual(["Project failed 2"]);
	expect(new Set(links.map((link) => link.key)).size).toBe(links.length);
});
