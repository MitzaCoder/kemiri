import { expect, test } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import type { WorkerSummary } from "@kemiri/protocol";
import { createSetup, TestClient } from "./support.ts";
import { WorkersDoc, type WorkerRecord } from "../src/workers.ts";

test("opening a project pushes its complete worker list once, not once per chat", async () => {
	const setup = await createSetup();
	const first = await TestClient.open(setup.server);
	await first.hello();
	const added = await first.request({ type: "projects.add", path: setup.projectDir });
	if (added.type !== "projects.add") throw new Error("Project was not added");
	const projectId = added.project.id;
	const { runtime } = await setup.server.manager.open(projectId);
	for (const title of ["One", "Two", "Three"]) await runtime.threads.create({ title, model: { provider: "faux", modelId: "faux-1" }, area: `${title} area` }, `create-${title}`);
	const places = runtime.coordinators.places();
	expect(places).toHaveLength(4);
	await runtime.harness.commit(async tx => {
		for (const { threadId, conversationId } of places) {
			const doc = await tx.doc(WorkersDoc, conversationId as ConversationId);
			const at = "2026-01-01T00:00:00.000Z";
			doc.workers[`w-${threadId}`] = {
				id: `w-${threadId}`, title: threadId, status: "idle", model: { provider: "faux", modelId: "faux-1" }, thinkingLevel: "off", isolation: "shared", workspacePath: null,
				conversationId: conversationId as number, taskId: null, spawnedByCallId: "call", createdAt: at, updatedAt: at, lastReport: null, failure: null,
			} as unknown as WorkerRecord;
		}
	}, BACKGROUND_CONTEXT);
	first.close();
	await setup.restart();

	const pushes: WorkerSummary[][] = [];
	const client = await TestClient.open(setup.server);
	await client.hello();
	const list = await client.request({ type: "workers.list", projectId });
	if (list.type !== "workers.list") throw new Error(JSON.stringify(list));
	expect(list.workers).toHaveLength(4);
	// A later change still arrives; everything received before it belongs to the opening.
	const reopened = (await setup.server.manager.open(projectId)).runtime;
	await reopened.harness.commit(async tx => {
		(await tx.doc(WorkersDoc, places[0]!.conversationId as ConversationId)).workers["w-main"]!.title = "changed";
	}, BACKGROUND_CONTEXT);
	const all = () => client.messages.filter(message => message.type === "workers.state");
	const until = Date.now() + 5_000;
	while (!all().some(message => message.type === "workers.state" && message.workers.some(worker => worker.title === "changed"))) {
		if (Date.now() > until) throw new Error("The change was not pushed");
		await Bun.sleep(5);
	}
	for (const message of all()) if (message.type === "workers.state") pushes.push(message.workers);
	expect(pushes.map(workers => workers.length)).toEqual([4, 4]);
	client.close();
});
