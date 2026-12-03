import { expect, test } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { HARNESS_FEATURES, LEGACY_HARNESS_FEATURES, formatTaskCodeReview, type TaskCodeReviewDraft, type TaskCodeReviewScope } from "@kemiri/protocol";
import { createSetup, TestClient, ViewClient, entryText } from "./support.ts";

const task = { title: "Review bakery hours", description: "", acceptance: null, status: "todo" as const, blockedBy: [], blockedReason: null, writeScopes: [] };
const scope: TaskCodeReviewScope = { kind: "part", taskId: "T1", partId: "T2" };
const requestScope: TaskCodeReviewScope = { kind: "task", taskId: "T1" };
const mark = { path: "src/hours.ts", contentHash: "c".repeat(40) };
const draft: TaskCodeReviewDraft = { verdict: "request-changes", overall: "Check the public schedule too.",
	versions: [{ changeKey: "a".repeat(40), hash: "b".repeat(40) }], comments: [
		{ path: mark.path, contentHash: mark.contentHash, side: "after", startLine: 14, endLine: 14, quotedText: "saturday: '08:00–16:00',", intent: "Change", note: "Close at 15:00.", replacement: "saturday: '08:00–15:00'," },
		{ path: "schedule.md", contentHash: "d".repeat(40), side: "before", startLine: 5, endLine: 6, quotedText: "Friday\nSaturday", note: "Confirm the days." },
	] };

async function setupReview() {
	const setup = await createSetup({ now: () => Date.parse("2026-01-02T03:04:05Z") });
	const client = await TestClient.open(setup.server);
	await client.request({ type: "hello", protocolVersion: 1, client: { name: "test", features: ["request-digest", "task-code-review"] } });
	const project = await client.request({ type: "projects.add", path: setup.projectDir });
	if (project.type !== "projects.add") throw new Error(JSON.stringify(project));
	const projectId = project.project.id;
	await client.request({ type: "projects.configure", projectId, coordinatorModel: { provider: "faux", modelId: "faux-1" } });
	const { runtime } = await setup.server.manager.open(projectId);
	const owner = await runtime.threads.create({ title: "Bakery API", area: "Opening hours" }, "bakery-owner");
	await runtime.board.saveTask({ task }, "harness");
	await runtime.board.saveTask({ task: { ...task, title: "Hours API", parent: "T1" }, ownerThreadId: owner.id }, "harness");
	await runtime.board.saveTask({ task: { ...task, title: "Unrelated task" } }, "harness");
	return { setup, client, projectId, runtime, owner: owner.id };
}

