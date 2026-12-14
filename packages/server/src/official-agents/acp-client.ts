import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { acpElicitation, selectAcpPermissionOption, type AcpElicitationRequest, type AcpOwnerAnswer } from "./acp-interactions.ts";
import type { ThinkingLevel } from "@kemiri/protocol";
import { ACP_THINKING_LEVELS, type OfficialAgentModel } from "./definition.ts";
import type { AcpStdioMcpServer } from "./mcp-bridge-command.ts";

const ACP_VERSION = 1;
const SETUP_TIMEOUT_MS = 30_000;
const CANCEL_TIMEOUT_MS = 10_000;

export type AcpUpdate = Record<string, unknown>;
export type AcpPromptBlock = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export type AcpCloseOptions = { cancelTimeoutMs?: number; exitTimeoutMs?: number };
export class AcpRpcError extends Error {
	constructor(readonly method: string, readonly code: number, message: string) { super(message); }
}
export class AcpProcessError extends Error {}
export class AcpProtocolError extends Error {}

type AcpSession = {
	sessionId?: string;
	models?: { currentModelId?: string; availableModels?: { modelId: string; name: string }[] };
	configOptions?: AcpConfigOption[];
};

type AcpConfigOption = { category?: string; id?: string; configId?: string; name?: string; currentValue?: string; options?: { value?: string; name: string; options?: { value: string; name: string }[] }[] };
const configChoices = (option: AcpConfigOption | undefined) => (option?.options ?? []).flatMap(row => row.options ?? (row.value ? [{ value: row.value, name: row.name }] : []));
const thinkingChoice = (value: string, name: string): ThinkingLevel | undefined => {
 const normalized = [value, name].map(part => part.trim().toLowerCase());
 return ACP_THINKING_LEVELS.find(level => normalized.includes(level) || level === "xhigh" && normalized.includes("extra"));
};

type AcpInitialize = {
	protocolVersion?: number;
	agentInfo?: { version?: string };
	agentCapabilities?: { loadSession?: boolean | object; auth?: { logout?: boolean | object }; promptCapabilities?: { image?: boolean | object } };
	authMethods?: { id: string }[];
};

export class AcpClient {
	readonly #child;
	readonly #pending = new Map<number, { method: string; resolve: (result: unknown) => void; reject: (error: Error) => void }>();
	readonly #exited: Promise<void>;
	#stderrBytes = 0;
	#sequence = 0;
	#failure?: Error;
	#sessionId?: string;
	#loadedConfig?: AcpSession["configOptions"];
	#closing?: Promise<void>;
	#cancelBudgetMs = CANCEL_TIMEOUT_MS;
	#cancelEndsAt = 0;
	#cancelTimer?: ReturnType<typeof setTimeout>;
	#cancelWake?: () => void;
	#prompt?: Promise<unknown>;
	#update?: (update: AcpUpdate) => void;
	#permission?: (kind: string) => void;
	#ask?: AcpOwnerAnswer;
	#imagePrompts = false;
	readonly #children = new Set<string>();

