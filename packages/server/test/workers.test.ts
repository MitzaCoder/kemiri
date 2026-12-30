import { HARNESS_FEATURES } from "@kemiri/protocol";
import { afterEach, describe, expect, it } from "bun:test";
import type { FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import type { TranscriptContext } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { InboxDoc, type JsonObject } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { NO_NEW_WORKER_REPORT, WorkersDoc } from "../src/workers.ts";
import { OWNER_CHAT_ENTRY } from "../src/wire.ts";
import { openBoard, saveTask } from "../src/board.ts";
import type { ConversationView, ModelRef, WorkerModel, WorkersListResponse } from "@kemiri/protocol";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import type { SetTimer } from "@earendil-works/pi-durable";
import { createSetup, entryText, errorOf, TestClient, ViewClient, type TestSetup } from "./support.ts";

const cleanups: (() => Promise<void>)[] = [];
const clients: TestClient[] = [];

const FAUX: ModelRef = { provider: "faux", modelId: "faux-1" };
const OTHER: ModelRef = { provider: "other", modelId: "other-1" };

const BRIEF = "Summarize the project's README for me.";

async function setup(options?: Parameters<typeof createSetup>[0]): Promise<TestSetup> {
	const created = await createSetup(options);
	cleanups.push(created.cleanup);
	return created;
}

async function connect(server: TestSetup["server"]): Promise<TestClient> {
	const client = await TestClient.open(server);
	clients.push(client);
	return client;
}

afterEach(async () => {
	for (const client of clients.splice(0)) client.close();
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

function messageText(message: { content?: unknown }): string {
	const content = message.content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((part) => {
			if (typeof part !== "object" || part === null) return "";
			const block = part as { type?: string; text?: string };
			return block.type === "text" ? (block.text ?? "") : "";
		})
		.join("");
}

/** The last non-system message, which tells the coordinator's turns from a worker's. */
function lastMessage(request: { messages: readonly { role: string; content?: unknown }[] }): {
	role: string;
	text: string;
} {
	const last = request.messages.findLast((message) => message.role !== "system");
	return { role: last?.role ?? "", text: messageText(last ?? {}) };
}

/** A system message carries its prompt sections rather than content; the transcript shows them the same way. */
function systemText(message: { role: string; content?: unknown }): string {
	const sections = (message as { sections?: Record<string, string> }).sections;
	if (sections === undefined) return messageText(message);
	return Object.entries(sections)
		.map(([key, text]) => `<${key}>\n${text}`)
		.join("\n");
}

type ScriptOptions = {
	/** What the user asks the coordinator, and the delegate call its answer carries. */
	delegate?: { text: string; call: JsonObject };
	workerAnswer?: string;
	/** The worker calls a tool it should not have, instead of answering. */
	workerCallsWorker?: boolean;
};

/** A model that answers both as the coordinator and as its worker, routed by what it is asked. */
function script(options: ScriptOptions = {}): FauxResponseFactory {
	return (request) => scripted(options, request);
}

/** The script's answer to one request, for tests that need to hold or wrap a single turn. */
function scripted(
	options: ScriptOptions,
	request: TranscriptContext,
): ReturnType<typeof fauxAssistantMessage> {
	const delegate = options.delegate ?? {
		text: "Delegate the reading.",
		call: { id: "reader", task: BRIEF, title: "Read the README" },
	};
	const workerAnswer = options.workerAnswer ?? "## Report\nOutcome: done\nFiles changed: none";
	const brief = delegate.call["task"] as string;
	const { role, text } = lastMessage(request);
	if (role === "toolResult") return fauxAssistantMessage("Tool call finished.");
	if (text.includes(brief)) {
		if (options.workerCallsWorker === true) {
			return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "nested", task: "x" })], {
				stopReason: "toolUse",
			});
		}
		return fauxAssistantMessage(workerAnswer);
	}
	if (text.includes("reported]") || text.includes("failed:")) return fauxAssistantMessage("Report reviewed.");
	if (text.includes(delegate.text)) {
		return fauxAssistantMessage([fauxToolCall("worker_spawn", delegate.call)], { stopReason: "toolUse" });
	}
	return fauxAssistantMessage("Nothing to do.");
}

async function greet(client: TestClient): Promise<void> {
	expect((await client.hello()).type).toBe("hello");
}

async function addProject(client: TestClient, path: string): Promise<string> {
	const response = await client.request({ type: "projects.add", path });
	if (response.type !== "projects.add") throw new Error(JSON.stringify(response));
	return response.project.id;
}

async function configure(client: TestClient, projectId: string, workerModels: WorkerModel[] = [FAUX]): Promise<void> {
	const response = await client.request({
		type: "projects.configure",
		projectId,
		coordinatorModel: FAUX,
		coordinatorThinkingLevel: "low",
		workerModels,
	});
	expect(response.type).toBe("projects.configure");
}

async function listWorkers(client: TestClient, projectId: string): Promise<WorkersListResponse> {
	const response = await client.request({ type: "workers.list", projectId });
	if (response.type !== "workers.list") throw new Error(JSON.stringify(response));
	return response;
}

async function until(check: () => Promise<boolean>, timeoutMs = 20_000): Promise<void> {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		if (await check()) return;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error("timed out waiting for a condition");
}

function sawReport(view: ConversationView | undefined, text = ""): boolean {
	return (
		view?.entries.some(
			(entry) =>
				entry.kind === "pi.user" &&
				entryText(entry).startsWith("[worker reader reported]") &&
				entryText(entry).includes(text),
		) ?? false
	);
}

function toolResults(view: ConversationView | undefined): ConversationView["entries"] {
	return view?.entries.filter((entry) => entry.kind === "pi.tool-result") ?? [];
}

/** A delegation crosses several runs (coordinator, worker, coordinator again), so tests get room to breathe. */
function workerTest(name: string, run: () => Promise<void>): void {
	it(name, run, 60_000);
}

