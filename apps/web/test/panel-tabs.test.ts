import { describe, expect, test } from 'bun:test';
import { fittingPanelTabLayout, panelTabAfterKey, panelTabLayouts } from '../src/lib/panel-tabs.ts';
import { SIDEBAR_TABS } from '../src/lib/sidebar.ts';

describe('project panel layouts', () => {
	test('measured fit unfolds every section or folds in the prescribed order', () => {
		const layouts = panelTabLayouts(SIDEBAR_TABS);
		// All sections, then Tasks, Answers, Jobs and Browser with the rest in More, then one working tab fewer each time.
		const widths = [640, 330, 300, 265, 295, 236, 212, 214, 177, 153, 155, 113, 97];
		const references = ['pull-requests', 'info', 'skills', 'artifacts', 'memory'];
		expect(fittingPanelTabLayout(layouts, widths, 700).visible).toEqual(SIDEBAR_TABS);
		expect(fittingPanelTabLayout(layouts, widths, 335)).toEqual({ visible: ['board', 'answers', 'background', 'browser'], folded: references, more: 'text', compact: false });
		expect(fittingPanelTabLayout(layouts, widths, 320)).toEqual({ visible: ['board', 'answers', 'background', 'browser'], folded: references, more: 'icon', compact: false });
		expect(fittingPanelTabLayout(layouts, widths, 280).compact).toBe(true);
		expect(fittingPanelTabLayout(layouts, widths, 250)).toEqual({ visible: ['board', 'answers', 'background'], folded: ['browser', ...references], more: 'icon', compact: false });
		expect(fittingPanelTabLayout(layouts, widths, 180).folded).toEqual(['background', 'browser', ...references]);
		expect(fittingPanelTabLayout(layouts, widths, 115).folded).toEqual(['answers', 'background', 'browser', ...references]);
		expect(fittingPanelTabLayout(layouts, widths, 1).visible).toEqual(['board']);
	});

	test('never invents features or loses a reference-only backend', () => {
		const referenceOnly = panelTabLayouts(['info', 'memory']);
		expect(referenceOnly[0]?.visible).toEqual(['info', 'memory']);
		expect(fittingPanelTabLayout(referenceOnly, [], 0).folded).toEqual(['info', 'memory']);
		const tasksOnly = panelTabLayouts(['board']);
		expect(tasksOnly.every(layout => layout.visible[0] === 'board' && layout.folded.length === 0)).toBe(true);
		const missingAnswers = panelTabLayouts(['board', 'background', 'memory']);
		expect(missingAnswers[1]?.visible).toEqual(['board', 'background']);
		expect(missingAnswers[1]?.folded).toEqual(['memory']);
	});
});

describe('tab keys', () => {
	const visible = ['board', 'answers', 'background'] as const;
	test('arrows wrap and Home and End select the edges', () => {
		expect(panelTabAfterKey(visible, 'board', 'ArrowRight')).toBe('answers');
		expect(panelTabAfterKey(visible, 'background', 'ArrowRight')).toBe('board');
		expect(panelTabAfterKey(visible, 'board', 'ArrowLeft')).toBe('background');
		expect(panelTabAfterKey(visible, 'answers', 'Home')).toBe('board');
		expect(panelTabAfterKey(visible, 'answers', 'End')).toBe('background');
	});
	test('arrows from a selected folded section return to visible tabs; menu keys pass through', () => {
		expect(panelTabAfterKey(visible, 'memory', 'ArrowRight')).toBe('board');
		expect(panelTabAfterKey(visible, 'memory', 'ArrowLeft')).toBe('background');
		for (const key of ['Enter', ' ', 'ArrowDown', 'Escape', 'Tab']) expect(panelTabAfterKey(visible, 'memory', key)).toBeUndefined();
		expect(panelTabAfterKey([], 'memory', 'ArrowRight')).toBeUndefined();
	});
});
