/**
 * The number beside Needs you is the number of its rows. `fixtures/needs-you.json` is this invented bakery's board as the
 * server sends it, with the rows each list must show; the web and Android tests read the same file. After a deliberate
 * change, write it again with UPDATE_FIXTURES=1.
 */
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { HARNESS_FEATURES, type BoardTaskInput, type ProjectAttention, type ThreadSummary, type WorkerSummary } from "@kemiri/protocol";
import { askQuestion, BoardDoc, boardView, clarifyQuestion, emptyBoardState, saveTask, seeWarningsOfClosedTasks, setBoardLater, settleQuestion, writeReport, type BoardState } from "../src/board.ts";
import { actionableFailures, boardAttention, EMPTY_ATTENTION, needsYouFailures, needsYouRows, projectFailureAttention, projectNeedsYouCount } from "../src/sidebar-attention.ts";
import { createSetup, TestClient } from "./support.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const start = Date.parse("2026-12-15T09:00:00.000Z");
const at = (minute: number) => new Date(start + minute * 60_000).toISOString();
const by = { author: "coordinator" as const, threadId: "main", workerId: null };
const owners: Record<string, string> = { "night-run": "shop" };
const coordinatorId = (thread?: string | null) => thread == null ? "main" : owners[thread] ?? thread;

function builder(state: BoardState = { ...emptyBoardState(), taskStateEnabled: true, taskPartStatesEnabled: true }) {
	let minute = 0;
	return {
		state,
		task(title: string, input: Partial<BoardTaskInput> = {}, owner: string | null = null): string {
			return saveTask(state, { author: "user", now: at(minute++), ownerThreadId: owner,
				task: { title, description: "", acceptance: null, status: "in_progress", blockedBy: [], blockedReason: null, writeScopes: [], ...input } }).after.id;
		},
		close(taskId: string) {
			const task = state.tasks.find(row => row.id === taskId)!;
			saveTask(state, { author: "user", now: at(minute++), taskId, expectedRevision: task.revision, task: { ...task, status: "done" } });
		},
		steps(taskId: string) { writeReport(state, { taskId, now: at(minute++), by, sections: { steps: "1. Try it at the till." } }); },
		ask(text: string, taskId: string | null, options: { threadId?: string; kind?: "warning" } = {}) {
			return askQuestion(state, { text, options: [], taskId, now: at(minute++), threadId: "main", ...options });
		},
		later(target: { taskId: string } | { questionId: string }) {
			const row = "taskId" in target ? state.tasks.find(task => task.id === target.taskId)! : state.questions.find(question => question.id === target.questionId)!;
			setBoardLater(state, { target, expectedRevision: row.revision, until: at(24 * 60) }, start + minute++ * 60_000);
		},
	};
}

/** One request with four needs, as on the project where the button said 9+ over a list of seven. */
function askEverywhere(bakery: ReturnType<typeof builder>): string {
	const request = bakery.task("Open the web shop");
	const part = bakery.task("Choose the payment provider", { parent: request });
	const partOfPart = bakery.task("Test the card reader", { parent: part });
	bakery.steps(request);
	bakery.ask("Which day should it open?", request);
	bakery.ask("Which provider?", part);
	bakery.ask("The reader is slow.", partOfPart, { kind: "warning" });
	return request;
}

function bakeryBoard() {
	const bakery = builder();
	askEverywhere(bakery);
	const labels = bakery.task("Print the labels", {}, "shop");
	const design = bakery.task("Draw the label", { parent: labels });
	bakery.ask("Round or square labels?", design); // The part's coordinator asks, the request's coordinator shows it.
	const oven = bakery.task("Repair the oven", {}, "shop");
	bakery.ask("The oven runs hot.", oven, { kind: "warning", threadId: "shop" });
	bakery.close(oven);
	bakery.ask("Keep the old oven?", oven, { threadId: "shop" });
	const menu = bakery.task("Write the winter menu");
	bakery.ask("Soup or salad?", menu);
	bakery.later({ taskId: menu });
	bakery.task("Paint the sign", { status: "review", acceptance: "It is readable." }, "shop");
	bakery.task("Order the flour", { status: "blocked", blockedReason: "The mill is closed." });
	const delivery = bakery.task("Plan the deliveries");
	const map = bakery.task("Draw the map", { parent: delivery, status: "blocked", blockedReason: "No map data." }, "shop");
	const van = bakery.task("Rent the van", { parent: delivery, status: "blocked", blockedReason: "No van left." });
	const bread = bakery.task("Bake the test bread");
	bakery.ask("The yeast is old.", bread, { kind: "warning" });
	bakery.ask("Open on Sunday?", null);
	bakery.ask("The night run used a lot.", null, { kind: "warning", threadId: "night-run" });
	const checked = bakery.ask("Is the price right?", null);
	clarifyQuestion(bakery.state, { questionId: checked.id, expectedRevision: checked.revision, text: "Which price?", now: at(60) });
	bakery.later({ questionId: bakery.ask("New aprons?", null).id });
	seeWarningsOfClosedTasks(bakery.state, at(90));

	const view = boardView(bakery.state, start + 100 * 60_000, false, coordinatorId, true, true, true);
	const worker = (id: string, taskId: string | null, threadId = "main") => ({ id, title: id, status: "failed", taskId, threadId, updatedAt: at(50), conversationId: 1 } as WorkerSummary);
	const workers = [worker("map-worker", map, "shop"), worker("van-worker", van), worker("price-check", null)];
	const threads = [
		{ id: "main", kind: "coordinator", main: true, title: "General", status: "idle" },
		{ id: "shop", kind: "coordinator", main: false, title: "Shop", status: "idle", parentThreadId: "main" },
		{ id: "night-run", kind: "job", main: false, title: "Night run", status: "failed", parentThreadId: "shop", updatedAt: at(50), conversationId: 3 },
	] as ThreadSummary[];
	return { view, workers, threads, failures: actionableFailures(view.tasks, workers, threads, {}, true) };
}