/** Run a command and collect its output, for the jj parts. */
async function run(args: string[], cwd: string): Promise<{ code: number; stdout: string; stderr: string }> {
	const child = Bun.spawn(args, { cwd, stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { code, stdout, stderr };
}

describe("workers", () => {
	workerTest("spawns a worker, reports back, and lists it with its model, isolation and conversation", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);
		test.faux.setResponses(Array.from({ length: 40 }, () => script()));

		const view = new ViewClient(client);
		await view.start(projectId);
		const submitted = await client.request({
			type: "conversation.submit",
			projectId,
			requestId: "delegate-1",
			content: "Delegate the reading.",
		});
		expect(submitted.type).toBe("conversation.submit");

		// Only the report reaches the coordinator, as a message; the brief never does.
		const withReport = await view.waitForView((value) => sawReport(value));
		expect(withReport.entries.find(entry => entryText(entry).startsWith("[worker reader reported]"))?.data).toMatchObject({ harnessInput: "report", sourceId: "reader" });
		expect(entryText(withReport.entries.find((entry) => entryText(entry).startsWith("[worker reader reported]"))!)).toContain(
			"Outcome: done",
		);
		expect(withReport.entries.some((entry) => entryText(entry) === BRIEF)).toBe(false);

		const list = await listWorkers(client, projectId);
		expect(list.workers).toHaveLength(1);
		const worker = list.workers[0]!;
		expect(worker.id).toBe("reader");
		expect(worker.title).toBe("Read the README");
		expect(worker.model).toEqual(FAUX);
		expect(worker.thinkingLevel).toBeNull();
		expect(worker.isolation).toBe("shared");
		expect(worker.workspacePath).toBeNull();
		expect(worker.conversationId).toBeGreaterThan(1);
		expect(worker.spawnedByCallId).toBeTypeOf("string");
		expect(worker.lastReport).toContain("Outcome: done");
		expect(worker.failure).toBeNull();
		expect(list.defaults).toEqual({ model: FAUX, thinkingLevel: null });

		// Once the answer is out the worker waits for the next message.
		await until(async () => (await listWorkers(client, projectId)).workers[0]?.status === "idle");

		// Its conversation is watchable read-only, exactly like the coordinator's.
		const workerView = new ViewClient(client);
		await workerView.start(projectId, { workerId: "reader" });
		const transcript = workerView.view!;
		expect(transcript.conversation.id).toBe(worker.conversationId);
		expect(transcript.entries.some((entry) => entryText(entry) === BRIEF)).toBe(true);
		expect(transcript.entries.some((entry) => entryText(entry).includes("Outcome: done"))).toBe(true);

		const page = await client.request({
			type: "conversation.page",
			projectId,
			workerId: "reader",
			order: "ascending",
		});
		expect(page.type).toBe("conversation.page");
		if (page.type === "conversation.page") {
			expect(page.entries.length).toBeGreaterThan(0);
			expect(page.entries[0]?.conversationId).toBe(worker.conversationId);
		}

		const unknown = await client.request({ type: "conversation.watch", projectId, workerId: "nobody" });
		expect(errorOf(unknown).code).toBe("unknown_worker");
	});

	workerTest("links an omitted worker task only from a scoped owner message and resumes review", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);
		const { runtime } = await test.server.manager.open(projectId);
		const task = await runtime.board.saveTask({ task: { title: "Check the catalogue", description: "Synthetic task", acceptance: null,
			status: "review", blockedBy: [], blockedReason: null, writeScopes: [] } }, "user");
		const cases: { id: string; content: string; args: JsonObject; expected: string | null }[] = [
			{ id: "unscoped", content: `Delegate ${task.id} as plain text`, args: {}, expected: null },
			{ id: "optout", content: `[task ${task.id}] Delegate without a link`, args: { taskId: null }, expected: null },
			{ id: "linked", content: `[task ${task.id}] Delegate the review fix`, args: {}, expected: task.id },
		];
		const route: FauxResponseFactory = request => {
			const { role, text } = lastMessage(request);
			const scenario = cases.find(entry => text.includes(entry.content));
			return role === "user" && scenario
				? fauxAssistantMessage([fauxToolCall("worker_spawn", { id: scenario.id, task: BRIEF, ...scenario.args })], { stopReason: "toolUse" })
				: fauxAssistantMessage("Checked.");
		};
		test.faux.setResponses(Array.from({ length: 30 }, () => route));
		for (const scenario of cases) {
			await runtime.conversation.submit({ type: "input", entry: { kind: OWNER_CHAT_ENTRY }, content: scenario.content, requestId: scenario.id }, BACKGROUND_CONTEXT);
			await until(async () => (await listWorkers(client, projectId)).workers.some(worker => worker.id === scenario.id));
			expect((await listWorkers(client, projectId)).workers.find(worker => worker.id === scenario.id)?.taskId).toBe(scenario.expected);
			expect((await runtime.board.get(true)).tasks.find(candidate => candidate.id === task.id)?.status).toBe(scenario.expected ? "in_progress" : "review");
			await runtime.conversation.waitForIdle(BACKGROUND_CONTEXT);
		}
	});

	workerTest("pushes the worker list, and records the tool call that spawned each worker", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);
		test.faux.setResponses(Array.from({ length: 40 }, () => script()));

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });

		const pushed = await client.waitFor(
			(message) =>
				message.type === "workers.state" && message.projectId === projectId && message.workers.length > 0,
		);
		expect(pushed.type).toBe("workers.state");
		if (pushed.type !== "workers.state") return;
		const worker = pushed.workers[0]!;
		expect(worker.id).toBe("reader");
		expect(pushed.defaults).toEqual({ model: FAUX, thinkingLevel: null });

		// The link from the transcript's tool call to the worker is the call's ID.
		const called = await view.waitForView((value) =>
			value.entries.some((entry) =>
				(entry.model ?? []).some((message) =>
					Array.isArray((message as { content?: unknown }).content)
						? ((message as { content: { type?: string; name?: string }[] }).content).some(
								(block) => block.type === "toolCall" && block.name === "worker_spawn",
							)
						: false,
				),
			),
		);
		const callId = called.entries
			.flatMap((entry) => (entry.model ?? []) as { content?: unknown }[])
			.flatMap((message) => (Array.isArray(message.content) ? message.content : []))
			.filter((block): block is { type: string; id?: string; name?: string } => typeof block === "object" && block !== null)
			.find((block) => block.type === "toolCall" && block.name === "worker_spawn")?.id;
		expect(callId).toBeTypeOf("string");
		expect(worker.spawnedByCallId).toBe(callId ?? "");
	});

	workerTest("runs several workers at once, each reporting back on its own", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);

		const FIRST = "Read the first half of the README.";
		const SECOND = "Read the second half of the README.";
		const route = (request: TranscriptContext) => {
			const { role, text } = lastMessage(request);
			if (role === "toolResult") return fauxAssistantMessage("Tool call finished.");
			if (text === FIRST) return fauxAssistantMessage("## Report\nOutcome: done (first half)");
			if (text === SECOND) return fauxAssistantMessage("## Report\nOutcome: done (second half)");
			if (text.includes("reported]")) return fauxAssistantMessage("Report reviewed.");
			if (text.includes("Split the reading")) {
				// Two delegations in one round: nothing limits how many workers run at once.
				return fauxAssistantMessage(
					[
						fauxToolCall("worker_spawn", { id: "first", task: FIRST }, { id: "call-first" }),
						fauxToolCall("worker_spawn", { id: "second", task: SECOND }, { id: "call-second" }),
					],
					{ stopReason: "toolUse" },
				);
			}
			return fauxAssistantMessage("Nothing to do.");
		};
		test.faux.setResponses(Array.from({ length: 60 }, () => route));

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Split the reading." });
		await view.waitForView(
			(value) =>
				value.entries.some(
					(entry) => entry.kind === "pi.user" && entryText(entry).startsWith("[worker first reported]"),
				) &&
				value.entries.some(
					(entry) => entry.kind === "pi.user" && entryText(entry).startsWith("[worker second reported]"),
				),
		);
		const list = await listWorkers(client, projectId);
		expect(list.workers.map((worker) => worker.id)).toEqual(["first", "second"]);
		expect(list.workers.every((worker) => worker.spawnedByCallId !== null)).toBe(true);
		expect(new Set(list.workers.map((worker) => worker.conversationId)).size).toBe(2);
	});

	workerTest("tells the coordinator to delegate, and gives workers their own instructions without the worker tools", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);

		const prompts: string[] = [];
		test.faux.setResponses(
			Array.from({ length: 40 }, () => (request: TranscriptContext) => {
				prompts.push(
					request.messages
						.filter((message) => message.role === "system")
						.map((message) => systemText(message))
						.join("\n"),
				);
				return scripted({}, request);
			}),
		);

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await view.waitForView((value) => sawReport(value));

		const coordinatorPrompt = prompts.find((text) => text.includes("You coordinate the project"));
		expect(coordinatorPrompt).toBeTypeOf("string");
		expect(coordinatorPrompt).toContain("worker_spawn");
		expect(coordinatorPrompt).toContain("jj rebase");
		expect(coordinatorPrompt).toContain("Add an `Kemiri-Task: T…` trailer to commit descriptions.");

		const workerPrompt = prompts.find((text) => text.includes('You are the worker "reader"'));
		expect(workerPrompt).toBeTypeOf("string");
		expect(workerPrompt).not.toContain("You coordinate the project");
		expect(workerPrompt).not.toContain("<project-brief>");
		expect(workerPrompt).toContain("Otherwise, end your answer with this report");
		expect(workerPrompt).toContain("Add an `Kemiri-Task: T…` trailer to commit descriptions.");
	});

	workerTest("keeps working while the coordinator is aborted, then reports", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);

		let release: () => void = () => undefined;
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		test.faux.setResponses(
			Array.from({ length: 60 }, () => async (request: TranscriptContext) => {
				const { text } = lastMessage(request);
				if (text === BRIEF) {
					await held;
					return fauxAssistantMessage("## Report\nOutcome: done while the coordinator was idle");
				}
				return scripted({}, request);
			}),
		);

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await until(async () => (await listWorkers(client, projectId)).workers[0]?.status === "running");

		// The coordinator's own work is idle; a conversation abort reaches its turns, never the worker.
		const aborted = await client.request({ type: "conversation.abort", projectId });
		expect(aborted.type).toBe("conversation.abort");
		expect((await listWorkers(client, projectId)).workers[0]?.status).toBe("running");

		release();
		await view.waitForView((value) => sawReport(value, "while the coordinator was idle"));
	});

	workerTest("sends a second message to a living worker, which remembers its conversation and takes a new title", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);

		const SECOND = "And now the second half.";
		test.faux.setResponses(
			Array.from({ length: 60 }, () => (request: TranscriptContext) => {
				const { role, text } = lastMessage(request);
				if (role === "toolResult") return fauxAssistantMessage("Tool call finished.");
				if (text === BRIEF) return fauxAssistantMessage("## Report\nOutcome: done (first)");
				if (text === SECOND) return fauxAssistantMessage("## Report\nOutcome: done (second)");
				if (text.includes("Send it more work")) {
					return fauxAssistantMessage([fauxToolCall("worker_send", { id: "reader", message: SECOND, title: "Read the second half" })], {
						stopReason: "toolUse",
					});
				}
				if (text.includes("Delegate the reading")) {
					return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "reader", task: BRIEF })], {
						stopReason: "toolUse",
					});
				}
				return fauxAssistantMessage("Report reviewed.");
			}),
		);

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await view.waitForView((value) => sawReport(value, "first"));
		const first = (await listWorkers(client, projectId)).workers[0]!;

		await client.request({ type: "conversation.submit", projectId, requestId: "r2", content: "Send it more work." });
		const retitled = await client.waitFor(
			(message) => message.type === "workers.state" && message.workers[0]?.title === "Read the second half",
		);
		expect(retitled.type).toBe("workers.state");
		await view.waitForView((value) => sawReport(value, "second"));

		const second = (await listWorkers(client, projectId)).workers[0]!;
		expect(second.conversationId).toBe(first.conversationId);
		expect(first.title).not.toBe("Read the second half");
		expect(second.title).toBe("Read the second half");

		const workerView = new ViewClient(client);
		await workerView.start(projectId, { workerId: "reader" });
		const texts = workerView.view!.entries.map(entryText);
		expect(texts).toContain(BRIEF);
		expect(texts).toContain(SECOND);
	});

	workerTest("does not let a worker start workers", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);
		test.faux.setResponses(Array.from({ length: 40 }, () => script({ workerCallsWorker: true })));

		const workerList = () => listWorkers(client, projectId);
		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await until(async () => (await workerList()).workers.length === 1);

		const workerView = new ViewClient(client);
		await workerView.start(projectId, { workerId: "reader" });
		await workerView.waitForView((value) => toolResults(value).length > 0);
		const result = toolResults(workerView.view)[0]!;
		expect(entryText(result).toLowerCase()).toContain("worker_spawn");
		// Nothing was started: the extension that provides the tool is not selected in the worker.
		await until(async () => (await workerList()).workers[0]?.status === "idle");
		expect((await workerList()).workers).toHaveLength(1);
	});
});

async function workspaceReleaseFixture(importHistory?: (repo: string) => Promise<void>, afterForget?: () => Promise<void>) {
	const logs: string[] = [];
	const test = await setup({ log: message => logs.push(message) });
	const client = await connect(test.server);
	await greet(client);
	const repo = join(test.root, "repo");
	await mkdir(repo);
	if (importHistory) await importHistory(repo);
	else expect((await run(["jj", "git", "init"], repo)).code).toBe(0);
	const projectId = await addProject(client, repo);
	await configure(client, projectId);
	const { runtime } = await test.server.manager.open(projectId);
	const view = new ViewClient(client);
	await view.start(projectId);
	const route = async (request: TranscriptContext) => {
		const { role, text } = lastMessage(request);
		if (role === "toolResult" && text.includes("Forgot worker")) {
			await afterForget?.();
			return fauxAssistantMessage("Release answered.");
		}
		if (text === "Forget the reader.") return fauxAssistantMessage([fauxToolCall("worker_forget", { id: "reader" })], { stopReason: "toolUse" });
		if (text === "Follow-up during cleanup.") return fauxAssistantMessage("Follow-up answered.");
		return scripted({ delegate: { text: "Start the reader.", call: { id: "reader", task: BRIEF, isolation: "workspace" } } }, request);
	};
	test.faux.setResponses(Array.from({ length: 60 }, () => route));
	const start = async (requestId: string) => {
		await client.request({ type: "conversation.submit", projectId, requestId, content: "Start the reader." });
		await until(async () => (await listWorkers(client, projectId)).workers[0]?.status === "idle");
		await runtime.conversation.waitForIdle(BACKGROUND_CONTEXT);
		return (await listWorkers(client, projectId)).workers[0]!.workspacePath!;
	};
	return { test, client, repo, projectId, runtime, view, logs, start };
}

async function importLongHistory(repo: string): Promise<void> {
	expect((await run(["git", "init", "-b", "main"], repo)).code).toBe(0);
	const commits = Array.from({ length: 4_200 }, (_, index) => {
		const subject = `Synthetic commit ${index}`;
		return `commit refs/heads/main\ncommitter Fixture <fixture@example.invalid> ${1_700_000_000 + index} +0000\ndata ${subject.length}\n${subject}\n\n`;
	}).join("");
	const child = Bun.spawn(["git", "fast-import", "--quiet"], {
		cwd: repo, stdin: new Blob([commits]), stdout: "ignore", stderr: "pipe",
	});
	const stderr = await new Response(child.stderr).text();
	if (await child.exited !== 0) throw new Error(stderr);
	expect((await run(["jj", "git", "init", "--colocate"], repo)).code).toBe(0);
}

