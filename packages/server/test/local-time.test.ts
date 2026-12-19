import { afterEach, describe, expect, it } from "bun:test";
import type { TranscriptContext } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { readFile, writeFile } from "node:fs/promises";
import { isValidTimezone, readerTimeInstructions, timezoneOffsetLabel } from "../src/local-time.ts";
import { UserSettingsStore } from "../src/user-settings.ts";
import { createSetup, TestClient, type TestSetup } from "./support.ts";

const FAUX = { provider: "faux", modelId: "faux-1" } as const;
const WINTER = Date.UTC(2026, 0, 15, 12, 0);
const SUMMER = Date.UTC(2026, 6, 15, 12, 0);

let setup: TestSetup | undefined;
let client: TestClient | undefined;
afterEach(async () => { client?.close(); client = undefined; await setup?.cleanup(); setup = undefined; });

function messageText(message: { content?: unknown }): string {
	const content = message.content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((part) => {
		if (typeof part !== "object" || part === null) return "";
		const block = part as { type?: string; text?: string };
		return block.type === "text" ? block.text ?? "" : "";
	}).join("");
}

function systemText(request: { messages: readonly { role: string; content?: unknown; sections?: Record<string, string | null> }[] }): string {
	return request.messages.filter((message) => message.role === "system").map((message) => {
		const text = messageText(message);
		const sections = message.sections;
		if (sections === undefined) return text;
		return [text, ...Object.values(sections).filter((part): part is string => typeof part === "string")]
			.filter((part) => part.length > 0).join("\n\n");
	}).join("\n\n");
}

async function until(check: () => boolean | Promise<boolean>, timeoutMs = 30_000): Promise<void> {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		if (await check()) return;
		await Bun.sleep(20);
	}
	throw new Error("Timed out waiting for a condition");
}

describe("reader time zone helpers", () => {
	it("labels offsets in winter and summer, half-hour zones and UTC", () => {
		expect(isValidTimezone("Europe/Bucharest")).toBe(true);
		expect(isValidTimezone("Asia/Kolkata")).toBe(true);
		expect(isValidTimezone("UTC")).toBe(true);
		expect(isValidTimezone("")).toBe(false);
		expect(isValidTimezone("Not/AZone")).toBe(false);
		expect(isValidTimezone("GMT+02:00")).toBe(false);
		expect(timezoneOffsetLabel("Europe/Bucharest", WINTER)).toBe("UTC+2");
		expect(timezoneOffsetLabel("Europe/Bucharest", SUMMER)).toBe("UTC+3");
		expect(timezoneOffsetLabel("Asia/Kolkata", WINTER)).toBe("UTC+5:30");
		expect(timezoneOffsetLabel("America/New_York", WINTER)).toBe("UTC-5");
		expect(timezoneOffsetLabel("UTC", WINTER)).toBe("UTC");
	});

	it("renders the stable instruction with the current offset and rejects unknown zones", () => {
		const winter = readerTimeInstructions("Europe/Bucharest", WINTER)!;
		expect(winter).toContain("Europe/Bucharest (UTC+2 right now)");
		expect(winter).toContain("say 14:20 rather than 12:20 UTC");
		expect(winter).toContain("ISO 8601 with Z or an offset");
		expect(readerTimeInstructions("Europe/Bucharest", SUMMER)).toContain("Europe/Bucharest (UTC+3 right now)");
		const utc = readerTimeInstructions("UTC", WINTER)!;
		expect(utc).toContain("The owner's time zone is UTC.");
		expect(utc).not.toContain("14:20");
		expect(readerTimeInstructions("Not/AZone", WINTER)).toBeUndefined();
		expect(readerTimeInstructions("", WINTER)).toBeUndefined();
	});
});

