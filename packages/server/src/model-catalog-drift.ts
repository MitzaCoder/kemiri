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

export function catalogDriftWarning(differences: ModelDifference[]): NotificationEvent | undefined {
	const count = differences.length;
	if (!count) return;
	const added: string[] = [], removed: string[] = [], renamed: string[] = [];
	for (const { id, upstream, kemiri } of differences) {
		if (kemiri === null) added.push(`${upstream} (${id})`);
		else if (upstream === null) removed.push(`${kemiri} (${id})`);
		else renamed.push(`${kemiri} → ${upstream} (${id})`);
	}
	return {
		kind: "model_catalog_drift",
		title: "OpenCode Go model changes",
		body: `${count} ${count === 1 ? "difference" : "differences"} from Kemiri. Open to see what this means for chats.`,
		modelChanges: [
			{ heading: "No longer listed by Go", models: removed,
				impact: "Chats using these models may stop working. If that happens, switch to another model." },
			{ heading: "New on Go", models: added,
				impact: "Not selectable in Kemiri yet. A catalog update needs to confirm limits and prices first. No action needed." },
			{ heading: "Renamed on Go", models: renamed,
				impact: "Kemiri shows the name on the left. Go uses the name on the right. The model ID is unchanged. No action needed." },
		].filter(group => group.models.length),
		// Issue one complete report even if the old preview-only warning was already claimed.
		key: `model-catalog-drift:opencode-go:v2:${createHash("sha256").update(JSON.stringify(differences)).digest("hex")}`,
	};
}

type CatalogTimer = (callback: () => void, delayMs: number) => () => void;
export type ModelCatalogDriftOptions = { fetch?: typeof globalThis.fetch; schedule?: CatalogTimer };

function scheduleCatalogCheck(callback: () => void, delayMs: number): () => void {
	const timer = setTimeout(callback, delayMs);
	timer.unref?.();
	return () => clearTimeout(timer);
}

/**
 * Start a read-only check after startup and daily thereafter. Stop cancels the next timer and any in-flight fetch.
 * Nothing is sent to opencode.ai while no OpenCode Go credential is configured: `configured` is asked before each
 * check, so signing in starts the checks at the next one and signing out stops them.
 */
export function startModelCatalogDriftCheck(options: ModelCatalogDriftOptions & {
	provider: Provider;
	configured: () => Promise<boolean>;
	notify: (event: NotificationEvent) => void;
	log: (line: string) => void;
}): () => void {
	const { provider, configured, notify, log, fetch = globalThis.fetch, schedule = scheduleCatalogCheck } = options;
	const shutdown = new AbortController();
	let cancelTimer = schedule(() => void check(), STARTUP_DELAY_MS);

	async function check(): Promise<void> {
		if (shutdown.signal.aborted) return;
		try {
			if (!(await configured().catch(() => false))) return;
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
