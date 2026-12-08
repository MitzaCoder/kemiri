<script lang="ts">
 import type { Snippet } from 'svelte';
 import type { CodeRoot, CodeSource, CodeSourcesListResponse } from '@kemiri/protocol';
 import type { HarnessClient } from '@kemiri/client';
 import ChevronDown from '@lucide/svelte/icons/chevron-down';
 import ChevronRight from '@lucide/svelte/icons/chevron-right';
 import GitBranch from '@lucide/svelte/icons/git-branch';
 import Box from '@lucide/svelte/icons/box';
 import Folder from '@lucide/svelte/icons/folder';
 import Check from '@lucide/svelte/icons/check';
 import Repeat from '@lucide/svelte/icons/repeat';
 import Search from '@lucide/svelte/icons/search';
 import X from '@lucide/svelte/icons/x';
 import * as Dialog from '#lib/components/ui/dialog/index.js';
 import { Button } from '#lib/components/ui/button/index.js';
 import TaskChip from '#lib/components/chat/TaskChip.svelte';
 import TaskStateMascot from '#lib/components/TaskStateMascot.svelte';
 import { codeRootKey } from '#lib/code/file-location.js';
 import { sourceListNotice } from '#lib/code/source-picker.js';
 import { behindCount, commitSearch, editActionLabel, groupedSources, sourcePresentation, uncommittedSentence, type SourceTask } from '#lib/code/source-presentation.js';
 import { withTask } from '#lib/tasks.js';
 import { projectHref, workerHref } from '#lib/backends.js';
 let { root, source, catalog, loading, problem, refresh, client, projectId, backendId, onpick, onworking, oncleanup, factsSupported = false, canResolve = true, tasks = [], compact = false, open = $bindable(false), details }: {
  compact?: boolean; open?: boolean; details?: Snippet; root: CodeRoot; source?: CodeSource; catalog?: CodeSourcesListResponse; loading: boolean; problem?: string; refresh: () => void;
  client: HarnessClient; projectId: string; backendId: string; onpick: (source: CodeSource, root?: CodeRoot) => void; onworking?: () => void; oncleanup?: () => void;
  factsSupported?: boolean; canResolve?: boolean; tasks?: readonly SourceTask[];
 } = $props();
 let resolving = $state(false);
 let revisionError = $state('');
 let cleanupError = $state('');
 let filter = $state('');
 const groups = $derived(groupedSources(catalog?.sources ?? [], factsSupported, tasks, filter));
 const matchingCount = $derived(groups.reduce((count, group) => count + group.rows.length, 0));
 const revision = $derived(commitSearch(filter, matchingCount, canResolve));
 const notice = $derived(sourceListNotice(catalog, matchingCount, loading, problem));
 const task = $derived(tasks.find(task => task.id === source?.taskId));
 const current = $derived(sourcePresentation(source ?? { root, label: '', group: root.kind === 'revision' ? 'branch' : root.kind === 'project' ? 'project' : root.kind === 'thread' ? 'background' : 'leftover' }, factsSupported, task, root.kind !== 'revision'));
 const title = $derived(current.title || (root.kind === 'revision' ? root.commit.slice(0,12) : root.kind === 'project' ? 'Project folder' : codeRootKey(root).split(':').slice(1).join(':')));
 const diskSource = $derived(source && source.root.kind !== 'revision');
 const lastCommit = $derived(diskSource && source?.commit ? {kind:'revision' as const,commit:source.commit} : undefined);
 const editCount = $derived(diskSource ? source?.uncommitted : undefined);
 const seeEdits = $derived(!!onworking && (!!editCount || (!canResolve && editCount === undefined)));
 function pick(row: CodeSource) { open = false; filter = ''; revisionError = ''; onpick(row); }
 function toggleEdits() {
  if (!lastCommit || !source) return;
  open = false;
  onpick(source, root.kind === 'revision' ? source.root : lastCommit);
 }
 function showEdits() { open = false; onworking?.(); }
 function askCleanup() {
  cleanupError = '';
  try { oncleanup?.(); open = false; } catch { cleanupError = 'Could not save the chat draft. Try again.'; }
 }
 async function resolveRevision(event: SubmitEvent) {
  event.preventDefault(); if (resolving || !revision) return;
  resolving = true; revisionError = '';
  const requested = revision;
  try { const row = await client.resolveCodeSource(projectId, requested); if (open && revision === requested) pick(row); }
  catch (error) { revisionError = error instanceof Error ? error.message : 'Could not open that commit.'; }
  finally { resolving = false; }
 }
 function chosen(row: CodeSource) {
  return source ? source.label === row.label && codeRootKey(source.root) === codeRootKey(row.root) : codeRootKey(row.root) === codeRootKey(root);
 }
 function dateLabel(value?: string) { return value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString([], { dateStyle:'medium', timeStyle:'short' }) : 'Not checked yet'; }
