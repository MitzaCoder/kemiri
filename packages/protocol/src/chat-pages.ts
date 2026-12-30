/**
 * The pages one chat shows as cards (feature `chat-pages`).
 *
 * HTML artifacts belong to the chat whose coordinator or worker saved them. `showInChat` on a save lifts any other file
 * into the chat, or holds a page back. Every retained version is a row of its own, at the time it was saved. A
 * background job's pages are also rows of its parent chat, at the time the job reported that it finished.
 */
import { type Static, Type } from "typebox";
import { ArtifactKindSchema } from "./artifacts.ts";
import { ProjectIdSchema, RequestIdSchema } from "./common.ts";

export const ChatPageSchema = Type.Object({
	id: Type.String({ minLength: 1, description: "Version address, `<artifactId>~<version>`, for `artifacts.url`. Unique within a chat." }),
	artifactId: Type.String({ minLength: 1 }),
	version: Type.Integer({ minimum: 1 }),
	at: Type.String({ description: "Where it stands in this chat: when it was saved, or when its job finished. ISO time." }),
	savedAt: Type.String({ description: "ISO time." }),
	title: Type.String({ minLength: 1, description: "Its title, else that of an earlier version, else its file name." }),
	sentence: Type.Union([Type.String(), Type.Null()], { description: "What it is about, plain text of at most 200 characters." }),
	headings: Type.Array(Type.String(), { description: "Up to three section headings, plain text, to show when there is no picture." }),
	name: Type.String({ minLength: 1, description: "File name." }),
	kind: ArtifactKindSchema,
	mimeType: Type.String(),
	size: Type.Integer({ minimum: 0, description: "Bytes." }),
	durationSeconds: Type.Union([Type.Number({ minimum: 0 }), Type.Null()]),
	picture: Type.Union([
		Type.Object({ width: Type.Integer({ minimum: 1 }), height: Type.Integer({ minimum: 1 }) }),
		Type.Null(),
	], { description: "Size of a page's `preview=large`. Null when there is none: a page that could not be drawn, or a file that is not a page." }),
	workerId: Type.Union([Type.String(), Type.Null()], { description: "The worker that saved it. Null when a chat's own coordinator did." }),
	taskId: Type.Union([Type.String(), Type.Null()], { description: "The task that made this version." }),
	taskTitle: Type.Union([Type.String(), Type.Null()]),
	group: Type.String({ minLength: 1, description: "Pages with the same group and no message between them share one card." }),
	latestVersion: Type.Integer({ minimum: 1, description: "Greater than `version` when a newer one exists." }),
	pinned: Type.Boolean({ description: "Whether the artifact is pinned in its project." }),
	job: Type.Union([
		Type.Object({ threadId: Type.String({ minLength: 1 }), title: Type.String() }),
		Type.Null(),
	], { description: "The finished background job that brought it to this chat." }),
});
export type ChatPage = Static<typeof ChatPageSchema>;

/** The answer also subscribes the connection to `artifacts.chatPages.changed` for this chat. */
export const ArtifactsChatPagesRequestSchema = Type.Object({
	type: Type.Literal("artifacts.chatPages"),
	id: RequestIdSchema,
	projectId: ProjectIdSchema,
	threadId: Type.String({ minLength: 1 }),
	since: Type.Optional(Type.String({ description: "Only pages at or after this ISO time, usually the oldest loaded row." })),
	before: Type.Optional(Type.String({ description: "Only pages before this ISO time: an earlier `since`, or `nextBefore`." })),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200, description: "Default 50. Pages of the same instant are never split, so a few more can come." })),
});
export type ArtifactsChatPagesRequest = Static<typeof ArtifactsChatPagesRequestSchema>;

export const ArtifactsChatPagesResponseSchema = Type.Object({
	type: Type.Literal("artifacts.chatPages"),
	id: RequestIdSchema,
	pages: Type.Array(ChatPageSchema, { description: "Newest first." }),
	nextBefore: Type.Union([Type.String(), Type.Null()], { description: "Pass as `before`, with the same `since`, for the rest; null when this was all." }),
});
export type ArtifactsChatPagesResponse = Static<typeof ArtifactsChatPagesResponseSchema>;

/** Rows of one chat that are new or different, and the IDs of rows that are gone. Only for chats this connection asked for. */
export const ArtifactsChatPagesChangedEventSchema = Type.Object({
	type: Type.Literal("artifacts.chatPages.changed"),
	projectId: ProjectIdSchema,
	threadId: Type.String({ minLength: 1 }),
	pages: Type.Array(ChatPageSchema),
	removed: Type.Array(Type.String(), { description: "`ChatPage.id` of pages that were deleted, pruned or held back." }),
});
export type ArtifactsChatPagesChangedEvent = Static<typeof ArtifactsChatPagesChangedEventSchema>;
