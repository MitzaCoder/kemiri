/** Device-local tab rules. IDs are kind/source/path identities, never line ranges.
 * The cross-platform cases live in packages/protocol/test-vectors/code-tabs.json.
 */
export type CodeTab = { id: string; kept: boolean };
export type CodeTabGroup<T extends CodeTab> = {
 id: string; activeTab: string; tabs: T[]; mru?: string[]; closed?: T[];
};
export const DESKTOP_TAB_LIMIT = 30;
export const PHONE_TAB_LIMIT = 12;
export const CLOSED_TAB_LIMIT = 10;
export const emptyCodeTabGroup = <T extends CodeTab>(): CodeTabGroup<T> => ({id:'primary',activeTab:'',tabs:[],mru:[],closed:[]});
function recent<T extends CodeTab>(group: CodeTabGroup<T>): string[] {
 return [...new Set([group.activeTab,...(group.mru ?? []),...group.tabs.map(tab=>tab.id)])].filter(id=>group.tabs.some(tab=>tab.id===id));
}
export function activateCodeTab<T extends CodeTab>(group: CodeTabGroup<T>, id: string): CodeTabGroup<T> {
 if (!group.tabs.some(tab=>tab.id===id)) return group;
 return {...group,activeTab:id,mru:[id,...recent(group).filter(previous=>previous!==id)]};
}
export function keepCodeTab<T extends CodeTab>(group: CodeTabGroup<T>, id = group.activeTab): CodeTabGroup<T> {
 return {...group,tabs:group.tabs.map(tab=>tab.id===id ? {...tab,kept:true}:tab)};
}
export function closeCodeTabs<T extends CodeTab>(group: CodeTabGroup<T>, ids: readonly string[]): CodeTabGroup<T> {
 const tabs=group.tabs.filter(tab=>!ids.includes(tab.id));
 const mru=recent(group).filter(id=>!ids.includes(id));
 const closed=recent(group).filter(id=>ids.includes(id)).flatMap(id=>group.tabs.filter(tab=>tab.id===id));
 return {...group,tabs,mru,activeTab:mru[0] ?? '',closed:[...closed,...(group.closed ?? []).filter(tab=>!ids.includes(tab.id))].slice(0,CLOSED_TAB_LIMIT)};
}
export function openCodeTab<T extends CodeTab>(group: CodeTabGroup<T>, tab: T, limit = DESKTOP_TAB_LIMIT): CodeTabGroup<T> {
 const tabs=[...group.tabs];
 const existing=tabs.findIndex(row=>row.id===tab.id);
 const preview=tab.kept ? -1 : tabs.findIndex(row=>!row.kept);
 let mru=recent(group);
 if (existing>=0) tabs[existing]={...tab,kept:tab.kept || tabs[existing]!.kept};
 else if (preview>=0) {
  mru=mru.filter(id=>id!==tabs[preview]!.id);
  tabs[preview]=tab;
 } else tabs.splice(tabs.findIndex(row=>row.id===(group.activeTab||mru[0]))+1,0,tab);
 let next={...group,tabs,activeTab:tab.id,mru:[tab.id,...mru.filter(id=>id!==tab.id)],closed:(group.closed ?? []).filter(row=>row.id!==tab.id)};
 while (next.tabs.length>limit) {
  const oldest=[...next.mru].reverse().find(id=>id!==next.activeTab && next.tabs.some(row=>row.id===id && row.kept));
  if (!oldest) break;
  const evicted=closeCodeTabs(next,[oldest]);
  next={...evicted,mru:evicted.mru ?? [],closed:evicted.closed ?? []};
 }
 return next;
}
export function reopenCodeTab<T extends CodeTab>(group: CodeTabGroup<T>, limit = DESKTOP_TAB_LIMIT): CodeTabGroup<T> {
 const tab=group.closed?.[0];
 return tab ? openCodeTab(group,{...tab,kept:true},limit) : group;
}
export function moveCodeTab<T extends CodeTab>(group: CodeTabGroup<T>, id: string, index: number): CodeTabGroup<T> {
 const tabs=[...group.tabs];
 const from=tabs.findIndex(tab=>tab.id===id);
 if (from<0 || index<0 || index>=tabs.length || from===index) return group;
 const [tab]=tabs.splice(from,1);
 tabs.splice(index,0,{...tab!,kept:true});
 return {...group,tabs};
}
export function neighborCodeTab<T extends CodeTab>(group: CodeTabGroup<T>, direction: -1 | 1): string | undefined {
 return group.tabs[(group.tabs.findIndex(tab=>tab.id===group.activeTab)+direction+group.tabs.length)%group.tabs.length]?.id;
}
export function codeTabShortcut(event: Pick<KeyboardEvent,'code'|'altKey'|'ctrlKey'|'metaKey'|'shiftKey'|'isComposing'|'defaultPrevented'>, installed=false): number|'recent'|'close'|'previous'|'next'|'list'|'reopen'|'keep'|'move-previous'|'move-next'|undefined {
 if(event.isComposing||event.defaultPrevented||event.metaKey)return;
 if(installed && event.ctrlKey && !event.altKey){
  if(event.shiftKey){if(event.code==='KeyT')return 'reopen';if(event.code==='PageUp')return 'move-previous';if(event.code==='PageDown')return 'move-next';return;}
  if(/^Digit[1-9]$/.test(event.code))return Number(event.code.slice(-1));
  return ({KeyW:'close',Tab:'recent',PageUp:'previous',PageDown:'next'} as const)[event.code as 'KeyW'|'Tab'|'PageUp'|'PageDown'];
 }
 if (!event.altKey || event.ctrlKey) return;
 if (event.shiftKey) return ({BracketLeft:'previous',BracketRight:'next',PageUp:'move-previous',PageDown:'move-next'} as const)[event.code as 'BracketLeft'|'BracketRight'|'PageUp'|'PageDown'];
 return ({KeyW:'close',KeyO:'list',KeyZ:'reopen',KeyK:'keep'} as const)[event.code as 'KeyW'|'KeyO'|'KeyZ'|'KeyK'];
}
