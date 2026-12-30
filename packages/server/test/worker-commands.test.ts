/** What a coordinator learns about a worker's running command and its own unread messages, and a restart after a stop. */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { TranscriptContext } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { JsonObject, SetTimer } from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { sendWaitNote, workerWaitLine } from "../src/worker-waits.ts";
import { WorkersDoc } from "../src/workers.ts";
import { createSetup, entryText, TestClient, ViewClient } from "./support.ts";

const FAUX = { provider: "faux", modelId: "faux-1" };
const MINUTE = 60_000;
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

const until = async (check: () => unknown) => {
	const deadline = Date.now() + 15_000;
	while (!await check()) {
		if (Date.now() > deadline) throw new Error("Timed out waiting for a condition");
		await Bun.sleep(10);
	}
};

/** A worker "builder" runs `command` with the real shell; "tools: [...]" from the owner makes the coordinator call them. */
async function commandWorker(command: string, onTask = false) {
	let now = Date.UTC(2026, 11, 29, 9, 0, 0);
	const test = await createSetup({ now: () => now, setTimer: (() => () => undefined) as SetTimer, commands: { autoSample: false } });
	cleanups.push(test.cleanup);
	const client = await TestClient.open(test.server);
	cleanups.push(async () => client.close());
	await client.hello();
	const added = await client.request({ type: "projects.add", path: test.projectDir });
	if (added.type !== "projects.add") throw new Error(JSON.stringify(added));
	const projectId = added.project.id;
	await client.request({ type: "projects.configure", projectId, coordinatorModel: FAUX, workerModels: [FAUX], checkIns: { enabled: true, intervalMinutes: 10 } });

	/** The user messages of each worker request, newest last. */
	const workerRequests: string[][] = [];
	const answer = Promise.withResolvers<void>();
	const route = async (request: TranscriptContext, options: { signal?: AbortSignal } | undefined) => {
		const text = (message: { content?: unknown } | undefined) => typeof message?.content === "string" ? message.content
			: (message?.content as { text?: string }[] | undefined ?? []).map(part => part.text ?? "").join("");
		const messages = request.messages.filter(message => message.role !== "system");
		const last = messages.at(-1);
		if (/^(?:\[task T1\] )?Run the command\.$/.test(text(messages[0]))) {
			workerRequests.push(messages.filter(message => message.role === "user").map(text));
			if (workerRequests.length === 1) return fauxAssistantMessage([fauxToolCall("bash", { command })], { stopReason: "toolUse" });
			await new Promise<void>(resolve => { options?.signal?.addEventListener("abort", () => resolve(), { once: true }); void answer.promise.then(resolve); });
			return fauxAssistantMessage("## Report\nOutcome: done");
		}
		const tools = last?.role === "user" && text(last).startsWith("tools: ") ? JSON.parse(text(last).slice(7)) as [string, JsonObject][] : [];
		return tools.length === 0 ? fauxAssistantMessage("[quiet]") : fauxAssistantMessage(tools.map(([name, args]) => fauxToolCall(name, args)), { stopReason: "toolUse" });
	};
	test.faux.setResponses(Array.from({ length: 60 }, () => route));
	const view = new ViewClient(client);
	await view.start(projectId);
	const { runtime } = await test.server.manager.open(projectId);
	const results = () => view.view?.entries.filter(entry => entry.kind === "pi.tool-result").map(entryText) ?? [];
	let sequence = 0;
	/** The results of the tools the coordinator calls in one turn. */
	const call = async (...tools: [string, JsonObject][]): Promise<string[]> => {
		const before = results().length;
		await client.request({ type: "conversation.submit", projectId, requestId: `call-${++sequence}`, content: `tools: ${JSON.stringify(tools)}` });
		await until(() => results().length === before + tools.length);
		return results().slice(before);
	};
	const checkIns = () => view.view?.entries.filter(entry => entry.kind === "pi.user" && entryText(entry).startsWith("[check-in]")).map(entryText) ?? [];
	if (onTask) await call(["board", { action: "add_task", title: "Build the shop" }]);
	await call(["worker_spawn", { id: "builder", title: "Build it", task: "Run the command.", isolation: "shared", ...(onTask ? { taskId: "T1" } : {}) }]);
	const record = async () => (await runtime.harness.snapshot(WorkersDoc, runtime.conversation.id, BACKGROUND_CONTEXT))!.workers["builder"]!;
	const conversationId = (await record()).conversationId;
	return {
		test, projectId, runtime, workerRequests, call, record, conversationId, answer,
		advance: (ms: number) => { now += ms; },
		peek: async () => (await call(["worker_peek", { id: "builder" }]))[0]!,
		nextCheckIn: async () => {
			const before = checkIns().length;
			runtime.harness.resume();
			await until(() => checkIns().length > before);
			return checkIns().at(-1)!;
		},
	};
}