test("the shared fixture is what the server sends, and every scope counts its own rows", async () => {
	const { view, workers, threads, failures } = bakeryBoard();
	const rows = needsYouRows(view);
	const { own } = needsYouFailures(rows, failures);
	const inScope = (scope: string) => rows.filter(row => coordinatorId(row.threadId) === scope).length + own.filter(row => row.coordinatorId === scope).length;
	const attention: ProjectAttention = { ...EMPTY_ATTENTION, ...boardAttention(view), ...projectFailureAttention(workers, failures, rows) };
	const expected = {
		rows: { all: rows.length + own.length, main: inScope("main"), shop: inScope("shop") },
		attention: { questions: attention.questions, warnings: attention.warnings, steps: attention.stepsTasks, review: attention.reviewTasks,
			failedWorkers: attention.failedWorkers, failedThreads: attention.failedThreads, later: attention.laterItems },
	};
	expect(expected).toEqual({
		rows: { all: 11, main: 6, shop: 5 },
		attention: { questions: 4, warnings: 2, steps: 0, review: 1, failedWorkers: 3, failedThreads: 1, later: 2 },
	});
	expect(projectNeedsYouCount("open", false, undefined, attention)).toBe(expected.rows.all);
	// The Tasks button adds up coordinators when its list shows all of them.
	expect(expected.rows.main + expected.rows.shop).toBe(expected.rows.all);
	const fixture = JSON.parse(JSON.stringify({
		about: "Synthetic. A board as the server sends it and the rows its Needs you lists show, per coordinator and for all of them. Written by packages/server/test/needs-you.test.ts.",
		board: view,
		threads: threads.map(({ id, kind, main, title, parentThreadId }) => ({ id, kind, main, title, parentThreadId,
			attentionFailures: own.filter(row => row.coordinatorId === id).map(row => row.failure) })),
		expected,
	}));
	const file = join(import.meta.dir, "../../../fixtures/needs-you.json");
	if (process.env.UPDATE_FIXTURES) await Bun.write(file, `${JSON.stringify(fixture, null, "\t")}\n`);
	expect(await Bun.file(file).json()).toEqual(fixture);
});

test("one request with steps, its own question, a part's question and a warning two levels down is one row", () => {
	const bakery = builder();
	const request = askEverywhere(bakery);
	for (const lifted of [true, false]) {
		const board = boardView(bakery.state, start + 60 * 60_000, false, undefined, lifted);
		expect(needsYouRows(board)).toEqual([{ kind: "question", requestId: request, taskId: request, threadId: null }]);
		expect(boardAttention(board)).toMatchObject({ questions: 1, warnings: 0, stepsTasks: 0, reviewTasks: 0, questionTaskId: request });
	}
	for (const id of ["Q1", "Q2"]) settleQuestion(bakery.state, { questionId: id, answer: "Monday", now: at(70) });
	expect(needsYouRows(boardView(bakery.state, start + 80 * 60_000, false))).toMatchObject([{ kind: "steps" }]);
});

