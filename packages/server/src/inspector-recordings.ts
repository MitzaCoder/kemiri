import { isDeepStrictEqual } from 'node:util';
import type { Database } from 'bun:sqlite';
import type { EntryRecord } from '@earendil-works/pi-durable';
import type { ConversationIdentity } from './request-log-store.ts';
import type { InspectorTimeline, InspectorResponse } from '@kemiri/protocol';
import type { ChatFileStore } from './chat-files.ts';
import { maskSecrets, splitInspectorParts } from './inspector-parts.ts';
import { OWNER_CHAT_ENTRY } from './queued-inputs.ts';

// IDs are local aliases for part hashes. Repeated pieces in either representation share the same row.
type SentPart = [id: number, kind: string, label: string, bytes: number];
type Manifest = {
	parts: SentPart[];
	// Positive IDs are literal JSON fragments, negative IDs are JSON string values.
	wire: (number | { image: string; prefix: string })[];
	marks: string[];
	digest: string;
	http: boolean;
	retention: string;
};
type Scope = { projectId: string; conversationId: number };
export type Capture = {
	internal?: boolean;
	messages: readonly unknown[];
	payload: unknown;
	http?: string | Uint8Array;
	retention: string;
};
const hash = (text: string | Uint8Array) => Bun.SHA256.hash(text, 'hex');
const decode = (blob: Uint8Array) => Buffer.from(Bun.zstdDecompressSync(blob)).toString();
const unpack = (blob: Uint8Array) => JSON.parse(decode(blob)) as Manifest;

export function createRecordingTables(db: Database) {
	db.exec(`CREATE TABLE IF NOT EXISTS inspector_parts (
 id INTEGER PRIMARY KEY, hash TEXT NOT NULL UNIQUE, content BLOB NOT NULL, uses INTEGER NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS inspector_records (request_id INTEGER PRIMARY KEY, manifest BLOB NOT NULL) STRICT;`);
}

function imageRef(data: string) {
	return hash(Buffer.from(data, 'base64')).slice(0, 32);
}

// Preserve punctuation, whitespace and string escaping exactly. Do not retain inline image bytes in the log.
function pieces(raw: string, images: Map<string, string>, put: (text: string) => number) {
	const wire: Manifest['wire'] = [];
	let prev = 0;
	function syntax(end: number) {
		if (end > prev) wire.push(put(raw.slice(prev, end)));
	}
	for (let start = raw.indexOf('"'); start >= 0;) {
		let end = start + 1;
		for (; end < raw.length && raw[end] !== '"'; end++) if (raw[end] === '\\') end++;
		if (end - start >= 80 || images.size) {
			const token = raw.slice(start, end + 1);
			const value = JSON.parse(token) as string;
			const prefix = /^data:image\/[^;,]+;base64,/i.exec(value)?.[0] ?? '';
			const image = prefix ? imageRef(value.slice(prefix.length)) : images.get(value);
			if (image || (value.length >= 80 && JSON.stringify(value) === token)) {
				syntax(start);
				wire.push(image ? { image, prefix } : -put(value));
				prev = end + 1;
			}
		}
		start = raw.indexOf('"', end + 1);
	}
	syntax(raw.length);
	return wire;
}
function marks(body: unknown, path = '', found: string[] = []): string[] {
	if (body && typeof body === 'object')
		for (const [key, value] of Object.entries(body)) {
			const next = Array.isArray(body) ? `${path}[${key}]` : `${path ? path + '.' : ''}${key}`;
			if (key === 'cache_control' || key === 'cacheControl' || key === 'cachePoint') found.push(next);
			else marks(value, next, found);
		}
	return found;
}

