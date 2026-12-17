import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels, type StreamOptions } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import {
	createRegistry,
	defineExtension,
	defineTool,
	Harness,
	ROOT_CONVERSATION_ID,
	type JsonObject,
	type TaskId,
} from "@earendil-works/pi-durable";
import { describe, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSessionStorage } from "../src/session-schema.ts";
import { DEFAULT_STARTUP_REPLAY_TIMEOUT_MS, RECOVERY_ABORT_NOTE, RECOVERY_NOTE_ENTRY, startupReplayTimeoutMs, StartupRecovery } from "../src/startup-recovery.ts";
import { WORK_FILE } from "../src/work-finished.ts";
import { createSetup, TestClient, ViewClient } from "./support.ts";

async function waitFor(predicate: () => Promise<boolean> | boolean, timeoutMs = 5_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await predicate()) return;
		await Bun.sleep(20);
	}
	throw new Error(`Condition not met within ${timeoutMs}ms`);
}

async function addConfiguredProject(setup: Awaited<ReturnType<typeof createSetup>>) {
	const client = await TestClient.open(setup.server);
	try {
		await client.hello();
		const added = await client.request({ type: "projects.add", path: setup.projectDir });
		if (added.type !== "projects.add") throw new Error(JSON.stringify(added));
		const projectId = added.project.id;
		const model = setup.faux.getModel();
		const configured = await client.request({
			type: "projects.configure",
			projectId,
			coordinatorModel: { provider: model.provider, modelId: model.id },
			workerModels: [{ provider: model.provider, modelId: model.id }],
		});
		if (configured.type !== "projects.configure") throw new Error(JSON.stringify(configured));
		// Open once so the SQLite store and root conversation exist.
		const watched = await client.request({ type: "conversation.watch", projectId });
		if (watched.type !== "conversation.watch") throw new Error(JSON.stringify(watched));
		return projectId;
	} finally {
		client.close();
	}
}

type SyntheticKilledTurn = {
	generationTaskId: number;
	toolTaskIds: number[];
	submissionId: number;
	userEntryId: number;
	assistantEntryId: number;
};

/**
 * Mutate a closed session.sqlite to match a server killed mid-tool-round:
 * a `pi.generation` task in `waiting`, running `pi.tool` tasks with a given `restarts` count,
 * a `submissions` row stuck in `placed`, and `pi.live` pointing at that run.
 */
