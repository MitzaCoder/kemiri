/**
 * How the Info tab's "Glance" page words a conversation: the context block with its labelled marks, the summaries row,
 * the "worth a look" row for prompt cache misses, the numbers from the conversation's own spend ledger, one-line facts,
 * and the make-up of the system prompt. Pure functions, so the components only draw them. Money is at API prices, as on
 * the Usage page: a catalogue estimate, never a bill.
 */
import type { CacheMissTotals, ContextActivity, ContextStats, ConversationContext, ContextUsage } from "@kemiri/protocol";
import { formatTokenCount } from "./context-usage.ts";
import { estimateTokens } from "./context.ts";
import { exactTime, relativeTime } from "./relative-time.ts";
import { usageMoney } from "./usage-money.ts";

/** Who the page is about: the colour dot and name, what kind of conversation it is, and what it runs on. */
export type GlanceIdentity = {
	name: string;
	/** The coordinator's colour, or a fixed one for a worker. */
	color: string;
	/** "coordinator", "job" or "worker · T42". */
	kind: string;
	/** The coordinator's area, as a sentence; absent for a worker. */
	area?: string;
	model?: string;
	/** "high thinking". */
	thinking?: string;
};

/** A token count as it reads in the context block: 840, 12.3k, 500k, 1M, 1.5M. */
export function compactTokens(tokens: number): string {
	if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(1))}M`;
	return formatTokenCount(tokens);
}

/** A large count as it reads in the numbers: 6,240, 1.9M, 4.1B. */
export function bigCount(value: number): string {
	if (value >= 1_000_000_000) return `${Number((value / 1_000_000_000).toFixed(1))}B`;
	if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}M`;
	if (value >= 100_000) return `${Math.round(value / 1000)}k`;
	return Math.round(value).toLocaleString("en-US");
}

/** One mark on the context bar: where it sits and what it says. */
export type ContextMark = {
	percent: number;
	/** "summary starts · 500k". */
	label: string;
	/** The firm limit, drawn stronger than the soft one. */
	hard: boolean;
};

export type ContextBlockView = {
	/** The model's window is known, so a percent and a bar make sense. */
	measured: boolean;
	/** 0–100, one decimal, for the bar. */
	percent: number;
	/** "41%". */
	percentLabel: string;
	/** "412k". */
	tokens: string;
	/** "1M". */
	window: string;
	marks: ContextMark[];
	/** "88k to go before the next summary starts."; or what is going on once it is past that. */
	note: string;
};

/** The context block's numbers: a large percent, the bar's marks and how far the next summary is. */
export function contextBlockView(usage: ContextUsage): ContextBlockView {
	const window = usage.contextWindow;
	if (window === null) {
		return { measured: false, percent: 0, percentLabel: "", tokens: "—", window: "—", marks: [], note: "" };
	}
	const tokens = usage.contextTokens ?? 0;
	const percent = Math.min(100, Math.max(0, Math.round((tokens / window) * 1000) / 10));
	const at = (value: number) => Math.min(100, Math.max(0, (value / window) * 100));
	const marks: ContextMark[] = [];
	if (usage.backgroundAt !== null) {
		marks.push({ percent: at(usage.backgroundAt), label: `summary starts · ${compactTokens(usage.backgroundAt)}`, hard: false });
	}
	if (usage.blockingAt !== null) {
		marks.push({ percent: at(usage.blockingAt), label: `waits · ${compactTokens(usage.blockingAt)}`, hard: true });
	}
	let note = "";
	if (usage.contextTokens === null) note = "Nothing sent yet.";
	else if (usage.blockingAt !== null && tokens >= usage.blockingAt) note = "The next message waits for a summary.";
	else if (usage.backgroundAt !== null && tokens >= usage.backgroundAt) {
		note = `A summary is due. The next message waits at ${compactTokens(usage.blockingAt ?? window)}.`;
	} else if (usage.backgroundAt !== null) {
		note = `${compactTokens(usage.backgroundAt - tokens)} to go before the next summary starts.`;
	}
	return {
		measured: true,
		percent,
		percentLabel: `${Math.round(percent)}%`,
		tokens: usage.contextTokens === null ? "—" : compactTokens(tokens),
		window: compactTokens(window),
		marks,
		note,
	};
}

