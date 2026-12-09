<script lang="ts">
 import CodeTabs from '../files/CodeTabs.svelte';
 import { MediaQuery } from 'svelte/reactivity';
 import { useCodeTabNavigation } from '#lib/code/code-tab-navigation.svelte.js';
 import type { HarnessClient } from '@kemiri/client';
 import type { BoardTask } from '@kemiri/protocol';
 import type { ProjectBoard } from '#lib/board.svelte.js';
 import { Button } from '#lib/components/ui/button/index.js';
 import { captureQuickOpen } from '#lib/code/quick-open.js';
 import { focusCodeView } from '#lib/code/code-chat.js';
 import XIcon from '@lucide/svelte/icons/x';
 import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
 import GitCompareArrowsIcon from '@lucide/svelte/icons/git-compare-arrows';
 import { reviewStateLabel } from '#lib/code/task-code-review.js';
 let {railOnly=false,client,projectId,projectName,board,onclose,onfiles,onquickopen,onworking,ontask}:{railOnly?:boolean;client:HarnessClient;projectId:string;projectName:string;board?:ProjectBoard;onclose:()=>void;onfiles?:()=>void;onquickopen?:()=>void;onworking?:()=>void;ontask:(id:string)=>void}=$props();
 const phone=new MediaQuery('(max-width:640px)');const tabs=useCodeTabNavigation();
 let ids=$state.raw<string[]>();let problem=$state('');let revision=$state(0);
 $effect(()=>{revision;let stale=false;problem='';void client.listChangedTasks(projectId).then(taskIds=>{if(!stale)ids=taskIds;},error=>{if(!stale)problem=error instanceof Error?error.message:'Could not read tasks.';});return()=>{stale=true;};});
 const entries=$derived.by(()=>{
  const tasks=board?.tasks??[];const attributed=new Set(ids??[]);const byId=new Map(tasks.map(task=>[task.id,task]));
  const groups=new Map<string,{task:BoardTask;parts:{id:string;title:string;codeReview?:BoardTask['codeReview']}[]}>();
  for(const task of tasks){
   if(!attributed.has(task.id))continue;
   let root=task;const seen=new Set<string>();while(root.parent&&byId.has(root.parent)&&!seen.has(root.id)){seen.add(root.id);root=byId.get(root.parent)!;}
   const group=groups.get(root.id)??{task:root,parts:[]};if(task.id!==root.id)group.parts.push(task);groups.set(root.id,group);
  }
  // A root digest also knows parts that settled and were archived.
  for(const root of tasks.filter(task=>!task.parent&&task.partsDigest?.parts.some(part=>attributed.has(part.id)))){
   const group=groups.get(root.id)??{task:root,parts:[]};for(const part of root.partsDigest!.parts)if(attributed.has(part.id)&&!group.parts.some(row=>row.id===part.id))group.parts.push(part);groups.set(root.id,group);
  }
  return [...groups.values()].sort((a,b)=>Number(b.task.status==='review'&&!b.task.codeReview)-Number(a.task.status==='review'&&!a.task.codeReview)||b.task.updatedAt.localeCompare(a.task.updatedAt));
 });
 const needsReview=$derived(entries.filter(entry=>entry.task.status==='review'&&!entry.task.codeReview));
 const others=$derived(entries.filter(entry=>!needsReview.includes(entry)));