describe("a message after worker_stop", () => {
	it("keeps the worker running when the stopped run's reporter finishes late", async () => {
		const s = await commandWorker("sleep 60");
		await until(() => s.test.server.commandMeter.loadLine() !== undefined);
		const { workers } = s.runtime;
		const late = Promise.withResolvers<undefined>();
		const closed: number[] = [];
		const unsavedProof = workers.unsavedProof.bind(workers);
		let reporters = 0;
		workers.unsavedProof = id => ++reporters === 1 ? late.promise : unsavedProof(id);
		await s.call(["worker_stop", { id: "builder" }]);
		await until(() => reporters === 1);
		await s.call(["worker_send", { id: "builder", message: "Skip the build." }]);
		await until(() => s.workerRequests.length === 2);
		workers.closeOfficialAgent = async id => { closed.push(id); };
		late.resolve(undefined);
		await until(async () => (await s.runtime.harness.inspect(BACKGROUND_CONTEXT)).tasks.filter(task => task.record.kind === "aiki.worker-reporter").length === 1);
		expect((await s.record()).status).toBe("running");
		// Closing here would kill the vendor process that already works on the new message.
		expect(closed).toEqual([]);
		expect(s.workerRequests[1]).toContain("Skip the build.");
	}, 30_000);

	it("starts the worker when the stop and the message are called in the same turn", async () => {
		const s = await commandWorker("sleep 60");
		await until(() => s.test.server.commandMeter.loadLine() !== undefined);
		await s.call(["worker_stop", { id: "builder" }], ["worker_send", { id: "builder", message: "Skip the build." }]);
		await until(() => s.workerRequests.length === 2);
		expect(s.workerRequests[1]).toContain("Skip the build.");
		expect((await s.record()).status).toBe("running");
	}, 30_000);
});

const running = (s: Awaited<ReturnType<typeof commandWorker>>) => s.test.server.commandMeter.running(s.projectId, s.conversationId);

describe("a running command in check-ins, worker_peek and worker_send", () => {
	it("says a command is silent and that the coordinator's message is unread behind it", async () => {
		const s = await commandWorker("echo started; sleep 60");
		await until(() => running(s)[0]?.lastOutputAt !== undefined);
		// Young: nothing to say yet, not even right after a message.
		s.advance(30_000);
		expect((await s.call(["worker_send", { id: "builder", message: "Skip the build.", interrupt: true }]))[0]).toBe('Sent to worker "builder". Its report arrives as a message.');
		expect(await s.peek()).not.toMatch(/has run for|unread/);
		s.advance(9.5 * MINUTE);
		const text = await s.nextCheckIn();
		if (process.env["SHOW_CHECK_IN"]) console.log(text);
		const line = "Its command has run for 10m 0s and last printed 10m 0s ago. Your message sent 9m 30s ago is unread until the command ends. worker_stop ends the command and drops unread messages, so send them again after it.";
		expect(text).toContain(`\nbuilder: ${line}\n`);
		expect(text.split(line)).toHaveLength(2);
		expect(await s.peek()).toContain(`\n${line}\n`);
		const [sent] = await s.call(["worker_send", { id: "builder", message: "Really, skip it.", interrupt: true }]);
		expect(sent).toBe('Sent to worker "builder". Its report arrives as a message. Its command has run for 10m 0s and last printed 10m 0s ago. The message is not read until the command ends. worker_stop ends the command and drops unread messages, so send them again after it.');

		// The advice works: the command ends and the next message starts the worker.
		await s.call(["worker_stop", { id: "builder" }], ["worker_send", { id: "builder", message: "Skip it and report." }]);
		await until(() => s.workerRequests.length === 2);
		expect(s.workerRequests[1]).toContain("Skip it and report.");
		expect(s.workerRequests[1]).not.toContain("Skip the build.");
		expect(running(s)).toEqual([]);
		expect(await s.peek()).not.toMatch(/has run for|unread/);
	}, 30_000);

	it("says nothing about a command that keeps printing, until it has run long", async () => {
		const s = await commandWorker("while :; do echo line; sleep 0.02; done");
		const printed = async () => { const before = running(s)[0]?.lastOutputAt ?? 0; s.advance(5 * MINUTE); await until(() => (running(s)[0]?.lastOutputAt ?? 0) > before); };
		await until(() => running(s)[0]?.lastOutputAt !== undefined);
		await printed();
		expect(await s.peek()).not.toContain("has run for");
		expect((await s.call(["worker_send", { id: "builder", message: "One more thing.", interrupt: true }]))[0]).toBe('Sent to worker "builder". Its report arrives as a message.');
		await printed();
		const text = await s.nextCheckIn();
		expect(text).toMatch(/builder: Its command has run for 10m 0s and last printed \S+ ago\. Your message sent 5m 0s ago is unread until the command ends\.\n/);
		expect(text).not.toContain("drops unread messages");
		await s.call(["worker_stop", { id: "builder" }]);
	}, 30_000);
});

