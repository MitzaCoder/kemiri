import { createProvider, type Model, type MutableModels } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { childEnvironment } from "./child-environment.ts";
import { ServerError } from "./errors.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";

type ChatModel = Model<"openai-completions">;
type Change = { address: string; remove: boolean };
type PiProvider = { baseUrl: string; api: string; models?: ChatModel[]; compat?: ChatModel["compat"] };
type Entry = { id: string; capabilities?: unknown; type?: string; task?: string; context_length?: number; max_model_len?: number };

function addressOf(input: string): string {
	const url = URL.parse(input.includes("://") ? input : `http://${input}`);
	if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
		throw new ServerError("bad_request", "Enter an HTTP or HTTPS address without credentials or query parameters.");
	}
	if (url.pathname === "/") url.pathname = "/v1";
	return url.href.replace(/\/+$/, "");
}

// A completion probe can evict a running model or load several GB onto a GPU.
function isChat(entry: Entry): boolean {
	if (!entry || typeof entry.id !== "string" || !entry.id.trim()) return false;
	const caps = entry.capabilities;
	if (caps && typeof caps === "object" && "chat" in caps && typeof caps.chat === "boolean") return caps.chat;
	if (Array.isArray(caps) && caps.includes("chat")) return true;
	const nonChat = /(?:^|[^a-z0-9])(embeddings?|embed|rerank(?:er)?|tts|asr|speech|transcrib\w*|transcription|whisper|canary|parakeet|omnivoice|upsampler|diffusion|image-generation|audio)(?:$|[^a-z0-9])/i;
	return ![entry.task, entry.type, entry.id, ...(Array.isArray(caps) ? caps : [])].some(value => typeof value === "string" && nonChat.test(value));
}

function localProvider(address: string, entries: Entry[], pi?: PiProvider) {
	const provider = `local-${createHash("sha256").update(address).digest("hex").slice(0, 20)}`;
	const unique = new Map(entries.filter(isChat).map(entry => [entry.id, entry]));
	const models: ChatModel[] = [...unique.values()].map(entry => {
		const saved = Array.isArray(pi?.models) ? pi.models.find(model => model?.id === entry.id) : undefined;
		const contextWindow = [saved?.contextWindow, entry.context_length, entry.max_model_len].find(n => typeof n === "number" && Number.isSafeInteger(n) && n > 0) ?? 32768;
		return {
			provider, baseUrl: address, api: "openai-completions", id: entry.id, name: saved?.name || entry.id,
			contextWindow, maxTokens: saved?.maxTokens ?? Math.min(8192, Math.floor(contextWindow / 2)),
			input: saved?.input ?? ["text"], reasoning: saved?.reasoning ?? false,
			...(saved?.thinkingLevelMap && { thinkingLevelMap: saved.thinkingLevelMap }),
			...(saved?.samplingParams && { samplingParams: saved.samplingParams }),
			...(saved?.samplingParamsByThinkingLevel && { samplingParamsByThinkingLevel: saved.samplingParamsByThinkingLevel }),
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			compat: { supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: false,
				maxTokensField: "max_tokens", ...pi?.compat, ...saved?.compat },
		};
	});
	return createProvider({ id: provider, name: `Local · ${new URL(address).host}`, models,
		api: { "openai-completions": openAICompletionsApi() },
		// pi-ai requires a key even for anonymous servers. Never forward a cloud key or execute pi config commands.
		auth: { apiKey: { name: "Local", resolve: async () => ({ auth: { apiKey: "local" } }) } },
	});
}

export class LocalModelServers {
	private queue = Promise.resolve();
	private registered = new Set<string>();
	constructor(private registry: MutableModels, private dataDir: string, private home = childEnvironment().HOME) {}

	refresh(change?: Change) {
		const result = this.queue.then(() => this.discover(change));
		this.queue = result.then(() => {}, () => {});
		return result;
	}

	private async discover(change?: Change) {
		const file = join(this.dataDir, "local-model-servers.json");
		const saved = new Set((await readJsonFile(file) ?? []) as string[]);
		const automatic = new Set([11434, 1234, 12434, 8080].map(port => `http://127.0.0.1:${port}/v1`));
		const settings = new Map<string, PiProvider>();
		if (this.home) {
			const config = await readJsonFile(join(this.home, ".pi/agent/models.json")).catch(() => undefined) as { providers?: Record<string, PiProvider> } | undefined;
			for (const pi of Object.values(config?.providers ?? {})) {
				if (pi?.api !== "openai-completions" || typeof pi.baseUrl !== "string") continue;
				try {
					const address = addressOf(pi.baseUrl);
					settings.set(address, pi);
					if (["localhost", "127.0.0.1", "[::1]"].includes(new URL(address).hostname)) automatic.add(address);
				} catch { /* Not a local server address. */ }
			}
		}
		if (change) {
			const address = addressOf(change.address.trim());
			if (change.remove) saved.delete(address);
			else if (!automatic.has(address)) saved.add(address);
			await writeJsonFile(file, [...saved], 0o600);
		}
		const results = await Promise.all([...new Set([...automatic, ...saved])].map(async address => {
			try {
				const response = await fetch(`${address}/models`, { redirect: "error", signal: AbortSignal.timeout(2500) });
				if (!response.ok) throw new Error();
				const { data } = await response.json() as { data: Entry[] };
				return { address, provider: localProvider(address, data, settings.get(address)) };
			} catch { return { address, provider: undefined }; }
		}));
		for (const id of this.registered) this.registry.deleteProvider(id);
		this.registered.clear();
		return results.flatMap(({ address, provider }) => {
			if (provider) {
				this.registry.setProvider(provider);
				this.registered.add(provider.id);
			} else if (!saved.has(address)) return [];
			return [{ address, automatic: !saved.has(address), count: provider?.getModels().length ?? -1 }];
		});
	}
}
