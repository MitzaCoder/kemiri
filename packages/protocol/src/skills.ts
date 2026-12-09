/** Per-project skill choices. Missing decisions offer a skill to every agent role. */
import { type Static, Type } from "typebox";
import { RequestIdSchema } from "./common.ts";
import { SkillSourceSchema } from "./context.ts";
import { McpRoleSchema } from "./mcp.ts";

export const SkillRoleSchema = McpRoleSchema;
export type SkillRole = Static<typeof SkillRoleSchema>;
export const MarketplaceSkillSchema = Type.Object({
 marketplace: Type.String(), plugin: Type.String(), version: Type.String(), commit: Type.String(),
 removed: Type.Boolean(), replacedLocal: Type.Boolean(),
});
export const ProjectSkillSchema = Type.Object({
	name: Type.String({ minLength: 1 }),
	description: Type.String(),
	path: Type.String({ description: "Absolute path of the winning SKILL.md." }),
	origin: Type.Union([Type.Literal("project"), Type.Literal("global"), Type.Literal("builtin")]),
	source: SkillSourceSchema,
	hides: Type.Array(Type.String()),
	roles: Type.Array(SkillRoleSchema),
	decided: Type.Boolean(),
 marketplace: Type.Optional(MarketplaceSkillSchema),
});
export type ProjectSkill = Static<typeof ProjectSkillSchema>;
export const SkillsProjectGetRequestSchema = Type.Object({
	type: Type.Literal("skills.project.get"), id: RequestIdSchema, projectId: Type.String(),
});
export const SkillsProjectSetRequestSchema = Type.Object({
	type: Type.Literal("skills.project.set"), id: RequestIdSchema, projectId: Type.String(),
	changes: Type.Array(Type.Object({ name: Type.String({ minLength: 1 }), roles: Type.Union([Type.Array(SkillRoleSchema), Type.Null()]) })),
});
export const SkillsProjectGetResponseSchema = Type.Object({
	type: Type.Literal("skills.project.get"), id: RequestIdSchema, projectId: Type.String(), skills: Type.Array(ProjectSkillSchema),
});
export const SkillsProjectSetResponseSchema = Type.Object({
	type: Type.Literal("skills.project.set"), id: RequestIdSchema, projectId: Type.String(), skills: Type.Array(ProjectSkillSchema),
});
export const SkillsProjectChangedEventSchema = Type.Object({
	type: Type.Literal("skills.project.changed"), projectId: Type.String(),
});
export type SkillsProjectGetRequest = Static<typeof SkillsProjectGetRequestSchema>;
export type SkillsProjectSetRequest = Static<typeof SkillsProjectSetRequestSchema>;
export type SkillsProjectGetResponse = Static<typeof SkillsProjectGetResponseSchema>;
export type SkillsProjectSetResponse = Static<typeof SkillsProjectSetResponseSchema>;
export type SkillsProjectChangedEvent = Static<typeof SkillsProjectChangedEventSchema>;

export const MarketplaceFileChangeSchema = Type.Object({
 path: Type.String(), before: Type.Optional(Type.String()), after: Type.Optional(Type.String()),
});
export const MarketplacePluginSourceSchema = Type.Object({
 plugin: Type.String(), repository: Type.String(), commit: Type.String(), path: Type.String(), remote: Type.Boolean(),
});
export const MarketplaceHistoryEntrySchema = Type.Object({
 snapshotId: Type.String(), commit: Type.String(), plugins: Type.Array(MarketplacePluginSourceSchema),
});
export const MarketplaceRegistrationSchema = Type.Object({
 id: Type.String(), repository: Type.String(), ref: Type.String(), attached: Type.Boolean(),
 projects: Type.Array(Type.String()), name: Type.Optional(Type.String()), owner: Type.Optional(Type.String()),
 approvedCommit: Type.Optional(Type.String()), candidateCommit: Type.Optional(Type.String()),
 candidateId: Type.Optional(Type.String()), changes: Type.Array(MarketplaceFileChangeSchema),
 notices: Type.Array(Type.String()), checkedAt: Type.Optional(Type.Number()), error: Type.Optional(Type.String()),
 dailyCheck: Type.Boolean(), approvedPlugins: Type.Array(MarketplacePluginSourceSchema), candidatePlugins: Type.Array(MarketplacePluginSourceSchema),
 history: Type.Array(MarketplaceHistoryEntrySchema),
});
export const SkillsMarketplaceRequestSchema = Type.Object({
 type: Type.Literal("skills.marketplace"), id: RequestIdSchema, projectId: Type.String(),
 action: Type.Union([Type.Literal("list"), Type.Literal("add"), Type.Literal("attach"), Type.Literal("detach"), Type.Literal("sync"), Type.Literal("ref"), Type.Literal("approve"), Type.Literal("daily-check"), Type.Literal("rollback")]),
 marketplaceId: Type.Optional(Type.String()), repository: Type.Optional(Type.String()), ref: Type.Optional(Type.String()), candidateId: Type.Optional(Type.String()),
 dailyCheck: Type.Optional(Type.Boolean()), snapshotId: Type.Optional(Type.String()),
});
export const SkillsMarketplaceResponseSchema = Type.Object({
 type: Type.Literal("skills.marketplace"), id: RequestIdSchema, marketplaces: Type.Array(MarketplaceRegistrationSchema),
});
export type MarketplacePluginSource = Static<typeof MarketplacePluginSourceSchema>;
export type MarketplaceHistoryEntry = Static<typeof MarketplaceHistoryEntrySchema>;
export type MarketplaceRegistration = Static<typeof MarketplaceRegistrationSchema>;
export type MarketplaceSkill = Static<typeof MarketplaceSkillSchema>;
export type MarketplaceFileChange = Static<typeof MarketplaceFileChangeSchema>;
export type SkillsMarketplaceRequest = Static<typeof SkillsMarketplaceRequestSchema>;
export type SkillsMarketplaceResponse = Static<typeof SkillsMarketplaceResponseSchema>;
