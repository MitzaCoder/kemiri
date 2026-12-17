import { afterEach, expect, test } from "bun:test";
import { createModels } from "@earendil-works/pi-ai";
import { opencodeGoProvider } from "@earendil-works/pi-ai/providers/opencode-go";
import { catalogDriftWarning, compareModelCatalogs, OPENCODE_GO_CATALOG_URL, type ModelCatalogDriftOptions } from "../src/model-catalog-drift.ts";
import { modelDisplayName } from "../src/models.ts";
import { resolveAgentModel } from "../src/model-selection.ts";
import { createSetup, TestClient, type TestSetup } from "./support.ts";

const DEEPSEEK_ID = "deepseek-v4.1-flash";
const BUNDLED_NAME = "DeepSeek V4.1 Flash 1017";
const DISPLAY_NAME = "DeepSeek V4.1 Flash 1214";
const NEWER_NAME = "DeepSeek V4.1 Flash 1215";

// Keep pi-ai's bundled models, but never discover a real API key from the test runner's environment.
const unconfiguredGoProvider = () => ({ ...opencodeGoProvider(), auth: {} });
// The same provider with a key, as after signing in to OpenCode Go. Nothing is resolved or sent with it.
const configuredGoProvider = () => ({ ...opencodeGoProvider(), auth: { apiKey: { name: "Fixture key", resolve: async () => ({ auth: {} }) } } });

async function catalogClient(setup: TestSetup, supportsDrift = true) {
	const client = await TestClient.open(setup.server);
	afterEach(() => client.close());
	expect(await client.request({ type: "hello", protocolVersion: 1, client: { name: "fixture",
		features: supportsDrift ? ["in-app-alerts", "model-catalog-drift"] : ["in-app-alerts"],
	} })).toMatchObject({ type: "hello" });
	return client;
}

async function recentAlerts(client: TestClient) {
	const response = await client.request({ type: "notifications.recent", after: 0 });
	if (response.type !== "notifications.recent") throw new Error(JSON.stringify(response));
	return response.events.flatMap(event => event.type === "alert" && event.alert.kind === "model_catalog_drift" ? [event.alert] : []);
}

function manualCatalogTimer() {
	let armed: { run: () => void; delay: number } | undefined;
	let rescheduled: (() => void) | undefined;
	const schedule: NonNullable<ModelCatalogDriftOptions["schedule"]> = (run, delay) => {
		const timer = { run, delay };
		armed = timer;
		rescheduled?.();
		return () => { if (armed === timer) armed = undefined; };
	};
	return {
		schedule,
		get delay() { return armed?.delay; },
		async run() {
			if (!armed) throw new Error("catalog timer isn't armed");
			const { run } = armed;
			armed = undefined;
			await new Promise<void>(resolve => { rescheduled = resolve; run(); });
			rescheduled = undefined;
		},
	};
}

const chatModel = (id: string, name: string) => ({ id, name, type: "chat" });

test("models.list corrects only the bundled name and never masks a newer pi-ai name", async () => {
	const provider = unconfiguredGoProvider();
	const nativeModel = provider.getModels().find(model => model.id === DEEPSEEK_ID)!;
	const setup = await createSetup({ configureModels: models => models.setProvider(provider) });
	const client = await catalogClient(setup);
	const catalog = await client.request({ type: "models.list" });
	if (catalog.type !== "models.list") throw new Error(JSON.stringify(catalog));
	expect(catalog.models.find(model => model.provider === provider.id && model.modelId === DEEPSEEK_ID)).toMatchObject({
		name: DISPLAY_NAME, contextWindow: nativeModel.contextWindow, maxTokens: nativeModel.maxTokens, api: nativeModel.api,
	});
	expect(setup.server.manager.models.getModel(provider.id, DEEPSEEK_ID)).toEqual(nativeModel);
	expect(modelDisplayName("other-provider", { id: DEEPSEEK_ID, name: BUNDLED_NAME })).toBe(BUNDLED_NAME);
	expect(modelDisplayName(provider.id, { id: DEEPSEEK_ID, name: DISPLAY_NAME })).toBe(DISPLAY_NAME);
	expect(modelDisplayName(provider.id, { id: DEEPSEEK_ID, name: NEWER_NAME })).toBe(NEWER_NAME);
});

