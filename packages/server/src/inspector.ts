import { OFFICIAL_AGENT_API } from './official-agents/definition.ts';
import type { ChatFileStore } from './chat-files.ts';
import type { InspectorRecordings } from './inspector-recordings.ts';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable';
import type { InspectorRequest, InspectorResponse, InspectorTimeline } from '@kemiri/protocol';
import { entries, identities, openStorageReadOnly } from './request-backfill.ts';
import { ConversationRequests, wakeOf } from './request-log.ts';
import type { ConversationIdentity, RequestRow } from './request-log-store.ts';

import { ServerError } from './errors.ts';

type Part = InspectorTimeline['parts'][number];
import { splitInspectorParts, maskSecrets } from './inspector-parts.ts';
export { maskSecrets };

export async function rebuild(
	source: AsyncIterable<EntryRecord>,
	projectId: string,
	conversationId: number,
	identity: ConversationIdentity,
	rows: RequestRow[],
	recordings?: InspectorRecordings,
	outsideAgent = false,
) {
	const parts: Part[] = [],
		requests: InspectorTimeline['requests'] = [];
	const exchange: Part[] = [];
	const active = new Map<number, Part[]>();
	const logged = new Map<string, RequestRow[]>();
	const contentIds = new Map<string, number>();
	function contentId(digest: string) {
		const alias = contentIds.get(digest) ?? contentIds.size + 1;
		contentIds.set(digest, alias);
		return alias;
	}
	let replaced: Part[] | undefined;
	const origins = new Map<string, { kind: string; label: string }>();
	for (const row of rows) {
		const key = `${row.at}:${row.model}`;
		const list = logged.get(key) ?? [];
		list.push(row);
		logged.set(key, list);
	}
	const fallback = new ConversationRequests({ projectId, conversationId, identity });
	let summary = false,
		userTexts: string[] = [],
		toolResults = 0;
	function end(position: number) {
		for (const part of active.get(position) ?? []) part.until = requests.length;
		active.delete(position);
	}
	function addRequest(row: RequestRow, summary: boolean, startWorker: boolean, wake: string) {
		requests.push({
			recordingId: row.recordingId,
			at: row.at,
			model: row.model,
			wake: row.wake ?? wake,
			...(summary && replaced ? { replaced } : {}),
			summary,
			startWorker,
			prompt: row.promptTokens,
			read: row.cacheRead,
			write: row.cacheWrite,
			output: row.output,
			...(row.priced === false || (!row.cost && row.priced !== true) ? {} : { cost: row.cost }),
			readCost: row.costCacheRead,
			newCost: row.costInput + row.costCacheWrite,
			miss: row.missTokens,
			reason: row.missReason ?? '',
		});
	}
	let head = 0;
	// A parallel batch can finish out of order. Like pi-durable, present results immediately
	// after the assistant call in call order, while keeping the real entry ID for reads and edits.
	const results = new Map<string, number>();
	for await (const entry of source) {
		if (entry.head !== undefined) {
			// Include even entries written between the last request and the summary. A new
			// standing baseline is compared separately from the history cut.
			replaced = entry.kind === 'pi.compaction' ? [] : undefined;
			for (const [position, list] of active) {
				if (position >= entry.head && position !== head) continue;
				if (replaced) for (const p of list) if (p.source !== 'pi.system') replaced.push(p);
				end(position);
			}
			head = entry.id;
			summary = entry.kind === 'pi.compaction';
			fallback.restart();
		}
		if (entry.kind === 'pi.system') fallback.instructionsChanged();
		let resultPosition: number | undefined;
		for (const message of entry.model ?? []) {
			if (message.role === 'assistant') {
				if (identity.workerId && message.api === OFFICIAL_AGENT_API) outsideAgent = true;
				results.clear();
				const calls = message.content.filter((b) => b.type === 'toolCall');
				calls.forEach((b, i) => results.set(b.id, Number(entry.id) + (i + 1) / (calls.length + 1)));
			}
			if (message.role === 'toolResult') resultPosition = results.get(message.toolCallId);
			if (message.role === 'user')
				userTexts.push(
					typeof message.content === 'string'
						? message.content
						: message.content.map((b) => (b.type === 'text' ? b.text : '')).join(''),
				);
			if (message.role === 'toolResult') toolResults++;
			if (message.role !== 'assistant' || entry.kind !== 'pi.assistant' || entry.conversationId !== conversationId)
				continue;
			const wake = wakeOf({ userTexts, toolResults, firstTurn: requests.length === 0, repeated: false }, identity);
			const estimate = fallback.request(message, { source: 'backfill', wake, changes: null, retention: null });
			const row = logged.get(`${message.timestamp}:${message.model}`)?.shift() ?? estimate;
			addRequest(
				row,
				summary,
				message.content.some((b) => b.type === 'toolCall' && b.name === 'worker_spawn'),
				wake,
			);
			summary = false;
			userTexts = [];
			toolResults = 0;
		}
		for (const edit of entry.edits ?? []) end(edit.target);
		splitInspectorParts(entry, ({ text, index, kind, label, position }) => {
			const digest = Bun.SHA256.hash(text, 'hex');
			if (recordings && ['summary', 'owner', 'harness'].includes(kind)) origins.set(digest, { kind, label });
			const part = {
				contentId: contentId(digest),
				entry: Number(entry.id),
				index,
				position: resultPosition ?? position,
				from: requests.length,
				until: 0,
				source: entry.kind,
				kind,
				label: maskSecrets(label),
				bytes: Buffer.byteLength(text),
			};
			if (
				identity.workerId &&
				entry.conversationId === conversationId &&
				['owner', 'harness', 'reply', 'rules', 'memory', 'skills', 'files'].includes(kind)
			)
				exchange.push(part);
			parts.push(part);
			const list = active.get(position) ?? [];
			list.push(part);
			active.set(position, list);
		});
	}
	for (const position of active.keys()) end(position);
	if (outsideAgent) return { requests: [], parts: [], outside: exchange };
	const kept = parts.filter((p) => p.until > p.from);
	if (!recordings) return { requests, parts: kept };
	// A failed attempt can have a recording without a committed assistant entry.
	const extra = [...logged.values()].flat().filter((row) => row.recordingId);
	if (extra.length) {
		const original = [...requests];
		for (const row of extra) addRequest(row, false, false, 'unknown');
		requests.sort((a, b) => a.at - b.at);
		const indices = new Map(requests.map((q, i) => [q, i]));
		for (const p of kept) {
			p.from = indices.get(original[p.from])!;
			p.until = indices.get(original[p.until - 1])! + 1;
		}
	}
	return { requests, parts: recordings.overlay({ projectId, conversationId }, requests, kept, origins, contentId) };
}

