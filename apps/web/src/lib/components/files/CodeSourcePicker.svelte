<script lang="ts">
 import type { Snippet } from 'svelte';
 import type { CodeRoot, CodeSource, CodeSourcesListResponse } from '@kemiri/protocol';
 import type { HarnessClient } from '@kemiri/client';
 import ChevronDown from '@lucide/svelte/icons/chevron-down';
 import GitBranch from '@lucide/svelte/icons/git-branch';
 import Box from '@lucide/svelte/icons/box';
 import Folder from '@lucide/svelte/icons/folder';
 import X from '@lucide/svelte/icons/x';
 import * as Dialog from '#lib/components/ui/dialog/index.js';
 import { Button } from '#lib/components/ui/button/index.js';
 import { codeRootKey } from '#lib/code/file-location.js';
 import { filterCodeSources, sourceListNotice } from '#lib/code/source-picker.js';
 import { roomyDialogClass } from '#lib/dialog-layout.js';
 import { withTask } from '#lib/tasks.js';
 import { projectHref, workerHref } from '#lib/backends.js';
 let { root, source, catalog, loading, problem, refresh, client, projectId, backendId, onpick, onworking, compact = false, open = $bindable(false), details }: {
  compact?: boolean; open?: boolean; details?: Snippet; root: CodeRoot; source?: CodeSource; catalog?: CodeSourcesListResponse; loading: boolean; problem?: string; refresh: () => void;
  client: HarnessClient; projectId: string; backendId: string; onpick: (source: CodeSource, root?: CodeRoot) => void; onworking?: () => void;
 } = $props();
 let revision = $state('');
 let resolving = $state(false);
 let revisionError = $state('');
 let filter = $state('');
 const filteredSources = $derived(filterCodeSources(catalog?.sources ?? [], filter));
 const selectedInList = $derived(filteredSources.some(row => source ? source.label === row.label && codeRootKey(source.root) === codeRootKey(row.root) : codeRootKey(row.root) === codeRootKey(root)));
 const notice = $derived(sourceListNotice(catalog, filteredSources.length, loading, problem));
 const groups = [['project','Project'],['working','Working now'],['finished','Finished, not on main'],['background','Background jobs'],['branch','Branches and bookmarks'],['leftover','Left over']] as const;
 const title = $derived(source?.label ?? (root.kind === 'revision' ? root.commit.slice(0,12) : root.kind === 'project' ? 'Project folder' : codeRootKey(root).split(':').slice(1).join(':')));
 const diskSource = $derived(source && source.root.kind !== 'revision');
 const lastCommit = $derived(diskSource && source?.commit ? {kind:'revision' as const,commit:source.commit} : undefined);
 function distance(row: CodeSource) { return row.ahead === undefined || row.behind === undefined ? 'Distance unavailable' : row.ahead === 0 && row.behind === 0 ? 'Up to date' : `+${row.ahead} · ${row.behind} behind`; }
 function dirty(row: CodeSource) { return row.uncommitted === undefined ? 'Uncommitted count unavailable' : row.uncommitted === 0 ? 'Clean' : `${row.uncommitted} uncommitted`; }
 function pick(row: CodeSource) { open = false; filter = ''; onpick(row); }
 async function resolveRevision(event: SubmitEvent) {
  event.preventDefault(); if (resolving || !revision.trim()) return;
  resolving = true; revisionError = '';
  try { const row = await client.resolveCodeSource(projectId, revision.trim()); revision = ''; pick(row); }
  catch (error) { revisionError = error instanceof Error ? error.message : 'Could not open that revision.'; }
  finally { resolving = false; }
 }
</script>

