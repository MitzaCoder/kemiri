import type { AgentCodeLinkSource } from "../agent-code-links.ts";
import { TOUR_SAVE_GUIDANCE } from "../code-tours.ts";
import { createHash } from "node:crypto";
import { appPublishReceipt, type AgentApps, type AppAgent } from "../agent-apps.ts";
import { APP_LIST_TOOL, APP_PUBLISH_TOOL, APP_START_TOOL, APP_STOP_TOOL, APP_UNPUBLISH_TOOL, appStartDescription, appStartParameters, appStartReceipt, appStopDescription, appStopReceipt, appListDescription, appListParameters, appPublishDescription, appPublishParameters, appToolText, appUnpublishDescription, appUnpublishParameters, type ActiveApps } from "../app-tools.ts";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId, Harness, Tx } from "@earendil-works/pi-durable";
import type { Tool } from "@earendil-works/pi-mcp";
import type { JsonObject } from "@earendil-works/pi-ai";
import { validateToolArguments } from "@earendil-works/pi-ai/utils/validation";
import { realpath } from "node:fs/promises";
import { Type, type Static } from "typebox";
import { Check } from "typebox/value";
import { ARTIFACT_CONTINUATION_GUIDANCE, ARTIFACT_SAVE_TOOL, ARTIFACT_TAG_GUIDANCE, artifactSaveFields, artifactSaveTags } from "../artifact-tools.ts";
import type { ArtifactStore } from "../artifacts.ts";
import { errorMessage } from "../errors.ts";
import { workerTaskProgress, workerTaskProgressTool } from "../worker-task-progress.ts";
import { captureBridgeArtifactRoot, isInsideBridgeRoot, openBridgeArtifactSource } from "./bridge-artifact-source.ts";
import type { OfficialAgentMcpScope } from "./mcp-bridge.ts";
import { bridgeToolError } from "./mcp-bridge-command.ts";