function injectKilledToolRound(
	sessionPath: string,
	options: {
		restarts: number;
		tools: readonly { name: string; callId: string; args: JsonObject; replay?: "safe" | "unsafe" }[];
	},
): SyntheticKilledTurn {
	const db = new DatabaseSync(sessionPath);
	try {
		const meta = db.prepare("SELECT next_id, next_seq FROM durable_metadata WHERE singleton = 1").get() as {
			next_id: string;
			next_seq: number;
		};
		let nextId = Number(meta.next_id);
		let nextSeq = Number(meta.next_seq);
		const allocId = (type: "entry" | "task" | "submission") => {
			const id = nextId++;
			db.prepare("INSERT INTO record_ids (id, record_type) VALUES (?, ?)").run(id, type);
			return id;
		};

		const userEntryId = allocId("entry");
		const assistantEntryId = allocId("entry");
		const submissionId = allocId("submission");
		const generationTaskId = allocId("task");
		const toolTaskIds = options.tools.map(() => allocId("task"));

		const now = Date.now();
		const userRecord = {
			id: userEntryId,
			conversationId: ROOT_CONVERSATION_ID,
			kind: "kemiri.owner-chat",
			model: [{ role: "user", content: "Save preference and start a worker.", timestamp: now - 10_000 }],
			data: { ownerQuestion: "Save preference and start a worker." },
		};
		const assistantMessage = fauxAssistantMessage(
			options.tools.map((tool) => fauxToolCall(tool.name, tool.args, { id: tool.callId })),
			{ stopReason: "toolUse" },
		);
		const assistantRecord = {
			id: assistantEntryId,
			conversationId: ROOT_CONVERSATION_ID,
			kind: "pi.assistant",
			model: [assistantMessage],
			byTaskId: generationTaskId,
		};

		const commitSeq = nextSeq++;
		db.prepare("INSERT INTO entries (id, conversation_id, head, commit_seq, record) VALUES (?, ?, NULL, ?, ?)").run(
			userEntryId,
			ROOT_CONVERSATION_ID,
			commitSeq,
			JSON.stringify(userRecord),
		);
		db.prepare("INSERT INTO entries (id, conversation_id, head, commit_seq, record) VALUES (?, ?, NULL, ?, ?)").run(
			assistantEntryId,
			ROOT_CONVERSATION_ID,
			commitSeq,
			JSON.stringify(assistantRecord),
		);

		const submissionRecord = {
			id: submissionId,
			conversationId: ROOT_CONVERSATION_ID,
			type: "input",
			requestId: `req-killed-${submissionId}`,
			status: "placed",
			entry: userEntryId,
		};
		db.prepare("INSERT INTO submissions (id, conversation_id, request_id, status, record) VALUES (?, ?, ?, 'placed', ?)").run(
			submissionId,
			ROOT_CONVERSATION_ID,
			submissionRecord.requestId,
			JSON.stringify(submissionRecord),
		);

		const genRecord = {
			id: generationTaskId,
			conversationId: ROOT_CONVERSATION_ID,
			kind: "pi.generation",
			version: 3,
			input: {},
			background: false,
			abortRequested: false,
			state: {
				status: "waiting",
				checkpoint: {
					phase: "tools",
					assistant: assistantEntryId,
					tools: toolTaskIds,
					pending: [],
				},
				on: toolTaskIds,
				policy: "allSettled",
			},
			startedAt: now - 10_000,
		};
		db.prepare(
			"INSERT INTO tasks (id, conversation_id, kind, status, abort_requested, background, record) VALUES (?, ?, 'pi.generation', 'waiting', 0, 0, ?)",
		).run(generationTaskId, ROOT_CONVERSATION_ID, JSON.stringify(genRecord));

		options.tools.forEach((tool, index) => {
			const taskId = toolTaskIds[index]!;
			const toolRecord = {
				id: taskId,
				conversationId: ROOT_CONVERSATION_ID,
				kind: "pi.tool",
				version: 5,
				input: { kind: "model", assistant: assistantEntryId, callId: tool.callId },
				owner: generationTaskId,
				background: false,
				abortRequested: false,
				restarts: options.restarts,
				state: {
					status: "running",
					checkpoint: {
						phase: "execute",
						arguments: tool.args,
						replay: tool.replay ?? "safe",
					},
				},
				startedAt: now - 9_000,
			};
			db.prepare(
				"INSERT INTO tasks (id, conversation_id, kind, status, abort_requested, background, record) VALUES (?, ?, 'pi.tool', 'running', 0, 0, ?)",
			).run(taskId, ROOT_CONVERSATION_ID, JSON.stringify(toolRecord));
		});

		// Replace pi.live with a fresh base pointing at the interrupted run and running tool slots.
		const liveDoc = db.prepare(
			"SELECT id FROM documents WHERE kind = 'pi.live' AND scope_kind = 'conversation' AND owner_id = ? AND retired_at IS NULL",
		).get(ROOT_CONVERSATION_ID) as { id: number };
		const liveValue = {
			run: { taskId: generationTaskId, inputs: [submissionId], turns: 1, first: userEntryId },
			tools: options.tools.map((tool, index) => ({
				callId: tool.callId,
				name: tool.name,
				taskId: toolTaskIds[index]!,
				status: "running",
			})),
		};
		const liveSeq = nextSeq++;
		db.prepare("DELETE FROM document_revisions WHERE document_id = ?").run(liveDoc.id);
		db.prepare("INSERT INTO document_revisions (document_id, seq, kind, version, content) VALUES (?, ?, 'base', 4, ?)").run(
			liveDoc.id,
			liveSeq,
			JSON.stringify(liveValue),
		);

		db.prepare("UPDATE durable_metadata SET next_id = ?, next_seq = ? WHERE singleton = 1").run(String(nextId), nextSeq);

		return { generationTaskId, toolTaskIds, submissionId, userEntryId, assistantEntryId };
	} finally {
		db.close();
	}
}

