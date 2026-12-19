import { expect, test } from "bun:test";
import { createModels } from "@earendil-works/pi-ai";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { LocalModelServers } from "../src/local-models.ts";
import { describeModels } from "../src/models.ts";
import { hasCatalogPrice } from "../src/request-billing.ts";

test("refreshes local chat models without loading them and overlays only pi settings for listed IDs", async () => {
	const home = await mkdtemp(join(tmpdir(), "local-models-"));
	const requests: string[] = [];
	let data = [{ id: "chat" }, { id: "tts-small" }, { id: "voice", capabilities: { chat: false } }, { id: "prompt-upsampler" }];
	using server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
		requests.push(request.method + " " + new URL(request.url).pathname);
		return Response.json({ data });
	} });
	try {
		const baseUrl = `${server.url}v1`;
		const registry = createModels();
		const servers = new LocalModelServers(registry, home, home);
		await servers.refresh({ address: server.url.href, remove: false });
		const model = registry.getModels().find(m => m.baseUrl === baseUrl)!;
		expect(registry.getModels(model.provider).map(m => m.id)).toEqual(["chat"]);
		expect(hasCatalogPrice(model)).toBe(true);
		expect(model.cost.input).toBe(0);
		await servers.refresh({ address: baseUrl, remove: true });
		expect(registry.getModels(model.provider)).toEqual([]);
		await Bun.write(join(home, ".pi/agent/models.json"), JSON.stringify({ providers: { custom: {
			api: "openai-completions", baseUrl, models: [{ id: "chat", contextWindow: 65536, reasoning: true, samplingParams: { top_k: 15 } }, { id: "gone" }],
		} } }));
		data.push({ id: "new" });
		await servers.refresh();
		expect(registry.getModel(model.provider, "chat")).toMatchObject({ contextWindow: 65536, reasoning: true, samplingParams: { top_k: 15 } });
		const catalog = await describeModels(registry);
		expect(catalog.models.filter(m => m.provider === model.provider && m.configured).map(m => m.modelId)).toEqual(["chat", "new"]);
		expect(requests).toEqual(["GET /v1/models", "GET /v1/models"]);
	} finally { await rm(home, { recursive: true, force: true }); }
});