describe("reader time zone storage", () => {
	it("persists the last valid zone privately and ignores invalid stored values", async () => {
		const root = await createSetup();
		setup = root;
		const store = new UserSettingsStore(root.dataDir);
		await store.open();
		expect(store.readerTimezone).toBeUndefined();
		expect(await store.setReaderTimezone("Europe/Bucharest")).toBe(true);
		expect(await store.setReaderTimezone("Europe/Bucharest")).toBe(false);
		expect(await store.setReaderTimezone("Not/AZone")).toBe(false);
		expect(await store.setReaderTimezone("")).toBe(false);
		expect(store.readerTimezone).toBe("Europe/Bucharest");
		expect(JSON.parse(await readFile(store.file, "utf8"))).toEqual({ userName: "", readerTimezone: "Europe/Bucharest" });
		await store.set({ userName: "Ana" });
		const reopened = new UserSettingsStore(root.dataDir);
		await reopened.open();
		expect(reopened.readerTimezone).toBe("Europe/Bucharest");
		expect(reopened.get().userName).toBe("Ana");
		expect(JSON.parse(await readFile(store.file, "utf8"))).toEqual({ userName: "Ana", readerTimezone: "Europe/Bucharest" });
		await writeFile(store.file, JSON.stringify({ userName: "Ana", readerTimezone: "Not/AZone" }), { mode: 0o600 });
		const invalid = new UserSettingsStore(root.dataDir);
		await invalid.open();
		expect(invalid.readerTimezone).toBeUndefined();
	});
});