	constructor(command: string, args: readonly string[], cwd: string, env: Record<string, string>, log: (message: string) => void, readonly onFailure?: () => void) {
		this.#child = spawn(command, args, { cwd, env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
		this.#exited = new Promise(resolve => this.#child.once("close", (code, signal) => {
			this.#fail(new AcpProcessError("The agent process died."));
			// Never log bytes from stderr: they can contain arbitrary secrets, paths, and sign-in links.
			if (this.#stderrBytes && !this.#closing) log(`ACP process exited (${signal ?? code ?? "unknown"}); stderr redacted (${this.#stderrBytes} bytes, capped).`);
			resolve();
		}));
		this.#child.on("exit", () => this.#fail(new AcpProcessError("The agent process died.")));
		this.#child.on("error", () => this.#fail(new AcpProcessError("Could not start the agent process.")));
		this.#child.stdin.on("error", () => this.#fail(new AcpProcessError("The agent process closed stdin.")));
		this.#child.stderr.on("data", (chunk: Buffer) => { this.#stderrBytes = Math.min(4096, this.#stderrBytes + chunk.length); });
		// Bound an unterminated frame as well as complete JSON-RPC frames.
		let frameBytes = 0;
		this.#child.stdout.on("data", (chunk: Buffer) => {
			let start = 0;
			while (start < chunk.length) {
				const newline = chunk.indexOf(10, start);
				frameBytes += (newline < 0 ? chunk.length : newline) - start;
				if (frameBytes > 16 * 1024 * 1024) {
					this.#fail(new AcpProtocolError("ACP frame exceeds its size limit."));
					void this.close();
					break;
				}
				if (newline < 0) break;
				frameBytes = 0;
				start = newline + 1;
			}
		});
		const lines = createInterface({ input: this.#child.stdout, crlfDelay: Infinity });
		lines.on("line", line => {
			if (this.#failure || !line.trim()) return;
			try { this.#receive(JSON.parse(line)); }
			catch { this.#fail(new AcpProtocolError("The agent sent an invalid ACP message.")); void this.close(); }
		});
	}

	get alive(): boolean { return !this.#failure && !this.#closing; }
	get exited(): Promise<void> { return this.#exited; }
	get supportsImages(): boolean { return this.#imagePrompts; }

	async #initialize(): Promise<AcpInitialize> {
		const initialized = await this.#request<AcpInitialize>("initialize", { protocolVersion: ACP_VERSION, clientCapabilities: { elicitation: { form: {} }, subagents: {} }, clientInfo: { name: "kemiri", version: "1" } });
		if (initialized?.protocolVersion !== ACP_VERSION) throw new AcpProtocolError("The agent did not negotiate a supported ACP version.");
		this.#imagePrompts = Boolean(initialized.agentCapabilities?.promptCapabilities?.image);
		return initialized;
	}

	async logout(methodId: string): Promise<void> {
		const initialized = await this.#initialize();
		if (!initialized.agentCapabilities?.auth?.logout) throw new AcpProtocolError("The agent did not advertise logout.");
		await this.#request("logout", { methodId });
	}

	async open(cwd: string, previousId: string | undefined, authMethod?: string, mcpServers: AcpStdioMcpServer[] = []): Promise<{ sessionId: string; session: AcpSession; version?: string }> {
		const initialized = await this.#initialize();
		if (previousId && !initialized.agentCapabilities?.loadSession) throw new AcpProtocolError("The agent cannot reload its saved ACP session.");
		this.#sessionId = previousId;
		const setup = () => previousId
			? this.#request<AcpSession>("session/load", { sessionId: previousId, cwd, mcpServers })
			: this.#request<AcpSession>("session/new", { cwd, mcpServers });
		let session: AcpSession;
		try { session = await setup(); }
		catch (error) {
			if (!authMethod || !(error instanceof AcpRpcError) || error.code !== -32000 || !initialized.authMethods?.some(method => method.id === authMethod)) throw error;
			await this.#request("authenticate", { methodId: authMethod });
			session = await setup();
		}
		const sessionId = previousId ?? session?.sessionId;
		if (!sessionId || typeof sessionId !== "string") throw new AcpProtocolError("The agent did not return an ACP session ID.");
		this.#sessionId = sessionId;
		return { sessionId, session: { ...session, configOptions: session?.configOptions ?? this.#loadedConfig }, version: initialized.agentInfo?.version };
	}

	/** Select the model first, then read its separate, potentially changed thinking option. */
 async selectModel(session: AcpSession, modelId: string, thinkingLevel: ThinkingLevel | null, publish: (models: OfficialAgentModel[]) => void): Promise<void> {
  let configOptions = session.configOptions ?? [];
  const config = configOptions.find(option => option.category === "model");
  const offered = config ? configChoices(config).map(option => ({ id: option.value, name: option.name }))
   : (session.models?.availableModels ?? []).map(model => ({ id: model.modelId, name: model.name }));
  const catalog = offered.map(model => ({ ...model, image: this.#imagePrompts }));
  const publishCatalog = (levels?: ThinkingLevel[]) => publish(catalog.map(model => model.id === modelId && levels ? { ...model, thinkingLevels: levels } : model));
  if (!offered.some(model => model.id === modelId)) {
   if (offered.length) publishCatalog();
   throw new AcpProtocolError("The requested model is not offered by this agent session. Check the model list and account access.");
  }
  if (config && config.currentValue !== modelId) {
   const response = await this.#request<AcpSession>("session/set_config_option", { sessionId: this.#sessionId, configId: config.id ?? config.configId, value: modelId });
   configOptions = response?.configOptions ?? this.#loadedConfig ?? configOptions;
  } else if (!config && session.models?.currentModelId !== modelId) {
   await this.#request("session/set_model", { sessionId: this.#sessionId, modelId });
  }
  const thinking = configOptions.find(option => option.category === "thought_level" || option.name?.toLowerCase() === "thinking level");
  const choices = configChoices(thinking).flatMap(option => {
   const level = thinkingChoice(option.value, option.name);
   return level ? [{ ...option, level }] : [];
  });
  publishCatalog(choices.map(option => option.level));
  // Off was the previous worker default; the native model's default remains selected.
  if (!thinkingLevel || thinkingLevel === "off") return;
  const requested = thinkingLevel === "minimal" ? "low" : thinkingLevel;
  const choice = choices.find(option => option.level === requested);
  if (!thinking || !choice) throw new AcpProtocolError("The requested thinking level is not offered by this model.");
  if (thinking.currentValue !== choice.value) await this.#request("session/set_config_option", { sessionId: this.#sessionId, configId: thinking.id ?? thinking.configId, value: choice.value });
 }

	async prompt(content: string | AcpPromptBlock[], update: (update: AcpUpdate) => void, permission: (kind: string) => void, ask?: AcpOwnerAnswer): Promise<{ stopReason?: string; usage?: unknown }> {
		if (!this.alive) throw this.#failure ?? new AcpProcessError("The agent process is closing.");
		const blocks: AcpPromptBlock[] = typeof content === "string" ? [{ type: "text", text: content }] : content;
		if (!this.#imagePrompts && blocks.some(block => block.type === "image")) throw new AcpProtocolError("This agent does not accept image prompts.");
		this.#update = update;
		this.#permission = permission;
		this.#ask = ask;
		// Deliberately untimed (0): a worker turn may run long builds/tests or wait on owner elicitation;
		// cancellation, child exit, shutdown deadlines and idle close bound its lifetime externally.
		const prompt = this.#request<{ stopReason?: string; usage?: unknown }>("session/prompt", { sessionId: this.#sessionId, prompt: blocks }, 0);
		this.#prompt = prompt;
		try { return await prompt; }
		finally { this.#prompt = this.#update = this.#permission = this.#ask = undefined; }
	}

	close(options?: AcpCloseOptions): Promise<void> {
		const cancelTimeoutMs = Math.max(0, options?.cancelTimeoutMs ?? CANCEL_TIMEOUT_MS);
		const exitTimeoutMs = Math.max(0, options?.exitTimeoutMs ?? 1_000);
		if (this.#closing) {
			this.#cancelBudgetMs = Math.min(this.#cancelBudgetMs, cancelTimeoutMs);
			this.#shortenCancelWait(this.#cancelBudgetMs);
			return this.#closing;
		}
		this.#cancelBudgetMs = cancelTimeoutMs;
		// Publish closing before sending cancel so subsequent permission requests are cancelled.
		return this.#closing = Promise.resolve().then(async () => {
			if (this.#prompt && !this.#failure && this.#cancelBudgetMs > 0) {
				this.#send({ method: "session/cancel", params: { sessionId: this.#sessionId } });
				await this.#waitCancel(this.#prompt, this.#cancelBudgetMs);
			}
			this.#killGroup();
			this.#fail(new AcpProcessError("The agent process was closed."));
			if (exitTimeoutMs > 0) await this.#within(this.#exited, exitTimeoutMs);
		});
	}

	/** Synchronously SIGKILL the detached process group; safe during shutdown timeouts or an in-flight close(). */
	killNow(): void {
		this.#cancelBudgetMs = 0;
		clearTimeout(this.#cancelTimer);
		this.#cancelTimer = undefined;
		this.#cancelEndsAt = 0;
		const wake = this.#cancelWake;
		this.#cancelWake = undefined;
		wake?.();
		this.#killGroup();
		this.#fail(new AcpProcessError("The agent process was closed."));
	}

	async forceKill(exitTimeoutMs = 500): Promise<void> {
		this.killNow();
		if (exitTimeoutMs > 0) await this.#within(this.#exited, exitTimeoutMs);
	}

	#shortenCancelWait(ms: number): void {
		if (!this.#cancelWake) return;
		const nextEnd = Date.now() + ms;
		if (nextEnd >= this.#cancelEndsAt) return;
		this.#cancelEndsAt = nextEnd;
		clearTimeout(this.#cancelTimer);
		if (ms <= 0) {
			const wake = this.#cancelWake;
			this.#cancelWake = undefined;
			this.#cancelTimer = undefined;
			wake();
			return;
		}
		this.#cancelTimer = setTimeout(() => {
			const wake = this.#cancelWake;
			this.#cancelWake = undefined;
			this.#cancelTimer = undefined;
			wake?.();
		}, ms);
	}

	async #waitCancel(promise: Promise<unknown>, ms: number): Promise<void> {
		this.#cancelEndsAt = Date.now() + ms;
		try {
			await Promise.race([
				promise.catch(() => undefined),
				new Promise<void>(resolve => {
					this.#cancelWake = resolve;
					this.#cancelTimer = setTimeout(() => {
						this.#cancelWake = undefined;
						this.#cancelTimer = undefined;
						resolve();
					}, ms);
				}),
			]);
		} finally {
			clearTimeout(this.#cancelTimer);
			this.#cancelTimer = undefined;
			this.#cancelWake = undefined;
			this.#cancelEndsAt = 0;
		}
	}

	async #within(promise: Promise<unknown>, ms: number): Promise<void> {
		let timeout: ReturnType<typeof setTimeout> | undefined;
		try { await Promise.race([promise.catch(() => undefined), new Promise(resolve => { timeout = setTimeout(resolve, ms); })]); }
		finally { clearTimeout(timeout); }
	}

	#killGroup(): void {
		if (!this.#child.pid) return;
		try { process.kill(-this.#child.pid, "SIGKILL"); }
		catch { this.#child.kill("SIGKILL"); }
	}

	#fail(error: Error): void {
		if (!this.#failure) this.onFailure?.();
		this.#failure ??= error;
		for (const pending of this.#pending.values()) pending.reject(this.#failure);
		this.#pending.clear();
	}

	#send(frame: object): void {
		if (this.#child.stdin.destroyed || !this.#child.stdin.writable) return;
		this.#child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...frame })}\n`);
	}

	async #request<T>(method: string, params: object, timeoutMs = SETUP_TIMEOUT_MS): Promise<T> {
		if (this.#failure) throw this.#failure;
		const id = ++this.#sequence;
		let timeout: ReturnType<typeof setTimeout> | undefined;
		try {
			return await new Promise<unknown>((resolve, reject) => {
				this.#pending.set(id, { method, resolve, reject });
				if (timeoutMs) timeout = setTimeout(() => reject(new AcpProtocolError(`The agent timed out during ${method}.`)), timeoutMs);
				this.#send({ id, method, params });
			}) as T;
		} finally { clearTimeout(timeout); this.#pending.delete(id); }
	}

	#receive(frame: { jsonrpc?: string; method?: string; id?: number | string; params?: { sessionId?: string; update?: AcpUpdate } & { options?: unknown } & AcpElicitationRequest; error?: { code: number; message: string }; result?: unknown }): void {
		if (frame.jsonrpc !== "2.0") throw new Error("Invalid JSON-RPC version");
		const session = frame.params?.sessionId;
		const child = session !== undefined && this.#children.has(session);
		const belongs = session !== undefined && (session === this.#sessionId || child);
		if (frame.method === "session/update" && frame.id === undefined) {
			if (!this.#closing && belongs && frame.params?.update) {
				const update = frame.params.update;
				if (!child && update.sessionUpdate === "config_option_update" && Array.isArray(update.configOptions)) this.#loadedConfig = update.configOptions;
				if (update.sessionUpdate === "subagent_update" && typeof update.sessionId === "string" && update.sessionId !== this.#sessionId && !this.#children.has(update.sessionId) && this.#children.size < 256) this.#children.add(update.sessionId);
				// Child messages and usage are not the parent's report or bill. Forward only activity.
				if (child && update.sessionUpdate !== "subagent_update" && update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") return;
				this.#update?.(child ? { ...update, _kemiriChildSession: session } : update);
			}
		} else if (frame.method && frame.id !== undefined) {
			const id = frame.id;
			const params = frame.params ?? {};
			const activePrompt = this.#prompt;
			const canRespond = !this.#closing && activePrompt !== undefined && belongs;
			if (frame.method === "session/request_permission") {
				const selected = canRespond ? selectAcpPermissionOption(params.options) : undefined;
				this.#send({ id, result: { outcome: selected ? { outcome: "selected", optionId: selected.optionId } : { outcome: "cancelled" } } });
				this.#permission?.(selected?.kind ?? "cancelled");
				return;
			}
			if (frame.method === "elicitation/create" && params.mode === "form") {
				const ask = canRespond ? this.#ask : undefined;
				void (async () => {
					const result = ask ? await acpElicitation(params, ask, child).catch(() => ({ action: "cancel" })) : { action: "cancel" };
					if (!this.#failure) this.#send({ id, result: this.#closing || this.#prompt !== activePrompt ? { action: "cancel" } : result });
				})();
				return;
			}
			this.#send({ id, error: { code: frame.method === "elicitation/create" ? -32602 : -32601, message: "Method or mode not supported by this client" } });
		} else if (typeof frame.id === "number") {
			const pending = this.#pending.get(frame.id);
			if (!pending) return;
			if (frame.error && Number.isInteger(frame.error.code) && typeof frame.error.message === "string") pending.reject(new AcpRpcError(pending.method, frame.error.code, frame.error.message.slice(0, 4096)));
			else if ("result" in frame) pending.resolve(frame.result);
			else throw new Error("Missing JSON-RPC result");
		}
	}
}
