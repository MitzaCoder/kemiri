import { expect, test } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { openBoard, saveTask } from "../src/board.ts";
import { resolveAgentModel } from "../src/model-selection.ts";
import { OFFICIAL_AGENT_API } from "../src/official-agents/definition.ts";
import { createSetup, entryText, TestClient, ViewClient } from "./support.ts";

const neon = { provider: "antigravity", modelId: "gemini-4-neon" };
const fixture = { provider: "fixture", modelId: "sample-4-neon" };

function modelCatalog() {
	const models = createModels();
	const antigravity = fauxProvider({ provider: neon.provider, models: [
		{ id: neon.modelId, name: "Gemini 4 Neon" }, { id: "gemini-1.4-flash", name: "Gemini 1.4 Flash" },
	] }).provider;
	models.setProvider({ ...antigravity, name: "Google Antigravity (official agent)",
		getModels: () => antigravity.getModels().map(model => ({ ...model, api: OFFICIAL_AGENT_API })),
	});
	models.setProvider(fauxProvider({ provider: "other", models: [{ id: "other-4", name: "Other 4" }] }).provider);
	return models;
}

test("resolves word order, provider aliases, wrong or absent providers, redundant prefixes and display names", async () => {
	const models = modelCatalog();
	for (const name of [
		{ provider: neon.provider, modelId: "gemini-neon-4" },
		{ provider: "other", modelId: "gemini-4-neon" },
		{ provider: "google-antigravity", modelId: "gemini-neon-4" },
		{ provider: "antigravity", modelId: "antigravity/gemini-neon-4" },
		{ modelId: "gemini-neon-4" },
		"google-antigravity/gemini-neon-4",
		"Gemini 4 Neon",
	]) {
		expect(await resolveAgentModel(models, name, "worker")).toEqual({ ok: true, model: neon });
	}
	expect(await resolveAgentModel(models, "Google Antigravity/Gemini Neon 4 High", "worker"))
		.toEqual({ ok: true, model: neon, thinkingLevel: "high" });
	expect(await resolveAgentModel(models, "Gemini 4 Neon", "thread"))
		.toMatchObject({ ok: false, message: expect.stringContaining("only in worker conversations") });
});

test("an ambiguous display name never selects by provider order or sign-in status", async () => {
	const models = modelCatalog();
	const duplicate = fauxProvider({ provider: "mirror", models: [{ id: "mirror-neon", name: "Gemini 4 Neon" }] }).provider;
	models.setProvider({ ...duplicate, auth: { apiKey: { name: "Key", resolve: async () => undefined } } });
	const selection = await resolveAgentModel(models, "Gemini 4 Neon", "worker");
	if (selection.ok) throw new Error("An ambiguous name must not resolve");
	expect(selection.message).toContain("Ambiguous model");
	expect(selection.message).toContain("antigravity/gemini-4-neon — Gemini 4 Neon");
	expect(selection.message).toContain("mirror/mirror-neon — Gemini 4 Neon (not signed in)");
	expect(await resolveAgentModel(models, "antigravity/gemini-4-neon", "worker")).toEqual({ ok: true, model: neon });
	expect(await resolveAgentModel(models, "mirror/mirror-neon", "worker"))
		.toMatchObject({ ok: false, message: expect.stringContaining("mirror is not signed in") });
});

test("a near but unknown name lists real candidates without guessing the edition or version", async () => {
	const models = modelCatalog();
	const selection = await resolveAgentModel(models, "Gemini 4 Neo", "worker");
	if (selection.ok) throw new Error("A misspelled name must not resolve");
	expect(selection.message).toContain('Unknown model "Gemini 4 Neo"');
	expect(selection.message.split("\n")[2]).toContain("antigravity/gemini-4-neon — Gemini 4 Neon");
	expect(await resolveAgentModel(models, "Gemini 4.1 Flash", "worker")).toMatchObject({ ok: false });
});

