import { afterEach, describe, expect, it } from "bun:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { type NotificationsAlertEvent } from "@kemiri/protocol";
import {
	COMMAND_MEMORY_FALLBACK_BYTES,
	CommandMemoryAlerts,
	commandMemoryFacts,
	coordinatorThreadForCommand,
	memoryShortageNotification,
	shouldAlertForMemory,
	type CommandMemoryAlertTarget,
} from "../src/command-memory-alerts.ts";
import type { EpisodeCommand, MemoryDistressEpisode, ProcessRow, SystemMemoryReading } from "../src/command-meter.ts";
import { createSetup, entryText, TestClient, ViewClient, type TestSetup } from "./support.ts";

const GiB = 1024 ** 3;
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function command(overrides: Partial<EpisodeCommand> = {}): EpisodeCommand {
	return {
		id: "cmd-1",
		kind: "shell",
		agent: { projectId: "p1", projectName: "Demo", conversationId: 7, role: "worker", workerId: "fix-tests", title: "Fix tests", threadId: "main" },
		startedAt: new Date(1_000_000).toISOString(),
		durationMs: 130_000,
		processes: 15,
		memoryBytes: 31 * GiB,
		cpuCores: 11,
		completed: false,
		...overrides,
	};
}

function episode(overrides: Partial<MemoryDistressEpisode> = {}): MemoryDistressEpisode {
	const baseCommand = overrides.commands?.[0] ?? command();
	return {
		version: 1,
		id: "episode-1",
		startedAt: new Date(1_000_000).toISOString(),
		durationMs: 20_000,
		peakLevel: "critical",
		distressMs: 20_000,
		criticalMs: 20_000,
		system: {
			totalBytes: 64 * GiB,
			minAvailableBytes: 2.8 * GiB,
			swapTotalBytes: 32 * GiB,
			maxSwapUsedBytes: 8 * GiB,
			peakSomeAvg10: 45,
			source: "test",
		},
		commandCount: 1,
		commands: [baseCommand],
		...overrides,
	};
}

function row(pid: number, memoryBytes: number): ProcessRow {
	return { pid, ppid: 1, pgid: pid, memoryBytes, cpuSeconds: 1, priority: 10, name: "bash" };
}

function memory(level: "normal" | "warning" | "critical"): SystemMemoryReading {
	return {
		level,
		source: "test",
		totalBytes: 64 * GiB,
		availableBytes: level === "normal" ? 32 * GiB : 2.8 * GiB,
		swapTotalBytes: 32 * GiB,
		swapUsedBytes: level === "normal" ? 0 : 8 * GiB,
		someAvg10: level === "normal" ? 0 : 45,
	};
}

