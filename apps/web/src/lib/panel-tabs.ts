import type { SidebarTab } from './sidebar.js';

export type PanelTabLayout = {
	visible: SidebarTab[];
	folded: SidebarTab[];
	more: 'text' | 'icon';
	compact: boolean;
};

const WORKING_TABS: SidebarTab[] = ['board', 'answers', 'background', 'browser'];

/** Candidates in preference order. The row measures them with its actual font and badges. */
export function panelTabLayouts(tabs: readonly SidebarTab[]): PanelTabLayout[] {
	const working = WORKING_TABS.filter(tab => tabs.includes(tab));
	const references = tabs.filter(tab => !WORKING_TABS.includes(tab));
	const layouts: PanelTabLayout[] = [];
	if (references.length) layouts.push({ visible: [...working, ...references], folded: [], more: 'text', compact: false });
	// Keep Tasks in view. Jobs folds before Answers. If neither is offered, More may hold every reference.
	for (let count = working.length; count >= (working.includes('board') ? 1 : 0); count--) {
		const visible = working.slice(0, count);
		const folded = [...working.slice(count), ...references];
		layouts.push({ visible, folded, more: 'text', compact: false });
		if (folded.length) layouts.push({ visible, folded, more: 'icon', compact: false });
		layouts.push({ visible, folded, more: 'icon', compact: true });
	}
	return layouts;
}

export function fittingPanelTabLayout(layouts: readonly PanelTabLayout[], widths: readonly number[], available: number): PanelTabLayout {
	return layouts.find((_, index) => widths[index] > 0 && widths[index] <= available) ?? layouts[layouts.length - 1]!;
}

/** Roving, automatically selected tabs wrap in both directions. More has its own menu keys. */
export function panelTabAfterKey(tabs: readonly SidebarTab[], from: SidebarTab, key: string): SidebarTab | undefined {
	if (!tabs.length) return undefined;
	const index = tabs.indexOf(from);
	switch (key) {
		case 'Home': return tabs[0];
		case 'End': return tabs[tabs.length - 1];
		case 'ArrowRight': return tabs[(index + 1) % tabs.length];
		case 'ArrowLeft': return tabs[(index < 0 ? tabs.length - 1 : (index + tabs.length - 1) % tabs.length)];
		default: return undefined;
	}
}
