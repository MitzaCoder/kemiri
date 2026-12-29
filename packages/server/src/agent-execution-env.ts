import type { Context } from "@earendil-works/chord/context";
import type { ShellExecOptions, ShellOutputInfo } from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import type { CredentialStore } from "@earendil-works/pi-ai";
import { open, rm } from "node:fs/promises";
import { childEnvironment, isolatedSearchEnvironment } from "./child-environment.ts";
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
	credentials?: CredentialStore;
	/** Who runs the command; resolved asynchronously when it needs a worker lookup. */
	agent?: CommandAgentSource;
	/** Lower CPU priority for this command and its children. Default: the `KEMIRI_COMMAND_PRIORITY` switch. */
	lowerPriority?: boolean;
};

/** Overwrite every `secret` in the file with a mask of the same length, so a large file needs no copy. */
export async function maskSecretInFile(path: string, secret: string, chunkBytes = 1024 * 1024): Promise<void> {
	const needle = Buffer.from(secret);
	const mask = Buffer.from("[redacted]".slice(0, needle.length).padEnd(needle.length, "*"));
	const file = await open(path, "r+");
	try {
		// Chunks overlap by one byte less than the secret, so one split between two is still found.
		const buffer = Buffer.alloc(chunkBytes + needle.length - 1);
		for (let offset = 0; ; offset += chunkBytes) {
			const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
			const chunk = buffer.subarray(0, bytesRead);
			for (let at = chunk.indexOf(needle); at !== -1; at = chunk.indexOf(needle, at + needle.length)) {
				await file.write(mask, 0, mask.length, offset + at);
			}
			if (bytesRead < buffer.length) return;
		}
	} finally { await file.close(); }
}

/** Shared by coordinators, workers, threads and schedules, including nested codemode tool calls. */
export class AgentExecutionEnv extends NodeExecutionEnv {
	readonly #credentials: CredentialStore | undefined;
	readonly #meter: CommandMeter | undefined;
	readonly #agent: CommandAgentSource | undefined;
	readonly #lowerPriority: boolean;
	readonly #shellPath: string | undefined;

	constructor(options: AgentExecutionEnvOptions) {
		super(options);
		this.#credentials = options.credentials;
		this.#meter = options.meter;
		this.#agent = options.agent;
		this.#lowerPriority = options.lowerPriority ?? resolveLowerCommandPriority();
		this.#shellPath = options.shellPath;
	}

	override async exec(command: string | readonly string[], options: ShellExecOptions | undefined, context: Context) {
		const kind = typeof command === "string" ? "shell" : "argv";
		const handle = this.#meter?.begin({
			kind,
			reportsOutput: options?.onOutput !== undefined,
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
			const env = childEnvironment({ ...(options?.inheritEnv === false ? {} : process.env), ...options?.env });
			if (this.#credentials && options?.inheritEnv !== false) Object.assign(env, await isolatedSearchEnvironment(env, this.#credentials));
			const key = env.BRAVE_SEARCH_API_KEY;
			const onOutput = options?.onOutput;
			const output: ShellExecOptions["onOutput"] = onOutput && ((text, ctx, info) => {
				handle?.output();
				onOutput(text, ctx, info);
			});
			// A diagnostic can split a printed environment value across two callbacks.
			let pending = "";
			let pendingStream: ShellOutputInfo["stream"] = "stdout";
			let printedKey = output === undefined;
			const redact: ShellExecOptions["onOutput"] = (text, ctx, info) => {
				const joined = pending + text;
				const filtered = joined.replaceAll(key, "[redacted]");
				if (filtered !== joined) printedKey = true;
				pending = "";
				for (let size = Math.min(filtered.length, key.length - 1); size > 0; size--) {
					if (filtered.endsWith(key.slice(0, size))) {
						pending = filtered.slice(-size);
						pendingStream = info.stream;
						break;
					}
				}
				output!(filtered.slice(0, filtered.length - pending.length), ctx, info);
			};
			result = await super.exec(wrapped, {
				...options,
				...(output ? { onOutput: key ? redact : output } : {}),
				env,
				inheritEnv: false,
			}, context);
			if (pending) output?.(pending, context, { stream: pendingStream });
			// The full output's file is written below `onOutput`, and pi gives its text to scripts.
			const spilled = result.ok ? result.value : result.error;
			if (key && printedKey && spilled.spillPath !== undefined) {
				const path = spilled.spillPath;
				try {
					await maskSecretInFile(path, key);
				} catch {
					// Without the file, a script gets the filtered end of the output that the model sees.
					delete spilled.spillPath;
					await rm(path, { force: true }).catch(() => undefined);
				}
			}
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
