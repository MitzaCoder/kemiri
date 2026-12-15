import { afterEach, describe, expect, it } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { getPriority } from "node:os";
import { join } from "node:path";
import { AgentExecutionEnv } from "../src/agent-execution-env.ts";
import {
	CommandMeter,
	DEFAULT_NOTABLE_THRESHOLDS,
	EPISODES_FILE_NAME,
	commandProcesses,
	isNotableCommand,
	parseDarwinPressureLevel,
	parseDarwinSwapUsage,
	parseMeminfo,
	parsePressure,
	parseProcessTable,
	receiptLine,
	resolveLowerCommandPriority,
	type CommandSummary,
	type ProcessRow,
	type SystemMemoryReading,
} from "../src/command-meter.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function tempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "kemiri-command-meter-"));
	cleanups.push(() => rm(dir, { recursive: true, force: true }));
	return dir;
}

function row(pid: number, ppid: number, pgid: number, rssMb: number, cpuSeconds: number): ProcessRow {
	return { pid, ppid, pgid, memoryBytes: rssMb * 1024 * 1024, cpuSeconds, priority: 0, name: "bash" };
}

function reading(level: "normal" | "warning" | "critical", availableMb = 500, totalMb = 1000, swapUsedMb = 0): SystemMemoryReading {
	return {
		level,
		source: "test",
		totalBytes: totalMb * 1024 * 1024,
		availableBytes: availableMb * 1024 * 1024,
		swapTotalBytes: 1000 * 1024 * 1024,
		swapUsedBytes: swapUsedMb * 1024 * 1024,
	};
}

function summary(overrides: Partial<CommandSummary> = {}): CommandSummary {
	return {
		id: "cmd-1",
		kind: "shell",
		startedAt: 0,
		endedAt: 1,
		durationMs: 1_000,
		processSamples: 2,
		systemReadings: 2,
		peakProcesses: 1,
		peakMemoryBytes: 50 * 1024 * 1024,
		peakCpuCores: 0.1,
		machineShort: false,
		...overrides,
	};
}

describe("command meter parsing and platform readers", () => {
	it("parses ps rows including CPU time and skips malformed lines", () => {
		const rows = parseProcessTable(
			"  500   1  500  102400 0:03 0 bash\n  501 500 500   51200 1-02:03:04 10 child --with --args\nbad line\n",
		);
		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatchObject({ pid: 500, ppid: 1, pgid: 500, cpuSeconds: 3, priority: 0, name: "bash" });
		expect(rows[0]!.memoryBytes).toBe(100 * 1024 * 1024);
		expect(rows[1]).toMatchObject({ pid: 501, cpuSeconds: 86_400 + 2 * 3_600 + 3 * 60 + 4, priority: 10, name: "child --with --args" });
	});

	it("finds a command's process group plus children that started their own session", () => {
		const rows = [
			row(500, 1, 500, 100, 0),
			row(501, 500, 500, 50, 0),
			row(502, 500, 502, 25, 0),
			row(900, 1, 900, 500, 0),
		];
		const members = commandProcesses(rows, 500).map((entry) => entry.pid).sort();
		expect(members).toEqual([500, 501, 502]);
	});

	it("parses Linux pressure and meminfo, and falls back to available memory", () => {
		const info = parseMeminfo("MemTotal: 1000 kB\nMemAvailable: 80 kB\nSwapTotal: 200 kB\nSwapFree: 150 kB\n");
		expect(info).toEqual({
			totalBytes: 1000 * 1024,
			availableBytes: 80 * 1024,
			swapTotalBytes: 200 * 1024,
			swapUsedBytes: 50 * 1024,
		});
		const pressure = parsePressure("some avg10=12.50 avg60=0.00 avg300=0.00 total=1\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n");
		expect(pressure).toEqual({ someAvg10: 12.5, fullAvg10: 0 });
	});

	it("parses defensive macOS readings quietly", () => {
		expect(parseDarwinPressureLevel("1\n")).toBe("normal");
		expect(parseDarwinPressureLevel("2\n")).toBe("warning");
		expect(parseDarwinPressureLevel("4\n")).toBe("critical");
		expect(parseDarwinPressureLevel("unexpected")).toBeUndefined();
		expect(parseDarwinSwapUsage("total = 2048.00M  used = 1024.50M  free = 1023.50M")).toEqual({
			swapTotalBytes: Math.round(2048 * 1024 ** 2),
			swapUsedBytes: Math.round(1024.5 * 1024 ** 2),
		});
		expect(parseDarwinSwapUsage(undefined)).toEqual({});
	});
});

