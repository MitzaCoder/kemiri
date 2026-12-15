/**
 * Code mode: a `codemode` tool that runs model-written JavaScript in a QuickJS sandbox
 * (`@earendil-works/pi-codemode`), calling the conversation's own tools as `await tools.<name>(args)`. Decided with
 * the user: on for the coordinator and every worker alike, always on (no setting), offered alongside the tools
 * themselves rather than replacing them — the model may call a tool directly or write a script.
 *
 * The sandbox is process-wide, not per-project: it only holds a worker-thread pool and the memory limit, and every
 * nested call still runs against the calling conversation's own tools through `api.executeTool()`. One instance is
 * created per `ProjectManager` (so a restart in tests gets a fresh one) and installed into every project's registry.
 *
 * `callers` on the model-only tools (`worker_spawn`, `worker_send`, `worker_stop`, `worker_forget`, `schedule_save`,
 * `schedule_delete`, `schedule_run`) keeps a script from starting or stopping work behind the model's back; the
 * reading tools (`worker_list`, `worker_peek`, `memory_*`, `history`, `schedule_list`) keep the default, so a script
 * may call them. The `codemode` tool itself is `callers: ["model"]` in pi-durable, so a script can never start
 * another script. `models: false` keeps pi-durable's model catalog and model execution APIs out. Kemiri's read-only
 * `model_list` looks up models ready on this backend without exposing credentials or model execution to scripts.
 */
import { CodemodeSandbox, loadQuickJSWasm } from "@earendil-works/pi-codemode";
import { packagedResources } from "./packaged-resources.ts";
import { createCodemodeExtension } from "@earendil-works/pi-durable/codemode";
import type { Agent, Extension, Registry } from "@earendil-works/pi-durable";
import { flagOneCallScriptWrap } from "./codemode-wrap.ts";
import { MCP_ROLES, mcpCodemodeExtensions, mcpRoleExtension } from "./mcp.ts";

/** Generous enough for a script that reads or searches a lot; small enough to bound one runaway process. */
export const DEFAULT_CODEMODE_MEMORY_LIMIT_BYTES = 256 * 1024 * 1024;

const MCP_ROLE_EXTENSION_NAMES = new Set(MCP_ROLES.map(role => mcpRoleExtension(role).name));

/** One sandbox per `ProjectManager`: a worker-thread pool shared by every project it opens, not per-project state. */
export function createCodemodeSandbox(options?: { memoryLimitBytes?: number }): CodemodeSandbox {
	return new CodemodeSandbox({
		memoryLimitBytes: options?.memoryLimitBytes ?? DEFAULT_CODEMODE_MEMORY_LIMIT_BYTES,
		...(packagedResources.quickjsWasm ? { wasm: loadQuickJSWasm(packagedResources.quickjsWasm) } : {}),
		...(packagedResources.codemodeWorker ? { workerUrl: packagedResources.codemodeWorker } : {}),
	});
}

/** The `codemode` extension: installed for the coordinator and every worker, and never removed for either. */
export function createHarnessCodemodeExtension(
	sandbox: CodemodeSandbox,
	options?: {
		registry?: Registry;
		prepareForScript?: (conversationId: number, code: string, signal?: AbortSignal) => Promise<void>;
	},
): Extension {
	const extension = createCodemodeExtension({ sandbox, models: false });
	return {
		...extension,
		sections: extension.sections?.map(section => ({
			...section,
			render: (input, context) => section.render({ ...input, agent: agentWithMcpNamespaces(input.agent) }, context),
		})) ?? [],
		tools: extension.tools?.map(tool => ({
			...tool,
			execute: async (args, api, context) => {
				const code = typeof (args as { code?: unknown })?.code === "string" ? (args as { code: string }).code : undefined;
				if (code !== undefined && options?.prepareForScript !== undefined) {
					await options.prepareForScript(api.conversationId, code, context.abortSignal);
				}
				return tool.execute(args, {
					...api,
					agent: async callContext => agentWithMcpNamespaces(await api.agent(callContext), options?.registry),
				}, context);
			},
		})) ?? [],
		wraps: [...(extension.wraps ?? []), flagOneCallScriptWrap],
	};
}

/** Only discovery sees the per-server extension boundaries. Tool selection and execution still use the role's agent. */
function agentWithMcpNamespaces(agent: Agent, liveRegistry?: Registry): Agent {
	if (liveRegistry === undefined) {
		return { ...agent, extensions: agent.extensions.flatMap(mcpCodemodeExtensions) };
	}
	const snapshot = liveRegistry.snapshot();
	let updated = false;
	const staleToolNames = new Set<string>();
	const freshTools: Agent["callable"][number][] = [];
	const extensions = agent.extensions.map(ext => {
		if (!MCP_ROLE_EXTENSION_NAMES.has(ext.name)) return ext;
		const latest = snapshot.extension(ext.name);
		if (latest === undefined || latest === ext) return ext;
		updated = true;
		for (const tool of ext.tools ?? []) staleToolNames.add(tool.name);
		for (const tool of latest.tools ?? []) freshTools.push(tool);
		return latest;
	});
	const callable = updated
		? [...agent.callable.filter(tool => !staleToolNames.has(tool.name)), ...freshTools]
		: agent.callable;
	return { ...agent, callable, extensions: extensions.flatMap(mcpCodemodeExtensions) };
}