</script>

{#snippet mark(group: CodeSource['group'], mascot: ReturnType<typeof sourcePresentation>['mascot'], identity: string, size = 24)}
 <span class="source-mark"><TaskStateMascot kind={mascot} identity={`source:${identity}`} {size} motionAllowed={mascot === 'working'} decorative>
  {#snippet fallback()}{#if group === 'branch'}<GitBranch size={18}/>{:else if group === 'project'}<Folder size={18}/>{:else if group === 'background'}<Repeat size={18}/>{:else}<Box size={18}/>{/if}{/snippet}
 </TaskStateMascot></span>
{/snippet}
{#snippet stateLine(presentation: ReturnType<typeof sourcePresentation>)}
 <span class="state-line" class:old-warning={presentation.group === 'leftover' && presentation.unlanded}>{presentation.sentence}{#if presentation.dirty}<span class="dirty">{' · '}{presentation.dirty}</span>{/if}{#if presentation.olderCodeHint}<span class="older-code-hint">{presentation.olderCodeHint}</span>{/if}</span>
{/snippet}
{#snippet editLink()}
 {#if seeEdits}<button class="text-action" onclick={showEdits}>{editCount ? editActionLabel(editCount) : 'See uncommitted edits'}</button>{/if}
{/snippet}
{#if !compact}<div class="source-bar">
 <button class="source-trigger" aria-label="Looking at: {title}" aria-expanded={open} onclick={() => { open = true; if (!catalog && !loading) refresh(); }}>
  <small>Looking at</small><span class="trigger-title">{@render mark(current.group,current.mascot,`bar:${source?.taskId ?? title}`,20)}<span class="title-text">{title}</span>{#if source?.taskId}<TaskChip taskId={source.taskId} status={task?.status}/>{/if}<ChevronDown size={14}/></span>
 </button>
 {@render stateLine(current)}
 <div class="bar-actions">{@render editLink()}</div>
</div>{/if}

<Dialog.Root bind:open>
 <Dialog.Content showCloseButton={false} overlayClass="supports-backdrop-filter:backdrop-blur-none bg-black/25" class="flex w-[min(58rem,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none max-h-[min(calc(100dvh-2rem),800px)] max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:w-full max-sm:max-h-[90dvh] max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-t-2xl max-sm:rounded-b-none" onOpenAutoFocus={event => event.preventDefault()}>
  <header class="picker-header"><div><Dialog.Title class="text-base font-medium">Looking at</Dialog.Title><Dialog.Description class="sr-only">Choose where to read files.</Dialog.Description></div><Button size="icon" variant="ghost" aria-label="Close source picker" onclick={() => open = false}><X /></Button></header>
  <div class="picker-scroll">
   <section class="current-card" aria-label="You are looking at">
    <div class="current-location">
     <p class="eyebrow">You are looking at</p>
     <div class="current-title">{@render mark(current.group,current.mascot,`card:${source?.taskId ?? title}`,32)}<h3>{title}</h3>{#if source?.taskId}<TaskChip taskId={source.taskId} status={task?.status}/>{/if}</div>
     {@render stateLine({...current, dirty:undefined})}
     <div class="card-actions">{@render editLink()}{#if source?.taskId}<a class="text-action" href={withTask(new URL(projectHref(backendId, projectId), 'https://example.invalid'), source.taskId)}>Open task</a>{/if}{#if source?.workerId && source.threadId}<a class="text-action" href={workerHref(backendId,projectId,source.workerId,source.threadId === 'main' ? undefined : source.threadId)}>Transcript</a>{/if}</div>
    </div>
    <div class="current-folder">
     {@render details?.()}
     {#if editCount}<div class="edit-switch-row">
      <div><span>Include uncommitted edits</span><small class="dirty">{uncommittedSentence(editCount)}</small></div>
      <button class="edit-switch" role="switch" aria-label="Include uncommitted edits" aria-checked={root.kind !== 'revision'} disabled={!lastCommit} onclick={toggleEdits}><span></span></button>
     </div>{/if}
    </div>
    <details class="current-details"><summary>Details <ChevronDown size={14}/></summary>
     <dl><dt>Commit</dt><dd><code>{root.kind === 'revision' ? root.commit : source?.commit ?? 'Not checked yet'}</code></dd><dt>Compared with main</dt><dd>{dateLabel(source?.readAt)}</dd><dt>Behind main</dt><dd>{behindCount(source)}</dd>{#if source?.workerId}<dt>Worker</dt><dd>{source.workerId}</dd>{/if}</dl>
    </details>
   </section>
   <form class="search-form" onsubmit={resolveRevision}>
    <div class="search-row"><label class="search-field"><Search size={16}/><input aria-label="Search sources" placeholder="Search tasks, branches or a commit" bind:value={filter} oninput={() => revisionError = ''}/>{#if filter}<button type="button" aria-label="Clear source search" onclick={() => { filter = ''; revisionError = ''; }}><X size={16}/></button>{/if}</label>{#if canResolve}<Button type="button" size="sm" variant="outline" onclick={refresh} disabled={loading}>Check again</Button>{/if}</div>
    {#if revision}<Button type="submit" variant="outline" disabled={resolving} class="w-full justify-start overflow-hidden"><GitBranch size={16}/><span class="truncate">{resolving ? 'Opening…' : `Open commit ${revision}`}</span></Button>{/if}
    {#if revisionError}<p class="picker-note dirty" role="alert">{revisionError}</p>{/if}
   </form>
   {#if notice && !(revision && !loading && !problem)}<p class="picker-note" role={notice.role}>{notice.message}</p>{/if}
   {#if catalog?.truncated}<p class="picker-note">Some sources could not be checked in time. Use Check again.</p>{/if}
   {#if filter.trim() && matchingCount > 0}<p class="picker-note">{matchingCount} match{matchingCount === 1 ? '' : 'es'}. Old workspaces are searched too.</p>{/if}
   {#snippet sourceRows(rows: typeof groups[number]['rows'])}
    {#each rows as entry (entry.row.label + codeRootKey(entry.row.root))}
     {@const row = entry.row}
     <button class="source-row" class:chosen={chosen(row)} aria-pressed={chosen(row)} onclick={() => pick(row)}>
      {@render mark(entry.group,entry.mascot,row.taskId ?? row.label)}
      <span class="source-name"><span class="row-title"><span>{entry.title}</span>{#if row.taskId}<TaskChip taskId={row.taskId} status={entry.task?.status}/>{/if}</span>{@render stateLine(entry)}</span>
      {#if chosen(row)}<Check class="selected-check" size={18}/>{/if}
     </button>
    {/each}
   {/snippet}
   {#snippet sectionRows(group: typeof groups[number])}
    {#if group.rows.length}<section aria-label={group.label}><h3 class="group-label">{group.label}{#if group.key !== 'project'}{' '}<span>{group.rows.length}</span>{/if}</h3>{@render sourceRows(group.rows)}</section>{/if}
   {/snippet}
   <div class="source-columns"><div>{@render sectionRows(groups[0]!)}{@render sectionRows(groups[1]!)}</div><div>{@render sectionRows(groups[2]!)}{@render sectionRows(groups[3]!)}</div></div>
   {#each groups.slice(4) as group (group.key)}
    {#if group.rows.length}
     {@const unlanded = group.rows.filter(row => row.unlanded).length}
     {@const dirty = group.rows.filter(row => row.dirty).length}
     <details class="source-fold" open={!!filter.trim()}>
      <summary><span><span class="group-label">{group.label} <span>{group.rows.length}</span></span>{#if group.key === 'leftover'}<small>Finished or without a task{#if unlanded}{' · '}<span class="dirty">{unlanded} {unlanded === 1 ? 'holds' : 'hold'} work that never landed</span>{/if}{#if dirty}{' · '}<span class="dirty">{dirty} with uncommitted edits</span>{/if}</small>{/if}</span><ChevronRight size={18}/></summary>
      {@render sourceRows(group.rows)}
      {#if group.key === 'leftover' && oncleanup}<div class="cleanup"><p>Keep anything that never landed or has uncommitted edits. The coordinator can check which copies are safe to remove.</p><Button variant="outline" size="sm" onclick={askCleanup}>Ask the coordinator to clean up</Button>{#if cleanupError}<p role="alert" class="dirty">{cleanupError}</p>{/if}</div>{/if}
     </details>
    {/if}
   {/each}
   {#if !canResolve}<p class="picker-note">This backend is older. Update it to see checked facts and branches.</p>{/if}
  </div>
 </Dialog.Content>
</Dialog.Root>

<style>
 .source-bar { display:flex; align-items:center; gap:8px 16px; padding:8px 12px; border-bottom:1px solid var(--chat-border); background:var(--chat-surface); font-size:13px; flex-wrap:wrap; }
 .source-trigger { display:grid; text-align:left; gap:2px; padding:5px 10px; border:1px solid var(--chat-border); border-radius:8px; background:var(--chat-bg); min-width:0; max-width:100%; }
 .trigger-title { display:flex; align-items:center; gap:7px; min-width:0; font-weight:500; }
 .title-text { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; } .trigger-title :global(svg) { flex:none; }
 small,.state-line { color:var(--chat-fg-muted); font-size:12px; font-weight:400; line-height:1.35; overflow-wrap:anywhere; }
 .bar-actions { margin-inline-start:auto; } .text-action { color:var(--accent-2); text-decoration:underline; text-underline-offset:2px; font-size:12px; font-weight:500; }
 .picker-header { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:8px 16px 4px; flex:none; }
 .picker-scroll { overflow:auto; overscroll-behavior:contain; min-height:0; min-width:0; padding:0 16px 16px; }
 .current-card { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:10px 24px; padding:14px; border:1px solid var(--chat-border); border-radius:12px; background:var(--chat-surface-2); }
 .current-location,.current-folder { min-width:0; display:flex; flex-direction:column; gap:6px; align-items:flex-start; }
 .eyebrow { font-size:12px; color:var(--chat-fg-muted); font-weight:500; }
 .current-title { display:flex; flex-wrap:wrap; align-items:center; gap:7px; min-width:0; } .current-title h3 { font-size:16px; font-weight:500; overflow-wrap:anywhere; }
 .card-actions { display:flex; flex-wrap:wrap; align-items:center; gap:4px 12px; margin-top:2px; }
 .edit-switch-row { width:100%; display:flex; align-items:center; justify-content:space-between; gap:10px; border-top:1px solid var(--chat-border); padding-top:8px; font-size:13px; }
 .edit-switch-row small { display:block; margin-top:3px; }
 .edit-switch { min-width:44px; min-height:28px; display:flex; align-items:center; padding:3px; border-radius:999px; background:var(--chat-border); border:1px solid var(--chat-border); flex:none; }
 .edit-switch > span { width:20px; height:20px; border-radius:50%; background:var(--chat-bg); box-shadow:0 1px 3px #0003; transition:transform .15s; }
 .edit-switch[aria-checked=true] { background:var(--accent-2); } .edit-switch[aria-checked=true] > span { transform:translateX(16px); } .edit-switch:disabled { opacity:.55; }
 .current-details { grid-column:1/-1; border-top:1px solid var(--chat-border); padding-top:6px; }
 summary { display:flex; align-items:center; justify-content:space-between; gap:8px; cursor:pointer; list-style:none; } summary::-webkit-details-marker{display:none} summary :global(svg) { flex:none; color:var(--chat-fg-muted); }
 .current-details summary { justify-content:flex-start; font-size:12px; color:var(--chat-fg-muted); padding:4px 0; } .current-details[open] summary :global(svg) { transform:rotate(180deg); }
 dl { display:grid; grid-template-columns:max-content minmax(0,1fr); gap:6px 12px; margin-top:8px; font-size:12px; } dt { color:var(--chat-fg-muted); } dd { overflow-wrap:anywhere; }
 .search-form { display:grid; gap:6px; margin:12px 0 8px; }
 .search-row { display:flex; gap:8px; align-items:center; }
 .search-field { display:flex; align-items:center; gap:8px; border:1px solid var(--chat-border); border-radius:8px; padding:0 10px; background:var(--chat-bg); min-width:0; flex:1; color:var(--chat-fg-muted); } .search-field:focus-within { outline:2px solid var(--accent-2); outline-offset:1px; }
 .search-field input { min-width:0; flex:1; padding:9px 0; font-size:13px; outline:none; color:var(--chat-fg); }
 .search-field button { display:grid; place-items:center; min-width:26px; min-height:30px; }
 .source-columns { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:20px; }
 .group-label { color:var(--chat-fg-muted); font-size:12px; font-weight:500; line-height:1.4; padding:9px 8px 3px; display:block; } .group-label > span { margin-inline-start:4px; color:var(--chat-fg-muted); font-variant-numeric:tabular-nums; }
 .source-row { display:flex; width:100%; text-align:left; align-items:center; gap:9px; padding:9px 8px; border-radius:8px; border:1px solid transparent; }
 .source-row:hover,.source-row:focus-visible,.source-row.chosen { background:var(--chat-surface-2); border-color:var(--chat-border); }
 .source-mark { color:var(--chat-fg-muted); flex:none; display:grid; place-items:center; min-width:24px; }
 .source-name { flex:1; min-width:0; display:grid; gap:3px; } .row-title { display:flex; align-items:center; flex-wrap:wrap; gap:5px 7px; font-size:14px; font-weight:500; color:var(--chat-fg); overflow-wrap:anywhere; }
 .row-title > span:first-child { min-width:0; } .source-row :global(.selected-check) { color:var(--accent-2); flex:none; }
 .older-code-hint { display:block; color:var(--chat-warning); margin-top:2px; }
 .dirty,.old-warning { color:var(--chat-warning); }
 .source-fold { border-top:1px solid var(--chat-border); margin-top:8px; padding-top:2px; } .source-fold summary { padding:9px 8px; min-height:44px; }
 .source-fold summary .group-label { padding:0; } .source-fold summary small { display:block; margin-top:3px; } .source-fold[open] summary :global(svg) { transform:rotate(90deg); }
 .cleanup { display:grid; gap:8px; justify-items:start; padding:10px 8px; color:var(--chat-fg-muted); font-size:12px; }
 .picker-note { padding:6px 8px; font-size:12px; color:var(--chat-fg-muted); overflow-wrap:anywhere; } .picker-note[role=alert] { color:var(--chat-warning); }
 @media(max-width:700px) { .source-columns,.current-card { grid-template-columns:minmax(0,1fr); gap:4px; } .current-card { padding:12px; gap:10px; } }
 @media(max-width:640px) { .picker-header { padding:4px 12px; } .picker-header :global(button) { min-width:44px; min-height:44px; } .picker-scroll { padding:0 12px 16px; } .card-actions { gap:4px 12px; } .text-action { min-height:38px; display:inline-flex; align-items:center; } .edit-switch { min-height:32px; min-width:48px; } .edit-switch[aria-checked=true] > span { transform:translateX(20px); } .search-row :global(button), .search-field input { min-height:44px; } .source-row { min-height:56px; } .current-details summary { min-height:36px; } }
</style>
