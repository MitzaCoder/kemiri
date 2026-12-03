import {
	MAX_TASK_REVIEW_BYTES, MAX_TASK_REVIEW_COMMENTS, MAX_TASK_VIEWED_BYTES, MAX_TASK_VIEWED_MARKS,
	MAX_CHANGE_PATH_BYTES,
	type TaskCodeReview, type TaskCodeReviewDraft, type TaskCodeReviewDraftState, type TaskCodeReviewCommentReply,
	type TaskCodeReviewScope, type TaskCodeViewedMark, type BoardTask,
} from "@kemiri/protocol";
import { ServerError } from "./errors.ts";
import { requestPartIds } from "./request-digest.ts";

/** Optional fields on the existing version-one task history document. */
export type TaskCodeReviewStorage = {
	codeReviewDraft?: TaskCodeReviewDraftState;
	codeViewed?: TaskCodeViewedMark[];
};

export function codeReviewTask(tasks: readonly BoardTask[], scope: TaskCodeReviewScope): BoardTask {
	const request = tasks.find(task => task.id === scope.taskId);
	if (!request) throw new ServerError("unknown_task", `Unknown task ${scope.taskId}`);
	if (scope.kind === "task") return request;
	const part = tasks.find(task => task.id === scope.partId);
	if (!part) throw new ServerError("unknown_task", `Unknown task ${scope.partId}`);
	if (!requestPartIds(tasks, scope.taskId).includes(scope.partId)) {
		throw new ServerError("bad_request", `${scope.partId} is not a part of ${scope.taskId}`);
	}
	return part;
}

export function sameReviewScope(left: TaskCodeReviewScope, right: TaskCodeReviewScope): boolean {
	return left.taskId === right.taskId && left.kind === right.kind && (left.kind !== "part" || (right.kind === "part" && left.partId === right.partId));
}

function validReviewPath(path: string): boolean {
	return Buffer.byteLength(path) <= MAX_CHANGE_PATH_BYTES && !/[\\\0]/.test(path) && !/^[a-z]:/i.test(path) &&
		path.split("/").every(segment => segment && !/^(?:\.{1,2}|\.(?:git|jj)[. ]*)$/i.test(segment)) && Buffer.from(path).toString("utf8") === path;
}

/** Pick only draft fields. Neither a client-supplied number nor a reply/state can enter a new review. */
export function normalizeCodeReviewDraft(draft: TaskCodeReviewDraft): TaskCodeReviewDraft {
	if (draft.comments.length > MAX_TASK_REVIEW_COMMENTS || Buffer.byteLength(JSON.stringify(draft)) > MAX_TASK_REVIEW_BYTES) {
		throw new ServerError("bad_request", "Code review exceeds the draft size limit");
	}
	const versions = draft.versions.map(({ changeKey, hash }) => {
		if (/[\x00-\x20\x7f]/.test(changeKey)) throw new ServerError("bad_request", "Invalid change key in review");
		return { changeKey, hash };
	});
	if (new Set(versions.map(version => version.changeKey)).size !== versions.length) throw new ServerError("bad_request", "A review can name only one version of each change");
	const comments = draft.comments.map(comment => {
		const { path, side, startLine, endLine, quotedText, contentHash, intent, note, replacement, outdated } = comment;
		if (!validReviewPath(path)) throw new ServerError("invalid_path", "Expected a relative repository file path");
		if (endLine < startLine || endLine - startLine >= 100 || quotedText.split("\n").length !== endLine - startLine + 1 || /\r/.test(quotedText)) {
			throw new ServerError("bad_request", "The review quote must match its inclusive line range");
		}
		if (!note.trim() && replacement === undefined && intent === undefined) throw new ServerError("bad_request", "A review comment needs a note, intent or suggested edit");
		return { path, side, startLine, endLine, quotedText, contentHash, note, ...(intent ? { intent } : {}), ...(replacement !== undefined ? { replacement } : {}), ...(outdated ? { outdated } : {}) };
	});
	return { verdict: draft.verdict, versions, comments, overall: draft.overall };
}