describe("worker isolation", () => {
	workerTest("releases within two seconds in a 4,200-commit repository, even after a rebase widens the recorded range", async () => {
		const { client, repo, projectId, runtime, logs, view, start } = await workspaceReleaseFixture(importLongHistory);
		const workspace = await start("first-worker");
		expect((await run(["jj", "commit", "-m", "Feature commit"], workspace)).code).toBe(0);
		const forget = async (requestId: string, previousAnswers: number) => {
			const startedAt = performance.now();
			await client.request({ type: "conversation.submit", projectId, requestId, content: "Forget the reader." });
			await until(async () => view.view?.entries.filter(entry => entryText(entry) === "Release answered.").length === previousAnswers + 1, 2_000);
			expect(performance.now() - startedAt).toBeLessThan(2_000);
		};
		await forget("first-release", 0);
		await until(async () => (await listWorkers(client, projectId)).workers[0]?.workspacePath === null, 2_000);
		expect(await readdir(workspace).catch(() => undefined)).toBeUndefined();

		// Starting at the old end and moving to main makes base..tip include unrelated history.
		const oldest = (await run(["git", "rev-list", "--max-parents=0", "main"], repo)).stdout.trim();
		expect((await run(["jj", "new", oldest], repo)).code).toBe(0);
		const rebased = await start("rebased-worker");
		expect((await run(["jj", "rebase", "-s", "@", "-d", "main"], rebased)).code).toBe(0);
		await forget("rebased-release", 1);
		await until(async () => !runtime.workers.workspaceOperationPending(rebased), 2_000);
		expect(logs.join("\n")).toContain("Workspace attribution range exceeds 512 commits; no partial attribution was recorded");
		expect((await listWorkers(client, projectId)).workers[0]).toMatchObject({ status: "done", workspacePath: rebased });
		expect((await run(["jj", "workspace", "list"], repo)).stdout).toContain("harness-reader");
	});

	workerTest("answers queued inputs while cleanup is paused and Stop kills the cleanup child", async () => {
		const forgetReply = Promise.withResolvers<void>();
		const { test, client, repo, projectId, runtime, view, start, logs } = await workspaceReleaseFixture(undefined, () => forgetReply.promise);
		const workspace = await start("worker");
		const binaries = join(test.root, "test-bin");
		await mkdir(binaries);
		const pidPath = join(test.root, "cleanup.pid");
		const quote = (path: string) => `'${path.replaceAll("'", "'\\''")}'`;
		await writeFile(join(binaries, "jj"), `#!/bin/sh\nif [ "$*" = "--ignore-working-copy log --no-graph -r @- -T commit_id" ]; then\n  printf '%s\\n' "$$" > ${quote(pidPath)}\n  exec ${quote(Bun.which("sleep")!)} 15\nfi\nexec ${quote(Bun.which("jj")!)} "$@"\n`, { mode: 0o700 });
		const previousPath = process.env.PATH;
		process.env.PATH = `${binaries}${delimiter}${previousPath ?? ""}`;
		try {
			await client.request({ type: "conversation.submit", projectId, requestId: "release", content: "Forget the reader." });
			await until(() => Bun.file(pidPath).exists(), 2_000);
			const pid = Number(await readFile(pidPath, "utf8"));
			expect(pid).toBeGreaterThan(1);
			const queued = await client.request({ type: "conversation.submit", projectId, requestId: "follow-up", content: "Follow-up during cleanup.", whenBusy: "followUp" });
			expect(queued).toMatchObject({ type: "conversation.submit", status: "queued" });
			forgetReply.resolve();
			await until(async () => view.view?.entries.some(entry => entryText(entry) === "Follow-up answered.") === true, 2_000);
			expect(runtime.workers.workspaceOperationPending(workspace)).toBe(true);
			expect(process.kill(pid, 0)).toBe(true);

			const stoppedAt = performance.now();
			expect(await client.request({ type: "conversation.abort", projectId })).toMatchObject({ type: "conversation.abort" });
			await until(async () => !runtime.workers.workspaceOperationPending(workspace), 2_000);
			expect(performance.now() - stoppedAt).toBeLessThan(2_000);
			// The workspace must not become reusable while the command is still exiting.
			expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
			expect(logs.join("\n")).toContain("Workspace cleanup canceled by Stop");
			expect((await run(["jj", "workspace", "list"], repo)).stdout).toContain("harness-reader");
			expect(await readdir(workspace)).toContain(".jj");
		} finally {
			forgetReply.resolve();
			if (previousPath === undefined) delete process.env.PATH;
			else process.env.PATH = previousPath;
		}
	});
	workerTest("gives a worker its own jj workspace in the data directory and removes it on request", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);

		const repo = join(test.root, "repo");
		await mkdir(repo, { recursive: true });
		await writeFile(join(repo, "README.md"), "# repo\n");
		expect((await run(["jj", "git", "init"], repo)).code).toBe(0);
		expect((await run(["jj", "describe", "-m", "init"], repo)).code).toBe(0);
		expect((await run(["jj", "new"], repo)).code).toBe(0);

		const projectId = await addProject(client, repo);
		await configure(client, projectId);
		const manager = test.server.manager;
		const { runtime } = await manager.open(projectId);

		const path = await runtime.workers.createWorkspace("reader");
		expect(path.startsWith(join(test.dataDir, "projects", projectId, "workspaces"))).toBe(true);
		expect(path.startsWith(repo)).toBe(false);
		expect(await readdir(path)).toContain("README.md");
		expect((await run(["jj", "workspace", "list"], repo)).stdout).toContain("harness-reader");

		// Repeating it is harmless, so a rerun after a crash does not fail.
		expect(await runtime.workers.createWorkspace("reader")).toBe(path);

		await runtime.workers.removeWorkspace("reader", path);
		expect((await run(["jj", "workspace", "list"], repo)).stdout).not.toContain("harness-reader");
		expect(await readdir(path).catch(() => undefined)).toBeUndefined();

		// A project that is not a jj repository fails clearly instead of silently sharing the checkout.
		const plain = await addProject(client, test.projectDir);
		await configure(client, plain);
		const plainRuntime = await manager.open(plain);
		await expect(plainRuntime.runtime.workers.createWorkspace("reader")).rejects.toThrow(/jj repository/);
	});

	workerTest("attributes committed workspace changes before admitting the worker report", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const repo = join(test.root, "repo");
		await mkdir(repo);
		expect((await run(["jj", "git", "init"], repo)).code).toBe(0);
		expect((await run(["jj", "commit", "-m", "Baseline"], repo)).code).toBe(0);
		const projectId = await addProject(client, repo);
		await configure(client, projectId);
		const { runtime } = await test.server.manager.open(projectId);
		await runtime.board.saveTask({ task: { title: "Record samples", description: "", acceptance: null, status: "todo", blockedBy: [], blockedReason: null, writeScopes: [] } }, "harness");
		const route = async (request: TranscriptContext) => {
			const { text } = lastMessage(request);
			if (text.includes(BRIEF)) {
				const workspace = (await runtime.workers.list()).workers[0]!.workspacePath!;
				await writeFile(join(workspace, "samples.txt"), "committed sample\n");
				expect((await run(["jj", "commit", "-m", "Record samples"], workspace)).code).toBe(0);
				await writeFile(join(workspace, "draft.txt"), "not committed\n");
				return fauxAssistantMessage("## Report\nOutcome: done, samples committed");
			}
			return scripted({ delegate: { text: "Start the reader.", call: { id: "reader", task: BRIEF, taskId: "T1", isolation: "workspace" } } }, request);
		};
		test.faux.setResponses(Array.from({ length: 60 }, () => route));
		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "report", content: "Start the reader." });
		await view.waitForView(value => sawReport(value, "samples committed"));
		const reply = await client.request({ type: "changes.list", projectId, source: { kind: "task", taskId: "T1" }, changeSet: true });
		expect(reply).toMatchObject({ type: "changes.list", changes: [{ subject: "Record samples", state: "waiting", versions: expect.arrayContaining([expect.objectContaining({ firstSeen: expect.any(String), workspace: expect.any(String), runId: expect.any(String) })]) }], files: [{ path: "samples.txt" }] });
		expect((await listWorkers(client, projectId)).workers[0]?.workspacePath).not.toBeNull();
	});

	workerTest("runs an isolated worker in its workspace, then forgets it and removes the workspace", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);

		const repo = join(test.root, "repo");
		await mkdir(repo, { recursive: true });
		await writeFile(join(repo, "README.md"), "# repo\n");
		expect((await run(["jj", "git", "init"], repo)).code).toBe(0);
		expect((await run(["jj", "describe", "-m", "init"], repo)).code).toBe(0);
		expect((await run(["jj", "new"], repo)).code).toBe(0);

		const projectId = await addProject(client, repo);
		await configure(client, projectId);

		const WORKER_NOTE = "worker-note.txt";
		let workspaceNote = "";
		let isolatedPrompt = "";
		const route = (request: TranscriptContext) => {
			const { role, text } = lastMessage(request);
			if (text.startsWith("[workspace]")) {
				workspaceNote = text;
				return fauxAssistantMessage("## Report\nOutcome: done, recovery received");
			}
			const wroteFile = request.messages.some(
				(message) =>
					Array.isArray(message.content) &&
					(message.content as { type?: string; name?: string }[]).some(
						(block) => block.type === "toolCall" && block.name === "write",
					),
			);
			if (wroteFile && role === "toolResult") return fauxAssistantMessage("## Report\nOutcome: done, note written");
			if (role === "toolResult") return fauxAssistantMessage("Tool call finished.");
			if (text === BRIEF) {
				isolatedPrompt = request.messages.filter(message => message.role === "system").map(systemText).join("\n");
				return fauxAssistantMessage([fauxToolCall("write", { path: WORKER_NOTE, content: "hello from the worker" })], {
					stopReason: "toolUse",
				});
			}
			if (text.includes("reported]")) return fauxAssistantMessage("Report reviewed.");
			if (text.includes("Isolate the work")) {
				return fauxAssistantMessage(
					[fauxToolCall("worker_spawn", { id: "reader", task: BRIEF, isolation: "workspace" })],
					{ stopReason: "toolUse" },
				);
			}
			if (text.includes("Forget the worker")) {
				return fauxAssistantMessage([fauxToolCall("worker_forget", { id: "reader" })], { stopReason: "toolUse" });
			}
			if (text.includes("Send it more work")) {
				return fauxAssistantMessage([fauxToolCall("worker_send", { id: "reader", message: "more" })], {
					stopReason: "toolUse",
				});
			}
			return fauxAssistantMessage("Nothing to do.");
		};
		test.faux.setResponses(Array.from({ length: 60 }, () => route));

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Isolate the work." });
		await view.waitForView((value) => sawReport(value, "note written"));

		const worker = (await listWorkers(client, projectId)).workers[0]!;
		expect(worker.isolation).toBe("workspace");
		const workspace = worker.workspacePath!;
		expect(workspace.startsWith(join(test.dataDir, "projects", projectId, "workspaces"))).toBe(true);
		// The worker's tools ran in its workspace, not in the project checkout.
		expect(await Bun.file(join(workspace, WORKER_NOTE)).text()).toBe("hello from the worker");
		expect(await Bun.file(join(repo, WORKER_NOTE)).exists()).toBe(false);
		const startingRevision = (await run(["jj", "log", "--ignore-working-copy", "--no-graph", "-r", "@-", "-T", "commit_id"], workspace)).stdout;
		expect(isolatedPrompt).toContain(`fresh jj workspace created from ${startingRevision}`);

		// The actual installed extension, on a worker without a board task: add unsnapshotted edits,
		// rewrite its parent from the coordinator, then start another generation.
		await writeFile(join(workspace, "unsnapshotted.txt"), "precious edit\n");
		await writeFile(join(repo, "README.md"), "# rewritten repo\n");
		expect((await run(["jj", "describe", "-m", "rewrite parent"], repo)).code).toBe(0);
		await client.request({ type: "conversation.submit", projectId, requestId: "stale", content: "Send it more work." });
		await view.waitForView(value => sawReport(value, "recovery received"));
		expect(workspaceNote).toContain("harness ran `jj workspace update-stale`");
		expect(workspaceNote).toContain("NOT in the working copy");
		expect((await run(["jj", "status"], workspace)).code).toBe(0);

		// Forgetting it after the merge releases the workspace but keeps the worker as history.
		await client.request({ type: "conversation.submit", projectId, requestId: "r2", content: "Forget the worker." });
		const forgotten = await view.waitForView((value) =>
			value.entries.some((entry) => entry.kind === "pi.tool-result" && entryText(entry).includes("Forgot worker")),
		);
		expect(toolResults(forgotten).map(entryText).join("\n")).toContain("cleaned up in the background");
		await until(async () => (await listWorkers(client, projectId)).workers[0]?.workspacePath === null);
		expect(await readdir(workspace).catch(() => undefined)).toBeUndefined();
		expect((await run(["jj", "workspace", "list"], repo)).stdout).not.toContain("harness-reader");
		const done = (await listWorkers(client, projectId)).workers[0]!;
		expect(done.status).toBe("done");
		expect(done.workspacePath).toBeNull();

		// A forgotten worker takes no more messages; the tool says so instead of failing silently.
		await client.request({ type: "conversation.submit", projectId, requestId: "r3", content: "Send it more work." });
		const refused = await view.waitForView((value) =>
			value.entries.some(
				(entry) => entry.kind === "pi.tool-result" && entryText(entry).includes("was forgotten after its work was merged"),
			),
		);
		expect(refused.entries.length).toBeGreaterThan(0);
	});

	workerTest("answers a workspace spawn in a project without jj with a clear error and starts nothing", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);
		test.faux.setResponses(
			Array.from({ length: 40 }, () =>
				script({
					delegate: {
						text: "Isolate the work.",
						call: { id: "isolated", task: "Rewrite the README in its own workspace.", isolation: "workspace" },
					},
				}),
			),
		);

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Isolate the work." });
		const failed = await view.waitForView((value) => toolResults(value).length > 0);
		expect(entryText(toolResults(failed)[0]!)).toContain("Workspace isolation needs a jj repository");
		expect((await listWorkers(client, projectId)).workers).toEqual([]);
	});
});

