import { taskMascots } from './generated/task-mascot.js';
import { taskMascotBudget, taskMascotLoops, isTaskMascotArrival, type MascotMotionInput, type MascotMotionCandidate } from './task-mascot.js';
import { workerMotionDelay } from './worker-motion.js';

type MotionInput = MascotMotionInput;
type Entry = MotionInput & MascotMotionCandidate & { node: HTMLElement; observed: boolean; pending: boolean; refreshSvg: boolean; svg: SVGElement | null; mode: 'still' | 'loop' | 'arrival'; timer?: ReturnType<typeof setTimeout> };
type Previous = MotionInput & { visible: boolean };

/** All task/list/header/sidebar pictures share one observer and one budget. No frame-clock JS. */
class TaskMascotMotion {
 private entries = new Map<Element, Entry>();
 private departing = new Map<string, Previous>();
 private observer: IntersectionObserver | undefined;
 private reduced: MediaQueryList | undefined;
 private scheduled = false;
 private get allowed() { return !document.hidden && !this.reduced?.matches; }
 private schedule = () => {
  if (this.scheduled) return;
  this.scheduled = true;
  queueMicrotask(() => { this.scheduled = false; this.reconcile(); });
 };
 private start() {
  if (this.reduced) return;
  this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
  this.reduced.addEventListener('change', this.schedule);
  document.addEventListener('visibilitychange', this.schedule);
  if (typeof IntersectionObserver !== 'undefined') this.observer = new IntersectionObserver(entries => {
   for (const observation of entries) {
    const entry = this.entries.get(observation.target);
    if (!entry) continue;
    entry.observed = true;
    entry.visible = observation.isIntersecting && observation.intersectionRatio > 0;
   }
   this.reconcile();
  });
 }
 private stopIfEmpty() {
  if (this.entries.size) return;
  this.observer?.disconnect(); this.observer = undefined;
  this.reduced?.removeEventListener('change', this.schedule); this.reduced = undefined;
  document.removeEventListener('visibilitychange', this.schedule);
 }
 register(node: HTMLElement, input: MotionInput) {
  this.start();
  const previous = [...this.entries.values()].find(entry => entry.identity === input.identity) ?? this.departing.get(input.identity);
  const entry: Entry = { ...input, node, observed: false, visible: false, arriving: false, pending: isTaskMascotArrival(previous,input,this.allowed), refreshSvg: true, svg: null, mode: 'still' };
  this.entries.set(node,entry);
  this.observer?.observe(node);
  this.schedule();
  return {
   update: (next: MotionInput) => {
    entry.refreshSvg = true;
    const changed = entry.kind !== next.kind || entry.stamp !== next.stamp || entry.identity !== next.identity || entry.motionAllowed !== next.motionAllowed;
    if (changed) {
     const pending = isTaskMascotArrival(entry,next,this.allowed);
     this.setMode(entry,'still');
     Object.assign(entry,next,{pending});
    }
    this.schedule();
   },
   destroy: () => {
    // A task can move to a different keyed section in the same update. Carry the
    // previous visible state across that remount, not across a later navigation.
    const previous = { ...entry };
    this.departing.set(entry.identity,previous);
    queueMicrotask(() => { if (this.departing.get(previous.identity) === previous) this.departing.delete(previous.identity); });
    this.setMode(entry,'still');
    this.entries.delete(node);
    this.observer?.unobserve(node);
    this.stopIfEmpty();
    this.schedule();
   },
  };
 }
 private setMode(entry: Entry, mode: Entry['mode']) {
  if (entry.mode === mode) return;
  const svg = entry.svg;
  if (entry.timer !== undefined) { clearTimeout(entry.timer); entry.timer = undefined; }
  entry.mode = mode; entry.arriving = mode === 'arrival';
  if (!svg) return;
  svg.dataset.motionStill = String(mode === 'still');
  svg.dataset.looping = String(mode !== 'still');
  svg.toggleAttribute('data-play',mode === 'arrival');
  svg.toggleAttribute('data-arrival',mode === 'arrival');
  if (mode === 'loop' && entry.kind) svg.style.setProperty('--mascot-delay',`${workerMotionDelay(entry.identity,taskMascots[entry.kind].durationMs)}ms`);
  if (mode === 'arrival' && entry.kind) {
   const picture = taskMascots[entry.kind];
   svg.style.setProperty('--mascot-arrival-delay',`${picture.arrivalDelayMs}ms`);
   entry.timer = setTimeout(() => { this.setMode(entry,'still'); this.schedule(); },picture.arrivalMs);
  }
 }
 private reconcile() {
  const entries = [...this.entries.values()];
  // Intersection updates should not rescan all row DOM. Only a mount or a
  // changed input can replace the generated SVG.
  for (const entry of entries) if (entry.refreshSvg) {
   entry.refreshSvg = false;
   const svg = entry.node.querySelector<SVGElement>('svg.mascot-motion');
   if (svg !== entry.svg) { this.setMode(entry,'still'); entry.svg = svg; }
  }
  const candidates = entries.map(entry => ({ entry, visible:entry.visible, kind:entry.kind, motionAllowed:entry.motionAllowed, arriving:entry.arriving || entry.pending }));
  const budget = taskMascotBudget(candidates,this.allowed);
  // Stop surrendered slots before starting new ones, even in the same callback.
  for (const candidate of candidates) if (!budget.has(candidate)) this.setMode(candidate.entry,'still');
  for (const candidate of budget) this.setMode(candidate.entry,candidate.arriving?'arrival':taskMascotLoops(candidate.kind)?'loop':'still');
  for (const entry of entries) if (entry.observed || !this.allowed) entry.pending = false;
 }
}
const motion = new TaskMascotMotion();
export function observeTaskMascot(node: HTMLElement, input: MotionInput) { return motion.register(node,input); }
