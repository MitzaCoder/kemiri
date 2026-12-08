import { type Static, Type } from "typebox";
import { ProjectIdSchema, RequestIdSchema } from "./common.ts";
import { BoardTaskStateKindSchema } from "./board-task-state.ts";
import { PathMatchRangeSchema } from "./filesystem.ts";

export const MAX_FILE_PATH_BYTES = 4096;
export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_FILE_LIST_ENTRIES = 1000;
export const MAX_FILE_SEARCH_RESULTS = 50;
export const CODE_SOURCE_DISTANCE_CAP = 1000;

export const CodeRootSchema = Type.Union([
	Type.Object({ kind: Type.Literal("project") }),
	Type.Object({ kind: Type.Literal("worker"), workerId: Type.String({ minLength: 1 }) }),
	Type.Object({ kind: Type.Literal("thread"), threadId: Type.String({ minLength: 1 }) }),
	Type.Object({ kind: Type.Literal("workspace"), workspaceId: Type.String({ minLength: 1, maxLength: 401 }) }),
	Type.Object({ kind: Type.Literal("revision"), commit: Type.String({ pattern: "^(?:[a-f0-9]{40}|[a-f0-9]{64})$" }) }),
]);
export type CodeRoot = Static<typeof CodeRootSchema>;

const pathSchema = Type.String({ maxLength: MAX_FILE_PATH_BYTES });
const fileHash = Type.String({ pattern: "^[a-f0-9]{64}$" });
const fileMetadata = { size: Type.Integer({ minimum: 0 }), modifiedAt: Type.String({ description: "ISO 8601 modification time." }) };
export const FileListEntrySchema = Type.Object({
	name: Type.String({ minLength: 1 }),
	kind: Type.Union([Type.Literal("file"), Type.Literal("dir"), Type.Literal("link")]),
	...fileMetadata,
});
export type FileListEntry = Static<typeof FileListEntrySchema>;

const requestFields = { id: RequestIdSchema, projectId: ProjectIdSchema, root: CodeRootSchema };
export const FilesListRequestSchema = Type.Object({
	type: Type.Literal("files.list"), ...requestFields, path: pathSchema, showHidden: Type.Optional(Type.Boolean()),
});
export const FilesSearchRequestSchema = Type.Object({
	type: Type.Literal("files.search"), ...requestFields, query: Type.String({ maxLength: 256 }),
});
export const MAX_FILE_FIND_RECENT = 50;
export const FilesFindRequestSchema = Type.Object({
	type: Type.Literal("files.find"), ...requestFields, query: Type.String({ maxLength: 256 }),
	showHidden: Type.Optional(Type.Boolean()),
	suffixPath: Type.Optional(pathSchema), // Exact trailing segments for a missing code link.
	recentPaths: Type.Optional(Type.Array(pathSchema, { maxItems: MAX_FILE_FIND_RECENT, description: "Recently opened paths, newest first, in this source." })),
});
export type FilesFindRequest = Static<typeof FilesFindRequestSchema>;
export const FileFindEntrySchema = Type.Object({
	path: pathSchema,
	kind: Type.Union([Type.Literal("file"), Type.Literal("dir")]),
	ranges: Type.Array(PathMatchRangeSchema, { description: "Half-open UTF-16 offsets into the relative path." }),
});
export type FileFindEntry = Static<typeof FileFindEntrySchema>;
export const FilesFindResponseSchema = Type.Object({
	type: Type.Literal("files.find"), id: RequestIdSchema,
	entries: Type.Array(FileFindEntrySchema, { maxItems: MAX_FILE_SEARCH_RESULTS }),
	indexedCount: Type.Integer({ minimum: 0 }),
	matchCount: Type.Integer({ minimum: 0 }),
	truncated: Type.Boolean({ description: "The inventory or returned results were cut at their limit." }),
	cancelled: Type.Boolean({ description: "Superseded by another search on the connection." }),
	suffixMatch: Type.Optional(Type.Literal(true)), // Confirms the server understood suffixPath.
});
export type FilesFindResponse = Static<typeof FilesFindResponseSchema>;
export const FilesReadRequestSchema = Type.Object({
	type: Type.Literal("files.read"), ...requestFields, path: pathSchema, reveal: Type.Optional(Type.Boolean()),
});
export type FilesListRequest = Static<typeof FilesListRequestSchema>;
export type FilesSearchRequest = Static<typeof FilesSearchRequestSchema>;
export type FilesReadRequest = Static<typeof FilesReadRequestSchema>;

/** Only the project's own checkout can be written. Do not accept a root selector or extra fields. */
export const FilesWriteRequestSchema = Type.Object({
	type: Type.Literal("files.write"), id: RequestIdSchema, projectId: ProjectIdSchema,
	path: Type.String({ minLength: 1, maxLength: MAX_FILE_PATH_BYTES }), text: Type.String({ maxLength: MAX_FILE_BYTES }), baseHash: fileHash,
}, { additionalProperties: false });
export type FilesWriteRequest = Static<typeof FilesWriteRequestSchema>;

