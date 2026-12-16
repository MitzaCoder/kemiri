import { Type, type Static } from "typebox";
import { BoardLaterSchema } from "./board.ts";
import { RequestIdSchema } from "./common.ts";

/** A read-only GitHub search result. Project IDs are local to the answering backend. */
export const PullRequestRowSchema = Type.Object({
	repo: Type.String(), number: Type.Integer({ minimum: 1 }), url: Type.String(), title: Type.String(),
	author: Type.Union([Type.String(), Type.Null()]), headBranch: Type.String(), baseBranch: Type.String(), headSha: Type.String(),
	authorName: Type.Optional(Type.String()), avatarUrl: Type.Optional(Type.String()),
	createdAt: Type.Optional(Type.String()), commentCount: Type.Optional(Type.Integer()),
	updatedAt: Type.String(), description: Type.String(), draft: Type.Boolean(),
	checks: Type.Union([Type.String(), Type.Null()]), review: Type.Union([Type.String(), Type.Null()]),
	waiting: Type.Boolean(), own: Type.Boolean(), projectIds: Type.Array(Type.String()),
	additions: Type.Integer(), deletions: Type.Integer(), changedFiles: Type.Integer(),
	/** The exact request event (or the own-pull change state), not a commit SHA. */
	attentionKey: Type.Optional(Type.String()), laterRevision: Type.Optional(Type.Integer({ minimum: 0 })),
	later: Type.Optional(BoardLaterSchema),
	taskLinks: Type.Optional(Type.Array(Type.Object({ projectId: Type.String(), taskId: Type.String(), covered: Type.Boolean(), later: Type.Optional(BoardLaterSchema) }))),
});
export type PullRequestRow = Static<typeof PullRequestRowSchema>;
export const PullRequestCatalogueSchema = Type.Object({
	account: Type.Union([Type.String(), Type.Null()]), checkedAt: Type.Union([Type.String(), Type.Null()]),
	error: Type.Union([Type.String(), Type.Null()]), truncated: Type.Boolean(), rows: Type.Array(PullRequestRowSchema),
});
export type PullRequestCatalogue = Static<typeof PullRequestCatalogueSchema>;
export const PullRequestsListRequestSchema = Type.Object({ type: Type.Literal("pull-requests.list"), id: RequestIdSchema });
export type PullRequestsListRequest = Static<typeof PullRequestsListRequestSchema>;
export const PullRequestsListResponseSchema = Type.Object({ type: Type.Literal("pull-requests.list"), id: RequestIdSchema, catalogue: PullRequestCatalogueSchema });
export type PullRequestsListResponse = Static<typeof PullRequestsListResponseSchema>;
export const PullRequestsChangedEventSchema = Type.Object({ type: Type.Literal("pull-requests.changed"), catalogue: PullRequestCatalogueSchema });
export type PullRequestsChangedEvent = Static<typeof PullRequestsChangedEventSchema>;

export const PullRequestsLaterRequestSchema = Type.Object({ type: Type.Literal("pull-requests.later"), id: RequestIdSchema,
	account: Type.String(), url: Type.String(), attentionKey: Type.String(), expectedRevision: Type.Integer({ minimum: 0 }),
	until: Type.Union([Type.String(), Type.Null()]), whenLast: Type.Optional(Type.Literal(true)),
});
export type PullRequestsLaterRequest = Static<typeof PullRequestsLaterRequestSchema>;
export const PullRequestsLaterResponseSchema = Type.Object({ type: Type.Literal("pull-requests.later"), id: RequestIdSchema,
	revision: Type.Integer({ minimum: 0 }), later: Type.Union([BoardLaterSchema, Type.Null()]), catalogue: PullRequestCatalogueSchema });
export type PullRequestsLaterResponse = Static<typeof PullRequestsLaterResponseSchema>;
