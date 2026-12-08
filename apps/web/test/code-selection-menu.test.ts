import { expect, test } from 'bun:test';
import { EditorState } from '@codemirror/state';
import { showTooltip } from '@codemirror/view';
import { codeSelectionMenu } from '../src/lib/code/code-selection-menu.js';

test('only a nonempty selection opens one selection menu, positioned at the selected range', () => {
 const actions = { ask() {}, comment() {}, copyLink() {} };
 const initial = EditorState.create({ doc: 'one\ntwo\nthree', extensions: codeSelectionMenu(actions) });
 const menus = (state: EditorState) => state.facet(showTooltip).filter(Boolean);
 expect(menus(initial)).toHaveLength(0);
 const selected = initial.update({ selection: { anchor: 4, head: 7 } }).state;
 expect(menus(selected)).toMatchObject([{ pos: 4, above: true }]);
 const backwards = selected.update({ selection: { anchor: 13, head: 8 } }).state;
 expect(menus(backwards)).toMatchObject([{ pos: 8, above: true }]);
 expect(menus(backwards.update({ selection: { anchor: 8 } }).state)).toHaveLength(0);
});
