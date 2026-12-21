import { type columns, fmt, kinds, pct, standing, type Part } from './inspector.js';

type Request = ReturnType<typeof columns>[number];
const category = new Map<string, string>(kinds.map(([id, label]) => [id, label]));
const baseline = (part: Part) => standing.some(([id]) => part.kind === id);
export type Item = {
	part: Part;
	name: string;
	kind: string;
	size: number;
	carried: number;
	cost?: number;
	sent: number;
	first: number;
	last: number;
	repeats: number;
};

// A recording can give the same text a new address after a reorder or summary.
// Count simultaneous copies, not addresses or successive sends of one part.
function peakCopies(list: Item[]) {
	const events = new Map<number, number>();
	for (const { part } of list) {
		events.set(part.from, (events.get(part.from) ?? 0) + 1);
		events.set(part.until, (events.get(part.until) ?? 0) - 1);
	}
	let peak = 0,
		count = 0;
	for (const [, delta] of [...events].sort(([a], [b]) => a - b)) peak = Math.max(peak, (count += delta));
	return peak;
}

export function inventory(parts: Part[], requests: Request[]) {
	// Prefix sums integrate changing token scales and prices without expanding a
	// potentially long-lived standing prompt into one row per request.
	const scale = [0],
		price = [0],
		unknown = [0];
	for (const r of requests) {
		scale.push(scale[r.i] + r.scale);
		price.push(price[r.i] + ((r.newCost + r.readCost) * r.scale) / (r.total || 1));
		unknown.push(unknown[r.i] + Number(r.cost === undefined));
	}
	const duplicates = new Map<string, Item[]>();
	const items = parts.map((part) => {
		const { from, until, bytes } = part;
		const carried = bytes * (scale[until] - scale[from]);
		const item: Item = {
			part,
			name: part.label,
			kind: category.get(part.kind) ?? part.kind,
			carried,
			size: carried / (until - from),
			cost: unknown[until] === unknown[from] ? bytes * (price[until] - price[from]) : undefined,
			sent: until - from,
			first: from + 1,
			last: until,
			repeats: 1,
		};
		if (part.contentId !== undefined) {
			const key = `${part.kind}:${part.contentId}:${part.label}`;
			const list = duplicates.get(key) ?? [];
			list.push(item);
			duplicates.set(key, list);
		}
		return item;
	});
	for (const list of duplicates.values())
		if (list.length > 1) {
			const peak = peakCopies(list);
			for (const item of list) item.repeats = peak;
		}
	return items;
}

export function sortItems(items: Item[], key: Exclude<keyof Item, 'part'>, descending: boolean) {
	return [...items].sort((a, b) => {
		const x = a[key],
			y = b[key];
		if (x === undefined && y !== undefined) return 1;
		if (y === undefined && x !== undefined) return -1;
		const order = typeof x === 'string' ? x.localeCompare(String(y)) : Number(x) - Number(y);
		return (descending ? -1 : 1) * order || b.carried - a.carried;
	});
}

export type Finding = { title: string; detail: string; items: Item[] };
export function findings(items: Item[], requests: Request[]): Finding[] {
	const out: Finding[] = [];
	const latest = requests.at(-1);
	if (!latest) return out;
	const live = items.filter((i) => i.last === requests.length);
	const tools = live.filter((i) => i.part.kind === 'tools' && i.name !== 'Remove tool');
	const calls = new Set(items.filter((i) => i.part.kind === 'calls' || i.part.kind === 'results').map((i) => i.name));
	const unused = tools.filter((i) => !calls.has(i.name));
	const count = new Set(unused.map((i) => i.name)).size;
	const tokens = (list: Item[]) => list.reduce((sum, i) => sum + i.part.bytes * latest.scale, 0);
	const carried = (list: Item[]) => fmt(list.reduce((sum, i) => sum + i.carried, 0));
	const repeated = items.filter(
		(i) => i.part.kind === 'results' && i.repeats > 1 && !['Attachment', 'Image'].includes(i.name),
	);
	if (repeated.length) {
		const top = repeated.reduce((a, b) => (a.repeats * a.size > b.repeats * b.size ? a : b));
		const matches = repeated.filter((i) => i.name === top.name && i.part.contentId === top.part.contentId);
		out.push({
			title: `The same ${top.name} result appeared up to ${top.repeats} times in one request.`,
			detail: `≈ ${carried(matches)} tokens carried across all matching results. Check for repeated reads.`,
			items: matches,
		});
	}
	// Overlap is observable. Whether an older instruction is obsolete isn't.
	const versions = new Map<string, Item[]>();
	for (const i of items) {
		if (!baseline(i.part) || i.name === 'Remove tool' || i.part.contentId === undefined) continue;
		const key = `${i.part.kind}:${i.name}`;
		const list = versions.get(key) ?? [];
		list.push(i);
		versions.set(key, list);
	}
	for (const list of versions.values()) {
		if (list.length < 2) continue;
		list.sort((a, b) => a.first - b.first || a.part.position - b.part.position);
		let longest = list[0];
		for (const next of list.slice(1)) {
			if (longest.last >= next.first && longest.part.contentId !== next.part.contentId) {
				const end = Math.min(longest.last, next.last);
				const until =
					end === requests.length
						? 'Both are still present.'
						: requests[end].summary
							? `A summary followed at #${end + 1}.`
							: '';
				out.push({
					title: `Two versions of ${next.name} appeared together in ${end === next.first ? `#${end}` : `#${next.first}–${end}`}.`,
					detail: `The earlier copy added ≈ ${fmt(longest.part.bytes * requests[next.first - 1].scale)} tokens in #${next.first}. ${until} Check whether both are needed.`,
					items: list,
				});
				break;
			}
			if (next.last >= longest.last) longest = next;
		}
	}
	if (count)
		out.push({
			title: `${count} ${count === 1 ? 'tool has' : 'tools have'} no matching call or result in these requests.`,
			detail: `Their definitions take ≈ ${fmt(tokens(unused))} tokens in #${requests.length}. Indirect use may not appear here.`,
			items: unused,
		});
	if (tools.length) {
		const big = tools.reduce((a, b) => (a.part.bytes > b.part.bytes ? a : b));
		out.push({
			title: `${big.name} is the largest tool definition in #${requests.length}.`,
			detail: `≈ ${fmt(tokens([big]))} tokens, ${pct(tokens([big]), tokens(tools))} of the space for tools.`,
			items: [big],
		});
	}
	const skills = live.filter((i) => i.part.kind === 'skills');
	if (skills.length && !calls.has('read'))
		out.push({
			title: 'Skills are listed, but no read call appears in these requests.',
			detail: `≈ ${fmt(tokens(skills))} tokens in #${requests.length}. Other ways of opening a skill may not be visible.`,
			items: skills,
		});
	const fixed = live.filter((i) => baseline(i.part));
	if (fixed.length)
		out.push({
			title: `The standing prompt takes ${pct(latest.standing, latest.total)} of request #${requests.length}.`,
			detail: `≈ ${fmt(latest.standing)} of ${fmt(latest.total)} input tokens before conversation history.`,
			items: fixed,
		});
	return out;
}
