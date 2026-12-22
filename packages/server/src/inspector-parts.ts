import type { EntryRecord } from '@earendil-works/pi-durable';
import { OWNER_CHAT_ENTRY } from './wire.ts';
type Messages = NonNullable<EntryRecord['model']>;

const MASK = '••••';
// The text before a value to hide. A value's end depends on its quoting, so it is scanned rather than matched: the
// text may be a shell command, a header dump, or either of those inside one or more levels of JSON strings.
const COOKIE_HEADER = /\b(?:set-)?cookie(?:\\{0,15}["'])?[ \t]*:[ \t]*(?=[^\s;,="'`\\]+=)/gi;
const SECRET_NAME =
	/\b[\w.-]{0,80}(?:key|token|password|passwd|secret|authorization|cookie|credential)[\w.-]{0,80}(?<nameQuote>\\{0,15}["'])?\s*[:=]\s*/gi;
// A quote with nothing but punctuation after it, or a written `\n`, ends the string that holds a header line.
const HEADER_LINE_END = /\\{0,15}["'`](?![^\s,;}\])>|&\\])|\\{1,15}[nr]/y;
// Shell and SQL join quoted pieces into one value: 'it'\''s' and 'it''s'.
const JOINED_QUOTES = /(?:(?:\\{1,2}')?'[^'\n]*')*/y;
const LIST_GAP = /(?:[\s,]|\\{1,15}[nrt])*/y;
// One word, going on past a space the shell has escaped.
const BARE_VALUE = /[^\s,;]+(?:(?<=\\) [^\s,;]*)*/y;

function endOfMatch(pattern: RegExp, text: string, at: number) {
	pattern.lastIndex = at;
	return pattern.test(text) ? pattern.lastIndex : at;
}

/**
 * Where the quoted string starting at `at` ends, or undefined if none starts there. Inside JSON strings the quotes are
 * escaped (`\"`, or `\\\"` two levels deep). A string that is never closed ends with its line.
 */
function quotedEnd(text: string, at: number) {
	let i = at;
	while (text[i] === '\\') i++;
	const depth = i - at;
	const quote = text[i];
	if (quote !== '"' && quote !== "'" && quote !== '`') return;
	let writtenLineEnd: number | undefined;
	for (i++; i < text.length && text[i] !== '\n'; i++) {
		let slashes = 0;
		for (; text[i] === '\\'; i++) slashes++;
		const next = text[i];
		if (next === quote && slashes % (2 * depth + 2) === depth)
			return quote === "'" && !depth ? endOfMatch(JOINED_QUOTES, text, i + 1) : i + 1;
		if (next === '\n') break;
		if (!depth) continue;
		// The JSON string around this one has ended.
		if (next === '"' && slashes < depth) return writtenLineEnd ?? i - slashes;
		if ((next === 'n' || next === 'r') && slashes % (depth + 1) === (depth + 1) >> 1) writtenLineEnd ??= i - slashes;
	}
	return writtenLineEnd ?? Math.min(i, text.length);
}

/** A Cookie or Set-Cookie line holds only cookies, so all of it goes: to the line's end or its string's closing quote. */
function cookieLineEnd(text: string, at: number) {
	let i = at;
	while (i < text.length && text[i] !== '\n' && text[i] !== '\r' && endOfMatch(HEADER_LINE_END, text, i) === i) {
		// A quoted cookie value belongs to the line, whatever it holds.
		if (text[i++] === '=' && endOfMatch(HEADER_LINE_END, text, i) === i) i = quotedEnd(text, i) ?? i;
	}
	return i;
}

/** The end of a list of quoted strings, such as several `set-cookie` values. */
function quotedListEnd(text: string, at: number) {
	for (let i = at + 1; ; ) {
		i = endOfMatch(LIST_GAP, text, i);
		if (text[i] === ']') return i + 1;
		const end = quotedEnd(text, i);
		if (end === undefined) return;
		i = end;
	}
}

function secretValueEnd(text: string, at: number, name: RegExpExecArray) {
	if (text.startsWith(MASK, at)) return at;
	const quoted = quotedEnd(text, text[at] === '$' ? at + 1 : at);
	if (quoted !== undefined) return quoted;
	const list = text[at] === '[' && /cookie/i.test(name[0]) ? quotedListEnd(text, at) : undefined;
	if (list !== undefined) return list;
	// Behind an escaped quote this is a JSON field, where only a string can be a secret.
	if (name.groups?.nameQuote?.startsWith('\\')) return at;
	// An object is not one value; its own fields are looked at next.
	if (/^\{\\{0,15}["']/.test(text.slice(at, at + 17))) return at;
	return endOfMatch(BARE_VALUE, text, at);
}

function maskAfter(text: string, before: RegExp, valueEnd: (text: string, at: number, match: RegExpExecArray) => number) {
	let masked = '';
	let copied = 0;
	before.lastIndex = 0;
	for (let match; (match = before.exec(text)); ) {
		const start = match.index + match[0].length;
		const end = valueEnd(text, start, match);
		if (end <= start) continue;
		masked += text.slice(copied, start) + MASK;
		copied = before.lastIndex = end;
	}
	return masked + text.slice(copied);
}

/** The one mask behind every default Inspector view, on every client, and so behind what they copy. */
export function maskSecrets(value: string) {
	const text = value
		.replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/g, MASK)
		.replace(/\b(Bearer|Basic)\s+[^\s"',;]+/gi, '$1 ••••');
	return maskAfter(maskAfter(text, COOKIE_HEADER, cookieLineEnd), SECRET_NAME, secretValueEnd)
		.replace(/\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|eyJ)[\w.\/-]{6,}/g, MASK)
		.replace(/(https?:\/\/)[^\s/@]+@/gi, '$1••••@');
}

// A stable index within the source entry also addresses replacements without ever reading application-only data.
export function splitInspectorParts(
	entry: Pick<EntryRecord, 'kind' | 'model' | 'edits'> & { id: number },
	visit: (part: { index: number; kind: string; label: string; position: number; text: string }) => void,
	image?: (data: string, mime: string) => string,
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
					else if (image && block.type === 'image' && 'data' in block && typeof block.data === 'string')
						add(kind, 'Image', image(block.data, block.mimeType));
					else add(kind, 'Attachment', `[${block.type} · binary data not shown]`);
				}
		}
	}
	contribute(entry.model ?? [], entry.id);
	for (const edit of entry.edits ?? []) if (edit.messages) contribute(edit.messages, edit.target);
}