/** Mutate a closed session.sqlite to leave a `pi.generation` task running in `prepare` (as after a mid-turn kill). */
function injectKilledGeneration(sessionPath: string, restarts: number): { generationTaskId: number; submissionId: number } {
	const db = new DatabaseSync(sessionPath);
	try {
		const meta = db.prepare("SELECT next_id, next_seq FROM durable_metadata WHERE singleton = 1").get() as {
			next_id: string;
			next_seq: number;
		};
		let nextId = Number(meta.next_id);
		let nextSeq = Number(meta.next_seq);
		const allocId = (type: "entry" | "task" | "submission") => {
			const id = nextId++;
			db.prepare("INSERT INTO record_ids (id, record_type) VALUES (?, ?)").run(id, type);
			return id;
		};

		const userEntryId = allocId("entry");
		const submissionId = allocId("submission");
		const generationTaskId = allocId("task");
		const now = Date.now();

		const commitSeq = nextSeq++;
		db.prepare("INSERT INTO entries (id, conversation_id, head, commit_seq, record) VALUES (?, ?, NULL, ?, ?)").run(
			userEntryId,
			ROOT_CONVERSATION_ID,
			commitSeq,
			JSON.stringify({
				id: userEntryId,
				conversationId: ROOT_CONVERSATION_ID,
				kind: "kemiri.owner-chat",
				model: [{ role: "user", content: "Run a long generation.", timestamp: now - 5_000 }],
				data: { ownerQuestion: "Run a long generation." },
			}),
		);
		db.prepare("INSERT INTO submissions (id, conversation_id, request_id, status, record) VALUES (?, ?, ?, 'placed', ?)").run(
			submissionId,
			ROOT_CONVERSATION_ID,
			`req-gen-${submissionId}`,
			JSON.stringify({
				id: submissionId,
				conversationId: ROOT_CONVERSATION_ID,
				type: "input",
				requestId: `req-gen-${submissionId}`,
				status: "placed",
				entry: userEntryId,
			}),
		);
		db.prepare(
			"INSERT INTO tasks (id, conversation_id, kind, status, abort_requested, background, record) VALUES (?, ?, 'pi.generation', 'running', 0, 0, ?)",
		).run(
			generationTaskId,
			ROOT_CONVERSATION_ID,
			JSON.stringify({
				id: generationTaskId,
				conversationId: ROOT_CONVERSATION_ID,
				kind: "pi.generation",
				version: 3,
				input: {},
				background: false,
				abortRequested: false,
				restarts,
				state: { status: "running", checkpoint: { phase: "prepare", attempt: 1 } },
				startedAt: now - 5_000,
			}),
		);

		const liveDoc = db.prepare(
			"SELECT id FROM documents WHERE kind = 'pi.live' AND scope_kind = 'conversation' AND owner_id = ? AND retired_at IS NULL",
		).get(ROOT_CONVERSATION_ID) as { id: number };
		const liveSeq = nextSeq++;
		db.prepare("DELETE FROM document_revisions WHERE document_id = ?").run(liveDoc.id);
		db.prepare("INSERT INTO document_revisions (document_id, seq, kind, version, content) VALUES (?, ?, 'base', 4, ?)").run(
			liveDoc.id,
			liveSeq,
			JSON.stringify({ run: { taskId: generationTaskId, inputs: [submissionId], turns: 0, first: userEntryId } }),
		);
		db.prepare("UPDATE durable_metadata SET next_id = ?, next_seq = ? WHERE singleton = 1").run(String(nextId), nextSeq);
		return { generationTaskId, submissionId };
	} finally {
		db.close();
	}
}

/** Mutate a closed session.sqlite to leave a `submissions` row stuck in `placed` and a stale `pi.live.run` whose task is terminal. */
function injectOrphanedPlacedSubmission(sessionPath: string): { deadTaskId: number; submissionId: number } {
	const db = new DatabaseSync(sessionPath);
	try {
		const meta = db.prepare("SELECT next_id, next_seq FROM durable_metadata WHERE singleton = 1").get() as {
			next_id: string;
			next_seq: number;
		};
		let nextId = Number(meta.next_id);
		let nextSeq = Number(meta.next_seq);
		const allocId = (type: "entry" | "task" | "submission") => {
			const id = nextId++;
			db.prepare("INSERT INTO record_ids (id, record_type) VALUES (?, ?)").run(id, type);
			return id;
		};

		const userEntryId = allocId("entry");
		const submissionId = allocId("submission");
		const deadTaskId = allocId("task");
		const now = Date.now();

		const commitSeq = nextSeq++;
		db.prepare("INSERT INTO entries (id, conversation_id, head, commit_seq, record) VALUES (?, ?, NULL, ?, ?)").run(
			userEntryId,
			ROOT_CONVERSATION_ID,
			commitSeq,
			JSON.stringify({
				id: userEntryId,
				conversationId: ROOT_CONVERSATION_ID,
				kind: "kemiri.owner-chat",
				model: [{ role: "user", content: "Orphaned turn input.", timestamp: now - 60_000 }],
				data: { ownerQuestion: "Orphaned turn input." },
			}),
		);
		db.prepare("INSERT INTO submissions (id, conversation_id, request_id, status, record) VALUES (?, ?, ?, 'placed', ?)").run(
			submissionId,
			ROOT_CONVERSATION_ID,
			`req-orphan-${submissionId}`,
			JSON.stringify({
				id: submissionId,
				conversationId: ROOT_CONVERSATION_ID,
				type: "input",
				requestId: `req-orphan-${submissionId}`,
				status: "placed",
				entry: userEntryId,
			}),
		);
		db.prepare(
			"INSERT INTO tasks (id, conversation_id, kind, status, abort_requested, background, record) VALUES (?, ?, 'pi.generation', 'terminal', 1, 0, ?)",
		).run(
			deadTaskId,
			ROOT_CONVERSATION_ID,
			JSON.stringify({
				id: deadTaskId,
				conversationId: ROOT_CONVERSATION_ID,
				kind: "pi.generation",
				version: 3,
				input: {},
				background: false,
				abortRequested: true,
				state: { status: "terminal", outcome: { status: "aborted" } },
				startedAt: now - 60_000,
			}),
		);

		const liveDoc = db.prepare(
			"SELECT id FROM documents WHERE kind = 'pi.live' AND scope_kind = 'conversation' AND owner_id = ? AND retired_at IS NULL",
		).get(ROOT_CONVERSATION_ID) as { id: number };
		const liveSeq = nextSeq++;
		db.prepare("DELETE FROM document_revisions WHERE document_id = ?").run(liveDoc.id);
		db.prepare("INSERT INTO document_revisions (document_id, seq, kind, version, content) VALUES (?, ?, 'base', 4, ?)").run(
			liveDoc.id,
			liveSeq,
			JSON.stringify({ run: { taskId: deadTaskId, inputs: [submissionId], turns: 1, first: userEntryId } }),
		);
		db.prepare("UPDATE durable_metadata SET next_id = ?, next_seq = ? WHERE singleton = 1").run(String(nextId), nextSeq);
		return { deadTaskId, submissionId };
	} finally {
		db.close();
	}
}

