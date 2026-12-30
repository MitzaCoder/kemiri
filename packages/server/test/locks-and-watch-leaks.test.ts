import { afterEach, describe, expect, it } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import {
	Harness,
	MemoryStorage,
	type Conversation,
	type ConversationId,
	type ConversationWatch,
	type Registry,
	type ToolExecutionApi,
	type WatchEnd,
} from "@earendil-works/pi-durable";
import { PROTOCOL_VERSION, type ServerMessage } from "@kemiri/protocol";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectActivityService } from "../src/activity.ts";
import { ClientConnection } from "../src/connection.ts";
import { FileCredentialStore } from "../src/credentials.ts";
import { McpService, mcpRoleExtension, type McpProjectBinding } from "../src/mcp.ts";
import { MemoryExtractionService } from "../src/memory-extraction.ts";
import { TaskLiveWatch } from "../src/task-live-watch.ts";
import { WorkerBrowserService } from "../src/worker-browser.ts";
import { fakeMcpServer } from "./mcp-support.ts";
import { createSetup, entryText, TestClient, ViewClient } from "./support.ts";

function deferred<T = void>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

async function resolveWithin<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const TOKEN = "synthetic-mcp-lock-token";

describe("MCP lock isolation and non-blocking prompt rendering", () => {
	it("does not block mcp.list, other projects, or applyAnswer while one project's board.withdraw is slow", async () => {
		const root = await mkdtemp(join(tmpdir(), "kemiri-mcp-lock-"));
		cleanups.push(async () => rm(root, { recursive: true, force: true }));
		const fake = fakeMcpServer(TOKEN);
		cleanups.push(fake.close);

		let now = 1_700_000_000_000;
		const credentials = new FileCredentialStore(join(root, "credentials.json"));
		const mcp = new McpService(root, credentials, () => now);
		cleanups.push(() => mcp.close());
		await mcp.open();

		await mcp.add({ serverId: "notion", name: "Synthetic Notion", url: fake.url });
		await mcp.setToken("notion", TOKEN);
		await mcp.refresh("notion");

		const withdrawEntered = deferred();
		const releaseWithdraw = deferred();
		const projectAConv = new Map<string, ReturnType<typeof mcpRoleExtension>>();
		const registryA = { install(ext: { name: string }) { projectAConv.set(ext.name, ext); } } as unknown as Registry;
		const registryBTools = new Map<string, { tools?: readonly { name: string; execute: Function }[] }>();
		const registryB = { install(ext: { name: string; tools?: readonly { name: string; execute: Function }[] }) { registryBTools.set(ext.name, ext); } } as unknown as Registry;

		const questionsA = new Map<string, string | undefined>();
		const questionsB = new Map<string, string | undefined>();
		let seqA = 0;
		let seqB = 0;

		const bindingA: McpProjectBinding = {
			projectId: "project-a",
			registry: registryA,
			role: () => "coordinator",
			thread: async () => "main",
			board: {
				request: async () => {
					const id = `QA${++seqA}`;
					questionsA.set(id, undefined);
					return id;
				},
				answer: async (id) => questionsA.get(id),
				withdraw: async (id) => {
					withdrawEntered.resolve();
					await releaseWithdraw.promise;
					questionsA.set(id, "withdrawn");
				},
			},
		};
		const bindingB: McpProjectBinding = {
			projectId: "project-b",
			registry: registryB,
			role: () => "coordinator",
			thread: async () => "main",
			board: {
				request: async () => {
					const id = `QB${++seqB}`;
					questionsB.set(id, undefined);
					return id;
				},
				answer: async (id) => questionsB.get(id),
				withdraw: async (id) => {
					questionsB.set(id, "withdrawn");
				},
			},
		};

		const toolsA = new Map<string, { tools?: readonly { name: string; execute: Function }[] }>();
		(registryA as unknown as { install: (ext: { name: string; tools?: readonly { name: string; execute: Function }[] }) => void }).install = (ext) => {
			toolsA.set(ext.name, ext);
		};

		const unbindA = mcp.bind(bindingA);
		const unbindB = mcp.bind(bindingB);
		cleanups.push(async () => {
			unbindA();
			unbindB();
		});

		await mcp.setProject("project-a", [{ serverId: "notion", enabled: true, roles: ["coordinator"] }]);
		await mcp.setProject("project-b", [{ serverId: "notion", enabled: true, roles: ["coordinator"] }]);

		const writeA = toolsA.get(mcpRoleExtension("coordinator").name)!.tools!.find((t) => t.name.endsWith("__write_page"))!;
		const writeB = registryBTools.get(mcpRoleExtension("coordinator").name)!.tools!.find((t) => t.name.endsWith("__write_page"))!;

		// Request an approval in Project A, then expire it.
		const reqA = await writeA.execute({ page: "a" }, { conversationId: 1, callId: "c1" } as ToolExecutionApi, BACKGROUND_CONTEXT);
		expect(JSON.stringify(reqA)).toContain("approval requested (QA1)");
		now += 8 * 24 * 60 * 60_000;

		// Start pruning (which enters Project A's slow board.withdraw).
		const pruning = mcp.pruneApprovals();
		await resolveWithin(withdrawEntered.promise, 1_000, "Project A withdraw entered");

		try {
			// While Project A's board.withdraw is blocked, unrelated operations must not block.
			const listed = await resolveWithin(mcp.list(), 500, "mcp.list during slow Project A withdraw");
			expect(listed.length).toBe(1);

			const updatedB = await resolveWithin(
				mcp.setProject("project-b", [{ serverId: "notion", enabled: true, roles: ["coordinator", "workers"] }]),
				500,
				"setProject(project-b) during slow Project A withdraw",
			);
			expect(updatedB[0]?.roles).toEqual(["coordinator", "workers"]);

			const reqB = await resolveWithin(
				writeB.execute({ page: "b" }, { conversationId: 2, callId: "c2" } as ToolExecutionApi, BACKGROUND_CONTEXT),
				500,
				"Project B tool approval during slow Project A withdraw",
			);
			expect(JSON.stringify(reqB)).toContain("approval requested (QB1)");

			await resolveWithin(
				mcp.applyAnswer("project-b", "QB1", "Approve once"),
				500,
				"applyAnswer during slow Project A withdraw",
			);
		} finally {
			releaseWithdraw.resolve();
		}

		await resolveWithin(pruning, 1_000, "pruneApprovals completion");
		expect(questionsA.get("QA1")).toBe("withdrawn");
	}, 15_000);

	it("does not block mcp.list or other projects while one project's board.request is slow", async () => {
		const root = await mkdtemp(join(tmpdir(), "kemiri-mcp-req-lock-"));
		cleanups.push(async () => rm(root, { recursive: true, force: true }));
		const fake = fakeMcpServer(TOKEN);
		cleanups.push(fake.close);

		const credentials = new FileCredentialStore(join(root, "credentials.json"));
		const mcp = new McpService(root, credentials);
		cleanups.push(() => mcp.close());
		await mcp.open();

		await mcp.add({ serverId: "notion", name: "Synthetic Notion", url: fake.url });
		await mcp.setToken("notion", TOKEN);
		await mcp.refresh("notion");

		const requestEntered = deferred();
		const releaseRequest = deferred();
		const toolsA = new Map<string, { tools?: readonly { name: string; execute: Function }[] }>();
		const toolsB = new Map<string, { tools?: readonly { name: string; execute: Function }[] }>();

		const unbindA = mcp.bind({
			projectId: "project-a",
			registry: { install(ext: { name: string; tools?: readonly { name: string; execute: Function }[] }) { toolsA.set(ext.name, ext); } } as unknown as Registry,
			role: () => "coordinator",
			thread: async () => "main",
			board: {
				request: async () => {
					requestEntered.resolve();
					await releaseRequest.promise;
					return "QA1";
				},
				answer: async () => undefined,
				withdraw: async () => undefined,
			},
		});
		const unbindB = mcp.bind({
			projectId: "project-b",
			registry: { install(ext: { name: string; tools?: readonly { name: string; execute: Function }[] }) { toolsB.set(ext.name, ext); } } as unknown as Registry,
			role: () => "coordinator",
			thread: async () => "main",
			board: {
				request: async () => "QB1",
				answer: async () => undefined,
				withdraw: async () => undefined,
			},
		});
		cleanups.push(async () => {
			unbindA();
			unbindB();
		});

		await mcp.setProject("project-a", [{ serverId: "notion", enabled: true, roles: ["coordinator"] }]);
		await mcp.setProject("project-b", [{ serverId: "notion", enabled: true, roles: ["coordinator"] }]);

		const writeA = toolsA.get(mcpRoleExtension("coordinator").name)!.tools!.find((t) => t.name.endsWith("__write_page"))!;
		const writeB = toolsB.get(mcpRoleExtension("coordinator").name)!.tools!.find((t) => t.name.endsWith("__write_page"))!;

		const pendingA = writeA.execute({ page: "a" }, { conversationId: 1, callId: "c1" } as ToolExecutionApi, BACKGROUND_CONTEXT);
		await resolveWithin(requestEntered.promise, 1_000, "Project A request entered");

		try {
			const listed = await resolveWithin(mcp.list(), 500, "mcp.list during slow Project A request");
			expect(listed.length).toBe(1);

			const reqB = await resolveWithin(
				writeB.execute({ page: "b" }, { conversationId: 2, callId: "c2" } as ToolExecutionApi, BACKGROUND_CONTEXT),
				500,
				"Project B approval during slow Project A request",
			);
			expect(JSON.stringify(reqB)).toContain("approval requested (QB1)");
		} finally {
			releaseRequest.resolve();
		}

		expect(JSON.stringify(await resolveWithin(pendingA, 1_000, "Project A request completion"))).toContain("approval requested (QA1)");
	}, 15_000);

	it("does not block prompt rendering or agent turns on a hung stdio MCP server", async () => {
		const test = await createSetup();
		cleanups.push(test.cleanup);
		const client = await TestClient.open(test.server);
		cleanups.push(async () => client.close());
		await client.hello();

		const added = await client.request({ type: "projects.add", path: test.projectDir });
		if (added.type !== "projects.add") throw new Error("project add failed");
		const projectId = added.project.id;
		await client.request({
			type: "projects.configure",
			projectId,
			coordinatorModel: { provider: "faux", modelId: "faux-1" },
		});

		const mcp = test.server.manager.mcp!;
		await mcp.add({
			serverId: "hung",
			name: "Hung stdio server",
			command: {
				command: process.execPath,
				args: ["-e", "setInterval(() => {}, 60000)"],
				cwd: test.projectDir,
			},
			confirmed: true,
		});
		await mcp.setProject(projectId, [{ serverId: "hung", enabled: true, roles: ["coordinator"] }]);

		// Rendering conversation context must return promptly without waiting for the hung server's 10s-15s timeout.
		const ctx = await resolveWithin(
			client.request({ type: "conversation.context", projectId }),
			2_000,
			"conversation.context with hung stdio MCP server",
		);
		expect(ctx.type).toBe("conversation.context");

		// A coordinator turn must also finish promptly without blocking on the hung stdio server.
		test.faux.setResponses([fauxAssistantMessage("Turn completed quickly")]);
		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({
			type: "conversation.submit",
			projectId,
			requestId: "hung-stdio-turn",
			content: "Reply immediately",
		});
		const done = await resolveWithin(
			view.waitForView((value) => value.entries.some((entry) => entryText(entry).includes("Turn completed quickly"))),
			2_000,
			"coordinator turn with hung stdio MCP server",
		);
		expect(done.entries.some((entry) => entryText(entry).includes("Turn completed quickly"))).toBe(true);
	}, 20_000);
});