describe("worker models", () => {
	workerTest("continues the same worker through a subscription limit, outage and overload, then waits on exhaustion", async () => {
		const clock = fakeClock(Date.now());
		const providers = ["opencode-go", "offline", "busy", "last"].map(provider => fauxProvider({ provider, models: [{ id: `${provider}-1` }] }));
		const test = await setup({ ...clock, configureModels: models => {
			for (const provider of providers) models.setProvider(provider.provider);
		} });
		await test.credentials.modify("opencode-go", async () => ({ type: "api_key", key: "example-key" }));
		const client = await connect(test.server);
		await client.request({ type: "hello", protocolVersion: 1, client: { name: "test", version: "0", features: ["worker-model-fallback", "worker-coordinator-model"] } });
		const projectId = await addProject(client, test.projectDir);
		const order: WorkerModel[] = providers.map((handle, i) => ({
			provider: handle.getModel().provider, modelId: handle.getModel().id, thinkingLevel: i === 3 ? "high" : "low",
		}));
		// An owner request starts at the second entry, never circling back to the coordinator model.
		await configure(client, projectId, [{ provider: "faux", modelId: "faux-1" }, ...order]);
		const delegate = { text: "Delegate the reading to it.", call: {
			id: "reader", task: BRIEF, model: "opencode-go-1",
		} };
		test.faux.setResponses(Array.from({ length: 10 }, () => script({ delegate })));
		const failure = (errorMessage: string) => fauxAssistantMessage([], { stopReason: "error", errorMessage });
		providers[0]!.setResponses([failure("GoUsageLimitError")]);
		providers[1]!.setResponses(Array(4).fill(failure("getaddrinfo ENOTFOUND example.test")));
		providers[2]!.setResponses(Array(4).fill(failure("503 overloaded")));
		let brief = "";
		providers[3]!.setResponses([request => { brief = lastMessage(request).text; return failure("getaddrinfo ENOTFOUND example.test"); }]);
		await client.request({ type: "conversation.submit", projectId, requestId: "delegate", content: delegate.text });
		const worker = async () => (await listWorkers(client, projectId)).workers[0];
		await until(async () => !!await worker());
		const id = (await worker())!.conversationId;
		await until(async () => {
			if (providers[3]!.state.callCount) return true;
			clock.advance(10_000);
			await resume(test, projectId);
			return false;
		});
		expect(providers.map(p => p.state.callCount)).toEqual([1, 4, 4, 1]);
		expect(brief).toContain(BRIEF);
		const view = new ViewClient(client);
		await view.start(projectId, { workerId: "reader" });
		await view.waitForView(value => !!(value.docs["pi.live"] as { providerOutage?: unknown })?.providerOutage);
		expect(await worker()).toMatchObject({ conversationId: id, status: "running", thinkingLevel: "high", model: { provider: "last" },
			coordinatorModel: { provider: "opencode-go", modelId: "opencode-go-1" },
			modelNote: "Moved to last-1: busy-1 was overloaded." });
		const legacy = await connect(test.server);
		await greet(legacy);
		const oldSummary = (await listWorkers(legacy, projectId)).workers[0];
		expect(oldSummary?.modelNote).toBeUndefined();
		expect(oldSummary?.coordinatorModel).toBeUndefined();
	});

	workerTest("a model picked with a message becomes first in the project list", async () => {
		const other = fauxProvider({ provider: "other", models: [{ id: "other-1" }] });
		const test = await setup({ configureModels: (models) => models.setProvider(other.provider) });
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId, [OTHER]);
		other.setResponses(Array.from({ length: 40 }, () => fauxAssistantMessage("## Report\nOutcome: done")));
		test.faux.setResponses(Array.from({ length: 60 }, () => script()));

		const view = new ViewClient(client);
		await view.start(projectId);

		// Nobody picked a worker model, so the project's default answers.
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await view.waitForView((value) => sawReport(value));
		expect((await listWorkers(client, projectId)).workers[0]?.model).toEqual(OTHER);

		// A model picked with the message is remembered for the workers started from now on.
		const asked = await client.request({
			type: "conversation.submit",
			projectId,
			requestId: "r2",
			content: "Nothing to delegate now.",
			workerModel: FAUX,
			workerThinkingLevel: "high",
		});
		expect(asked.type).toBe("conversation.submit");
		await until(async () => (await listWorkers(client, projectId)).defaults.model?.modelId === FAUX.modelId);
		expect((await listWorkers(client, projectId)).defaults).toEqual({ model: FAUX, thinkingLevel: "high" });
		expect((await test.server.manager.requireProject(projectId)).workerModels).toEqual([{ ...FAUX, thinkingLevel: "high" }, OTHER]);
	});

	workerTest("keeps the picked worker model across a restart and prefers the one the coordinator names", async () => {
		const other = fauxProvider({ provider: "other", models: [{ id: "other-1" }] });
		const test = await setup({ configureModels: (models) => models.setProvider(other.provider) });
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId, [OTHER]);

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({
			type: "conversation.submit",
			projectId,
			requestId: "r1",
			content: "Hello.",
			workerModel: OTHER,
			workerThinkingLevel: "low",
		});
		await until(async () => (await listWorkers(client, projectId)).defaults.model !== null);

		const restarted = await test.restart();
		const next = await connect(restarted);
		await greet(next);
		expect((await listWorkers(next, projectId)).defaults).toEqual({ model: OTHER, thinkingLevel: "low" });

		// A model named in the delegate call beats the remembered one.
		test.faux.setResponses(
			Array.from({ length: 40 }, () =>
				script({
					delegate: {
						text: "Delegate with a model.",
						call: { id: "reader", task: BRIEF, model: FAUX, thinkingLevel: "max" },
					},
				}),
			),
		);
		const nextView = new ViewClient(next);
		await nextView.start(projectId);
		await next.request({ type: "conversation.submit", projectId, requestId: "r2", content: "Delegate with a model." });
		await until(async () => (await listWorkers(next, projectId)).workers.length > 0);
		const worker = (await listWorkers(next, projectId)).workers[0]!;
		expect(worker.model).toEqual(FAUX);
		expect(worker.thinkingLevel).toBe("max");
	});

	workerTest("stores a thinking level per default worker model, keeps it across a restart and uses it", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId, [{ ...FAUX, thinkingLevel: "medium" }]);

		// The level is part of project.json, not just of the answer.
		const file = join(test.dataDir, "projects", projectId, "project.json");
		expect(JSON.parse(await readFile(file, "utf8")).workerModels).toEqual([
			{ provider: FAUX.provider, modelId: FAUX.modelId, thinkingLevel: "medium" },
		]);

		// And a restart still lists it.
		const restarted = await test.restart();
		const next = await connect(restarted);
		await greet(next);
		const listed = await next.request({ type: "projects.list" });
		if (listed.type !== "projects.list") throw new Error(JSON.stringify(listed));
		expect(listed.projects[0]?.workerModels).toEqual([
			{ provider: FAUX.provider, modelId: FAUX.modelId, thinkingLevel: "medium" },
		]);

		test.faux.setResponses(Array.from({ length: 60 }, () => script()));
		const view = new ViewClient(next);
		await view.start(projectId);
		await next.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await view.waitForView((value) => sawReport(value));
		expect((await listWorkers(next, projectId)).workers[0]?.thinkingLevel).toBe("medium");
		await until(async () => (await listWorkers(next, projectId)).workers[0]?.status === "idle");

		// A model the coordinator names without a level takes the level stored with that model.
		test.faux.setResponses(
			Array.from({ length: 60 }, () =>
				script({
					delegate: {
						text: "Name the project's model.",
						call: { id: "reader2", task: BRIEF, title: "Read it again", model: FAUX },
					},
				}),
			),
		);
		await next.request({
			type: "conversation.submit",
			projectId,
			requestId: "r2",
			content: "Name the project's model.",
		});
		await until(async () => (await listWorkers(next, projectId)).workers.length === 2);
		const named = (await listWorkers(next, projectId)).workers.find((worker) => worker.id === "reader2");
		expect(named?.model).toEqual(FAUX);
		expect(named?.thinkingLevel).toBe("medium");
	});

	workerTest("reads a project.json written before worker models had thinking levels", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId, [{ ...FAUX, thinkingLevel: "high" }]);

		// What an older server (or an older client's save) left behind: the same list, without the field.
		const file = join(test.dataDir, "projects", projectId, "project.json");
		const stored = JSON.parse(await readFile(file, "utf8"));
		await writeFile(file, JSON.stringify({ ...stored, workerModels: [FAUX] }));
		const restarted = await test.restart();
		const next = await connect(restarted);
		await greet(next);
		const listed = await next.request({ type: "projects.list" });
		if (listed.type !== "projects.list") throw new Error(JSON.stringify(listed));
		expect(listed.projects[0]?.workerModels).toEqual([FAUX]);

		// With no level stored anywhere, the model's own default applies.
		test.faux.setResponses(Array.from({ length: 40 }, () => script()));
		const view = new ViewClient(next);
		await view.start(projectId);
		await next.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await until(async () => (await listWorkers(next, projectId)).workers.length > 0);
		expect((await listWorkers(next, projectId)).workers[0]?.thinkingLevel).toBeNull();
	});

	workerTest("refuses to start a worker when no model resolves", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId, []);
		test.faux.setResponses(Array.from({ length: 40 }, () => script()));

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		const failed = await view.waitForView((value) => toolResults(value).length > 0);
		expect(entryText(toolResults(failed)[0]!)).toContain("No worker model is set");
		expect((await listWorkers(client, projectId)).workers).toEqual([]);
	});
});