test("agents can select the same DeepSeek name shown in the picker", async () => {
	const models = createModels();
	const provider = { ...opencodeGoProvider(), auth: { apiKey: { name: "Fixture key", resolve: async () => ({ auth: {} }) } } };
	const model = { provider: provider.id, modelId: DEEPSEEK_ID };
	models.setProvider(provider);
	expect(await resolveAgentModel(models, DISPLAY_NAME, "worker")).toEqual({ ok: true, model });
	const oldName = await resolveAgentModel(models, BUNDLED_NAME, "worker");
	if (oldName.ok) throw new Error("The replaced display name must not select a model");
	expect(oldName.message).toContain(`${provider.id}/${DEEPSEEK_ID} — ${DISPLAY_NAME}`);
	models.setProvider({ ...provider, getModels: () => provider.getModels().map(row => row.id === DEEPSEEK_ID ? { ...row, name: NEWER_NAME } : row) });
	expect(await resolveAgentModel(models, NEWER_NAME, "worker")).toEqual({ ok: true, model });
});

test("catalog comparison reports renamed, added and dropped chat IDs in stable order", () => {
	const publicNames = new Map([["same", "Same"], ["renamed", "New"], ["added", "Added"]]);
	const kemiri = new Map([["renamed", "Old"], ["same", "Same"], ["dropped", "Dropped"]]);
	expect(compareModelCatalogs(publicNames, kemiri)).toEqual([
		{ id: "added", upstream: "Added", kemiri: null },
		{ id: "dropped", upstream: null, kemiri: "Dropped" },
		{ id: "renamed", upstream: "New", kemiri: "Old" },
	]);
	expect(compareModelCatalogs(publicNames, new Map([...publicNames].reverse()))).toEqual([]);
});

test("the check asks opencode.ai only while an OpenCode Go credential is configured", async () => {
	const requested: string[] = [];
	const answer = (async (url: string) => { requested.push(url); return Response.json({ data: [chatModel("x", "X")] }); }) as unknown as typeof fetch;
	let signIn = () => {};
	const timer = manualCatalogTimer();
	const setup = await createSetup({ configureModels: models => { models.setProvider(unconfiguredGoProvider()); signIn = () => models.setProvider(configuredGoProvider()); }, modelCatalogDrift: { schedule: timer.schedule, fetch: answer } });
	await timer.run();
	expect(requested).toEqual([]);
	// Signing in later is picked up by the next daily check, without a restart.
	signIn();
	await timer.run();
	expect(requested).toEqual([OPENCODE_GO_CATALOG_URL]);
	expect(timer.delay).toBe(86_400_000);
	await setup.server.stop();
});

test("the check stays off with KEMIRI_MODEL_CATALOG_CHECK=off even with a credential", async () => {
	const timer = manualCatalogTimer();
	const previous = process.env.KEMIRI_MODEL_CATALOG_CHECK;
	process.env.KEMIRI_MODEL_CATALOG_CHECK = "off";
	try {
		const setup = await createSetup({ configureModels: models => models.setProvider(configuredGoProvider()), modelCatalogDrift: { schedule: timer.schedule } });
		expect(timer.delay).toBeUndefined();
		await setup.server.stop();
	} finally {
		if (previous === undefined) delete process.env.KEMIRI_MODEL_CATALOG_CHECK; else process.env.KEMIRI_MODEL_CATALOG_CHECK = previous;
	}
});