describe("command meter sampling and episodes", () => {
	it("samples processes, CPU, memory and memory distress; writes an episode and a receipt", async () => {
		const dir = await tempDir();
		let now = 1_000_000;
		let rows: ProcessRow[] = [];
		let memory: SystemMemoryReading | undefined = reading("normal");
		const changes: string[] = [];
		const meter = new CommandMeter({
			dataDir: dir,
			now: () => now,
			readProcesses: async () => rows,
			readSystemMemory: async () => memory,
			autoSample: false,
			onEpisode: (episode, change) => changes.push(`${change}:${episode.id}:${episode.peakLevel}`),
		});
		await meter.open();
		const handle = meter.begin({
			kind: "shell",
			pid: 500,
			startedAt: now,
			agent: { projectId: "p1", projectName: "Demo", conversationId: 7, role: "worker", workerId: "fix-tests", title: "Fix tests" },
		});

		// First sample: ordinary load, memory fine.
		now += 5_000;
		rows = [row(500, 1, 500, 100, 1), row(501, 500, 500, 50, 0.5), row(502, 500, 502, 25, 0)];
		memory = reading("normal", 500, 1000, 0);
		await meter.sample();
		expect(meter.episodes()).toHaveLength(0);
		expect(meter.loadLine()).toContain("Command load: 1 command running");
		expect(meter.loadLine()).toContain("3 processes");
		expect(meter.loadLine()).toContain("175.0 MiB memory");

		// Second sample: command grew and the machine reports warning (available memory 8%).
		now += 5_000;
		rows = [row(500, 1, 500, 200, 3), row(501, 500, 500, 50, 0.5), row(502, 500, 502, 25, 0.5)];
		memory = reading("warning", 80, 1000, 120);
		await meter.sample();
		const open = meter.episodes();
		expect(open).toHaveLength(1);
		expect(open[0]).toMatchObject({ peakLevel: "warning", commandCount: 1 });
		expect(open[0]!.endedBy).toBeUndefined();
		expect(open[0]!.system.minAvailableBytes).toBe(80 * 1024 * 1024);
		expect(open[0]!.system.maxSwapUsedBytes).toBe(120 * 1024 * 1024);
		expect(open[0]!.commands[0]).toMatchObject({
			processes: 3,
			memoryBytes: 275 * 1024 * 1024,
			completed: false,
			agent: { workerId: "fix-tests", projectName: "Demo" },
		});
		expect(open[0]!.commands[0]!.cpuCores).toBeCloseTo(0.5, 5);
		expect(meter.loadLine()).toContain("The machine is short of memory (warning).");
		expect(changes).toEqual(["started:episode-1010000-1:warning"]);

		// Third sample: still short, now critical; the episode escalates.
		now += 5_000;
		memory = reading("critical", 20, 1000, 300);
		await meter.sample();
		expect(meter.episodes()[0]).toMatchObject({ peakLevel: "critical", criticalMs: 0 });
		expect(changes.at(-1)).toBe("updated:episode-1010000-1:critical");

		// Fourth sample: recovered, the episode closes and is persisted.
		now += 5_000;
		memory = reading("normal", 500, 1000, 100);
		await meter.sample();
		const closed = meter.episodes();
		expect(closed).toHaveLength(1);
		expect(closed[0]).toMatchObject({
			endedBy: "recovered",
			durationMs: 10_000,
			peakLevel: "critical",
		});
		expect(closed[0]!.distressMs).toBe(10_000);
		expect(closed[0]!.criticalMs).toBe(5_000);
		expect(closed[0]!.system.minAvailableBytes).toBe(20 * 1024 * 1024);
		expect(closed[0]!.system.maxSwapUsedBytes).toBe(300 * 1024 * 1024);
		expect(closed[0]!.endedAt).toBe(new Date(now).toISOString());
		expect(changes.at(-1)).toBe("ended:episode-1010000-1:critical");

		const stored = JSON.parse(await readFile(join(dir, EPISODES_FILE_NAME), "utf8"));
		expect(stored.episodes).toHaveLength(1);
		expect(stored.episodes[0].id).toBe(closed[0]!.id);

		const result = await handle.end();
		expect(result.durationMs).toBe(20_000);
		expect(result.peakProcesses).toBe(3);
		expect(result.peakMemoryBytes).toBe(275 * 1024 * 1024);
		expect(result.systemReadings).toBe(4);
		expect(result.processSamples).toBe(4);
		expect(result.machineShort).toBe(true);
		const line = receiptLine(result, meter.thresholds);
		expect(line).toContain("Command meter: ran 20s, up to 3 processes, peak 275.0 MiB memory.");
		expect(line).toContain("The machine was short of memory while it ran.");
	});

	it("closes an open episode when the last command ends", async () => {
		const dir = await tempDir();
		let now = 5_000_000;
		const meter = new CommandMeter({
			dataDir: dir,
			now: () => now,
			readProcesses: async () => [row(500, 1, 500, 100, 0)],
			readSystemMemory: async () => reading("critical", 10, 1000, 500),
			autoSample: false,
		});
		await meter.open();
		const handle = meter.begin({ kind: "shell", pid: 500, startedAt: now });
		now += 5_000;
		await meter.sample();
		now += 2_000;
		await handle.end();
		const episodes = meter.episodes();
		expect(episodes).toHaveLength(1);
		expect(episodes[0]).toMatchObject({ endedBy: "commands-ended", durationMs: 2_000, peakLevel: "critical" });
		expect(episodes[0]!.commands[0]).toMatchObject({ completed: true, processes: 1 });
	});

	it("is idle with no commands and degrades quietly when readings are missing or throw", async () => {
		const dir = await tempDir();
		let processReads = 0;
		let memoryReads = 0;
		const idle = new CommandMeter({
			dataDir: dir,
			autoSample: false,
			readProcesses: async () => {
				processReads += 1;
				return [row(1, 1, 1, 1, 0)];
			},
			readSystemMemory: async () => {
				memoryReads += 1;
				return reading("normal");
			},
		});
		await idle.open();
		await idle.sample();
		expect(processReads).toBe(0);
		expect(memoryReads).toBe(0);
		expect(idle.loadLine()).toBeUndefined();

		let now = 9_000_000;
		const missing = new CommandMeter({
			dataDir: dir,
			now: () => now,
			autoSample: false,
			readProcesses: async () => {
				throw new Error("ps missing");
			},
			readSystemMemory: async () => undefined,
		});
		await missing.open();
		const handle = missing.begin({ kind: "shell", pid: 501, startedAt: now });
		now += 5_000;
		await missing.sample();
		const result = await handle.end();
		expect(result.processSamples).toBe(0);
		expect(result.systemReadings).toBe(0);
		expect(missing.episodes()).toHaveLength(0);
		expect(receiptLine(result, DEFAULT_NOTABLE_THRESHOLDS)).toBeUndefined();
	});

	it("tracks per-command CPU from consecutive samples and caps the episode log", async () => {
		const dir = await tempDir();
		let now = 20_000_000;
		let rows = [row(600, 1, 600, 10, 1)];
		let memory = reading("normal");
		const meter = new CommandMeter({
			dataDir: dir,
			now: () => now,
			readProcesses: async () => rows,
			readSystemMemory: async () => memory,
			autoSample: false,
		});
		await meter.open();
		const handle = meter.begin({ kind: "shell", pid: 600, startedAt: now });
		for (let index = 0; index < 8; index += 1) {
			now += 5_000;
			rows = [row(600, 1, 600, 10, 1 + (index + 1) * 2)];
			memory = index % 2 === 0 ? reading("warning") : reading("normal");
			await meter.sample();
		}
		const result = await handle.end();
		expect(result.peakCpuCores).toBeCloseTo(0.4, 5);
		expect(meter.episodes().length).toBeGreaterThanOrEqual(4);
		expect(meter.episodes().every((episode) => episode.version === 1 && episode.commands.length <= 30)).toBe(true);
	});
});

