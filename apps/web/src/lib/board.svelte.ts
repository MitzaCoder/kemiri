import { saveWithCloseChoice, type TaskSaveOptions, type OpenPartsChoice } from "./task-close.js";
import { taskStateSupported, taskWithStateSupport } from "./task-state.js";
/**
 * One project's board, live: the server pushes the live board on every change (`board.state` / `board.delta`), so a
 * screen replaces what it holds; `board.get` fills it in on connect and after a reconnect. Archived tasks are not
 * pushed, so they are read when the user asks for them, on reconnect while shown, and only on pushes that could have
 * changed archived rows (a live task leaving the board, a changed `archivedLinks` entry, or an archived-only edit).
 * Saves and answers go through here and report a conflict as an outcome, with the newer row read back, instead of
 * throwing.
 */
import { taskActivitySupported } from './task-activity.js';
import { boardConflict, boardStateIsFor, errorFromResponse, type ClientState, type HarnessClient } from "@kemiri/client";
import { questionClarifySupported, questionNeedsAnswer } from "./question-clarify.js";
import type {
	Board,
	BoardFeedback,
	BoardFeedbackState,
	BoardQuestion,
	BoardQuestionClarifyResponse,
	BoardTask,
	BoardTaskBrief,
	BoardTaskInput,
	BoardTaskSnapshot,
} from "@kemiri/protocol";

export type SaveOutcome =
	| { kind: "saved"; task: BoardTask; closedParts?: boolean }
	| { kind: "cancelled" }
	/** The row moved on; `newer` is its current state, undefined when it is gone. */
	| { kind: "conflict"; newer: BoardTask | undefined }
	| { kind: "failed"; message: string };

import { writeLater, type LaterTarget, type LaterDeadline } from './attention-later.js';
import { workDay } from './work-day.svelte.js';

export type ClarifyOutcome =
	| { kind: "clarified"; question: BoardQuestion }
	| { kind: "conflict"; newer: BoardQuestion | undefined }
	| { kind: "failed"; message: string };