/** One of the status rows under the context bar. */
export type StatusRow = {
	key: "summaries" | "worth-a-look";
	label: string;
	value: string;
	/** What opens under the row. */
	more: string;
	tone: "neutral" | "good" | "warn";
	/** A link from the explanation to the Usage page. */
	usageLink?: boolean;
};

/** "3 h ago" for the last summary, or "None yet"; with `stats`, what has happened since and when the latest ones were. */
export function summariesRow(usage: ContextUsage, now: number, stats?: ContextStats): StatusRow {
	const count = usage.compactions;
	const last = count > 0 && usage.lastCompactionAt !== null ? ` · last ${relativeTime(usage.lastCompactionAt, now)}` : "";
	const when =
		usage.backgroundAt === null
			? "When the context grows large"
			: `When the context passes ${compactTokens(usage.backgroundAt)} tokens`;
	const parts = [`${when}, earlier messages are replaced by a summary. The full transcript stays and can still be searched.`];
	if (stats !== undefined) {
		const messages = `${stats.messagesSinceSummary.toLocaleString("en-US")} message${stats.messagesSinceSummary === 1 ? "" : "s"}`;
		const calls = `${stats.toolCallsSinceSummary.toLocaleString("en-US")} tool call${stats.toolCallsSinceSummary === 1 ? "" : "s"}`;
		parts.push(`${count === 0 ? "So far" : "Since the last one"}: ${messages} and ${calls}.`);
		if (stats.summaryTimes.length > 1) {
			const latest = stats.summaryTimes.slice(-3).reverse().map((at) => relativeTime(at, now));
			parts.push(`The latest were ${latest.join(", ")}.`);
		}
	}
	return {
		key: "summaries",
		label: "Summaries",
		value: count === 0 ? "None yet" : `${count} so far${last}`,
		more: parts.join(" "),
		tone: "neutral",
	};
}

/** Dollars at API prices, only once they reach a cent. */
function aboutMoney(cost: number): string {
	return cost >= 0.01 ? ` · about ${usageMoney(cost)}` : "";
}

/**
 * The "worth a look" row: amber only when some misses have no clear cause. Without a cache miss count (an older
 * backend) or without misses there is nothing to say, so no row.
 */
export function worthALookRow(totals: CacheMissTotals | undefined): StatusRow | undefined {
	if (totals === undefined || totals.misses === 0) return undefined;
	const plural = (count: number) => `${count} cache miss${count === 1 ? "" : "es"}`;
	if (totals.unexplained === 0) {
		return {
			key: "worth-a-look",
			label: "Cache misses",
			value: `${plural(totals.misses)}, each after idle time or a change`,
			more: `${formatTokenCount(totals.missedTokens)} tokens were billed again at the full price after the conversation sat idle, the model was switched or the instructions changed. That is expected.${
				totals.missedCost >= 0.01 ? ` About ${usageMoney(totals.missedCost)} at API prices.` : ""
			}`,
			tone: "neutral",
		};
	}
	const last = totals.lastUnexplainedAt === null ? "" : ` Last one: ${exactTime(totals.lastUnexplainedAt)}.`;
	return {
		key: "worth-a-look",
		label: "Worth a look",
		value: `${plural(totals.unexplained)} with no clear cause${aboutMoney(totals.unexplainedCost)}`,
		more: `${formatTokenCount(totals.unexplainedTokens)} tokens were billed again at the full price with no idle gap, model switch or change of instructions: the start of the prompt changed between two requests, which shouldn't happen.${last} Cost is at API prices, an estimate and not a bill.`,
		tone: "warn",
		usageLink: true,
	};
}