describe("command meter receipt threshold", () => {
	it("gives ordinary commands no extra line, and notable commands one complete line", () => {
		expect(isNotableCommand(summary())).toBe(false);
		expect(receiptLine(summary())).toBeUndefined();

		const long = summary({ durationMs: DEFAULT_NOTABLE_THRESHOLDS.durationMs });
		expect(isNotableCommand(long)).toBe(true);
		expect(receiptLine(long)).toBe(
			"Command meter: ran 10s, up to 1 process, peak 50.0 MiB memory. The machine's memory was not short while it ran.",
		);

		for (const notable of [
			summary({ peakProcesses: DEFAULT_NOTABLE_THRESHOLDS.processes }),
			summary({ peakMemoryBytes: DEFAULT_NOTABLE_THRESHOLDS.memoryBytes }),
			summary({ machineShort: true }),
		]) {
			expect(isNotableCommand(notable)).toBe(true);
			expect(receiptLine(notable)).toContain("Command meter:");
		}
		expect(receiptLine(summary({ machineShort: true, durationMs: 3_000 }))).toContain("short of memory");
		expect(receiptLine(summary({ processSamples: 0, systemReadings: 0, durationMs: 12_000, peakProcesses: 0, peakMemoryBytes: 0 }))).toBe(
			"Command meter: ran 12s.",
		);
	});

	it("reads the backend switch, defaulting to lower priority", () => {
		expect(resolveLowerCommandPriority({})).toBe(true);
		expect(resolveLowerCommandPriority({ KEMIRI_COMMAND_PRIORITY: "off" })).toBe(false);
		expect(resolveLowerCommandPriority({ KEMIRI_COMMAND_PRIORITY: " normal " })).toBe(false);
		expect(resolveLowerCommandPriority({ KEMIRI_COMMAND_PRIORITY: "0" })).toBe(false);
		expect(resolveLowerCommandPriority({ KEMIRI_COMMAND_PRIORITY: "lower" })).toBe(true);
	});
});