export type AnswerOutcome =
	| { kind: "answered"; question: BoardQuestion }
	| { kind: "conflict"; newer: BoardQuestion | undefined }
	| { kind: "failed"; message: string };

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export class ProjectBoard {
	readonly projectId: string;
	board = $state<Board | undefined>(undefined);
	/** Archived tasks, read while `showArchived` is on. */
	archived = $state<BoardTask[]>([]);
	showArchived = $state(false);
	loaded = $state(false);
	/** Activity requires an explicit hello capability, unlike legacy assumed support. */
	activityEnabled = $state(false);
	freshnessEnabled = $state(false);
	stateEnabled = $state(false);
	clarifyEnabled = $state(false);
	taskFieldsEnabled = $state(false);
	partsEnabled = $state(false);
	requestAttention = $state(false);
	requestDigest = $state(false);
	laterEnabled = $state(false);
	closeQuestion = $state<{ text: string; answer: (choice: OpenPartsChoice | undefined) => void } | undefined>(undefined);

	async #askClose(text: string): Promise<OpenPartsChoice | undefined> {
		return new Promise(resolve => {
			this.closeQuestion = { text, answer: choice => { this.closeQuestion = undefined; resolve(choice); } };
		});
	}
	error = $state<string | undefined>(undefined);

	/** Live tasks and, when asked for, the archived ones. */
	readonly tasks = $derived.by(() => {
		const live = this.board?.tasks ?? [];
		if (!this.showArchived) return live;
		const ids = new Set(live.map((task) => task.id));
		return [...live, ...this.archived.filter((task) => !ids.has(task.id))];
	});
	readonly openQuestionCount = $derived((this.board?.questions ?? []).filter(questionNeedsAnswer).length);

	readonly #client: HarnessClient;
	readonly #unsubscribeBoard: () => void;
	readonly #unsubscribeState: () => void;
	#lastRawBoard: Board | undefined;
	#archivedSequence = 0;
	#archivedInFlight: Promise<void> | undefined;
	#stopped = false;

	setLater = (target: LaterTarget, deadline: LaterDeadline) => writeLater(this.#client, this.projectId, target, deadline, workDay.start);

	async acknowledgeFailure(failureId: string): Promise<void> {
		const response = await this.#client.request({ type: 'threads.acknowledgeFailure', projectId: this.projectId, failureId });
		if (response.type === 'error') throw new Error(response.error.message);
	}

	constructor(client: HarnessClient, projectId: string) {
		this.projectId = projectId;
		this.#client = client;
		this.#unsubscribeBoard = client.onBoardState((state) => {
			if (this.#stopped || !boardStateIsFor(state, projectId)) return;
			const previous = this.#lastRawBoard;
			this.#lastRawBoard = state.board;
			this.#apply(state.board);
			if (this.showArchived) {
				this.#pruneLiveFromArchived(state.board);
				if (!state.liveOnly && this.#shouldRefreshArchived(previous, state.board)) {
					void this.#readArchived();
				}
			}
		});
		const loadWithCapabilities = (state: ClientState) => {
			if (state.status !== "ready") return;
			this.activityEnabled = taskActivitySupported(state.features);
			this.freshnessEnabled = state.features?.includes('task-freshness') ?? false;
			this.stateEnabled = taskStateSupported(state.features);
			this.clarifyEnabled = questionClarifySupported(state.features);
			this.taskFieldsEnabled = state.features?.includes("task-fields") ?? false;
			this.partsEnabled = state.features?.includes("task-part-states") ?? false;
			this.requestAttention = state.features?.includes("request-attention") ?? false;
			this.laterEnabled = state.features?.includes("attention-later") ?? false;
			this.requestDigest = state.features?.includes("request-digest") ?? false;
			void this.load();
		};
		// Subscribe for the next hello, but also read the current one: subscribe does not replay it.
		this.#unsubscribeState = client.subscribe(loadWithCapabilities);
		loadWithCapabilities(client.state);
	}

	async load(): Promise<void> {
		if (this.#stopped || !this.#client.connected) return;
		try {
			// The live read is delivered through the same listener as deltas, in wire order.
			if (this.#client.state.features?.includes("board-delta")) {
				await this.#client.readBoard(this.projectId);
				if (!this.#stopped && this.showArchived) await this.#readArchived();
				return;
			}
			const board = await this.#client.readBoard(this.projectId, { includeArchived: this.showArchived });
			if (this.#stopped) return;
			this.#lastRawBoard = board;
			this.#apply(board);
			if (this.showArchived) this.archived = board.tasks.filter((task) => task.archived).map(task => taskWithStateSupport(task, this.stateEnabled, this.partsEnabled));
		} catch (error) {
			if (this.#stopped) return;
			this.error = messageOf(error);
		}
	}

	async setShowArchived(show: boolean): Promise<void> {
		this.showArchived = show;
		this.#archivedSequence += 1;
		if (show) await this.#readArchived();
		else this.archived = [];
	}

	task(id: string): BoardTask | undefined {
		return this.tasks.find((task) => task.id === id);
	}

	question(id: string): BoardQuestion | undefined {
		return this.board?.questions.find((question) => question.id === id);
	}

	/** An archived task (settled for more than a week), which the live board leaves out; undefined when it is gone. */
	async findArchived(id: string): Promise<BoardTask | undefined> {
		const board = await this.#client.readBoard(this.projectId, { includeArchived: true });
		const task = board.tasks.find((task) => task.id === id);
		return task ? taskWithStateSupport(task, this.stateEnabled, this.partsEnabled) : undefined;
	}

	/** A task's snapshots, oldest first. */
	history(taskId: string): Promise<BoardTaskSnapshot[]> {
		return this.#client.readTaskHistory(this.projectId, taskId);
	}

	/** A task's timeline, oldest first, and its feedback entries, open ones first. */
	timeline(taskId: string, grouped = false, delivery = false): ReturnType<HarnessClient['readTaskTimeline']> {
		return this.#client.readTaskTimeline(this.projectId, taskId, { ...(grouped ? { grouped: true } : {}), ...(delivery ? { delivery: true } : {}) });
	}

	/** Dismiss, reopen or otherwise set a feedback entry; the entry as stored. Throws what the server refused with. */
	setFeedback(taskId: string, feedbackId: string, state: BoardFeedbackState, note?: string): Promise<BoardFeedback> {
		return this.#client.setFeedbackState(this.projectId, taskId, feedbackId, state, note);
	}

	/** Archived tasks that the shown tasks link to, so a link to one can still name it. */
	readonly archivedLinks = $derived<readonly BoardTaskBrief[]>(this.board?.archivedLinks ?? []);

	/**
	 * Create (no `taskId`) or change a task read at `expectedRevision`. A `note` (why the user made the change) reaches the
	 * coordinator with it, on a backend with `board-moves`.
	 */
	async saveTask(
		input: BoardTaskInput,
		options: TaskSaveOptions = {},
	): Promise<SaveOutcome> {
		try {
			const outcome = await saveWithCloseChoice(input, options, {
				enabled: this.stateEnabled, tasks: () => this.tasks,
				refresh: () => this.#refresh(), ask: text => this.#askClose(text),
				save: (input, options) => this.#client.saveBoardTask(this.projectId, input, options),
			});
			if (outcome.kind === 'saved') {
				// The answer to a save leaves the workers out; the next board update brings them.
				const { workers, workerCounts } = this.task(outcome.task.id) ?? {};
				outcome.task = taskWithStateSupport({ ...(workers ? { workers } : {}), ...(workerCounts ? { workerCounts } : {}), ...outcome.task }, this.stateEnabled, this.partsEnabled);
				if (!this.#stopped) this.#upsertTask(outcome.task);
			}
			return outcome;
		} catch (error) {
			if (boardConflict(error)) {
				await this.#refresh();
				return { kind: "conflict", newer: options.taskId === undefined ? undefined : this.task(options.taskId) };
			}
			return { kind: "failed", message: messageOf(error) };
		}
	}

	/** Put the shown tasks in this order. The list moves at once; a refusal reads the board again. */
	async reorder(taskIds: string[]): Promise<string | undefined> {
		const previous = this.board;
		if (previous !== undefined) {
			const position = new Map(taskIds.map((id, index) => [id, index]));
			const reordered = previous.tasks.map((task) => ({ ...task, order: position.get(task.id) ?? task.order + taskIds.length }));
			this.board = { ...previous, tasks: reordered.sort((left, right) => left.order - right.order) };
		}
		try {
			await this.#client.reorderBoardTasks(this.projectId, taskIds);
			return undefined;
		} catch (error) {
			await this.#refresh();
			return messageOf(error);
		}
	}

	async answer(questionId: string, expectedRevision: number, answer: string): Promise<AnswerOutcome> {
		try {
			const question = await this.#client.answerBoardQuestion(this.projectId, questionId, expectedRevision, answer);
			if (!this.#stopped) this.#upsertQuestion(question);
			return { kind: "answered", question };
		} catch (error) {
			if (boardConflict(error)) {
				await this.#refresh();
				return { kind: "conflict", newer: this.question(questionId) };
			}
			return { kind: "failed", message: messageOf(error) };
		}
	}

	async clarify(questionId: string, expectedRevision: number, text: string): Promise<ClarifyOutcome> {
		if (!this.clarifyEnabled) return { kind: "failed", message: "This backend does not support Ask back." };
		try {
			const response = await this.#client.request<BoardQuestionClarifyResponse>({
				type: "board.question.clarify", projectId: this.projectId, questionId, expectedRevision, text,
			});
			if (response.type === "error") throw errorFromResponse(response);
			if (!this.#stopped) this.#upsertQuestion(response.question);
			return { kind: "clarified", question: response.question };
		} catch (error) {
			if (boardConflict(error)) {
				await this.#refresh();
				return { kind: "conflict", newer: this.question(questionId) };
			}
			return { kind: "failed", message: messageOf(error) };
		}
	}

	stop(): void {
		this.closeQuestion?.answer(undefined);
		this.#stopped = true;
		this.#unsubscribeState();
		this.#unsubscribeBoard();
	}

	async #refresh(): Promise<void> {
		await this.load();
	}

	async #readArchived(): Promise<void> {
		if (this.#archivedInFlight !== undefined) return this.#archivedInFlight;
		const sequence = this.#archivedSequence;
		const run = (async () => {
			try {
				const board = await this.#client.readBoard(this.projectId, { includeArchived: true });
				if (!this.#stopped && this.showArchived && sequence === this.#archivedSequence) {
					this.archived = board.tasks
						.filter((task) => task.archived)
						.map(task => taskWithStateSupport(task, this.stateEnabled, this.partsEnabled));
				}
			} catch (error) {
				if (!this.#stopped && this.showArchived && sequence === this.#archivedSequence) {
					this.error = messageOf(error);
				}
			}
		})();
		let tracked!: Promise<void>;
		tracked = run.finally(() => {
			if (this.#archivedInFlight === tracked) this.#archivedInFlight = undefined;
		});
		this.#archivedInFlight = tracked;
		return tracked;
	}

	#pruneLiveFromArchived(board: Board): void {
		if (this.archived.length === 0) return;
		const liveIds = new Set(board.tasks.filter((task) => !task.archived).map((task) => task.id));
		if (this.archived.some((task) => liveIds.has(task.id))) {
			this.archived = this.archived.filter((task) => !liveIds.has(task.id));
		}
	}

	#shouldRefreshArchived(previous: Board | undefined, next: Board): boolean {
		if (previous === undefined) return false;
		const nextLiveIds = new Set(next.tasks.filter((task) => !task.archived).map((task) => task.id));
		if (previous.tasks.some((task) => !task.archived && !nextLiveIds.has(task.id))) return true;
		const archivedById = new Map(this.archived.map((task) => [task.id, task]));
		if ((next.archivedLinks ?? []).some((link) => {
			const known = archivedById.get(link.id);
			return known === undefined || known.title !== link.title || known.status !== link.status;
		})) return true;
		// An edit to an already-archived task updates `updatedAt` without changing any live row.
		if (next.updatedAt !== previous.updatedAt && sameLiveBoardContent(previous, next)) return true;
		return false;
	}

	#apply(board: Board): void {
		this.board = { ...board, tasks: board.tasks.filter((task) => !task.archived).map(task => taskWithStateSupport(task, this.stateEnabled, this.partsEnabled)) };
		this.loaded = true;
		this.error = undefined;
	}

	#upsertTask(task: BoardTask): void {
		task = taskWithStateSupport(task, this.stateEnabled, this.partsEnabled);
		if (this.showArchived) {
			const rest = this.archived.filter((entry) => entry.id !== task.id);
			if (task.archived) this.archived = [...rest, task].sort((left, right) => left.order - right.order);
			else if (rest.length !== this.archived.length) this.archived = rest;
		}
		if (this.board === undefined) return;
		const tasks = [...this.board.tasks];
		const index = tasks.findIndex((entry) => entry.id === task.id);
		if (index === -1) tasks.push(task);
		else tasks[index] = task;
		this.board = { ...this.board, tasks: tasks.filter((entry) => !entry.archived).sort((left, right) => left.order - right.order) };
	}

	#upsertQuestion(question: BoardQuestion): void {
		if (this.board === undefined) return;
		const questions = this.board.questions.map((entry) => (entry.id === question.id && entry.revision <= question.revision ? question : entry));
		this.board = { ...this.board, questions };
	}
}