export const FilesListResponseSchema = Type.Object({
	type: Type.Literal("files.list"), id: RequestIdSchema, entries: Type.Array(FileListEntrySchema, { maxItems: MAX_FILE_LIST_ENTRIES }),
	truncated: Type.Boolean(),
});
export const FilesSearchResponseSchema = Type.Object({
	type: Type.Literal("files.search"), id: RequestIdSchema, paths: Type.Array(pathSchema, { maxItems: MAX_FILE_SEARCH_RESULTS }),
});
export const FilesReadResponseSchema = Type.Object({
	type: Type.Literal("files.read"), id: RequestIdSchema, ...fileMetadata,
	text: Type.Optional(Type.String()), hash: Type.Optional(fileHash),
	binary: Type.Optional(Type.Literal(true)), mimeType: Type.Optional(Type.String()),
	tooLarge: Type.Optional(Type.Literal(true)), sensitive: Type.Optional(Type.Literal(true)),
});
export type FilesListResponse = Static<typeof FilesListResponseSchema>;
export type FilesSearchResponse = Static<typeof FilesSearchResponseSchema>;
export type FilesReadResponse = Static<typeof FilesReadResponseSchema>;

const writeResponseFields = { type: Type.Literal("files.write"), id: RequestIdSchema };
export const FilesWriteResponseSchema = Type.Union([
	Type.Object({ ...writeResponseFields, status: Type.Literal("saved"), ...fileMetadata, hash: fileHash }),
	Type.Object({ ...writeResponseFields, status: Type.Literal("conflict"), current: Type.Object({ text: Type.String(), hash: fileHash }) }),
]);
export type FilesWriteResponse = Static<typeof FilesWriteResponseSchema>;
// Keep the discriminated payload when stripping the wire envelope.
type WithoutEnvelope<T> = T extends unknown ? Omit<T, "type" | "id"> : never;
export type FileWriteResult = WithoutEnvelope<FilesWriteResponse>;

/** Source IDs are server-owned workspace identifiers, never client-supplied absolute paths. */
export const CodeSourceSchema = Type.Object({
 root: CodeRootSchema, label: Type.String(),
 group: Type.Union([Type.Literal("project"), Type.Literal("working"), Type.Literal("finished"), Type.Literal("background"), Type.Literal("branch"), Type.Literal("leftover")]),
 taskId: Type.Optional(Type.String()), workerId: Type.Optional(Type.String()), threadId: Type.Optional(Type.String()),
 step: Type.Optional(Type.String()), commit: Type.Optional(Type.String()),
 ahead: Type.Optional(Type.Integer({ minimum: 0 })), behind: Type.Optional(Type.Integer({ minimum: 0 })),
 // Older clients continue to receive exact raw ahead/behind counts above.
 distance: Type.Optional(Type.Object({
  ahead: Type.Integer({ minimum: 0, maximum: CODE_SOURCE_DISTANCE_CAP }), behind: Type.Integer({ minimum: 0, maximum: CODE_SOURCE_DISTANCE_CAP }),
  aheadCapped: Type.Boolean(), behindCapped: Type.Boolean(),
 })),
 uncommitted: Type.Optional(Type.Integer({ minimum: 0 })), readAt: Type.Optional(Type.String()),
 taskState: Type.Optional(BoardTaskStateKindSchema),
 landedOnMain: Type.Optional(Type.Boolean({ description: "Committed work is represented on the configured integration ref, independent of uncommitted edits." })),
 lastUsedAt: Type.Optional(Type.String({ description: "ISO 8601; newest observed worker activity, commit or working-copy change." })),
});
export type CodeSource = Static<typeof CodeSourceSchema>;
const sourceRequest = { id: RequestIdSchema, projectId: ProjectIdSchema };
export const CodeSourcesListRequestSchema = Type.Object({ type: Type.Literal("code.sources.list"), ...sourceRequest });
export const CodeSourcesListResponseSchema = Type.Object({ type: Type.Literal("code.sources.list"), id: RequestIdSchema,
 sources: Type.Array(CodeSourceSchema, { maxItems: 512 }), integration: Type.Optional(CodeRootSchema), truncated: Type.Boolean() });
export const CodeSourcesResolveRequestSchema = Type.Object({ type: Type.Literal("code.sources.resolve"), ...sourceRequest, revision: Type.String({ minLength: 1, maxLength: 256 }) });
export const CodeSourcesResolveResponseSchema = Type.Object({ type: Type.Literal("code.sources.resolve"), id: RequestIdSchema, source: CodeSourceSchema });
export const CodeSourcesChangedRequestSchema = Type.Object({ type: Type.Literal("code.sources.changed"), ...sourceRequest, root: CodeRootSchema });
export const CodeSourcesChangedResponseSchema = Type.Object({ type: Type.Literal("code.sources.changed"), id: RequestIdSchema,
 paths: Type.Array(pathSchema, { maxItems: 20000 }), truncated: Type.Boolean(), integration: Type.Optional(CodeRootSchema) });
export type CodeSourcesListRequest = Static<typeof CodeSourcesListRequestSchema>;
export type CodeSourcesResolveRequest = Static<typeof CodeSourcesResolveRequestSchema>;
export type CodeSourcesChangedRequest = Static<typeof CodeSourcesChangedRequestSchema>;
export type CodeSourcesListResponse = Static<typeof CodeSourcesListResponseSchema>;
export type CodeSourcesResolveResponse = Static<typeof CodeSourcesResolveResponseSchema>;
export type CodeSourcesChangedResponse = Static<typeof CodeSourcesChangedResponseSchema>;
