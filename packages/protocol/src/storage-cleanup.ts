import { type Static, Type } from "typebox";
import { ProjectIdSchema, RequestIdSchema } from "./common.ts";

/** A path is display-only. The server accepts only selections from this connection's last review. */
export const CleanupEntrySchema = Type.Object({
	id: Type.String(), project: Type.String(),
	kind: Type.Union([Type.Literal("build"), Type.Literal("backup"), Type.Literal("temporary")]),
	label: Type.String(), path: Type.String(), bytes: Type.Integer({ minimum: 0 }), reason: Type.String(),
});
export type CleanupEntry = Static<typeof CleanupEntrySchema>;
export const CleanupReviewRequestSchema = Type.Object({
	type: Type.Literal("storage.cleanup.review"), id: RequestIdSchema, projectId: Type.Optional(ProjectIdSchema),
});
export type CleanupReviewRequest = Static<typeof CleanupReviewRequestSchema>;
export const CleanupReviewResponseSchema = Type.Object({
	type: Type.Literal("storage.cleanup.review"), id: RequestIdSchema, reviewId: Type.String(),
	entries: Type.Array(CleanupEntrySchema), automatic: Type.Boolean(), automaticAvailable: Type.Boolean(),
});
export type CleanupReviewResponse = Static<typeof CleanupReviewResponseSchema>;
export const CleanupApplyRequestSchema = Type.Object({
	type: Type.Literal("storage.cleanup.apply"), id: RequestIdSchema, reviewId: Type.String({ minLength: 1 }),
	itemIds: Type.Array(Type.String({ minLength: 1 }), { uniqueItems: true }), automatic: Type.Optional(Type.Boolean()),
});
export type CleanupApplyRequest = Static<typeof CleanupApplyRequestSchema>;
export const CleanupApplyResponseSchema = Type.Object({
	type: Type.Literal("storage.cleanup.apply"), id: RequestIdSchema, removed: Type.Array(Type.String()),
	freedBytes: Type.Integer({ minimum: 0 }), refused: Type.Array(Type.Object({ id: Type.String(), reason: Type.String() })),
});
export type CleanupApplyResponse = Static<typeof CleanupApplyResponseSchema>;