</script>
{#snippet taskRows(rows:typeof entries)}
 {#each rows as entry (entry.task.id)}<article class="task-row"><button class="task-link" onclick={()=>ontask(entry.task.id)}><span class="task-id-chip">{entry.task.id}</span><span class="task-title"><b>{entry.task.title}</b><small>{entry.parts.length?`${entry.parts.length} ${entry.parts.length===1?'part':'parts'} with changes · `:''}{reviewStateLabel(entry.task.codeReview)}</small></span><ChevronRightIcon size={16}/></button>
  {#each entry.parts as part (part.id)}<button class="part-link" onclick={()=>ontask(part.id)}><span class="text-(--chat-fg-muted) text-xs">{part.id}</span><span>{part.title}</span><small>{reviewStateLabel(part.codeReview)}</small><ChevronRightIcon size={14}/></button>{/each}</article>{/each}
{/snippet}
<!-- svelte-ignore a11y_no_noninteractive_element_interactions (keyboard shortcuts are scoped to code) -->
<section aria-label="Choose changes" data-changes-start use:focusCodeView use:captureQuickOpen={railOnly?undefined:()=>onquickopen?.()} onkeydown={event => { if(event.key==='Escape'&&!event.defaultPrevented){event.preventDefault();onclose();} }} class="flex h-full min-h-0 w-full flex-col overflow-hidden bg-(--chat-bg)">
 {#if !railOnly}<header class="start-header"><Button size="icon" variant="ghost" aria-label="Close changes" onclick={onclose}><XIcon/></Button><nav aria-label="Code view">{#if onfiles}<button onclick={onfiles}>Files</button>{/if}<span aria-current="page">Changes</span></nav><h2 class="text-sm font-semibold truncate">{projectName}</h2><Button size="sm" variant="ghost" onclick={()=>revision++}>Refresh</Button>{#if phone.current&&tabs}<CodeTabs compact/>{/if}</header>{#if !phone.current&&tabs}<CodeTabs/>{/if}{/if}
 <p class="sr-only">Choose a task with attributed code changes.</p>
 <main class="start-main" class:rail-only={railOnly}><div class="heading"><div><h1>Task changes</h1><p>Review changes by task and keep the verdict with the code.</p></div>{#if onworking}<Button variant="outline" size="sm" onclick={onworking}><GitCompareArrowsIcon size={15}/>Uncommitted changes</Button>{/if}</div>
 {#if problem}<p role="alert" class="message">{problem}</p>{:else if !ids||!board?.loaded}<p role="status" class="message">Reading tasks with changes…</p>{:else if !entries.length}<p role="status" class="message">No committed changes have been attributed to tasks yet.</p>{:else}
  {#if needsReview.length}<h2>Waiting for review</h2><div class="task-list">{@render taskRows(needsReview)}</div>{/if}
  {#if others.length}<h2>{needsReview.length?'Other tasks with changes':'Tasks with changes'}</h2><div class="task-list">{@render taskRows(others)}</div>{/if}
 {/if}</main>
</section>
<style>
 .start-header{display:flex;align-items:center;gap:8px;flex:none;padding:max(6px,env(safe-area-inset-top)) 12px 7px;border-bottom:1px solid var(--chat-border);background:var(--chat-surface)}
 .start-header nav{display:flex;align-items:center;gap:4px;padding:2px;border:1px solid var(--chat-border);background:var(--chat-surface-2);border-radius:8px}
 .start-header nav button,.start-header nav span{font-size:12px;font-weight:600;padding:5px 9px}
 .start-header nav span{background:var(--chat-bg);border-radius:6px}
 .start-header :global([data-slot='dialog-title']){flex:1;min-width:0}
 .start-main.rail-only{padding:8px}.start-main.rail-only .heading h1{font-size:14px}.start-main.rail-only .heading p{display:none}
 .start-main{height:100%;overflow:auto;width:100%;max-width:56rem;margin:0 auto;padding:24px 16px 40px}
 .heading{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:24px}
 .heading h1{font-size:22px;font-weight:650}
 .heading p,.message{color:var(--chat-fg-muted);font-size:13px;margin-top:5px}
 h2{font-size:13px;font-weight:650;color:var(--chat-fg-muted);margin:18px 0 8px}
 .task-list{border:1px solid var(--chat-border);border-radius:10px;background:var(--chat-surface);overflow:hidden}
 .task-row+ .task-row{border-top:1px solid var(--chat-border)}
 .task-link,.part-link{width:100%;display:flex;align-items:center;gap:10px;text-align:left;padding:11px 13px}
 .task-link:hover,.part-link:hover{background:var(--chat-surface-2)}
 .task-title{flex:1;min-width:0}
 .task-title b,.task-title small{display:block}
 .task-title b{font-size:14px}
 .task-title small,.part-link small{color:var(--chat-fg-muted);font-size:11px}
 .part-link{padding:8px 13px 8px 30px;min-height:40px}
 .part-link span:nth-child(2){flex:1;min-width:0;font-size:13px}
 .part-link small{text-align:right}
 .message{padding:16px;border:1px solid var(--chat-border);border-radius:9px}
 @media(max-width:640px ){
  .start-header{padding:4px 8px;gap:5px}
 .start-header :global(button){min-height:40px}
 .start-main{padding:20px 12px 40px}
 .heading h1{font-size:20px}
 .task-link,.part-link{min-height:48px}}
</style>