describe("the wait line", () => {
	const now = 100 * MINUTE;
	const command = (ran: number, printed?: number, reportsOutput = true) =>
		({ startedAt: now - ran * MINUTE, reportsOutput, ...(printed === undefined ? {} : { lastOutputAt: now - printed * MINUTE }) });

	it("leaves the output out when the worker does not report it", () => {
		expect(workerWaitLine([command(5, undefined, false)], [], now)).toBeUndefined();
		expect(workerWaitLine([command(12, undefined, false)], [], now)).toBe("Its command has run for 12m 0s.");
		expect(sendWaitNote([command(12, undefined, false)], "interrupt", now)).toBe("");
		// A vendor's program reports no commands at all.
		expect(workerWaitLine([], [], now)).toBeUndefined();
		expect(workerWaitLine([], [{ mode: "interrupt", sentAt: now - 4 * MINUTE }], now)).toBe("Your message sent 4m 0s ago is unread.");
	});

	it("names the quietest of several commands and tells interrupts from queued messages", () => {
		expect(workerWaitLine([command(1)], [], now)).toBeUndefined();
		expect(workerWaitLine([command(3)], [], now)).toBe("Its command has run for 3m 0s and printed nothing.");
		expect(workerWaitLine([command(20, 0), command(6)], [], now)).toBe("One of its 2 commands has run for 6m 0s and printed nothing.");
		expect(workerWaitLine([command(1, 0)], [{ mode: "queued", sentAt: now - 5 * MINUTE }, { mode: "queued", sentAt: now - 2 * MINUTE }], now))
			.toBe("2 of your messages queued 5m 0s ago are unread until this run ends.");
		expect(sendWaitNote([command(3)], "queued", now)).toContain("The message is not read until this run ends.");
	});
});

describe("a silent command on the task page", () => {
	it("shows the worker as quiet until it prints again, and sends older apps nothing for it", async () => {
		const go = join(await mkdtemp(join(tmpdir(), "worker-facts-")), "go");
		cleanups.push(() => rm(dirname(go), { recursive: true, force: true }));
		const s = await commandWorker(`echo started; while [ ! -e ${go} ]; do sleep 0.05; done; echo again; sleep 60`, true);
		const connect = async (features: string[]) => {
			const client = await TestClient.open(s.test.server);
			cleanups.push(async () => client.close());
			await client.request({ type: "hello", protocolVersion: 1, client: { name: "test", version: "1", features } });
			return client;
		};
		const [modern, older, oldest] = [await connect(["board-delta", "task-workers"]), await connect(["board-delta"]), await connect([])];
		const boardOf = async (client: TestClient) => {
			const read = await client.request({ type: "board.get", projectId: s.projectId });
			if (read.type !== "board.get") throw new Error(JSON.stringify(read));
			return read.board.tasks.find(task => task.id === "T1")!;
		};
		const boardPushes = (client: TestClient) => client.messages.filter(message => message.type === "board.state" || message.type === "board.delta");
		const workerPush = (state: string, after = modern.messages.length) => modern.waitFor(message => modern.messages.indexOf(message) >= after && message.type === "board.delta" && message.taskWorkers?.some(change => change.workers?.upsert?.some(worker => worker.state === state)) === true, 10_000);
		await until(() => running(s)[0]?.lastOutputAt !== undefined);
		await until(async () => (await boardOf(modern)).workers?.[0]?.pulse?.tool === "bash");
		const worker = (await boardOf(modern)).workers![0]!;
		expect(worker).toMatchObject({ name: "builder", title: "Build it", state: "working", model: FAUX, conversationId: s.conversationId });
		expect((await boardOf(modern)).workerCounts).toMatchObject({ working: 1, active: 1, total: 1 });
		for (const client of [older, oldest]) {
			const task = await boardOf(client);
			expect(task.live).toBeDefined();
			expect("workers" in task || "workerCounts" in task).toBe(false);
		}
		await Bun.sleep(2_500);
		s.advance(30_000);
		expect((await boardOf(modern)).workers?.[0]?.state).toBe("working");

		const before = [older, oldest].map(client => boardPushes(client).length);
		s.advance(3 * MINUTE);
		const silent = workerPush("quiet");
		s.runtime.board.workerWaitChanged(s.conversationId); // The clock of this test is not the one of the timer.
		await silent;
		const quiet = (await boardOf(modern)).workers![0]!;
		expect(quiet).toMatchObject({ state: "quiet", quiet: { kind: "command", text: "Its command has printed nothing" }, runStartedAt: worker.runStartedAt! });
		const printed = workerPush("working");
		await Bun.write(go, "");
		await printed;
		expect((await boardOf(modern)).workers?.[0]).not.toHaveProperty("quiet");
		await Bun.sleep(100);
		expect([older, oldest].map(client => boardPushes(client).length)).toEqual(before);

		await s.call(["worker_stop", { id: "builder" }]);
		await until(async () => (await boardOf(modern)).workers?.[0]?.state === "stopped");
		expect((await boardOf(modern)).workerCounts).toMatchObject({ active: 0, stopped: 1, total: 1 });
	}, 60_000);
});