test("review drafts and content-hash Viewed marks survive restart and stay private until one routed submission", async () => {
	const { setup, client, projectId, runtime, owner } = await setupReview();
	let second = await TestClient.open(setup.server);
	try {
		await second.hello();
		const request = { projectId, scope };
		expect(await client.request({ type: "code-review.get", ...request })).toMatchObject({ draftRevision: 0, draft: null, viewed: [], reviews: [] });
		expect(await client.request({ type: "code-review.get", projectId, scope: { kind: "part", taskId: "T1", partId: "T3" } })).toMatchObject({ type: "error", error: { code: "bad_request" } });
		expect(await client.request({ type: "code-review.saveDraft", ...request, expectedRevision: 0, draft })).toMatchObject({ type: "code-review.saveDraft", draftRevision: 1, draft });
		expect(await second.request({ type: "code-review.get", ...request })).toMatchObject({ draftRevision: 1, draft, reviews: [] });
		expect(await second.request({ type: "code-review.saveDraft", ...request, expectedRevision: 0, draft: { ...draft, overall: "Old edit" } })).toMatchObject({ type: "error", error: { code: "board_conflict" } });
		expect(await client.request({ type: "code-review.setViewed", ...request, mark, viewed: true })).toMatchObject({ viewed: [mark] });
		const newer = { ...mark, contentHash: "e".repeat(40) };
		expect(await second.request({ type: "code-review.setViewed", ...request, mark: newer, viewed: true })).toMatchObject({ viewed: [mark, newer] });
		expect(await client.request({ type: "code-review.setViewed", ...request, mark, viewed: false })).toMatchObject({ viewed: [newer] });
		expect((await runtime.board.timeline("T2")).feedback).toEqual([]);
		const before = (await runtime.board.state()).tasks.find(task => task.id === "T2")!;
		expect(before.codeReview).toBeUndefined();
		client.close(); second.close(); await setup.restart();
		second = await TestClient.open(setup.server); await second.hello();
		expect(await second.request({ type: "code-review.get", ...request })).toMatchObject({ draftRevision: 1, draft, viewed: [newer], reviews: [] });
		setup.faux.setResponses([fauxAssistantMessage("I will pass the review to the worker.")]);
		const view = new ViewClient(second); await view.start(projectId, { threadId: owner });
		const send = { type: "code-review.submit" as const, ...request, draftRevision: 1, requestId: "review-once" };
		const sent = await second.request(send);
		if (sent.type !== "code-review.submit") throw new Error(JSON.stringify(sent));
		expect(sent).toMatchObject({ draft: null, draftRevision: 2, feedback: { id: "F1", threadId: owner, state: "open", codeReview: { scope, verdict: "request-changes", versions: draft.versions, comments: [{ number: 1, state: "open" }, { number: 2, state: "open" }] } } });
		const text = formatTaskCodeReview(sent.feedback.codeReview!);
		await view.waitForView(value => value.entries.some(entry => entryText(entry).includes("I will pass the review to the worker.")));
		expect(view.view!.entries.filter(entry => entry.kind === "pi.user" && entryText(entry) === `[task T2, feedback F1] ${text}`)).toHaveLength(1);
		const nextDraft = { ...draft, overall: "A newer draft" };
		expect(await second.request({ type: "code-review.saveDraft", ...request, expectedRevision: 2, draft: nextDraft })).toMatchObject({ draftRevision: 3 });
		expect(await second.request(send)).toMatchObject({ draftRevision: 3, draft: nextDraft, feedback: { id: "F1" } });
		const opened = await setup.server.manager.open(projectId);
		expect((await opened.runtime.board.timeline("T2")).feedback).toHaveLength(1);
		expect((await opened.runtime.board.timeline("T1")).feedback).toHaveLength(0);
		expect((await opened.runtime.board.state()).tasks.find(task => task.id === "T2")).toMatchObject({ status: before.status, codeReview: { verdict: "request-changes", feedbackId: "F1" } });
		// An old-shaped task edit and ordinary feedback write must keep the review fields.
		const stored = (await opened.runtime.board.state()).tasks.find(task => task.id === "T2")!;
		await opened.runtime.board.saveTask({ taskId: "T2", expectedRevision: stored.revision, task: { ...task, title: "Hours API revised", parent: "T1" } }, "harness");
		await opened.runtime.board.recordFeedback({ taskId: "T2", text: "Ordinary note", images: 0, threadId: owner, requestId: "legacy-note" });
		second.close(); await setup.restart(); second = await TestClient.open(setup.server); await second.hello();
		expect(await second.request({ type: "code-review.get", ...request })).toMatchObject({ draftRevision: 3, draft: nextDraft, viewed: [newer], reviews: [{ id: "F1", codeReview: { versions: draft.versions } }] });
		expect(await second.request(send)).toMatchObject({ draftRevision: 3, feedback: { id: "F1" } });
		const restartedView = new ViewClient(second); await restartedView.start(projectId, { threadId: owner });
		expect(restartedView.view!.entries.filter(entry => entry.kind === "pi.user" && entryText(entry) === `[task T2, feedback F1] ${text}`)).toHaveLength(1);
	} finally { client.close(); second.close(); await setup.cleanup(); }
}, 30_000);