/** What a conversation's own spend ledger (`pi.usage`) adds up to. */
export type SpendTotals = {
	/** Prompt tokens sent: new input plus what the cache read and wrote. */
	read: number;
	/** Tokens the model wrote. */
	written: number;
	cacheRead: number;
	/** Dollars at API prices. */
	cost: number;
};

type UsageBucket = Record<string, Record<string, unknown> | undefined>;

function count(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Add up the `pi.usage` document of a conversation view: every model's usage and the tools' own. The document is
 * pi-durable's `UsageState`, left untyped by the protocol; anything that does not look like it counts as nothing.
 * Undefined when the ledger is absent or still empty.
 */
export function spendTotals(doc: unknown): SpendTotals | undefined {
	if (typeof doc !== "object" || doc === null) return undefined;
	const total: SpendTotals = { read: 0, written: 0, cacheRead: 0, cost: 0 };
	for (const bucket of [(doc as { models?: UsageBucket }).models, (doc as { tools?: UsageBucket }).tools]) {
		if (typeof bucket !== "object" || bucket === null) continue;
		for (const usage of Object.values(bucket)) {
			if (typeof usage !== "object" || usage === null) continue;
			total.read += count(usage.input) + count(usage.cacheRead) + count(usage.cacheWrite);
			total.written += count(usage.output);
			total.cacheRead += count(usage.cacheRead);
			const cost = usage.cost;
			if (typeof cost === "object" && cost !== null) total.cost += count((cost as { total?: unknown }).total);
		}
	}
	return total.read === 0 && total.written === 0 ? undefined : total;
}

/** One number in "By the numbers". */
export type GlanceNumber = { value: string; label: string };

/** The numbers the ledger gives: tokens read and written, how much came from the cache, and the value at API prices. */
export function spendNumbers(spend: SpendTotals | undefined): GlanceNumber[] {
	if (spend === undefined) return [];
	const numbers: GlanceNumber[] = [
		{ value: bigCount(spend.read), label: "tokens read" },
		{ value: bigCount(spend.written), label: "tokens written" },
	];
	if (spend.read > 0 && spend.cacheRead > 0) {
		numbers.push({ value: `${Math.round((spend.cacheRead / spend.read) * 100)}%`, label: "read from the cache" });
	}
	if (spend.cost > 0) numbers.push({ value: usageMoney(spend.cost), label: "of work at API prices" });
	return numbers;
}

const WORDS_PER_TOKEN = 0.75;
const WORDS_PER_NOVEL = 100_000;

/** A count of words as it reads: "about 12,000 words", "about 3.1 million words". */
function wordsLabel(words: number): string {
	if (words >= 1_000_000) return `${Number((words / 1_000_000).toFixed(1))} million words`;
	const digits = Math.max(0, Math.floor(Math.log10(Math.max(1, words))) - 1);
	const step = 10 ** digits;
	return `${(Math.round(words / step) * step).toLocaleString("en-US")} words`;
}

/** Novels of about 100,000 words: "roughly 30 novels" (to the ten from ten up), "roughly 1 novel". */
function novelsLabel(words: number): string | undefined {
	const novels = words / WORDS_PER_NOVEL;
	if (novels < 1) return undefined;
	const rounded = novels >= 10 ? Math.round(novels / 10) * 10 : Math.round(novels);
	return `roughly ${rounded} novel${rounded === 1 ? "" : "s"}`;
}

const TENS = ["None", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

/**
 * Short, true lines about the conversation, for the fun line that changes on a tap. Each needs its own data, so a page
 * with little data has few; the caller shows nothing when there are none.
 */
export function funFacts(input: { spend?: SpendTotals; usage?: ContextUsage; extra?: string[] }): string[] {
	const facts: string[] = [];
	const { spend, usage } = input;
	if (spend !== undefined && spend.written >= 2000) {
		const words = spend.written * WORDS_PER_TOKEN;
		const novels = novelsLabel(words);
		facts.push(`It has written about ${wordsLabel(words)}${novels === undefined ? "" : `: ${novels}`}.`);
	}
	if (spend !== undefined && spend.read > 0 && spend.cacheRead / spend.read >= 0.5) {
		const tenths = Math.round((spend.cacheRead / spend.read) * 10);
		facts.push(`${TENS[tenths] ?? tenths} of every ten tokens it read came from the cache.`);
	}
	if (usage !== undefined && usage.contextTokens !== null && usage.contextTokens >= 10_000) {
		const words = usage.contextTokens * WORDS_PER_TOKEN;
		const novels = novelsLabel(words);
		facts.push(`Right now it holds about ${wordsLabel(words)} in mind${novels === undefined ? "" : `: ${novels}`}.`);
	}
	if (usage !== undefined && usage.compactions >= 2) {
		facts.push(`It has summarised its own history ${usage.compactions} times.`);
	}
	facts.push(...(input.extra ?? []));
	return facts;
}

/** One slice of the system prompt's make-up. */
export type PromptPart = {
	key: "own" | "instructions" | "skills" | "model";
	label: string;
	tokens: number;
};

export type PromptMakeup = {
	tokens: number;
	parts: PromptPart[];
	/** "about 10.3k tokens". */
	tokensLabel: string;
	/** "1% of the window"; empty when the window is unknown. */
	shareLabel: string;
};

/**
 * What the system prompt is made of, by an estimate of four characters a token: the instruction files (SYSTEM.md,
 * APPEND_SYSTEM.md, AGENTS.md), the model notes, the skills list (measured from the prompt's own block when it is there)
 * and the harness's own sections, which is the rest.
 */
export function promptMakeup(context: ConversationContext, window: number | null): PromptMakeup {
	const prompt = context.systemPrompt;
	const total = estimateTokens(prompt);
	let instructionChars = 0;
	let modelChars = 0;
	for (const file of context.contextFiles) {
		if (file.kind === "model") modelChars += file.content.length;
		else instructionChars += file.content.length;
	}
	const open = prompt.indexOf("<available_skills>");
	const close = prompt.indexOf("</available_skills>");
	const skillChars =
		open >= 0 && close > open
			? close - open + "</available_skills>".length
			: context.skills.reduce((sum, skill) => sum + skill.name.length + skill.description.length + skill.path.length + 70, 0);
	const instructions = Math.ceil(instructionChars / 4);
	const model = Math.ceil(modelChars / 4);
	const skills = Math.ceil(skillChars / 4);
	const own = Math.max(0, total - instructions - model - skills);
	const parts: PromptPart[] = [
		{ key: "own", label: "Kemiri's own sections", tokens: own },
		{ key: "instructions", label: "Instruction files", tokens: instructions },
		{ key: "skills", label: "Skills list", tokens: skills },
		{ key: "model", label: "Model notes", tokens: model },
	];
	return {
		tokens: total,
		parts: parts.filter((part) => part.tokens > 0),
		tokensLabel: `about ${compactTokens(total)} tokens`,
		shareLabel:
			window !== null && window > 0
				? `${total / window < 0.01 ? "<1" : Math.round((total / window) * 100)}% of the window`
				: "",
	};
}

/** The "Instructions" row's meta: "3 files · 4.8 KB". */
export function instructionsMeta(fileCount: number, bytes: string): string {
	return fileCount === 0 ? "none" : `${fileCount} file${fileCount === 1 ? "" : "s"} · ${bytes}`;
}

/** The "Skills" row's meta: "31 offered · 2 read · 4 held back". */
export function skillsMeta(offered: number, read: number, heldBack: number): string {
	const parts = [`${offered} offered`, `${read} read`];
	if (heldBack > 0) parts.push(`${heldBack} held back`);
	return parts.join(" · ");
}

/** The "Tools" row's meta: "24 in 6 groups". */
export function toolsMeta(tools: number, groups: number): string {
	return tools === 0 ? "none" : `${tools} in ${groups} group${groups === 1 ? "" : "s"}`;
}

/** When a conversation began, as a short phrase: "Started today at 14:02", "Started yesterday", "Started 14 September". */
export function startedLabel(at: string, now: number): string | undefined {
	const ms = Date.parse(at);
	if (!Number.isFinite(ms)) return undefined;
	const started = new Date(ms);
	const today = new Date(now);
	const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
	const days = Math.round((dayStart(today) - dayStart(started)) / 86_400_000);
	if (days === 0) {
		return `Started today at ${started.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
	}
	if (days === 1) return "Started yesterday";
	const sameYear = started.getFullYear() === today.getFullYear();
	return `Started ${started.toLocaleDateString("en-GB", sameYear ? { day: "numeric", month: "long" } : { day: "numeric", month: "long", year: "numeric" })}`;
}

const DAY_MS = 86_400_000;

/** "97 days old", "3 hours old", "12 min old" for a conversation that began at `startedAt`. */
export function ageNumber(startedAt: string | null, now: number): GlanceNumber | undefined {
	const ms = startedAt === null ? Number.NaN : Date.parse(startedAt);
	if (!Number.isFinite(ms)) return undefined;
	const elapsed = Math.max(0, now - ms);
	if (elapsed >= DAY_MS) {
		const days = Math.floor(elapsed / DAY_MS);
		return { value: `${days.toLocaleString("en-US")} day${days === 1 ? "" : "s"}`, label: "old" };
	}
	const hours = Math.floor(elapsed / 3_600_000);
	if (hours >= 1) return { value: `${hours} hour${hours === 1 ? "" : "s"}`, label: "old" };
	return { value: `${Math.max(1, Math.round(elapsed / 60_000))} min`, label: "old" };
}

/** "Since 14 September" for a start that is not today; empty when it is unknown. */
export function sinceLabel(startedAt: string | null, now: number): string | undefined {
	if (startedAt === null) return undefined;
	const label = startedLabel(startedAt, now);
	return label?.replace(/^Started today at .*/, "Since today").replace(/^Started/, "Since");
}

/**
 * The page's figures in the order of the design: age, requests, tokens read and written, the share from the cache,
 * the value at API prices, what the cache saved, workers started and tool calls. Each comes from whichever source has it.
 */
export function glanceNumbers(spend: SpendTotals | undefined, stats: ContextStats | undefined, now: number): GlanceNumber[] {
	const ledger = new Map(spendNumbers(spend).map((number) => [number.label, number]));
	const numbers: (GlanceNumber | undefined)[] = [
		stats === undefined ? undefined : ageNumber(stats.startedAt, now),
		stats === undefined || stats.requests === 0 ? undefined : { value: stats.requests.toLocaleString("en-US"), label: "requests" },
		ledger.get("tokens read"),
		ledger.get("tokens written"),
		ledger.get("read from the cache"),
		ledger.get("of work at API prices"),
		stats?.savedByCache === null || stats?.savedByCache === undefined || stats.savedByCache < 0.01
			? undefined
			: { value: usageMoney(stats.savedByCache), label: "saved by the cache" },
		stats === undefined || stats.workersStarted === 0 ? undefined : { value: stats.workersStarted.toLocaleString("en-US"), label: "workers started" },
		stats === undefined || stats.toolCalls === 0 ? undefined : { value: stats.toolCalls.toLocaleString("en-US"), label: "tool calls" },
	];
	return numbers.filter((number): number is GlanceNumber => number !== undefined);
}

/** A day as "3 Dec". */
export function dayLabel(day: string): string {
	const [year, month, date] = day.split("-").map(Number);
	if (!year || !month || !date) return day;
	return new Date(year, month - 1, date).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export type ActivityView = {
	/** Bar heights, 0–100 each; a quiet day is a short stub. */
	bars: { height: number; title: string; peak: boolean }[];
	from: string;
	to: string;
	/** "Busiest: 3 Dec, 412 requests". */
	peak: string;
};

/** Requests a day as bars, with the span under them and the busiest day. Undefined when nothing was requested. */
export function activityView(activity: ContextActivity | undefined): ActivityView | undefined {
	if (activity === undefined || activity.days.length === 0) return undefined;
	const peak = Math.max(...activity.days.map((day) => day.requests));
	if (peak === 0) return undefined;
	const peakIndex = activity.days.findIndex((day) => day.requests === peak);
	const first = activity.days[0]!;
	return {
		bars: activity.days.map((day, index) => ({
			height: Math.max(6, (day.requests / peak) * 100),
			title: `${dayLabel(day.day)}: ${day.requests.toLocaleString("en-US")} request${day.requests === 1 ? "" : "s"}`,
			peak: index === peakIndex,
		})),
		from: dayLabel(first.day),
		to: "today",
		peak: `Busiest: ${dayLabel(activity.days[peakIndex]!.day)}, ${peak.toLocaleString("en-US")} request${peak === 1 ? "" : "s"}`,
	};
}

export type ToolBars = { name: string; count: string; share: number }[];

/** The most used tools as bars against the most used one. */
export function toolBars(stats: ContextStats | undefined): ToolBars {
	if (stats === undefined || stats.topTools.length === 0) return [];
	const top = stats.topTools[0]!.count;
	return stats.topTools.map((tool) => ({ name: tool.name, count: tool.count.toLocaleString("en-US"), share: (tool.count / top) * 100 }));
}

/** "19 hours", "3 days": a quiet stretch as it reads. */
export function quietLabel(ms: number): string {
	const hours = ms / 3_600_000;
	if (hours < 1) return `${Math.max(1, Math.round(ms / 60_000))} minutes`;
	if (hours < 48) return `${Math.round(hours)} hours`;
	return `${Math.round(hours / 24)} days`;
}

/** Facts only the log can tell: the busiest day and the longest quiet stretch. */
export function activityFacts(activity: ContextActivity | undefined): string[] {
	if (activity === undefined) return [];
	const facts: string[] = [];
	if (activity.busiest !== null && activity.busiest.requests >= 5) {
		facts.push(`Its busiest day was ${dayLabel(activity.busiest.day)}, with ${activity.busiest.requests.toLocaleString("en-US")} requests.`);
	}
	if (activity.longestQuietMs !== null && activity.longestQuietMs >= 3_600_000) {
		facts.push(`Its longest quiet stretch was ${quietLabel(activity.longestQuietMs)}.`);
	}
	return facts;
}

export type SawView = {
	/** SVG path of the line, in a 300 by 52 box. */
	line: string;
	/** The same path closed along the bottom, for the soft fill. */
	area: string;
	/** Where the soft limit sits, as a y in the same box; absent when unknown. */
	guide?: number;
	label: string;
};

const SAW_WIDTH = 300;
const SAW_HEIGHT = 52;

/** The sawtooth: the context's size over the last week, climbing and dropping at each summary. */
export function sawView(points: ContextActivity["contextOverTime"] | undefined, usage: ContextUsage): SawView | undefined {
	if (points === undefined || points.length < 3 || usage.contextWindow === null) return undefined;
	const top = Math.max(usage.backgroundAt ?? 0, ...points.map((point) => point.tokens)) * 1.22 || 1;
	const first = points[0]!.at;
	const span = Math.max(1, points[points.length - 1]!.at - first);
	const x = (at: number) => ((at - first) / span) * SAW_WIDTH;
	const y = (tokens: number) => SAW_HEIGHT - (tokens / top) * SAW_HEIGHT;
	const line = points.map((point, index) => `${index === 0 ? "M" : "L"}${x(point.at).toFixed(1)} ${y(point.tokens).toFixed(1)}`).join("");
	return {
		line,
		area: `${line}L${SAW_WIDTH} ${SAW_HEIGHT}L0 ${SAW_HEIGHT}Z`,
		...(usage.backgroundAt === null ? {} : { guide: y(usage.backgroundAt) }),
		label: span >= 6 * DAY_MS ? "Last 7 days" : "Since it started",
	};
}