export class Inspector {
	constructor(
		private flag: string,
		private path: (projectId: string) => Promise<string>,
		private rows: (projectId: string, conversationId: number, internal?: boolean) => RequestRow[],
		private files: ChatFileStore,
		private recordings?: InspectorRecordings,
		private isOutside?: (model: { provider: string; modelId: string }) => boolean,
	) {}
	async read({ id, type, enable, target }: InspectorRequest): Promise<InspectorResponse> {
		if (enable !== undefined && target) throw new ServerError('bad_request', 'Separate switch and read requests');
		if (enable === true) writeFileSync(this.flag, 'enabled', { mode: 0o600 });
		if (enable === false) rmSync(this.flag, { force: true });
		const response = { type, id, enabled: existsSync(this.flag) };
		if (!target) return response;
		if (!response.enabled) throw new ServerError('bad_request', 'Inspector is off');
		const { projectId, threadId, workerId, part } = target;
		const storage = await openStorageReadOnly(await this.path(projectId));
		try {
			const titles = new Map<number, string>();
			const models = new Map<number, { provider: string; modelId: string }>();
			const known = await identities(storage, titles, models);
			const relatives = [...known].filter(([, v]) => v.threadId === threadId);
			const match = relatives.find(([, v]) => v.workerId === (workerId ?? null));
			if (!match) throw new ServerError('bad_request', 'Conversation not found');
			const [number, identity] = match,
				conversationId = number as ConversationId;
			if (!existsSync(this.flag)) throw new ServerError('bad_request', 'Inspector is off');
			if (target.standing)
				return {
					...response,
					standing: this.recordings?.standing(projectId, known) ?? { coordinator: 0, worker: 0, parts: [] },
				};
			const scope =
				target.internal === 'project' || target.internal === 'computer'
					? { projectId: target.internal === 'computer' ? 'backend-maintenance' : projectId, conversationId: 0 }
					: { projectId, conversationId: number };
			if (target.internal && !part && !target.wire)
				return {
					...response,
					internal: this.recordings?.internal(this.rows(scope.projectId, scope.conversationId, true), scope) ?? [],
				};
			if (target.wire) {
				const wire = await this.recordings?.wire(scope, target.wire.recordingId, this.files, target.wire.reveal);
				if (!wire || !existsSync(this.flag)) throw new ServerError('bad_request', 'Recording unavailable');
				return { ...response, wire };
			}
			if (part?.recordingId) {
				const raw = this.recordings?.part(scope, part.recordingId, part.index);
				if (raw === undefined || !existsSync(this.flag)) throw new ServerError('bad_request', 'Recording unavailable');
				const text = part.reveal ? raw : maskSecrets(raw);
				return { ...response, content: { text, masked: text !== raw } };
			}
			if (part) {
				const entryId = part.entry as EntryRecord['id'];
				const [entry] = (
					await storage.scanEntries(
						{ conversationId, minEntryId: entryId, maxEntryId: entryId },
						1,
						undefined,
						BACKGROUND_CONTEXT,
					)
				).items;
				let raw: string | undefined;
				if (entry)
					splitInspectorParts(entry, (p) => {
						if (p.index === part.index) raw = p.text;
					});
				if (raw === undefined) throw new ServerError('bad_request', 'Part no longer available');
				const text = part.reveal ? raw : maskSecrets(raw);
				if (!existsSync(this.flag)) throw new ServerError('bad_request', 'Inspector is off');
				return { ...response, content: { text, masked: text !== raw } };
			}
			const family = relatives.map(([key, v]) => ({
				threadId,
				title: maskSecrets(titles.get(key) ?? 'General'),
				...(v.workerId ? { workerId: v.workerId } : {}),
				...(v.taskId ? { taskId: v.taskId } : {}),
			}));
			const timeline = await rebuild(
				entries(storage, conversationId),
				projectId,
				number,
				identity,
				this.rows(projectId, number),
				this.recordings,
				models.has(number) && this.isOutside?.(models.get(number)!),
			);
			if (!existsSync(this.flag)) throw new ServerError('bad_request', 'Inspector is off');
			return { ...response, timeline: { ...timeline, family } };
		} finally {
			await storage.close(BACKGROUND_CONTEXT);
		}
	}
}
