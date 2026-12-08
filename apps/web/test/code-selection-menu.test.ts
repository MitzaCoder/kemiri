import { expect, test } from 'bun:test';
import { EditorState } from '@codemirror/state';
import { showTooltip } from '@codemirror/view';
import { codeSelectionMenu, selectionTooltipBounds, selectionTooltipSpace } from '../src/lib/code/code-selection-menu.js';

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


test('tooltip bounds cover the whole multiline or wrapped selection, including when flipped below', () => {
 const viewport = {left: 100,right: 800,top: 150,bottom: 700};
 const first = {left: 120,right:120,top:160,bottom:179};
 const last = {left: 300,right:300,top:220,bottom:239};
 expect(selectionTooltipBounds(first,last,viewport)).toEqual({left:120,right:120,top:160,bottom:239});
 expect(selectionTooltipBounds(null,last,viewport)).toEqual({left:300,right:300,top:150,bottom:239});
 expect(selectionTooltipBounds(first,null,viewport)).toEqual({left:120,right:120,top:160,bottom:700});
});


test('uses space below a selection near the top of the editor, and outside the editor when a range fills it', () => {
 const screen = {left:0,right:1200,top:0,bottom:800};
 const viewport = {left:100,right:800,top:150,bottom:700};
 const range = {left:120,right:120,top:155,bottom:210};
 expect(selectionTooltipSpace(range,viewport,screen,48)).toEqual({...screen,top:150,bottom:700});
 expect(selectionTooltipSpace({...range,bottom:695},viewport,screen,48)).toEqual(screen);
});
