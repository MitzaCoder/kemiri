import { defineDoc, LiveDoc, type ConversationId, type EntryRecord, type Harness, type Tx } from "@earendil-works/pi-durable";
import type { Answer, AnswerExchange, AnswerWork, WorkerSummary } from "@kemiri/protocol";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { ServerError } from "./errors.ts";
import { describeContent, splitTaskReference } from "./queued-inputs.ts";
import { stateKind } from "./state-identity.ts";
import { OWNER_CHAT_ENTRY } from "./wire.ts";

type StoredAnswer = Omit<Answer, "working" | "related" | "pinned" | "read" | "exchanges" | "filedBy"> &
	Partial<Pick<Answer, "related" | "pinned" | "read" | "exchanges" | "filedBy">> & { working?: Pick<AnswerWork, "workerId"> };

// Bound cold replay independently of the board checkpoint, without writing a revision for a read.
const MAX_ANSWER_DELTAS = 64;

type AnswersState = { nextId?: number; answers?: Record<string, StoredAnswer> };
export const AnswersDoc = defineDoc<AnswersState>({
	kind: stateKind("answers"), version: 1, scope: "conversation", history: "latest", fork: "initial", checkpointWhen: (_state, _ops, { deltasSinceBase }) => deltasSinceBase >= MAX_ANSWER_DELTAS, initial: () => ({}),
});

/** Only the latest answering run per coordinator is needed. No chat text or run history here. */
const AnswerTurnDoc = defineDoc<{ first?: number; addedTask?: boolean; answerId?: string; questionEntryId?: number; finished?: boolean }>({
	kind: stateKind("answer-turn"), version: 1, scope: "conversation", history: "latest", fork: "initial", checkpointWhen: () => true, initial: () => ({}),
});

export type OwnerQuestion = { question: string; questionEntryId: number; answerId?: string; taskId?: string; feedbackId?: string };
export function ownerQuestion(entry: EntryRecord): OwnerQuestion | undefined {
	if (entry.kind !== OWNER_CHAT_ENTRY) return undefined;
	const message = entry.model?.find(message => message.role === "user");
	if (!message) return undefined;
	const data = entry.data as { answerId?: string; ownerQuestion?: string; taskId?: string; feedbackId?: string } | undefined;
	const reference = splitTaskReference(describeContent(message.content).text);
	const scoped = data?.ownerQuestion === undefined ? reference :
		{ text: data.ownerQuestion, taskId: data.taskId, feedbackId: data.feedbackId ?? reference.feedbackId };
	return {
		question: scoped.text,
		questionEntryId: entry.id,
		...(data?.answerId === undefined ? {} : { answerId: data.answerId }),
		...(scoped.taskId === undefined ? {} : { taskId: scoped.taskId }),
		...(scoped.feedbackId === undefined ? {} : { feedbackId: scoped.feedbackId }),
	};
}

export function isOwnerQuestion(question: string): boolean {
	const text = question.trim();
	return text.length > 0 && (text.endsWith("?") || /^(?:who|what|where|when|why|which|whose|whom|how|is|are|am|was|were|can|could|do|does|did|have|has|had|will|would|should|may|might)\b/i.test(text));
}

export function shouldFileAnswer(question: string, reply: string): boolean {
	const text = question.trim();
	return !!text && (reply.trim().length >= 600 || (text.length < 400 && isOwnerQuestion(text)));
}

// Extract prose, keeping headings as their own paragraphs and remembering the first code line
// for code-only questions. Quotes and fenced code must never become a prose title.
function questionTitleParts(question: string): { paragraphs: string[]; firstCodeLine?: string } {
	const paragraphs: string[] = [];
	let lines: string[] = [];
	let fence: string | undefined;
	let firstCodeLine: string | undefined;
	const endParagraph = () => {
		if (lines.length) paragraphs.push(lines.join(" "));
		lines = [];
	};
	for (const raw of question.split(/\r?\n/)) {
		const line = raw.trim();
		if (fence) {
			if (line.startsWith(fence) && new RegExp(`^${fence[0]}{${fence.length},}$`).test(line)) fence = undefined;
			else if (line && !firstCodeLine) firstCodeLine = line;
			continue;
		}
		const opening = line.match(/^(`{3,}|~{3,})/);
		if (opening) {
			endParagraph();
			fence = opening[1];
			continue;
		}
		if (!line || line.startsWith(">") || /^[-*_\s]+$/.test(line)) {
			endParagraph();
			continue;
		}
		const heading = /^#+(?:\s|$)/.test(line);
		const prose = line.replace(/^#+\s*|\s+#+$/g, "")
			.replace(/^([-*+] |\d+[.)] )/, "")
			.replace(/!?\[([^\]]+)\]\([^)]*\)/g, "$1")
			.replace(/[`*_~]/g, "").trim();
		if (!prose) continue;
		if (heading) endParagraph();
		lines.push(prose);
		if (heading) endParagraph();
	}
	endParagraph();
	return { paragraphs, firstCodeLine };
}

