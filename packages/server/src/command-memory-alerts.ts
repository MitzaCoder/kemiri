/**
 * T654: turn a memory-distress episode from the command meter into one immediate coordinator wake-up and one owner
 * in-app alert per episode. It never stops, refuses or caps anything; the coordinator decides what to do.
 *
 * The alert fires only when the machine's own distress signal is active AND Kemiri commands hold a real share of
 * memory (10% of total, or at least 2 GiB when the total is unknown). CPU use, job size and duration never trigger it.
 */
import { formatBytes } from "./disks.ts";
import { formatMeterDuration, type EpisodeChange, type EpisodeCommand, type MemoryDistressEpisode } from "./command-meter.ts";
import type { NotificationEvent } from "./notifications.ts";

export const COMMAND_MEMORY_SHARE = 0.10;
export const COMMAND_MEMORY_FALLBACK_BYTES = 2 * 1024 ** 3;

export type CommandMemoryAlertTarget = {
	projectId: string;
	/** The responsible coordinator's thread ID: "main" or a background thread. */
	threadId: string;
	facts: string;
	builderFacts: string;
	/** Durable request ID so a retry never delivers the same episode twice. */
	requestId: string;
};

export type CommandMemoryAlertOptions = {
	notify: (event: NotificationEvent) => void;
	wake: (target: CommandMemoryAlertTarget) => Promise<boolean>;
	/** The backend-wide owner notification setting. Coordinator wake-up is independent of it. */
	ownerAlertsEnabled: () => boolean;
	log?: (message: string) => void;
};

export function episodeCommandMemory(episode: MemoryDistressEpisode): number {
	let total = 0;
	for (const command of episode.commands) total += Math.max(0, command.memoryBytes);
	return total;
}

export function episodeMemoryShare(episode: MemoryDistressEpisode): number | undefined {
	const total = episode.system.totalBytes;
	if (total === undefined || total <= 0) return undefined;
	return episodeCommandMemory(episode) / total;
}

/** Whether Kemiri commands are a real part of this memory shortage. */
export function shouldAlertForMemory(episode: MemoryDistressEpisode): boolean {
	if (episode.peakLevel !== "warning" && episode.peakLevel !== "critical") return false;
	const memory = episodeCommandMemory(episode);
	if (memory <= 0) return false;
	const total = episode.system.totalBytes;
	if (total !== undefined && total > 0) return memory / total >= COMMAND_MEMORY_SHARE;
	return memory >= COMMAND_MEMORY_FALLBACK_BYTES;
}

/** Do not blame an unrelated smaller worker if the largest command's agent lookup is still pending. */
function primaryEpisodeCommand(episode: MemoryDistressEpisode): EpisodeCommand | undefined {
	let largest: EpisodeCommand | undefined;
	for (const command of episode.commands) {
		if (largest === undefined || command.memoryBytes > largest.memoryBytes) largest = command;
	}
	return largest;
}

/** A named coordinator owns its own commands as well as those of its workers. */
export function coordinatorThreadForCommand(command: EpisodeCommand): string {
	return command.agent?.threadId ?? "main";
}

function rolePhrase(command: EpisodeCommand): string {
	const agent = command.agent;
	if (agent === undefined) return "An agent command";
	if (agent.role === "worker") {
		const title = agent.title === undefined || agent.title.trim() === "" ? "" : ` (“${agent.title.trim()}”)`;
		return `worker "${agent.workerId ?? agent.conversationId}"${title}`;
	}
	if (agent.role === "thread") return `background thread "${agent.threadId ?? agent.conversationId}"`;
	return "the coordinator";
}

function commandKind(kind: EpisodeCommand["kind"]): string {
	return kind === "shell" ? "shell command" : "direct command";
}

