// Opt-in paid provider evaluation. Run from the repo with Bun, passing the credential store path.
// bun packages/server/scripts/eval-plan.ts <credentials.json> [--extended] [--remind]
// Copy both eval-plan scripts to the same location on the baseline revision. The short task explicitly asks
// for a plan. --extended doubles the pages and leaves planning to the worker instructions.
// --remind tests optional result reminders in this simulation only, not in deployed workers.
// Output: ticks = pages read at each accepted tick; changes = pages read : steps done.
// Only synthetic tools; no board writes or model-directed filesystem actions.
import { withPlanReminders } from "./eval-plan-reminder.ts";
import type { Message } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { FileCredentialStore } from "../src/credentials.ts";
import { createHarnessModels } from "../src/models.ts";
import { updateLivePlan } from "../src/task-live-plan.ts";
import { workerInstructions } from "../src/workers.ts";
import { workerTaskProgressTool } from "../src/worker-task-progress.ts";

const path = Bun.argv[2];
if (!path) throw Error("Pass a Kemiri credential store path");
const models = createHarnessModels({ credentials: new FileCredentialStore(path) });
const progress = workerTaskProgressTool(true);
const systemPrompt = workerInstructions({
	id: "audit", title: "Validate batches", cwd: "/demo", isolation: "shared", taskId: "T1", taskLive: true,
	project: { version: 1, id: "demo", name: "Demo", path: "/demo", createdAt: new Date(0).toISOString(),
	coordinator: { model: null, thinkingLevel: null }, workerModels: [], checkIns: { enabled: true, intervalMinutes: 10 },
	longPromptCache: "coordinators", keepPromptCacheWarm: true, promptCacheWarmHours: 8, uiProof: "screenshots-and-videos", links: null },
});
const tools = [progress, { name: "inspect_batch", description: "Read one batch page by its cursor.", parameters: Type.Object({ cursor: Type.String() }) }];
const remind = Bun.argv.includes("--remind");
const extended = Bun.argv.includes("--extended");
const cursors = ["start", "red", "lake", "ice", "sand", "wood", "moon", "sky", ...(extended ? ["blue", "hill", "reed", "arch", "pine", "gold", "ash", "sea"] : [])];
async function trial(provider: string, id: string, sample: number) {
	const model = models.getModel(provider, id);
	if (!model) throw Error(`Missing ${id}`);
	const sessionId = crypto.randomUUID();
	const messages: Message[] = [{
		role: "user", timestamp: Date.now(),
		content: `Audit four batches A through D in order. ${extended ? "This is a substantial board assignment." : "Set a four-step board plan, one step per batch."} For each batch inspect ${extended ? "all" : "both"} pages, calculate the total, and decide if it exceeds 12 before starting the next batch. Follow the returned cursor starting at start. Report totals and decisions. No code changes.`,
	}];
	let pages = 0, errors = 0, progressCalls = 0, reminders = 0;
	let plan: ReturnType<typeof updateLivePlan> | undefined;
	const ticks: number[] = [];
	const changes: string[] = [];
	for (let turn = 0; turn < 32; turn++) {
		const projected = remind ? [...withPlanReminders(messages)] : messages;
		reminders = projected.filter((message, index) => message !== messages[index]).length;
		const answer = await models.completeSimple(model, { systemPrompt, messages: projected, tools }, {
			sessionId, reasoning: "low", signal: AbortSignal.timeout(90_000),
		});
		if (answer.stopReason === "error" || answer.stopReason === "aborted") throw Error(`${id}: ${answer.stopReason} ${answer.errorMessage?.match(/\b\d{3}\b/)?.[0] ?? ""}`);
		messages.push(answer);
		const calls = answer.content.filter(c => c.type === "toolCall");
		if (!calls.length) break;
		for (const call of calls) {
			const args = call.arguments;
			if (call.name === progress.name) progressCalls++;
			let text = "", isError = false;
			if (call.name === "inspect_batch" && pages < cursors.length && args.cursor === cursors[pages]) {
				const batch = "ABCD"[Math.floor(pages / (extended ? 4 : 2))];
				const value = [5, 9, 3, 7, 8, 4, 9, 8][pages % 8];
				pages++;
				text = `Batch ${batch}, value ${value}, next cursor: ${cursors[pages] ?? "end"}`;
			} else if (call.name === progress.name && Value.Check(progress.parameters, args)) {
				text = "Updated the report of T1.";
				if (args.plan || args.tick) {
					try {
						plan = updateLivePlan(plan, args);
						if (args.tick) ticks.push(pages);
						changes.push(`${pages}:${plan.filter(s => s.status === "done").length}`);
						text += " Run plan updated.";
					} catch { isError = true; }
				}
			} else isError = true;
			if (isError) errors++;
			messages.push({
				role: "toolResult", toolCallId: call.id, toolName: call.name, isError, timestamp: Date.now(),
				content: [{ type: "text", text: isError ? "Invalid arguments; check the schema and cursor." : text }],
			});
		}
	}
	console.log(JSON.stringify({ id, sample, pages, progressCalls, reminders, ticks, changes, errors }));
}

const providers = [["opencode-go", "deepseek-v4.1-flash"], ["openai-codex", "gpt-6.3-astra"]] as const;
await Promise.all(providers.map(async ([provider, id]) => {
	for (let sample = 1; sample <= 3; sample++) await trial(provider, id, sample);
}));
