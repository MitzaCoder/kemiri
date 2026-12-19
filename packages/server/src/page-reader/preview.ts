// Offsets are Unicode code points, not UTF-16 indices or bytes.
function length(text: string) {
	let count = text.length;
	for (const _ of text.matchAll(/[\u{10000}-\u{10ffff}]/gu)) count--;
	return count;
}

function index(text: string, count: number) {
	let offset = 0;
	while (count-- > 0 && offset < text.length) offset += text.codePointAt(offset)! > 0xffff ? 2 : 1;
	return offset;
}

function* passages(text: string, find?: string) {
	const pattern = find && new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
	let heading = "", fenced = false, number = 0, offset = 0, covered = 0;
	for (const row of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
		const line = row[0];
		number++;
		if (/^(```|~~~)/.test(line)) fenced = !fenced;
		if (!fenced && /^#{1,6}\s/.test(line)) {
			heading = line.trim().slice(0, 160);
			if (!find) yield `L${number} char ${offset}: ${line.trimEnd()}\n`;
		}
		if (pattern) {
			let previous = 0, position = offset;
			for (const match of line.matchAll(pattern)) {
				position += length(line.slice(previous, match.index));
				previous = match.index;
				const end = position + length(match[0]);
				if (end <= covered) continue;
				const start = Math.max(0, position - 350);
				const at = row.index + match.index;
				let left = at;
				for (let n = position - start; n > 0; n--) {
					left--;
					if (left && text.codePointAt(left - 1)! > 0xffff) left--;
				}
				const tail = at + match[0].length;
				const right = tail + index(text.slice(tail), 350);
				covered = end + length(text.slice(tail, right));
				yield `[${heading} · match L${number} · chars ${start}:${covered}]\n${text.slice(left, right)}\n\n`;
			}
		}
		offset += length(line);
	}
}

export function preview(text: string, start: number, maximum: number, warnings: string[], find?: string, outline?: boolean) {
	const size = length(text);
	const document = `${size} chars (~${Math.ceil(size / 4)} tokens)`;
	const view = find ? "matching passages" : outline ? "outline" : undefined;
	let available = size;
	if (view) {
		available = 0;
		const parts = [];
		for (const piece of passages(text, find)) {
			parts.push(piece);
			available += length(piece);
			if (maximum && available > start + maximum) break;
		}
		text = parts.join("");
		if (!available) warnings.push(find ? "no matches" : "no headings");
	}
	if (start > available) throw Error("--start exceeds view length");
	const end = maximum ? Math.min(start + maximum, available) : available;
	let content = text.slice(index(text, start), end === available ? undefined : index(text, end));
	if (end < available) {
		const marker = `[TRUNCATED; continue with --start ${end}]`;
		warnings.push(marker);
		content += `\n${marker}`;
	}
	return { document, view, shown: `chars ${start}:${end} of ${view ? "view" : "document"}`, content };
}
