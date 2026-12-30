/**
 * Deleting a whole project (feature `project-delete`): a read-only preview, a request that starts ten seconds of Undo on
 * every connected device, and one event that says where the deletion stands. The project's own code folder always stays.
 */
import { type Static, Type } from "typebox";
import { ProjectIdSchema, RequestIdSchema } from "./common.ts";

/** The project ID under which usage figures keep the costs and times of every deleted project. Show it as "Deleted projects". */
export const DELETED_PROJECTS_ID = "deleted-projects";

const count = Type.Integer({ minimum: 0 });

/** What is still only in one workspace Kemiri made for the project. */
export const ProjectDeletionWorkspaceSchema = Type.Object({
	kind: Type.Union([Type.Literal("coordinator"), Type.Literal("job"), Type.Literal("worker")]),
	label: Type.String({ description: "The chat's or worker's title, or the folder's name when the project's store cannot be read." }),
	path: Type.String(),
	state: Type.Union([
		Type.Literal("clean"), Type.Literal("unlanded"), Type.Literal("uncommitted"), Type.Literal("local-files"), Type.Literal("unchecked"),
	], { description: "clean: everything is on the integration branch. unlanded: only commits, which stay in the repository. uncommitted: edited files that would be lost. local-files: only files git ignores, or a plain folder's files, would be lost. unchecked: it could not be checked in time, so treat it as holding work." }),
	uncommittedFiles: Type.Optional(count),
	unlandedCommits: Type.Optional(count),
});
export type ProjectDeletionWorkspace = Static<typeof ProjectDeletionWorkspaceSchema>;

export const ProjectsDeletePreviewRequestSchema = Type.Object({
	type: Type.Literal("projects.deletePreview"), id: RequestIdSchema, projectId: ProjectIdSchema,
});
export type ProjectsDeletePreviewRequest = Static<typeof ProjectsDeletePreviewRequestSchema>;

export const ProjectsDeletePreviewResponseSchema = Type.Object({
	type: Type.Literal("projects.deletePreview"), id: RequestIdSchema, projectId: ProjectIdSchema, name: Type.String(),
	blocked: Type.Optional(Type.String({ description: "Why this project cannot be deleted now, in a sentence to show. Absent when it can." })),
	storeReadable: Type.Boolean({ description: "False when the project's store cannot be opened. Counts that come from it are then zero and mean \"not known\". Deleting still works." }),
	erased: Type.Object({
		coordinators: Type.Integer({ minimum: 0, description: "Chats of coordinators, General included." }),
		jobs: count, workers: count, messages: count,
		requests: Type.Integer({ minimum: 0, description: "Tasks without a parent." }),
		parts: count, openTasks: count, answers: count, questions: count,
		artifacts: count, artifactVersions: count, memoryNotes: count, schedules: count, drafts: count,
		savedChanges: Type.Integer({ minimum: 0, description: "Folders kept in private saved changes after an earlier coordinator deletion." }),
		bytes: count, files: count,
		sizePartial: Type.Boolean({ description: "Measuring stopped at its time limit, so the size and file count are a lower bound." }),
	}),
	running: Type.Object({ coordinators: count, jobs: count, workers: count, apps: count, terminals: count, browserTabs: count }),
	workspaces: Type.Array(ProjectDeletionWorkspaceSchema),
	kept: Type.Object({
		codeFolder: Type.String(),
		codeFolderExists: Type.Boolean(),
		sameFolderProjects: Type.Array(Type.String(), { description: "Names of other projects whose code folder is this one, contains it or lies inside it." }),
		globalNotes: Type.Integer({ minimum: 0, description: "Shared memory notes this project wrote. They stay without its name as their writer." }),
	}),
});
export type ProjectsDeletePreviewResponse = Static<typeof ProjectsDeletePreviewResponseSchema>;

const target = { projectId: ProjectIdSchema, operationId: RequestIdSchema };
export const ProjectsDeleteRequestSchema = Type.Object({ type: Type.Literal("projects.delete"), id: RequestIdSchema, ...target });
export type ProjectsDeleteRequest = Static<typeof ProjectsDeleteRequestSchema>;
export const ProjectsUndoDeleteRequestSchema = Type.Object({ type: Type.Literal("projects.undoDelete"), id: RequestIdSchema, ...target });
export type ProjectsUndoDeleteRequest = Static<typeof ProjectsUndoDeleteRequestSchema>;

const state = {
	...target, name: Type.String(),
	deadline: Type.String({ description: "When Undo ends, ISO 8601." }),
	status: Type.Union([
		Type.Literal("pending"), Type.Literal("deleting"), Type.Literal("cancelled"), Type.Literal("deleted"), Type.Literal("failed"),
	], { description: "pending: Undo works until the deadline. deleting: Undo is over, nothing is erased yet. cancelled: undone, nothing changed. deleted: gone for good, drop everything about it. failed: nothing was deleted and the project works as before." }),
	erasing: Type.Optional(Type.Boolean({ description: "With deleted: files are still being erased in the background. A last event with false follows." })),
	problem: Type.Optional(Type.String({ description: "With failed: why. With deleted and erasing: what holds the erase up. Kemiri keeps trying by itself." })),
};
export const ProjectsDeletionEventSchema = Type.Object({ type: Type.Literal("projects.deletion"), ...state });
export type ProjectsDeletionEvent = Static<typeof ProjectsDeletionEventSchema>;
export const ProjectsDeleteResponseSchema = Type.Object({ type: Type.Literal("projects.delete"), id: RequestIdSchema, ...state });
export type ProjectsDeleteResponse = Static<typeof ProjectsDeleteResponseSchema>;
export const ProjectsUndoDeleteResponseSchema = Type.Object({ type: Type.Literal("projects.undoDelete"), id: RequestIdSchema, ...state });
export type ProjectsUndoDeleteResponse = Static<typeof ProjectsUndoDeleteResponseSchema>;