describe("memory shortage alert qualification", () => {
	it("needs both the machine's distress and a real share of memory in Kemiri commands", () => {
		expect(shouldAlertForMemory(episode())).toBe(true);
		// Under 10% of a 64 GiB machine is not a real share.
		expect(shouldAlertForMemory(episode({ commands: [command({ memoryBytes: 1 * GiB })] }))).toBe(false);
		expect(shouldAlertForMemory(episode({ commands: [command({ memoryBytes: 0 })] }))).toBe(false);
		// Unknown total: only a large absolute use qualifies, and missing readings stay quiet.
		expect(shouldAlertForMemory(episode({ system: { ...episode().system, totalBytes: undefined }, commands: [command({ memoryBytes: 512 * 1024 ** 2 })] }))).toBe(false);
		expect(shouldAlertForMemory(episode({ system: { ...episode().system, totalBytes: undefined }, commands: [command({ memoryBytes: COMMAND_MEMORY_FALLBACK_BYTES })] }))).toBe(true);
		expect(shouldAlertForMemory(episode({ peakLevel: "warning", commands: [command({ memoryBytes: 7 * GiB })] }))).toBe(true);
	});

	it("names the worker, command, processes, memory and machine state in the facts and owner alert", () => {
		const ep = episode();
		const primary = ep.commands[0]!;
		const facts = commandMemoryFacts(ep, primary);
		expect(facts).toContain("[check-in] The machine is short of memory (episode peak: critical for 20s: 2.8 GiB free of 64.0 GiB, 8.0 GiB swapped, pressure avg10 45.0).");
		expect(facts).toContain('Largest agent command: worker "fix-tests" (“Fix tests”), a shell command, running for 2m 10s with 15 processes, 31.0 GiB memory, about 11.0 cores.');
		expect(facts).toContain("Kemiri commands hold 31.0 GiB (48% of memory).");
		expect(facts).toContain("stop the worker with worker_stop");
		expect(coordinatorThreadForCommand(primary)).toBe("main");
		expect(coordinatorThreadForCommand(command({ agent: { ...primary.agent!, role: "coordinator", threadId: "review" } }))).toBe("review");
		expect(coordinatorThreadForCommand(command({ agent: { ...primary.agent!, role: "worker", threadId: "job-1" } }))).toBe("job-1");
		expect(coordinatorThreadForCommand(command({ agent: { ...primary.agent!, role: "thread", threadId: "job-2" } }))).toBe("job-2");

		const notification = memoryShortageNotification(ep, primary);
		expect(notification).toMatchObject({
			kind: "memory_shortage",
			title: "Memory running short · Demo",
			projectId: "p1",
			projectName: "Demo",
			workerId: "fix-tests",
			key: "memory-shortage:episode-1",
			tag: "memory-shortage:episode-1",
		});
		expect(notification?.body).toBe('Worker "fix-tests" is using 31.0 GiB in 15 processes. Check the project for updates.');
		expect(notification?.body).not.toContain("cmd-");
	});

	it("wakes and notifies once per episode, never once per sample, and honors the owner setting", () => {
		const wakes: CommandMemoryAlertTarget[] = [];
		const events: unknown[] = [];
		let ownerOn = true;
		const alerts = new CommandMemoryAlerts({
			notify: event => events.push(event),
			wake: async target => {
				wakes.push(target);
				return true;
			},
			ownerAlertsEnabled: () => ownerOn,
		});
		const ep = episode();
		alerts.onEpisode(ep, "started");
		alerts.onEpisode(ep, "updated");
		alerts.onEpisode(ep, "updated");
		expect(wakes).toHaveLength(1);
		expect(events).toHaveLength(1);
		expect(wakes[0]).toMatchObject({ projectId: "p1", threadId: "main", requestId: "command-memory:episode-1" });
		expect(wakes[0]!.facts).toContain("worker \"fix-tests\"");
		alerts.onEpisode(ep, "ended");
		alerts.onEpisode(episode({ id: "episode-next" }), "started");
		expect(wakes).toHaveLength(2);
		expect(events).toHaveLength(2);

		// A small command never wakes anyone.
		const small = episode({ id: "episode-small", commands: [command({ memoryBytes: 1 * GiB })] });
		alerts.onEpisode(small, "started");
		alerts.onEpisode(small, "updated");
		expect(wakes).toHaveLength(2);
		expect(events).toHaveLength(2);

		// A warning episode that grows into a real share alerts when it qualifies, still only once.
		const growing = episode({ id: "episode-grow", peakLevel: "warning", commands: [command({ memoryBytes: 1 * GiB })] });
		alerts.onEpisode(growing, "started");
		expect(wakes).toHaveLength(2);
		const grown = episode({ id: "episode-grow", peakLevel: "critical", commands: [command({ memoryBytes: 31 * GiB })] });
		alerts.onEpisode(grown, "updated");
		alerts.onEpisode(grown, "updated");
		expect(wakes).toHaveLength(3);
		expect(wakes[2]!.requestId).toBe("command-memory:episode-grow");

		// Turning the owner notification off keeps the coordinator wake-up but sends no alert.
		ownerOn = false;
		const off = episode({ id: "episode-off" });
		alerts.onEpisode(off, "started");
		expect(wakes).toHaveLength(4);
		expect(events).toHaveLength(3);
	});
});