export function codeReviewDraftState(storage: Readonly<TaskCodeReviewStorage> | undefined): TaskCodeReviewDraftState {
	return storage?.codeReviewDraft ?? { draftRevision: 0, draft: null };
}

export function saveCodeReviewDraft(storage: TaskCodeReviewStorage, expectedRevision: number, draft: TaskCodeReviewDraft | null): TaskCodeReviewDraftState {
	const normalized = draft === null ? null : normalizeCodeReviewDraft(draft);
	const current = codeReviewDraftState(storage);
	if (JSON.stringify(normalized) === JSON.stringify(current.draft)) return current;
	if (expectedRevision !== current.draftRevision) throw new ServerError("board_conflict", "The code review draft changed on another device; read it again", { draftRevision: current.draftRevision });
	storage.codeReviewDraft = { draftRevision: expectedRevision + 1, draft: normalized };
	return storage.codeReviewDraft;
}

export function codeReviewFromDraft(storage: TaskCodeReviewStorage, scope: TaskCodeReviewScope, draftRevision: number, requestId: string): TaskCodeReview {
	const current = codeReviewDraftState(storage);
	if (current.draftRevision !== draftRevision || current.draft === null) throw new ServerError("board_conflict", "The code review draft changed or was sent; read it again", { draftRevision: current.draftRevision });
	const draft = current.draft;
	if (draft.verdict === "comment" && !draft.comments.length && !draft.overall.trim()) throw new ServerError("bad_request", "A comment review needs a comment or overall note");
	return { ...draft, scope, requestId, comments: draft.comments.map((comment, index) => ({ ...comment, number: index + 1, state: "open" })) };
}

/** Exact file-content marks, shared across devices. An old unmark cannot clear a new file version. */
export function setTaskCodeViewed(storage: TaskCodeReviewStorage, mark: TaskCodeViewedMark, viewed: boolean): TaskCodeViewedMark[] {
	if (!validReviewPath(mark.path)) throw new ServerError("invalid_path", "Expected a relative repository file path");
	const current = storage.codeViewed ?? [];
	const match = current.findIndex(item => item.path === mark.path && item.contentHash === mark.contentHash);
	if (viewed === (match >= 0)) return current;
	const marks = current.filter((_, index) => index !== match);
	if (viewed) marks.push({ path: mark.path, contentHash: mark.contentHash });
	while (marks.length > MAX_TASK_VIEWED_MARKS || Buffer.byteLength(JSON.stringify(marks)) > MAX_TASK_VIEWED_BYTES) marks.shift();
	storage.codeViewed = marks;
	return storage.codeViewed;
}

/** Compute replies before writing anything, so a bad number or missing reply cannot partially resolve a review. */
export function reviewWithReplies(review: TaskCodeReview | undefined, replies: readonly TaskCodeReviewCommentReply[] | undefined): TaskCodeReview | undefined {
	if (!replies?.length) return review;
	if (!review) throw new ServerError("bad_request", "Comment replies require a structured code review");
	const byNumber = new Map<number, string>();
	for (const { number, reply } of replies) {
		if (byNumber.has(number) || !review.comments.some(comment => comment.number === number)) throw new ServerError("bad_request", `Invalid or repeated code review comment number ${number}`);
		if (!reply.trim() || reply.length > 2000) throw new ServerError("bad_request", `Code review comment ${number} needs a nonblank reply`);
		byNumber.set(number, reply.trim());
	}
	const comments = review.comments.map(comment => byNumber.has(comment.number) ? { ...comment, state: "resolved" as const, reply: byNumber.get(comment.number)! } : comment);
	return comments.every((comment, index) => comment.state === review.comments[index]?.state && comment.reply === review.comments[index]?.reply) ? review : { ...review, comments };
}
