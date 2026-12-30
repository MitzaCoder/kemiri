import { expect, test } from "bun:test";
import type { Board, ThreadSummary } from "@kemiri/protocol";
import shared from "../../../fixtures/needs-you.json";
import { attentionLaterTargets } from "../src/lib/attention-later.ts";
import { failuresInCoordinatorView, questionsInCoordinatorView, tasksInCoordinatorView } from "../src/lib/coordinator-task-view.ts";
import { needsYouCount } from "../src/lib/kanban.ts";
import { needsYouLinks, needsYouTotal } from "../src/lib/sidebar-attention.ts";
import { taskFamilyCount, taskFamilySections } from "../src/lib/task-families.ts";
import { looseWaiting, taskSections } from "../src/lib/tasks.ts";

/** NeedsYouTest.kt reads the same file, and the server's test writes it from a real board. */
const board = shared.board as unknown as Board;
const threads = shared.threads as unknown as ThreadSummary[];

test.each(["all", "main", "shop"] as const)("the list for %s shows as many rows as the server counts", scope => {
	const view = { roster: [], threads, hidden: new Set<string>(), ...(scope === "all" ? {} : { coordinatorId: scope }) };
	const tasks = tasksInCoordinatorView(board.tasks, view);
	const questions = questionsInCoordinatorView(board.questions, view);
	const section = taskFamilySections(taskSections({ tasks, questions }), true).find(entry => entry.id === "needs_you")!;
	const loose = looseWaiting(questions, board.tasks).filter(question => question.waitingOn !== "agent");
	const failures = failuresInCoordinatorView(threads, view, section.rows.map(row => row.task));
	expect(taskFamilyCount(section, true) + loose.length + failures.length).toBe(shared.expected.rows[scope]);
	expect(needsYouCount({ tasks, questions }, true, board.tasks) + failures.length).toBe(shared.expected.rows[scope]);
});

test("the sidebar's lines add up to the rows, and Later offers what each line counts", () => {
	const { questions, warnings, steps, review, failedWorkers, failedThreads } = shared.expected.attention;
	const attention = { questions, warnings, stepsTasks: steps, reviewTasks: review, failedWorkers, failedThreads };
	const links = needsYouLinks([{ id: "b", name: "Studio", projects: [{ id: "p", name: "Lumen Bakery", state: "open", attention } as never] }]);
	expect(links.map(link => link.label)).toEqual(["4 to answer", "2 warnings", "3 failed", "Background job failed", "1 to review"]);
	expect(needsYouTotal(links)).toBe(shared.expected.rows.all);
	const later = (kind: string) => attentionLaterTargets(board, { kind }).length;
	expect(later("warning")).toBe(warnings);
	expect(later("review")).toBe(review);
	expect(later("question")).toBe(questions - 1); // A question on a closed task has no request to postpone.
});