describe("memory shortage alert in the server", () => {
	it("wakes the coordinator once and sends one in-app alert with project and worker names", async () => {
		let now = 1_700_000_000_000;
		let rows: ProcessRow[] = [];
		let reading: SystemMemoryReading | undefined = memory("normal");
		const setup: TestSetup = await createSetup({
			terminals: false,
			commands: {
				autoSample: false,
				now: () => now,
				readProcesses: async () => rows,
				readSystemMemory: async () => reading,
			},
		});
		cleanups.push(() => setup.cleanup());
		const client = await TestClient.open(setup.server);
		cleanups.push(async () => client.close());
		const hello = await client.request({
			type: "hello",
			protocolVersion: 1,
			client: { name: "fixture", features: ["in-app-alerts", "command-memory-alerts"] },
		});
		expect(hello).toMatchObject({ type: "hello", features: expect.arrayContaining(["in-app-alerts", "command-memory-alerts"]) });
		// An older app does not know the kind: it gets no alert live, none in the recent list and no preference for it.
		const older = await TestClient.open(setup.server);
		cleanups.push(async () => older.close());
		await older.request({ type: "hello", protocolVersion: 1, client: { name: "older", features: ["in-app-alerts"] } });
		const project = await client.request({ type: "projects.add", path: setup.projectDir });
		if (project.type !== "projects.add") throw new Error(JSON.stringify(project));
		const projectId = project.project.id;
		const model = { provider: "faux", modelId: "faux-1" };
		expect(await client.request({ type: "projects.configure", projectId, coordinatorModel: model, workerModels: [model] }))
			.toMatchObject({ type: "projects.configure" });
		setup.faux.setResponses(Array.from({ length: 20 }, () => fauxAssistantMessage("Checking the command.")));
		const view = new ViewClient(client);
		await view.start(projectId);

		const meter = setup.server.commandMeter;
		const handle = meter.begin({
			kind: "shell",
			pid: 4242,
			startedAt: now,
			agent: { projectId, projectName: project.project.name, conversationId: 99, role: "worker", workerId: "fix-tests", title: "Fix tests", threadId: "main" },
		});
		// Separate 4 GiB peaks must not add up to a false alarm on a 64 GiB machine.
		const other = meter.begin({ kind: "shell", pid: 3333, startedAt: now,
			agent: { projectId, conversationId: 98, role: "worker", workerId: "previous" } });
		reading = memory("warning");
		rows = [row(3333, 4 * GiB)];
		await meter.sample();
		await other.end();
		now += 5_000;
		rows = [row(4242, 4 * GiB)];
		await meter.sample();
		expect(client.messages.some(message => message.type === "notifications.alert" && message.alert.kind === "memory_shortage")).toBe(false);
		now += 5_000;
		rows = [row(4242, 31 * GiB), { ...row(4243, 2 * GiB), ppid: 4242, pgid: 4242 }];
		reading = memory("critical");
		await meter.sample();

		const alert = await client.waitFor(message => message.type === "notifications.alert" && message.alert.kind === "memory_shortage", 4_000);
		if (alert.type !== "notifications.alert") throw new Error("Expected an alert");
		const event = alert as NotificationsAlertEvent;
		expect(event.alert).toMatchObject({
			kind: "memory_shortage",
			level: "urgent",
			title: `Memory running short · ${project.project.name}`,
			projectId,
			workerId: "fix-tests",
			key: expect.stringContaining("memory-shortage:"),
		});
		expect(event.alert.body).toContain('Worker "fix-tests" is using 33.0 GiB in 2 processes.');
		const recent = await older.request({ type: "notifications.recent", after: 0 });
		if (recent.type !== "notifications.recent") throw new Error(JSON.stringify(recent));
		expect(recent.events.some(entry => entry.type === "alert" && entry.alert.kind === "memory_shortage")).toBe(false);
		expect(older.messages.some(message => message.type === "notifications.alert" && message.alert.kind === "memory_shortage")).toBe(false);
		const current = await client.request({ type: "notifications.recent", after: 0 });
		if (current.type !== "notifications.recent") throw new Error(JSON.stringify(current));
		expect(current.events.some(entry => entry.type === "alert" && entry.alert.kind === "memory_shortage")).toBe(true);

		const seen = await view.waitForView(value =>
			value.entries.some(entry => entryText(entry).startsWith("[check-in] The machine is short of memory")), 4_000);
		const checkIns = seen.entries.filter(entry => entryText(entry).startsWith("[check-in] The machine is short of memory"));
		expect(checkIns).toHaveLength(1);
		expect(entryText(checkIns[0]!)).toContain('Largest agent command: worker "fix-tests"');
		expect(entryText(checkIns[0]!)).toContain("PID 4242, largest process: bash");
		expect(entryText(checkIns[0]!)).toContain("with 2 processes, 33.0 GiB memory");

		// A second sample of the same episode adds nothing.
		now += 5_000;
		await meter.sample();
		await Bun.sleep(50);
		expect(client.messages.filter(message => message.type === "notifications.alert" && message.alert.kind === "memory_shortage")).toHaveLength(1);
		expect(view.view?.entries.filter(entry => entryText(entry).startsWith("[check-in] The machine is short of memory"))).toHaveLength(1);

		reading = memory("normal");
		now += 5_000;
		await meter.sample();
		await handle.end();

		// With the owner notification turned off, a new episode still wakes the coordinator but adds no alert.
		expect(await client.request({ type: "user.settings.set", commandMemoryAlerts: false }))
			.toMatchObject({ type: "user.settings.set", settings: { commandMemoryAlerts: false } });
		const second = meter.begin({
			kind: "shell",
			pid: 5252,
			startedAt: now,
			agent: { projectId, projectName: project.project.name, conversationId: 99, role: "worker", workerId: "fix-tests", title: "Fix tests", threadId: "main" },
		});
		now += 5_000;
		rows = [row(5252, 31 * GiB)];
		reading = memory("critical");
		await meter.sample();
		await view.waitForView(value =>
			value.entries.filter(entry => entryText(entry).startsWith("[check-in] The machine is short of memory")).length === 2, 4_000);
		await Bun.sleep(50);
		expect(client.messages.filter(message => message.type === "notifications.alert" && message.alert.kind === "memory_shortage")).toHaveLength(1);
		reading = memory("normal");
		now += 5_000;
		await meter.sample();
		await second.end();
	});
});