describe("worker defaults without a message", () => {
	workerTest("promotes and deduplicates the model, pushes both states, and applies it to the next worker", async () => {
		const other = fauxProvider({ provider: "other", models: [{ id: "other-1" }] });
		const test = await setup({ configureModels: (models) => models.setProvider(other.provider) });
		const client = await connect(test.server);
		const watcher = await connect(test.server);
		await greet(client);
		await greet(watcher);
		const projectId = await addProject(client, test.projectDir);
		const third = fauxProvider({ provider: "third", models: [{ id: "third-1" }] });
		test.models.setProvider(third.provider);
		const thirdModel = { provider: "third", modelId: "third-1", thinkingLevel: "low" } as const;
		await configure(client, projectId, [FAUX, OTHER, thirdModel, { ...OTHER, thinkingLevel: "low" }, FAUX]);
		await listWorkers(watcher, projectId);

		const response = await client.request({
			type: "workers.defaults.set",
			projectId,
			defaults: { model: OTHER, thinkingLevel: "high" },
		});
		if (response.type !== "workers.defaults.set") throw new Error(JSON.stringify(response));
		expect(response.defaults).toEqual({ model: OTHER, thinkingLevel: "high" });
		expect((await listWorkers(client, projectId)).defaults).toEqual({ model: OTHER, thinkingLevel: "high" });

		// Every connection is told through workers.state, not just the one that asked.
		for (const each of [client, watcher]) {
			const pushed = await each.waitFor(
				(message) =>
					message.type === "workers.state" &&
					message.projectId === projectId &&
					message.defaults.model?.modelId === OTHER.modelId && message.defaults.thinkingLevel === "high",
			);
			expect(pushed.type).toBe("workers.state");
			const projectList = await each.waitFor(message => message.type === "project.state" &&
				message.project.id === projectId && message.project.workerModels[0]?.thinkingLevel === "high");
			if (projectList.type !== "project.state") throw new Error("Missing project push");
			expect(projectList.project.workerModels).toEqual([{ ...OTHER, thinkingLevel: "high" }, FAUX, thirdModel]);
		}

		// A worker started without a model of its own now uses it, exactly as if it had been picked with a message.
		other.setResponses(Array.from({ length: 40 }, () => fauxAssistantMessage("## Report\nOutcome: done")));
		test.faux.setResponses(Array.from({ length: 40 }, () => script()));
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await until(async () => (await listWorkers(client, projectId)).workers.length > 0);
		const worker = (await listWorkers(client, projectId)).workers[0]!;
		expect(worker.model).toEqual(OTHER);
		expect(worker.thinkingLevel).toBe("high");
	});

	workerTest("does not change the project list for a null pick or an unknown model", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);

		const set = await client.request({
			type: "workers.defaults.set",
			projectId,
			defaults: { model: FAUX, thinkingLevel: "low" },
		});
		expect(set.type).toBe("workers.defaults.set");

		const reset = await client.request({
			type: "workers.defaults.set",
			projectId,
			defaults: { model: null, thinkingLevel: null },
		});
		if (reset.type !== "workers.defaults.set") throw new Error(JSON.stringify(reset));
		expect(reset.defaults).toEqual({ model: FAUX, thinkingLevel: "low" });

		const unknown = await client.request({
			type: "workers.defaults.set",
			projectId,
			defaults: { model: { provider: "nope", modelId: "nope-1" }, thinkingLevel: null },
		});
		expect(errorOf(unknown).code).toBe("unknown_model");
		// A refused change leaves the stored defaults alone.
		expect((await listWorkers(client, projectId)).defaults).toEqual({ model: FAUX, thinkingLevel: "low" });
		await configure(client, projectId, []);
		expect((await listWorkers(client, projectId)).defaults).toEqual({ model: null, thinkingLevel: null });
		await client.waitFor(message => message.type === "workers.state" && message.projectId === projectId && message.defaults.model === null);
	});

	workerTest("migrates the legacy document on load and does not reapply it on the next restart", async () => {
		const other = fauxProvider({ provider: "other", models: [{ id: "other-1" }] });
		const test = await setup({ configureModels: models => models.setProvider(other.provider) });
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId, [FAUX, { ...OTHER, thinkingLevel: "low" }, OTHER]);
		const { runtime } = await test.server.manager.open(projectId);
		const picked = { model: OTHER, thinkingLevel: null };
		await runtime.harness.commit(async tx => {
			(await tx.doc(WorkersDoc, runtime.conversation.id)).defaults = picked;
		}, BACKGROUND_CONTEXT);

		const next = await test.restart();
		const watcher = await connect(next);
		await greet(watcher);
		expect((await listWorkers(watcher, projectId)).defaults).toEqual(picked);
		const migrated = [{ ...OTHER, thinkingLevel: null }, FAUX];
		expect((await next.manager.requireProject(projectId)).workerModels).toEqual(migrated);
		expect((await (await next.manager.open(projectId)).runtime.workers.state()).defaults).toEqual({ model: null, thinkingLevel: null });
		await watcher.waitFor(message => message.type === "project.state" && message.project.id === projectId &&
			JSON.stringify(message.project.workerModels) === JSON.stringify(migrated));

		await configure(watcher, projectId, [FAUX, OTHER]);
		const third = await test.restart();
		const again = await connect(third);
		await greet(again);
		expect((await listWorkers(again, projectId)).defaults).toEqual({ model: FAUX, thinkingLevel: null });
		expect((await third.manager.requireProject(projectId)).workerModels).toEqual([FAUX, OTHER]);
	});
});

describe("worker memory briefs", () => {
	for (const scenario of ["archived", "read failure"] as const) workerTest(`starts without a memory block on ${scenario}`, async () => {
		const logs: string[] = [];
		const test = await setup({ log: message => logs.push(message) });
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);
		if (scenario === "archived") {
			for (const target of [{ scope: "global" }, { scope: "project", projectId }] as const) {
				await test.server.memory.write({ target, fileId: "worker-brief", title: "Worker brief", text: "An obsolete rule." });
				await test.server.memory.archive(target, "worker-brief");
			}
		} else {
			test.server.memory.read = async () => { throw new Error("Synthetic read failure"); };
		}
		let workerPrompt = "";
		test.faux.setResponses(Array.from({ length: 40 }, () => (request: TranscriptContext) => {
			if (lastMessage(request).text === BRIEF) workerPrompt = request.messages.filter(message => message.role === "system").map(systemText).join("\n");
			return scripted({}, request);
		}));
		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "memory-brief", content: "Delegate the reading." });
		await view.waitForView(value => sawReport(value));
		expect(workerPrompt).toContain('You are the worker "reader"');
		expect(workerPrompt).not.toContain("<project-brief>");
		expect(workerPrompt).not.toContain("An obsolete rule.");
		expect(logs.some(message => message.includes("starting without it: Synthetic read failure"))).toBe(scenario === "read failure");
	});
});

describe("worker restarts", () => {
	workerTest("reports after restart with the original memory brief despite edits and archival", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);

		let release: () => void = () => undefined;
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		await test.server.memory.write({ target: { scope: "global" }, fileId: "worker-brief", title: "Worker brief", text: "Use short reports." });
		await test.server.memory.write({ target: { scope: "project", projectId }, fileId: "worker-brief", title: "Worker brief", text: "Install dependencies in a fresh workspace." });
		const workerPrompts: string[] = [];
		let asked = 0;
		test.faux.setResponses(
			Array.from({ length: 60 }, () => async (request: TranscriptContext, options: { signal?: AbortSignal } | undefined) => {
				const { role, text } = lastMessage(request);
				if (role === "toolResult") return fauxAssistantMessage("Tool call finished.");
				if (text === BRIEF) {
					workerPrompts.push(request.messages.filter(message => message.role === "system").map(systemText).join("\n"));
					asked += 1;
					if (asked === 1) {
						// The first attempt is cut off by the restart: it waits until the caller closes, so the process can stop.
						await new Promise<void>((resolve) => {
							options?.signal?.addEventListener("abort", () => resolve(), { once: true });
							held.then(resolve);
						});
						return fauxAssistantMessage("interrupted");
					}
					return fauxAssistantMessage("## Report\nOutcome: done after the restart");
				}
				if (text.includes("reported]")) return fauxAssistantMessage("Report reviewed.");
				if (text.includes("Delegate the reading")) {
					return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "reader", task: BRIEF })], {
						stopReason: "toolUse",
					});
				}
				return fauxAssistantMessage("Nothing to do.");
			}),
		);

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await until(async () => (await listWorkers(client, projectId)).workers.length === 1);
		await until(async () => asked > 0);
		expect(workerPrompts[0]).toContain("<project-brief>");
		expect(workerPrompts[0]!.indexOf("Use short reports.")).toBeLessThan(workerPrompts[0]!.indexOf("Install dependencies"));
		await test.server.memory.write({ target: { scope: "global" }, fileId: "worker-brief", text: "A different rule for future workers." });
		await test.server.memory.archive({ scope: "project", projectId }, "worker-brief");

		// The process dies while the worker is working; its report still arrives afterwards.
		const restarted = await test.restart();
		release();
		const next = await connect(restarted);
		await greet(next);
		const nextView = new ViewClient(next);
		await nextView.start(projectId);
		await nextView.waitForView((value) => sawReport(value, "after the restart"), 30_000);
		const list = await listWorkers(next, projectId);
		expect(list.workers).toHaveLength(1);
		expect(list.workers[0]?.status).toBe("idle");
		expect(workerPrompts).toHaveLength(2);
		const briefBlock = (prompt: string) => prompt.slice(prompt.indexOf("<project-brief>"), prompt.indexOf("</project-brief>") + "</project-brief>".length);
		expect(briefBlock(workerPrompts[1]!)).toBe(briefBlock(workerPrompts[0]!));
		expect(workerPrompts[1]).not.toContain("A different rule for future workers.");
	});
});

/** A clock a test moves by hand: the Harness reads it and arms its timers from it, and nothing fires on its own. */
function fakeClock(start = Date.UTC(2026, 9, 30, 12, 0, 0)): {
	now(): number;
	setTimer: SetTimer;
	advance(ms: number): void;
} {
	let now = start;
	return {
		now: () => now,
		setTimer: ((callback: () => void, delayMs: number) => {
			// A test wakes due sleeps itself, with `advance()` then `resume()` on the project's Harness.
			void callback;
			void delayMs;
			return () => undefined;
		}) as SetTimer,
		advance(ms: number): void {
			now += ms;
		},
	};
}

/**
 * Wait until the test releases the gate, or until the caller aborts the request (a stop, a restart or a close), so
 * the worker keeps working while the test looks at it.
 */
function holdUntil(held: Promise<void>, options: { signal?: AbortSignal } | undefined): Promise<void> {
	return new Promise<void>((resolve) => {
		options?.signal?.addEventListener("abort", () => resolve(), { once: true });
		held.then(() => resolve());
	});
}

type RouteOptions = { signal?: AbortSignal } | undefined;

function deferredGate(): { promise: Promise<void>; release(): void } {
	let release: () => void = () => undefined;
	const promise = new Promise<void>((resolve) => {
		release = resolve;
	});
	return { promise, release };
}

function hasToolCall(request: TranscriptContext, name: string): boolean {
	return request.messages.some(
		(message) =>
			Array.isArray(message.content) &&
			(message.content as { type?: string; name?: string }[]).some(
				(block) => block.type === "toolCall" && block.name === name,
			),
	);
}

function checkInEntries(view: ConversationView | undefined): ConversationView["entries"] {
	return view?.entries.filter((entry) => entry.kind === "pi.user" && entryText(entry).startsWith("[check-in]")) ?? [];
}

/** Wake the project's Harness the way a host does after its alarm: due sleeps become runnable. */
async function resume(test: TestSetup, projectId: string): Promise<void> {
	const { runtime } = await test.server.manager.open(projectId);
	runtime.harness.resume();
}

describe("worker peek", () => {
	workerTest("shows a running worker's status, staleness and recent tool calls without waiting for its report", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);

		const gate = deferredGate();
		const route = async (request: TranscriptContext, options: RouteOptions) => {
			const { role, text } = lastMessage(request);
			// The worker called `read` and is still working; its answer waits.
			if (hasToolCall(request, "read") && role === "toolResult") {
				await holdUntil(gate.promise, options);
				return fauxAssistantMessage("## Report\nOutcome: done");
			}
			if (role === "toolResult") return fauxAssistantMessage("Tool call finished.");
			if (text === BRIEF) {
				return fauxAssistantMessage([fauxToolCall("read", { path: "README.md" })], { stopReason: "toolUse" });
			}
			if (text.includes("How is the reader doing?")) {
				return fauxAssistantMessage([fauxToolCall("worker_peek", { id: "reader" })], { stopReason: "toolUse" });
			}
			if (text.includes("Peek at nobody")) {
				return fauxAssistantMessage([fauxToolCall("worker_peek", { id: "nobody" })], { stopReason: "toolUse" });
			}
			if (text.includes("Delegate the reading")) {
				return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "reader", task: BRIEF })], {
					stopReason: "toolUse",
				});
			}
			return fauxAssistantMessage("Report reviewed.");
		};
		test.faux.setResponses(Array.from({ length: 40 }, () => route));

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await until(async () => toolResults(view.view).length >= 1);
		await until(async () => {
			const worker = (await listWorkers(client, projectId)).workers[0];
			return worker?.status === "running" && test.server.requestLog!.store.workerRequestTotals(projectId, worker.conversationId).requests === 1;
		});

		await client.request({ type: "conversation.submit", projectId, requestId: "r2", content: "How is the reader doing?" });
		const peeked = await view.waitForView((value) =>
			toolResults(value).some((entry) => entryText(entry).includes("reader —")),
		);
		const digest = entryText(toolResults(peeked).find((entry) => entryText(entry).includes("reader —"))!);
		expect(digest).toContain("status: running, a run is in progress");
		expect(digest).toContain("last activity");
		expect(digest).toContain("model: faux/faux-1 (thinking default); 1 logged request, $0.0000 API value");
		expect(digest).toContain("call read ");
		expect(digest).toContain("README.md");
		expect(digest).toContain("you: Summarize the project's README");
		expect(digest).not.toContain("Outcome: done");

		// An unknown worker is an ordinary tool error, not a failed run.
		await client.request({ type: "conversation.submit", projectId, requestId: "r3", content: "Peek at nobody." });
		const refused = await view.waitForView((value) =>
			toolResults(value).some((entry) => entryText(entry).includes('No worker named "nobody"')),
		);
		expect(refused.entries.length).toBeGreaterThan(0);
		gate.release();
	});

	workerTest("peeks at an idle worker with its last report", async () => {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);
		const route = script();
		test.faux.setResponses(
			Array.from({ length: 40 }, () => (request: TranscriptContext) => {
				const { text } = lastMessage(request);
				if (text.includes("What did the reader find?")) {
					return fauxAssistantMessage([fauxToolCall("worker_peek", { id: "reader" })], { stopReason: "toolUse" });
				}
				return route(request, undefined, { callCount: 0, deferredFetchCount: 0, cancelledDeferred: [] }, {} as never) as ReturnType<
					typeof fauxAssistantMessage
				>;
			}),
		);
		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await view.waitForView((value) => sawReport(value));
		await until(async () => (await listWorkers(client, projectId)).workers[0]?.status === "idle");

		await client.request({ type: "conversation.submit", projectId, requestId: "r2", content: "What did the reader find?" });
		const peeked = await view.waitForView((value) =>
			toolResults(value).some((entry) => entryText(entry).includes("last report:")),
		);
		const digest = entryText(toolResults(peeked).find((entry) => entryText(entry).includes("last report:"))!);
		expect(digest).toContain("status: idle, waiting for the next message");
		expect(digest).toContain("last report: ## Report Outcome: done");
		expect(digest).toContain("activity:");
	});
});