function record(capture: Capture, put: (text: string) => number): Manifest {
	const { messages, payload, retention } = capture;
	const built = JSON.stringify(payload) ?? '';
	// Fetch is only authoritative for a full JSON POST. A continuation or a different
	// endpoint (e.g. token refresh) must never replace the adapter's full payload.
	let http = false,
		raw = built;
	if (capture.http) {
		try {
			const json = typeof capture.http === 'string' ? capture.http : decode(capture.http);
			if (json === built) http = true;
			else {
				const sent = JSON.parse(json);
				const expected = JSON.parse(built);
				if (sent?.thread?.type === 'create' && !expected.thread) expected.thread = sent.thread;
				if (isDeepStrictEqual(sent, expected)) {
					http = true;
					raw = json;
				}
			}
		} catch {
			/* Not a full JSON body. */
		}
	}
	const parts: SentPart[] = [],
		images = new Map<string, string>();
	for (const message of messages as NonNullable<EntryRecord['model']>) {
		splitInspectorParts(
			{ id: 1, kind: capture.internal ? 'internal' : OWNER_CHAT_ENTRY, model: [message] },
			({ kind, label, text }) => {
				const date = message.role === 'user' ? /^Today is [^\n]+\.\n\n/.exec(text)?.[0] : undefined;
				if (date) {
					parts.push([put(date), 'harness', 'Send-time date', Buffer.byteLength(date)]);
					text = text.slice(date.length);
				}
				// The project brief is embedded in the worker instructions. Preserve the bytes of both pieces.
				const brief = kind === 'rules' ? /<project-brief>[^]*?<\/project-brief>/.exec(text) : null;
				if (brief) {
					const before = text.slice(0, brief.index);
					if (before) parts.push([put(before), kind, label, Buffer.byteLength(before)]);
					parts.push([put(brief[0]), 'memory', 'Project brief', Buffer.byteLength(brief[0])]);
					text = text.slice(brief.index + brief[0].length);
				}
				if (text) parts.push([put(text), kind, label, Buffer.byteLength(text)]);
			},
			(data, mime) => {
				const ref = imageRef(data);
				images.set(data, ref);
				return `[Image · ${mime} · attachment ${ref}]`;
			},
		);
	}
	return {
		parts,
		wire: pieces(raw, images, put),
		digest: raw ? hash(raw) : '',
		marks: marks(payload),
		http,
		retention,
	};
}

function ids(m: Manifest) {
	const refs = new Set(m.parts.map((p) => p[0]));
	for (const part of m.wire) if (typeof part === 'number') refs.add(Math.abs(part));
	return refs;
}

