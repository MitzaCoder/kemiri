/** Keeps what the reader looks at in place when rows or sections move, also in browsers without scroll anchoring. */
export type ReadingBlock = { id: string; top: number; bottom: number };

/**
 * The block to hold on to, never one that itself moved: the focused one while it is in view, for example a row the
 * reader just opened, otherwise the first one in view. Blocks nest, so the one that ends first is the innermost.
 */
export function readingBlock(blocks: readonly ReadingBlock[], view: { top: number; bottom: number }, movedIds: ReadonlySet<string>, focusedId?: string): ReadingBlock | undefined {
	const candidates = blocks.filter(block => block.bottom > view.top && !movedIds.has(block.id)).sort((a, b) => a.bottom - b.bottom || b.top - a.top);
	return candidates.find(block => block.id === focusedId && block.top < view.bottom) ?? candidates[0];
}

const BLOCK_ATTRIBUTE = 'data-reading-block';
const measure = (scroller: HTMLElement): ReadingBlock[] => [...scroller.querySelectorAll<HTMLElement>(`[${BLOCK_ATTRIBUTE}]`)].map(element => {
	const { top, bottom } = element.getBoundingClientRect();
	return { id: element.getAttribute(BLOCK_ATTRIBUTE)!, top, bottom };
});

/** Call before the page changes; call the result once it has changed. */
export function rememberReadingPlace(scroller: HTMLElement): (movedIds: ReadonlySet<string>) => void {
	const before = measure(scroller);
	const { top, bottom } = scroller.getBoundingClientRect();
	const atStart = scroller.scrollTop === 0;
	const focused = scroller.contains(document.activeElement) ? document.activeElement as HTMLElement : undefined;
	const focusedId = focused?.closest(`[${BLOCK_ATTRIBUTE}]`)?.getAttribute(BLOCK_ATTRIBUTE) ?? undefined;
	return movedIds => {
		// Moving an element in the document drops its focus.
		if (focused?.isConnected && document.activeElement === document.body) focused.focus({ preventScroll: true });
		if (atStart) return;
		const after = new Map(measure(scroller).map(block => [block.id, block]));
		const held = readingBlock(before.filter(block => after.has(block.id)), { top, bottom }, movedIds, focusedId);
		if (held) scroller.scrollTop += after.get(held.id)!.top - held.top;
	};
}
