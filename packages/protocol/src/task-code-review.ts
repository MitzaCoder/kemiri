import { Type, type Static } from "typebox";
import { MAX_CHANGE_PATH_BYTES } from "./project-changes.ts";

export const MAX_TASK_REVIEW_COMMENTS = 40;
export const MAX_TASK_REVIEW_QUOTE = 4000;
export const MAX_TASK_REVIEW_BYTES = 96 * 1024;
export const MAX_TASK_VIEWED_MARKS = 500;
export const MAX_TASK_VIEWED_BYTES = 256 * 1024;

const TaskId = Type.String({ pattern: "^T[1-9][0-9]*$", maxLength: 32 });
const ContentHash = Type.String({ pattern: "^(?:[0-9a-f]{40}|[0-9a-f]{64})$" });
const FilePath = Type.String({ minLength: 1, maxLength: MAX_CHANGE_PATH_BYTES });

/** A part review belongs to the part, but records the request it was reviewed in. */
export const TaskCodeReviewScopeSchema = Type.Union([
	Type.Object({ kind: Type.Literal("task"), taskId: TaskId }),
	Type.Object({ kind: Type.Literal("part"), taskId: TaskId, partId: TaskId }),
]);
export type TaskCodeReviewScope = Static<typeof TaskCodeReviewScopeSchema>;

export const TaskCodeReviewVerdictSchema = Type.Union([Type.Literal("comment"), Type.Literal("approve"), Type.Literal("request-changes")]);
export type TaskCodeReviewVerdict = Static<typeof TaskCodeReviewVerdictSchema>;
export const ReviewedChangeVersionSchema = Type.Object({
	changeKey: Type.String({ minLength: 1, maxLength: 128 }), hash: ContentHash,
});
export type ReviewedChangeVersion = Static<typeof ReviewedChangeVersionSchema>;

export const TaskCodeReviewCommentDraftSchema = Type.Object({
	path: FilePath,
	side: Type.Union([Type.Literal("before"), Type.Literal("after")]),
	startLine: Type.Integer({ minimum: 1, maximum: 1_048_577 }),
	endLine: Type.Integer({ minimum: 1, maximum: 1_048_577 }),
	quotedText: Type.String({ maxLength: MAX_TASK_REVIEW_QUOTE }),
	contentHash: ContentHash,
	intent: Type.Optional(Type.Union([Type.Literal("Clarify"), Type.Literal("Change"), Type.Literal("Show differently"), Type.Literal("Cut"), Type.Literal("Keep")])),
	note: Type.String({ maxLength: 4000 }),
	replacement: Type.Optional(Type.String({ maxLength: MAX_TASK_REVIEW_QUOTE })),
	outdated: Type.Optional(Type.Boolean()),
});
export type TaskCodeReviewCommentDraft = Static<typeof TaskCodeReviewCommentDraftSchema>;
export const TaskCodeReviewCommentSchema = Type.Object({
	...TaskCodeReviewCommentDraftSchema.properties,
	number: Type.Integer({ minimum: 1, maximum: MAX_TASK_REVIEW_COMMENTS }),
	state: Type.Union([Type.Literal("open"), Type.Literal("resolved")]),
	reply: Type.Optional(Type.String({ maxLength: 2000 })),
});
export type TaskCodeReviewComment = Static<typeof TaskCodeReviewCommentSchema>;
export const TaskCodeReviewCommentReplySchema = Type.Object({
	number: Type.Integer({ minimum: 1, maximum: MAX_TASK_REVIEW_COMMENTS }),
	reply: Type.String({ minLength: 1, maxLength: 2000 }),
});
export type TaskCodeReviewCommentReply = Static<typeof TaskCodeReviewCommentReplySchema>;

export const TaskCodeReviewDraftSchema = Type.Object({
	verdict: TaskCodeReviewVerdictSchema,
	versions: Type.Array(ReviewedChangeVersionSchema, { maxItems: 512 }),
	comments: Type.Array(TaskCodeReviewCommentDraftSchema, { maxItems: MAX_TASK_REVIEW_COMMENTS }),
	overall: Type.String({ maxLength: 4000 }),
});
export type TaskCodeReviewDraft = Static<typeof TaskCodeReviewDraftSchema>;
export const TaskCodeReviewSchema = Type.Object({
	...TaskCodeReviewDraftSchema.properties,
	scope: TaskCodeReviewScopeSchema,
	comments: Type.Array(TaskCodeReviewCommentSchema, { maxItems: MAX_TASK_REVIEW_COMMENTS }),
	requestId: Type.String({ minLength: 1, maxLength: 256 }),
});
export type TaskCodeReview = Static<typeof TaskCodeReviewSchema>;

