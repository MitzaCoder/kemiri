import { Type, type Static } from "typebox";
import { RequestIdSchema } from "./common.ts";

/** A read-only GitHub search result. Project IDs are local to the answering backend. */
export const PullRequestRowSchema = Type.Object({
	repo: Type.String(), number: Type.Integer({ minimum: 1 }), url: Type.String(), title: Type.String(),
	author: Type.Union([Type.String(), Type.Null()]), headBranch: Type.String(), baseBranch: Type.String(), headSha: Type.String(),
	updatedAt: Type.String(), description: Type.String(), draft: Type.Boolean(),
	checks: Type.Union([Type.String(), Type.Null()]), review: Type.Union([Type.String(), Type.Null()]),
	waiting: Type.Boolean(), own: Type.Boolean(), projectIds: Type.Array(Type.String()),
	additions: Type.Integer(), deletions: Type.Integer(), changedFiles: Type.Integer(),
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