describe("startup crash recovery", () => {
	test("killed turn with waiting generation and two running tool tasks at restarts 3 watches within 1s and ends aborted", async () => {
		const setup = await createSetup({ terminals: false });
		const projectId = await addConfiguredProject(setup);
		const sessionPath = setup.server.manager.store.sessionPath(projectId);
		const workPath = join(setup.server.manager.store.projectDir(projectId), WORK_FILE);

		// Stop server cleanly, then inject the exact crashed-turn SQLite state and stale work.json.
		await setup.server.stop();
		const injected = injectKilledToolRound(sessionPath, {
			restarts: 3,
			tools: [
				{
					name: "memory_write",
					callId: "call-memory-1",
					args: {
						scope: "global",
						fileId: "preferences",
						heading: "Defaults",
						text: "Prefer concise summaries.",
						title: "Preferences",
						summary: "Synthetic preference topic.",
						create: true,
					},
					replay: "safe",
				},
				{
					name: "worker_spawn",
					callId: "call-worker-1",
					args: {
						id: "synth-worker",
						task: "Inspect synthetic fixture.",
						isolation: "shared",
						taskId: null,
					},
					replay: "safe",
				},
			],
		});
		await writeFile(
			workPath,
			JSON.stringify({ version: 1, busySince: "2026-01-01T00:00:00.000Z", lastReply: "Earlier answer." }),
		);

		await setup.restart();
		const client = await TestClient.open(setup.server);
		try {
			await client.hello();

			// conversation.watch MUST answer within 1 second without blocking on recovery.
			const startedAt = performance.now();
			const watch = new ViewClient(client);
			await watch.start(projectId);
			const watchMs = performance.now() - startedAt;
			expect(watchMs).toBeLessThan(1_000);

			// All three tasks must end aborted.
			const { runtime } = await setup.server.manager.open(projectId);
			await waitFor(async () => {
				const tasks = await Promise.all(
					[injected.generationTaskId, ...injected.toolTaskIds].map((id) =>
						runtime.harness.getTask(id as TaskId, BACKGROUND_CONTEXT),
					),
				);
				return tasks.every((task) => task?.state.status === "terminal");
			}, 5_000);

			for (const id of [injected.generationTaskId, ...injected.toolTaskIds]) {
				const task = await runtime.harness.getTask(id as TaskId, BACKGROUND_CONTEXT);
				expect(task?.state).toMatchObject({ status: "terminal", outcome: { status: "aborted" } });
			}

			// Plain note left in the transcript.
			const finalView = await watch.waitForView(
				(view) =>
					view.entries.some(
						(entry) =>
							entry.kind === RECOVERY_NOTE_ENTRY &&
							(entry.data as { text?: string } | undefined)?.text === RECOVERY_ABORT_NOTE,
					) && (view.docs["pi.live"] as { run?: unknown } | undefined)?.run === undefined,
				5_000,
			);
			expect((finalView.docs["pi.live"] as { run?: unknown } | undefined)?.run).toBeUndefined();

			// Stuck "placed" submission settled, not stuck.
			const sub = await runtime.harness.submission(injected.submissionId as never, BACKGROUND_CONTEXT);
			const subStatus = await sub?.status(BACKGROUND_CONTEXT);
			expect(subStatus?.status).toBe("unanswered");

			// Stale busySince cleared in work.json.
			await waitFor(async () => {
				const raw = JSON.parse(await readFile(workPath, "utf8")) as { busySince: string | null };
				return raw.busySince === null;
			}, 2_000);

			// Neither side-effecting tool replayed.
			const workers = await runtime.workers.list();
			expect(workers.workers).toHaveLength(0);
			const globalMemory = await setup.server.manager.memory.list("global", undefined);
			expect(globalMemory.some((topic) => topic.fileId === "preferences")).toBe(false);

			// conversation.submit works cleanly afterwards.
			setup.faux.setResponses([fauxAssistantMessage("Fresh answer after recovery.")]);
			const submitted = await client.request({
				type: "conversation.submit",
				projectId,
				requestId: "after-recovery",
				content: "Are you responsive now?",
			});
			expect(submitted.type).toBe("conversation.submit");
			await watch.waitForView((view) =>
				view.entries.some((entry) => entry.kind === "pi.assistant" && JSON.stringify(entry).includes("Fresh answer after recovery.")),
			);
		} finally {
			client.close();
		}
	}, 15_000);

	test("killed turn already past pi-durable's default restartLimit (restarts 6) still aborts cleanly instead of faulting", async () => {
		const setup = await createSetup({ terminals: false });
		const projectId = await addConfiguredProject(setup);
		const sessionPath = setup.server.manager.store.sessionPath(projectId);

		await setup.server.stop();
		const injected = injectKilledToolRound(sessionPath, {
			restarts: 6,
			tools: [
				{
					name: "memory_read",
					callId: "call-read-1",
					args: { fileId: "missing" },
					replay: "safe",
				},
			],
		});

		await setup.restart();
		const { runtime } = await setup.server.manager.open(projectId);
		await waitFor(async () => {
			const tasks = await Promise.all(
				[injected.generationTaskId, ...injected.toolTaskIds].map((id) =>
					runtime.harness.getTask(id as TaskId, BACKGROUND_CONTEXT),
				),
			);
			return tasks.every((task) => task?.state.status === "terminal");
		}, 5_000);

		for (const id of [injected.generationTaskId, ...injected.toolTaskIds]) {
			const task = await runtime.harness.getTask(id as TaskId, BACKGROUND_CONTEXT);
			expect(task?.state).toMatchObject({ status: "terminal", outcome: { status: "aborted" } });
		}
	}, 15_000);

	test("replayed hanging tool task below restart cap is bounded by timeout while watch and submit answer immediately", async () => {
		const dir = await mkdtemp(join(tmpdir(), "kemiri-recovery-tool-"));
		try {
			const sessionPath = join(dir, "session.sqlite");
			const faux = fauxProvider();
			const models = createModels();
			models.setProvider(faux.provider);
			const model = faux.getModel();

			let toolRuns = 0;
			let toolAborted = false;
			const createHangingRegistry = () => {
				const registry = createRegistry();
				registry.install(
					defineExtension({
						name: "synthetic-hanging-tool",
						tools: [
							defineTool({
								name: "slow_probe",
								description: "Synthetic replay-safe tool that hangs until aborted.",
								parameters: { type: "object", properties: {} },
								replay: "safe",
								execute: async (_args, _api, context) => {
									toolRuns += 1;
									await new Promise<void>((_, reject) => {
										const signal = context.abortSignal;
										if (signal?.aborted) {
											toolAborted = true;
											reject(signal.reason);
											return;
										}
										signal?.addEventListener(
											"abort",
											() => {
												toolAborted = true;
												reject(signal.reason);
											},
											{ once: true },
										);
									});
									return { output: [{ type: "text", text: "never reached" }] };
								},
							}),
						],
					}),
				);
				return registry;
			};

			// Create and close an initialized store first.
			{
				const storage = await openSessionStorage(sessionPath);
				const harness = await Harness.open(storage, { models, registry: createHangingRegistry() }, BACKGROUND_CONTEXT);
				const root = await harness.root(BACKGROUND_CONTEXT);
				await root.configure({ model: { provider: model.provider, modelId: model.id } }, BACKGROUND_CONTEXT);
				await harness.close(BACKGROUND_CONTEXT);
			}

			// Inject a killed turn at restarts 0 (becomes 1 on open, below cap 3).
			const injected = injectKilledToolRound(sessionPath, {
				restarts: 0,
				tools: [{ name: "slow_probe", callId: "call-slow-1", args: {}, replay: "safe" }],
			});

			// Reopen with a tight 200ms startup replay timeout.
			const storage = await openSessionStorage(sessionPath);
			const harness = await Harness.open(storage, { models, registry: createHangingRegistry() }, BACKGROUND_CONTEXT);
			const recovery = new StartupRecovery({
				harness,
				conversationIds: () => [ROOT_CONVERSATION_ID],
				restartCap: 3,
				timeoutMs: 200,
				log: () => undefined,
			});
			try {
				await recovery.prepare();
				const root = await harness.root(BACKGROUND_CONTEXT);

				// Watch answers immediately with stored state BEFORE recovery runs.
				const watchStart = performance.now();
				const watch = await root.watch(BACKGROUND_CONTEXT);
				expect(performance.now() - watchStart).toBeLessThan(200);
				expect((watch.value.docs["pi.live"] as { run?: { taskId: number } } | undefined)?.run?.taskId).toBe(
					injected.generationTaskId,
				);

				recovery.scheduleStart();

				// Wait until the hanging tool starts replaying, then verify submit answers immediately (queued).
				await waitFor(() => toolRuns === 1, 2_000);
				faux.setResponses([fauxAssistantMessage("Answered after timeout recovery.")]);
				const submitStart = performance.now();
				const queued = await root.submit(
					{ type: "input", content: "Follow-up during recovery", requestId: "during-recovery" },
					BACKGROUND_CONTEXT,
				);
				expect(performance.now() - submitStart).toBeLessThan(200);
				expect((await queued.status(BACKGROUND_CONTEXT)).status).toBe("queued");

				// After 200ms timeout, hanging tool and waiting generation end aborted, note lands, and queued input runs.
				await waitFor(async () => {
					const gen = await harness.getTask(injected.generationTaskId as TaskId, BACKGROUND_CONTEXT);
					const tool = await harness.getTask(injected.toolTaskIds[0]! as TaskId, BACKGROUND_CONTEXT);
					return gen?.state.status === "terminal" && tool?.state.status === "terminal";
				}, 5_000);

				expect(toolAborted).toBe(true);
				expect((await harness.getTask(injected.generationTaskId as TaskId, BACKGROUND_CONTEXT))?.state).toMatchObject({
					status: "terminal",
					outcome: { status: "aborted" },
				});
				expect((await harness.getTask(injected.toolTaskIds[0]! as TaskId, BACKGROUND_CONTEXT))?.state).toMatchObject({
					status: "terminal",
					outcome: { status: "aborted" },
				});

				await waitFor(async () => {
					const page = await root.entries({ order: "descending" }, 20, undefined, BACKGROUND_CONTEXT);
					const hasNote = page.items.some(
						(entry) =>
							entry.kind === RECOVERY_NOTE_ENTRY &&
							(entry.data as { text?: string; reason?: string } | undefined)?.text === RECOVERY_ABORT_NOTE &&
							(entry.data as { reason?: string } | undefined)?.reason === "timeout",
					);
					const hasAnswer = page.items.some(
						(entry) => entry.kind === "pi.assistant" && JSON.stringify(entry).includes("Answered after timeout recovery."),
					);
					return hasNote && hasAnswer;
				}, 5_000);

				await watch.stop();
			} finally {
				recovery.stop();
				await harness.close(BACKGROUND_CONTEXT);
			}
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}, 15_000);

	test("a replayed turn that keeps committing progress is not aborted by the timeout, a stalled one still is", async () => {
		const dir = await mkdtemp(join(tmpdir(), "kemiri-recovery-progress-"));
		try {
			const sessionPath = join(dir, "session.sqlite");
			const faux = fauxProvider();
			const models = createModels();
			models.setProvider(faux.provider);
			const model = faux.getModel();
			let toolAborted = false;
			const createHangingRegistry = () => {
				const registry = createRegistry();
				registry.install(defineExtension({ name: "synthetic-slow-tool", tools: [defineTool({
					name: "slow_probe", description: "Synthetic replay-safe tool that hangs until aborted.", parameters: { type: "object", properties: {} }, replay: "safe",
					execute: async (_args, _api, context) => {
						await new Promise<void>((_, reject) => context.abortSignal?.addEventListener("abort", () => { toolAborted = true; reject(context.abortSignal!.reason); }, { once: true }));
						return { output: [{ type: "text", text: "never reached" }] };
					},
				})] }));
				return registry;
			};
			{
				const storage = await openSessionStorage(sessionPath);
				const harness = await Harness.open(storage, { models, registry: createHangingRegistry() }, BACKGROUND_CONTEXT);
				await (await harness.root(BACKGROUND_CONTEXT)).configure({ model: { provider: model.provider, modelId: model.id } }, BACKGROUND_CONTEXT);
				await harness.close(BACKGROUND_CONTEXT);
			}
			const injected = injectKilledToolRound(sessionPath, { restarts: 0, tools: [{ name: "slow_probe", callId: "call-slow-2", args: {}, replay: "safe" }] });
			const storage = await openSessionStorage(sessionPath);
			const harness = await Harness.open(storage, { models, registry: createHangingRegistry() }, BACKGROUND_CONTEXT);
			const recovery = new StartupRecovery({ harness, conversationIds: () => [ROOT_CONVERSATION_ID], restartCap: 3, timeoutMs: 300, log: () => undefined });
			try {
				await recovery.prepare();
				recovery.scheduleStart();
				const toolId = injected.toolTaskIds[0]! as TaskId;
				const terminal = async () => (await harness.getTask(toolId, BACKGROUND_CONTEXT))?.state.status === "terminal";
				// Progress in the replayed conversation for well over the limit (900 ms against 300 ms).
				for (let beat = 0; beat < 15; beat++) {
					await harness.commit(async tx => { await tx.appendEntry(ROOT_CONVERSATION_ID, { kind: "test.progress", data: { beat } }); }, BACKGROUND_CONTEXT);
					await Bun.sleep(60);
					expect(await terminal()).toBe(false);
				}
				expect(toolAborted).toBe(false);
				// Once the progress stops, the quiet turn is aborted as before.
				await waitFor(terminal, 5_000);
				expect(toolAborted).toBe(true);
			} finally {
				recovery.stop();
				await harness.close(BACKGROUND_CONTEXT);
			}
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}, 15_000);

	test("the default replay limit is minutes and can be set with KEMIRI_STARTUP_REPLAY_TIMEOUT_MS", () => {
		expect(DEFAULT_STARTUP_REPLAY_TIMEOUT_MS).toBeGreaterThanOrEqual(300_000);
		expect(startupReplayTimeoutMs({})).toBe(DEFAULT_STARTUP_REPLAY_TIMEOUT_MS);
		expect(startupReplayTimeoutMs({ KEMIRI_STARTUP_REPLAY_TIMEOUT_MS: "90000" })).toBe(90_000);
		for (const bad of ["", "0", "-5", "soon", "1.5"]) expect(startupReplayTimeoutMs({ KEMIRI_STARTUP_REPLAY_TIMEOUT_MS: bad })).toBe(DEFAULT_STARTUP_REPLAY_TIMEOUT_MS);
	});

	test("replayed stalling pi.generation task below restart cap is bounded by timeout while watch and submit answer immediately", async () => {
		let releaseStalledProvider: (() => void) | undefined;
		let providerCalls = 0;
		const hangingProvider = fauxProvider({ provider: "stall-provider", models: [{ id: "stall-1" }] });
		const baseStream = hangingProvider.provider.streamSimple.bind(hangingProvider.provider);
		const wrappedProvider = {
			...hangingProvider.provider,
			streamSimple(model: Parameters<typeof baseStream>[0], context: Parameters<typeof baseStream>[1], options?: StreamOptions) {
				providerCalls += 1;
				if (providerCalls === 1) {
					const inner = baseStream(model, context, options);
					return {
						async *[Symbol.asyncIterator]() {
							await new Promise<void>((resolve) => {
								releaseStalledProvider = resolve;
								options?.signal?.addEventListener("abort", () => resolve(), { once: true });
							});
							if (options?.signal?.aborted) throw options.signal.reason;
							for await (const event of inner) yield event;
						},
						async result() {
							await new Promise<void>((resolve) => {
								releaseStalledProvider = resolve;
								options?.signal?.addEventListener("abort", () => resolve(), { once: true });
							});
							if (options?.signal?.aborted) throw options.signal.reason;
							return inner.result();
						},
					} as unknown as ReturnType<typeof baseStream>;
				}
				return baseStream(model, context, options);
			},
		};

		const setup = await createSetup({
			terminals: false,
			startupRecovery: { restartCap: 3, timeoutMs: 250 },
			configureModels: (models) => models.setProvider(wrappedProvider),
		});

		const client = await TestClient.open(setup.server);
		let projectId: string;
		try {
			await client.hello();
			const added = await client.request({ type: "projects.add", path: setup.projectDir });
			if (added.type !== "projects.add") throw new Error(JSON.stringify(added));
			projectId = added.project.id;
			const configured = await client.request({
				type: "projects.configure",
				projectId,
				coordinatorModel: { provider: "stall-provider", modelId: "stall-1" },
				workerModels: [{ provider: "stall-provider", modelId: "stall-1" }],
			});
			if (configured.type !== "projects.configure") throw new Error(JSON.stringify(configured));
			await client.request({ type: "conversation.watch", projectId });
		} finally {
			client.close();
		}

		const sessionPath = setup.server.manager.store.sessionPath(projectId);
		await setup.server.stop();
		const injected = injectKilledGeneration(sessionPath, 0);
		// Queue responses before restart so startup recovery's replayed generation (call 1) consumes the first entry
		// even if it resumes during startup, and the submitted follow-up (call 2) always receives the second.
		hangingProvider.setResponses([
			fauxAssistantMessage("Never sent"),
			fauxAssistantMessage("Recovered cleanly on next turn."),
		]);

		await setup.restart();
		const restartedClient = await TestClient.open(setup.server);
		try {
			await restartedClient.hello();
			const watchStart = performance.now();
			const watch = new ViewClient(restartedClient);
			await watch.start(projectId);
			expect(performance.now() - watchStart).toBeLessThan(1_000);

			// Submit while the replayed generation is stalling: must answer immediately.
			const submitStart = performance.now();
			const submitted = await restartedClient.request({
				type: "conversation.submit",
				projectId,
				requestId: "submit-while-stalled",
				content: "New prompt during recovery",
			});
			expect(performance.now() - submitStart).toBeLessThan(1_000);
			expect(submitted.type).toBe("conversation.submit");

			// Wait for timeout recovery to abort the stalled generation and run the submitted follow-up.
			const { runtime } = await setup.server.manager.open(projectId);
			await waitFor(async () => {
				const gen = await runtime.harness.getTask(injected.generationTaskId as TaskId, BACKGROUND_CONTEXT);
				return gen?.state.status === "terminal";
			}, 5_000);
			expect((await runtime.harness.getTask(injected.generationTaskId as TaskId, BACKGROUND_CONTEXT))?.state).toMatchObject({
				status: "terminal",
				outcome: { status: "aborted" },
			});

			await watch.waitForView(
				(view) =>
					view.entries.some(
						(entry) =>
							entry.kind === RECOVERY_NOTE_ENTRY &&
							(entry.data as { text?: string } | undefined)?.text === RECOVERY_ABORT_NOTE,
					) &&
					view.entries.some(
						(entry) =>
							entry.kind === "pi.assistant" &&
							JSON.stringify(entry).includes("Recovered cleanly on next turn."),
					),
				5_000,
			);
		} finally {
			releaseStalledProvider?.();
			restartedClient.close();
		}
	}, 15_000);

	test("startup clears orphaned placed submission, stale pi.live.run, and stale work.json busySince without bogus notification", async () => {
		const sent: unknown[] = [];
		const setup = await createSetup({
			terminals: false,
			workFinished: { minWorkMs: 1, quietMs: 25 },
			notifications: {
				send: async (request) => {
					sent.push(request);
					return { status: 201, message: null };
				},
			},
		});
		const projectId = await addConfiguredProject(setup);
		const sessionPath = setup.server.manager.store.sessionPath(projectId);
		const workPath = join(setup.server.manager.store.projectDir(projectId), WORK_FILE);

		await setup.server.stop();
		const { submissionId } = injectOrphanedPlacedSubmission(sessionPath);
		await writeFile(
			workPath,
			JSON.stringify({ version: 1, busySince: "2026-01-01T00:00:00.000Z", lastReply: "Old reply." }),
		);

		await setup.restart();
		const client = await TestClient.open(setup.server);
		try {
			await client.hello();
			const watch = new ViewClient(client);
			await watch.start(projectId);
			const initial = watch.view!;

			// Stale pi.live.run is cleared before watch sees it: conversation is immediately idle.
			expect((initial.docs["pi.live"] as { run?: unknown } | undefined)?.run).toBeUndefined();

			// Orphaned placed submission is settled as unanswered.
			const { runtime } = await setup.server.manager.open(projectId);
			const sub = await runtime.harness.submission(submissionId as never, BACKGROUND_CONTEXT);
			expect((await sub?.status(BACKGROUND_CONTEXT))?.status).toBe("unanswered");

			// Stale busySince is cleared in work.json, and no bogus work_finished push goes out.
			await waitFor(async () => {
				const raw = JSON.parse(await readFile(workPath, "utf8")) as { busySince: string | null };
				return raw.busySince === null;
			}, 2_000);
			await Bun.sleep(80);
			expect(sent).toHaveLength(0);

			// Submitting works cleanly right away.
			setup.faux.setResponses([fauxAssistantMessage("Not busy anymore.")]);
			const submitted = await client.request({
				type: "conversation.submit",
				projectId,
				requestId: "after-orphan-cleanup",
				content: "Hello again",
			});
			expect(submitted.type).toBe("conversation.submit");
			if (submitted.type === "conversation.submit") expect(submitted.status).toBe("placed");
		} finally {
			client.close();
		}
	}, 15_000);

	test("side-effecting tools declare replay unsafe and concurrent global memory_write + worker_spawn never deadlocks", async () => {
		const setup = await createSetup({ terminals: false });
		const projectId = await addConfiguredProject(setup);
		const { runtime } = await setup.server.manager.open(projectId);

		const tools = new Map(runtime.registry.snapshot().tools().map(({ tool }) => [tool.name, tool.replay ?? "unsafe"]));
		for (const unsafeTool of [
			"memory_write",
			"memory_archive",
			"worker_spawn",
			"worker_send",
			"worker_stop",
			"worker_forget",
			"schedule_save",
			"schedule_delete",
			"schedule_run",
			"coordinator_start",
			"thread_start",
			"thread_stop",
			"thread_archive",
			"thread_send",
			"app_publish",
			"app_unpublish",
			"app_start",
			"app_stop",
			"board",
		]) {
			if (tools.has(unsafeTool)) expect([unsafeTool, tools.get(unsafeTool)]).toEqual([unsafeTool, "unsafe"]);
		}
		for (const safeTool of [
			"memory_search",
			"memory_read",
			"worker_peek",
			"worker_list",
			"thread_list",
			"thread_peek",
			"schedule_list",
			"artifact_save",
			"artifact_read",
			"history",
			"thread_finish",
			"project_turn",
		]) {
			if (tools.has(safeTool)) expect([safeTool, tools.get(safeTool)]).toEqual([safeTool, "safe"]);
		}

		// Live regression check: calling global memory_write and worker_spawn in the same parallel tool round must not deadlock.
		setup.faux.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("memory_write", {
						scope: "global",
						fileId: "parallel-pref",
						heading: "Style",
						text: "Use synthetic examples.",
						title: "Parallel pref",
						summary: "Synthetic test topic.",
						create: true,
					}),
					fauxToolCall("worker_spawn", {
						id: "parallel-worker",
						task: "Reply immediately.",
						isolation: "shared",
						taskId: null,
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Worker done."),
			fauxAssistantMessage("Both tools completed cleanly."),
		]);

		const client = await TestClient.open(setup.server);
		try {
			await client.hello();
			const watch = new ViewClient(client);
			await watch.start(projectId);
			await client.request({
				type: "conversation.submit",
				projectId,
				requestId: "parallel-no-deadlock",
				content: "Run both tools together.",
			});
			await watch.waitForView(
				(view) =>
					view.entries.some(
						(entry) =>
							entry.kind === "pi.assistant" && JSON.stringify(entry).includes("Both tools completed cleanly."),
					),
				5_000,
			);
		} finally {
			client.close();
		}
	}, 15_000);
});
