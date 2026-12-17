import { fileReferences, parseCodeHref, parseInlineCodeReference, formatCodeReference, type CodeReference } from '@kemiri/protocol';

/** Adds project-local links to already-sanitized Markdown without touching existing anchors or code blocks. */
export function renderCodeLinks(html: string, href: (reference: CodeReference) => string): string {
	if (!html.includes(':') || typeof document === 'undefined') return html;
	const template = document.createElement('template');
	template.innerHTML = html;
	for (const anchor of template.content.querySelectorAll<HTMLAnchorElement>('a[data-code-href]')) {
		const reference = parseCodeHref(anchor.dataset.codeHref ?? '');
		if (!reference) { anchor.removeAttribute('href'); continue; }
		anchor.dataset.checkoutReference = formatCodeReference(reference);
		anchor.href = href(reference);
		anchor.removeAttribute('target');
	}
	const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
	const nodes: Text[] = [];
	for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
	for (const node of nodes) {
		if (node.parentElement?.closest('a, button, pre, textarea, [role=img]')) continue;
		const inlineCode = node.parentElement?.tagName === 'CODE' ? parseInlineCodeReference(node.data) : undefined;
		const references = inlineCode ? [{ ...inlineCode, label: node.data, offset: 0 }] : fileReferences(node.data);
		if (!references.length) continue;
		const replacement = document.createDocumentFragment();
		let last = 0;
		for (const ref of references) {
			replacement.append(node.data.slice(last, ref.offset));
			const anchor = document.createElement('a');
			anchor.dataset.checkoutReference = ref.label;
			anchor.href = href(ref);
			anchor.textContent = ref.label;
			replacement.append(anchor);
			last = ref.offset + ref.label.length;
		}
		replacement.append(node.data.slice(last));
		node.replaceWith(replacement);
	}
	return template.innerHTML;
}
