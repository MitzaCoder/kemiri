<script lang="ts">
 import X from '@lucide/svelte/icons/x';
 import List from '@lucide/svelte/icons/list';
 import { tick } from 'svelte';
 import type { CodeRoot, CodeSourcesListResponse } from '@kemiri/protocol';
 import { codeRootKey, fileFromUrl } from '#lib/code/file-location.js';
 import { codeTabShortcut, neighborCodeTab, type CodeTabGroup } from '#lib/code/code-tabs.js';
 import type { RememberedCodeTab } from '#lib/code/code-resume.js';
 import type { RootChoice } from '#lib/code/files-view.js';
 let { group, catalog, roots, changedPaths, root, unsaved, blocked, onActivateTab, onKeepTab, onCloseTabs, onMoveTab, onReopenTab }: {
  group: CodeTabGroup<RememberedCodeTab>; catalog?: CodeSourcesListResponse; roots: RootChoice[]; changedPaths: ReadonlySet<string>; root: CodeRoot; unsaved: boolean; blocked: boolean;
  onActivateTab:(id:string)=>void; onKeepTab:(id:string)=>void; onCloseTabs:(ids:string[])=>void; onMoveTab:(id:string,index:number)=>void; onReopenTab:()=>void;
 }=$props();
 let bar=$state<HTMLElement>();
 let scroller=$state<HTMLDivElement>();
 let filterInput=$state<HTMLInputElement>();
 let listButton=$state<HTMLButtonElement>();
 let listRows=$state<HTMLDivElement>();
 let listOpen=$state(false), filter=$state(''), listSelection=$state(0);
 let menuTab=$state<string>();
 let draggedTab=$state<string>(), dropTab=$state<string>();
 const tabNames=$derived(group.tabs.map(tab=>{
  const params=new URLSearchParams(tab.route.params);
  const location=fileFromUrl({searchParams:params});
  const tour=params.get('tour');
  const tabRoot=location?.root, key=tabRoot ? codeRootKey(tabRoot) : '';
  const source=catalog?.sources.find(row=>codeRootKey(row.root)===key);
  const sourceTitle=tabRoot?.kind==='revision' ? `Pinned commit ${tabRoot.commit}` : source?.label ?? roots.find(row=>codeRootKey(row.root)===key)?.label ?? key;
  const badge=tabRoot?.kind==='revision' ? tabRoot.commit.slice(0,7) : tabRoot && tabRoot.kind!=='project' ? source?.taskId ?? sourceTitle : tab.route.tab==='changes' ? 'Changes' : '';
  const name=tour ? 'Tour' : tab.path.split('/').at(-1) || 'Review';
  return {tab,name,badge,sourceTitle,key,tour,changed:key===codeRootKey(root) && changedPaths.has(tab.path)};
 }));
 const filtered=$derived(tabNames.filter(row=>`${row.tab.path} ${row.name} ${row.badge} ${row.sourceTitle}`.toLowerCase().includes(filter.toLowerCase())));
 $effect(()=>{
  const id=group.activeTab, element=scroller;
  group.tabs;
  void tick().then(()=>{
   const active=element?.querySelector<HTMLElement>('[aria-selected="true"]');
   if (!id || !element || !active) return;
   const bounds=element.getBoundingClientRect(), tab=active.parentElement!.getBoundingClientRect();
   if(tab.left<bounds.left) element.scrollLeft+=tab.left-bounds.left;
   if(tab.right>bounds.right) element.scrollLeft+=tab.right-bounds.right;
  });
 });
 $effect(()=>{
  if(!listOpen) return;
  const index=listSelection,rows=listRows;
  void tick().then(()=>rows?.children[index]?.scrollIntoView({block:'nearest'}));
 });
 async function openList() {
  menuTab=undefined; filter=''; listOpen=true;
  listSelection=Math.max(0,group.tabs.findIndex(tab=>tab.id===(group.mru?.find(id=>id!==group.activeTab) ?? group.activeTab)));
  await tick(); filterInput?.focus();
 }
 function closeList() { listOpen=false; listButton?.focus(); }
 function choose(id:string) { closeList(); onActivateTab(id); }
 function listKeys(event:KeyboardEvent) {
  if(event.key==='Escape') {event.preventDefault();event.stopPropagation();closeList();}
  else if(event.key==='ArrowDown'||event.key==='ArrowUp') {event.preventDefault();listSelection=(listSelection+(event.key==='ArrowDown'?1:-1)+filtered.length)%Math.max(1,filtered.length);}
  else if(event.key==='Enter') {event.preventDefault();const row=filtered[listSelection];if(row)choose(row.tab.id);}
  else if(!filter && /^[1-9]$/.test(event.key) && filtered[Number(event.key)-1]) {event.preventDefault();choose(filtered[Number(event.key)-1]!.tab.id);}
 }
 function keys(event:KeyboardEvent) {
  if(blocked || document.querySelector('[data-state="open"][role="dialog"]'))return;
  const action=codeTabShortcut(event);
  if(!action || (!group.tabs.length && action!=='reopen' && action!=='list'))return;
  event.preventDefault();event.stopPropagation();
  if(action==='list'){if(listOpen)closeList();else void openList();return;}
  if(listOpen)closeList();
  if(action==='close')onCloseTabs([group.activeTab]);
  else if(action==='keep')onKeepTab(group.activeTab);
  else if(action==='reopen')onReopenTab();
  else if(action==='next'||action==='previous'){const id=neighborCodeTab(group,action==='next'?1:-1);if(id)onActivateTab(id);}
  else onMoveTab(group.activeTab,group.tabs.findIndex(tab=>tab.id===group.activeTab)+(action==='move-next'?1:-1));
 }
 function dismiss(event:PointerEvent) {if(event.target instanceof Node && !bar?.contains(event.target)){listOpen=false;menuTab=undefined;}}
 function closeMenu(ids:string[]){menuTab=undefined;onCloseTabs(ids);}