describe("worker check-ins", () => {
	workerTest("wakes the coordinator every interval while a worker runs, and stops when none does", async () => {
		const clock = fakeClock();
		// A nearly full disk: main's check-ins say so in one line.
		const disks = { read: async () => ({ device: 1, freeBytes: 1024 ** 3, totalBytes: 100 * 1024 ** 3 }), intervalMs: 60_000 };
		const test = await setup({ now: clock.now, setTimer: clock.setTimer, disks });
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);
		const configured = await client.request({
			type: "projects.configure",
			projectId,
			checkIns: { enabled: true, intervalMinutes: 1 },
		});
		expect(configured.type).toBe("projects.configure");
		if (configured.type === "projects.configure") {
			expect(configured.project.checkIns).toEqual({ enabled: true, intervalMinutes: 1 });
		}

		const gate = deferredGate();
		const route = async (request: TranscriptContext, options: RouteOptions) => {
			const { role, text } = lastMessage(request);
			if (text.startsWith("[check-in]")) return fauxAssistantMessage("All good.");
			if (hasToolCall(request, "read") && role === "toolResult") {
				await holdUntil(gate.promise, options);
				return fauxAssistantMessage("## Report\nOutcome: done");
			}
			if (role === "toolResult") return fauxAssistantMessage("Tool call finished.");
			if (text === BRIEF) {
				return fauxAssistantMessage([fauxToolCall("read", { path: "README.md" })], { stopReason: "toolUse" });
			}
			if (text.includes("Delegate the reading")) {
				return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "reader", task: BRIEF })], {
					stopReason: "toolUse",
				});
			}
			return fauxAssistantMessage("Report reviewed.");
		};
		test.faux.setResponses(Array.from({ length: 60 }, () => route));

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await until(async () => {
			const worker = (await listWorkers(client, projectId)).workers[0];
			return worker?.status === "running" && test.server.requestLog!.store.workerRequestTotals(projectId, worker.conversationId).requests === 1;
		});

		// Nothing before the interval is up.
		clock.advance(30_000);
		await resume(test, projectId);
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(checkInEntries(view.view)).toHaveLength(0);

		// One check-in when it is due, carrying the running worker's digest.
		clock.advance(30_000);
		await resume(test, projectId);
		const first = await view.waitForView((value) => checkInEntries(value).length === 1);
		const text = entryText(checkInEntries(first)[0]!);
		expect(checkInEntries(first)[0]!.data).toMatchObject({ harnessInput: "checkin" });
		expect(text).toContain("[quiet]");
		expect(text).toContain("[check-in]");
		expect(text).toContain("1 worker is still running");
		expect(text).toContain("reader —");
		expect(text).toContain("reader: faux/faux-1 (thinking default); 1 logged request, $0.0000 API value");
		expect(text).toContain("status: running");
		expect(text).toContain("worker_stop");
		expect(text).toContain("Weigh what the remaining work would still add against what is already achieved.");
		expect(text).toContain("Disk low: Data");

		// Resuming again at the same time does not repeat it.
		await resume(test, projectId);
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(checkInEntries(view.view)).toHaveLength(1);

		// The next interval brings the next one, once.
		clock.advance(60_000);
		await resume(test, projectId);
		await view.waitForView((value) => checkInEntries(value).length === 2);

		// The worker answers; with nothing running, the next interval passes silently.
		gate.release();
		await view.waitForView((value) => sawReport(value));
		await until(async () => (await listWorkers(client, projectId)).workers[0]?.status === "idle");
		clock.advance(120_000);
		await resume(test, projectId);
		await new Promise((resolve) => setTimeout(resolve, 200));
		expect(checkInEntries(view.view)).toHaveLength(2);
	});

	workerTest("queues a check-in behind a coordinator run instead of interrupting it", async () => {
		const clock = fakeClock();
		const test = await setup({ now: clock.now, setTimer: clock.setTimer });
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);
		await client.request({
			type: "projects.configure",
			projectId,
			checkIns: { enabled: true, intervalMinutes: 1 },
		});

		const workerGate = deferredGate();
		const coordinatorGate = deferredGate();
		const route = async (request: TranscriptContext, options: RouteOptions) => {
			const { role, text } = lastMessage(request);
			if (text.startsWith("[check-in]")) return fauxAssistantMessage("All good.");
			if (hasToolCall(request, "read") && role === "toolResult") {
				await holdUntil(workerGate.promise, options);
				return fauxAssistantMessage("## Report\nOutcome: done");
			}
			if (role === "toolResult") return fauxAssistantMessage("Tool call finished.");
			if (text === BRIEF) {
				return fauxAssistantMessage([fauxToolCall("read", { path: "README.md" })], { stopReason: "toolUse" });
			}
			if (text.includes("Think about the plan")) {
				await holdUntil(coordinatorGate.promise, options);
				return fauxAssistantMessage("Thought about it.");
			}
			if (text.includes("Delegate the reading")) {
				return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "reader", task: BRIEF })], {
					stopReason: "toolUse",
				});
			}
			return fauxAssistantMessage("Report reviewed.");
		};
		test.faux.setResponses(Array.from({ length: 60 }, () => route));

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await until(async () => (await listWorkers(client, projectId)).workers[0]?.status === "running");

		// The coordinator is busy with its own run when the check-in comes due.
		await client.request({ type: "conversation.submit", projectId, requestId: "r2", content: "Think about the plan." });
		await until(async () => (view.view?.docs["pi.live"] as { run?: unknown } | undefined)?.run !== undefined);
		clock.advance(60_000);
		await resume(test, projectId);
		await new Promise((resolve) => setTimeout(resolve, 200));

		// The run was not interrupted: the check-in waits in the inbox.
		expect(checkInEntries(view.view)).toHaveLength(0);
		const inbox = view.view?.docs["pi.inbox"] as { items: { content?: unknown }[] } | undefined;
		expect(
			(inbox?.items ?? []).some((item) => entryText({ model: [{ content: item.content }] } as never).startsWith("[check-in]")),
		).toBe(true);

		// It is handled at the next turn boundary.
		coordinatorGate.release();
		await view.waitForView((value) => checkInEntries(value).length === 1);
		workerGate.release();
	});

	workerTest("does not run check-ins when the project turns them off", async () => {
		const clock = fakeClock();
		const test = await setup({ now: clock.now, setTimer: clock.setTimer });
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);
		await client.request({
			type: "projects.configure",
			projectId,
			checkIns: { enabled: false, intervalMinutes: 1 },
		});

		const gate = deferredGate();
		const route = async (request: TranscriptContext, options: RouteOptions) => {
			const { role, text } = lastMessage(request);
			if (text.startsWith("[check-in]")) return fauxAssistantMessage("All good.");
			if (hasToolCall(request, "read") && role === "toolResult") {
				await holdUntil(gate.promise, options);
				return fauxAssistantMessage("## Report\nOutcome: done");
			}
			if (role === "toolResult") return fauxAssistantMessage("Tool call finished.");
			if (text === BRIEF) {
				return fauxAssistantMessage([fauxToolCall("read", { path: "README.md" })], { stopReason: "toolUse" });
			}
			if (text.includes("Delegate the reading")) {
				return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "reader", task: BRIEF })], {
					stopReason: "toolUse",
				});
			}
			return fauxAssistantMessage("Report reviewed.");
		};
		test.faux.setResponses(Array.from({ length: 40 }, () => route));

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await until(async () => (await listWorkers(client, projectId)).workers[0]?.status === "running");
		clock.advance(5 * 60_000);
		await resume(test, projectId);
		await new Promise((resolve) => setTimeout(resolve, 200));
		expect(checkInEntries(view.view)).toHaveLength(0);
		gate.release();
	});
});

describe("check-in timers across restarts", () => {
	workerTest("keeps the timer across a restart and sends one check-in per interval, never a duplicate", async () => {
		const clock = fakeClock();
		const test = await setup({ now: clock.now, setTimer: clock.setTimer });
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);
		await client.request({
			type: "projects.configure",
			projectId,
			checkIns: { enabled: true, intervalMinutes: 1 },
		});

		const gate = deferredGate();
		const route = async (request: TranscriptContext, options: RouteOptions) => {
			const { role, text } = lastMessage(request);
			if (text.startsWith("[check-in]")) return fauxAssistantMessage("All good.");
			if (hasToolCall(request, "read") && role === "toolResult") {
				await holdUntil(gate.promise, options);
				return fauxAssistantMessage("## Report\nOutcome: done");
			}
			if (role === "toolResult") return fauxAssistantMessage("Tool call finished.");
			if (text === BRIEF) {
				return fauxAssistantMessage([fauxToolCall("read", { path: "README.md" })], { stopReason: "toolUse" });
			}
			if (text.includes("Delegate the reading")) {
				return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "reader", task: BRIEF })], {
					stopReason: "toolUse",
				});
			}
			return fauxAssistantMessage("Report reviewed.");
		};
		test.faux.setResponses(Array.from({ length: 60 }, () => route));

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "r1", content: "Delegate the reading." });
		await until(async () => (await listWorkers(client, projectId)).workers[0]?.status === "running");
		clock.advance(60_000);
		await resume(test, projectId);
		await view.waitForView((value) => checkInEntries(value).length === 1);

		// A restart does not replay the check-in that already arrived.
		const restarted = await test.restart();
		const next = await connect(restarted);
		await greet(next);
		await resume(test, projectId);
		await new Promise((resolve) => setTimeout(resolve, 200));
		const nextView = new ViewClient(next);
		await nextView.start(projectId);
		await nextView.waitForView((value) => checkInEntries(value).length === 1);
		expect(checkInEntries(nextView.view)).toHaveLength(1);

		// The timer survives the restart: the next interval brings exactly one more.
		clock.advance(60_000);
		await resume(test, projectId);
		await nextView.waitForView((value) => checkInEntries(value).length === 2);
		expect(checkInEntries(nextView.view)).toHaveLength(2);
		gate.release();
	});
});

