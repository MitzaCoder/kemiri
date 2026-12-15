import { createHash } from "node:crypto";
import type { Provider } from "@earendil-works/pi-ai";
import { errorMessage } from "./errors.ts";
import { modelDisplayName } from "./models.ts";
import type { NotificationEvent } from "./notifications.ts";

export const OPENCODE_GO_CATALOG_URL = "https://opencode.ai/inference/go/v1/models";
const STARTUP_DELAY_MS = 15_000;
const DAILY_INTERVAL_MS = 24 * 60 * 60_000;
const FETCH_TIMEOUT_MS = 10_000;

type ModelNames = ReadonlyMap<string, string>;
type ModelDifference = { id: string; upstream: string | null; kemiri: string | null };

export function compareModelCatalogs(upstream: ModelNames, kemiri: ModelNames): ModelDifference[] {
	return [...new Set([...upstream.keys(), ...kemiri.keys()])].sort().flatMap(id => {
		const upstreamName = upstream.get(id) ?? null;
		const kemiriName = kemiri.get(id) ?? null;
		return upstreamName === kemiriName ? [] : [{ id, upstream: upstreamName, kemiri: kemiriName }];
	});
}

function record(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** Kemiri's picker is a chat catalog, not the public endpoint's embedding and decision catalog. */
function readChatModelNames(payload: unknown): ModelNames {
	const rows = record(payload)?.data;
	if (!Array.isArray(rows)) throw new Error("catalog has no model list");
	const names = new Map<string, string>();
	for (const row of rows) {
		const model = record(row);
		if (!model || typeof model.type !== "string") throw new Error("catalog has an invalid model type");
		if (model.type !== "chat") continue;
		const { id, name } = model;
		if (typeof id !== "string" || !id.trim() || typeof name !== "string" || !name.trim() || names.has(id)) {
			throw new Error("catalog has an invalid or duplicate chat model");
		}
		names.set(id, name);
	}
	if (!names.size) throw new Error("catalog has no chat models");
	return names;
}

function catalogDriftWarning(differences: ModelDifference[]): NotificationEvent | undefined {
	const example = differences.find(diff => diff.upstream !== null && diff.kemiri !== null) ?? differences[0];
	if (!example) return;
	const detail = example.upstream === null ? `Kemiri shows ${example.kemiri}, but OpenCode Go no longer lists it`
		: example.kemiri === null ? `OpenCode Go lists ${example.upstream}, but Kemiri does not`
		: `OpenCode Go lists ${example.upstream}, but Kemiri shows ${example.kemiri}`;
	const other = differences.length - 1;
	return {
		kind: "model_catalog_drift",
		title: "OpenCode Go model list differs",
		body: `${detail}.${other ? ` ${other} other ${other === 1 ? "difference" : "differences"} in the model list.` : ""}`,
		// The notifier durably claims this stable key; ordering or metadata changes upstream do not wake the owner again.
		key: `model-catalog-drift:opencode-go:${createHash("sha256").update(JSON.stringify(differences)).digest("hex")}`,
	};
}

type CatalogTimer = (callback: () => void, delayMs: number) => () => void;
export type ModelCatalogDriftOptions = { fetch?: typeof globalThis.fetch; schedule?: CatalogTimer };

function scheduleCatalogCheck(callback: () => void, delayMs: number): () => void {
	const timer = setTimeout(callback, delayMs);
	timer.unref?.();
	return () => clearTimeout(timer);
}

/** Start a read-only check after startup and daily thereafter. Stop cancels the next timer and any in-flight fetch. */
export function startModelCatalogDriftCheck(options: ModelCatalogDriftOptions & {
	provider: Provider;
	notify: (event: NotificationEvent) => void;
	log: (line: string) => void;
}): () => void {
	const { provider, notify, log, fetch = globalThis.fetch, schedule = scheduleCatalogCheck } = options;
	const shutdown = new AbortController();
	let cancelTimer = schedule(() => void check(), STARTUP_DELAY_MS);

	async function check(): Promise<void> {
		if (shutdown.signal.aborted) return;
		try {
			const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]);
			const response = await fetch(OPENCODE_GO_CATALOG_URL, { signal });
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const upstream = readChatModelNames(await response.json());
			signal.throwIfAborted();
			const kemiri = new Map(provider.getModels().map(model => [model.id, modelDisplayName(provider.id, model)]));
			const warning = catalogDriftWarning(compareModelCatalogs(upstream, kemiri));
			if (warning) notify(warning);
		} catch (error) {
			if (!shutdown.signal.aborted) log(`OpenCode Go catalog check: ${errorMessage(error)}`);
		} finally {
			if (!shutdown.signal.aborted) cancelTimer = schedule(() => void check(), DAILY_INTERVAL_MS);
		}
	}

	return () => { cancelTimer(); shutdown.abort(); };
}
