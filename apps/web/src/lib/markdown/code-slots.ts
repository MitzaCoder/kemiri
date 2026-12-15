import type { NestedCode } from './parse.js';

export type CodeSlotNode =
	| { kind: 'html'; html: string }
	| { kind: 'code'; content: NestedCode['codeBlocks'][number] }
	| { kind: 'container'; tag: string; attributes: [string, string][]; children: CodeSlotNode[] };

/** Keep ordinary sanitized HTML in fragments and expose only paths to code slots to Svelte. */
export function splitCodeSlots(html: string, { slotAttribute, codeBlocks }: NestedCode): CodeSlotNode[] {
	const template = document.createElement('template');
	template.innerHTML = html;
	const slots = new Map<Element, NestedCode['codeBlocks'][number]>();
	const containers = new Set<Element>();
	for (const slot of template.content.querySelectorAll(`div[${slotAttribute}]`)) {
		const code = codeBlocks[Number(slot.getAttribute(slotAttribute))];
		if (!code) continue;
		slots.set(slot, code);
		for (let parent = slot.parentElement; parent && !containers.has(parent); parent = parent.parentElement) {
			containers.add(parent);
		}
	}

	function childrenOf(parent: ParentNode): CodeSlotNode[] {
		const children: CodeSlotNode[] = [];
		const fragment = document.createElement('template');
		function flushHtml(): void {
			if (!fragment.content.hasChildNodes()) return;
			children.push({ kind: 'html', html: fragment.innerHTML });
			fragment.content.replaceChildren();
		}
		for (const child of [...parent.childNodes]) {
			const element = child instanceof Element ? child : undefined;
			const content = element && slots.get(element);
			if (content) {
				flushHtml();
				children.push({ kind: 'code', content });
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
