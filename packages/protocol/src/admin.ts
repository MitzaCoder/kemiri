import { Type, type Static } from "typebox";
import { McpRoleSchema } from "./mcp.ts";
import { RequestIdSchema } from "./common.ts";
export const AdminPinSchema = Type.Object({
	path: Type.String(),
	realPath: Type.String(),
	uid: Type.Integer(),
	mode: Type.Integer(),
	/** Empty when `unchecked` is set. */
	sha256: Type.String(),
	/** Why the contents are not pinned. `hidden`: inside a folder only root can open, so nothing is. */
	unchecked: Type.Optional(Type.Union([Type.Literal("unreadable"), Type.Literal("too_large"), Type.Literal("hidden")])),
	size: Type.Optional(Type.Integer()),
	/** Opaque identity and change times, checked again before the command runs. */
	stamp: Type.Optional(Type.String()),
});
export const AdminRequestSchema = Type.Object({
	requestId: Type.String(),
	callId: Type.Optional(Type.String()),
	projectId: Type.String(),
	conversationId: Type.Integer(),
	role: Type.Optional(McpRoleSchema),
	threadId: Type.String(),
	taskId: Type.Optional(Type.String()),
	workerId: Type.Optional(Type.String()),
	argv: Type.Array(Type.String()),
	reason: Type.String(),
	cwd: Type.String(),
	timeoutSeconds: Type.Integer(),
	fingerprint: Type.String(),
	pins: Type.Array(AdminPinSchema),
	createdAt: Type.String(),
	expiresAt: Type.String(),
	tries: Type.Integer(),
	privateOutput: Type.Optional(Type.Boolean()),
	stopping: Type.Optional(Type.Boolean()),
	used: Type.Optional(Type.Boolean()),
	status: Type.Union([
		Type.Literal("waiting"),
		Type.Literal("authenticating"),
		Type.Literal("running"),
		Type.Literal("ran"),
		Type.Literal("stopped"),
		Type.Literal("terminal"),
		Type.Literal("could_not_sign_in"),
		Type.Literal("expired"),
		Type.Literal("file_changed"),
		Type.Literal("not_run"),
		Type.Literal("unavailable"),
		Type.Literal("timed_out"),
		Type.Literal("interrupted"),
	]),
	note: Type.Optional(Type.String()),
	exitCode: Type.Optional(Type.Integer()),
	output: Type.Optional(Type.String()),
	finishedAt: Type.Optional(Type.String()),
});
export type AdminRequest = Static<typeof AdminRequestSchema>;
const ProjectRoles = Type.Object({ projectId: Type.String(), roles: Type.Array(McpRoleSchema) });
export const AdminSettingsSchema = Type.Object({
	projects: Type.Array(ProjectRoles),
	enabled: Type.Boolean(),
	unavailable: Type.Optional(Type.String()),
	/** Why the backend changed these settings itself, until the next change of `enabled`. */
	notice: Type.Optional(Type.String()),
	sudo: Type.Optional(Type.String()),
	retryAt: Type.Optional(Type.String()),
});
export const AdminChangedEventSchema = Type.Object({
	type: Type.Literal("admin.changed"),
	request: AdminRequestSchema,
});
export const AdminSettingsGetRequestSchema = Type.Object(
	{ type: Type.Literal("admin.settings.get"), id: RequestIdSchema },
	{ additionalProperties: false },
);
export const AdminSettingsGetResponseSchema = Type.Object(
	{ type: Type.Literal("admin.settings.get"), id: RequestIdSchema, settings: AdminSettingsSchema },
	{ additionalProperties: false },
);
export const AdminSettingsSetRequestSchema = Type.Object(
	{ type: Type.Literal("admin.settings.set"), id: RequestIdSchema, enabled: Type.Optional(Type.Boolean()), project: Type.Optional(ProjectRoles) },
	{ additionalProperties: false },
);
export const AdminSettingsSetResponseSchema = Type.Object(
	{ type: Type.Literal("admin.settings.set"), id: RequestIdSchema, settings: AdminSettingsSchema },
	{ additionalProperties: false },
);
export const AdminRequestsListRequestSchema = Type.Object(
	{ type: Type.Literal("admin.requests.list"), id: RequestIdSchema },
	{ additionalProperties: false },
);
export const AdminRequestsListResponseSchema = Type.Object(
	{ type: Type.Literal("admin.requests.list"), id: RequestIdSchema, requests: Type.Array(AdminRequestSchema) },
	{ additionalProperties: false },
);
export const AdminBeginRequestSchema = Type.Object(
	{ type: Type.Literal("admin.begin"), id: RequestIdSchema, requestId: Type.String() },
	{ additionalProperties: false },
);
export const AdminBeginResponseSchema = Type.Object(
	{
		type: Type.Literal("admin.begin"),
		id: RequestIdSchema,
		publicKey: Type.String(),
		aad: Type.String(),
		attempt: Type.String(),
		expiresAt: Type.String(),
		computer: Type.String(),
		user: Type.String(),
	},
	{ additionalProperties: false },
);
export const AdminSubmitRequestSchema = Type.Object(
	{
		type: Type.Literal("admin.submit"),
		id: RequestIdSchema,
		requestId: Type.String(),
		attempt: Type.String(),
		privateOutput: Type.Optional(Type.Boolean()),
		sealed: Type.String({ maxLength: 512, pattern: "^[A-Za-z0-9+/]+=*$" }),
	},
	{ additionalProperties: false },
);
export const AdminSubmitResponseSchema = Type.Object(
	{ type: Type.Literal("admin.submit"), id: RequestIdSchema, request: AdminRequestSchema },
	{ additionalProperties: false },
);
export const AdminDenyRequestSchema = Type.Object(
	{
		type: Type.Literal("admin.deny"),
		id: RequestIdSchema,
		requestId: Type.String(),
		note: Type.Optional(Type.String()),
	},
	{ additionalProperties: false },
);
export const AdminDenyResponseSchema = Type.Object(
	{ type: Type.Literal("admin.deny"), id: RequestIdSchema, request: AdminRequestSchema },
	{ additionalProperties: false },
);
export const AdminStopRequestSchema = Type.Object(
	{
		type: Type.Literal("admin.stop"),
		id: RequestIdSchema,
		requestId: Type.String(),
	},
	{ additionalProperties: false },
);
export const AdminStopResponseSchema = Type.Object(
	{ type: Type.Literal("admin.stop"), id: RequestIdSchema, request: AdminRequestSchema },
	{ additionalProperties: false },
);
