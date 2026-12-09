import { parseCodeLines } from '@kemiri/protocol';
import { codeRootKey, fileFromUrl } from './file-location.js';
import { changesFromUrl, changesStartFromUrl } from './project-changes.js';

import { emptyCodeTabGroup, openCodeTab, keepCodeTab, type CodeTabGroup } from './code-tabs.js';

const STORAGE_KEY = 'kemiri.code-resume.v1';
const MAX_SCOPES = 24, MAX_SLOTS = 64, MAX_SLOT_BYTES = 96_000;
type Slot = [string, unknown];
type Scope = [string, Slot[]];
export type CodeResumeRoute = { tab: 'files' | 'changes'; params: [string, string][] };
export type ResumePoint = { line: number; column: number };
export type ResumeSelection = { anchor: ResumePoint; head: ResumePoint };
export type RememberedCodeTab = {
 id: string; route: CodeResumeRoute; source: unknown; path: string; side: 'file' | 'before' | 'after';
 firstVisibleLine?: number; pixelOffset?: number; horizontalOffset?: number; selection?: ResumeSelection;
 linkedRange?: { line: number; endLine?: number }; kept: boolean; lastSeenContentHash?: string;
};
export type RememberedCodeTabSet = { activeGroup: string; groups: CodeTabGroup<RememberedCodeTab>[] }; 
const CODE_PARAMS = ['file', 'root', 'fileRoot', 'line', 'at', 'tour', 'step', 'tourCurrent', 'changes', 'part', 'diffPath', 'diffLine', 'diffSide', 'diffBefore', 'diffAfter', 'diffCommit', 'pull', 'pullReview'];
export const codeResumeScope = (backend: string, project: string, thread?: string) => JSON.stringify([backend, project, thread || 'main']);

function readScopes(storage: Pick<Storage, 'getItem'>): Scope[] {
 try {
  const raw: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? '[]');
  if (!Array.isArray(raw)) return [];
  return raw.filter((row): row is Scope => Array.isArray(row) && typeof row[0] === 'string' && Array.isArray(row[1])).slice(0, MAX_SCOPES)
   .map(([key, slots]) => [key, slots.filter(slot => Array.isArray(slot) && typeof slot[0] === 'string').slice(0, MAX_SLOTS)]);
 } catch { return []; }
}

