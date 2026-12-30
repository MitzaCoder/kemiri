/**
 * The command meter: measures what running agent commands cost and whether the machine's memory is distressed.
 *
 * It follows the disk watcher's shape (`disks.ts`): a small server-wide monitor, private JSON state in the data
 * directory, plain formatting helpers, and no blocking. It never stops, refuses or caps a command. While at least one
 * agent command runs, it samples every five seconds: each command's processes, CPU and memory, plus the system's own
 * memory-shortage signal. When no agent command runs, it does nothing.
 *
 * Linux readings come from `ps`, `/proc/pressure/memory` (PSI) and `/proc/meminfo`. macOS readings use `ps`, the
 * `kern.memorystatus_vm_pressure_level` sysctl, `vm_stat` and `vm.swapusage`; those macOS readings are built
 * defensively and are unverified on a Mac. A missing reading degrades quietly to no reading, never an error or a cap.
 */
import { serverSettings } from "./server-settings.ts";
import { childEnvironment } from "./child-environment.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { formatBytes } from "./disks.ts";
import { errorMessage } from "./errors.ts";
import { existsSync, mkdirSync } from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

export const COMMAND_PRIORITY_ENV = "KEMIRI_COMMAND_PRIORITY";
export const DEFAULT_SAMPLE_INTERVAL_MS = 5_000;
export const DEFAULT_NOTABLE_DURATION_MS = 10_000;
export const DEFAULT_NOTABLE_PROCESSES = 4;
export const DEFAULT_NOTABLE_MEMORY_BYTES = 1024 ** 3;
export const EPISODES_FILE_NAME = "command-episodes.json";
export const MAX_EPISODES = 100;
const MAX_EPISODE_COMMANDS = 30;

/** The backend switch: lower CPU priority is on unless `KEMIRI_COMMAND_PRIORITY` says off/normal/0/false. */
export function resolveLowerCommandPriority(env: Readonly<Record<string, string | undefined>> = serverSettings): boolean {
	const raw = env[COMMAND_PRIORITY_ENV]?.trim().toLowerCase();
	return raw !== "off" && raw !== "normal" && raw !== "0" && raw !== "false";
}

export type MemoryDistressLevel = "normal" | "warning" | "critical";

/** One row of the system process table, normalized across Linux and macOS. */
export type ProcessRow = {
	pid: number;
	ppid: number;
	pgid: number;
	memoryBytes: number;
	cpuSeconds: number;
	priority: number;
	name: string;
};

/** What the system's own memory-shortage signal says, plus the numbers behind it when available. */
export type SystemMemoryReading = {
	level: MemoryDistressLevel;
	source: string;
	totalBytes?: number;
	availableBytes?: number;
	swapTotalBytes?: number;
	swapUsedBytes?: number;
	someAvg10?: number;
	fullAvg10?: number;
};

export type ProcessReader = () => Promise<readonly ProcessRow[] | undefined>;
export type SystemMemoryReader = () => Promise<SystemMemoryReading | undefined>;

export type CommandAgent = {
	projectId: string;
	projectName?: string;
	conversationId: number;
	role?: "worker" | "coordinator" | "thread";
	workerId?: string;
	threadId?: string;
	title?: string;
};

export type CommandAgentSource = CommandAgent | (() => Promise<CommandAgent | undefined>);

export type EpisodeCommand = {
	/** Only on live samples, never stored. No command arguments or shell text. */
	rootPid?: number;
	largestProcess?: string;
	id: string;
	kind: "shell" | "argv";
	agent?: CommandAgent;
	startedAt: string;
	endedAt?: string;
	durationMs: number;
	processes: number;
	memoryBytes: number;
	cpuCores: number;
	completed: boolean;
};

export type MemoryDistressEpisode = {
	version: 1;
	id: string;
	startedAt: string;
	endedAt?: string;
	durationMs: number;
	peakLevel: Exclude<MemoryDistressLevel, "normal">;
	distressMs: number;
	criticalMs: number;
	system: {
		totalBytes?: number;
		minAvailableBytes?: number;
		swapTotalBytes?: number;
		maxSwapUsedBytes?: number;
		peakSomeAvg10?: number;
		peakFullAvg10?: number;
		source?: string;
	};
	commandCount: number;
	/** The largest commands observed during the episode, biggest memory first. */
	commands: EpisodeCommand[];
	endedBy?: "recovered" | "commands-ended";
};

export type EpisodeChange = "started" | "updated" | "ended";

export type NotableThresholds = {
	durationMs: number;
	processes: number;
	memoryBytes: number;
};

export const DEFAULT_NOTABLE_THRESHOLDS: Readonly<NotableThresholds> = Object.freeze({
	durationMs: DEFAULT_NOTABLE_DURATION_MS,
	processes: DEFAULT_NOTABLE_PROCESSES,
	memoryBytes: DEFAULT_NOTABLE_MEMORY_BYTES,
});

export type CommandSummary = {
	id: string;
	kind: "shell" | "argv";
	agent?: CommandAgent;
	startedAt: number;
	endedAt: number;
	durationMs: number;
	processSamples: number;
	systemReadings: number;
	peakProcesses: number;
	peakMemoryBytes: number;
	peakCpuCores: number;
	machineShort: boolean;
};

/** A command that has not ended, as `running()` reports it. */
export type RunningCommand = {
	startedAt: number;
	/** Whether the caller streams the output; without it nothing is known about silence. */
	reportsOutput: boolean;
	/** When it last printed; undefined before its first output. */
	lastOutputAt?: number;
};

