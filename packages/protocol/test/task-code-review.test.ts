import { expect, test } from "bun:test";
import { formatTaskCodeReview, type TaskCodeReview } from "../src/task-code-review.ts";
import vectors from "../test-vectors/task-code-review.json";

test("structured task code review Markdown has stable comment numbers and suggested patches", () => {
	for (const vector of vectors) expect(formatTaskCodeReview(vector.review as TaskCodeReview)).toBe(vector.expected);
});