export class InspectorRecordings {
	constructor(private db: Database) {}
	save(requestId: number, capture: Capture) {
		this.db.transaction(() => {
			const seen = new Map<string, number>();
			const find = this.db.query<{ id: number }, [string]>('SELECT id FROM inspector_parts WHERE hash=?');
			const insert = this.db.query('INSERT INTO inspector_parts(hash,content,uses) VALUES (?,?,0)');
			const manifest = record(capture, (text) => {
				const digest = hash(text);
				let id = seen.get(digest) ?? find.get(digest)?.id;
				if (id === undefined) id = Number(insert.run(digest, Bun.zstdCompressSync(text)).lastInsertRowid);
				seen.set(digest, id);
				return id;
			});
			this.db
				.query('INSERT INTO inspector_records VALUES (?,?)')
				.run(requestId, Bun.zstdCompressSync(JSON.stringify(manifest)));
			this.db
				.query('UPDATE inspector_parts SET uses=uses+1 WHERE id IN (SELECT value FROM json_each(?))')
				.run(JSON.stringify([...ids(manifest)]));
		})();
	}
	removeBefore(cutoff: number) {
		this.remove('r.at < ?', [cutoff]);
	}
	forget(projectId: string, conversations: readonly number[]) {
		this.remove('r.project_id=? AND r.conversation_id IN (SELECT value FROM json_each(?))', [
			projectId,
			JSON.stringify(conversations),
		]);
	}
	forgetRequests(ids: readonly number[]) {
		this.remove('r.id IN (SELECT value FROM json_each(?))', [JSON.stringify(ids)]);
	}
	private remove(where: string, args: (number | string)[]) {
		this.db.transaction(() => {
			const rows = this.db.query<{ request_id: number; manifest: Uint8Array }, (number | string)[]>(
				`SELECT i.* FROM inspector_records i JOIN requests r ON r.id=i.request_id WHERE ${where}`,
			);
			const released = new Set<number>();
			for (const row of rows.all(...args)) {
				const refs = ids(unpack(row.manifest));
				this.db
					.query('UPDATE inspector_parts SET uses=uses-1 WHERE id IN (SELECT value FROM json_each(?))')
					.run(JSON.stringify([...refs]));
				this.db.query('DELETE FROM inspector_records WHERE request_id=?').run(row.request_id);
				for (const id of refs) released.add(id);
			}
			if (released.size) this.db.query('DELETE FROM inspector_parts WHERE uses=0 AND id IN (SELECT value FROM json_each(?))').run(JSON.stringify([...released]));
		})();
	}
	internal(rows: { recordingId?: number; purpose?: string | null; at: number; model: string }[], scope: Scope) {
		return rows.flatMap((row) => {
			if (!row.recordingId || !row.purpose) return [];
			const manifest = this.get(scope, row.recordingId);
			if (!manifest) return [];
			return [
				{
					recordingId: row.recordingId,
					purpose: row.purpose,
					at: row.at,
					model: row.model,
					wire: !!manifest.digest,
					parts: manifest.parts.map(([, kind, label, bytes], index) => ({
						index,
						kind,
						label: maskSecrets(label),
						bytes,
					})),
				},
			];
		});
	}
	standing(projectId: string, conversations: Map<number, ConversationIdentity>) {
		type Standing = NonNullable<InspectorResponse['standing']>;
		const totals = { coordinator: 0, worker: 0 };
		const parts = new Map<string, Standing['parts'][number]>();
		const rows = this.db.query<{ conversation_id: number; request_id: number; manifest: Uint8Array }, [string]>(
			`SELECT r.conversation_id,i.* FROM inspector_records i JOIN requests r ON r.id=i.request_id
			 WHERE r.project_id=? AND r.purpose IS NULL`,
		);
		for (const row of rows.iterate(projectId)) {
			const identity = conversations.get(row.conversation_id);
			if (!identity?.threadId) continue;
			const role = identity.workerId ? 'worker' : 'coordinator';
			totals[role]++;
			const carried = new Set<string>();
			unpack(row.manifest).parts.forEach(([id, kind, label, bytes], index) => {
				if (!['rules', 'files', 'skills', 'tools', 'memory'].includes(kind)) return;
				const key = JSON.stringify([id, kind, label]);
				if (carried.has(key)) return;
				carried.add(key);
				const part = parts.get(key) ?? {
					kind,
					label: maskSecrets(label),
					bytes,
					index,
					recordingId: row.request_id,
					threadId: identity.threadId!,
					...(identity.workerId ? { workerId: identity.workerId } : {}),
					coordinator: 0,
					worker: 0,
				};
				part[role]++;
				parts.set(key, part);
			});
		}
		return {
			...totals,
			parts: [...parts.values()].sort(
				(a, b) => b.bytes * (b.worker + b.coordinator) - a.bytes * (a.worker + a.coordinator),
			),
		};
	}
	// Turn consecutive identical positions back into half-open ranges for the timeline.
	// No content blobs or image files are read until a part or Wire is opened.
	overlay(
		scope: Scope,
		requests: InspectorTimeline['requests'],
		rebuilt: InspectorTimeline['parts'],
		origins: Map<string, { kind: string; label: string }>,
		contentId: (digest: string) => number,
	) {
		type Part = InspectorTimeline['parts'][number];
		const parts: Part[] = [];
		const recorded = new Set<number>();
		const previous = new Map<number, { id: number; part: Part }>();
		const byId = new Map<number, { alias: number; origin: ReturnType<typeof origins.get> }>();
		requests.forEach((request, i) => {
			if (!request.recordingId) return;
			const manifest = this.get(scope, request.recordingId);
			if (!manifest) {
				delete request.recordingId;
				return;
			}
			recorded.add(i);
			manifest.parts.forEach(([id, kind, label, bytes], index) => {
				const prior = previous.get(index);

				let identity = byId.get(id);
				if (!identity) {
					const digest = this.db
						.query<{ hash: string }, [number]>('SELECT hash FROM inspector_parts WHERE id=?')
						.get(id)?.hash;
					if (!digest) throw new Error('Part not available');
					identity = { alias: contentId(digest), origin: origins.get(digest) };
					byId.set(id, identity);
				}
				if (kind === 'owner' && identity.origin) {
					kind = identity.origin.kind;
					label = identity.origin.label;
				}
				if (prior?.id === id && prior.part.until === i && prior.part.kind === kind && prior.part.label === label) {
					prior.part.until++;
					return;
				}
				const part = {
					contentId: identity.alias,
					recordingId: request.recordingId,
					entry: request.recordingId!,
					index,
					position: index,
					from: i,
					until: i + 1,
					source: 'Recording',
					kind,
					label: maskSecrets(label),
					bytes,
				};
				previous.set(index, { id, part });
				parts.push(part);
			});
		});
		if (!recorded.size) return rebuilt;
		// Clip rebuilt lifetimes at recording boundaries, including after a switch was turned off and on again.
		const runs: { from: number; until: number }[] = [];
		for (let i = 0; i < requests.length; i++)
			if (!recorded.has(i)) {
				const last = runs.at(-1);
				if (last?.until === i) last.until++;
				else runs.push({ from: i, until: i + 1 });
			}
		for (const p of rebuilt)
			for (const run of runs) {
				const from = Math.max(run.from, p.from),
					until = Math.min(run.until, p.until);
				if (from < until) parts.push({ ...p, from, until });
			}
		return parts;
	}
	private get(scope: Scope, requestId: number) {
		const row = this.db
			.query<{ manifest: Uint8Array }, [string, number, number]>(
				`SELECT i.manifest FROM inspector_records i JOIN requests r ON r.id=i.request_id WHERE r.project_id=? AND r.conversation_id=? AND r.id=?`,
			)
			.get(scope.projectId, scope.conversationId, requestId);
		return row ? unpack(row.manifest) : undefined;
	}
	private text(id: number) {
		const row = this.db
			.query<{ content: Uint8Array }, [number]>('SELECT content FROM inspector_parts WHERE id=?')
			.get(id);
		if (!row) throw new Error('Part not available');
		return decode(row.content);
	}
	part(scope: Scope, requestId: number, index: number) {
		const part = this.get(scope, requestId)?.parts[index];
		return part ? this.text(part[0]) : undefined;
	}
	async wire(scope: Scope, requestId: number, files: ChatFileStore, reveal: boolean) {
		const manifest = this.get(scope, requestId);
		if (!manifest?.digest) throw new Error('Recording not available');
		const chunks: string[] = [],
			display: string[] = [];
		let missing = false,
			images = 0;
		for (const item of manifest.wire) {
			if (typeof item === 'number') {
				const value = this.text(Math.abs(item));
				const raw = item < 0 ? JSON.stringify(value) : value;
				chunks.push(raw);
				display.push(raw);
			} else {
				images++;
				const stored = await files.readBytes(scope.projectId, scope.conversationId, item.image);
				if (!stored) missing = true;
				chunks.push(JSON.stringify(item.prefix + (stored ? Buffer.from(stored.bytes).toString('base64') : '')));
				display.push(JSON.stringify(`[Image · ${item.image}]`));
			}
		}
		const match = !missing && hash(chunks.join('')) === manifest.digest;
		const body = JSON.parse(display.join(''));
		const settings = Object.fromEntries(
			Object.entries(body).filter(
				([key]) =>
					!['tools', 'input', 'messages', 'contents', 'system', 'instructions', 'systemInstruction'].includes(key),
			),
		);
		const pretty = JSON.stringify(body, null, 2);
		// Mask string values before JSON escaping, so a quoted assignment inside tool output
		// cannot leave its value visible. Mask credential fields as well as free text.
		const safe = (key: string, value: unknown) => {
			if (/cookie$/i.test(key) && Array.isArray(value)) return '••••';
			if (typeof value !== 'string') return value;
			if (/(?:token|secret|password|credential|cookie|authorization|api[_-]?key)$/i.test(key)) return '••••';
			return maskSecrets(value);
		};
		const text = reveal ? pretty : JSON.stringify(body, safe, 2);
		return {
			match,
			missing,
			images,
			digest: manifest.digest,
			http: manifest.http,
			marks: manifest.marks.map(maskSecrets),
			retention: manifest.retention,
			settings: JSON.stringify(settings, safe, 2),
			text,
			masked: text !== pretty,
		};
	}
}