type ActiveCommand = {
	reportsOutput: boolean;
	lastOutputAt?: number;
	id: string;
	kind: "shell" | "argv";
	pid?: number;
	pidFile?: string;
	startedAt: number;
	agent?: CommandAgent;
	agentReady: Promise<CommandAgent | undefined>;
	lastCpuSeconds?: number;
	lastSampleAt?: number;
	latest?: { processes: number; memoryBytes: number; cpuCores: number; at: number };
	processSamples: number;
	systemReadings: number;
	peakProcesses: number;
	peakMemoryBytes: number;
	peakCpuCores: number;
	machineShort: boolean;
	ended: boolean;
	endedAt?: number;
	summary?: CommandSummary;
};

type OpenEpisodeCommand = {
	id: string;
	kind: "shell" | "argv";
	agent?: CommandAgent;
	startedAtMs: number;
	endedAtMs?: number;
	processes: number;
	memoryBytes: number;
	cpuCores: number;
};

type OpenEpisode = {
	id: string;
	startedAtMs: number;
	lastSampleAt: number;
	currentLevel: Exclude<MemoryDistressLevel, "normal">;
	peakLevel: Exclude<MemoryDistressLevel, "normal">;
	distressMs: number;
	criticalMs: number;
	system: MemoryDistressEpisode["system"];
	commands: Map<string, OpenEpisodeCommand>;
};

type EpisodeListener = (episode: MemoryDistressEpisode, change: EpisodeChange, liveCommands: EpisodeCommand[]) => void;

export type CommandMeterOptions = {
	dataDir: string;
	sampleIntervalMs?: number;
	thresholds?: Partial<NotableThresholds>;
	now?: () => number;
	readProcesses?: ProcessReader;
	readSystemMemory?: SystemMemoryReader;
	/** For tests: sample only when `sample()` is called. */
	autoSample?: boolean;
	/** T654 attaches here for the immediate coordinator wake-up and owner notification. */
	onEpisode?: EpisodeListener;
	log?: (message: string) => void;
};

/** One running command's handle, used by `AgentExecutionEnv` around a tool call. */
export type CommandHandle = {
	readonly id: string;
	readonly pidFile?: string;
	/** The command printed something. */
	output(): void;
	end(): Promise<CommandSummary>;
};

// --- shell-visible helpers --------------------------------------------------------------------------------------

