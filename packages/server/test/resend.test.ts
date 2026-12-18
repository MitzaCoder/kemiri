import { expect, test } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { createSetup, TestClient } from "./support.ts";

for (const intervening of [false, true]) {
	test(`Resend keeps one model input ${intervening ? "after another turn" : "at the tail"} and retries a second failure`, async () => {
		const setup = await createSetup();
		const client = await TestClient.open(setup.server);
		try {
			await client.hello();
			const added = await client.request({ type: "projects.add", path: setup.projectDir });
			if (added.type !== "projects.add") throw new Error(JSON.stringify(added));
			const projectId = added.project.id;
			const model = { provider: "faux", modelId: "faux-1" };
			await client.request({ type: "projects.configure", projectId, coordinatorModel: model, workerModels: [model] });
			const { runtime } = await setup.server.manager.open(projectId);
			const conversation = runtime.conversation;
			const content = "Review the menu.";
			const fail = () => fauxAssistantMessage("", { stopReason: "error", errorMessage: "400 invalid request" });
			const inputs: unknown[][] = [];
			const capture = (error: boolean) => (context: { messages: readonly { role: string; content?: unknown }[] }) => {
				inputs.push(context.messages.filter(m => m.role === "user").map(m => m.content));
				return error ? fail() : fauxAssistantMessage("Ready.");
			};
			const answer = intervening ? [fauxAssistantMessage("Done.")] : [];
			setup.faux.setResponses([fail(), ...answer, capture(true), ...answer, capture(false), capture(false)]);
			async function submit(requestId: string, text = content) {
				const result = await client.request({ type: "conversation.submit", projectId, requestId, content: text });
				if (result.type !== "conversation.submit") throw new Error(JSON.stringify(result));
				await conversation.waitForIdle(BACKGROUND_CONTEXT);
				return result.submissionId;
			}
			const history = async () => (await conversation.entries({}, 100, undefined, BACKGROUND_CONTEXT)).items;
			await submit("original");
			const source = (await history()).find(entry => entry.kind === "kemiri.owner-chat")!;
			if (intervening) await submit("another", "Check the date.");
			const retry = `resend-entry-${source.id}`;
			const id = await submit(retry);
			expect(await submit(retry)).toBe(id);
			const marker = (await history()).find(entry => entry.kind === "kemiri.owner-resend")!;
			if (intervening) await submit("third", "Check the price.");
			await submit(`resend-entry-${marker.id}`);
			const expected = intervening ? ["Check the date.", content] : [content];
			expect(inputs).toEqual([expected, intervening ? ["Check the date.", "Check the price.", content] : expected]);
			const context = await conversation.context(BACKGROUND_CONTEXT);
			expect(context.messages.filter(m => m.role === "user" && m.content === content)).toHaveLength(1);
			expect((await history()).filter(e => e.kind === "kemiri.owner-resend")).toHaveLength(2);
			// Independently typing the same text is a new request, not a resend.
			await submit("independent");
			expect(inputs.at(-1)?.filter(text => text === content)).toHaveLength(2);
		} finally {
			client.close();
			await setup.cleanup();
		}
	});
}
