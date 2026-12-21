import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable';
import type { InspectorRequest, InspectorResponse, InspectorTimeline } from '@kemiri/protocol';
import { entries, identities, openStorageReadOnly } from './request-backfill.ts';
import { ConversationRequests, wakeOf } from './request-log.ts';
import type { ConversationIdentity, RequestRow } from './request-log-store.ts';
import { OWNER_CHAT_ENTRY } from './wire.ts';
import { ServerError } from './errors.ts';

type Part = InspectorTimeline['parts'][number];
type Messages = NonNullable<EntryRecord['model']>;

export function maskSecrets(value: string) {
	return value
		.replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/g, '••••')
		.replace(/\b(Bearer|Basic)\s+[^\s"',;]+/gi, '$1 ••••')
		.replace(
			/(\b[\w.-]{0,80}(?:key|token|password|passwd|secret|authorization|cookie|credential)[\w.-]{0,80}["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi,
			'$1••••',
		)
		.replace(/\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|eyJ)[\w.\/-]{6,}/g, '••••')
		.replace(/(https?:\/\/)[^\s/@]+@/gi, '$1••••@');
}

// A stable index within the source entry also addresses replacements without ever reading application-only data.
function split(
	entry: EntryRecord,
	visit: (part: { index: number; kind: string; label: string; position: number; text: string }) => void,
) {
	let index = 0;
	function contribute(messages: Messages, position: number) {
		function add(kind: string, label: string, text: string) {
			if (text) visit({ index: index++, kind, label, position, text });
		}
		for (const message of messages) {
			if (message.role === 'system') {
				if (typeof message.content === 'string') add('rules', 'System prompt', message.content);
				for (const [name, value] of Object.entries(message.sections ?? {})) {
					const kind = /memory/.test(name)
						? 'memory'
						: /skills/.test(name)
							? 'skills'
							: /context|model_notes|addendum|preamble/.test(name)
								? 'files'
								: 'rules';
					add(kind, name, value ?? `[remove ${name}]`);
				}
				for (const name of message.toolsRemoved ?? []) add('tools', 'Remove tool', JSON.stringify(name));
				for (const tool of message.toolsAdded ?? []) add('tools', tool.name, JSON.stringify(tool, null, 2));
				continue;
			}
			if (message.role === 'assistant' && ['aborted', 'error', 'deferred'].includes(message.stopReason)) continue;
			const kind =
				entry.kind === 'pi.compaction'
					? 'summary'
					: message.role === 'assistant'
						? 'reply'
						: message.role === 'toolResult'
							? 'results'
							: entry.kind === OWNER_CHAT_ENTRY
								? 'owner'
								: 'harness';
			const label =
				message.role === 'toolResult'
					? message.toolName
					: kind === 'summary'
						? 'Conversation summary'
						: kind === 'owner'
							? 'Owner message'
							: kind === 'reply'
								? 'Reply'
								: 'Harness message';
			if (typeof message.content === 'string') add(kind, label, message.content);
			else
				for (const block of message.content) {
					if (block.type === 'toolCall') add('calls', block.name, JSON.stringify(block, null, 2));
					else if (block.type === 'thinking') add('thinking', 'Thinking', block.thinking);
					else if (block.type === 'text') add(kind, label, block.text);
					else add(kind, 'Attachment', `[${block.type} · binary data not shown]`);
				}
		}
	}
	contribute(entry.model ?? [], entry.id);
	for (const edit of entry.edits ?? []) if (edit.messages) contribute(edit.messages, edit.target);
}

export async function rebuild(
	source: AsyncIterable<EntryRecord>,
	projectId: string,
	conversationId: number,
	identity: ConversationIdentity,
	rows: RequestRow[],
) {
	const parts: Part[] = [],
		requests: InspectorTimeline['requests'] = [];
	const active = new Map<number, Part[]>();
	const logged = new Map(rows.map((row) => [`${row.at}:${row.model}`, row]));
	const fallback = new ConversationRequests({ projectId, conversationId, identity });
	let summary = false,
		userTexts: string[] = [],
		toolResults = 0;
	function end(position: number) {
		for (const part of active.get(position) ?? []) part.until = requests.length;
		active.delete(position);
	}
	let head = 0;
	// A parallel batch can finish out of order. Like pi-durable, present results immediately
	// after the assistant call in call order, while keeping the real entry ID for reads and edits.
	const results = new Map<string, number>();
	for await (const entry of source) {
		if (entry.head !== undefined) {
			for (const position of active.keys()) if (position < entry.head || position === head) end(position);
			head = entry.id;
			summary = entry.kind === 'pi.compaction';
			fallback.restart();
		}
		if (entry.kind === 'pi.system') fallback.instructionsChanged();
		let resultPosition: number | undefined;
		for (const message of entry.model ?? []) {
			if (message.role === 'assistant') {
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
			const row = logged.get(`${message.timestamp}:${message.model}`) ?? estimate;
			requests.push({
				at: row.at,
				model: row.model,
				wake: row.wake ?? wake,
				summary,
				startWorker: message.content.some((b) => b.type === 'toolCall' && b.name === 'worker_spawn'),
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
			summary = false;
			userTexts = [];
			toolResults = 0;
		}
		for (const edit of entry.edits ?? []) end(edit.target);
		split(entry, ({ text, index, kind, label, position }) => {
			const part = {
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
			parts.push(part);
			const list = active.get(position) ?? [];
			list.push(part);
			active.set(position, list);
		});
	}
	for (const position of active.keys()) end(position);
	return { requests, parts: parts.filter((p) => p.until > p.from) };
}

export class Inspector {
	constructor(
		private flag: string,
		private path: (projectId: string) => Promise<string>,
		private rows: (projectId: string, conversationId: number) => RequestRow[],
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
			const relatives = [...(await identities(storage, titles))].filter(([, v]) => v.threadId === threadId);
			const match = relatives.find(([, v]) => v.workerId === (workerId ?? null));
			if (!match) throw new ServerError('bad_request', 'Conversation not found');
			const [number, identity] = match,
				conversationId = number as ConversationId;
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
					split(entry, (p) => {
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
			);
			if (!existsSync(this.flag)) throw new ServerError('bad_request', 'Inspector is off');
			return { ...response, timeline: { ...timeline, family } };
		} finally {
			await storage.close(BACKGROUND_CONTEXT);
		}
	}
}
