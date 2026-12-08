import { Type, type Static } from "typebox";
import { ProjectIdSchema, RequestIdSchema } from "./common.ts";
import { ChangeCommitSchema, ChangedFileSchema, ChangeFileSideSchema, MAX_CHANGE_FILES } from "./project-changes.ts";

import { CodeContextAnchorsSchema } from "./code-links.ts";

const Hash = Type.String({ pattern: "^[0-9a-f]{40}$" });
export const PullReviewSourceSchema = Type.Object({ kind: Type.Literal("pull"), ref: Type.String({ minLength: 1 }) });
export type PullReviewSource = Static<typeof PullReviewSourceSchema>;
export const PullReviewCommentSchema = Type.Object({ id: Type.String(), author: Type.Union([Type.String(), Type.Null()]), body: Type.String(), at: Type.String(), url: Type.String() });
export type PullReviewComment = Static<typeof PullReviewCommentSchema>;
export const PullReviewThreadSchema = Type.Object({ id: Type.String(), path: Type.String(), side: Type.Union([Type.Literal("before"), Type.Literal("after")]), line: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]), originalLine: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]), quote: Type.String(), outdated: Type.Boolean(), resolved: Type.Boolean(), comments: Type.Array(PullReviewCommentSchema), truncated: Type.Boolean() });
export type PullReviewThread = Static<typeof PullReviewThreadSchema>;
export const PullReviewThreadPlacementSchema = Type.Object({ thread: PullReviewThreadSchema, line: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]) });
export type PullReviewThreadPlacement = Static<typeof PullReviewThreadPlacementSchema>;
export const PullReviewVersionSchema = Type.Object({ head: Hash, base: Hash, at: Type.String() });
export type PullReviewVersion = Static<typeof PullReviewVersionSchema>;
export const PullReviewViewedSchema = Type.Object({ path: Type.String(), contentHash: Hash });
export type PullReviewViewed = Static<typeof PullReviewViewedSchema>;
export const PullReviewFileSchema = Type.Object({ ...ChangedFileSchema.properties, replayConflict: Type.Optional(Type.Literal(true)) });
export type PullReviewFile = Static<typeof PullReviewFileSchema>;
export const PullReviewSnapshotSchema = Type.Object({
	account: Type.String(), repo: Type.String(), number: Type.Integer({ minimum: 1 }), url: Type.String(), title: Type.String(), body: Type.String(), author: Type.Union([Type.String(), Type.Null()]),
	baseBranch: Type.String(), headBranch: Type.String(), state: Type.String(), reviewDecision: Type.Union([Type.String(), Type.Null()]), mergeable: Type.Union([Type.String(), Type.Null()]),
	version: PullReviewVersionSchema, reviewed: Type.Union([PullReviewVersionSchema, Type.Null()]), checkedAt: Type.String(), error: Type.Union([Type.String(), Type.Null()]),
	checks: Type.Array(Type.Object({ name: Type.String(), state: Type.String(), url: Type.Union([Type.String(), Type.Null()]) })),
	commits: Type.Array(ChangeCommitSchema), threads: Type.Array(PullReviewThreadSchema), threadsTruncated: Type.Boolean(),
	files: Type.Array(PullReviewFileSchema, { maxItems: MAX_CHANGE_FILES }), sinceFiles: Type.Union([Type.Array(PullReviewFileSchema, { maxItems: MAX_CHANGE_FILES }), Type.Null()]), truncated: Type.Boolean(), sinceMode: Type.Union([Type.Literal("range"), Type.Literal("replayed"), Type.Literal("conflicts"), Type.Null()]),
	viewed: Type.Array(PullReviewViewedSchema),
});
export type PullReviewSnapshot = Static<typeof PullReviewSnapshotSchema>;
const target = { id: RequestIdSchema, projectId: ProjectIdSchema, source: PullReviewSourceSchema };
export const PullReviewGetRequestSchema = Type.Object({ type: Type.Literal("pull-review.get"), ...target });
export type PullReviewGetRequest = Static<typeof PullReviewGetRequestSchema>;
export const PullReviewGetResponseSchema = Type.Object({ type: Type.Literal("pull-review.get"), id: RequestIdSchema, review: PullReviewSnapshotSchema });
export type PullReviewGetResponse = Static<typeof PullReviewGetResponseSchema>;
const versionTarget = { ...target, account: Type.String(), version: PullReviewVersionSchema };
export const PullReviewReadFileRequestSchema = Type.Object({ type: Type.Literal("pull-review.file"), ...versionTarget, mode: Type.Union([Type.Literal("all"), Type.Literal("since")]), path: Type.String({ minLength: 1 }), reveal: Type.Optional(Type.Boolean()) });
export type PullReviewReadFileRequest = Static<typeof PullReviewReadFileRequestSchema>;
export const PullReviewReadFileResponseSchema = Type.Object({ type: Type.Literal("pull-review.file"), id: RequestIdSchema, before: Type.Optional(ChangeFileSideSchema), after: Type.Optional(ChangeFileSideSchema), binary: Type.Optional(Type.Literal(true)), tooLarge: Type.Optional(Type.Literal(true)), sensitive: Type.Optional(Type.Literal(true)), patch: Type.Optional(Type.String()), patchTruncated: Type.Optional(Type.Literal(true)), threads: Type.Array(PullReviewThreadPlacementSchema) });
export type PullReviewReadFileResponse = Static<typeof PullReviewReadFileResponseSchema>;
export const PullReviewSetViewedRequestSchema = Type.Object({ type: Type.Literal("pull-review.viewed"), ...versionTarget, path: Type.String(), contentHash: Hash, viewed: Type.Boolean() });
export type PullReviewSetViewedRequest = Static<typeof PullReviewSetViewedRequestSchema>;
export const PullReviewSetViewedResponseSchema = Type.Object({ type: Type.Literal("pull-review.viewed"), id: RequestIdSchema, viewed: Type.Array(PullReviewViewedSchema) });
export type PullReviewSetViewedResponse = Static<typeof PullReviewSetViewedResponseSchema>;
/** Private reviewed baseline. No GitHub submission or verdict. */
export const PullReviewRememberRequestSchema = Type.Object({ type: Type.Literal("pull-review.remember"), ...versionTarget });
export type PullReviewRememberRequest = Static<typeof PullReviewRememberRequestSchema>;
export const PullReviewRememberResponseSchema = Type.Object({ type: Type.Literal("pull-review.remember"), id: RequestIdSchema, review: PullReviewSnapshotSchema });
export type PullReviewRememberResponse = Static<typeof PullReviewRememberResponseSchema>;