{#snippet sourceFacts()}
 {#if !compact}<button class="source-trigger" aria-label="Looking at: {title}" aria-expanded={open} onclick={() => { open = true; if (!catalog && !loading) refresh(); }}>
  <small>Looking at</small><span>{#if root.kind === 'revision'}<GitBranch size={15} />{:else if root.kind === 'project'}<Folder size={15} />{:else}<Box size={15} />{/if}<b>{source?.taskId ? `${source.taskId} · ` : ''}{title}</b><ChevronDown size={14} /></span>
 </button>{/if}
 {#if source}<div class="facts"><span>{distance(source)}</span>{#if diskSource}<span>{dirty(source)}{#if source.readAt} · read {new Date(source.readAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}{/if}</span>{/if}</div>{/if}
 <div class="actions">
  {#if onworking && root.kind !== 'revision'}<button title="View uncommitted changes in this checkout" onclick={() => { open = false; onworking?.(); }}>{compact ? 'Uncommitted changes' : 'Changes here'}</button>{/if}
  {#if source?.taskId}<a href={withTask(new URL(projectHref(backendId, projectId), 'https://example.invalid'), source.taskId)}>Open task</a>{/if}
  {#if source?.workerId && source.threadId}<a href={workerHref(backendId,projectId,source.workerId,source.threadId)}>Transcript</a>{/if}
 </div>
 {#if lastCommit && source}<div class="disk-toggle" role="group" aria-label="Workspace version"><button aria-pressed={root.kind !== 'revision'} onclick={() => { open = false; onpick(source!,source!.root); }}>On disk now</button><button aria-pressed={root.kind === 'revision'} onclick={() => { open = false; onpick(source!,lastCommit); }}>Last commit</button></div>{/if}
{/snippet}
{#if !compact}<div class="source-bar">{@render sourceFacts()}</div>{/if}

<Dialog.Root bind:open>
 <Dialog.Content showCloseButton={false} overlayClass="supports-backdrop-filter:backdrop-blur-none bg-black/25" class={`${roomyDialogClass({ wide: true })} source-picker-content max-h-[min(calc(100dvh-2rem),680px)] max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:w-full max-sm:max-h-[87dvh] max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-t-2xl max-sm:rounded-b-none`} onOpenAutoFocus={compact ? undefined : event => event.preventDefault()}>
  <header class="picker-header" class:compact><div><Dialog.Title>Looking at</Dialog.Title><Dialog.Description>Choose a checkout or read a fixed revision.</Dialog.Description></div><Button size="icon" variant="ghost" aria-label="Close source picker" onclick={() => open = false}><X /></Button></header>
  {#if compact}<div class="compact-details">{@render details?.()}</div>{/if}
  <div class="filter-row"><input aria-label="Filter sources" placeholder="Filter workspaces and branches…" bind:value={filter} /><Button size="sm" variant="outline" onclick={refresh} disabled={loading}>Refresh</Button></div>
  <div class="source-list">
   {#if notice}<p class="picker-note" role={notice.role}>{notice.message}</p>{/if}
   {#if compact && !selectedInList}<div class="selected-source"><strong>{title}</strong>{@render sourceFacts()}</div>{/if}
   {#if catalog?.truncated}<p class="picker-note">Some source facts could not be read in time. Refresh to try again.</p>{/if}
   {#each groups as [group, label]}
    {@const rows = filteredSources.filter(row => row.group === group)}
    {#if rows.length}
     {#snippet sourceRows()}
      {#each rows as row (row.label + codeRootKey(row.root))}
       {@const chosen = source ? source.label === row.label && codeRootKey(source.root) === codeRootKey(row.root) : codeRootKey(row.root) === codeRootKey(root)}
       <button class="source-row" class:chosen aria-pressed={compact ? chosen : undefined} onclick={() => pick(row)}>
        <span class="source-icon">{#if row.group === 'branch'}<GitBranch size={17}/>{:else if row.group === 'project'}<Folder size={17}/>{:else}<Box size={17}/>{/if}</span>
        <span class="source-name"><strong>{#if row.taskId}<span class="task-badge">{row.taskId}</span>{/if}{row.label}</strong><small>{#if row.workerId}worker {row.workerId}{row.step ? ` · ${row.step}` : ''}{:else if row.group === 'project'}Coordinator checkout{:else if row.group === 'background'}Job checkout{:else}{row.commit?.slice(0,12)}{/if}</small></span>
        <span class="row-facts"><span>{distance(row)}</span>{#if row.root.kind !== 'revision'}<small class:dirty={!!row.uncommitted}>{dirty(row)}</small>{/if}</span>
       </button>
       {#if compact && chosen}<div class="selected-source">{@render sourceFacts()}</div>{/if}
      {/each}
     {/snippet}
     {#if group === 'leftover'}<details open={!!filter}><summary>{label} · {rows.length} workspace{rows.length === 1 ? '' : 's'}</summary>{@render sourceRows()}</details>
     {:else}<section aria-label={label}><h3>{label}{#if group !== 'project' && group !== 'branch'} <span aria-label={`${rows.length} sources`}>{rows.length}</span>{/if}</h3>{@render sourceRows()}</section>{/if}
    {/if}
   {/each}
  </div>
  <form class="revision-form" onsubmit={resolveRevision}><label for="revision-input">Open a revision</label><div><input id="revision-input" placeholder="Commit hash or change ID…" bind:value={revision} /><Button type="submit" disabled={resolving || !revision.trim()} size="sm">{resolving ? 'Opening…' : 'Open'}</Button></div>{#if revisionError}<p role="alert">{revisionError}</p>{/if}</form>
 </Dialog.Content>
</Dialog.Root>

<style>
 .picker-header.compact :global(button) { min-width:44px; min-height:44px; }
 .compact-details { flex:none; max-height:28dvh; overflow:auto; padding:6px 16px; border-bottom:1px solid var(--chat-border); }
 .selected-source { display:grid; gap:8px; padding:6px 10px 10px; border-bottom:1px solid var(--chat-border); }
 .selected-source .actions { margin:0; flex-wrap:wrap; }
 .selected-source .disk-toggle { width:fit-content; }
 .source-bar { display:flex; align-items:center; gap:8px 16px; padding:8px 12px; border-bottom:1px solid var(--chat-border); background:var(--chat-surface); flex-wrap:wrap; font-size:12px; }
 .source-trigger { display:grid; grid-template-columns:minmax(0,1fr); text-align:left; gap:2px; padding:5px 10px; border:1px solid var(--chat-border); border-radius:8px; background:var(--chat-bg); min-width:0; max-width:100%; }
 .source-trigger span { display:flex; align-items:center; gap:7px; min-width:0; } .source-trigger b { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; } .source-trigger :global(svg) { flex:none; }
 small,.facts,.row-facts { color:var(--chat-fg-muted); font-size:11px; }
 .facts { display:flex; gap:12px; flex-wrap:wrap; } .actions { display:flex; gap:10px; margin-inline-start:auto; }
 .actions > * { color:var(--chat-fg-muted); text-decoration:underline; }
 .disk-toggle { display:flex; border:1px solid var(--chat-border); padding:2px; border-radius:7px; background:var(--chat-surface-2); }
 .disk-toggle button { padding:5px 8px; border-radius:5px; } .disk-toggle [aria-pressed=true] { background:var(--chat-bg); font-weight:700; }
 .picker-header { display:flex; justify-content:space-between; gap:12px; padding:12px 16px 8px; flex:none; } .filter-row { display:flex; gap:8px; padding:4px 16px 10px; flex:none; }
 input { min-width:0; flex:1; border:1px solid var(--chat-border); border-radius:7px; padding:7px 10px; background:var(--chat-bg); font-size:13px; }
 .source-list { overflow:auto; overscroll-behavior:contain; min-height:0; min-width:0; padding:0 12px 8px; flex:1; }
 h3, summary { color:var(--chat-fg-muted); font-size:12px; font-weight:650; padding:10px 8px 4px; } h3 span { margin-inline-start:5px; }
 .source-row { display:flex; width:100%; text-align:left; align-items:center; gap:10px; padding:9px 8px; border-radius:7px; border:1px solid transparent; }
 .source-row:hover,.source-row.chosen { background:var(--chat-surface-2); border-color:var(--chat-border); } .source-icon { color:var(--chat-fg-muted); flex:none; }
 .source-name { flex:1; min-width:0; display:grid; gap:3px; } .source-name strong { font-size:13px; overflow-wrap:anywhere; } .source-name small { overflow-wrap:anywhere; }
 .task-badge { border-radius:4px; padding:2px 4px; background:var(--chat-surface); color:var(--chat-fg-muted); margin-inline-end:6px; }
 .row-facts { display:grid; text-align:right; gap:3px; max-width:40%; } .dirty { color:var(--chat-warning); }
 .revision-form { border-top:1px solid var(--chat-border); display:grid; gap:6px; padding:12px 16px 16px; font-size:12px; flex:none; } .revision-form label { font-weight:650; } .revision-form div { display:flex; gap:8px; } .revision-form p { color:var(--chat-warning); overflow-wrap:anywhere; }
 .picker-note { padding:12px 10px; font-size:13px; color:var(--chat-fg-muted); overflow-wrap:anywhere; }
 .picker-note[role=alert] { color:var(--chat-warning); }
 @media(max-width:640px) { .source-bar { gap:6px 10px; } .source-trigger { flex:1; min-height:44px; } .facts { order:2; width:100%; } .actions { margin:0; } .disk-toggle { order:3; } .disk-toggle button,.actions>* { min-height:44px; display:grid; place-items:center; } .source-row { min-height:60px; } }
</style>