describe("WorkerService admission lock isolation", () => {
	it("does not stall Worker B while Worker A waits in waitBrowser", async () => {
		const browserWaitA = deferred();
		const browserEnteredA = deferred();
		let slowConversationId: number | undefined;

		const test = await createSetup({
			createBrowsers: (dataDir) => {
				const service = new WorkerBrowserService({ dataDir, log: () => undefined });
				const originalWait = service.wait.bind(service);
				service.wait = async (projectId, conversationId) => {
					if (slowConversationId === undefined) slowConversationId = conversationId;
					if (conversationId === slowConversationId) {
						browserEnteredA.resolve();
						await browserWaitA.promise;
						return;
					}
					return originalWait(projectId, conversationId);
				};
				return service;
			},
		});
		cleanups.push(test.cleanup);
		const client = await TestClient.open(test.server);
		cleanups.push(async () => client.close());
		await client.hello();

		const added = await client.request({ type: "projects.add", path: test.projectDir });
		if (added.type !== "projects.add") throw new Error("project add failed");
		const projectId = added.project.id;
		await client.request({
			type: "projects.configure",
			projectId,
			coordinatorModel: { provider: "faux", modelId: "faux-1" },
			workerModels: [{ provider: "faux", modelId: "faux-1" }],
		});

		let spawnedA = false;
		let spawnedB = false;
		test.faux.setResponses(
			Array.from({ length: 20 }, () => (request: { messages: readonly { role: string; content: unknown }[] }) => {
				const last = request.messages.at(-1);
				const text = typeof last?.content === "string" ? last.content : JSON.stringify(last?.content ?? "");
				if (text.includes("Spawn A")) {
					if (!spawnedA) {
						spawnedA = true;
						return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "worker-a", task: "Do A", isolation: "shared" })], { stopReason: "toolUse" });
					}
					return fauxAssistantMessage("Spawned A.");
				}
				if (text.includes("Spawn B")) {
					if (!spawnedB) {
						spawnedB = true;
						return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "worker-b", task: "Do B", isolation: "shared" })], { stopReason: "toolUse" });
					}
					return fauxAssistantMessage("Spawned B.");
				}
				if (text.includes("Do A")) return fauxAssistantMessage("## Report\nOutcome: done\nA finished");
				if (text.includes("Do B")) return fauxAssistantMessage("## Report\nOutcome: done\nB finished");
				if (text.includes("worker-b reported")) return fauxAssistantMessage("Saw B report.");
				if (text.includes("worker-a reported")) return fauxAssistantMessage("Saw A report.");
				return fauxAssistantMessage("OK.");
			}),
		);

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "spawn-a", content: "Spawn A" });
		await resolveWithin(browserEnteredA.promise, 3_000, "Worker A entered waitBrowser");

		try {
			await client.request({ type: "conversation.submit", projectId, requestId: "spawn-b", content: "Spawn B" });
			const sawB = await resolveWithin(
				view.waitForView((value) => value.entries.some((entry) => entryText(entry).includes("B finished"))),
				3_000,
				"Worker B delivery and report while Worker A waits for browser",
			);
			expect(sawB.entries.some((entry) => entryText(entry).includes("B finished"))).toBe(true);
		} finally {
			browserWaitA.resolve();
		}
	}, 20_000);

	it("does not stall Worker B while Worker A's worker_forget waits on closeOfficialAgent", async () => {
		const test = await createSetup();
		cleanups.push(test.cleanup);
		const client = await TestClient.open(test.server);
		cleanups.push(async () => client.close());
		await client.hello();

		const added = await client.request({ type: "projects.add", path: test.projectDir });
		if (added.type !== "projects.add") throw new Error("project add failed");
		const projectId = added.project.id;
		await client.request({
			type: "projects.configure",
			projectId,
			coordinatorModel: { provider: "faux", modelId: "faux-1" },
			workerModels: [{ provider: "faux", modelId: "faux-1" }],
		});

		const { runtime } = await test.server.manager.open(projectId);
		const closeEnteredA = deferred();
		const releaseCloseA = deferred();
		const originalClose = runtime.workers.closeOfficialAgent.bind(runtime.workers);
		let targetConvA: number | undefined;
		runtime.workers.closeOfficialAgent = async (conversationId: number) => {
			if (conversationId === targetConvA) {
				closeEnteredA.resolve();
				await releaseCloseA.promise;
				return;
			}
			return originalClose(conversationId);
		};

		let spawnedA = false;
		let forgotA = false;
		test.faux.setResponses(
			Array.from({ length: 20 }, () => (request: { messages: readonly { role: string; content: unknown }[] }) => {
				const last = request.messages.at(-1);
				const text = typeof last?.content === "string" ? last.content : JSON.stringify(last?.content ?? "");
				if (text.includes("Spawn A")) {
					if (!spawnedA) {
						spawnedA = true;
						return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "worker-a", task: "Do A", isolation: "shared" })], { stopReason: "toolUse" });
					}
					return fauxAssistantMessage("Spawned A.");
				}
				if (text.includes("Forget A")) {
					if (!forgotA) {
						forgotA = true;
						return fauxAssistantMessage([fauxToolCall("worker_forget", { id: "worker-a" })], { stopReason: "toolUse" });
					}
					return fauxAssistantMessage("Forgot A.");
				}
				if (text.includes("Do A")) return fauxAssistantMessage("## Report\nOutcome: done\nA done");
				if (text.includes("Do B")) return fauxAssistantMessage("## Report\nOutcome: done\nB done");
				return fauxAssistantMessage("OK.");
			}),
		);

		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "spawn-a", content: "Spawn A" });
		await resolveWithin(
			view.waitForView((value) => value.entries.some((entry) => entryText(entry).includes("A done"))),
			3_000,
			"Worker A finished",
		);
		const list = await runtime.workers.list();
		targetConvA = list.workers.find((w) => w.id === "worker-a")!.conversationId;

		// Start forgetting Worker A (blocks in closeOfficialAgent).
		await client.request({ type: "conversation.submit", projectId, requestId: "forget-a", content: "Forget A" });
		await resolveWithin(closeEnteredA.promise, 3_000, "Worker A entered closeOfficialAgent");

		try {
			// Start a scheduled worker B directly on the same WorkerService while Worker A's forget is blocked.
			const started = await runtime.workers.startScheduledRun({
				scheduleId: "sched-b",
				title: "Worker B",
				brief: "Do B",
				model: { provider: "faux", modelId: "faux-1" },
				thinkingLevel: null,
				isolation: "shared",
				onReport: "record",
				at: Date.now(),
				timezone: "UTC",
			});
			expect(started.ok).toBe(true);
			if (!started.ok) throw new Error(started.message);
			// Wait for Worker B's delivery and report admission to complete while Worker A is still closing!
			// (Main's transcript renders the admitted write after its active worker_forget turn ends, so check WorkersDoc directly.)
			const finishedB = await resolveWithin(
				(async () => {
					while (true) {
						const workerB = (await runtime.workers.list()).workers.find((w) => w.id === started.workerId);
						if (workerB?.status === "done" && workerB.lastReport?.includes("B done")) return workerB;
						await Bun.sleep(20);
					}
				})(),
				3_000,
				"Worker B delivery and report while Worker A closes official agent",
			);
			expect(finishedB.lastReport).toContain("B done");
		} finally {
			releaseCloseA.resolve();
		}
	}, 20_000);
});

