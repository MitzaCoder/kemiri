import type { Models } from "@earendil-works/pi-ai";
import { defineExtension, defineTool, type Extension } from "@earendil-works/pi-durable";
import type { ModelRef } from "@kemiri/protocol";
import { Type, type Static } from "typebox";
import { modelDisplayName } from "./models.ts";
import { ANTIGRAVITY_PROVIDER } from "./official-agents/antigravity.ts";
import { OFFICIAL_AGENT_API } from "./official-agents/definition.ts";
import { isOfficialAgentProvider } from "./official-agents/provider.ts";
export const MODEL_NAME_DESCRIPTION = "A model name or provider/model ID. Use model_list to see this backend's choices.";

export const agentModelNameSchema = Type.Union([
	Type.String({ minLength: 1 }),
	Type.Object({ provider: Type.Optional(Type.String({ minLength: 1 })), modelId: Type.String({ minLength: 1 }) }),
], { description: MODEL_NAME_DESCRIPTION });

export type AgentModelName = Static<typeof agentModelNameSchema>;

type ModelUse = "worker" | "thread";
type CatalogModel = { ref: ModelRef; name: string; providerName: string; workerOnly: boolean };
type NamedModel = { ok: true; model: ModelRef; thinkingLevel?: "high" } | { ok: false; message: string };

export function modelRefText(ref: ModelRef): string {
	return `${ref.provider}/${ref.modelId}`;
}

/** The official Antigravity catalog uses base IDs; its legacy suffix means high thinking. */
export function splitModelThinking(ref: ModelRef): { model: ModelRef; thinkingLevel?: "high" } {
	if (ref.provider === ANTIGRAVITY_PROVIDER && ref.modelId.endsWith("-high")) {
		return { model: { ...ref, modelId: ref.modelId.slice(0, -5) }, thinkingLevel: "high" };
	}
	return { model: { provider: ref.provider, modelId: ref.modelId } };
}

function catalogModels(models: Models): CatalogModel[] {
	const catalog = new Map<string, CatalogModel>();
	for (const provider of models.getProviders()) {
		for (const model of provider.getModels()) {
			const ref = { provider: provider.id, modelId: model.id };
			catalog.set(modelRefText(ref), {
				ref, name: modelDisplayName(provider.id, model), providerName: provider.name,
				workerOnly: isOfficialAgentProvider(provider) || model.api === OFFICIAL_AGENT_API,
			});
		}
	}
	return [...catalog.values()].sort((a, b) => modelRefText(a.ref).localeCompare(modelRefText(b.ref)));
}

function words(text: string): string[] {
	// Keep dotted versions together so word reordering cannot turn 1.4 into 4.1.
	return text.normalize("NFKC").toLowerCase().match(/\p{N}+(?:\.\p{N}+)*|[\p{L}\p{N}]+/gu) ?? [];
}

function wordSignature(text: string): string {
	return words(text).sort().join(" ");
}

function providerMatches(model: CatalogModel, hint: string): boolean {
	const signature = wordSignature(hint);
	return signature !== "" && (signature === wordSignature(model.ref.provider) ||
		signature === wordSignature(model.providerName) || signature === wordSignature(model.providerName.replace(/\s*\([^()]*\)\s*$/, "")));
}

function supportsUse(model: CatalogModel, use: ModelUse): boolean {
	return use === "worker" || !model.workerOnly;
}

async function providerIsConfigured(models: Models, provider: string): Promise<boolean> {
	return (await models.checkAuth(provider).catch(() => undefined)) !== undefined;
}

export async function modelSignInProblem(models: Models, model: ModelRef): Promise<string | undefined> {
	if (!await providerIsConfigured(models, model.provider)) {
		return `${modelRefText(model)} is listed but ${model.provider} is not signed in or has no API key on this backend. Use model_list for ready models.`;
	}
}

async function configuredProviders(models: Models, candidates: readonly CatalogModel[]): Promise<Set<string>> {
	const providers = [...new Set(candidates.map(candidate => candidate.ref.provider))];
	return new Set((await Promise.all(providers.map(async provider => await providerIsConfigured(models, provider) ? provider : undefined)))
		.filter(provider => provider !== undefined));
}

function candidateLine({ ref, name }: CatalogModel): string {
	return `${modelRefText(ref)} — ${name}`;
}

function nameMatches(model: CatalogModel, name: string): boolean {
	const signature = wordSignature(name);
	return signature !== "" && (signature === wordSignature(model.ref.modelId) || signature === wordSignature(model.name));
}

function namedMatches(catalog: readonly CatalogModel[], name: string): (CatalogModel & { thinkingLevel?: "high" })[] {
	const matches: (CatalogModel & { thinkingLevel?: "high" })[] = [];
	for (const model of catalog) {
		if (nameMatches(model, name)) matches.push(model);
		else {
			const selection = splitModelThinking({ provider: model.ref.provider, modelId: name.replace(/(?:-|\s+)high$/i, "-high") });
			if (selection.thinkingLevel && nameMatches(model, selection.model.modelId)) matches.push({ ...model, thinkingLevel: selection.thinkingLevel });
		}
	}
	return matches;
}

function withProviderHint<T extends CatalogModel>(matches: T[], hint: string | undefined): T[] {
	if (!hint) return matches;
	const exact = matches.filter(model => model.ref.provider === hint);
	if (exact.length) return exact;
	const aliases = matches.filter(model => providerMatches(model, hint));
	return aliases.length ? aliases : matches;
}

