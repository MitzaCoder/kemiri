import type { Context } from "@earendil-works/chord/context";
import type { ShellExecOptions, ShellOutputInfo } from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { childEnvironment } from "./child-environment.ts";
import {
	type CommandAgentSource,
	type CommandMeter,
	receiptLine,
	resolveLowerCommandPriority,
	wrapCommand,
} from "./command-meter.ts";

export type AgentExecutionEnvOptions = ConstructorParameters<typeof NodeExecutionEnv>[0] & {
	/** The server's command meter. Absent in unit tests that only exercise command environments. */
	meter?: CommandMeter;
	/** Who runs the command; resolved asynchronously when it needs a worker lookup. */
	agent?: CommandAgentSource;
	/** Lower CPU priority for this command and its children. Default: the `KEMIRI_COMMAND_PRIORITY` switch. */
	lowerPriority?: boolean;
};

/** Shared by coordinators, workers, threads and schedules, including nested codemode tool calls. */
export class AgentExecutionEnv extends NodeExecutionEnv {
	readonly #meter: CommandMeter | undefined;
	readonly #agent: CommandAgentSource | undefined;
	readonly #lowerPriority: boolean;
	readonly #shellPath: string | undefined;

	constructor(options: AgentExecutionEnvOptions) {
		super(options);
		this.#meter = options.meter;
		this.#agent = options.agent;
		this.#lowerPriority = options.lowerPriority ?? resolveLowerCommandPriority();
		this.#shellPath = options.shellPath;
	}

	override async exec(command: string | readonly string[], options: ShellExecOptions | undefined, context: Context) {
		const kind = typeof command === "string" ? "shell" : "argv";
		const handle = this.#meter?.begin({
			kind,
			...(this.#agent === undefined ? {} : { agent: this.#agent }),
		});
		const wrapped = wrapCommand(command, {
			...(handle?.pidFile === undefined ? {} : { pidFile: handle.pidFile }),
			lowerPriority: this.#lowerPriority,
			...(this.#shellPath === undefined ? {} : { shell: this.#shellPath }),
		});
		let result;
		try {
			// shellEnv alone is insufficient: pi merges process.env back in unless inheritEnv is false.
			result = await super.exec(wrapped, {
				...options,
				env: childEnvironment({ ...(options?.inheritEnv === false ? {} : process.env), ...options?.env }),
				inheritEnv: false,
			}, context);
		} catch (error) {
			await handle?.end().catch(() => undefined);
			throw error;
		}
		if (handle === undefined) return result;
		const summary = await handle.end().catch(() => undefined);
		const line = summary === undefined ? undefined : receiptLine(summary, this.#meter?.thresholds);
		if (line !== undefined && options?.onOutput !== undefined) {
			try {
				options.onOutput(`${line}\n`, context, { stream: "stdout" } satisfies ShellOutputInfo);
			} catch {
				// The command finished; a broken output callback must not change its result.
			}
		}
		return result;
	}
}
