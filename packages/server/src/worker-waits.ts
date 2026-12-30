/** What a worker waits on: a running command and the coordinator's messages it has not read. Facts, not alarms. */
import type { HarnessInspection } from "@earendil-works/pi-durable";
import type { BoardWorkerQuiet } from "@kemiri/protocol";
import { formatMeterDuration, type RunningCommand } from "./command-meter.ts";

/** A quiet build is normal, so a command is only mentioned once it was silent, or ran, this long. */
export const COMMAND_SILENT_MS = 2 * 60_000;
export const COMMAND_LONG_MS = 10 * 60_000;
/** A younger message is usually read within a step or two. */
export const MESSAGE_UNREAD_MS = 60_000;

/** One message from the coordinator that is not in the worker's transcript yet. */
export type UnreadMessage = {
	/** Read when the running tool calls end (interrupt), or only when the whole run ends (queued). */
	mode: "interrupt" | "queued";
	/** When it was handed over; undefined while that has not started. */
	sentAt?: number;
};

const silentSince = (command: RunningCommand): number => command.lastOutputAt ?? command.startedAt;
const isSilent = (command: RunningCommand, now: number): boolean =>
	command.reportsOutput && now - silentSince(command) >= COMMAND_SILENT_MS;

/** With several commands, the quietest one: the worker goes on only when all have ended. */
function quietest(commands: readonly RunningCommand[]): RunningCommand | undefined {
	return commands.toSorted((left, right) =>
		Number(right.reportsOutput) - Number(left.reportsOutput) || silentSince(left) - silentSince(right))[0];
}

function commandFact(commands: readonly RunningCommand[], command: RunningCommand, now: number): string {
	const subject = commands.length === 1 ? "its command" : `one of its ${commands.length} commands`;
	const ran = `${subject} has run for ${formatMeterDuration(now - command.startedAt)}`;
	if (!command.reportsOutput) return ran;
	return command.lastOutputAt === undefined ? `${ran} and printed nothing`
		: `${ran} and last printed ${formatMeterDuration(now - command.lastOutputAt)} ago`;
}

const STOP_FACT = "worker_stop ends the command and drops unread messages, so send them again after it.";
const sentence = (text: string): string => `${text[0]!.toUpperCase()}${text.slice(1)}.`;

/** The line a check-in or a peek carries for one worker, or undefined when there is nothing worth saying. */
export function workerWaitLine(commands: readonly RunningCommand[], messages: readonly UnreadMessage[], now: number): string | undefined {
	const command = quietest(commands);
	const parts: string[] = [];
	const waiting = (mode: UnreadMessage["mode"]) => {
		const sent = messages.filter(message => message.mode === mode && now - (message.sentAt ?? now) >= MESSAGE_UNREAD_MS);
		if (sent.length === 0) return undefined;
		const age = formatMeterDuration(now - Math.min(...sent.map(message => message.sentAt ?? now)));
		return { subject: sent.length === 1 ? "your message" : `${sent.length} of your messages`, verb: sent.length === 1 ? "is" : "are", age };
	};
	const interrupts = waiting("interrupt");
	const queued = waiting("queued");
	const silent = command !== undefined && isSilent(command, now);
	if (command !== undefined && (silent || interrupts !== undefined || now - Math.min(...commands.map(item => item.startedAt)) >= COMMAND_LONG_MS)) {
		parts.push(sentence(commandFact(commands, command, now)));
	}
	if (interrupts !== undefined) {
		parts.push(sentence(`${interrupts.subject} sent ${interrupts.age} ago ${interrupts.verb} unread${command === undefined ? "" : " until the command ends"}`));
	}
	if (queued !== undefined) {
		parts.push(sentence(`${queued.subject} queued ${queued.age} ago ${queued.verb} unread until this run ends`));
	}
	if (silent && (interrupts !== undefined || queued !== undefined)) parts.push(STOP_FACT);
	return parts.length === 0 ? undefined : parts.join(" ");
}

/** What `worker_send` adds when the new message waits behind a silent command, else "". */
export function sendWaitNote(commands: readonly RunningCommand[], mode: UnreadMessage["mode"], now: number): string {
	const command = quietest(commands);
	if (command === undefined || !isSilent(command, now)) return "";
	return ` ${sentence(commandFact(commands, command, now))} The message is not read until ${mode === "interrupt" ? "the command" : "this run"} ends. ${STOP_FACT}`;
}

/** The coordinator's unread messages per worker conversation, from the reporter tasks that carry them. */
export function unreadWorkerMessages(inspection: HarnessInspection, reporterKind: string): Map<number, UnreadMessage[]> {
	const placed = new Set(inspection.submissions.filter(item => item.status === "placed").map(item => `${item.conversationId}:${item.requestId}`));
	const queued = new Set(inspection.submissions.filter(item => item.status === "queued").map(item => `${item.conversationId}:${item.requestId}`));
	const unread = new Map<number, UnreadMessage[]>();
	for (const { record: task } of inspection.tasks) {
		if (task.kind !== reporterKind || task.state.status === "terminal") continue;
		const input = task.input as unknown as { conversationId: number; callId: string; followUp: boolean; browserHandBack?: unknown };
		if (input.browserHandBack !== undefined) continue;
		const key = `${input.conversationId}:worker-message:${input.callId}`;
		const phase = (task.state as { checkpoint?: { phase?: string } }).checkpoint?.phase;
		// Before its submission exists the message still waits in the reporter's first phase.
		if (!queued.has(key) && (placed.has(key) || phase !== "deliver" || task.startedAt === undefined)) continue;
		const messages = unread.get(input.conversationId) ?? [];
		messages.push({ mode: input.followUp ? "queued" : "interrupt", ...(task.startedAt === undefined ? {} : { sentAt: task.startedAt }) });
		unread.set(input.conversationId, messages);
	}
	return unread;
}

/** A model can think for minutes without sending a word, so it counts as quiet later than a command. */
export const MODEL_SILENT_MS = 5 * 60_000;

/** The part of a run that can go quiet. Undefined when a step runs whose output nobody sees: then silence says nothing. */
export type WorkerOutput =
	| { kind: "command"; commands: readonly RunningCommand[] }
	| { kind: "model" | "agent" };
export type QuietAfter = { command: number; model: number };
export const QUIET_AFTER: QuietAfter = { command: COMMAND_SILENT_MS, model: MODEL_SILENT_MS };

const QUIET_TEXT = {
	command: "Its command has printed nothing",
	commands: "Its commands have printed nothing",
	model: "Its model has sent nothing",
	agent: "Its agent program has reported nothing",
};

/**
 * Whether a worker gave no sign of life for long, and otherwise when to look again. One command that prints, or whose
 * output is not streamed, is enough not to call it quiet: unlike `quietest`, this speaks for the whole worker.
 */
export function workerQuiet(output: WorkerOutput | undefined, lastChangeAt: number, now: number, quietAfter = QUIET_AFTER): { quiet?: BoardWorkerQuiet; checkAt?: number } {
	if (output === undefined) return {};
	let since = lastChangeAt;
	let text = QUIET_TEXT[output.kind];
	if (output.kind === "command") {
		if (output.commands.length === 0 || output.commands.some(command => !command.reportsOutput)) return {};
		since = Math.max(since, ...output.commands.map(silentSince));
		if (output.commands.length > 1) text = QUIET_TEXT.commands;
	}
	const checkAt = since + (output.kind === "command" ? quietAfter.command : quietAfter.model);
	return now < checkAt ? { checkAt } : { quiet: { kind: output.kind, text, since: new Date(since).toISOString() } };
}
