<script lang="ts">
 import { tick, untrack, type Snippet } from 'svelte';
 import { scrollTreeRowIntoView } from '#lib/code/files-view.js';
 import Folder from '@lucide/svelte/icons/folder';
 import ChevronRight from '@lucide/svelte/icons/chevron-right';
 import Check from '@lucide/svelte/icons/check';
 import { ordinal } from '#lib/code/pull-reading.js';
 import { buildChangedFileTree, changedFileTotals, matchesChangedFile, middleTruncate, nextUnviewed, treeFileOrder, type ChangedFileEntry, type ChangedFileGroup, type FileTreeNode } from '#lib/code/changed-file-tree.js';
 let { groups, selectedKey, onselect, onviewed, disabled = false, query = $bindable(''), hideViewed = $bindable(false), collapsed = $bindable(new Set<string>()), groupHeading, restoreSelection = false, header }: {
  groups: ChangedFileGroup[]; selectedKey?: string; onselect: (key: string) => void; onviewed: (entry: ChangedFileEntry, checked: boolean) => void;
  disabled?: boolean; query?: string; hideViewed?: boolean; collapsed?: Set<string>; groupHeading?: Snippet<[string]>; restoreSelection?: boolean; header?: Snippet;
 } = $props();
 const trees = $derived(groups.map(group => ({ key: group.key, nodes: buildChangedFileTree(group.entries, entry => entry.file.path) })));
 const entries = $derived(trees.flatMap(tree => treeFileOrder(tree.nodes)));
 const viewedCount = $derived(entries.filter(entry => entry.viewed).length);
 const next = $derived(nextUnviewed(entries, selectedKey));
 const matchingKeys = $derived(new Set(entries.filter(entry=>matchesChangedFile(entry,query,hideViewed,selectedKey)).map(entry=>entry.key)));
 let filterInput: HTMLInputElement;
 let treeElement: HTMLElement;
 type TreeRow = { id: string; node: FileTreeNode<ChangedFileEntry>; depth: number; parent?: string };
 const folderId = (group: string, path: string) => JSON.stringify([group, 'folder', path]);
 function visibleRows(nodes: FileTreeNode<ChangedFileEntry>[], group: string, depth = 0, parent?: string): TreeRow[] {
  return nodes.flatMap(node => {
   if (node.kind === 'file') return matchingKeys.has(node.entry.key) ? [{id: JSON.stringify([group,'file',node.entry.key]), node, depth, parent}] : [];
   if (!node.files.some(entry => matchingKeys.has(entry.key))) return [];
   const id = folderId(group, node.path);
   return [{id,node,depth,parent}, ...(!collapsed.has(id) ? visibleRows(node.children,group,depth+1,id) : [])];
  });
 }
 const visibleGroups = $derived(trees.map(tree => ({key:tree.key,rows:visibleRows(tree.nodes,tree.key)})).filter(group => group.rows.length));
 const visible = $derived(visibleGroups.flatMap(group => group.rows));
 // Re-run when a selection arrives with its group/path, not on unrelated viewed marks.
 let restoreInitialSelection = untrack(()=>restoreSelection);
 const selectedLocation = $derived(JSON.stringify(groups.flatMap(group => group.entries.filter(entry => entry.key === selectedKey).map(entry => [group.key, entry.file.path]))));
 $effect(() => {
  const key = selectedKey;
  selectedLocation;
  let cancelled = false;
  untrack(() => {
   const selected = entries.find(entry => entry.key === key);
   if (restoreInitialSelection && selected) { restoreInitialSelection = false; return; }
   if (selected && !matchesChangedFile(selected, query, hideViewed, key)) query = '';
   const open = new Set(collapsed);
   for (const tree of trees) {
    function expand(nodes: FileTreeNode<ChangedFileEntry>[]) {
     for (const node of nodes) if (node.kind === 'folder' && node.files.some(entry => entry.key === key)) {
      open.delete(folderId(tree.key,node.path)); expand(node.children);
     }
    }
    expand(tree.nodes);
   }
   if (open.size !== collapsed.size) collapsed = open;
   void tick().then(() => {
    if (cancelled) return;
    const row = treeElement?.querySelector<HTMLElement>('[aria-current="true"]');
    const rail = treeElement?.parentElement;
    const tools = treeElement?.querySelector<HTMLElement>('.tree-tools');
    if (row && rail) scrollTreeRowIntoView(rail, row, tools && getComputedStyle(tools).position === 'sticky' ? tools.offsetHeight : 0);
   });
  });
  return () => { cancelled = true; };
 });
 function toggleFolder(id: string, close: boolean) {
  const updated = new Set(collapsed);
  if (close) updated.add(id); else updated.delete(id);
  collapsed = updated;
 }
 function focusRow(id?: string) {
  if (!id) return;
  void tick().then(() => Array.from(treeElement?.querySelectorAll<HTMLButtonElement>('button[data-tree-row]') ?? []).find(button => button.dataset.treeRow === id)?.focus());
 }
 function advance() {
  if (!next || disabled) return;
  if (!matchesChangedFile(next, query, hideViewed, selectedKey)) query = '';
  onselect(next.key);
 }
 function keyboard(event: KeyboardEvent, row: TreeRow) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const index = visible.findIndex(candidate => candidate.id === row.id);
  switch (event.key) {
   case 'ArrowDown': focusRow(visible[index+1]?.id); break;
   case 'ArrowUp': focusRow(visible[index-1]?.id); break;
   case 'ArrowLeft': if (row.node.kind === 'folder' && !collapsed.has(row.id)) toggleFolder(row.id,true); else focusRow(row.parent); break;
   case 'ArrowRight': if (row.node.kind === 'folder') { if (collapsed.has(row.id)) toggleFolder(row.id,false); else focusRow(visible[index+1]?.parent === row.id ? visible[index+1]?.id : undefined); } break;
   case '/': filterInput.focus(); break;
   case 'n': { const key=next?.key; advance(); if(key) void tick().then(()=>focusRow(visible.find(candidate=>candidate.node.kind==='file'&&candidate.node.entry.key===key)?.id)); break; }
   case 'v': if (row.node.kind === 'file' && row.node.entry.canMarkViewed !== false) onviewed(row.node.entry,!row.node.entry.viewed); break;
   default: return;
  }
  event.preventDefault();
 }
 // Measure the actual available text width, not a character estimate or a clipped suffix.
 function fitName(element: HTMLElement, name: string) {
  let fullName = name;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  function fit() {
   if (!context) { element.textContent = fullName; return; }
   const style = getComputedStyle(element);
   context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
   const width = element.clientWidth;
   let low = 0, high = Array.from(fullName).length;
   while (low < high) {
    const mid = Math.ceil((low+high)/2);
    if (context.measureText(middleTruncate(fullName,mid)).width <= width) low = mid; else high = mid-1;
   }
   element.textContent = middleTruncate(fullName,low);
  }
  const observer = new ResizeObserver(fit); observer.observe(element); fit();
  return { update(name: string) { fullName=name; fit(); }, destroy() { observer.disconnect(); } };
 }
 const statusLetter = { added:'A', modified:'M', deleted:'D', renamed:'R' };