describe("quiet worker reports", () => {
	async function scenario(options: { held?: boolean; toolBoundary?: boolean; toolBoundaries?: number; answer?: string; changedAnswer?: boolean } = {}) {
		const test = await setup();
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);
		const gate = deferredGate();
		let workerRequests = 0;
		let workerAnswers = 0;
		let reportTurns = 0;
		let reportNotifications = 0;
		let aborted = false;
		const { runtime } = await test.server.manager.open(projectId);
		const { conversation } = runtime;
		await runtime.harness.commit(async (tx) => {
			const board = await openBoard(tx, conversation.id);
			saveTask(board, { task: { title: "Read the README", description: "", acceptance: null, status: "todo", blockedBy: [], blockedReason: null, writeScopes: [] }, author: "coordinator", now: new Date().toISOString() });
		}, BACKGROUND_CONTEXT);
		const busyGate = deferredGate();
		let busyRequests = 0;
		runtime.workers.notifyWorkerReport = () => { reportNotifications++; };
		const route = async (request: TranscriptContext, opts: RouteOptions) => {
			const { role, text } = lastMessage(request);
			const worker = request.messages.some((m) => m.role === "system" && systemText(m).includes('You are the worker "reader"'));
			if (worker) {
				workerRequests++;
				if (workerRequests === 1 && options.held) {
					opts?.signal?.addEventListener("abort", () => { aborted = true; }, { once: true });
					await holdUntil(gate.promise, opts);
					if (opts?.signal?.aborted) return fauxAssistantMessage("Aborted.");
				}
				if (workerRequests <= (options.toolBoundaries ?? (options.toolBoundary ? 1 : 0))) {
					return fauxAssistantMessage([fauxToolCall("read", { path: "README.md" })], { stopReason: "toolUse" });
				}
				workerAnswers++;
				return fauxAssistantMessage(options.answer ?? (options.changedAnswer ? `The work is done (${workerRequests}).` : "The work is done."));
			}
			if (role === "toolResult") return fauxAssistantMessage("Tool finished.");
			if (text.startsWith("[worker reader")) { reportTurns++; return fauxAssistantMessage("Reviewed."); }
			if (text === "Busy") {
				busyRequests++;
				await holdUntil(busyGate.promise, opts);
				return fauxAssistantMessage([fauxToolCall("read", { path: "README.md" })], { stopReason: "toolUse" });
			}
			if (text === "Spawn") return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "reader", task: BRIEF, taskId: "T1" })], { stopReason: "toolUse" });
			if (text === "Forget") return fauxAssistantMessage([fauxToolCall("worker_forget", { id: "reader", removeWorkspace: false })], { stopReason: "toolUse" });
			if (text === "Stop") return fauxAssistantMessage([fauxToolCall("worker_stop", { id: "reader" })], { stopReason: "toolUse" });
			if (text === "Queue" || text === "Amend") return fauxAssistantMessage([fauxToolCall("worker_send", { id: "reader", message: "Covered request", interrupt: text === "Amend" })], { stopReason: "toolUse" });
			return fauxAssistantMessage("Idle.");
		};
		test.faux.setResponses(Array.from({ length: 100 }, () => route));
		const view = new ViewClient(client);
		await view.start(projectId);
		let sequence = 0;
		const send = async (content: string) => {
			await client.request({ type: "conversation.submit", projectId, requestId: `quiet-${++sequence}`, content });
			await until(async () => {
				const { runtime } = await test.server.manager.open(projectId);
				const { conversation } = runtime;
				await conversation.waitForIdle(BACKGROUND_CONTEXT);
				return !(await runtime.harness.inspect(BACKGROUND_CONTEXT)).tasks.some((t) => t.record.kind === "pi.tool" && !t.record.background);
			});
		};
		await send("Spawn");
		await until(async () => workerRequests > 0);
		const worker = (await listWorkers(client, projectId)).workers[0]!;
		const reports = () => view.view!.entries.filter((e) => entryText(e).startsWith("[worker reader reported]"));
		const settle = async (count: number) => {
			if (count > 0) await view.waitForView(() => reports().length === count);
			// A stop should settle reporters without writing a report.
			await until(async () => !(await runtime.harness.inspect(BACKGROUND_CONTEXT)).tasks.some((t) => t.record.kind === "aiki.worker-reporter" && t.record.state.status !== "terminal"));
			await conversation.waitForIdle(BACKGROUND_CONTEXT);
			expect(reports()).toHaveLength(count);
		};
		const markReleasedWithoutAbort = () => runtime.harness.commit(async (tx) => {
			const doc = await tx.doc(WorkersDoc, conversation.id);
			doc.workers["reader"]!.status = "done";
		}, BACKGROUND_CONTEXT);
		const timeline = async (reader = client) => {
			const history = await reader.request({ type: "board.task.timeline", projectId, taskId: "T1" });
			if (history.type !== "board.task.timeline") throw errorOf(history);
			return history.entries.filter((event) => event.label === "Worker reader reported" || (event.ref === "reader" && event.live && event.label.startsWith("reader worked") && !/ · (failed|stopped)$/.test(event.label)));
		};
		return { test, client, projectId, view, runtime, conversation, worker, send, gate, busyGate, reports, settle, timeline, markReleasedWithoutAbort, counts: () => ({ workerRequests, workerAnswers, reportTurns, reportNotifications, aborted, busyRequests }) };
	}

	workerTest("records identical answers without starting a second coordinator turn, including after restart", async () => {
		const s = await scenario();
		await s.settle(1);
		expect(s.counts().reportTurns).toBe(1);
		await s.send("Queue");
		await s.settle(2);
		expect(s.counts().workerRequests).toBe(2);
		expect(s.counts().reportTurns).toBe(1);
		expect(s.counts().reportNotifications).toBe(1);
		const restarted = await s.test.restart();
		const client = await connect(restarted);
		await greet(client);
		await client.request({ type: "conversation.submit", projectId: s.projectId, requestId: "quiet-restarted", content: "Queue" });
		const view = new ViewClient(client);
		await view.start(s.projectId);
		await view.waitForView((v) => v.entries.filter((e) => entryText(e).startsWith("[worker reader reported]")).length === 3);
		const { runtime } = await restarted.manager.open(s.projectId);
		const { conversation } = runtime;
		await until(async () => !(await runtime.harness.inspect(BACKGROUND_CONTEXT)).tasks.some((t) => t.record.kind === "aiki.worker-reporter" && t.record.state.status !== "terminal"));
		await conversation.waitForIdle(BACKGROUND_CONTEXT);
		expect(s.counts().reportTurns).toBe(1);
	});

	workerTest("first and worker_send reports each have one message and one timeline entry", async () => {
		const s = await scenario({ changedAnswer: true });
		await s.settle(1);
		expect(s.reports()).toHaveLength(1);
		expect(await s.timeline()).toHaveLength(1);
		await s.send("Queue");
		await s.settle(2);
		expect(s.reports()).toHaveLength(2);
		expect(await s.timeline()).toHaveLength(2);
		expect(s.counts().reportTurns).toBe(2);
	});

	for (const amended of [false, true]) for (const restart of [false, true]) workerTest(`queues one report ${amended ? "from the initial task plus two interrupts " : ""}while the coordinator is busy${restart ? " across restart" : ""}`, async () => {
		const s = await scenario({ held: true, toolBoundaries: amended ? 2 : 0 });
		if (amended) {
			await s.send("Amend");
			await s.send("Amend");
			await until(async () => (await s.runtime.harness.snapshot(InboxDoc, s.worker.conversationId as never, BACKGROUND_CONTEXT))!.items.length === 2);
		}
		await s.client.request({ type: "conversation.submit", projectId: s.projectId, requestId: "busy", content: "Busy" });
		await until(async () => s.counts().busyRequests > 0);
		s.gate.release();
		await until(async () => (await s.runtime.harness.snapshot(InboxDoc, s.conversation.id, BACKGROUND_CONTEXT))!.items.length > 0);
		const inbox = (await s.runtime.harness.snapshot(InboxDoc, s.conversation.id, BACKGROUND_CONTEXT))!;
		expect(inbox.items).toHaveLength(1);
		// Reports deliberately follow up. A real user steer can arrive before the same next boundary.
		await s.client.request({ type: "conversation.submit", projectId: s.projectId, requestId: "busy-steer", content: "Keep working", whenBusy: "steer" });
		expect((await s.runtime.harness.snapshot(InboxDoc, s.conversation.id, BACKGROUND_CONTEXT))!.items.some((item) => item.mode === "steer")).toBe(true);
		expect(s.counts().reportTurns).toBe(0);
		expect(await s.timeline()).toHaveLength(1);
		if (restart) {
			const server = await s.test.restart();
			const client = await connect(server);
			await greet(client);
			const view = new ViewClient(client);
			await view.start(s.projectId);
			s.busyGate.release();
			const { runtime } = await server.manager.open(s.projectId);
			await runtime.conversation.waitForIdle(BACKGROUND_CONTEXT);
			const finished = await view.waitForView((v) => v.entries.some((e) => entryText(e).startsWith("[worker reader reported]")));
			expect(finished.entries.filter((e) => entryText(e).startsWith("[worker reader reported]"))).toHaveLength(1);
			expect(await s.timeline(client)).toHaveLength(1);
		} else {
			s.busyGate.release();
			await s.settle(1);
		}
		expect(s.counts()).toMatchObject({ workerRequests: amended ? 3 : 1, workerAnswers: 1, reportTurns: 1 });
	});

	workerTest("two submissions answered by the same run only wake the coordinator once", async () => {
		const s = await scenario({ held: true, toolBoundary: true });
		await s.send("Amend");
		await until(async () => (await s.runtime.harness.snapshot(InboxDoc, s.worker.conversationId as never, BACKGROUND_CONTEXT))!.items.length === 1);
		s.gate.release();
		await s.settle(1);
		expect(s.counts()).toMatchObject({ workerRequests: 2, reportTurns: 1, reportNotifications: 1 });
		expect(await s.timeline()).toHaveLength(1);
		expect(s.reports()).toHaveLength(1);
	});

	workerTest("the explicit nothing-new line is recorded without a coordinator turn", async () => {
		const s = await scenario({ answer: NO_NEW_WORKER_REPORT });
		await s.settle(1);
		expect(entryText(s.reports()[0]!)).toContain(NO_NEW_WORKER_REPORT);
		expect(s.counts()).toMatchObject({ reportTurns: 0, reportNotifications: 0 });
	});

	workerTest("forget stops the running request before release and never starts queued work", async () => {
		const s = await scenario({ held: true });
		await s.send("Queue");
		await until(async () => (await s.runtime.harness.snapshot(InboxDoc, s.worker.conversationId as never, BACKGROUND_CONTEXT))!.items.length === 1);
		const queued = (await s.runtime.harness.snapshot(InboxDoc, s.worker.conversationId as never, BACKGROUND_CONTEXT))!.items[0]!;
		const workerConversation = (await s.runtime.harness.conversation(s.worker.conversationId as never, BACKGROUND_CONTEXT))!;
		const passive = await workerConversation.submit({ type: "write", entry: { kind: "pi.user", model: [{ role: "user", content: "Keep for history", timestamp: Date.now() }] } }, BACKGROUND_CONTEXT);
		await s.send("Forget");
		expect(await (await s.runtime.harness.submission(queued.id, BACKGROUND_CONTEXT))!.status(BACKGROUND_CONTEXT)).toMatchObject({ status: "unanswered", reason: "aborted" });
		expect(s.counts().aborted).toBe(true);
		await s.settle(0);
		expect(s.counts()).toMatchObject({ workerRequests: 1, workerAnswers: 0, reportTurns: 0, reportNotifications: 0 });
		expect((await listWorkers(s.client, s.projectId)).workers[0]?.status).toBe("done");
		const inbox = await s.runtime.harness.snapshot(InboxDoc, s.worker.conversationId as never, BACKGROUND_CONTEXT);
		expect((await passive.status(BACKGROUND_CONTEXT)).status === "done" || inbox?.items.some(item => item.id === passive.id && item.mode === "write")).toBe(true);
	});

	workerTest("stop aborts a worker released by the old behavior without reviving it", async () => {
		const s = await scenario({ held: true });
		await s.markReleasedWithoutAbort();
		expect(s.counts().aborted).toBe(false);
		await s.send("Stop");
		await s.settle(0);
		expect(s.counts()).toMatchObject({ aborted: true, workerRequests: 1, workerAnswers: 0, reportTurns: 0 });
		expect((await listWorkers(s.client, s.projectId)).workers[0]?.status).toBe("done");
		expect(toolResults(s.view.view).map(entryText).join("\n")).toContain('Stopped any remaining work on worker "reader". It stays released.');
	});

	workerTest("a reporter not yet admitted when forgotten never submits its message", async () => {
		const s = await scenario({ held: true });
		await s.send("Forget");
		const pending = await s.runtime.harness.commit((tx) => tx.createTask(s.runtime.workers.reporterTask, {
			workerId: "reader", conversationId: s.worker.conversationId, callId: "delayed-send", message: "Must not arrive", followUp: true,
		}, { ownership: { kind: "conversation" }, conversationId: s.conversation.id, background: true }), BACKGROUND_CONTEXT);
		await until(async () => !(await s.runtime.harness.inspect(BACKGROUND_CONTEXT)).tasks.some((t) => t.record.kind === "aiki.worker-reporter" && t.record.id === pending && t.record.state.status !== "terminal"));
		expect(await s.runtime.harness.commit((tx) => tx.submissionByRequest(s.worker.conversationId as never, "worker-message:delayed-send"), BACKGROUND_CONTEXT)).toBeUndefined();
		await s.settle(0);
		expect(s.counts().reportTurns).toBe(0);
	});

	workerTest("an old reporter cannot update a replacement with the same worker ID", async () => {
		const s = await scenario({ held: true });
		await s.markReleasedWithoutAbort();
		await s.runtime.harness.commit(async (tx) => {
			const doc = await tx.doc(WorkersDoc, s.conversation.id);
			const replacement = doc.workers["reader"]!;
			replacement.conversationId = 999999;
			replacement.status = "running";
			replacement.lastReport = "replacement report";
		}, BACKGROUND_CONTEXT);
		s.gate.release();
		await s.settle(1);
		expect(s.counts().reportTurns).toBe(0);
		expect((await listWorkers(s.client, s.projectId)).workers[0]).toMatchObject({ status: "running", lastReport: "replacement report" });
	});

	workerTest("late reports from a pruned worker are still recorded without waking", async () => {
		const s = await scenario({ held: true });
		await s.markReleasedWithoutAbort();
		await s.runtime.harness.commit(async (tx) => { const doc = await tx.doc(WorkersDoc, s.conversation.id); delete doc.workers["reader"]; }, BACKGROUND_CONTEXT);
		s.gate.release();
		await s.settle(1);
		expect(s.counts().reportTurns).toBe(0);
	});
});