</script>
<svelte:window onkeydowncapture={keys} onpointerdown={dismiss} />
<div class="code-tab-bar" bind:this={bar}>
 <div class="tab-scroll" role="tablist" aria-label="Open code tabs" bind:this={scroller} onwheel={event=>{if(scroller && scroller.scrollWidth>scroller.clientWidth && Math.abs(event.deltaY)>Math.abs(event.deltaX)){scroller.scrollLeft+=event.deltaY;}}}>
  {#each tabNames as row,index (row.tab.id)}
   {@const active=row.tab.id===group.activeTab}
   <!-- svelte-ignore a11y_no_static_element_interactions (the tab and close buttons provide keyboard alternatives) -->
   <div class="code-tab" class:active class:preview={!row.tab.kept} class:drop-target={dropTab===row.tab.id && draggedTab!==row.tab.id}
    draggable="true" ondragstart={event=>{draggedTab=row.tab.id;event.dataTransfer?.setData('text/plain',row.tab.id);if(event.dataTransfer)event.dataTransfer.effectAllowed='move';}}
    ondragover={event=>{if(draggedTab){event.preventDefault();dropTab=row.tab.id;}}} ondrop={event=>{event.preventDefault();if(draggedTab)onMoveTab(draggedTab,index);draggedTab=undefined;dropTab=undefined;}}
    ondragend={()=>{draggedTab=undefined;dropTab=undefined;}}
    oncontextmenu={event=>{event.preventDefault();listOpen=false;menuTab=row.tab.id;}}
    onauxclick={event=>{if(event.button===1){event.preventDefault();onCloseTabs([row.tab.id]);}}}>
    <button role="tab" aria-selected={active} title={`${row.tab.path || row.name} · ${row.sourceTitle}${row.tab.kept?'':' · Preview (double-click to keep)'}`} aria-label={`${row.name}${row.badge?' · '+row.badge:''}${row.tab.kept?'':' · Preview'}`} onclick={()=>onActivateTab(row.tab.id)} ondblclick={()=>onKeepTab(row.tab.id)}>
     {#if row.changed}<span class="changed" aria-label="Changed here">●</span>{/if}<span class="tab-name">{row.name}</span>
     {#if tabNames.some(other=>other.tab.id!==row.tab.id && other.name===row.name && other.tab.path!==row.tab.path)}<span class="folder-name">{row.tab.path.split('/').slice(0,-1).join('/')}</span>{/if}
     {#if row.badge}<span class="source-badge">{row.badge}</span>{/if}
    </button>
    <button class="close-tab" aria-label={`Close ${row.name}`} title="Close tab (Alt+W)" onclick={()=>onCloseTabs([row.tab.id])}>{#if active && unsaved}<span class="unsaved">●</span>{:else}<X size={13}/>{/if}</button>
   </div>
  {/each}
 </div>
 <button class="list-button" bind:this={listButton} title="Open tabs (Alt+O)" aria-label={`Open tabs (${group.tabs.length})`} aria-expanded={listOpen} onclick={()=>listOpen?closeList():void openList()}><List size={16}/><span>{group.tabs.length}</span></button>
 {#if listOpen}<div class="tabs-popup" aria-label="Open tabs list">
  <label class="list-heading" for="open-tabs-filter">Open tabs</label>
  <input id="open-tabs-filter" bind:this={filterInput} bind:value={filter} oninput={()=>listSelection=0} onkeydown={listKeys} placeholder="Filter files…" />
  <div class="tab-list" bind:this={listRows}>{#each filtered as row,index (row.tab.id)}
   <button aria-current={row.tab.id===group.activeTab ? 'true' : undefined} class:highlighted={index===listSelection} class:preview={!row.tab.kept} onclick={()=>choose(row.tab.id)}><span>{row.name} {#if row.badge}<span class="source-badge">{row.badge}</span>{/if}</span><small>{row.tab.path}</small></button>
  {:else}<p>No open tabs match.</p>{/each}</div>
  <button class="menu-action" disabled={!group.closed?.length} onclick={()=>{closeList();onReopenTab();}}>Reopen closed <kbd>Alt Z</kbd></button>
 </div>{/if}
 {#if menuTab}{@const id=menuTab}{@const index=group.tabs.findIndex(tab=>tab.id===id)}<div class="tabs-popup menu" aria-label="Tab actions">
  <button class="menu-action" onclick={()=>{menuTab=undefined;onKeepTab(id);}}>Keep open <kbd>Alt K</kbd></button>
  <button class="menu-action" onclick={()=>closeMenu([id])}>Close <kbd>Alt W</kbd></button>
  <button class="menu-action" onclick={()=>closeMenu(group.tabs.filter(tab=>tab.id!==id).map(tab=>tab.id))}>Close others</button>
  <button class="menu-action" onclick={()=>closeMenu(group.tabs.slice(index+1).map(tab=>tab.id))}>Close to the right</button>
  <button class="menu-action" onclick={()=>closeMenu(group.tabs.map(tab=>tab.id))}>Close all</button>
 </div>{/if}
</div>
<style>
 .code-tab-bar{height:34px;flex:none;display:flex;position:relative;min-width:0;background:var(--chat-surface);border-bottom:1px solid var(--chat-border);z-index:3;font-size:12px}
 .tab-scroll{display:flex;flex:1;min-width:0;overflow-x:auto;overflow-y:hidden;scrollbar-width:none}
 .tab-scroll::-webkit-scrollbar{display:none}
 .code-tab{display:flex;flex:none;max-width:190px;min-width:0;border-inline-end:1px solid var(--chat-border);color:var(--chat-fg-muted);border-top:2px solid transparent;align-items:center}
 .code-tab.active{background:var(--chat-bg);border-top-color:var(--accent-2);color:var(--chat-fg)}
 .code-tab.drop-target{box-shadow:inset 2px 0 var(--accent-2)}
 .code-tab:hover,.list-button:hover{background:var(--chat-surface-2)}
 .code-tab [role=tab]{display:flex;align-items:center;gap:5px;height:100%;padding:0 5px 0 10px;min-width:0;white-space:nowrap}
 .tab-name,.folder-name{overflow:hidden;text-overflow:ellipsis;min-width:0;white-space:nowrap}
 .folder-name{font-size:10px;max-width:55px;color:var(--chat-fg-muted)}
 .preview .tab-name,.tab-list .preview>span{font-style:italic}
 .changed,.unsaved{color:var(--chat-warning);font-size:9px}
 .source-badge{font-size:10px;border:1px solid var(--chat-border);border-radius:4px;padding:1px 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:78px;color:var(--chat-fg-muted)}
 .close-tab{flex:none;display:grid;place-items:center;width:26px;height:26px;border-radius:5px;padding:0;margin-right:3px}
 .close-tab:hover{background:var(--chat-surface-2);color:var(--chat-fg)}
 .list-button{flex:none;display:flex;align-items:center;gap:5px;padding:0 10px;border-inline-start:1px solid var(--chat-border);box-shadow:-7px 0 9px -7px var(--chat-fg-muted)}
 .tabs-popup{position:absolute;right:4px;top:34px;width:min(320px,100%);background:var(--chat-surface);border:1px solid var(--chat-border);border-radius:8px;box-shadow:0 8px 24px #0003;padding:6px;z-index:10;display:flex;flex-direction:column;gap:3px}
 .tabs-popup.menu{width:210px}
 .list-heading{font-weight:600;padding:5px 7px}
 .tabs-popup input{padding:6px 8px;background:var(--chat-bg);border:1px solid var(--chat-border);border-radius:5px}
 .tab-list{max-height:min(480px, 55vh);overflow:auto;display:flex;flex-direction:column;gap:2px}
 .tab-list button,.menu-action{display:flex;flex-direction:column;text-align:left;padding:6px 8px;border-radius:5px;min-width:0}
 .tab-list button[aria-current=true]{box-shadow:inset 2px 0 var(--accent-2)}
 .tab-list button small{color:var(--chat-fg-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .tab-list button.highlighted,.tab-list button:hover,.menu-action:hover{background:var(--chat-surface-2)}
 .menu-action{flex-direction:row;justify-content:space-between}
 .menu-action:disabled{opacity:.45}
 kbd{color:var(--chat-fg-muted)}
</style>