/** Slots belong to one device/coordinator; drafts are deliberately stored elsewhere. */
export class CodeResume {
 constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'>, readonly scope: string) {}
 get<T>(slot: string): T | undefined { return readScopes(this.storage).find(([key]) => key === this.scope)?.[1].find(([key]) => key === slot)?.[1] as T | undefined; }
 set<T>(slot: string, value: T): void {
  try {
   const encoded = JSON.stringify(value);
   if (!encoded || encoded.length > MAX_SLOT_BYTES || slot.length > 10_000) return;
   const scopes = readScopes(this.storage);
   const old = scopes.find(([key]) => key === this.scope)?.[1] ?? [];
   if (JSON.stringify(old.find(([key]) => key === slot)?.[1]) === encoded) return;
   const slots: Slot[] = [[slot, value], ...old.filter(([key]) => key !== slot)].slice(0, MAX_SLOTS) as Slot[];
   const next: Scope[] = [[this.scope, slots], ...scopes.filter(([key]) => key !== this.scope)].slice(0, MAX_SCOPES) as Scope[];
   // Keep below common localStorage quotas even with many expanded trees.
   while (JSON.stringify(next).length > 900_000 && next.length > 1) next.pop();
   while (JSON.stringify(next).length > 900_000 && slots.length > 1) slots.pop();
   this.storage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch { /* Optional local preferences must not block navigation. */ }
 }
 private listeners = new Set<() => void>();
 private placeCaptures = new Set<() => void>();
 private pendingNavigation?: { href: string; group: CodeTabGroup<RememberedCodeTab> };
 subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
 registerPlaceCapture(capture: () => void) { this.placeCaptures.add(capture); return () => { this.placeCaptures.delete(capture); }; }
 flushPlace() { for (const capture of this.placeCaptures) capture(); }
 group(): CodeTabGroup<RememberedCodeTab> {
  const set = this.get<RememberedCodeTabSet>('tab-set');
  const group = Array.isArray(set?.groups) ? set.groups.find(group => group?.id === set.activeGroup) : undefined;
  if (!Array.isArray(group?.tabs)) return emptyCodeTabGroup();
  return {...group,mru:Array.isArray(group.mru)?group.mru:[],closed:Array.isArray(group.closed)?group.closed.filter(tab=>tab && typeof tab.id==='string' && Array.isArray(tab.route?.params)):[],tabs:group.tabs.filter(tab=>tab && typeof tab.id==='string' && typeof tab.path==='string' && Array.isArray(tab.route?.params))};
 }
 activeTab(): RememberedCodeTab | undefined {
  const group = this.group();
  return group.tabs.find(tab => tab.id === group.activeTab);
 }
 saveGroup(group: CodeTabGroup<RememberedCodeTab>, notify = true) {
  const previous = this.get<RememberedCodeTabSet>('tab-set');
  const groups = Array.isArray(previous?.groups) ? previous.groups.filter(row=>row.id!==group.id) : [];
  this.set<RememberedCodeTabSet>('tab-set', {activeGroup:group.id, groups:[group,...groups]});
  if (notify) for (const listener of this.listeners) listener();
 }
 keepActive() { this.saveGroup(keepCodeTab(this.group())); }
 prepareNavigation(href: string, group: CodeTabGroup<RememberedCodeTab>) {
  const pending = {href,group};
  this.pendingNavigation = pending;
  return () => { if (this.pendingNavigation === pending) this.pendingNavigation = undefined; };
 }
 groupForRoute(url: URL, kept = false, group = this.group(), replaceId?: string): CodeTabGroup<RememberedCodeTab> {
  const route = codeResumeRoute(url);
  if (!route) return group;
  const file = fileFromUrl(url);
  const tour = url.searchParams.get('tour');
  const pull = url.searchParams.get('pullReview') ?? url.searchParams.get('pull');
  const source = tour ? {kind:'tour',id:tour} : file ? {kind:'file',root:file.root,commit:file.commit} : changesFromUrl(url) ?? (pull ? {kind:'pull',ref:pull} : {kind:'review'});
  const path = file?.path ?? url.searchParams.get('diffPath') ?? '';
  if (!tour && file && !path) return {...group,activeTab:''};
  if (file?.commit && !tour) return group; // Wait for the canonical pinned root.
  const id = tour ? JSON.stringify(['tour',tour]) : file ? JSON.stringify(['files',codeRootKey(file.root),path]) : JSON.stringify(['changes',source,path]);
  // T606 used the full source object as identity. Match its location once, then use the canonical key.
  const old = group.tabs.find(tab=>tab.id===id || (!tour && file && tab.route.tab==='files' && !tab.route.params.some(([key])=>key==='tour') && tab.path===path && JSON.stringify(tab.source)===JSON.stringify(source)));
  const linkedRange = file?.line ? {line:file.line,endLine:file.endLine} : !file ? parseCodeLines(url.searchParams.get('diffLine') ?? '') : undefined;
  const same = old && JSON.stringify(old.linkedRange)===JSON.stringify(linkedRange) && old.path===path;
  const tab: RememberedCodeTab = {...(same ? old : {}),id,route,source,path,side:same ? old.side : file ? 'file' : url.searchParams.get('diffSide')==='before' ? 'before' : 'after',linkedRange,kept:kept || old?.kept===true};
  const replacing = replaceId ?? (old?.id!==id ? old?.id : undefined);
  if (replacing && replacing!==id && !group.tabs.some(row=>row.id===id)) {
   const previous=group.tabs.find(row=>row.id===replacing);
   if (previous) group={...group,tabs:group.tabs.map(row=>row.id===replacing ? {...tab,kept:tab.kept || previous.kept}:row),activeTab:id,mru:(group.mru ?? []).map(key=>key===replacing?id:key)};
  }
  return openCodeTab(group,tab);
 }
 recordRoute(url: URL): void {
  const route = codeResumeRoute(url);
  if (!route || (fileFromUrl(url)?.commit && !url.searchParams.has('tour'))) return;
  const href = url.pathname + url.search + url.hash;
  const pending = this.pendingNavigation;
  if (pending?.href===href) {
   this.pendingNavigation=undefined;
   this.saveGroup(pending.group);
  } else {
   const group=this.groupForRoute(url);
   this.saveGroup(group);
  }
  this.set('last-route',route);
 }
 private saveTab(tab: RememberedCodeTab, notify = true) {
  const group=this.group();
  this.saveGroup({...group,tabs:group.tabs.map(row=>row.id===tab.id ? tab:row)},notify);
 }
 rememberDiff(path: string, source?: unknown, hash?: string): void {
  const tab = this.activeTab();
  if (!tab || tab.route.tab !== 'changes') return;
  const nextSource = source ?? tab.source;
  const id = JSON.stringify(['changes',nextSource,path]);
  if (tab.id === id) { if (hash && hash !== tab.lastSeenContentHash) this.updatePlace(id,{lastSeenContentHash:hash}); return; }
  const samePath = tab.path === path;
  const params = samePath ? [...tab.route.params] : tab.route.params.filter(([key]) => !['diffPath','diffLine','diffSide'].includes(key));
  if (!params.some(([key])=>key==='diffPath')) params.push(['diffPath',path]);
  this.saveGroup(openCodeTab(this.group(), {id, route:{tab:'changes',params}, source:nextSource, path, side:samePath ? tab.side : 'after', linkedRange:samePath ? tab.linkedRange : undefined, kept:false,lastSeenContentHash:hash}));
 }
 updatePlace(id: string, place: Partial<Pick<RememberedCodeTab,'firstVisibleLine'|'pixelOffset'|'horizontalOffset'|'selection'|'side'|'lastSeenContentHash'>>): void {
  const tab = this.activeTab();
  if (tab?.id === id) this.saveTab({...tab,...place},false);
 }
 href(url: URL, tab?: CodeResumeRoute['tab']): string | undefined {
  const active = this.activeTab();
  const route=active?.route ?? this.get<CodeResumeRoute>('last-route');
  return !tab || route?.tab === tab ? restoreCodeRoute(url, route) : undefined;
 }
}

export function codeResumeRoute(url: URL): CodeResumeRoute | undefined {
 const tab = fileFromUrl(url) || url.searchParams.has('tour') ? 'files' : changesFromUrl(url) || changesStartFromUrl(url) || url.searchParams.has('pullReview') || url.searchParams.has('pull') ? 'changes' : undefined;
 if (!tab) return;
 return { tab, params: [...url.searchParams].filter(([key]) => CODE_PARAMS.includes(key)) };
}
export function restoreCodeRoute(url: URL, route: CodeResumeRoute | undefined): string | undefined {
 if (!route || !Array.isArray(route.params) || !['files', 'changes'].includes(route.tab)) return;
 const next = new URL(url);
 for (const key of CODE_PARAMS) next.searchParams.delete(key);
 for (const pair of route.params) {
  if (!Array.isArray(pair) || typeof pair[0] !== 'string' || typeof pair[1] !== 'string' || !CODE_PARAMS.includes(pair[0])) continue;
  next.searchParams.set(pair[0], pair[1]);
 }
 if (codeResumeRoute(next)?.tab !== route.tab) return;
 return next.pathname + next.search + next.hash;
}

export type ScrollPosition = { top: number; left: number };
export const validScroll = (position?: ScrollPosition): position is ScrollPosition => !!position && Number.isFinite(position.top) && position.top >= 0 && Number.isFinite(position.left) && position.left >= 0;