test("model tools use canonical refs in results, state, and off-list checks", async () => {
	const inference = fauxProvider({ provider: fixture.provider, models: [{ id: fixture.modelId, name: "Sample 4 Neon" }] });
	inference.setResponses([fauxAssistantMessage("Worker done."), fauxAssistantMessage("Thread done.")]);
	let signedIn = true;
	const setup = await createSetup({ configureModels: models => models.setProvider({ ...inference.provider,
		auth: { apiKey: { name: "Fixture key", resolve: async () => signedIn ? { auth: {} } : undefined } },
	}) });
	const client = await TestClient.open(setup.server);
	try {
		await client.hello();
		const added = await client.request({ type: "projects.add", path: setup.projectDir });
		if (added.type !== "projects.add") throw new Error(JSON.stringify(added));
		const projectId = added.project.id;
		const defaultModel = { provider: "faux", modelId: "faux-1" };
		await client.request({ type: "projects.configure", projectId, coordinatorModel: defaultModel, workerModels: [defaultModel] });
		const { runtime } = await setup.server.manager.open(projectId);
		const task = await runtime.harness.commit(async tx => {
			const board = await openBoard(tx, runtime.conversation.id);
			return saveTask(board, { task: { title: "Sample report", description: "", acceptance: null, status: "todo", blockedBy: [], blockedReason: null, writeScopes: [] }, author: "coordinator", now: new Date().toISOString() }).after;
		}, BACKGROUND_CONTEXT);
		const scenarios = [
			{ call: fauxToolCall("model_list", { query: "Neon sample", use: "thread" }), result: "fixture/sample-4-neon — Sample 4 Neon" },
			{ call: fauxToolCall("worker_spawn", { id: "sample", task: "Write a sample note.", taskId: null, model: "wrong/sample-neon-4" }), result: 'Started worker "sample" on fixture/sample-4-neon' },
			{ call: fauxToolCall("thread_start", { title: "Sample job", brief: "Write a sample report.", taskId: task.id, model: { modelId: "Sample 4 Neon" }, onFinish: "record" }), result: 'Started background thread "sample-job" on fixture/sample-4-neon' },
			{ call: fauxToolCall("coordinator_start", { title: "Samples", area: "Sample reports", model: { provider: "fixture", modelId: "sample-neon-4" } }), result: "Coordinator Samples (samples) is ready on fixture/sample-4-neon" },
			{ call: fauxToolCall("schedule_save", { title: "Read samples", brief: "Read a sample note.", kind: "thread", spec: { kind: "daily", time: "03:15" }, enabled: false, model: "Sample 4 Neon" }), result: "background thread: fixture/sample-4-neon" },
		];
		setup.faux.setResponses(Array.from({ length: 30 }, () => request => {
			const last = request.messages.at(-1);
			const scenario = scenarios.find(({ call }) => last?.role === "user" && last.content === `Try ${call.name}`);
			return scenario ? fauxAssistantMessage([{ ...scenario.call, id: crypto.randomUUID() }], { stopReason: "toolUse" }) : fauxAssistantMessage("Done with model selection.");
		}));
		const view = new ViewClient(client);
		await view.start(projectId);
		// Resolve loose names before testing membership. None of the three tools can use
		// an alias or the outside-model exception to pin the second model.
		await client.request({ type: "projects.configure", projectId, workerModels: [defaultModel, fixture] });
		let refused = 0;
		for (const { call } of scenarios.filter(({ call }) => ["worker_spawn", "thread_start", "schedule_save"].includes(call.name))) {
			await client.request({ type: "conversation.submit", projectId, requestId: `blocked-${call.name}`, content: `Try ${call.name}` });
			refused++;
			await view.waitForView(value => value.entries.filter(entry => entry.kind === "pi.tool-result" && entryText(entry).includes("fallbacks in order")).length === refused);
		}
		expect(inference.state.callCount).toBe(0);
		expect(await runtime.schedules.list()).toHaveLength(0);
		await client.request({ type: "projects.configure", projectId, workerModels: [defaultModel] });
		for (const { call, result } of scenarios) {
			await client.request({ type: "conversation.submit", projectId, requestId: call.name, content: `Try ${call.name}` });
			const text = (await view.waitForView(value => value.entries.some(entry => entry.kind === "pi.tool-result" && entryText(entry).includes(result))))
				.entries.map(entryText).find(text => text.includes(result));
			if (call.name === "worker_spawn" || call.name === "thread_start") {
				expect(text).toContain("This model is not one of the project's worker models (faux/faux-1).");
			}
		}
		expect(await runtime.threads.record("samples")).toMatchObject({ model: fixture });
		const schedules = await runtime.schedules.list();
		expect(schedules).toMatchObject([{ model: fixture, kind: "thread" }]);
		signedIn = false;
		const run = await runtime.schedules.runNow(schedules[0]!.id);
		expect(run.outcome).toBe("failed");
		expect(run.message).toContain("fixture is not signed in");
	} finally {
		client.close();
	}
}, 40_000);
