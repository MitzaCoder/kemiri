import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { EditorView, keymap, showTooltip, tooltips, type Tooltip } from '@codemirror/view';

export type CodeSelectionActions = {
	ask(view: EditorView): void;
	comment(view: EditorView): void;
	copyLink(view: EditorView): void;
};

type ScreenRect = { left: number; right: number; top: number; bottom: number };

/** CodeMirror may flip a tooltip below its anchor. Give it both ends of the selection, not just the first caret. */
export function selectionTooltipBounds(start: ScreenRect | null, end: ScreenRect | null, viewport: ScreenRect): ScreenRect {
	const left = Math.max(viewport.left, Math.min(viewport.right, (start ?? end ?? viewport).left));
	return { left, right: left, top: start?.top ?? viewport.top, bottom: end?.bottom ?? viewport.bottom };
}

function selectionViewport(view: EditorView): ScreenRect {
	const scroller = view.scrollDOM.getBoundingClientRect();
	const outer = view.dom.closest('.comparison-content')?.getBoundingClientRect();
	return outer ? { left: Math.max(scroller.left, outer.left), right: Math.min(scroller.right, outer.right),
		top: Math.max(scroller.top, outer.top), bottom: Math.min(scroller.bottom, outer.bottom) } : scroller;
}

function selectedRangeBounds(view: EditorView): ScreenRect {
	const { from, to } = view.state.selection.main;
	// A selection ending at the next line's start contains the preceding newline, not that next line.
	const end = view.state.doc.lineAt(to).from === to && to > from ? to - 1 : to;
	return selectionTooltipBounds(view.coordsAtPos(from, 1), view.coordsAtPos(end, -1), selectionViewport(view));
}

/** Prefer room inside the code viewport. If the selection fills it, use the space outside the editor instead. */
export function selectionTooltipSpace(selection: ScreenRect, viewport: ScreenRect, screen: ScreenRect, height: number): ScreenRect {
	const inside = { ...screen, top: Math.max(screen.top, viewport.top), bottom: Math.min(screen.bottom, viewport.bottom) };
	return selection.top - inside.top >= height || inside.bottom - selection.bottom >= height ? inside : screen;
}

const selectionMenuGap = 4;
const dismissSelectionMenu = StateEffect.define<void>();

/** Keep the editor selection intact while a menu action uses it. Each tooltip belongs to the editor/side it came from. */
export function codeSelectionMenu(actions: CodeSelectionActions): Extension {
	const field = StateField.define<Tooltip | null>({
		create: () => null,
		update(previous, transaction) {
			if (transaction.effects.some(effect => effect.is(dismissSelectionMenu))) return null;
			if (transaction.startState.selection.eq(transaction.state.selection)) return previous;
			const selection = transaction.state.selection.main;
			return selection.empty ? null : {
				pos: selection.from,
				above: true,
				arrow: true,
				create(view) {
					const dom = document.createElement('div');
					dom.className = 'cm-code-selection-menu';
					dom.setAttribute('role', 'group');
					dom.setAttribute('aria-label', 'Code selection actions');
					const close = () => view.dispatch({ effects: dismissSelectionMenu.of(undefined) });
					for (const [label, action, shortcut] of [
						['Ask', actions.ask, 'Alt+A'],
						['Comment', actions.comment, 'Alt+C'],
						['Copy link', actions.copyLink, undefined],
					] as const) {
						const button = document.createElement('button');
						button.type = 'button';
						button.textContent = label;
						if (shortcut) {
							button.setAttribute('aria-keyshortcuts', shortcut);
							button.title = `${label} (${shortcut})`;
						}
						button.addEventListener('mousedown', event => event.preventDefault());
						button.addEventListener('click', () => { close(); action(view); if (label === 'Copy link') view.focus(); });
						dom.append(button);
					}
					const outside = (event: Event) => {
						if (event.target instanceof Node && !dom.contains(event.target) && !view.dom.contains(event.target)) close();
					};
					dom.addEventListener('keydown', event => {
						if (event.key !== 'Escape') return;
						event.preventDefault(); event.stopPropagation(); close(); view.focus();
					});
					return { dom, getCoords: () => selectedRangeBounds(view), offset: { x: 0, y: selectionMenuGap }, mount() {
						document.addEventListener('pointerdown', outside, true);
						document.addEventListener('focusin', outside, true);
					}, destroy() {
						document.removeEventListener('pointerdown', outside, true);
						document.removeEventListener('focusin', outside, true);
					} };
				},
			};
		},
		provide: field => showTooltip.from(field),
	});
	return [field, tooltips({ tooltipSpace(view) {
		const root = view.dom.ownerDocument.documentElement;
		const screen = { left: 0, right: root.clientWidth, top: 0, bottom: root.clientHeight };
		const menu = view.dom.querySelector('.cm-code-selection-menu');
		if (!menu) return screen;
		const arrow = menu.querySelector('.cm-tooltip-arrow');
		const height = menu.getBoundingClientRect().height + (arrow?.getBoundingClientRect().height ?? 0) + selectionMenuGap;
		return selectionTooltipSpace(selectedRangeBounds(view), selectionViewport(view), screen, height);
	} }), keymap.of([{ key: 'Escape', run(view) {
		if (!view.state.field(field)) return false;
		view.dispatch({ effects: dismissSelectionMenu.of(undefined) });
		return true;
	} }]), EditorView.theme({
		'.cm-tooltip.cm-code-selection-menu': {
			display: 'flex', padding: '3px', gap: '2px', borderRadius: '8px',
			backgroundColor: 'var(--chat-surface)', border: '1px solid var(--chat-border)',
			boxShadow: '0 4px 18px #0003', color: 'var(--chat-fg)', fontFamily: 'var(--font-sans, sans-serif)',
			fontSize: '13px', zIndex: '20',
		},
		'.cm-code-selection-menu button': {
			padding: '5px 9px', borderRadius: '5px', whiteSpace: 'nowrap', cursor: 'pointer', color: 'inherit',
		},
		'.cm-code-selection-menu button:hover, .cm-code-selection-menu button:focus-visible': {
			backgroundColor: 'var(--chat-surface-2)', outline: '1px solid var(--chat-border)',
		},
		'.cm-code-selection-menu .cm-tooltip-arrow:before': { borderTopColor: 'var(--chat-border)', borderBottomColor: 'var(--chat-border)' },
		'.cm-code-selection-menu .cm-tooltip-arrow:after': { borderTopColor: 'var(--chat-surface)', borderBottomColor: 'var(--chat-surface)' },
	})];
}
