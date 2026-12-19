import type { AdminRequest } from '@kemiri/protocol';
import type { TranscriptItem, TurnPart } from '../transcript.ts';

// Before call IDs were stored, sudo still returned the request ID in its JSON result.
function resultRequestId(output?: string): string | undefined {
	if (!output?.startsWith('{')) return;
	try { return JSON.parse(output).requestId; } catch { return; }
}

/** Insert before grouping so neither a steps disclosure nor a quiet reply can hide the card. */
export function placeAdminRequests(items: readonly TranscriptItem[], requests: readonly AdminRequest[], threadId = 'main', workerId?: string) {
	const remaining = new Set(requests);
	if (!remaining.size) return { items, remaining };
	const placed = items.map((item) => {
		if (item.kind !== 'turn') return item;
		const parts: TurnPart[] = [];
		for (const part of item.parts) {
			parts.push(part);
			if (part.type !== 'tool' || (part.name !== 'sudo' && part.name !== 'codemode')) continue;
			const resultId = part.name === 'sudo' && resultRequestId(part.output);
			for (const request of remaining) {
				if (request.workerId !== workerId || (!workerId && request.threadId !== threadId)) continue;
				const matches = part.name === 'codemode' ? request.callId?.startsWith(`${part.callId}/`)
					: request.callId ? request.callId === part.callId : request.requestId === resultId;
				if (!matches) continue;
				parts.push({ type: 'admin', key: `admin:${request.requestId}`, request });
				remaining.delete(request);
			}
		}
		return parts.length === item.parts.length ? item : { ...item, parts };
	});
	return { items: placed, remaining };
}