// The model sees only reads. Only a signed-in app may change a note's disposition.
export const PullAgentNoteSchema = Type.Object({
 id: Type.String(), path: Type.String(), side: Type.Union([Type.Literal("before"), Type.Literal("after")]),
 line: Type.Integer({ minimum: 1 }), quote: Type.String(), comment: Type.String(),
 status: Type.Union([Type.Literal("open"), Type.Literal("accepted"), Type.Literal("dismissed")]),
});
export type PullAgentNote = Static<typeof PullAgentNoteSchema>;
export const PullAgentRiskSchema = Type.Object({ path: Type.String(), reason: Type.String() });
export const PullAgentReadSchema = Type.Object({
 version: PullReviewVersionSchema, model: Type.String(), at: Type.String(),
 status: Type.Union([Type.Literal("running"), Type.Literal("ready"), Type.Literal("failed")]),
 summary: Type.String(), risks: Type.Array(PullAgentRiskSchema), notes: Type.Array(PullAgentNoteSchema),
 error: Type.Union([Type.String(), Type.Null()]),
});
export type PullAgentRead = Static<typeof PullAgentReadSchema>;
export const PullReviewAnswerSchema = Type.Object({
 question: Type.String(), answer: Type.String(), citations: Type.Array(PullAgentNoteSchema), version: PullReviewVersionSchema,
});
export type PullReviewAnswer = Static<typeof PullReviewAnswerSchema>;
export const PullFollowUpSchema = Type.Object({
 id: Type.String(), kind: Type.Union([Type.Literal("thread"), Type.Literal("note")]), path: Type.String(), comment: Type.String(),
 status: Type.Union([Type.Literal("looks addressed"), Type.Literal("still open"), Type.Literal("changed nearby"), Type.Literal("not checked")]), reason: Type.String(),
});
export type PullFollowUp = Static<typeof PullFollowUpSchema>;
export const PullReviewNotesRequestSchema = Type.Object({ type: Type.Literal("pull-review.notes"), ...versionTarget,
 action: Type.Union([Type.Literal("get"), Type.Literal("start"), Type.Literal("accept"), Type.Literal("dismiss"), Type.Literal("ask"), Type.Literal("follow-up"), Type.Literal("run-tests")]), noteId: Type.Optional(Type.String()),
 question: Type.Optional(Type.String({minLength:1,maxLength:4000})),
 codeAnchors: Type.Optional(CodeContextAnchorsSchema),
 history: Type.Optional(Type.Array(Type.Object({question:Type.String({maxLength:4000}),answer:Type.String({maxLength:16000})}),{maxItems:8})) });
export type PullReviewNotesRequest = Static<typeof PullReviewNotesRequestSchema>;
export const PullReviewNotesResponseSchema = Type.Object({ type: Type.Literal("pull-review.notes"), id: RequestIdSchema,
 read: Type.Union([PullAgentReadSchema, Type.Null()]), stale: Type.Boolean(), model: Type.Union([Type.String(), Type.Null()]),
 helpSupported: Type.Optional(Type.Boolean()), answer: Type.Optional(PullReviewAnswerSchema),
 followUps: Type.Optional(Type.Array(PullFollowUpSchema)), followUpVersion: Type.Optional(PullReviewVersionSchema),
 testCheck: Type.Optional(Type.Object({name:Type.String(),state:Type.String(),reason:Type.String()})),
});
export type PullReviewNotesResponse = Static<typeof PullReviewNotesResponseSchema>;
