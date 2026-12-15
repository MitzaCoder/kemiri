import { type Static, Type } from "typebox";
import { ProjectIdSchema, RequestIdSchema } from "./common.ts";

const bytes = Type.Integer({ minimum: 0 });
/** Disjoint byte counts, except ignoredDirectoryBytes which is part of workspaceBytes. */
export const StorageTotalsSchema = Type.Object({
	totalBytes: bytes,
	workspaceBytes: bytes,
	ignoredDirectoryBytes: bytes,
	conversationBytes: bytes,
	upgradeCopyBytes: bytes,
	artifactBytes: bytes,
	attachmentBytes: bytes,
	requestLogBytes: bytes,
	agentToolBytes: bytes,
	releaseBytes: bytes,
	temporaryBytes: bytes,
	otherBytes: bytes,
});
export type StorageTotals = Static<typeof StorageTotalsSchema>;

export const WorkspaceUsageSchema = Type.Object({
	id: Type.String({ description: "Same worker or thread ID as projects.storage." }),
	label: Type.String(),
	state: Type.Union([Type.Literal("running"), Type.Literal("idle"), Type.Literal("finished"), Type.Literal("unknown")]),
	updatedAt: Type.String(),
	keepReason: Type.Optional(Type.String({ description: "Why the last completed cleanup kept this workspace. Absence is not permission to remove it." })),
	measuredAt: Type.String(),
	bytes,
	ignoredDirectoryBytes: Type.Union([bytes, Type.Null()], { description: "Unknown without ignore rules. Not a cleanup decision." }),
});
export type WorkspaceUsage = Static<typeof WorkspaceUsageSchema>;

export const StorageEntrySchema = Type.Object({ id: Type.String(), label: Type.String(), bytes });
export type StorageEntry = Static<typeof StorageEntrySchema>;

export const ProjectStorageUsageSchema = Type.Object({
	projectId: ProjectIdSchema,
	name: Type.String(),
	totals: StorageTotalsSchema,
	partial: Type.Boolean(),
	cleanupCheckedAt: Type.Optional(Type.String()),
	workspaces: Type.Array(WorkspaceUsageSchema, { description: "Largest first." }),
	largestArtifacts: Type.Array(StorageEntrySchema, { description: "Up to 50, including retained versions in each size." }),
	upgradeCopies: Type.Array(StorageEntrySchema),
});
export type ProjectStorageUsage = Static<typeof ProjectStorageUsageSchema>;

export const StorageSummarySchema = Type.Object({
	measuredAt: Type.String(),
	partial: Type.Boolean({ description: "Some locations could not be measured. Totals are estimates." }),
	diskFreeBytes: Type.Union([bytes, Type.Null()]),
	diskTotalBytes: Type.Union([bytes, Type.Null()]),
	totals: StorageTotalsSchema,
	projects: Type.Array(ProjectStorageUsageSchema),
});
export type StorageSummary = Static<typeof StorageSummarySchema>;

/** A read also opts this connection into subsequent snapshots. Null until the first pass finishes. */
export const StorageSummaryRequestSchema = Type.Object({ type: Type.Literal("storage.summary"), id: RequestIdSchema });
export type StorageSummaryRequest = Static<typeof StorageSummaryRequestSchema>;
export const StorageSummaryResponseSchema = Type.Object({
	type: Type.Literal("storage.summary"), id: RequestIdSchema, summary: Type.Union([StorageSummarySchema, Type.Null()]),
});
export type StorageSummaryResponse = Static<typeof StorageSummaryResponseSchema>;
export const StorageSummaryEventSchema = Type.Object({ type: Type.Literal("storage.summary.changed"), summary: StorageSummarySchema });
export type StorageSummaryEvent = Static<typeof StorageSummaryEventSchema>;
