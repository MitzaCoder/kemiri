import type { InspectorTimeline } from '@kemiri/protocol';

export const kinds = [
	['rules', 'Kemiri rules', '#6274af'],
	['files', 'Instruction files', '#879fde'],
	['skills', 'Skills', '#9270ba'],
	['memory', 'Memory', '#c486bc'],
	['tools', 'Tool definitions', '#4b95ba'],
	['summary', 'Summary', '#d69744'],
	['owner', 'Owner messages', '#578b73'],
	['harness', 'Harness messages', '#95b894'],
	['reply', 'Replies', '#49afa6'],
	['thinking', 'Thinking', '#91cccd'],
	['calls', 'Tool calls', '#d38869'],
	['results', 'Tool results', '#dcab81'],
] as const;
export type Part = InspectorTimeline['parts'][number];
export const standing = kinds.slice(0, 5);
export const fmt = (n: number) =>
	new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
export const pct = (n: number, d: number) => `${Math.round((100 * n) / (d || 1))}%`;
export const money = (n?: number) => (n === undefined ? 'unpriced' : `$${n.toFixed(n < 0.1 ? 4 : 2)}`);

// Sweep part lifetimes rather than walking the whole transcript for every column.
export function columns({ requests, parts }: InspectorTimeline) {
	const changes = requests.map(() => new Map<string, number>());
	for (const p of parts) {
		for (const [index, bytes] of [
			[p.from, p.bytes],
			[p.until, -p.bytes],
		]) {
			const delta = changes[index];
			if (delta) delta.set(p.kind, (delta.get(p.kind) ?? 0) + bytes);
		}
	}
	const sizes: Record<string, number> = {};
	let bytes = 0;
	return requests.map((q, i) => {
		for (const [kind, diff] of changes[i]) {
			sizes[kind] = (sizes[kind] ?? 0) + diff;
			bytes += diff;
		}
		const scale = q.prompt ? q.prompt / (bytes || 1) : 0.25;
		const shares = kinds.map(([key]) => (sizes[key] ?? 0) * scale);
		return {
			...q,
			i,
			scale,
			shares,
			total: q.prompt || bytes * scale,
			standing: shares.slice(0, standing.length).reduce((a, b) => a + b, 0),
		};
	});
}
export function ordered(parts: Part[], index: number) {
	const list = parts.filter((p) => p.from <= index && index < p.until);
	const baseline = list.find((p) => p.source === 'pi.system')?.entry;
	const rank = (p: Part) => (p.entry === baseline ? -2 : p.source === 'pi.compaction' ? -1 : p.position);
	return list.sort((a, b) => rank(a) - rank(b));
}