/** Latest decisive verdict and the reviewed snapshot. Comments and replies stay on the feedback record. */
export const TaskCodeReviewStateSchema = Type.Object({
	verdict: Type.Union([Type.Literal("approve"), Type.Literal("request-changes")]),
	feedbackId: Type.String(), at: Type.String(), versionCount: Type.Integer({ minimum: 0 }),
	versions: Type.Array(ReviewedChangeVersionSchema, { maxItems: 512 }),
});
export type TaskCodeReviewState = Static<typeof TaskCodeReviewStateSchema>;

export const TaskCodeViewedMarkSchema = Type.Object({ path: FilePath, contentHash: ContentHash });
export type TaskCodeViewedMark = Static<typeof TaskCodeViewedMarkSchema>;
export const TaskCodeReviewDraftStateSchema = Type.Object({
	draftRevision: Type.Integer({ minimum: 0 }),
	draft: Type.Union([TaskCodeReviewDraftSchema, Type.Null()]),
});
export type TaskCodeReviewDraftState = Static<typeof TaskCodeReviewDraftStateSchema>;

export const taskCodeReviewVerdictLabel = (verdict: TaskCodeReviewVerdict): string =>
	verdict === "approve" ? "Approve (code approved only; do not close the task)" : verdict === "request-changes" ? "Request changes" : "Comment";

const cleanText = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "").trim();
const normalizeCode = (text: string) => text.replace(/\r\n?/g, "\n");
function patchPath(prefix: string, path: string): string {
	const value = `${prefix}/${path}`;
	return /[\x00-\x1f\x7f"\\]/.test(value) ? '"' + value.replace(/[\x00-\x1f\x7f"\\]/g, char => char === '"' || char === '\\' ? '\\' + char : '\\' + char.charCodeAt(0).toString(8).padStart(3, '0')) + '"' : value;
}
function suggestedEdit(comment: TaskCodeReviewComment): string | undefined {
	if (comment.replacement === undefined || normalizeCode(comment.replacement) === comment.quotedText) return;
	const oldLines = comment.quotedText.split("\n");
	const newLines = comment.replacement === "" ? [] : normalizeCode(comment.replacement).split("\n");
	const patch = [`--- ${patchPath("a", comment.path)}`, `+++ ${patchPath("b", comment.path)}`,
		`@@ -${comment.startLine},${oldLines.length} +${newLines.length ? comment.startLine : comment.startLine - 1},${newLines.length} @@`,
		...oldLines.map(line => "-" + line), ...newLines.map(line => "+" + line)].join("\n");
	const fence = "`".repeat(Math.max(2, ...Array.from(patch.matchAll(/`+/g), match => match[0].length)) + 1);
	return `Suggested edit:\n${fence}diff\n${patch}\n${fence}`;
}

/** Server-generated owner message. The numbered comments are stable IDs in the feedback record. */
export function formatTaskCodeReview(review: TaskCodeReview): string {
	const scope = review.scope;
	const title = scope.kind === "part" ? `Code review (task ${scope.taskId}, part ${scope.partId})` : `Code review (task ${scope.taskId})`;
	const comments = review.comments.map(comment => {
		const location = `${comment.path.replace(/[\r\n\t]/g, " ")} · ${comment.side} ${comment.startLine === comment.endLine ? `line ${comment.startLine}` : `lines ${comment.startLine}–${comment.endLine}`}`;
		const quote = comment.quotedText.split("\n").map(line => line ? `> ${line}` : ">").join("\n");
		const note = cleanText(comment.note), patch = suggestedEdit(comment);
		return [`Comment ${comment.number}. ${comment.intent ?? "Note"} · ${location}${comment.outdated ? " · Outdated" : ""}\n${quote}`, note, patch].filter(Boolean).join("\n\n");
	});
	const versions = review.versions.length ? `Versions seen:\n${review.versions.map(version => `- ${version.changeKey} @ ${version.hash}`).join("\n")}` : "";
	const overall = cleanText(review.overall);
	return [title, `Verdict: ${taskCodeReviewVerdictLabel(review.verdict)}`, versions, ...comments, overall ? `Overall: ${overall}` : ""].filter(Boolean).join("\n\n");
}