test("approval records a verdict without closing and the board tool resolves numbered comments atomically", async () => {
	const { setup, client, projectId, runtime, owner } = await setupReview();
	try {
		const request = { projectId, scope };
		await runtime.threads.hold(owner, true, "hold-for-review");
		const approve = { ...draft, verdict: "approve" as const };
		await client.request({ type: "code-review.saveDraft", ...request, expectedRevision: 0, draft: approve });
		const call = (args: Record<string, unknown>) => fauxAssistantMessage([fauxToolCall("board", { action: "feedback", id: "T2", feedbackId: "F1", ...args } as never)], { stopReason: "toolUse" });
		setup.faux.setResponses([
			call({ state: "handling", commentReplies: [{ number: 1, reply: "Hours updated." }] }),
			call({ state: "addressed", note: "Not yet", commentReplies: [{ number: 3, reply: "Unknown" }] }),
			call({ state: "addressed", note: "Not yet" }),
			call({ state: "addressed", note: "Updated and checked.", commentReplies: [{ number: 2, reply: "Both days confirmed." }] }),
			fauxAssistantMessage("Review recorded."),
		]);
		const view = new ViewClient(client); await view.start(projectId, { threadId: owner });
		const sent = await client.request({ type: "code-review.submit", ...request, draftRevision: 1, requestId: "approve-once" });
		expect(sent).toMatchObject({ type: "code-review.submit", feedback: { codeReview: { verdict: "approve" } } });
		expect((await runtime.threads.record(owner))?.held).toBe(false);
		await view.waitForView(value => value.entries.some(entry => entryText(entry).includes("Review recorded.")));
		await (await runtime.threads.conversation(owner)).waitForIdle(BACKGROUND_CONTEXT);
		const timeline = await client.request({ type: "board.task.timeline", projectId, taskId: "T2" });
		expect(timeline).toMatchObject({ feedback: [{ id: "F1", state: "addressed", codeReview: { comments: [{ number: 1, state: "resolved", reply: "Hours updated." }, { number: 2, state: "resolved", reply: "Both days confirmed." }] } }] });
		const tools = view.view!.entries.filter(entry => entry.kind === "pi.tool-result").map(entryText).join("\n");
		expect(tools).toContain("Invalid or repeated code review comment number");
		expect(tools).toContain("Resolve every code review comment");
		const board = await client.request({ type: "board.get", projectId });
		if (board.type !== "board.get") throw new Error(JSON.stringify(board));
		expect(board.board.tasks.find(task => task.id === "T2")).toMatchObject({ status: "todo", codeReview: { verdict: "approve", feedbackId: "F1", versionCount: 1, versions: draft.versions } });
		expect(board.board.tasks.find(task => task.id === "T1")).toMatchObject({ status: "todo", partsDigest: { parts: [{ id: "T2", codeReview: { verdict: "approve", feedbackId: "F1" } }] } });
		// The request can be reviewed separately. Sending it does not touch the part's verdict or task statuses.
		await client.request({ type: "code-review.saveDraft", projectId, scope: requestScope, expectedRevision: 0, draft: { ...approve, comments: [], overall: "" } });
		setup.faux.setResponses([fauxAssistantMessage("Approval noted.")]);
		expect(await client.request({ type: "code-review.submit", projectId, scope: requestScope, draftRevision: 1, requestId: "approve-request" })).toMatchObject({ feedback: { codeReview: { verdict: "approve", scope: requestScope } } });
		expect((await runtime.board.state()).tasks.find(task => task.id === "T1")).toMatchObject({ status: "todo", codeReview: { verdict: "approve", feedbackId: "F2" } });
	} finally { client.close(); await setup.cleanup(); }
}, 30_000);

test("task code review is optional on older servers", async () => {
	expect(LEGACY_HARNESS_FEATURES).not.toContain("task-code-review");
	const setup = await createSetup({ features: HARNESS_FEATURES.filter(feature => feature !== "task-code-review") });
	const client = await TestClient.open(setup.server);
	try {
		const hello = await client.hello();
		expect(hello.type === "hello" && hello.features).not.toContain("task-code-review");
		expect(await client.request({ type: "code-review.get", projectId: "example", scope: requestScope })).toMatchObject({ type: "error", error: { code: "unknown_request" } });
	} finally { client.close(); await setup.cleanup(); }
});


test("invalid anchors, duplicate change keys and stale sends cannot change a draft", async () => {
	const { setup, client, projectId } = await setupReview();
	try {
		const request = { projectId, scope };
		for (const malformed of [
			{ ...draft, comments: [{ ...draft.comments[0]!, path: "../outside.txt" }] },
			{ ...draft, comments: [{ ...draft.comments[0]!, endLine: 16 }] },
			{ ...draft, versions: [draft.versions[0]!, draft.versions[0]!] },
		]) expect(await client.request({ type: "code-review.saveDraft", ...request, expectedRevision: 0, draft: malformed })).toMatchObject({ type: "error" });
		expect(await client.request({ type: "code-review.get", ...request })).toMatchObject({ draftRevision: 0, draft: null, reviews: [] });
		await client.request({ type: "code-review.saveDraft", ...request, expectedRevision: 0, draft });
		await client.request({ type: "code-review.saveDraft", ...request, expectedRevision: 1, draft: { ...draft, overall: "Changed on phone" } });
		expect(await client.request({ type: "code-review.submit", ...request, draftRevision: 1, requestId: "stale" })).toMatchObject({ type: "error", error: { code: "board_conflict" } });
		expect(await client.request({ type: "code-review.get", ...request })).toMatchObject({ draftRevision: 2, draft: { overall: "Changed on phone" }, reviews: [] });
		expect(await client.request({ type: "code-review.setViewed", ...request, mark: { ...mark, path: ".git/config" }, viewed: true })).toMatchObject({ type: "error", error: { code: "invalid_path" } });
	} finally { client.close(); await setup.cleanup(); }
});
