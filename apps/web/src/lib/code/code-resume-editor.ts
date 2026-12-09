import { EditorView } from '@codemirror/view';
import type { CodeResume, ResumePoint, RememberedCodeTab } from './code-resume.js';

function point(view: EditorView, offset: number): ResumePoint {
 const line = view.state.doc.lineAt(offset);
 return {line:line.number,column:offset-line.from};
}
function offset(view: EditorView, point: ResumePoint): number {
 const line = view.state.doc.line(Math.max(1,Math.min(view.state.doc.lines,Math.floor(point.line) || 1)));
 return line.from + Math.max(0,Math.min(line.length,Math.floor(point.column) || 0));
}

/** Capture numbers only, never the document or selected text. The active tab is checked on every write. */
export function resumeEditor(resume: CodeResume | undefined, path: string, view: EditorView, side: RememberedCodeTab['side'], scroll = view.scrollDOM, hash?: string) {
 const tab = resume?.activeTab();
 if (!resume || !tab || tab.path !== path) return () => {};
 let pending = tab.side === side && !!tab.firstVisibleLine;
 let frame = 0, timer: ReturnType<typeof setTimeout> | undefined;
 function restore() {
  if (!pending || !tab?.firstVisibleLine) return;
  const line = view.state.doc.line(Math.max(1,Math.min(view.state.doc.lines,tab.firstVisibleLine)));
  view.dispatch({ ...(tab.selection && (!hash || !tab.lastSeenContentHash || hash === tab.lastSeenContentHash) ? {selection:{anchor:offset(view,tab.selection.anchor),head:offset(view,tab.selection.head)}} : {}), effects:EditorView.scrollIntoView(line.from,{y:'start'}) });
  frame = requestAnimationFrame(() => {
   scroll.scrollTop += tab.pixelOffset ?? 0;
   scroll.scrollLeft = tab.horizontalOffset ?? 0;
   pending = false;
  });
 }
 // Measure after the initial linked-line decorations and layout have settled.
 if (pending) frame = requestAnimationFrame(() => { frame = requestAnimationFrame(restore); });
 function save() {
  if (pending || !view.dom.isConnected || !scroll.clientHeight || resume?.activeTab()?.id !== tab?.id) return;
  const active = resume?.activeTab();
  if (active?.side !== side && side !== 'file' && !view.hasFocus) return;
  const top = Math.max(0,scroll.getBoundingClientRect().top - view.documentTop);
  const block = view.lineBlockAtHeight(top);
  const {anchor,head} = view.state.selection.main;
  resume?.updatePlace(tab!.id,{side,firstVisibleLine:view.state.doc.lineAt(block.from).number,pixelOffset:Math.max(0,top-block.top),horizontalOffset:scroll.scrollLeft,selection:{anchor:point(view,anchor),head:point(view,head)},...(hash ? {lastSeenContentHash:hash} : {})});
 }
 function queue() { clearTimeout(timer); timer=setTimeout(save,150); }
 function focus() { resume?.updatePlace(tab!.id,{side}); queue(); }
 scroll.addEventListener('scroll',queue,{passive:true}); view.dom.addEventListener('keyup',queue); view.dom.addEventListener('pointerup',queue); view.dom.addEventListener('focusin',focus);
 const unregister = resume.registerPlaceCapture(save);
 window.addEventListener('pagehide',save);
 return () => { unregister(); save(); clearTimeout(timer); cancelAnimationFrame(frame); scroll.removeEventListener('scroll',queue); view.dom.removeEventListener('keyup',queue); view.dom.removeEventListener('pointerup',queue); view.dom.removeEventListener('focusin',focus); window.removeEventListener('pagehide',save); };
}