const artifactParameters = Type.Object(artifactSaveFields, { additionalProperties: false });
const artifactSave: Tool = {
	name: ARTIFACT_SAVE_TOOL,
	description: "Keep selected files as artifacts. Give exactly one of path or paths (1–50 files). Paths must resolve inside your workspace or proof folder. " +
		"The backend assigns your task automatically, or keeps the artifact in your conversation if you have no task. " +
		"Same filename and scope saves a new version. Failures are per file. " + ARTIFACT_CONTINUATION_GUIDANCE + " " + ARTIFACT_TAG_GUIDANCE + " " + TOUR_SAVE_GUIDANCE,
	inputSchema: { ...artifactParameters },
};
/** No public request IDs enter the scope; they all come from the durable worker record at launch. */
export async function officialAgentWorkerTools(options: {
	projectId: string;
	workerId: string;
	threadId: string;
	taskId: string | null;
	taskLive: boolean;
	cwd: string;
	codeLinkSource: AgentCodeLinkSource;
	managedWorkspace: boolean;
	proofDirectory?: string | undefined;
	harness: Harness;
	mainId: ConversationId;
	artifacts: ArtifactStore;
	apps?: { registry: AgentApps; active: ActiveApps };
	conversationId?: number;
	isCurrent(tx?: Tx): Promise<boolean>;
	currentTaskId?(tx?: Tx): Promise<string | null>;
	onSavedProof?(path: string): Promise<void>;
}): Promise<OfficialAgentMcpScope> {
	const { cwd, proofDirectory, harness, mainId, taskLive, projectId, workerId, threadId, artifacts, isCurrent } = options;
	const { name: progressName, description, parameters: progressParameters } = workerTaskProgressTool(taskLive);
	const taskProgress: Tool = { name: progressName, description, inputSchema: { ...progressParameters } };
	const workspace = await captureBridgeArtifactRoot(cwd);
	const roots = [workspace];
	const dataDir = await realpath(artifacts.dataDir);
	const excludedRoot = options.managedWorkspace && workspace.path !== dataDir && isInsideBridgeRoot(dataDir, workspace.path) ? undefined : dataDir;
	if (proofDirectory) {
		const proof = await captureBridgeArtifactRoot(proofDirectory, true).catch(() => undefined);
		if (proof) roots.push(proof);
	}
	const appTools: Tool[] = options.apps ? [
		{ name: APP_START_TOOL, description: appStartDescription, inputSchema: { ...appStartParameters } },
		{ name: APP_STOP_TOOL, description: appStopDescription, inputSchema: { ...appUnpublishParameters } },
		{ name: APP_PUBLISH_TOOL, description: appPublishDescription, inputSchema: { ...appPublishParameters } },
		{ name: APP_UNPUBLISH_TOOL, description: appUnpublishDescription, inputSchema: { ...appUnpublishParameters } },
		{ name: APP_LIST_TOOL, description: appListDescription, inputSchema: { ...appListParameters } },
	] : [];
	return {
		isCurrent,
		tools: [taskProgress, artifactSave, ...appTools],
		async call(name, args, key, signal) {
			const taskId = options.currentTaskId ? await options.currentTaskId() : options.taskId;
			if (name === taskProgress.name) {
				if (!taskId) return bridgeToolError("No board task is assigned. Include progress in the final report.");
				const unknown = Object.keys(args ?? {}).find(key => !Object.hasOwn(progressParameters.properties, key));
				if (unknown !== undefined) return bridgeToolError(`task_progress has no field "${unknown}".`);
				let update: Static<typeof progressParameters>;
				// The same reading as for native tools: it names the field to repair.
				try { update = validateToolArguments({ name: progressName, description, parameters: progressParameters }, { type: "toolCall", id: key, name: progressName, arguments: args as JsonObject }); }
				catch (error) { return bridgeToolError(errorMessage(error)); }
				const result = await workerTaskProgress(update, {
					harness, mainId, context: BACKGROUND_CONTEXT, scope: { taskId, workerId, threadId }, taskLive, key, assignedTaskOnly: true, artifactScope: { store: artifacts, projectId }, codeLinkSource: options.codeLinkSource,
					commit: change => harness.commit(async tx => {
						if (!await isCurrent(tx) || signal.aborted) throw new Error("This worker's bridge is no longer active.");
						if (options.currentTaskId && await options.currentTaskId(tx) !== taskId) throw new Error("The task changed. Read task_progress and retry.");
						return change(tx);
					}, BACKGROUND_CONTEXT),
				});
				return { content: result.output, ...("isError" in result ? { isError: true } : {}) };
			}
			if (options.apps && options.conversationId !== undefined && appTools.some(tool => tool.name === name)) {
				const { registry, active } = options.apps;
				const agent: AppAgent = { publisher: { id: workerId, kind: "worker", threadId, conversationId: options.conversationId }, taskId: taskId ?? undefined };
				try {
					if (signal.aborted || !await isCurrent()) return bridgeToolError("This worker's bridge is no longer active.");
					if (name === APP_PUBLISH_TOOL && Check(appPublishParameters, args)) {
						const appId = createHash("sha256").update(key).digest("hex");
						const app = await registry.publish(projectId, args, agent, async () => {
							const check = await active(true);
							return !signal.aborted && await isCurrent() ? check : () => false;
						}, appId);
						return { content: appToolText(appPublishReceipt(app)).output };
					}
					if (name === APP_START_TOOL && Check(appStartParameters, args)) {
						const hash = createHash("sha256").update(key).digest("hex");
						const appId = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
						const app = await registry.startManaged(projectId, { ...args, cwd: args.cwd ?? cwd }, agent, async () => {
							const check = await active(true);
							return !signal.aborted && await isCurrent() ? check : () => false;
						}, appId);
						return { content: appToolText(appStartReceipt(app, registry.logPath(appId))).output };
					}
					if (name === APP_STOP_TOOL && Check(appUnpublishParameters, args)) {
						return { content: appToolText(appStopReceipt(await registry.stopApp(projectId, args.appId, agent.publisher))).output };
					}
					if (name === APP_UNPUBLISH_TOOL && Check(appUnpublishParameters, args)) {
						await registry.unpublish(projectId, args.appId, agent.publisher);
						return { content: appToolText({ appId: args.appId, state: "unpublished", warning: "The process was not stopped." }).output };
					}
					if (name === APP_LIST_TOOL && Check(appListParameters, args)) return { content: appToolText(await registry.list(projectId)).output };
					return bridgeToolError(`Invalid ${name} arguments.`);
				} catch (error) { return bridgeToolError(errorMessage(error)); }
			}
			if (name !== artifactSave.name) return bridgeToolError("This tool is not available to this worker.");
			if (!Check(artifactParameters, args)) return bridgeToolError("Invalid artifact_save arguments. The backend assigns the task automatically.");
			const input = args as Static<typeof artifactParameters>;
			if ((input.path === undefined) === (input.paths === undefined)) return bridgeToolError("Give exactly one of path or paths (1–50 files).");
			const paths = input.paths ?? [input.path!];
			if (input.artifactId !== undefined && paths.length !== 1) return bridgeToolError("artifactId requires exactly one file.");
			const messages: string[] = [];
			let failed = false;
			for (const path of paths) {
				if (signal.aborted || !await isCurrent()) return bridgeToolError("This worker's bridge is no longer active.");
				let source: Awaited<ReturnType<typeof openBridgeArtifactSource>> | undefined;
				try {
					source = await openBridgeArtifactSource(cwd, roots, path, excludedRoot);
					const artifact = await artifacts.save({ projectId, threadId, workerId, taskId, signal,
						sourcePath: source.path, sourceFd: source.fd,
						...(paths.length === 1 && input.title !== undefined ? { title: input.title } : {}),
						...(input.note === undefined ? {} : { note: input.note }),
						...artifactSaveTags(input, source.path),
						...(input.showInChat === undefined ? {} : { showInChat: input.showInChat }),
						...(input.artifactId === undefined ? {} : { continueArtifactId: input.artifactId }),
					});
					await options.onSavedProof?.(source.path).catch(() => undefined);
					messages.push(`${JSON.stringify(path)}: Saved artifact ${artifact.id}~${artifact.version ?? 1}: ${artifact.name}.`);
				} catch (error) {
					failed = true;
					messages.push(`${JSON.stringify(path)}: Saving the artifact failed: ${errorMessage(error)}`);
				} finally { source?.close(); }
			}
			return { content: [{ type: "text", text: messages.join("\n") }], ...(failed ? { isError: true } : {}) };
		},
	};
}