/** The facts the responsible coordinator receives once per episode. */
export function commandMemoryFacts(episode: MemoryDistressEpisode, primary: EpisodeCommand, builder = false): string {
	const level = episode.peakLevel === "critical"
		? (episode.criticalMs > 0 ? `critical for ${formatMeterDuration(episode.criticalMs)}` : "critical")
		: episode.distressMs > 0 ? `warning for ${formatMeterDuration(episode.distressMs)}` : "warning";
	const state: string[] = [];
	if (episode.system.minAvailableBytes !== undefined) {
		state.push(
			episode.system.totalBytes === undefined
				? `${formatBytes(episode.system.minAvailableBytes)} free`
				: `${formatBytes(episode.system.minAvailableBytes)} free of ${formatBytes(episode.system.totalBytes)}`,
		);
	}
	if (episode.system.maxSwapUsedBytes !== undefined && episode.system.maxSwapUsedBytes > 0) {
		state.push(`${formatBytes(episode.system.maxSwapUsedBytes)} swapped`);
	}
	if (episode.system.peakSomeAvg10 !== undefined) {
		state.push(`pressure avg10 ${episode.system.peakSomeAvg10.toFixed(1)}`);
	}
	const stateText = state.length === 0 ? "" : `: ${state.join(", ")}`;
	const share = episodeMemoryShare(episode);
	const memory = episodeCommandMemory(episode);
	const shareText = share === undefined
		? `${formatBytes(memory)}`
		: `${formatBytes(memory)} (${Math.round(share * 100)}% of memory)`;
	const processName = primary.largestProcess?.replace(/[^a-zA-Z0-9._+-]/g, "");
	const identity = primary.rootPid === undefined ? "" : ` (PID ${primary.rootPid}${processName ? `, largest process: ${processName}` : ""})`;
	const lines = [
		`[check-in] The machine is short of memory (episode peak: ${level}${stateText}).`,
		`Largest agent command: ${rolePhrase(primary)}, a ${commandKind(primary.kind)}${identity}, running for ${formatMeterDuration(primary.durationMs)} with ${primary.processes} process${primary.processes === 1 ? "" : "es"}, ${formatBytes(primary.memoryBytes)} memory, about ${primary.cpuCores.toFixed(1)} cores.`,
		`Kemiri commands hold ${shareText}.`,
		primary.agent?.role === "worker"
			? builder ? "Tell the owner which command is using memory and whether to stop it."
			: "Decide whether this size is intended. If not, stop the worker with worker_stop and brief it again. Tell the owner on the task what happened."
			: "Decide whether this size is intended. If not, stop or narrow it and tell the owner on the task what happened.",
	];
	return lines.join("\n");
}

/** One owner notification for the episode, naming the project and worker. */
export function memoryShortageNotification(episode: MemoryDistressEpisode, primary: EpisodeCommand): NotificationEvent | undefined {
	const agent = primary.agent;
	if (agent === undefined) return undefined;
	const projectName = agent.projectName ?? "Kemiri";
	const who = agent.role === "worker"
		? `Worker "${agent.workerId ?? agent.conversationId}"`
		: agent.role === "thread"
			? "A background job"
			: "The coordinator";
	const parts = [
		`${who} is using ${formatBytes(primary.memoryBytes)} in ${primary.processes} process${primary.processes === 1 ? "" : "es"}.`,
		"Check the project for updates.",
	];
	const thread = agent.threadId === undefined || agent.threadId === "main" ? undefined : agent.threadId;
	return {
		kind: "memory_shortage",
		title: `Memory running short · ${projectName}`,
		body: parts.join(" "),
		projectId: agent.projectId,
		...(agent.projectName === undefined ? {} : { projectName: agent.projectName }),
		workerId: agent.role === "worker" ? agent.workerId ?? null : null,
		...(thread === undefined ? {} : { threadId: thread }),
		tag: `memory-shortage:${episode.id}`,
		key: `memory-shortage:${episode.id}`,
	};
}

/** Wakes once and notifies once per episode, even when the meter reports every sample. */
export class CommandMemoryAlerts {
	readonly #options: CommandMemoryAlertOptions;
	readonly #handled = new Set<string>();

	constructor(options: CommandMemoryAlertOptions) {
		this.#options = options;
	}

	onEpisode(episode: MemoryDistressEpisode, change: EpisodeChange): void {
		if (change === "ended") {
			this.#handled.delete(episode.id);
			return;
		}
		if (episode.endedAt !== undefined || this.#handled.has(episode.id)) return;
		if (!shouldAlertForMemory(episode)) return;
		const primary = primaryEpisodeCommand(episode);
		if (primary === undefined) return;
		const agent = primary.agent;
		if (agent === undefined) return;
		this.#handled.add(episode.id);
		const target: CommandMemoryAlertTarget = {
			projectId: agent.projectId,
			threadId: coordinatorThreadForCommand(primary),
			facts: commandMemoryFacts(episode, primary),
			builderFacts: commandMemoryFacts(episode, primary, true),
			requestId: `command-memory:${episode.id}`,
		};
		void this.#options.wake(target).catch((error: unknown) => {
			this.#options.log?.(`command memory alert: coordinator wake failed: ${error instanceof Error ? error.message : String(error)}`);
		});
		if (!this.#options.ownerAlertsEnabled()) return;
		const event = memoryShortageNotification(episode, primary);
		if (event === undefined) return;
		try {
			this.#options.notify(event);
		} catch (error) {
			this.#options.log?.(`command memory alert: owner notification failed: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
}
