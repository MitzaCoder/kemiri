import { commaSeparatedRanges, valueBreakOffsets } from './value-display.js';

/** Add break opportunities to text nodes, keeping every source character and syntax span. */
export function insertValueBreaks(root: ParentNode): void {
	const document = root.ownerDocument;
	if (!document) return;
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const textNodes: Text[] = [];
	for (let node = walker.nextNode(); node; node = walker.nextNode()) textNodes.push(node as Text);
	for (const node of textNodes) {
		if (node.parentElement?.closest('svg, math, textarea')) continue;
		const offsets = valueBreakOffsets(node.data);
		if (!offsets.length) continue;
		const fragment = document.createDocumentFragment();
		let start = 0;
		for (const offset of offsets) {
			fragment.append(node.data.slice(start, offset), document.createElement('wbr'));
			start = offset;
		}
		fragment.append(node.data.slice(start));
		node.replaceWith(fragment);
	}
}

/** Shiki already escapes the code. Insert breaks between text characters, not inside HTML tags. */
export function highlightedValueBreaks(html: string): string {
	const template = document.createElement('template');
	template.innerHTML = html;
	for (const line of template.content.querySelectorAll('.line')) {
		const lineText = line.textContent ?? '';
		const ranges = commaSeparatedRanges(lineText);
		if (!ranges.some(range => range.grouped)) continue;
		// Shiki lines are flat token spans. Split spans across entries without losing their styles.
		const tokens = [...line.childNodes];
		let tokenIndex = 0;
		let tokenStart = 0;
		const groupedLine = document.createDocumentFragment();
		for (const { start, end, grouped } of ranges) {
			const entry = grouped ? document.createElement('span') : groupedLine;
			if (entry instanceof HTMLElement) entry.className = 'code-value-entry';
			let cursor = start;
			while (cursor < end) {
				const token = tokens[tokenIndex]!;
				const text = token.textContent ?? '';
				const tokenEnd = tokenStart + text.length;
				const partEnd = Math.min(end, tokenEnd);
				if (partEnd > cursor) {
					const part = text.slice(cursor - tokenStart, partEnd - tokenStart);
					if (token instanceof Element) {
						const styled = token.cloneNode(false);
						styled.textContent = part;
						entry.append(styled);
					} else entry.append(part);
				}
				if (partEnd === tokenEnd) {
					tokenStart = tokenEnd;
					tokenIndex += 1;
				}
				cursor = partEnd;
			}
			if (entry instanceof HTMLElement) {
				groupedLine.append(entry);
				if (lineText[end - 1] === ',') groupedLine.append(document.createElement('wbr'));
			}
		}
		line.replaceChildren(groupedLine);
	}
	insertValueBreaks(template.content);
	return template.innerHTML;
}

/** Plain code keeps its exact text nodes, including carriage returns. */
export function plainValueParts(text: string, wrap: boolean): { grouped: boolean; breakAfter: boolean; parts: string[] }[] {
	if (!wrap) return [{ grouped: false, breakAfter: false, parts: [text] }];
	return commaSeparatedRanges(text).map(({ start, end, grouped }) => {
		const entry = text.slice(start, end);
		const offsets = valueBreakOffsets(entry);
		return {
			grouped,
			breakAfter: grouped && entry.endsWith(','),
			parts: [0, ...offsets].map((offset, index) => entry.slice(offset, offsets[index] ?? entry.length)),
		};
	});
}

/** Native selection serializes displayed rows; use the underlying text for a selection wholly inside code. */
export function copyCodeSelection(event: ClipboardEvent): void {
	if (event.defaultPrevented || !event.clipboardData) return;
	const scope = event.currentTarget as HTMLElement;
	const selection = scope.ownerDocument.getSelection();
	if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
	const range = selection.getRangeAt(0);
	const common = range.commonAncestorContainer;
	const code = (common instanceof Element ? common : common.parentElement)?.closest('pre, code');
	if (!code || !scope.contains(code)) return;
	const text = range.toString();
	if (selection.toString() === text) return;
	event.clipboardData.setData('text/plain', text);
	event.preventDefault();
}
