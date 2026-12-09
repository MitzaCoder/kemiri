import { getContext, setContext, untrack } from 'svelte';
import { CodeResume, codeResumeScope, validScroll, type ScrollPosition } from './code-resume.js';
const context = Symbol('code resume');
export function provideCodeResume(backend: string, project: string, thread?: string): CodeResume | undefined {
 let resume: CodeResume | undefined;
 try { if (typeof localStorage !== 'undefined') resume = new CodeResume(localStorage, codeResumeScope(backend, project, thread)); } catch { /* storage disabled */ }
 setContext(context, resume);
 return resume;
}
export function useCodeResume() { return getContext<CodeResume | undefined>(context); }

/** Restore after lazy rows arrive, without stealing focus or storing an intermediate scroll position. */
export function resumeScroll(resume: CodeResume | undefined, slot: string) {
 return (element: HTMLElement) => {
  if (!resume) return;
  const saved = resume.get<ScrollPosition>(slot);
  let pending = validScroll(saved), frame = 0, timer: ReturnType<typeof setTimeout> | undefined;
  function restore() {
   if (!pending || !saved) return;
   if (element.scrollHeight - element.clientHeight + 1 < saved.top || !element.clientHeight) return;
   element.scrollTop = saved.top; element.scrollLeft = saved.left; pending = false;
  }
  function queueRestore() { cancelAnimationFrame(frame); frame = requestAnimationFrame(restore); }
  const observer = new MutationObserver(queueRestore); observer.observe(element, {subtree:true,childList:true});
  const size = new ResizeObserver(queueRestore); size.observe(element);
  queueRestore();
  function save() { if (!pending && element.isConnected && element.clientHeight) resume?.set(slot, {top: element.scrollTop, left: element.scrollLeft}); }
  function scroll() { clearTimeout(timer); timer = setTimeout(save, 150); }
  // Manual scrolling supersedes a restore that could not fit a shortened document.
  function interact() { pending = false; }
  element.addEventListener('scroll', scroll, {passive:true}); element.addEventListener('wheel', interact, {passive:true}); element.addEventListener('pointerdown', interact);
  window.addEventListener('pagehide',save);
  return {destroy() { save(); clearTimeout(timer); cancelAnimationFrame(frame); observer.disconnect(); size.disconnect(); element.removeEventListener('scroll',scroll); element.removeEventListener('wheel',interact); element.removeEventListener('pointerdown',interact); window.removeEventListener('pagehide',save); }};
 };
}

/** Snapshot once at component creation, not on every reactive redraw. */
export function initialResume<T>(resume: CodeResume | undefined, slot: string, fallback: T): T {
 return untrack(() => resume?.get<T>(slot) ?? fallback);
}