describe("local time in agent prompts", () => {
	it("follows the client's zone from a UTC backend for coordinators, workers and threads", async () => {
		setup = await createSetup({ timezone: "UTC", now: () => WINTER });
		const first = await TestClient.open(setup.server); client = first;
		await first.hello();
		const added = await first.request({ type: "projects.add", path: setup.projectDir });
		if (added.type !== "projects.add") throw new Error(JSON.stringify(added));
		const projectId = added.project.id;
		await first.request({
			type: "projects.configure", projectId,
			coordinatorModel: FAUX, coordinatorThinkingLevel: "low", workerModels: [FAUX],
		});
		const context = async (extra = {}) => {
			const response = await first.request({ type: "conversation.context", projectId, ...extra });
			if (response.type !== "conversation.context") throw new Error(JSON.stringify(response));
			return response.context.systemPrompt;
		};
		expect(await context()).not.toContain("<local_time>");
		const scheduleState = await first.request({ type: "schedules.list", projectId });
		expect(scheduleState).toMatchObject({ type: "schedules.list", timezone: "UTC" });

		const phone = await TestClient.open(setup.server);
		try {
			await phone.request({
				type: "hello", protocolVersion: 1,
				client: { name: "web", version: "1", features: [], timezone: "Europe/Bucharest" },
			});
			const expected = readerTimeInstructions("Europe/Bucharest", WINTER)!;
			const coordinatorPrompt = await context();
			expect(coordinatorPrompt).toContain("<local_time>");
			expect(coordinatorPrompt).toContain(expected);

			// An old client without a timezone and an invalid timezone leave the stored zone alone.
			const legacy = await TestClient.open(setup.server);
			try { await legacy.hello(); } finally { legacy.close(); }
			const invalid = await TestClient.open(setup.server);
			try {
				await invalid.request({
					type: "hello", protocolVersion: 1,
					client: { name: "broken", version: "1", features: [], timezone: "Not/AZone" },
				});
			} finally { invalid.close(); }
			expect(await context()).toBe(coordinatorPrompt);
		} finally { phone.close(); }

		const prompts: string[] = [];
		const inputs: string[] = [];
		setup.faux.setResponses(Array.from({ length: 80 }, () => (request: TranscriptContext) => {
			const system = systemText(request);
			prompts.push(system);
			const input = request.messages.find(message => message.role === "user");
			if (input) inputs.push(messageText(input));
			const last = request.messages.findLast((message) => message.role !== "system");
			const text = JSON.stringify(last?.content);
			if (last?.role !== "toolResult" && text.includes("Start synthetic worker")) {
				return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "clock-proof", task: "Read synthetic instructions." })], { stopReason: "toolUse" });
			}
			if (last?.role !== "toolResult" && text.includes("Start synthetic thread")) {
				return fauxAssistantMessage([fauxToolCall("thread_start", { title: "Clock proof", brief: "Read synthetic instructions.", taskId: "T1" })], { stopReason: "toolUse" });
			}
			return fauxAssistantMessage("Done.");
		}));
		await first.request({ type: "conversation.submit", projectId, requestId: "worker", content: "Start synthetic worker" });
		await until(async () => {
			const r = await first.request({ type: "workers.list", projectId });
			return r.type === "workers.list" && r.workers.some((w) => w.id === "clock-proof");
		});
		const expected = readerTimeInstructions("Europe/Bucharest", WINTER)!;
		expect(await context({ workerId: "clock-proof" })).toContain(expected);
		await until(() => prompts.some((prompt) => prompt.includes('You are the worker "clock-proof"')));

		await first.request({
			type: "board.task.save", projectId,
			task: { title: "Synthetic background task", description: "", acceptance: null, status: "todo", blockedBy: [], blockedReason: null, writeScopes: [] },
		});
		await first.request({ type: "conversation.submit", projectId, requestId: "thread", content: "Start synthetic thread" });
		await until(() => prompts.some((prompt) => prompt.includes("You are the background thread")));
		expect(prompts.find((prompt) => prompt.includes('You are the worker "clock-proof"'))).toContain(expected);
		expect(prompts.find((prompt) => prompt.includes("You are the background thread"))).toContain(expected);
		expect(inputs.length).toBe(prompts.length);
		for (const input of inputs) expect(input).toStartWith("Today is Thursday, 15 January 2026.");
	});

	it("dates new inputs across local midnight without rewriting the system or earlier inputs", async () => {
		let now = Date.UTC(2026, 11, 18, 21, 59);
		setup = await createSetup({ timezone: "UTC", now: () => now });
		const first = await TestClient.open(setup.server); client = first;
		await first.request({
			type: "hello", protocolVersion: 1,
			client: { name: "web", version: "1", features: [], timezone: "Europe/Bucharest" },
		});
		const added = await first.request({ type: "projects.add", path: setup.projectDir });
		if (added.type !== "projects.add") throw new Error(JSON.stringify(added));
		const projectId = added.project.id;
		await first.request({
			type: "projects.configure", projectId,
			coordinatorModel: FAUX, coordinatorThinkingLevel: "low", workerModels: [FAUX],
		});
		const prompts: string[] = [];
		const inputs: string[][] = [];
		setup.faux.setResponses(Array.from({ length: 20 }, () => (request: TranscriptContext) => {
			prompts.push(systemText(request));
			inputs.push(request.messages.filter(message => message.role === "user").map(messageText));
			return fauxAssistantMessage("Done.");
		}));
		const systemEntries = async () => {
			const response = await first.request({ type: "conversation.page", projectId, order: "ascending", limit: 200 });
			if (response.type !== "conversation.page") throw new Error(JSON.stringify(response));
			return response.entries.filter((entry) => entry.kind === "pi.system").length;
		};
		await first.request({ type: "conversation.submit", projectId, requestId: "t1", content: "First turn." });
		await until(() => prompts.length === 1);
		expect(prompts[0]).toContain(readerTimeInstructions("Europe/Bucharest", WINTER)!);
		expect(inputs[0]).toEqual(["Today is Friday, 18 December 2026.\n\nFirst turn."]);
		const afterFirst = await systemEntries();
		now += 60_000;
		await first.request({ type: "conversation.submit", projectId, requestId: "t2", content: "Second turn." });
		await until(() => prompts.length === 2);
		expect(inputs[1]).toEqual([...inputs[0]!, "Today is Saturday, 19 December 2026.\n\nSecond turn."]);
		expect(prompts[1]).toBe(prompts[0]!);
		expect(await systemEntries()).toBe(afterFirst);
	});

	it("updates the prompt when a client reports another zone", async () => {
		setup = await createSetup({ timezone: "UTC", now: () => SUMMER });
		const first = await TestClient.open(setup.server); client = first;
		await first.request({
			type: "hello", protocolVersion: 1,
			client: { name: "web", version: "1", features: [], timezone: "Europe/Bucharest" },
		});
		const added = await first.request({ type: "projects.add", path: setup.projectDir });
		if (added.type !== "projects.add") throw new Error(JSON.stringify(added));
		const projectId = added.project.id;
		const context = async () => {
			const response = await first.request({ type: "conversation.context", projectId });
			if (response.type !== "conversation.context") throw new Error(JSON.stringify(response));
			return response.context.systemPrompt;
		};
		expect(await context()).toContain("Europe/Bucharest (UTC+3 right now)");
		const away = await TestClient.open(setup.server);
		try {
			await away.request({
				type: "hello", protocolVersion: 1,
				client: { name: "phone", version: "1", features: [], timezone: "Asia/Kolkata" },
			});
			expect(await context()).toContain("Asia/Kolkata (UTC+5:30 right now)");
		} finally { away.close(); }
	});
});