describe("AgentExecutionEnv priority and receipt", () => {
	it("runs commands and their children at lower CPU priority, and the switch turns it off", async () => {
		const dir = await tempDir();
		const command = `me=$(ps -o ni= -p $$ | tr -d ' '); kid=$(sh -c 'ps -o ni= -p $$' | tr -d ' '); printf '%s %s' "$me" "$kid"`;
		let output = "";
		const lowered = await new AgentExecutionEnv({ cwd: dir, lowerPriority: true }).exec(command, { onOutput: (text) => { output += text; } }, BACKGROUND_CONTEXT);
		expect(lowered.ok).toBe(true);
		expect(output.trim()).toBe("10 10");

		output = "";
		const normal = await new AgentExecutionEnv({ cwd: dir, lowerPriority: false }).exec(command, { onOutput: (text) => { output += text; } }, BACKGROUND_CONTEXT);
		expect(normal.ok).toBe(true);
		const current = getPriority(0);
		expect(output.trim()).toBe(`${current} ${current}`);

		// argv commands are wrapped through the shell without changing their arguments.
		output = "";
		const argv = await new AgentExecutionEnv({ cwd: dir, lowerPriority: true }).exec(
			["sh", "-c", "ps -o ni= -p $$ | tr -d ' '"],
			{ onOutput: (text) => { output += text; } },
			BACKGROUND_CONTEXT,
		);
		expect(argv.ok).toBe(true);
		expect(output.trim()).toBe("10");
	});

	it("adds the meter line to a notable command's output and leaves an ordinary one alone", async () => {
		const dir = await tempDir();
		const meter = new CommandMeter({
			dataDir: dir,
			sampleIntervalMs: 5,
			thresholds: { durationMs: 0 },
			log: () => undefined,
		});
		await meter.open();
		const env = new AgentExecutionEnv({ cwd: dir, meter, lowerPriority: false });
		let output = "";
		const result = await env.exec("sleep 0.25; printf done", { onOutput: (text) => { output += text; } }, BACKGROUND_CONTEXT);
		expect(result.ok).toBe(true);
		expect(output).toContain("done");
		expect(output).toContain("Command meter:");
		expect(output).toContain("up to ");
		expect(output).toContain("peak ");
		expect(output).toContain("memory");
		await meter.stop();

		// With the default thresholds a short ordinary command adds nothing.
		const ordinary = new CommandMeter({ dataDir: dir, sampleIntervalMs: 5, log: () => undefined });
		await ordinary.open();
		const plainEnv = new AgentExecutionEnv({ cwd: dir, meter: ordinary, lowerPriority: false });
		output = "";
		const plain = await plainEnv.exec("printf hello", { onOutput: (text) => { output += text; } }, BACKGROUND_CONTEXT);
		expect(plain.ok).toBe(true);
		expect(output).toBe("hello");
		await ordinary.stop();
	});
});