function sameLiveBoardContent(previous: Board, next: Board): boolean {
	if (previous.tasks === next.tasks && previous.questions === next.questions && previous.decisions === next.decisions) {
		return true;
	}
	if (
		previous.tasks.length !== next.tasks.length ||
		previous.questions.length !== next.questions.length ||
		(previous.decisions?.length ?? 0) !== (next.decisions?.length ?? 0)
	) {
		return false;
	}
	for (let i = 0; i < previous.tasks.length; i += 1) {
		const a = previous.tasks[i]!;
		const b = next.tasks[i]!;
		if (a === b) continue;
		if (
			a.id !== b.id ||
			a.revision !== b.revision ||
			a.order !== b.order ||
			a.status !== b.status ||
			a.updatedAt !== b.updatedAt ||
			a.report.revision !== b.report.revision
		) {
			return false;
		}
	}
	for (let i = 0; i < previous.questions.length; i += 1) {
		const a = previous.questions[i]!;
		const b = next.questions[i]!;
		if (a === b) continue;
		if (a.id !== b.id || a.revision !== b.revision) return false;
	}
	const prevDecisions = previous.decisions ?? [];
	const nextDecisions = next.decisions ?? [];
	for (let i = 0; i < prevDecisions.length; i += 1) {
		const a = prevDecisions[i]!;
		const b = nextDecisions[i]!;
		if (a === b) continue;
		if (a.id !== b.id || a.text !== b.text || a.why !== b.why) return false;
	}
	return JSON.stringify([previous.tasks, previous.questions, prevDecisions]) ===
		JSON.stringify([next.tasks, next.questions, nextDecisions]);
}