function hasAnswerTitleProse(title: string): boolean {
	return questionTitleParts(title).paragraphs.length > 0;
}

const titleSentences = new Intl.Segmenter(undefined, { granularity: "sentence" });
const titleGraphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const titleWords = new Intl.Segmenter(undefined, { granularity: "word" });

function shortenAnswerTitle(title: string): string {
	const limit = 80;
	const characters = [...titleGraphemes.segment(title)];
	if (characters.length <= limit) return title;
	const cutoff = characters[limit - 1]!.index;
	let boundary = 0;
	for (const word of titleWords.segment(title)) {
		const end = word.index + word.segment.length;
		if (end > cutoff) break;
		if (word.isWordLike) boundary = end;
	}
	return `${title.slice(0, boundary || cutoff).trimEnd()}…`;
}

export function answerTitle(question: string): string {
	const { paragraphs, firstCodeLine } = questionTitleParts(question);
	const sentences = paragraphs.flatMap(paragraph => [...titleSentences.segment(paragraph)]
		.map(({ segment }) => segment.trim().replace(/\s+/g, " ")));
	const sentence = sentences.find(sentence => /[?？؟][”’"')\]]*$/u.test(sentence)) ?? sentences[0];
	return shortenAnswerTitle(sentence ?? (firstCodeLine ? `Pasted code: ${firstCodeLine}` : "Question"));
}

export function answerMatchesQuery(query: string | undefined, ...fields: string[]): boolean {
	const terms = query?.trim().toLowerCase().split(/\s+/).filter(Boolean) ?? [];
	const text = fields.join("\n").toLowerCase();
	return terms.every(term => text.includes(term));
}

export function withWorkerProgress(answer: Answer, now: number, workers: readonly WorkerSummary[]): Answer {
	if (!answer.working) return answer;
	const { workerId } = answer.working;
	const worker = workers.find(worker => worker.id === workerId && (worker.threadId ?? "main") === answer.coordinatorId);
	const status = !workerId ? "running" : !worker ? "unavailable" : worker.status === "idle" || worker.status === "done" ? "awaiting_reply" : worker.status;
	return { ...answer, working: { ...answer.working, status, elapsedMinutes: Math.max(0, Math.floor((now - Date.parse(answer.at)) / 60_000)) } };
}

function normalized(stored: StoredAnswer): Answer {
	const { related = [], pinned = false, read = false, exchanges = [], filedBy = "coordinator", ...answer } = JSON.parse(JSON.stringify(stored)) as StoredAnswer;
	return { ...answer, related, pinned, read, exchanges, filedBy };
}

function findAnswer(state: Readonly<AnswersState> | undefined, id: string): StoredAnswer {
	const answer = state?.answers?.[id];
	if (!answer) throw new ServerError("not_found", `Unknown answer ${id}.`);
	return answer;
}

function exchangeOf({ question, answer, at, coordinatorId, coordinatorTitle, filedBy, questionEntryId, entryId }: Answer): AnswerExchange {
	return { question, answer, at, coordinatorId, coordinatorTitle, filedBy,
		...(questionEntryId === undefined ? {} : { questionEntryId }), ...(entryId === undefined ? {} : { entryId }) };
}

export function taskDescriptionFromAnswer(answer: Answer, description?: string): string {
	return [description?.trim(), `### Question\n\n${answer.question}`, `### Answer\n\n${answer.answer}`].filter(Boolean).join("\n\n");
}

type FileAnswer = { title: string; answerId?: string; related: readonly string[]; exchange: AnswerExchange; working?: Pick<AnswerWork, "workerId"> };

export class AnswerStore {
	constructor(readonly harness: Harness, readonly coordinator: ConversationId, readonly changed: (id: string, deleted?: true) => void) {}

	/** Repair only titles without prose, once per stored answer. No write on subsequent opens. */
	async repairTitles(log: (message: string) => void): Promise<void> {
		const snapshot = await this.harness.snapshot(AnswersDoc, this.coordinator, BACKGROUND_CONTEXT);
		if (!Object.values(snapshot?.answers ?? {}).some(answer => !hasAnswerTitleProse(answer.title))) return;
		const repaired = await this.harness.commit(async tx => {
			const state = await tx.doc(AnswersDoc, this.coordinator);
			const ids: string[] = [];
			for (const answer of Object.values(state.answers ?? {})) {
				if (hasAnswerTitleProse(answer.title)) continue;
				answer.title = answerTitle(answer.question);
				ids.push(answer.id);
			}
			return ids;
		}, BACKGROUND_CONTEXT);
		if (repaired.length) {
			log(`answers title migration: repaired ${repaired.length} title(s)`);
			this.changed(repaired[0]!);
		}
	}

	async list(query?: string, includeWorking = false): Promise<Answer[]> {
		const state = await this.harness.snapshot(AnswersDoc, this.coordinator, BACKGROUND_CONTEXT);
		return Object.values(state?.answers ?? {}).filter(answer => includeWorking || !answer.working).map(normalized)
			.filter(answer => answerMatchesQuery(query, answer.title, answer.id, answer.working?.workerId ?? "",
				...[answer, ...answer.exchanges].flatMap(({ question, answer }) => [question, answer])))
			.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at.localeCompare(a.at) || Number(b.id.slice(1)) - Number(a.id.slice(1)));
	}

	async get(id: string): Promise<Answer> {
		return normalized(findAnswer(await this.harness.snapshot(AnswersDoc, this.coordinator, BACKGROUND_CONTEXT), id));
	}

	async update(id: string, fields: { pinned?: boolean; read?: boolean }): Promise<Answer> {
		const { answer, changed } = await this.harness.commit(async tx => {
			const stored = findAnswer(await tx.doc(AnswersDoc, this.coordinator), id);
			let changed = false;
			for (const field of ["pinned", "read"] as const) {
				const value = fields[field];
				if (value === undefined || value === (stored[field] ?? false)) continue;
				stored[field] = value;
				changed = true;
			}
			return { answer: normalized(stored), changed };
		}, BACKGROUND_CONTEXT);
		if (changed) this.changed(id);
		return answer;
	}

	/** Apply an exact snapshot of IDs, ignoring duplicates and answers deleted in the meantime. */
	async setRead(answerIds: readonly string[], read: boolean): Promise<string[]> {
		const { found, changed } = await this.harness.commit(async tx => {
			const state = await tx.doc(AnswersDoc, this.coordinator);
			const found: string[] = [];
			const changed: string[] = [];
			for (const id of new Set(answerIds)) {
				const stored = state.answers?.[id];
				if (!stored) continue;
				found.push(id);
				if ((stored.read ?? false) === read) continue;
				stored.read = read;
				changed.push(id);
			}
			return { found, changed };
		}, BACKGROUND_CONTEXT);
		// Existing clients invalidate the entire catalogue, not just this representative ID.
		if (changed.length) this.changed(changed[0]!);
		return found;
	}

	async delete(id: string): Promise<void> {
		const deleted = await this.harness.commit(async tx => {
			const state = await tx.doc(AnswersDoc, this.coordinator);
			if (!state.answers?.[id]) return false;
			delete state.answers[id];
			return true;
		}, BACKGROUND_CONTEXT);
		if (deleted) this.changed(id, true);
	}

	async inTransaction(tx: Tx, id: string): Promise<Answer> {
		return normalized(findAnswer(await tx.doc(AnswersDoc, this.coordinator), id));
	}

	async linkTask(tx: Tx, id: string, taskId: string): Promise<void> {
		const stored = findAnswer(await tx.doc(AnswersDoc, this.coordinator), id);
		stored.taskId = taskId;
		stored.related = [...new Set([...(stored.related ?? []), taskId])];
	}

	async copyTask(tx: Tx, taskId: string, title: string, exchange: AnswerExchange): Promise<Answer> {
		const state = await tx.doc(AnswersDoc, this.coordinator);
		const existing = Object.values(state.answers ?? {}).find(answer =>
			answer.taskId === taskId && answer.filedBy === "harness" && answer.question === title &&
			answer.questionEntryId === undefined && answer.answer === exchange.answer);
		if (existing) return normalized(existing);
		const answer = await this.#file(tx, { title, exchange, related: [taskId] });
		const stored = findAnswer(state, answer.id);
		stored.taskId = taskId;
		stored.read = true;
		return normalized(stored);
	}

	async completeWorking(tx: Tx, answerId: string, coordinatorId: string, reply: string, at: string): Promise<Answer> {
		const stored = findAnswer(await tx.doc(AnswersDoc, this.coordinator), answerId);
		if (!stored.working || stored.coordinatorId !== coordinatorId) {
			throw new ServerError("bad_request", "Only this coordinator's working answer can be completed without an owner message.");
		}
		stored.answer = reply;
		stored.at = at;
		stored.read = false;
		delete stored.working;
		return normalized(stored);
	}

	async recordTaskAdded(tx: Tx, conversationId: ConversationId): Promise<void> {
		const first = (await tx.doc(LiveDoc, conversationId)).run?.first;
		if (first !== undefined) (await this.#turn(tx, conversationId, first)).addedTask = true;
	}

	async fileInTurn(tx: Tx, conversationId: ConversationId, first: number, input: FileAnswer): Promise<Answer> {
		if ((await tx.doc(LiveDoc, conversationId)).run?.first !== first) {
			throw new ServerError("bad_request", "The owner turn has already ended.");
		}
		const answer = await this.#file(tx, input);
		const turn = await this.#turn(tx, conversationId, first);
		turn.answerId = answer.id;
		if (answer.questionEntryId !== undefined) turn.questionEntryId = answer.questionEntryId;
		return answer;
	}

	/** Finalize an explicit answer or file the fallback once, even if afterRun is retried. */
	async finishTurn(conversationId: ConversationId, input: {
		first: number; entryId: number; fallback?: FileAnswer;
	}): Promise<Answer | undefined> {
		const { answer, changed } = await this.harness.commit(async tx => {
			const turn = await tx.doc(AnswerTurnDoc, conversationId);
			const sameTurn = turn.first === input.first;
			if (sameTurn && turn.answerId) {
				const stored = (await tx.doc(AnswersDoc, this.coordinator)).answers?.[turn.answerId];
				// A deletion must not cause the answer to be recreated by the fallback.
				if (!stored) return { answer: undefined, changed: false };
				if (stored.working) return { answer: normalized(stored), changed: false };
				// Another coordinator may already have appended a newer exchange to the same answer.
				const exchange = stored.questionEntryId === turn.questionEntryId ? stored :
					stored.exchanges?.find(exchange => exchange.questionEntryId === turn.questionEntryId);
				const changed = exchange !== undefined && exchange.entryId !== input.entryId;
				if (!turn.finished) {
					if (changed) exchange.entryId = input.entryId;
					turn.finished = true;
				}
				const answer = normalized(stored);
				return { answer: exchange === undefined ? answer : { ...answer, ...exchangeOf({ ...answer, ...exchange }) }, changed };
			}
			if (input.fallback === undefined || (sameTurn && turn.addedTask)) return { answer: undefined, changed: false };
			// An owner can delete the thread's answer while its follow-up is running. Don't resurrect it.
			if (input.fallback.answerId && !(await tx.doc(AnswersDoc, this.coordinator)).answers?.[input.fallback.answerId]) {
				return { answer: undefined, changed: false };
			}
			const answer = await this.#file(tx, input.fallback);
			const run = await this.#turn(tx, conversationId, input.first);
			run.answerId = answer.id;
			if (answer.questionEntryId !== undefined) run.questionEntryId = answer.questionEntryId;
			run.finished = true;
			return { answer, changed: true };
		}, BACKGROUND_CONTEXT);
		if (answer && changed) this.changed(answer.id);
		return answer;
	}

	async #turn(tx: Tx, conversationId: ConversationId, first: number) {
		const turn = await tx.doc(AnswerTurnDoc, conversationId);
		if (turn.first !== first) {
			turn.first = first;
			delete turn.addedTask;
			delete turn.answerId;
			delete turn.questionEntryId;
			delete turn.finished;
		}
		return turn;
	}

	async #file(tx: Tx, { title, answerId, related, exchange, working }: FileAnswer): Promise<Answer> {
		const state = await tx.doc(AnswersDoc, this.coordinator);
		const previous = answerId === undefined ? undefined : normalized(findAnswer(state, answerId));
		let id = previous?.id;
		if (id === undefined) {
			const nextId = state.nextId ?? 1;
			id = `A${nextId}`;
			state.nextId = nextId + 1;
		}
		const preferredTitle = exchange.filedBy === "harness" ? previous?.title ?? title : title;
		const answer: Answer = {
			...exchange,
			...(previous?.working ? { question: previous.question, ...(previous.questionEntryId === undefined ? {} : { questionEntryId: previous.questionEntryId }) } : {}),
			...(working === undefined ? {} : { working, at: previous?.working ? previous.at : exchange.at }),
			id, title: hasAnswerTitleProse(preferredTitle) ? preferredTitle : answerTitle(exchange.question), read: working !== undefined, pinned: previous?.pinned ?? false,
			related: [...new Set([...(previous?.related ?? []), ...related])],
			...(previous?.taskId === undefined ? {} : { taskId: previous.taskId }),
			exchanges: previous ? previous.working ? previous.exchanges : [exchangeOf(previous), ...previous.exchanges] : [],
		};
		state.answers ??= {};
		state.answers[id] = answer;
		return answer;
	}
}