describe("worker lesson harvest", () => {
	workerTest("harvests a real worker report at the nightly slot with no memory writes and commits the lesson", async () => {
		let now = new Date().setUTCHours(2, 0, 0, 0);
		const test = await setup({ now: () => now, timezone: "UTC", setTimer: (() => () => undefined) as SetTimer });
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);
		const { runtime } = await test.server.manager.open(projectId);
		await runtime.harness.commit(async (tx) => {
			const board = await openBoard(tx, runtime.conversation.id);
			saveTask(board, { task: { title: "Read the README", description: "", acceptance: null, status: "todo", blockedBy: [], blockedReason: null, writeScopes: [] }, author: "coordinator", now: new Date(now).toISOString() });
		}, BACKGROUND_CONTEXT);
		await test.server.memoryMaintenance.setSettings({ model: FAUX, thinkingLevel: null, time: "03:00", afterWrites: 100 });
		let maintenancePrompt = "";
		const worker: ScriptOptions = { delegate: { text: "Delegate the reading.", call: { id: "reader", task: BRIEF, title: "Read the README", taskId: "T1" } },
			workerAnswer: "## Report\nOutcome: done\nWorth remembering: Scripts must use the portable shell.\nThe optional interactive shell is not installed." };
		test.faux.setResponses(Array.from({ length: 40 }, () => (request) => {
			if (request.messages.some(message => message.role === "system" && systemText(message).includes("You maintain a coding assistant"))) {
				if (!request.messages.some(message => message.role === "toolResult")) {
					maintenancePrompt = request.messages.map(messageText).join("\n");
					return fauxAssistantMessage([fauxToolCall("memory_search", { query: "portable shell" })], { stopReason: "toolUse" });
				}
				if (request.messages.filter(message => message.role === "toolResult").length === 1) {
					return fauxAssistantMessage([fauxToolCall("memory_write", { fileId: "shells", title: "Shells", text: "Scripts use the portable shell; the optional interactive shell is not installed (T1)." })], { stopReason: "toolUse" });
				}
				return fauxAssistantMessage("Saved the shell rule.");
			}
			return scripted(worker, request);
		}));
		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "harvest-report", content: "Delegate the reading." });
		await view.waitForView(value => sawReport(value, "portable shell"));
		await until(async () => (await test.server.memoryMaintenance.lessons.list(projectId)).length === 1);
		const queued = await test.server.memoryMaintenance.lessons.list(projectId);
		expect(queued[0]).toMatchObject({ workerId: "reader", taskId: "T1", threadId: "main" });
		expect((await test.server.memoryMaintenance.status({ scope: "project", projectId })).writesSinceMaintenance).toBe(0);
		await test.server.maintenanceClock.start();
		now += 90 * 60_000;
		await test.server.maintenanceClock.start();
		expect(maintenancePrompt).toContain("Lessons workers reported since the last run");
		expect(maintenancePrompt).toContain("Worker reader; task T1;");
		expect(maintenancePrompt).toContain("The optional interactive shell is not installed.");
		expect(await test.server.memoryMaintenance.lessons.list(projectId)).toHaveLength(0);
		const stored = await test.server.manager.memory.read("project", projectId, "shells");
		expect(stored.body).toContain("(T1)");
		const changes = await test.server.manager.memory.history("project", projectId, 10);
		expect(changes).toHaveLength(1);
		expect(changes[0]!.kind).toBe("maintenance");
		expect(changes[0]!.message).toContain("Worker lessons considered: 1");
		const record = await test.server.memoryMaintenance.store.scopeRecord(`project:${projectId}`);
		expect(record.recentRuns[0]).toMatchObject({ trigger: "nightly", outcome: "ok", lessonsConsidered: 1, lessonIds: [queued[0]!.id] });
	});

	workerTest("delivers the real worker report even when the lesson queue cannot be written", async () => {
		const logs: string[] = [];
		const test = await setup({ log: message => { logs.push(message); } });
		const client = await connect(test.server);
		await greet(client);
		const projectId = await addProject(client, test.projectDir);
		await configure(client, projectId);
		await mkdir(join(test.dataDir, "projects", projectId, "worker-lessons.json"));
		test.faux.setResponses(Array.from({ length: 40 }, () => script({ workerAnswer: "## Report\nOutcome: done\nWorth remembering: Use the portable shell." })));
		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "failed-lesson-capture", content: "Delegate the reading." });
		await view.waitForView(value => sawReport(value, "Use the portable shell."));
		await until(async () => logs.some(line => line.includes("worker lesson capture failed")));
		expect((await listWorkers(client, projectId)).workers[0]!.lastReport).toContain("Use the portable shell.");
	});
});

workerTest("link and move a running worker without a second answer or misdirected progress", async () => {
	const test = await setup({ features: HARNESS_FEATURES });
	const client = await connect(test.server);
	await greet(client);
	const projectId = await addProject(client, test.projectDir);
	await configure(client, projectId);
	const { runtime } = await test.server.manager.open(projectId);
	const { conversation } = runtime;
	await runtime.harness.commit(async tx => {
		const board = await openBoard(tx, conversation.id);
		for (const title of ["First", "Second", "Held"]) saveTask(board, {
			task: { title, description: "", acceptance: null, status: "todo", blockedBy: [], blockedReason: null, writeScopes: [] },
			author: "coordinator", now: new Date().toISOString(),
		});
		board.tasks[2]!.ownerThreadId = "other";
	}, BACKGROUND_CONTEXT);
	const link = deferredGate(), move = deferredGate();
	let requests = 0;
	let receipt = "";
	const route = async (request: TranscriptContext, opts: RouteOptions) => {
		const { role, text } = lastMessage(request);
		const call = (name: string, args: JsonObject) => fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
		if (request.messages.some(m => m.role === "system" && systemText(m).includes('You are the worker "reader"'))) {
			requests++;
			if (requests === 1) return call("task_progress", { addResult: "Unassigned." });
			if (requests === 2 || requests === 3) {
				const first = requests === 2;
				await holdUntil(first ? link.promise : move.promise, opts);
				return call("task_progress", { now: "Reading", addResult: first ? "First result." : "Second result." });
			}
			return fauxAssistantMessage("Finished the reading.");
		}
		if (text === "Start") return call("worker_spawn", { id: "reader", task: BRIEF, taskId: null });
		if (/^T\d+$/.test(text)) return call("worker_send", { id: "reader", taskId: text });
		if (role === "toolResult") receipt = text;
		return fauxAssistantMessage("Acknowledged.");
	};
	test.faux.setResponses(Array.from({ length: 40 }, () => route));
	const send = async (content: string) => {
		const sent = await conversation.submit({ type: "input", content, requestId: content }, BACKGROUND_CONTEXT);
		await sent.wait(BACKGROUND_CONTEXT);
		await conversation.waitForIdle(BACKGROUND_CONTEXT);
		return receipt;
	};
	await send("Start");
	await until(async () => requests === 2);
	expect(await send("T9")).toContain('No task "T9"');
	expect(await send("T1")).toContain("Linked worker");
	link.release();
	await until(async () => requests === 3);
	expect(await send("T3")).toContain("belongs to another thread");
	const task = (await runtime.board.get()).tasks[0]!;
	expect(task).toMatchObject({ status: "in_progress", workerIds: ["reader"], activity: { actor: { name: "reader" } }, report: { results: "- First result." } });
	expect(task.live).toBeTruthy();
	expect(await send("T2")).toContain("Linked worker");
	const tasks = (await runtime.board.get()).tasks;
	expect(tasks[0]!.workerIds).toEqual([]);
	expect(tasks[0]!.activity?.actor?.name).not.toBe("reader");
	expect(tasks[1]).toMatchObject({ status: "in_progress", workerIds: ["reader"], activity: { actor: { name: "reader" } } });
	expect(tasks[1]!.live).toBeTruthy();
	// It moved, so it did not finish anything on the first task.
	expect(tasks[0]!.workers).toBeUndefined();
	expect(tasks[1]!.workers).toMatchObject([{ name: "reader", state: "working" }]);
	move.release();
	await until(async () => (await runtime.workers.state()).workers.reader?.status === "idle");
	expect(requests).toBe(4);
	expect((await runtime.board.get()).tasks.map(task => task.workers?.map(worker => worker.state))).toEqual([undefined, ["finished"], undefined]);
	expect((await runtime.board.get()).tasks.map(task => task.report.results)).toEqual(["- First result.", "- Second result.", ""]);
	for (const id of ["T1", "T2"]) {
		const { entries } = await runtime.board.timeline(id);
		expect(entries.some(entry => entry.detail?.includes("Finished the reading."))).toBe(id === "T2");
	}
});

workerTest("browser hand-back wakes an idle worker through its reporter but not a released worker", async () => {
	const { client, runtime, projectId, start } = await workspaceReleaseFixture();
	await start("start-browser-worker");
	const reader = (await runtime.workers.conversation("reader"))!;
	const send = (text: string) => runtime.threads.deliverBrowserHandBack("main", reader.id, undefined, text);
	const transcript = async () => JSON.stringify((await reader.entries({}, 50, undefined, BACKGROUND_CONTEXT)).items);
	await send("Browser returned.");
	await until(async () => (await transcript()).includes("Browser returned."));
	await until(async () => (await listWorkers(client, projectId)).workers[0]?.status === "idle");
	expect(await transcript()).toContain('"systemSender":true');
	await client.request({ type: "conversation.submit", projectId, requestId: "release-browser-worker", content: "Forget the reader." });
	await until(async () => !(await listWorkers(client, projectId)).workers.some(worker => worker.id === "reader" && worker.status !== "done"));
	await send("Late notice.");
	expect(await transcript()).not.toContain("Late notice.");
});