</script>

{#snippet delta(additions: number, deletions: number)}<span class="delta"><span class="text-(--chat-success)">+{additions}</span> <span class="text-(--chat-danger)">−{deletions}</span></span>{/snippet}
<nav class="changed-file-tree" aria-label="Changed files" bind:this={treeElement}>
 <div class="tree-tools">
  {#if header}{@render header()}{/if}
  <div class="tree-heading"><strong>Changed files</strong><span>{viewedCount} of {entries.length} viewed</span></div>
  <progress aria-label="Files viewed" value={viewedCount} max={entries.length || 1}></progress>
  <input bind:this={filterInput} aria-label="Filter changed files" placeholder="Filter changed files…" bind:value={query} oninput={event=>{if(event.currentTarget.value.trim())collapsed=new Set();}} />
  <div class="tree-controls"><label><input type="checkbox" role="switch" bind:checked={hideViewed}/> Hide viewed</label><button onclick={advance} disabled={!next || disabled}>{next ? 'Next unviewed' : 'All viewed'}</button></div>
 </div>
 {#each visibleGroups as group (group.key)}
  {#if groupHeading}{@render groupHeading(group.key)}{/if}
  {#each group.rows as row (row.id)}
   {@const node = row.node}
   <div class="tree-row" class:folder={node.kind==='folder'} class:current={node.kind==='file' && node.entry.key===selectedKey} style:--depth={Math.min(row.depth,5)}>
    {#if node.kind==='folder'}
     {@const {viewed:done,additions,deletions}=changedFileTotals(node.files)}
     <button data-tree-row={row.id} class="tree-select" aria-expanded={!collapsed.has(row.id)} aria-label={`${node.path}, ${done} of ${node.files.length} viewed, ${additions} added, ${deletions} removed`} title={`${node.path} · ${done}/${node.files.length} viewed · +${additions} −${deletions}`} onclick={()=>toggleFolder(row.id,!collapsed.has(row.id))} onkeydown={event=>keyboard(event,row)}>
      <ChevronRight size={12} class={collapsed.has(row.id)?'':'expanded'}/><Folder size={14}/><span class="tree-name" use:fitName={node.name}></span><span class="folder-progress">{#if done===node.files.length}<Check size={13} class="text-(--chat-success)"/>{:else}{done}/{node.files.length}{/if}</span>{@render delta(additions,deletions)}
     </button>
    {:else}
     {@const entry=node.entry}
     <button data-tree-row={row.id} class="tree-select" aria-current={entry.key===selectedKey?'true':undefined} aria-label={`${entry.file.path}, ${entry.file.status}, ${entry.file.additions} added, ${entry.file.deletions} removed${entry.label?`, ${entry.label}`:''}${entry.rank?`, read this ${ordinal(entry.rank)}`:''}`} title={`${entry.file.path}${entry.label?` · ${entry.label}`:''} · +${entry.file.additions} −${entry.file.deletions}`} disabled={disabled} onclick={()=>onselect(entry.key)} onkeydown={event=>keyboard(event,row)}>
      <span class="status-tile" data-status={entry.file.status}>{statusLetter[entry.file.status]}</span><span class="file-label"><span class="tree-name" use:fitName={node.name}></span>{#if entry.label}<small title={entry.label}>{entry.label}</small>{/if}</span>{#if entry.rank}<span class="read-rank" title={`Read this ${ordinal(entry.rank)}`} aria-label={`Read this ${ordinal(entry.rank)}`}>{entry.rank}</span>{/if}<span class="file-delta">{@render delta(entry.file.additions,entry.file.deletions)}</span>
     </button>
     <label class="viewed-check"><input type="checkbox" aria-label={`Viewed ${entry.file.path}${entry.label?` · ${entry.label}`:''}`} checked={entry.viewed} disabled={entry.canMarkViewed===false} onchange={event=>{const checked=event.currentTarget.checked;event.currentTarget.checked=entry.viewed;onviewed(entry,checked);}}/></label>
    {/if}
   </div>
  {/each}
 {/each}
 {#if !visible.length}<p class="empty-tree">{entries.length?'No matching files.':'No files in this selection.'}</p>{/if}
</nav>

<style>
 .changed-file-tree{container-type:inline-size;min-width:0;padding:8px 5px; font-size:12px}
 .tree-tools{display:grid;gap:6px;padding:0 3px 8px;position:sticky;top:0;z-index:1;background:var(--chat-surface)}
 .tree-heading,.tree-controls{display:flex;align-items:center;justify-content:space-between;gap:4px;color:var(--chat-fg-muted);font-size:11px}
 .tree-heading strong{color:var(--chat-fg);font-size:12px}
 progress{width:100%;height:4px;accent-color:var(--chat-success)}
 .tree-tools > input{min-width:0;width:100%;border:1px solid var(--chat-border);border-radius:6px;padding:5px 7px;background:var(--chat-bg);font-size:12px}
 .tree-controls label{display:flex;align-items:center;gap:3px;white-space:nowrap}
 .tree-controls button{padding:4px 6px;border:1px solid var(--chat-border);border-radius:5px;color:var(--chat-fg);white-space:nowrap}
 .tree-controls button:disabled{opacity:.5}
 .tree-row{display:flex;align-items:center;min-width:0;padding-inline-start:calc(var(--depth)*8px);border-radius:5px}
 .tree-row:hover,.tree-row.current{background:var(--chat-surface-2)}
 .tree-row.current{box-shadow:inset 2px 0 var(--accent-2)}
 .tree-select{scroll-margin-top:110px;display:flex;flex:1;align-items:center;gap:4px;min-width:0;text-align:left;padding:4px;min-height:30px}
 .tree-select :global(svg){flex:none}
 .folder{color:var(--chat-fg-muted)}
 .folder .tree-select{font-weight:600}
 .tree-select :global(.expanded){transform:rotate(90deg)}
 .tree-name{display:block;flex:1;min-width:0;white-space:nowrap;overflow:hidden}
 .file-label{display:flex;flex-direction:column;flex:1;min-width:0}
 .file-label small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--chat-fg-muted)}
 .folder-progress{font-size:10px;flex:none}
 .status-tile{color:var(--chat-warning);background:color-mix(in oklab,currentColor 15%,transparent);width:16px;line-height:16px;text-align:center;border-radius:4px;font-weight:700;font-size:10px;flex:none}
 .status-tile[data-status='added']{color:var(--chat-success)}.status-tile[data-status='deleted']{color:var(--chat-danger)}.status-tile[data-status='renamed']{color:var(--accent-2)}
 .delta{font:10px var(--font-mono);white-space:nowrap;flex:none}
 .read-rank{flex:none;display:grid;place-items:center;width:16px;height:16px;border-radius:50%;font-size:9.5px;font-weight:700;color:var(--agent-tone,#c026d3);background:color-mix(in srgb,var(--agent-tone,#c026d3) 16%,transparent);animation:rank-in .4s cubic-bezier(.2,.8,.2,1) both}
 @keyframes rank-in{from{opacity:0;transform:scale(.4)}}
 @media (prefers-reduced-motion:reduce){.read-rank{animation-duration:.01ms}}
 .viewed-check{display:grid;place-items:center;flex:none;width:23px;min-height:30px}
 input[type=checkbox]{accent-color:var(--accent-2)}
 .empty-tree{padding:10px;color:var(--chat-fg-muted)}
 @container (max-width: 269px){.file-delta{display:none}}
 @media(max-width:760px){.tree-select,.viewed-check,.tree-controls label,.tree-controls button{min-height:44px}.viewed-check{width:44px}.tree-tools > input{font-size:16px;min-height:44px}.tree-tools{position:static}.tree-row{padding-inline-start:calc(var(--depth)*10px)}}
</style>