const MAX_SUGGESTIONS = 5;

function suggestModels(catalog: readonly CatalogModel[], name: string, providerHint: string | undefined): CatalogModel[] {
	const query = new Set(words(name));
	return catalog.map(model => {
		const modelWords = new Set(words(`${model.ref.modelId} ${model.name}`));
		const shared = [...query].filter(word => modelWords.has(word)).length;
		return { model, shared, providerMatches: Number(providerHint !== undefined && providerMatches(model, providerHint)) };
	}).sort((a, b) => b.shared - a.shared || b.providerMatches - a.providerMatches)
		.slice(0, MAX_SUGGESTIONS).map(candidate => candidate.model);
}

/** Resolve loose names only at agent tool ingress, never when reopening a stored choice. */
export async function resolveAgentModel(models: Models, input: AgentModelName, use: ModelUse): Promise<NamedModel> {
	const name = (typeof input === "string" ? input : input.modelId).trim();
	const provider = typeof input === "string" ? undefined : input.provider?.trim();
	const requested = provider ? `${provider}/${name}` : name;
	const catalog = catalogModels(models);
	const exact = catalog.find(model => modelRefText(model.ref) === requested);
	let matches: ReturnType<typeof namedMatches> = exact ? [exact] : withProviderHint(namedMatches(catalog, name), provider);
	let suggestionName = name;
	let suggestionProvider = provider;
	// Try the literal name before removing a prefix: some providers list IDs containing a slash.
	const slash = name.indexOf("/");
	if (!matches.length && slash !== -1) {
		suggestionProvider = provider || name.slice(0, slash).trim();
		suggestionName = name.slice(slash + 1).trim();
		matches = withProviderHint(namedMatches(catalog, suggestionName), suggestionProvider);
	}
	const chosen = matches.length === 1 ? matches[0] : undefined;
	if (chosen) {
		if (!supportsUse(chosen, use)) {
			return { ok: false, message: `${candidateLine(chosen)} runs only in worker conversations. Use model_list with use: "thread" for other models.` };
		}
		const problem = await modelSignInProblem(models, chosen.ref);
		return problem ? { ok: false, message: problem } : {
			ok: true, model: chosen.ref, ...(chosen.thinkingLevel === undefined ? {} : { thinkingLevel: chosen.thinkingLevel }),
		};
	}

	const ambiguous = matches.length > 1;
	const eligible = catalog.filter(model => supportsUse(model, use));
	const configured = await configuredProviders(models, ambiguous ? matches : eligible);
	const ready = eligible.filter(model => configured.has(model.ref.provider));
	const candidates = ambiguous ? matches.slice(0, MAX_SUGGESTIONS) :
		suggestModels(ready.length ? ready : eligible, suggestionName, suggestionProvider);
	const lines = candidates.map(model => `- ${candidateLine(model)}${model.workerOnly ? " (worker only)" : ""}${!configured.has(model.ref.provider) ? " (not signed in)" : ""}`);
	return { ok: false, message: [
		`${ambiguous ? "Ambiguous" : "Unknown"} model ${JSON.stringify(requested.slice(0, 160))}.`,
		lines.length ? "Use an exact provider/model ID:" : "No ready models for this use on this backend.",
		...lines,
		"Use model_list to search this backend's ready models. If unsure which model the owner meant, ask them with the candidates as choices.",
	].join("\n") };
}

/** Read on demand so neither the model catalog nor credentials enter the recurring prompt. */
export function createModelListExtension(models: Models, refreshLocal?: () => Promise<unknown>): Extension {
	const modelList = defineTool({
		name: "model_list",
		description: "Find ready models on this backend. Shows exact IDs and names. Use thread for jobs or coordinators.",
		parameters: Type.Object({
			query: Type.Optional(Type.String({ description: "Filter by provider, ID or name words." })),
			use: Type.Optional(Type.Union([Type.Literal("worker"), Type.Literal("thread")])),
			offset: Type.Optional(Type.Integer({ minimum: 0 })),
		}),
		replay: "safe",
		execute: async ({ query, use = "worker", offset = 0 }) => {
			await refreshLocal?.();
			const toolText = (text: string) => ({ output: [{ type: "text" as const, text }] });
			const queryWords = words(query ?? "");
			const matching = catalogModels(models).filter(model => {
				if (!supportsUse(model, use)) return false;
				const searchWords = words(`${modelRefText(model.ref)} ${model.name} ${model.providerName}`);
				return queryWords.every(word => searchWords.some(candidate => candidate.startsWith(word)));
			});
			const configured = await configuredProviders(models, matching);
			const ready = matching.filter(model => configured.has(model.ref.provider));
			if (!ready.length) return toolText("No ready models match. Change the query or check which providers are signed in on this backend.");
			const pageSize = 20;
			const page = ready.slice(offset, offset + pageSize);
			if (!page.length) return toolText(`No more matching models (${ready.length} total).`);
			return toolText([
				...page.map(model => `- ${candidateLine(model)}${model.workerOnly ? " (worker only)" : ""}`),
				...(offset + pageSize < ready.length ? [`Use offset: ${offset + pageSize} with the same filters for more (${ready.length} total).`] : []),
			].join("\n"));
		},
	});
	return defineExtension({ name: "model-list", tools: [modelList] });
}
