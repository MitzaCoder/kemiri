import type { BoardRunTimeSplit } from "@kemiri/protocol";
import type { EntryRecord } from "@earendil-works/pi-durable";
import { ACP_TOOL_ENTRY } from "./official-agents/acp-activity.ts";
import { OFFICIAL_AGENT_API } from "./official-agents/definition.ts";
import { CommandTimeGroups } from "./command-time-group.ts";

/** Where a run's clock can go. Every moment of a run belongs to exactly one of them. */
export type RunTimeGroup = keyof BoardRunTimeSplit["ms"];

/** Runs shorter than this get no line: there is nothing to speed up. */
export const RUN_TIME_MINIMUM_MS = 2 * 60_000;
/** A named part under this share is counted in "other" on the line. The stored milliseconds keep it. */
const SMALLEST_SHOWN_SHARE = 0.05;

const LABELS: Record<RunTimeGroup, string> = {
 model: "model", browser: "browser", checks: "checks", waiting: "waiting", commands: "other commands", other: "other",
};

type Span = { start: number; end: number; group: RunTimeGroup };
type Call = { name: string; args: Record<string, unknown> | undefined };

/** Whole percentages that add up to 100: round down, then give the rest to the largest remainders. */
export function wholePercentages(parts: readonly number[]): number[] {
 const total = parts.reduce((sum, part) => sum + part, 0);
 if (total <= 0) return parts.map(() => 0);
 const exact = parts.map(part => part * 100 / total);
 const whole = exact.map(Math.floor);
 const left = 100 - whole.reduce((sum, part) => sum + part, 0);
 for (const index of exact.map((_, index) => index).sort((a, b) => (exact[b]! - whole[b]!) - (exact[a]! - whole[a]!) || a - b).slice(0, left)) whole[index]! += 1;
 return whole;
}

/** "68 min: 50% browser, 22% checks, 19% model, 9% other" */
export function runTimeLine(ms: BoardRunTimeSplit["ms"], ownerWaitMs = 0): string {
 const total = Object.values(ms).reduce((sum, part) => sum + part, 0);
 const named = (Object.entries(ms) as [RunTimeGroup, number][])
  .filter(([group, part]) => group !== "other" && part >= total * SMALLEST_SHOWN_SHARE)
  .sort((a, b) => b[1] - a[1]);
 const shown: [RunTimeGroup, number][] = [...named, ["other", total - named.reduce((sum, [, part]) => sum + part, 0)]];
 const percentages = wholePercentages(shown.map(([, part]) => part));
 const parts = shown.flatMap(([group], index) => percentages[index] ? [`${percentages[index]}% ${LABELS[group]}`] : []);
 const waited = Math.round(ownerWaitMs / 60_000);
 return `${Math.round(total / 60_000)} min: ${parts.join(", ")}${waited ? ` · plus ${waited} min waiting for an answer` : ""}`;
}

/** Collects the timed steps of one run from its transcript, then divides the run's clock between them. */
export class RunTimes {
 readonly #calls = new Map<string, Call>();
 readonly #commands = new CommandTimeGroups();
 readonly #spans: Span[] = [];
 readonly #ownerWaits: { start: number; end: number }[] = [];
 #unknown = false;

