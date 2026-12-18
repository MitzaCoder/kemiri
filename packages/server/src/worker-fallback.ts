import { configure, type ConversationId, type Tx } from "@earendil-works/pi-durable";
import type { ModelRef, ThinkingLevel, WorkerModel } from "@kemiri/protocol";

export type ModelHealth = (model: ModelRef) => string | undefined;
export type OwnerModelRequest = { quote: string; entryId: number; model: ModelRef };
export type ModelRoute = {
	ownerModelRequest?: OwnerModelRequest;
	/** Absent for pinned models. An empty tail still gets exhaustion handling. */
	fallbacks?: WorkerModel[];
	modelNote?: string;
};
export type ModelMove = (reason: string) => ((tx: Tx) => Promise<void>) | undefined;

type Run = ModelRoute & { model: ModelRef; thinkingLevel: ThinkingLevel | null; conversationId: number; updatedAt: string };

/** Snapshot the order at launch. A later settings edit cannot reorder an in-flight run. */
export function firstUsable(models: readonly WorkerModel[], health: ModelHealth) {
	const skipped: string[] = [];
	for (const [index, model] of models.entries()) {
		const reason = health(model);
		if (!reason) return { model, skipped, fallbacks: models.slice(index + 1) };
		skipped.push(`${model.modelId} ${reason}`);
	}
}

export function modelMove(
	run: Run, health: ModelHealth, current: (tx: Tx) => Promise<Run | undefined>,
	isOfficialAgent?: (model: ModelRef) => boolean,
): ModelMove | undefined {
	const tail = run.fallbacks;
	if (!tail) return;
	return reason => {
		const next = firstUsable(tail, health);
		if (!next) return;
		return async tx => {
			const record = await current(tx);
			if (!record || record.conversationId !== run.conversationId || record.model.provider !== run.model.provider || record.model.modelId !== run.model.modelId) return;
			const { provider, modelId, thinkingLevel } = next.model;
			record.model = { provider, modelId };
			record.thinkingLevel = thinkingLevel ?? null;
			record.fallbacks = next.fallbacks;
			record.modelNote = `Moved to ${modelId}: ${[`${run.model.modelId} ${reason}`, ...next.skipped].join(", ")}.`;
			record.updatedAt = new Date().toISOString();
			const official = isOfficialAgent?.(record.model);
			await configure(tx, record.conversationId as ConversationId, {
				model: record.model,
				thinkingLevel: official ? "off" : record.thinkingLevel,
				...(official ? { compaction: { enabled: false }, modelTools: [] }
					: isOfficialAgent?.(run.model) ? { compaction: null, modelTools: null } : {}),
			});
		};
	};
}
