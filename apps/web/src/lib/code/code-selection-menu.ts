import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { EditorView, keymap, showTooltip, type Tooltip } from '@codemirror/view';

export type CodeSelectionActions = {
	ask(view: EditorView): void;
	comment(view: EditorView): void;
	copyLink(view: EditorView): void;
};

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
					return { dom, mount() {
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
	return [field, keymap.of([{ key: 'Escape', run(view) {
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
