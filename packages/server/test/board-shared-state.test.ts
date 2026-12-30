import { expect, test } from "bun:test";
import { blockingTaskQuestions, taskActivity, taskState } from "../src/task-activity.ts";
import { type BoardService, askQuestion, boardView, emptyBoardState, saveTask } from "../src/board.ts";
import { createSetup, TestClient } from "./support.ts";

const fields = (title: string): Parameters<BoardService["saveTask"]>[0]["task"] => ({ title, description: "", acceptance: null, status: "in_progress", blockedBy: [], blockedReason: null, writeScopes: [] });

async function openBoard() {
	const setup = await createSetup();
	const client = await TestClient.open(setup.server);
	await client.hello();
	const added = await client.request({ type: "projects.add", path: setup.projectDir });
	if (added.type !== "projects.add") throw new Error("Project was not added");
	const { runtime } = await setup.server.manager.open(added.project.id);
	return { board: runtime.board, client };
}

test("readers share one board copy until a commit, and a kept copy never changes", async () => {
	const { board, client } = await openBoard();
	const task = await board.saveTask({ task: fields("First") }, "user");
	const before = await board.sharedState();
	const kept = JSON.stringify(before);
	const [again, together] = await Promise.all([board.sharedState(), board.sharedState()]);
	expect(again).toBe(before);
	expect(together).toBe(before);

	await board.saveTask({ taskId: task.id, expectedRevision: task.revision, task: { ...fields("Renamed") } }, "user");
	const after = await board.sharedState();
	expect(after.tasks[0]).toMatchObject({ title: "Renamed", revision: task.revision + 1 });
	expect((await board.state()).tasks[0]).toMatchObject({ title: "Renamed", revision: task.revision + 1 });
	expect((await board.get()).tasks[0]).toMatchObject({ title: "Renamed", revision: task.revision + 1 });
	expect(JSON.stringify(before)).toBe(kept);
	client.close();
});

test("a caller cannot change the shared board, and a private copy reaches nobody else", async () => {
	const { board, client } = await openBoard();
	await board.saveTask({ task: fields("First") }, "user");
	const shared = await board.sharedState();
	const kept = JSON.stringify(shared);
	expect(() => { shared.tasks[0]!.title = "Changed by a reader"; }).toThrow(TypeError);
	expect(() => { shared.tasks[0]!.report.results = "Changed by a reader"; }).toThrow(TypeError);
	expect(() => { shared.tasks.push(shared.tasks[0]!); }).toThrow(TypeError);
	expect(() => { shared.tasks[0]!.blockedBy.push("T9"); }).toThrow(TypeError);

	const own = await board.state();
	own.tasks[0]!.title = "Changed in a private copy";
	own.tasks[0]!.blockedBy.push("T9");
	own.tasks.length = 0;
	expect(await board.sharedState()).toBe(shared);
	expect(JSON.stringify(shared)).toBe(kept);
	expect((await board.get()).tasks.map(task => [task.title, task.blockedBy])).toEqual([["First", []]]);
	client.close();
});

test("each task's state and activity come from its own questions, in their order", () => {
	const now = Date.parse("2026-11-12T12:00:00.000Z");
	const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
	const state = emptyBoardState();
	state.taskActivityEnabled = true;
	state.taskStateEnabled = true;
	for (const title of ["One", "Two", "Three"]) saveTask(state, { task: fields(title), author: "user", now: at(0) });
	askQuestion(state, { text: "For nobody", options: [], taskId: null, now: at(1) });
	askQuestion(state, { text: "Later for two", options: [], taskId: "T2", now: at(3) });
	askQuestion(state, { text: "Earlier for two", options: [], taskId: "T2", now: at(2) });
	askQuestion(state, { text: "A warning for three", options: [], taskId: "T3", now: at(2), kind: "warning" });
	const view = boardView(state, now, true);
	expect(blockingTaskQuestions(state.tasks[1]!, state.questions).map(question => question.id)).toEqual(["Q3", "Q2"]);
	for (const task of state.tasks) {
		const shown = view.tasks.find(row => row.id === task.id)!;
		expect(shown.activity).toEqual(taskActivity(task, state.questions, state.tasks, state.taskActivity?.[task.id], now));
		expect(shown.state).toEqual(taskState(task, state.questions, state.tasks, state.taskActivity?.[task.id], now));
	}
});
