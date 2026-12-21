import type { EntryRecord } from '@earendil-works/pi-durable';
import { OWNER_CHAT_ENTRY } from './wire.ts';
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