/** Shell single-quote escaping for the pid-file path. */
export function shellQuote(value: string): string {
	return `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * Wraps a command so the spawned shell records its own PID for the meter (and, when enabled, lowers its CPU priority
 * with `renice`, which children inherit). The command's own text and exit status are preserved; the preamble writes
 * nothing to stdout or stderr and fails quietly.
 */
export function wrapCommand(
	command: string | readonly string[],
	options: { pidFile?: string; lowerPriority: boolean; shell?: string },
): string | readonly string[] {
	if (Array.isArray(command) && command.length === 0) return command;
	const preamble: string[] = [];
	if (options.pidFile !== undefined) preamble.push(`printf '%s\\n' "$$" > ${shellQuote(options.pidFile)} 2>/dev/null || true`);
	if (options.lowerPriority) preamble.push("renice -n 10 -p $$ >/dev/null 2>&1 || true");
	if (preamble.length === 0) return command;
	const prefix = `${preamble.join("; ")}; `;
	if (typeof command === "string") return `${prefix}${command}`;
	const shell = options.shell ?? (existsSync("/bin/bash") ? "/bin/bash" : existsSync("/bin/sh") ? "/bin/sh" : "sh");
	return [shell, "-c", `${prefix}exec "$@"`, "kemiri-command", ...command];
}

// --- process table and system memory readers --------------------------------------------------------------------

function parseCpuSeconds(token: string): number | undefined {
	const trimmed = token.trim();
	if (trimmed.length === 0) return undefined;
	const dash = trimmed.indexOf("-");
	const days = dash >= 0 ? Number(trimmed.slice(0, dash)) : 0;
	const clock = dash >= 0 ? trimmed.slice(dash + 1) : trimmed;
	if (!Number.isFinite(days) || days < 0) return undefined;
	const parts = clock.split(":").map(Number);
	if (parts.some((part) => !Number.isFinite(part) || part < 0)) return undefined;
	if (parts.length === 3) return days * 86_400 + parts[0]! * 3_600 + parts[1]! * 60 + parts[2]!;
	if (parts.length === 2) return days * 86_400 + parts[0]! * 60 + parts[1]!;
	if (parts.length === 1) return days * 86_400 + parts[0]!;
	return undefined;
}

/** Parses `ps -o pid=,ppid=,pgid=,rss=,time=,ni=,comm=` output. Malformed rows are skipped. */
export function parseProcessTable(text: string): ProcessRow[] {
	const rows: ProcessRow[] = [];
	for (const line of text.split(/\r?\n/)) {
		const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(-?\d+)\s+(.*)$/.exec(line);
		if (match === null) continue;
		const cpuSeconds = parseCpuSeconds(match[5]!);
		if (cpuSeconds === undefined) continue;
		const pid = Number(match[1]);
		const ppid = Number(match[2]);
		const pgid = Number(match[3]);
		const rssKb = Number(match[4]);
		const priority = Number(match[6]);
		if (![pid, ppid, pgid, rssKb, priority].every(Number.isFinite)) continue;
		rows.push({
			pid,
			ppid,
			pgid,
			memoryBytes: Math.max(0, rssKb) * 1024,
			cpuSeconds,
			priority,
			name: match[7]!.trim(),
		});
	}
	return rows;
}

/** The shell's process group plus descendants found by walking parents (catches a `setsid` child). */
export function commandProcesses(rows: readonly ProcessRow[], rootPid: number): ProcessRow[] {
	const root = rows.find((row) => row.pid === rootPid);
	const pgid = root?.pgid ?? rootPid;
	const included = new Set<number>();
	for (const row of rows) if (row.pid === rootPid || row.pgid === pgid) included.add(row.pid);
	if (included.size === 0) return [];
	let changed = true;
	while (changed) {
		changed = false;
		for (const row of rows) {
			if (!included.has(row.pid) && included.has(row.ppid)) {
				included.add(row.pid);
				changed = true;
			}
		}
	}
	return rows.filter((row) => included.has(row.pid));
}

export type ParsedProcessSummary = { largestProcess: string; processes: number; memoryBytes: number; cpuSeconds: number };

export function summarizeCommandProcesses(rows: readonly ProcessRow[], rootPid: number): ParsedProcessSummary | undefined {
	const members = commandProcesses(rows, rootPid);
	if (members.length === 0) return undefined;
	let memoryBytes = 0;
	let cpuSeconds = 0;
	for (const member of members) {
		memoryBytes += member.memoryBytes;
		cpuSeconds += member.cpuSeconds;
	}
	const largest = members.reduce((a, b) => a.memoryBytes >= b.memoryBytes ? a : b);
	return { processes: members.length, memoryBytes, cpuSeconds, largestProcess: largest.name.split("/").at(-1) ?? "" };
}

export function parseMeminfo(text: string): { totalBytes?: number; availableBytes?: number; swapTotalBytes?: number; swapUsedBytes?: number } {
	const read = (name: string): number | undefined => {
		const match = new RegExp(`^${name}:\\s+(\\d+)\\s*kB`, "m").exec(text);
		if (match === null) return undefined;
		const value = Number(match[1]);
		return Number.isFinite(value) ? value * 1024 : undefined;
	};
	const totalBytes = read("MemTotal");
	const availableBytes = read("MemAvailable");
	const swapTotalBytes = read("SwapTotal");
	const swapFreeBytes = read("SwapFree");
	return {
		...(totalBytes === undefined ? {} : { totalBytes }),
		...(availableBytes === undefined ? {} : { availableBytes }),
		...(swapTotalBytes === undefined ? {} : { swapTotalBytes }),
		...(swapTotalBytes !== undefined && swapFreeBytes !== undefined
			? { swapUsedBytes: Math.max(0, swapTotalBytes - swapFreeBytes) }
			: {}),
	};
}

export function parsePressure(text: string): { someAvg10?: number; fullAvg10?: number } {
	const line = (prefix: string): string | undefined => {
		const match = new RegExp(`^${prefix}\\s+(.+)$`, "m").exec(text);
		return match?.[1];
	};
	const average = (raw: string | undefined): number | undefined => {
		if (raw === undefined) return undefined;
		const match = /avg10=([\d.]+)/.exec(raw);
		if (match === null) return undefined;
		const value = Number(match[1]);
		return Number.isFinite(value) ? value : undefined;
	};
	return {
		...(average(line("some")) === undefined ? {} : { someAvg10: average(line("some")) }),
		...(average(line("full")) === undefined ? {} : { fullAvg10: average(line("full")) }),
	};
}

/** Linux: PSI memory pressure first, with available memory as a fallback signal and numbers. */
export function classifyLinuxMemory(
	info: ReturnType<typeof parseMeminfo> | undefined,
	pressure: ReturnType<typeof parsePressure> | undefined,
): SystemMemoryReading | undefined {
	if (info === undefined && pressure === undefined) return undefined;
	const someAvg10 = pressure?.someAvg10;
	const fullAvg10 = pressure?.fullAvg10;
	let level: MemoryDistressLevel = "normal";
	if (someAvg10 !== undefined || fullAvg10 !== undefined) {
		const some = someAvg10 ?? 0;
		const full = fullAvg10 ?? 0;
		if (some >= 40 || full >= 10) level = "critical";
		else if (some >= 10 || full >= 2) level = "warning";
	}
	if (info?.totalBytes !== undefined && info.availableBytes !== undefined && info.totalBytes > 0) {
		const fraction = info.availableBytes / info.totalBytes;
		if (fraction < 0.05) level = "critical";
		else if (fraction < 0.10 && level === "normal") level = "warning";
	}
	const sources: string[] = [];
	if (pressure !== undefined) sources.push("psi");
	if (info !== undefined) sources.push("meminfo");
	return {
		level,
		source: sources.join("+"),
		...(info?.totalBytes === undefined ? {} : { totalBytes: info.totalBytes }),
		...(info?.availableBytes === undefined ? {} : { availableBytes: info.availableBytes }),
		...(info?.swapTotalBytes === undefined ? {} : { swapTotalBytes: info.swapTotalBytes }),
		...(info?.swapUsedBytes === undefined ? {} : { swapUsedBytes: info.swapUsedBytes }),
		...(someAvg10 === undefined ? {} : { someAvg10 }),
		...(fullAvg10 === undefined ? {} : { fullAvg10 }),
	};
}

async function runTextCapture(command: readonly string[], timeoutMs = 2_500): Promise<string | undefined> {
	let child: ReturnType<typeof Bun.spawn>;
	try {
		child = Bun.spawn([...command], {
			env: childEnvironment(),
			stdin: "ignore",
			stdout: "pipe",
			stderr: "ignore",
		});
	} catch {
		return undefined;
	}
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<undefined>((resolve) => {
		timer = setTimeout(() => {
			try {
				child.kill();
			} catch {
				// Already gone.
			}
			resolve(undefined);
		}, timeoutMs);
		timer.unref?.();
	});
	const output = new Response(child.stdout as ReadableStream).text().catch(() => "");
	try {
		const result = await Promise.race([
			Promise.all([child.exited, output]).then(([code, text]) => (code === 0 ? text : undefined)),
			timeout,
		]);
		return result;
	} catch {
		return undefined;
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

export async function readLinuxSystemMemory(): Promise<SystemMemoryReading | undefined> {
	const [meminfo, pressure] = await Promise.all([
		readFile("/proc/meminfo", "utf8").catch(() => undefined),
		readFile("/proc/pressure/memory", "utf8").catch(() => undefined),
	]);
	if (meminfo === undefined && pressure === undefined) return undefined;
	return classifyLinuxMemory(
		meminfo === undefined ? undefined : parseMeminfo(meminfo),
		pressure === undefined ? undefined : parsePressure(pressure),
	);
}

export function parseDarwinPressureLevel(text: string | undefined): MemoryDistressLevel | undefined {
	if (text === undefined) return undefined;
	const trimmed = text.trim().toLowerCase();
	if (trimmed === "1" || trimmed === "normal") return "normal";
	if (trimmed === "2" || trimmed === "warning") return "warning";
	if (trimmed === "4" || trimmed === "critical") return "critical";
	return undefined;
}

/** Parses `total = 2048.00M used = 1024.00M free = 1024.00M` from `sysctl vm.swapusage`. */
export function parseDarwinSwapUsage(text: string | undefined): { swapTotalBytes?: number; swapUsedBytes?: number } {
	if (text === undefined) return {};
	const read = (name: string): number | undefined => {
		const match = new RegExp(`${name}\\s*=\\s*([\\d.]+)\\s*([KMGTP]?)`, "i").exec(text);
		if (match === null) return undefined;
		const amount = Number(match[1]);
		if (!Number.isFinite(amount)) return undefined;
		const unit = match[2]?.toUpperCase() ?? "";
		const scale = unit === "T" ? 1024 ** 4 : unit === "G" ? 1024 ** 3 : unit === "M" ? 1024 ** 2 : unit === "K" ? 1024 : 1;
		return Math.round(amount * scale);
	};
	const swapTotalBytes = read("total");
	const swapUsedBytes = read("used");
	return {
		...(swapTotalBytes === undefined ? {} : { swapTotalBytes }),
		...(swapUsedBytes === undefined ? {} : { swapUsedBytes }),
	};
}

/** Rough macOS available memory from `vm_stat`: free plus inactive and speculative pages. */
export function parseDarwinVmStat(text: string | undefined): { totalBytes?: number; availableBytes?: number } {
	if (text === undefined) return {};
	let pageSize = 4096;
	const sizeMatch = /page size of (\d+) bytes/.exec(text);
	if (sizeMatch !== null) {
		const value = Number(sizeMatch[1]);
		if (Number.isFinite(value) && value > 0) pageSize = value;
	}
	const pages = (label: RegExp): number | undefined => {
		const match = label.exec(text);
		if (match === null) return undefined;
		const value = Number(match[1]);
		return Number.isFinite(value) ? value : undefined;
	};
	const free = pages(/Pages free:\s+(\d+)/);
	const inactive = pages(/Pages inactive:\s+(\d+)/) ?? 0;
	const speculative = pages(/Pages speculative:\s+(\d+)/) ?? 0;
	if (free === undefined) return {};
	return { availableBytes: (free + inactive + speculative) * pageSize };
}

export async function readDarwinSystemMemory(): Promise<SystemMemoryReading | undefined> {
	const [levelText, totalText, swapText, vmText] = await Promise.all([
		runTextCapture(["sysctl", "-n", "kern.memorystatus_vm_pressure_level"], 1_500),
		runTextCapture(["sysctl", "-n", "hw.memsize"], 1_500),
		runTextCapture(["sysctl", "-n", "vm.swapusage"], 1_500),
		runTextCapture(["vm_stat"], 1_500),
	]);
	const level = parseDarwinPressureLevel(levelText);
	const vm = parseDarwinVmStat(vmText);
	const swap = parseDarwinSwapUsage(swapText);
	const total = totalText === undefined ? undefined : Number(totalText.trim());
	if (level === undefined && vm.totalBytes === undefined && vm.availableBytes === undefined && swap.swapTotalBytes === undefined && (total === undefined || !Number.isFinite(total))) {
		return undefined;
	}
	return {
		level: level ?? "normal",
		source: level === undefined ? "darwin-vm_stat" : "darwin-pressure-level",
		...(total !== undefined && Number.isFinite(total) ? { totalBytes: total } : {}),
		...(vm.availableBytes === undefined ? {} : { availableBytes: vm.availableBytes }),
		...(swap.swapTotalBytes === undefined ? {} : { swapTotalBytes: swap.swapTotalBytes }),
		...(swap.swapUsedBytes === undefined ? {} : { swapUsedBytes: swap.swapUsedBytes }),
	};
}

/**
 * macOS memory footprint enrichment. `top -l 1 -stats pid,mem` is the best portable attempt at physical footprint
 * (including compressed memory); it is unverified on a Mac, so any unexpected output is ignored and `ps` RSS stays.
 */
export function parseDarwinTopMemory(text: string): Map<number, number> | undefined {
	const result = new Map<number, number>();
	let inTable = false;
	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (trimmed.length === 0) continue;
		if (!inTable) {
			if (/^PID\s+MEM$/i.test(trimmed)) inTable = true;
			continue;
		}
		const match = /^(\d+)\s+([\d.]+)\s*([KMGTP])?B?[+-]?$/i.exec(trimmed);
		if (match === null) continue;
		const pid = Number(match[1]);
		const amount = Number(match[2]);
		const unit = match[3]?.toUpperCase();
		if (!Number.isFinite(pid) || !Number.isFinite(amount) || unit === undefined) continue;
		const scale = unit === "T" ? 1024 ** 4 : unit === "G" ? 1024 ** 3 : unit === "M" ? 1024 ** 2 : unit === "K" ? 1024 : 1;
		result.set(pid, Math.round(amount * scale));
	}
	return result.size > 0 ? result : undefined;
}

export async function readProcessTable(): Promise<ProcessRow[] | undefined> {
	const args = process.platform === "darwin"
		? ["-ax", "-o", "pid=,ppid=,pgid=,rss=,time=,ni=,comm="]
		: ["-A", "-o", "pid=,ppid=,pgid=,rss=,time=,ni=,comm="];
	const text = await runTextCapture(["ps", ...args]);
	if (text === undefined) return undefined;
	const rows = parseProcessTable(text);
	if (rows.length === 0) return undefined;
	if (process.platform === "darwin") {
		const top = await runTextCapture(["top", "-l", "1", "-stats", "pid,mem"], 2_500);
		if (top !== undefined) {
			const footprints = parseDarwinTopMemory(top);
			if (footprints !== undefined) {
				for (const row of rows) {
					const footprint = footprints.get(row.pid);
					if (footprint !== undefined && footprint > row.memoryBytes) row.memoryBytes = footprint;
				}
			}
		}
	}
	return rows;
}

export const defaultProcessReader: ProcessReader = readProcessTable;
export const defaultSystemMemoryReader: SystemMemoryReader = () =>
	process.platform === "darwin" ? readDarwinSystemMemory() : readLinuxSystemMemory();

async function readPidFile(path: string): Promise<number | undefined> {
	try {
		const text = await readFile(path, "utf8");
		const pid = Number.parseInt(text.trim(), 10);
		return Number.isSafeInteger(pid) && pid > 1 ? pid : undefined;
	} catch {
		return undefined;
	}
}

// --- formatting and thresholds -----------------------------------------------------------------------------------

/** "450ms", "12s", "2m 10s", "1h 4m". */
export function formatMeterDuration(ms: number): string {
	const bounded = Math.max(0, ms);
	if (bounded < 1000) return `${Math.max(1, Math.round(bounded))}ms`;
	if (bounded < 10_000 && bounded % 1000 !== 0) return `${(bounded / 1000).toFixed(1)}s`;
	const seconds = Math.round(bounded / 1000);
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
	const hours = Math.floor(minutes / 60);
	return `${hours}h ${minutes % 60}m`;
}

export function isNotableCommand(summary: CommandSummary, thresholds: NotableThresholds = DEFAULT_NOTABLE_THRESHOLDS): boolean {
	return (
		summary.machineShort ||
		summary.durationMs >= thresholds.durationMs ||
		summary.peakProcesses >= thresholds.processes ||
		summary.peakMemoryBytes >= thresholds.memoryBytes
	);
}

/** The one extra line on a notable command's result; undefined for ordinary commands. */
export function receiptLine(summary: CommandSummary, thresholds: NotableThresholds = DEFAULT_NOTABLE_THRESHOLDS): string | undefined {
	if (!isNotableCommand(summary, thresholds)) return undefined;
	const parts = [`ran ${formatMeterDuration(summary.durationMs)}`];
	if (summary.processSamples > 0) {
		parts.push(`up to ${summary.peakProcesses} process${summary.peakProcesses === 1 ? "" : "es"}`);
		parts.push(`peak ${formatBytes(summary.peakMemoryBytes)} memory`);
	}
	let line = `Command meter: ${parts.join(", ")}.`;
	if (summary.machineShort) line += " The machine was short of memory while it ran.";
	else if (summary.systemReadings > 0) line += " The machine's memory was not short while it ran.";
	return line;
}

function agentLabel(agent: CommandAgent | undefined): string | undefined {
	if (agent === undefined) return undefined;
	if (agent.role === "worker") return `worker ${agent.workerId ?? agent.conversationId}`;
	if (agent.role === "thread") return `thread ${agent.threadId ?? agent.conversationId}`;
	if (agent.role === "coordinator") return "coordinator";
	return undefined;
}

function levelRank(level: MemoryDistressLevel): number {
	return level === "critical" ? 2 : level === "warning" ? 1 : 0;
}

// --- the meter ---------------------------------------------------------------------------------------------------

export class CommandMeter {
	readonly thresholds: NotableThresholds;
	readonly #options: CommandMeterOptions;
	readonly #dataDir: string;
	readonly #pidDir: string;
	readonly #file: string;
	readonly #sampleIntervalMs: number;
	readonly #now: () => number;
	readonly #readProcesses: ProcessReader;
	readonly #readSystemMemory: SystemMemoryReader;
	readonly #autoSample: boolean;
	readonly #active = new Map<string, ActiveCommand>();
	#episodes: MemoryDistressEpisode[] = [];
	#openEpisode: OpenEpisode | undefined;
	#lastSystemMemory: SystemMemoryReading | undefined;
	#sequence = 0;
	#episodeSequence = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#queue: Promise<void> = Promise.resolve();
	#opened = false;
	#stopped = false;
	readonly #episodeListeners: EpisodeListener[] = [];

	constructor(options: CommandMeterOptions) {
		this.#options = options;
		this.#dataDir = options.dataDir;
		this.#pidDir = join(options.dataDir, "command-pids");
		this.#file = join(options.dataDir, EPISODES_FILE_NAME);
		this.#sampleIntervalMs = options.sampleIntervalMs ?? DEFAULT_SAMPLE_INTERVAL_MS;
		this.thresholds = { ...DEFAULT_NOTABLE_THRESHOLDS, ...(options.thresholds ?? {}) };
		this.#now = options.now ?? Date.now;
		this.#readProcesses = options.readProcesses ?? defaultProcessReader;
		this.#readSystemMemory = options.readSystemMemory ?? defaultSystemMemoryReader;
		this.#autoSample = options.autoSample ?? true;
		if (options.onEpisode !== undefined) this.#episodeListeners.push(options.onEpisode);
		try {
			mkdirSync(this.#pidDir, { recursive: true, mode: 0o700 });
		} catch {
			// No pid files; commands still run and system readings still work.
		}
	}

	/** Loads the persisted episode log once. Corrupt or missing logs start empty, quietly. */
	async open(): Promise<void> {
		if (this.#opened) return;
		this.#opened = true;
		const stored = (await readJsonFile(this.#file).catch(() => undefined)) as { episodes?: unknown } | undefined;
		if (Array.isArray(stored?.episodes)) {
			this.#episodes = stored.episodes
				.filter((item): item is MemoryDistressEpisode => typeof item === "object" && item !== null && typeof (item as MemoryDistressEpisode).id === "string")
				.slice(-MAX_EPISODES);
		}
	}

	/** Listen for started/updated/ended episodes; returns an unsubscribe function. */
	addEpisodeListener(listener: EpisodeListener): () => void {
		this.#episodeListeners.push(listener);
		return () => {
			const index = this.#episodeListeners.indexOf(listener);
			if (index >= 0) this.#episodeListeners.splice(index, 1);
		};
	}

	/** The episode log, newest last. */
	episodes(): MemoryDistressEpisode[] {
		return this.#episodes.map((episode) => structuredClone(episode));
	}

	begin(input: { kind: "shell" | "argv"; agent?: CommandAgentSource; pid?: number; startedAt?: number; reportsOutput?: boolean }): CommandHandle {
		const id = `cmd-${process.pid}-${++this.#sequence}`;
		let pidFile: string | undefined;
		if (input.pid === undefined && !this.#stopped) {
			pidFile = join(this.#pidDir, `${id}-${randomUUID().slice(0, 8)}.pid`);
		}
		const record: ActiveCommand = {
			reportsOutput: input.reportsOutput === true,
			id,
			kind: input.kind,
			...(input.pid === undefined ? {} : { pid: input.pid }),
			...(pidFile === undefined ? {} : { pidFile }),
			startedAt: input.startedAt ?? this.#now(),
			agent: typeof input.agent === "function" ? undefined : input.agent,
			agentReady: Promise.resolve(undefined),
			processSamples: 0,
			systemReadings: 0,
			peakProcesses: 0,
			peakMemoryBytes: 0,
			peakCpuCores: 0,
			machineShort: false,
			ended: false,
		};
		if (typeof input.agent === "function") {
			const source = input.agent;
			record.agentReady = Promise.resolve()
				.then(source)
				.then((agent) => {
					if (agent !== undefined) record.agent = agent;
					return agent;
				})
				.catch(() => undefined);
		} else {
			record.agentReady = Promise.resolve(record.agent);
		}
		this.#active.set(id, record);
		this.#arm();
		let ending: Promise<CommandSummary> | undefined;
		return {
			id,
			...(pidFile === undefined ? {} : { pidFile }),
			output: () => { record.lastOutputAt = this.#now(); },
			end: () => {
				ending ??= this.#enqueue(() => this.#finish(record));
				return ending;
			},
		};
	}

	/** Episodes keep what a command used, not which agent of a deleted project ran it. */
	forgetProject(projectId: string): Promise<void> {
		return this.#enqueue(async () => {
			let changed = false;
			for (const episode of this.#episodes) for (const command of episode.commands) if (command.agent?.projectId === projectId) {
				delete command.agent;
				changed = true;
			}
			if (this.#openEpisode) for (const record of this.#active.values()) if (record.agent?.projectId === projectId) delete record.agent;
			if (changed) await this.#persist();
		});
	}

	/** The commands one conversation runs now. */
	running(projectId: string, conversationId: number): RunningCommand[] {
		return [...this.#active.values()]
			.filter(record => record.agent?.projectId === projectId && record.agent.conversationId === conversationId)
			.map(({ startedAt, reportsOutput, lastOutputAt }) => ({ startedAt, reportsOutput, ...(lastOutputAt === undefined ? {} : { lastOutputAt }) }));
	}

	/** One line about the load of running commands for check-ins, or undefined when none run. */
	loadLine(at: number = this.#now()): string | undefined {
		const active = [...this.#active.values()];
		if (active.length === 0) return undefined;
		let processes = 0;
		let memoryBytes = 0;
		let cores = 0;
		let sampled = 0;
		let longest = 0;
		const labels = new Set<string>();
		for (const record of active) {
			longest = Math.max(longest, Math.max(0, at - record.startedAt));
			const label = agentLabel(record.agent);
			if (label !== undefined) labels.add(label);
			if (record.latest !== undefined) {
				sampled += 1;
				processes += record.latest.processes;
				memoryBytes += record.latest.memoryBytes;
				cores += record.latest.cpuCores;
			}
		}
		const count = `${active.length} command${active.length === 1 ? "" : "s"} running`;
		if (sampled === 0) return `Command load: ${count} (first sample pending).`;
		const details = [
			`${processes} process${processes === 1 ? "" : "es"}`,
			`${formatBytes(memoryBytes)} memory`,
			`about ${cores.toFixed(1)} cores`,
			`longest ${formatMeterDuration(longest)}`,
		];
		const names = [...labels].slice(0, 3);
		if (names.length > 0) details.push(names.join(", "));
		let line = `Command load: ${count}, ${details.join(", ")}.`;
		if (this.#lastSystemMemory !== undefined && this.#lastSystemMemory.level !== "normal") {
			line += ` The machine is short of memory (${this.#lastSystemMemory.level}).`;
		}
		return line;
	}

	/** One sample pass, serialized with command ends. Public so tests can drive it with fake readings. */
	sample(): Promise<void> {
		return this.#enqueue(() => this.#sample());
	}

	/** Stops sampling and finishes any open episode. Await it during shutdown so no late write outlives the server. */
	stop(): Promise<void> {
		this.#stopped = true;
		this.#disarm();
		this.#active.clear();
		const finish = async (): Promise<void> => {
			if (this.#openEpisode === undefined) return;
			const open = this.#openEpisode;
			this.#openEpisode = undefined;
			const snapshot = this.#closeEpisode(open, this.#now(), "commands-ended");
			await this.#persist();
			this.#notify(snapshot, "ended");
		};
		const next = this.#queue.then(finish);
		this.#queue = next.then(
			() => undefined,
			() => undefined,
		);
		return next;
	}

	#enqueue<T>(operation: () => Promise<T>): Promise<T> {
		const next = this.#queue.then(operation);
		this.#queue = next.then(
			() => undefined,
			() => undefined,
		);
		return next;
	}

	#arm(): void {
		if (!this.#autoSample || this.#stopped || this.#timer !== undefined || this.#active.size === 0) return;
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			void this.sample()
				.catch(() => undefined)
				.finally(() => this.#arm());
		}, this.#sampleIntervalMs);
		this.#timer.unref?.();
	}

	#disarm(): void {
		if (this.#timer !== undefined) clearTimeout(this.#timer);
		this.#timer = undefined;
	}

	async #sample(): Promise<void> {
		if (this.#stopped || this.#active.size === 0) return;
		const records = [...this.#active.values()];
		const liveCommands: EpisodeCommand[] = [];
		const [rows, memory] = await Promise.all([
			this.#readProcesses().catch(() => undefined),
			this.#readSystemMemory().catch(() => undefined),
		]);
		if (this.#stopped) return;
		const now = this.#now();
		if (memory !== undefined) this.#lastSystemMemory = memory;
		for (const record of records) {
			if (record.ended) continue;
			await this.#ensurePid(record);
			if (memory !== undefined) {
				record.systemReadings += 1;
				if (memory.level !== "normal") record.machineShort = true;
			}
			if (rows !== undefined && record.pid !== undefined) {
				const summary = summarizeCommandProcesses(rows, record.pid);
				if (summary !== undefined) {
					record.processSamples += 1;
					record.peakProcesses = Math.max(record.peakProcesses, summary.processes);
					record.peakMemoryBytes = Math.max(record.peakMemoryBytes, summary.memoryBytes);
					let cores = record.latest?.cpuCores ?? 0;
					if (record.lastCpuSeconds !== undefined && record.lastSampleAt !== undefined && now > record.lastSampleAt) {
						const elapsedSeconds = (now - record.lastSampleAt) / 1000;
						cores = Math.max(0, (summary.cpuSeconds - record.lastCpuSeconds) / elapsedSeconds);
					}
					record.lastCpuSeconds = summary.cpuSeconds;
					record.lastSampleAt = now;
					record.peakCpuCores = Math.max(record.peakCpuCores, cores);
					if (memory && memory.level !== "normal") {
						liveCommands.push({
							id: record.id, kind: record.kind, agent: record.agent, rootPid: record.pid,
							largestProcess: summary.largestProcess, startedAt: new Date(record.startedAt).toISOString(),
							durationMs: Math.max(0, now - record.startedAt), completed: false,
							processes: summary.processes, memoryBytes: summary.memoryBytes, cpuCores: cores,
						});
					}
					record.latest = { processes: summary.processes, memoryBytes: summary.memoryBytes, cpuCores: cores, at: now };
				}
			}
		}
		if (memory === undefined) return;
		const level = memory.level === "normal" ? undefined : memory.level;
		const open = this.#openEpisode;
		if (level !== undefined) {
			if (open === undefined) {
				const created = this.#startEpisode(now, memory);
				this.#touchEpisodeCommand(created, records);
				const snapshot = this.#replaceEpisode(this.#episodeSnapshot(created, now));
				await this.#persist();
				this.#notify(snapshot, "started", liveCommands);
			} else {
				const elapsed = Math.max(0, now - open.lastSampleAt);
				open.distressMs += elapsed;
				if (open.currentLevel === "critical") open.criticalMs += elapsed;
				open.lastSampleAt = now;
				const escalated = levelRank(level) > levelRank(open.peakLevel);
				if (escalated) open.peakLevel = level;
				open.currentLevel = level;
				this.#mergeSystem(open, memory);
				this.#touchEpisodeCommand(open, records);
				const snapshot = this.#replaceEpisode(this.#episodeSnapshot(open, now));
				if (escalated) await this.#persist();
				this.#notify(snapshot, "updated", liveCommands);
			}
		} else if (open !== undefined) {
			const elapsed = Math.max(0, now - open.lastSampleAt);
			open.distressMs += elapsed;
			if (open.currentLevel === "critical") open.criticalMs += elapsed;
			open.lastSampleAt = now;
			this.#mergeSystem(open, memory);
			this.#touchEpisodeCommand(open, records);
			this.#openEpisode = undefined;
			const snapshot = this.#closeEpisode(open, now, "recovered");
			await this.#persist();
			this.#notify(snapshot, "ended");
		}
	}

	async #ensurePid(record: ActiveCommand): Promise<void> {
		if (record.pid !== undefined || record.pidFile === undefined) return;
		const pid = await readPidFile(record.pidFile);
		if (pid !== undefined) record.pid = pid;
	}

	async #finish(record: ActiveCommand): Promise<CommandSummary> {
		if (record.ended && record.summary !== undefined) return record.summary;
		record.ended = true;
		const now = this.#now();
		record.endedAt = now;
		this.#active.delete(record.id);
		const resolved = await record.agentReady.catch(() => undefined);
		if (resolved !== undefined) record.agent = resolved;
		if (record.pidFile !== undefined) await unlink(record.pidFile).catch(() => undefined);
		const open = this.#openEpisode;
		if (open !== undefined) {
			this.#touchEpisodeCommand(open, [record]);
			if (this.#active.size === 0) {
				this.#openEpisode = undefined;
				const snapshot = this.#closeEpisode(open, now, "commands-ended");
				await this.#persist();
				this.#notify(snapshot, "ended");
			} else {
				this.#replaceEpisode(this.#episodeSnapshot(open, now));
			}
		}
		if (this.#active.size === 0) this.#disarm();
		const summary: CommandSummary = {
			id: record.id,
			kind: record.kind,
			...(record.agent === undefined ? {} : { agent: record.agent }),
			startedAt: record.startedAt,
			endedAt: now,
			durationMs: Math.max(0, now - record.startedAt),
			processSamples: record.processSamples,
			systemReadings: record.systemReadings,
			peakProcesses: record.peakProcesses,
			peakMemoryBytes: record.peakMemoryBytes,
			peakCpuCores: record.peakCpuCores,
			machineShort: record.machineShort,
		};
		record.summary = summary;
		return summary;
	}

	#startEpisode(now: number, memory: SystemMemoryReading): OpenEpisode {
		const level = memory.level === "critical" ? "critical" : "warning";
		const open: OpenEpisode = {
			id: `episode-${now}-${++this.#episodeSequence}`,
			startedAtMs: now,
			lastSampleAt: now,
			currentLevel: level,
			peakLevel: level,
			distressMs: 0,
			criticalMs: 0,
			system: {},
			commands: new Map(),
		};
		this.#mergeSystem(open, memory);
		this.#openEpisode = open;
		return open;
	}

	#mergeSystem(open: OpenEpisode, memory: SystemMemoryReading): void {
		const system = open.system;
		if (memory.totalBytes !== undefined) system.totalBytes = memory.totalBytes;
		if (memory.availableBytes !== undefined) {
			system.minAvailableBytes = system.minAvailableBytes === undefined
				? memory.availableBytes
				: Math.min(system.minAvailableBytes, memory.availableBytes);
		}
		if (memory.swapTotalBytes !== undefined) system.swapTotalBytes = memory.swapTotalBytes;
		if (memory.swapUsedBytes !== undefined) {
			system.maxSwapUsedBytes = system.maxSwapUsedBytes === undefined
				? memory.swapUsedBytes
				: Math.max(system.maxSwapUsedBytes, memory.swapUsedBytes);
		}
		if (memory.someAvg10 !== undefined) {
			system.peakSomeAvg10 = system.peakSomeAvg10 === undefined ? memory.someAvg10 : Math.max(system.peakSomeAvg10, memory.someAvg10);
		}
		if (memory.fullAvg10 !== undefined) {
			system.peakFullAvg10 = system.peakFullAvg10 === undefined ? memory.fullAvg10 : Math.max(system.peakFullAvg10, memory.fullAvg10);
		}
		system.source = memory.source;
	}

	#touchEpisodeCommand(open: OpenEpisode, records: readonly ActiveCommand[]): void {
		for (const record of records) {
			let command = open.commands.get(record.id);
			if (command === undefined) {
				command = {
					id: record.id,
					kind: record.kind,
					...(record.agent === undefined ? {} : { agent: record.agent }),
					startedAtMs: record.startedAt,
					processes: 0,
					memoryBytes: 0,
					cpuCores: 0,
				};
				open.commands.set(record.id, command);
			} else if (record.agent !== undefined) {
				command.agent = record.agent;
			}
			if (record.latest !== undefined) {
				command.processes = Math.max(command.processes, record.latest.processes);
				command.memoryBytes = Math.max(command.memoryBytes, record.latest.memoryBytes);
				command.cpuCores = Math.max(command.cpuCores, record.latest.cpuCores);
			}
			if (record.ended && record.endedAt !== undefined) command.endedAtMs = record.endedAt;
		}
	}

	#episodeSnapshot(open: OpenEpisode, now: number): MemoryDistressEpisode {
		const all = [...open.commands.values()];
		const sorted = all.sort((a, b) => b.memoryBytes - a.memoryBytes || b.cpuCores - a.cpuCores || b.processes - a.processes || a.startedAtMs - b.startedAtMs);
		const commands: EpisodeCommand[] = sorted.slice(0, MAX_EPISODE_COMMANDS).map((command) => {
			const endedAt = command.endedAtMs ?? now;
			return {
				id: command.id,
				kind: command.kind,
				...(command.agent === undefined ? {} : { agent: structuredClone(command.agent) }),
				startedAt: new Date(command.startedAtMs).toISOString(),
				...(command.endedAtMs === undefined ? {} : { endedAt: new Date(command.endedAtMs).toISOString() }),
				durationMs: Math.max(0, endedAt - command.startedAtMs),
				processes: command.processes,
				memoryBytes: command.memoryBytes,
				cpuCores: command.cpuCores,
				completed: command.endedAtMs !== undefined,
			};
		});
		return {
			version: 1,
			id: open.id,
			startedAt: new Date(open.startedAtMs).toISOString(),
			durationMs: Math.max(0, now - open.startedAtMs),
			peakLevel: open.peakLevel,
			distressMs: Math.max(0, open.distressMs),
			criticalMs: Math.max(0, open.criticalMs),
			system: { ...open.system },
			commandCount: open.commands.size,
			commands,
		};
	}

	#closeEpisode(open: OpenEpisode, now: number, endedBy: "recovered" | "commands-ended"): MemoryDistressEpisode {
		const snapshot = { ...this.#episodeSnapshot(open, now), endedAt: new Date(now).toISOString(), endedBy };
		return this.#replaceEpisode(snapshot);
	}

	#replaceEpisode(snapshot: MemoryDistressEpisode): MemoryDistressEpisode {
		const index = this.#episodes.findIndex((episode) => episode.id === snapshot.id);
		if (index >= 0) this.#episodes[index] = snapshot;
		else {
			this.#episodes.push(snapshot);
			if (this.#episodes.length > MAX_EPISODES) this.#episodes.splice(0, this.#episodes.length - MAX_EPISODES);
		}
		return snapshot;
	}

	async #persist(): Promise<void> {
		try {
			await writeJsonFile(this.#file, { version: 1, episodes: this.#episodes });
		} catch (error) {
			this.#options.log?.(`command meter: could not save ${EPISODES_FILE_NAME}: ${errorMessage(error)}`);
		}
	}

	#notify(episode: MemoryDistressEpisode, change: EpisodeChange, liveCommands: EpisodeCommand[] = []): void {
		for (const listener of this.#episodeListeners) {
			try {
				listener(structuredClone(episode), change, structuredClone(liveCommands));
			} catch (error) {
				this.#options.log?.(`command meter: episode listener failed: ${errorMessage(error)}`);
			}
		}
	}
}
