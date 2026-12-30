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

/** When a row began, in milliseconds; undefined for the few kinds that carry no time. */
export function rowTime(item: TranscriptItem): number | undefined {
	if (item.kind === 'threadMessage') return Date.parse(item.message.at);
	if (item.kind === 'cacheWarm') return item.stretch.startedAt;
	return 'timestamp' in item ? item.timestamp : undefined;
}

/**
 * Place the requests whose call is not in the loaded rows. A finished one becomes a row of its own, before the first
 * row that began after it finished. `atEnd` holds what belongs below the last row: unfinished requests, and finished
 * ones while nothing newer exists. A request that finished before the oldest loaded row is left out, also when the
 * whole history is loaded. `live` is false until the chat's first page has arrived.
 */
export function placeByFinishTime(items: readonly TranscriptItem[], requests: Iterable<AdminRequest>, live = true) {
	const atEnd: AdminRequest[] = [];
	const beforeRow = new Map<number, { request: AdminRequest; finished: number }[]>();
	const times = items.map(rowTime);
	// A message still waiting to be placed has this device's time and is not part of the loaded history.
	const oldest = times.find((time, index) => {
		const item = items[index]!;
		return time !== undefined && !(item.kind === 'user' && item.waiting);
	});
	for (const request of requests) {
		if (!request.finishedAt) {
			atEnd.push(request);
			continue;
		}
		const finished = Date.parse(request.finishedAt);
		if (oldest === undefined ? !live : finished < oldest) continue;
		const next = times.findIndex(time => time !== undefined && time > finished);
		if (next < 0) atEnd.push(request);
		else beforeRow.set(next, [...(beforeRow.get(next) ?? []), { request, finished }]);
	}
	if (!beforeRow.size) return { items, atEnd };
	const placed = items.flatMap((item, index): TranscriptItem[] => [
		...(beforeRow.get(index) ?? []).sort((a, b) => a.finished - b.finished)
			.map(({ request }) => ({ kind: 'admin' as const, key: `admin:${request.requestId}`, request })),
		item,
	]);
	return { items: placed, atEnd };
}