 #nestedGroup(call: unknown): { group: RunTimeGroup; ms: number } | undefined {
  if (!call || typeof call !== "object" || !("name" in call) || typeof call.name !== "string") return undefined;
  if (!("durationMs" in call) || typeof call.durationMs !== "number") return undefined;
  // The receipt keeps the start of long arguments. What can be read of the command still counts.
  const text = "args" in call && typeof call.args === "string" ? /^\{"command":"((?:[^"\\]|\\.)*)/.exec(call.args)?.[1] : undefined;
  let command: unknown;
  try { command = text && JSON.parse(`"${text}"`); } catch { command = undefined; }
  return { group: this.#toolGroup({ name: call.name, args: { command } }, call.durationMs), ms: call.durationMs };
 }

 #toolGroup(call: Call, durationMs: number, details?: unknown): RunTimeGroup {
  if (call.name === "bash" || call.name === "powershell") return typeof call.args?.command === "string" ? this.#commands.group(call.args.command, durationMs) : "commands";
  if (call.name.startsWith("browser_")) return "browser";
  if (call.name !== "codemode") return "other";
  const calls: unknown[] = details && typeof details === "object" && "calls" in details && Array.isArray(details.calls) ? details.calls : [];
  // An approval inside a script leaves no record of how long it waited for the owner.
  if (calls.some(row => row && typeof row === "object" && "name" in row && row.name === "sudo")) this.#unknown = true;
  const nested = calls.map(row => this.#nestedGroup(row)).filter(row => row !== undefined);
  // Nested calls have no start time, so the script's clock goes to one group, and only when that group clearly leads.
  const total = nested.reduce((sum, row) => sum + row.ms, 0);
  if (!total) return "other";
  for (const group of new Set(nested.map(row => row.group))) {
   if (nested.reduce((sum, row) => sum + (row.group === group ? row.ms : 0), 0) >= total * 0.8) return group;
  }
  return "commands";
 }

 add(entry: Pick<EntryRecord, "model"> & Partial<Pick<EntryRecord, "kind">>): void {
  // A vendor's own program does its model work and its commands inside one request.
  if (entry.kind === ACP_TOOL_ENTRY) this.#unknown = true;
  for (const message of entry.model ?? []) {
   if (message.role === "assistant") {
    if (message.api === OFFICIAL_AGENT_API) this.#unknown = true;
    for (const part of message.content) if (part.type === "toolCall") {
     this.#calls.set(part.id, { name: part.name, args: part.arguments });
     if (part.name === "write" && typeof part.arguments.path === "string" && typeof part.arguments.content === "string") this.#commands.wroteFile(part.arguments.path, part.arguments.content);
    }
    if (message.durationMs !== undefined) this.#spans.push({ start: message.timestamp, end: message.timestamp + message.durationMs, group: "model" });
    // A request that was cancelled before it finished has no length. Its short time stays in "other".
    else if (message.stopReason !== "aborted") this.#unknown = true;
   }
   if (message.role !== "toolResult") continue;
   if (message.durationMs === undefined) { this.#unknown = true; continue; }
   const call = this.#calls.get(message.toolCallId) ?? { name: message.toolName, args: undefined };
   this.#calls.delete(message.toolCallId);
   const details: unknown = message.details;
   const start = message.timestamp - message.durationMs;
   const known = details && typeof details === "object" && "ownerWaitMs" in details && typeof details.ownerWaitMs === "number";
   if (call.name === "sudo" && !known) this.#unknown = true;
   const ownerWaitMs = known ? details.ownerWaitMs as number : 0;
   const working = Math.min(message.timestamp, start + ownerWaitMs);
   if (working > start) this.#ownerWaits.push({ start, end: working });
   this.#spans.push({ start: working, end: message.timestamp, group: this.#toolGroup(call, message.durationMs - (working - start), details) });
  }
 }

 /** Undefined for a very short run, and when the time of a step is not known. */
 split(from: string, to: string): BoardRunTimeSplit | undefined {
  const begin = Date.parse(from), finish = Date.parse(to);
  if (this.#unknown || !this.#spans.length || !(finish - begin >= RUN_TIME_MINIMUM_MS)) return undefined;
  const ms: BoardRunTimeSplit["ms"] = {};
  let ownerWaitMs = 0;
  const all = [...this.#spans, ...this.#ownerWaits];
  const edges = [...new Set([begin, finish, ...all.flatMap(span => [span.start, span.end]).filter(at => at > begin && at < finish)])].sort((a, b) => a - b);
  for (let index = 1; index < edges.length; index++) {
   const start = edges[index - 1]!, end = edges[index]!;
   const running = this.#spans.filter(span => span.start <= start && span.end >= end);
   // The clock counts once: the model first, then the longest of the steps that ran at the same time.
   const leading = running.find(span => span.group === "model") ??
    running.reduce<Span | undefined>((longest, span) => !longest || span.end - span.start > longest.end - longest.start ? span : longest, undefined);
   if (!leading && this.#ownerWaits.some(wait => wait.start <= start && wait.end >= end)) ownerWaitMs += end - start;
   else ms[leading?.group ?? "other"] = (ms[leading?.group ?? "other"] ?? 0) + end - start;
  }
  if (Object.values(ms).reduce((sum, part) => sum + part, 0) < RUN_TIME_MINIMUM_MS) return undefined;
  return { line: runTimeLine(ms, ownerWaitMs), ms, ...(ownerWaitMs ? { ownerWaitMs } : {}) };
 }
}
