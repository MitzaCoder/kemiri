/**
 * The model catalog as the app's pickers show it: a search over every model a
 * backend offers, grouped by provider. Pure, so the composer's pickers and the
 * project settings page share one search and it can be tested without a
 * component.
 */
import type { ModelInfo, ModelRef, ProviderInfo, ThinkingLevel } from "@kemiri/protocol";
import { shortenSharedModelName } from "@kemiri/client";
import type { ComboOption } from "./combobox.ts";
import { OFFICIAL_AGENT_LABEL, isOfficialAgentModel, providerDisplayName } from "./official-agents.ts";

/** How a model is named on the wire and in a list key: `provider/modelId`. */
export function modelKey(model: ModelRef): string {
	return `${model.provider}/${model.modelId}`;
}

export function sameModel(left: ModelRef, right: ModelRef): boolean {
	return left.provider === right.provider && left.modelId === right.modelId;
}

/** Compact chip name only: use the entire provider catalog, not the filtered picker list. */
export function shortModelLabel(model: ModelRef | null, models: readonly ModelInfo[], fallback: string): string {
	if (model === null) return fallback;
	const current = models.find((entry) => sameModel(entry, model));
	return current === undefined ? model.modelId : shortenSharedModelName(current.name,
		models.filter((entry) => entry.provider === current.provider).map((entry) => entry.name));
}

/** Carry the draft thinking level to another model only when it offers that level. */
export function thinkingForModel(model: ModelInfo, level: ThinkingLevel | null): ThinkingLevel | null {
	return level !== null && model.thinkingLevels.includes(level) ? level : null;
}

/** A provider's display name, or its ID when the backend did not list it. */
export function providerName(providers: readonly ProviderInfo[], id: string): string {
	const name = providers.find((provider) => provider.id === id)?.name;
	return name === undefined ? id : providerDisplayName(name);
}

export type ModelGroup = {
	id: string;
	label: string;
	models: ModelInfo[];
};

/**
 * The models matching `query` (matched against name, ID and provider), grouped by
 * provider and ordered by the provider's display name. No query means the whole
 * catalog, in the order the backend listed it.
 */
export function groupModels(
	models: readonly ModelInfo[],
	providers: readonly ProviderInfo[],
	query = "",
): ModelGroup[] {
	const needle = query.trim().toLowerCase();
	const matches = models.filter(
		(model) =>
			needle.length === 0 ||
			`${model.name} ${model.modelId} ${model.provider} ${providerName(providers, model.provider)}`
				.toLowerCase()
				.includes(needle)
	);
	const byProvider = new Map<string, ModelInfo[]>();
	for (const model of matches) {
		const list = byProvider.get(model.provider) ?? [];
		list.push(model);
		byProvider.set(model.provider, list);
	}
	return [...byProvider.entries()]
		.map(([id, list]) => ({ id, label: providerName(providers, id), models: list }))
		.sort((left, right) => left.label.localeCompare(right.label));
}

/** A context window the way a list shows it: "200k", "1M". */
export function contextSize(tokens: number): string {
	if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(1))}M`;
	if (tokens >= 1000) return `${Math.round(tokens / 1000)}k`;
	return String(tokens);
}

/**
 * The line under a model's name in a list: its ID, its context window (an official agent reports none) and, for an
 * official agent's model, the hint that it runs as a worker.
 */
export function modelDescription(model: ModelInfo, providers: readonly ProviderInfo[]): string {
	return [
		model.modelId,
		model.contextWindow > 0 ? `${contextSize(model.contextWindow)} context` : undefined,
		isOfficialAgentModel(model, providers) ? OFFICIAL_AGENT_LABEL : undefined
	]
		.filter((part) => part !== undefined)
		.join(" · ");
}

/**
 * The catalog as combobox options: one group per provider (ordered by the provider's name), models by name, the
 * model's ID and context window under its name and a chip when its provider has no credential yet.
 */
export function modelOptions(models: readonly ModelInfo[], providers: readonly ProviderInfo[]): ComboOption[] {
	return [...models]
		.sort(
			(left, right) =>
				providerName(providers, left.provider).localeCompare(providerName(providers, right.provider)) ||
				left.name.localeCompare(right.name),
		)
		.map((model) => ({
			value: modelKey(model),
			label: model.name,
			description: modelDescription(model, providers),
			group: model.provider,
			groupLabel: providerName(providers, model.provider),
			keywords: model.provider,
			...(model.configured ? {} : { badge: "no credential", badgeTone: "warn" as const }),
		}));
}