test("the delayed and daily check posts one alert per difference set, including across restart", async () => {
	const provider = configuredGoProvider();
	const timer = manualCatalogTimer();
	const log: string[] = [];
	const requested: { url: string; options?: RequestInit }[] = [];
	const aligned = provider.getModels().map(model => chatModel(model.id, modelDisplayName(provider.id, model)));
	let fakeResponse = () => Response.json({ data: [...aligned, { id: "embedding", type: "embedding" }] });
	const setup = await createSetup({
		configureModels: models => models.setProvider(provider),
		modelCatalogDrift: { schedule: timer.schedule, fetch: (async (url: string, options?: RequestInit) => {
			requested.push({ url, ...(options ? { options } : {}) });
			return fakeResponse();
		}) as typeof fetch },
		log: line => log.push(line),
	});
	let client = await catalogClient(setup);
	const legacy = await catalogClient(setup, false);
	const catalog = await client.request({ type: "models.list" });
	expect(catalog).toMatchObject({ type: "models.list", providers: expect.arrayContaining([expect.objectContaining({ id: provider.id, configured: true })]) });
	expect(timer.delay).toBe(15_000);
	expect(requested).toHaveLength(0);
	await timer.run();
	expect(timer.delay).toBe(86_400_000);
	expect(requested[0]).toMatchObject({ url: OPENCODE_GO_CATALOG_URL, options: { signal: expect.any(AbortSignal) } });
	expect(requested[0]?.options?.headers).toBeUndefined();
	expect(await recentAlerts(client)).toEqual([]);

	const renamed = (name: string) => aligned.map(model => model.id === DEEPSEEK_ID ? chatModel(model.id, name) : model);
	fakeResponse = () => Response.json({ data: renamed(NEWER_NAME) });
	await timer.run();
	const alert = await client.waitFor(message => message.type === "notifications.alert" && message.alert.kind === "model_catalog_drift");
	expect(alert).toMatchObject({ alert: { level: "important", body: expect.stringContaining("1 difference"),
		modelChanges: [{ heading: "Renamed on Go", models: [`${DISPLAY_NAME} → ${NEWER_NAME} (${DEEPSEEK_ID})`] }] } });

	fakeResponse = () => Response.json({ data: renamed(NEWER_NAME).reverse() });
	await timer.run();
	expect(await recentAlerts(client)).toHaveLength(1);
	expect(await recentAlerts(legacy)).toEqual([]);
	expect(legacy.messages.some(message => message.type === "notifications.alert" && message.alert.kind === "model_catalog_drift")).toBe(false);
	await setup.restart();
	client = await catalogClient(setup);
	expect(timer.delay).toBe(15_000);
	await timer.run();
	expect(await recentAlerts(client)).toHaveLength(1);

	fakeResponse = () => { throw new Error("synthetic network failure"); };
	await timer.run();
	fakeResponse = () => new Response(null, { status: 503 });
	await timer.run();
	fakeResponse = () => Response.json({ data: [] });
	await timer.run();
	expect(log.filter(line => line.startsWith("OpenCode Go catalog check:"))).toEqual([
		"OpenCode Go catalog check: synthetic network failure",
		"OpenCode Go catalog check: HTTP 503",
		"OpenCode Go catalog check: catalog has no chat models",
	]);
	expect(await recentAlerts(client)).toHaveLength(1);

	fakeResponse = () => Response.json({ data: renamed("DeepSeek V4.1 Flash 1216") });
	await timer.run();
	await setup.server.notifications.flush();
	expect(await recentAlerts(client)).toHaveLength(2);
	await setup.server.stop();
	expect(timer.delay).toBeUndefined();
});

test("the full report groups all differences by impact, outside the short alert preview", () => {
	const report = catalogDriftWarning(compareModelCatalogs(
		new Map([["a", "Atlas"], ["b", "Breeze"], ["c", "Cove"]]),
		new Map([["c", "Cove Preview"], ["d", "Delta"]]),
	));
	expect(report?.body).toStartWith("4 differences");
	expect(report?.modelChanges).toEqual([
		{ heading: "No longer listed by Go", models: ["Delta (d)"], impact: expect.stringContaining("switch") },
		{ heading: "New on Go", models: ["Atlas (a)", "Breeze (b)"], impact: expect.stringContaining("limits and prices") },
		{ heading: "Renamed on Go", models: ["Cove Preview → Cove (c)"], impact: expect.stringContaining("ID is unchanged") },
	]);
});