test("closing sees the warnings of the task and its parts; an open question stays visible, and a later warning is new", () => {
	const bakery = builder();
	const request = bakery.task("Bake the wedding cake");
	const part = bakery.task("Order the flowers", { parent: request });
	const [own, onPart] = [bakery.ask("Too tall for the van.", request, { kind: "warning" }), bakery.ask("Roses are late.", part, { kind: "warning" })];
	const question = bakery.ask("Keep the leftover sugar?", request);
	bakery.close(part);
	expect(seeWarningsOfClosedTasks(bakery.state, at(30))).toBe(1);
	bakery.close(request);
	expect(seeWarningsOfClosedTasks(bakery.state, at(31))).toBe(1);
	expect(seeWarningsOfClosedTasks(bakery.state, at(32))).toBe(0);
	const row = (id: string) => bakery.state.questions.find(entry => entry.id === id)!;
	expect([row(own.id), row(onPart.id)]).toMatchObject([
		{ status: "answered", text: "Too tall for the van.", answer: "Seen when the task was closed." }, { status: "answered", text: "Roses are late." },
	]);
	expect(row(question.id)).toMatchObject({ status: "open", answer: null });
	const rows = () => needsYouRows(boardView(bakery.state, start + 60 * 60_000, false));
	expect(rows()).toEqual([{ kind: "question", taskId: request, threadId: "main" }]);
	bakery.ask("The customer called back.", request, { kind: "warning" });
	expect(seeWarningsOfClosedTasks(bakery.state, at(40))).toBe(0);
	expect(rows()).toHaveLength(2);
});

test("the pushed numbers use rows, an old client's sum is right, and a restart keeps them", async () => {
	const setup = await createSetup({ boardEditDebounceMs: 60_000 });
	cleanups.push(() => setup.cleanup());
	const open = async (features: readonly string[]) => {
		const client = await TestClient.open(setup.server);
		cleanups.push(async () => client.close());
		await client.request({ type: "hello", protocolVersion: 1, client: { name: "test", features: [...features] } });
		return client;
	};
	const client = await open(HARNESS_FEATURES);
	const added = await client.request({ type: "projects.add", path: setup.projectDir });
	if (added.type !== "projects.add") throw Error(JSON.stringify(added));
	const projectId = added.project.id;
	const { runtime } = await setup.server.manager.open(projectId);
	await runtime.harness.commit(async tx => {
		const bakery = builder(await tx.doc(BoardDoc, runtime.conversation.id));
		askEverywhere(bakery);
		const oven = bakery.task("Repair the oven");
		bakery.ask("The oven runs hot.", oven, { kind: "warning" });
		bakery.close(oven); // As an older server left it: closed, with the warning still open.
		bakery.task("Order the flour", { status: "blocked", blockedReason: "The mill is closed." });
	}, BACKGROUND_CONTEXT);
	// Any board change settles the warning.
	await runtime.board.saveTask({ task: { title: "Sweep", description: "", acceptance: null, status: "todo", blockedBy: [], blockedReason: null, writeScopes: [] } }, "user");
	// What every app since the counts exist adds up, with and without the newer features.
	const sums = async (reader: TestClient) => {
		const [projects, threads] = [await reader.request({ type: "projects.list" }), await reader.request({ type: "threads.list", projectId })];
		if (projects.type !== "projects.list" || threads.type !== "threads.list") throw Error("Wrong answer");
		const project = projects.projects[0]!.attention!;
		const thread = threads.threads[0]!.attention!;
		return [project.questions + project.warnings + project.stepsTasks! + project.reviewTasks + project.failedWorkers + project.failedThreads + project.failedCoordinators!,
			thread.questions + thread.warnings + thread.steps + thread.review + thread.failed];
	};
	const old = await open([]);
	for (let tries = 0; tries < 100 && (await sums(client)).join() !== "2,2"; tries++) await Bun.sleep(20);
	expect(await sums(client)).toEqual([2, 2]);
	expect(await sums(old)).toEqual([2, 2]);
	expect(await setup.server.manager.needsYouTotal()).toBe(2);
	expect((await runtime.board.sharedState()).questions.find(question => question.text === "The oven runs hot.")).toMatchObject({ status: "answered" });

	// A summary counted by kinds, from an older server, is rebuilt before a client reads it.
	await setup.server.stop();
	await Bun.write(join(setup.dataDir, "projects", projectId, "attention.json"), JSON.stringify({ ...EMPTY_ATTENTION, questions: 2, warnings: 2, stepsTasks: 1, requestAttentionCounts: true }));
	await setup.restart();
	const next = await open(HARNESS_FEATURES);
	const list = await next.request({ type: "projects.list" });
	if (list.type !== "projects.list") throw Error(JSON.stringify(list));
	expect(list.projects[0]).toMatchObject({ state: "closed", attention: { questions: 1, warnings: 0, stepsTasks: 0, failedWorkers: 1 } });
	expect(await setup.server.manager.needsYouTotal()).toBe(2);
});
