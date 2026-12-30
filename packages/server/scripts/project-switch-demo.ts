/** Two synthetic projects with long chats, for comparing project switches. Run from the repository root with Bun. */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createSetup, TestClient } from "../test/support.ts";

const origins = (process.env.DEMO_ORIGINS ?? "http://localhost:5173").split(",");
const setup = await createSetup({ allowedOrigins: origins, terminals: false });
process.on("SIGTERM", async () => { await setup.cleanup(); process.exit(0); });
const client = await TestClient.open(setup.server);
await client.hello();
const model = { provider: "faux", modelId: "faux-1" };
const topics = { "Lumen Bakery": ["sourdough schedule", "lemon buns", "courier route", "price cards"], "Harbour Garden": ["tomato beds", "rain barrels", "seed order", "path lights"] };
for (const [name, subjects] of Object.entries(topics)) {
	const path = join(setup.root, name.toLowerCase().replace(" ", "-"));
	await mkdir(path, { recursive: true });
	const added = await client.request({ type: "projects.add", path });
	if (added.type !== "projects.add") throw new Error(JSON.stringify(added));
	const projectId = added.project.id;
	await client.request({ type: "projects.configure", projectId, name, coordinatorModel: model, workerModels: [model] });
	const { runtime } = await setup.server.manager.open(projectId);
	for (let turn = 1; turn <= 24; turn++) {
		const subject = subjects[turn % subjects.length]!;
		const notes = Array.from({ length: 40 }, (_, line) => `${line + 1}. Note ${line + 1} about the ${subject}: checked, written down and ready for the next review.`).join("\n");
		setup.faux.setResponses([fauxAssistantMessage(`**Update ${turn} on the ${subject}**\n\n${notes}\n\nThe ${subject} is on track.`)]);
		await client.request({ type: "conversation.submit", projectId, requestId: `turn-${projectId}-${turn}`, content: `How is the ${subject} going?` });
		await runtime.conversation.waitForIdle(BACKGROUND_CONTEXT);
	}
}
client.close();
await Bun.write(process.env.DEMO_OUTPUT ?? "/tmp/project-switch-demo.json", JSON.stringify({ url: setup.server.url, pid: process.pid }));
console.log("Project switch demo ready", setup.server.url);
await new Promise(() => {});