describe("Watch listener leaks", () => {
	function makeFakeWatchHandle() {
		const closed = deferred<WatchEnd>();
		let stopped = false;
		const handle = {
			value: {
				conversation: { id: 1, head: null, status: "active", createdAt: 0 },
				entries: [],
				docs: {},
				before: undefined,
			},
			closed: closed.promise,
			start: () => undefined,
			stop: async () => {
				if (!stopped) {
					stopped = true;
					closed.resolve({ kind: "stopped" });
				}
			},
		} as unknown as ConversationWatch;
		return {
			handle,
			isStopped: () => stopped,
			end: (reason: WatchEnd) => {
				stopped = true;
				closed.resolve(reason);
			},
		};
	}

	function createInstrumentedConnection(options: {
		watchHandle: ConversationWatch;
		watchContextImpl: () => Promise<() => Promise<void>>;
	}) {
		let warmListeners = 0;
		let observeDetached = 0;
		const sent: ServerMessage[] = [];
		const conversation = {
			id: 1 as ConversationId,
			watch: async () => options.watchHandle,
		} as unknown as Conversation;
		const runtime = {
			harness: {
				snapshot: async () => undefined,
				observeCommits: () => ({
					detach: () => {
						observeDetached += 1;
					},
				}),
			},
		};
		const manager = {
			store: { isGone: () => false }, deletions: { events: () => [] }, entryHidden: () => false,
			chatPages: { forget: () => {} },
			conversation: async () => ({ conversation, runtime }),
			watchContext: options.watchContextImpl,
			wireImages: { externalize: async (entry: unknown) => entry },
		};
		const requestLog = {
			warmStretches: () => undefined,
			store: {
				onWarmChange: (_listener: () => void) => {
					warmListeners += 1;
					let removed = false;
					return () => {
						if (!removed) {
							removed = true;
							warmListeners -= 1;
						}
					};
				},
			},
		};
		const connection = new ClientConnection({
			manager: manager as never,
			projectFiles: undefined,
			fileWrites: {} as never,
			credentials: {} as never,
			logins: {} as never,
			notifications: { presence: { remove: () => undefined } } as never,
			features: [],
			serverStatus: async () => ({}) as never,
			drain: () => ({ drainingUntil: null, toolCalls: 0 }),
			requestLog: requestLog as never,
			io: {
				send: (msg) => sent.push(msg),
				sendBinary: () => undefined,
				close: () => undefined,
			},
			log: () => undefined,
		});
		return {
			connection,
			sent,
			warmListeners: () => warmListeners,
			observeDetached: () => observeDetached,
		};
	}

	it("releases context watch, warm listener, and commit observer when handle.closed fires", async () => {
		const fakeWatch = makeFakeWatchHandle();
		let contextStopped = 0;
		const { connection, sent, warmListeners, observeDetached } = createInstrumentedConnection({
			watchHandle: fakeWatch.handle,
			watchContextImpl: async () => async () => {
				contextStopped += 1;
			},
		});

		await connection.handle(JSON.stringify({ id: "h1", type: "hello", protocolVersion: PROTOCOL_VERSION }));
		await connection.handle(JSON.stringify({ id: "w1", type: "conversation.watch", projectId: "p1" }));
		expect(warmListeners()).toBe(1);
		expect(contextStopped).toBe(0);

		// End the watch from the harness side (not via unwatch or socket close).
		fakeWatch.end({ kind: "ended" });
		await Bun.sleep(20);

		expect(sent.some((m) => m.type === "conversation.watchEnded")).toBe(true);
		expect(observeDetached()).toBe(1);
		expect(warmListeners()).toBe(0);
		expect(contextStopped).toBe(1);
	});

	it("releases context watch and never leaks onWarmChange when unwatch arrives during await watchContext", async () => {
		const fakeWatch = makeFakeWatchHandle();
		const watchContextGate = deferred<() => Promise<void>>();
		let contextStopped = 0;

		const { connection, sent, warmListeners, observeDetached } = createInstrumentedConnection({
			watchHandle: fakeWatch.handle,
			watchContextImpl: () => watchContextGate.promise,
		});

		await connection.handle(JSON.stringify({ id: "h1", type: "hello", protocolVersion: PROTOCOL_VERSION }));
		const watchCall = connection.handle(JSON.stringify({ id: "w1", type: "conversation.watch", projectId: "p1" }));

		// Wait until conversation.watch response has been sent (while watchContext is still pending).
		await resolveWithin(
			(async () => {
				while (!sent.some((m) => m.type === "conversation.watch")) await Bun.sleep(5);
			})(),
			1_000,
			"conversation.watch response",
		);
		const watchResponse = sent.find((m) => m.type === "conversation.watch") as Extract<ServerMessage, { type: "conversation.watch" }>;
		expect(watchResponse.watchId).toBeTruthy();

		// Unwatch while watchContext is still awaiting.
		await connection.handle(JSON.stringify({ id: "u1", type: "conversation.unwatch", watchId: watchResponse.watchId }));

		// Now let watchContext resolve.
		watchContextGate.resolve(async () => {
			contextStopped += 1;
		});
		await watchCall;
		await Bun.sleep(20);

		expect(fakeWatch.isStopped()).toBe(true);
		expect(observeDetached()).toBe(1);
		expect(contextStopped).toBe(1);
		expect(warmListeners()).toBe(0);
	});

	it("releases context watch and never leaks onWarmChange when socket closes during await watchContext", async () => {
		const fakeWatch = makeFakeWatchHandle();
		const watchContextGate = deferred<() => Promise<void>>();
		let contextStopped = 0;

		const { connection, sent, warmListeners, observeDetached } = createInstrumentedConnection({
			watchHandle: fakeWatch.handle,
			watchContextImpl: () => watchContextGate.promise,
		});

		await connection.handle(JSON.stringify({ id: "h1", type: "hello", protocolVersion: PROTOCOL_VERSION }));
		const watchCall = connection.handle(JSON.stringify({ id: "w1", type: "conversation.watch", projectId: "p1" }));

		await resolveWithin(
			(async () => {
				while (!sent.some((m) => m.type === "conversation.watch")) await Bun.sleep(5);
			})(),
			1_000,
			"conversation.watch response",
		);

		// Close socket while watchContext is still awaiting.
		connection.close();

		// Now let watchContext resolve.
		watchContextGate.resolve(async () => {
			contextStopped += 1;
		});
		await watchCall;
		await Bun.sleep(20);

		expect(fakeWatch.isStopped()).toBe(true);
		expect(observeDetached()).toBe(1);
		expect(contextStopped).toBe(1);
		expect(warmListeners()).toBe(0);
	});

	it("stops handles leaked by stop() during pending conversation.watch in ProjectActivityWatch, MemoryExtractionService, and TaskLiveWatch", async () => {
		// 1. ProjectActivityWatch
		const watchGate1 = deferred<ConversationWatch>();
		let stopped1 = 0;
		let started1 = 0;
		const fakeHandle1 = {
			value: { entries: [], docs: {}, before: false },
			closed: new Promise<WatchEnd>(() => undefined),
			start: () => { started1 += 1; },
			stop: async () => { stopped1 += 1; },
		} as unknown as ConversationWatch;
		const activity = new ProjectActivityService({
			conversation: {
				id: 1 as ConversationId,
				watch: () => watchGate1.promise,
				entries: async () => ({ items: [] }),
			} as unknown as Conversation,
			initial: {
				coordinator: "idle",
				runningWorkers: 0,
				openQuestions: 0,
				backgroundThreads: 0,
				lastReplyAt: null,
				lastReplyEntryId: null,
				runningTool: null,
			},
			onChange: () => undefined,
			log: () => undefined,
		});
		const startActivity = activity.start();
		await Bun.sleep(10);
		await activity.stop();
		watchGate1.resolve(fakeHandle1);
		await startActivity;
		expect(stopped1).toBe(1);
		expect(started1).toBe(0);

		// 2. MemoryExtractionService
		const watchGate2 = deferred<ConversationWatch>();
		let stopped2 = 0;
		let started2 = 0;
		const fakeHandle2 = {
			value: { entries: [], docs: {}, before: false },
			closed: new Promise<WatchEnd>(() => undefined),
			start: () => { started2 += 1; },
			stop: async () => { stopped2 += 1; },
		} as unknown as ConversationWatch;
		const extraction = new MemoryExtractionService({
			conversation: {
				id: 1 as ConversationId,
				watch: () => watchGate2.promise,
				entries: async () => ({ items: [] }),
			} as unknown as Conversation,
			project: () => ({ id: "p1", name: "Test", path: "/tmp", coordinator: { model: null } }) as never,
			memory: {} as never,
			store: {} as never,
			models: {} as never,
			log: () => undefined,
		});
		const startExtraction = extraction.start();
		await Bun.sleep(10);
		await extraction.stop();
		watchGate2.resolve(fakeHandle2);
		await startExtraction;
		expect(stopped2).toBe(1);
		expect(started2).toBe(0);

		// 3. TaskLiveWatch
		const watchGate3 = deferred<ConversationWatch>();
		let stopped3 = 0;
		let started3 = 0;
		const fakeHandle3 = {
			value: { entries: [], docs: {}, before: false },
			closed: new Promise<WatchEnd>(() => undefined),
			start: () => { started3 += 1; },
			stop: async () => { stopped3 += 1; },
		} as unknown as ConversationWatch;
		const fakeHarness = {
			conversation: async () => ({
				id: 7 as ConversationId,
				watch: () => watchGate3.promise,
				entries: async () => ({ items: [] }),
			}),
		} as unknown as Harness;
		const liveWatch = new TaskLiveWatch(fakeHarness, () => undefined, () => undefined);
		liveWatch.sync({
			tasks: [{ id: "T1", status: "in_progress" }],
			taskActivity: {
				T1: {
					sources: {
						"s1": {
							actor: { id: "s1", kind: "worker", name: "w1", threadId: "main", conversationId: 7, runId: "r1" },
							state: "running",
							title: "t",
							since: new Date().toISOString(),
						},
					},
				},
			},
		} as never);
		await Bun.sleep(10);
		const stopLive = liveWatch.stop();
		watchGate3.resolve(fakeHandle3);
		await stopLive;
		expect(stopped3).toBe(1);
		expect(started3).toBe(0);
	});
});
