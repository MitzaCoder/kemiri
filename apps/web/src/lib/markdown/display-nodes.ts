import type { NestedCode } from './parse.js';
import { insertValueBreaks } from './value-breaks.js';
import { inlineCodeHasCopy } from './value-display.js';

type CodeControl =
	| { kind: 'code'; content: NestedCode['codeBlocks'][number] }
	| { kind: 'inline-copy'; text: string };
export type MarkdownDisplayNode =
	| CodeControl
	| { kind: 'html'; html: string }
	| { kind: 'container'; tag: string; attributes: [string, string][]; children: MarkdownDisplayNode[] };

/** Add display-only breaks to sanitized HTML and expose just the paths to interactive controls to Svelte. */
export function markdownDisplayNodes(html: string, nestedCode?: NestedCode): MarkdownDisplayNode[] {
	if (!nestedCode && !/<(?:a|code)[\s>]/i.test(html)) return [{ kind: 'html', html }];
	const template = document.createElement('template');
	template.innerHTML = html;
	const controls = new Map<Element, CodeControl>();
	if (nestedCode) {
		const { slotAttribute, codeBlocks } = nestedCode;
		for (const slot of template.content.querySelectorAll(`div[${slotAttribute}]`)) {
			const content = codeBlocks[Number(slot.getAttribute(slotAttribute))];
			if (content) controls.set(slot, { kind: 'code', content });
		}
	}
	// Use the original text, not the contents of a serialized attribute or rendered line.
	const lastCopySlot = new Map<Element, Element>();
	for (const code of template.content.querySelectorAll('code')) {
		if (code.closest('pre, button')) continue;
		const text = code.textContent ?? '';
		if (inlineCodeHasCopy(text)) {
			const after = code.closest('a') ?? code;
			const slot = document.createElement('span');
			(lastCopySlot.get(after) ?? after).after(slot);
			lastCopySlot.set(after, slot);
			controls.set(slot, { kind: 'inline-copy', text });
		}
	}
	for (const value of template.content.querySelectorAll('a, code')) {
		if (!value.closest('pre, button') && !value.parentElement?.closest('a, code')) insertValueBreaks(value);
	}
	const containers = new Set<Element>();
	for (const slot of controls.keys()) {
		for (let parent = slot.parentElement; parent && !containers.has(parent); parent = parent.parentElement) {
			containers.add(parent);
		}
	}

	function childrenOf(parent: ParentNode): MarkdownDisplayNode[] {
		const children: MarkdownDisplayNode[] = [];
		const fragment = document.createElement('template');
		function flushHtml(): void {
			if (!fragment.content.hasChildNodes()) return;
			children.push({ kind: 'html', html: fragment.innerHTML });
			fragment.content.replaceChildren();
		}
		for (const child of [...parent.childNodes]) {
			const element = child instanceof Element ? child : undefined;
			const control = element && controls.get(element);
			if (control) {
				flushHtml();
				children.push(control);
			} else if (element && containers.has(element)) {
				flushHtml();
				children.push({
					kind: 'container', tag: element.localName,
					attributes: [...element.attributes].map(({ name, value }) => [name, value]),
					children: childrenOf(element),
				});
			} else {
				fragment.content.append(child);
			}
		}
		flushHtml();
		return children;
	}

	return childrenOf(template.content);
}
