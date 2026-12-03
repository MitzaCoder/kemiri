<script lang="ts">
 import { onDestroy, untrack } from 'svelte';
 import { MediaQuery } from 'svelte/reactivity';
 import type { HarnessClient } from '@kemiri/client';
 import type { BoardFeedback, BoardTimelineEntry, TaskChangeSetEntry, TaskCodeReviewScope } from '@kemiri/protocol';
 import type { ProjectBoard } from '#lib/board.svelte.js';
 import { TaskReviewSession } from '#lib/code/task-review-session.svelte.js';
 import { changeFileDisplay, changeReadProblem, type ChangeFile, type ChangeList } from '#lib/code/project-changes.js';
 import { changeStateLabel, comparisonsSinceReview, groupReviewFiles, isFileViewed, reviewFileRows, reviewedVersions, reviewRuns, reviewStateLabel, reviewTargetId, reviewVerdictLabel, sentCommentsForFile, type ReviewComparison, type TaskReviewFile } from '#lib/code/task-code-review.js';
 import type { LineReviewTarget } from '#lib/code/line-review-editor.js';
 import { loadCodeComparison } from '#lib/code/load-viewer.js';
 import { formatTime } from '#lib/time-format.js';
 import { Button } from '#lib/components/ui/button/index.js';
 import * as Dialog from '#lib/components/ui/dialog/index.js';
 import XIcon from '@lucide/svelte/icons/x';
 import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
 import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
 import HistoryIcon from '@lucide/svelte/icons/history';
 import ListIcon from '@lucide/svelte/icons/list';
 import PhoneCodeHeader from '../files/PhoneCodeHeader.svelte';
 import PhoneCodeSheet from '../files/PhoneCodeSheet.svelte';
 import type { CodeViewAction } from '#lib/code/phone-code-actions.js';
 import { parentFolder } from '#lib/code/files-view.js';
 import TaskReviewTray from './TaskReviewTray.svelte';
 import SavedLineComment from '../review/SavedLineComment.svelte';

 let { backendId, client, projectId, scope, board, onclose, onfiles, onstart, onselecttask }: {
  backendId:string; client:HarnessClient; projectId:string; scope:TaskCodeReviewScope; board?:ProjectBoard;
  onclose:()=>void; onfiles?:()=>void; onstart:()=>void; onselecttask:(taskId:string)=>void;
 } = $props();
 const taskId = untrack(() => reviewTargetId(scope));
 const source = {kind:'task' as const,taskId};
 const review = untrack(() => new TaskReviewSession(scope,backendId,projectId,client));
 const wide = new MediaQuery('(min-width: 761px)');
 const phone = new MediaQuery('(max-width: 640px)');
 let detailsOpen = $state(false);
 let searchOpen = $state(false);
 let fileQuery = $state('');
 let phoneActions = $state<CodeViewAction[]>([]);
 

 const spacious = new MediaQuery('(min-width: 1100px)');
 const task = $derived(board?.task(taskId));
 const root = $derived(board?.task(scope.taskId));
 const parts = $derived(root?.partsDigest?.parts ?? []);
 const title = $derived(task?.title ?? (scope.kind === 'part' ? parts.find(part=>part.id===taskId)?.title : root?.title) ?? `Task ${taskId}`);
 let listing = $state.raw<ChangeList>();
 let listProblem = $state('');
 let fileProblem = $state('');
 let file = $state.raw<ChangeFile>();
 let revision = $state(0);
 let mode = $state<'all'|'since'|'compare'>('all');
 let comparison = $state.raw<ReviewComparison>();
 let comparedRows = $state.raw<TaskReviewFile[]>();
 let comparisonProblems = $state<string[]>([]);
 let comparisonsTruncated = $state(false);
 let selectionKey = $state<string>();
 let wantedPath = $state<string>();
 let split = $state(false);
 let showTimeline = $state<boolean>();
 let fileListOpen = $state(false);
 let boardTimeline = $state.raw<BoardTimelineEntry[]>([]);
 let closeButton = $state<HTMLButtonElement|null>(null);
 let opener: HTMLElement|undefined;
 const timelineOpen = $derived(showTimeline ?? spacious.current);
 const changes = $derived(listing?.changes ?? []);
 const allRows = $derived(reviewFileRows(listing?.files ?? [],taskId));
 const rows = $derived(mode === 'all' ? allRows : comparedRows ?? []);
 const selected = $derived(rows.find(row=>row.key===selectionKey) ?? rows.find(row=>row.file.path===wantedPath) ?? rows.find(row=>!row.file.binary) ?? rows[0]);
 const selectedIndex = $derived(selected ? rows.indexOf(selected) : -1);
 const groups = $derived(groupReviewFiles(rows, parts));
 const viewedCount = $derived(rows.filter(row => isFileViewed(row,review.viewed)).length);
 const display = $derived(file ? changeFileDisplay(file) : undefined);
 const headerActions = $derived<CodeViewAction[]>([
  ...(display?.kind === 'compare' ? phoneActions : []),
  {label:'Review comments',disabled:!review.loaded,run:()=>{review.openTray();showTimeline=false;}},
  ...(onfiles ? [{label:'Files',run:()=>void leave(onfiles!)}] : []),
  {label:'All tasks',run:()=>void leave(onstart)},
  {label:'Refresh',run:()=>revision++},
 ]);
 const previousReview = $derived(review.latestReview?.codeReview);
 const newer = $derived(previousReview ? comparisonsSinceReview(changes,previousReview.versions) : []);
 const inactiveSinceReview = $derived(previousReview?.versions.filter(version => !changes.some(change => change.key === version.changeKey && change.selectedHash)).length ?? 0);
 const currentVersions = $derived(reviewedVersions(changes));
 const runs = $derived(reviewRuns(changes));
 const stateCounts = $derived(Object.fromEntries(Object.keys(changeStateLabel).map(state=>[state,changes.filter(change=>change.state===state).length])));
 const summaryVerdict = $derived(task?.codeReview ?? (scope.kind==='part' ? parts.find(part=>part.id===taskId)?.codeReview : undefined));
 const lineReview = $derived.by((): LineReviewTarget|undefined => {
  if(!selected || !file || display?.kind!=='compare' || !review.loaded) return;
  return {session:review,source:review.source,path:selected.file.path,previousPath:selected.file.previousPath,
   disabledSides:[...(file.before?[]:['before'] as const),...(file.after?[]:['after'] as const)],sideHashes:{before:file.before?.hash,after:file.after?.hash}};
 });
 let relatedReviews = $state.raw<import('@kemiri/protocol').BoardFeedback[]>([]);
 $effect(()=>{
  const ids = scope.kind==='task' ? selected?.file.partIds ?? [] : [];
  const key = ids.map(id=>`${id}:${board?.task(id)?.timelineRevision??0}`).join(',');
  key; revision;
  let stale=false; relatedReviews=[];
  if(ids.length) void Promise.allSettled(ids.map(partId=>client.getCodeReview(projectId,{kind:'part',taskId:scope.taskId,partId}))).then(results=>{
   if(!stale) relatedReviews=results.flatMap(result=>result.status==='fulfilled'?result.value.reviews:[]);
  });
  return ()=>{stale=true;};
 });
 $effect(()=>{
  const row=selected, value=file, feedback=[...review.reviews,...relatedReviews];
  review.sentComments=row && value ? sentCommentsForFile(feedback,review.source,row,value) : [];
 });
 $effect(()=>{ review.persist(); });
 $effect(()=>{
  const liveRevision=task?.timelineRevision; liveRevision; revision;
  void review.refresh();
  let stale=false;
  void client.readTaskTimeline(projectId,taskId,{kinds:['worker','milestone']}).then(timeline=>{if(!stale)boardTimeline=timeline.entries;},()=>{});
  return ()=>{stale=true;};
 });
 $effect(()=>{
  revision; let stale=false; listProblem='';
  void client.listChanges(projectId,source,true).then(result=>{if(!stale){listing=result;untrack(()=>review.setCurrentVersions(reviewedVersions(result.changes??[])));}},error=>{if(!stale)listProblem=changeReadProblem(error);});
  return ()=>{stale=true;};
 });
 $effect(()=>{
  const selectedMode=mode, requests=mode==='since'?newer:comparison?[comparison]:[];
  revision;
  if(selectedMode==='all')return;
  let stale=false; comparedRows=undefined;comparisonProblems=[];comparisonsTruncated=false;
  void (async()=>{
   const output:TaskReviewFile[]=[],errors:string[]=[];let truncated=false;
   for(let offset=0;offset<requests.length && !stale;offset+=4){
    const results=await Promise.allSettled(requests.slice(offset,offset+4).map(async item=>({item,list:await client.listChanges(projectId,source,true,{versions:item.versions,commitHash:item.commitHash})})));
    for(const [index,result] of results.entries()){
     if(result.status==='fulfilled'){output.push(...reviewFileRows(result.value.list.files,taskId,result.value.item));truncated ||= result.value.list.truncated;}
     else errors.push(`${requests[offset+index]?.subject??'Change'}: ${changeReadProblem(result.reason)}`);
    }
   }
   if(!stale){comparedRows=output;comparisonProblems=errors;comparisonsTruncated=truncated;}
  })();
  return ()=>{stale=true;};
 });
 $effect(()=>{
  const row=selected; revision; file=undefined;fileProblem='';
  if(!row)return;
  let stale=false;
  void client.readChangeFile(projectId,row.source,row.file.path,undefined,row.source.kind==='task'?{changeSet:true,versions:row.versions,commitHash:row.commitHash}:undefined).then(result=>{if(!stale)file=result;},error=>{if(!stale)fileProblem=changeReadProblem(error);});
  return ()=>{stale=true;};
 });
 onDestroy(()=>review.dispose());
 const outdated = $derived(review.sentComments.filter(comment=>comment.outdated));
 const timeline = $derived<Array<{at:string;key:string;title:string;detail:string;feedback?:BoardFeedback}>>([
  ...runs.map((run,index)=>({at:run.at??'',key:`run:${run.key}`,title:`Run ${index+1}${run.workspace?` · ${run.workspace}`:''}`,detail:run.versions.map(entry=>entry.subject).join(' · ')})),
  ...review.reviews.filter(entry=>entry.codeReview).map(entry=>({at:entry.at,key:`review:${entry.id}`,title:`Your review · ${reviewVerdictLabel[entry.codeReview!.verdict]}`,detail:`${entry.codeReview!.comments.length} ${entry.codeReview!.comments.length===1?'comment':'comments'} · ${entry.state}`,feedback:entry})),
  ...parts.filter(part=>scope.kind==='task'&&part.codeReview&&part.id!==taskId).map(part=>({at:part.codeReview!.at,key:`part-review:${part.id}:${part.codeReview!.feedbackId}`,title:`${part.title} · ${reviewVerdictLabel[part.codeReview!.verdict]}`,detail:`Review of ${part.codeReview!.versionCount} ${part.codeReview!.versionCount===1?'version':'versions'}`})),
  ...boardTimeline.filter(entry=>entry.kind==='worker' || /landed|reverted|removed from/i.test(entry.label)).map((entry,index)=>({at:entry.at,key:`board:${index}`,title:entry.label,detail:''})),
 ].sort((a,b)=>a.at.localeCompare(b.at)));
 const statusLetter={added:'A',modified:'M',deleted:'D',renamed:'R'};
 async function leave(action:()=>void){if(review.editor){review.openTray();return;}if(await review.flush())action();else review.openTray();}
 function chooseFile(row:TaskReviewFile){selectionKey=row.key;wantedPath=row.file.path;fileListOpen=false;}
 function chooseMode(next:'all'|'since'){if(review.editor)return;wantedPath=selected?.file.path;selectionKey=undefined;mode=next;}
 function compareChange(change:TaskChangeSetEntry){
  const after=change.selectedHash??change.versions.filter(version=>version.available!==false).at(-1)?.hash;
  const before=previousReview?.versions.find(version=>version.changeKey===change.key && version.hash!==after)?.hash ?? change.versions.filter(version=>version.available!==false && version.hash!==after && version.firstSeen).at(-1)?.hash ?? change.versions.filter(version=>version.available!==false && version.hash!==after).at(-1)?.hash;
  if(!before||!after||review.editor)return;
  wantedPath=selected?.file.path;selectionKey=undefined;comparison={key:`${before}:${after}`,subject:change.subject,versions:{before,after},partIds:change.partIds};mode='compare';
 }
 function moveFile(step:number){const row=rows[selectedIndex+step];if(row&&!review.editor)chooseFile(row);}
 function shortcuts(event:KeyboardEvent){if(event.key==='Escape'&&review.editor){event.preventDefault();event.stopPropagation();review.cancel();return;}if(!event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||!(event.target instanceof HTMLElement)||event.target.closest('select,input:not([type=checkbox]),textarea'))return;if(event.code==='BracketLeft'||event.code==='BracketRight'){event.preventDefault();moveFile(event.code==='BracketLeft'?-1:1);}}
 async function toggleViewed(row:TaskReviewFile,input:HTMLInputElement){if(row.file.contentHash)await review.setViewed({path:row.file.path,contentHash:row.file.contentHash},input.checked);if(input.isConnected)input.checked=isFileViewed(row,review.viewed);}
 async function send(){const path=selected?.file.path;await review.send();if(review.status==='Review sent to the coordinator.'){wantedPath=path;selectionKey=undefined;mode='all';}}
 function partLabel(id:string){const part=parts.find(part=>part.id===id);if(!part)return '';return reviewStateLabel(part.codeReview,reviewedVersions(changes.filter(change=>change.partIds.includes(id))));}
 function timeLabel(at?:string){return at&&Number.isFinite(Date.parse(at))?formatTime(at,{hour:'numeric',minute:'2-digit'}):'';}
</script>

<svelte:window onfocus={()=>void review.refresh()}/>

{#snippet delta(row:TaskReviewFile)}<span class="delta"><span class="text-(--chat-success)">+{row.file.additions}</span> <span class="text-(--chat-danger)">−{row.file.deletions}</span></span>{/snippet}
{#snippet fileRail()}
 <nav class="file-rail" aria-label="Changed files">
  <header><div><strong>Files</strong><p>{viewedCount} of {rows.length} viewed</p></div>{#if !wide.current}<Button size="icon" variant="ghost" aria-label="Close files list" onclick={()=>fileListOpen=false}><XIcon /></Button>{/if}</header>
  {#if !rows.length}<p class="muted p-3">No files in this selection.</p>{/if}
  {#each groups as group (group.key)}
   <section class="part-files" aria-label={group.title}>
    <div class="part-heading"><div><span>{group.partIds.join(' · ')}</span><h3>{!group.partIds.length&&scope.kind==='part'?title:!group.partIds.length&&parts.length?'On the request itself':group.title}</h3></div>{#if group.partIds.length===1}<span class="part-verdict" data-verdict={partLabel(group.partIds[0]!)}>{partLabel(group.partIds[0]!)}</span>{:else if group.partIds.length>1}<span class="part-verdict">Shared</span>{/if}</div>
    {#each group.rows as row (row.key)}
     <div class="file-row" class:current={selected?.key===row.key}>
      <button class="file-select" onclick={()=>chooseFile(row)} disabled={!!review.editor} aria-current={selected?.key===row.key?'true':undefined} title={row.file.path}>
       <span class="status-tile" data-status={row.file.status}>{statusLetter[row.file.status]}</span><span class="file-name"><b>{row.file.path.split('/').at(-1)}</b><small>{row.label??row.file.path.slice(0,Math.max(0,row.file.path.lastIndexOf('/')))}</small></span>{@render delta(row)}
      </button>
      <input type="checkbox" aria-label={`Viewed ${row.file.path}${row.label?` · ${row.label}`:''}`} checked={isFileViewed(row,review.viewed)} disabled={!row.file.contentHash||!review.loaded} onchange={event=>void toggleViewed(row,event.currentTarget)} />
     </div>
    {/each}
   </section>
  {/each}
 </nav>
{/snippet}

{#snippet changeRow(change:TaskChangeSetEntry)}
 <div class="change-row"><div class="change-subject">{change.subject||'Untitled change'}</div><div class="change-meta"><span class="state-dot" data-state={change.state}></span><span>{changeStateLabel[change.state]}</span><span>· {change.versions.length} {change.versions.length===1?'version':'versions'}</span>{#if change.shared}<span>· Shared</span>{/if}</div>
 {#if change.empty}<small class="muted">No file changes</small>{/if}{#if change.attributionConflict}<small class="text-(--chat-warning)">Attribution needs checking</small>{/if}{#if change.probablySame}<small class="muted">Probably the same change</small>{/if}
 {#if change.versions.filter(version=>version.available!==false).length>1}<button class="compare-link" onclick={()=>compareChange(change)} disabled={!!review.editor}>Compare versions</button>{/if}</div>
{/snippet}

{#snippet historyPanel()}
 <aside class="history-panel" aria-label="Change history">
  <header><div><strong>Changes</strong><p>{changes.length} {changes.length===1?'change':'changes'}, each counted once</p></div><Button size="icon" variant="ghost" aria-label="Close timeline" onclick={()=>showTimeline=false}><XIcon /></Button></header>
  <div class="history-scroll">
   {#each changes.filter(change=>change.state!=='abandoned') as change (change.key)}{@render changeRow(change)}{/each}
   {#if stateCounts.abandoned}<details class="older"><summary>{stateCounts.abandoned} older {stateCounts.abandoned===1?'attempt':'attempts'}</summary>{#each changes.filter(change=>change.state==='abandoned') as change (change.key)}{@render changeRow(change)}{/each}</details>{/if}
   <h3 class="timeline-heading">How it got here</h3>
   {#if !timeline.length}<p class="muted">No recorded runs or reviews yet.</p>{/if}
   <ol class="timeline">{#each timeline as event (event.key)}<li><span class="time-dot"></span><div><small>{timeLabel(event.at)}</small><b>{event.title}</b>{#if event.detail}<p>{event.detail}</p>{/if}{#if event.feedback?.codeReview?.comments.length}<details class="timeline-comments"><summary>Comments and replies</summary>{#each event.feedback.codeReview.comments as comment (comment.number)}<article><b>Comment {comment.number} · {comment.state==='resolved'?'Resolved':'Open'}</b><p>{comment.path}:{comment.startLine}</p><blockquote>{comment.quotedText}</blockquote><p>{comment.note}</p>{#if comment.reply}<b>Agent reply</b><p>{comment.reply}</p>{/if}</article>{/each}</details>{/if}</div></li>{/each}</ol>
  </div>
 </aside>
{/snippet}

<Dialog.Root open onOpenChange={open=>{if(!open)void leave(onclose);}}>
 <Dialog.Content showCloseButton={false} data-task-changes-review onkeydown={shortcuts} onOpenAutoFocus={event=>{opener=document.activeElement instanceof HTMLElement?document.activeElement:undefined;event.preventDefault();closeButton?.focus();}} onCloseAutoFocus={event=>{if(opener?.isConnected){event.preventDefault();opener.focus();}}} class="inset-0 flex h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 ring-0 sm:max-w-none motion-reduce:animate-none motion-reduce:transition-none">
  {#if phone.current}
   <Dialog.Title class="sr-only">{taskId} · {title} · Changes</Dialog.Title>
   <PhoneCodeHeader title={selected?.file.path.split('/').at(-1) ?? 'Changes'} subtitle={`${selected?.file.status ?? 'Changes'} · ${taskId}${mode==='since'?' · Since my review':mode==='compare'?' · Compared versions':''} · ${selected ? parentFolder(selected.file.path) || 'Root' : ''}`} ondetails={()=>detailsOpen=true} {detailsOpen} onsearch={()=>{fileQuery='';searchOpen=true;showTimeline=false;}} onclose={()=>void leave(onclose)} closeLabel="Close changes" actions={headerActions} bind:closeButton />
   <PhoneCodeSheet bind:open={detailsOpen} title="Change details">
    <p class="font-semibold">{taskId} · {title}</p>
    <p class="muted">{scope.kind==='part'&&root?`Part of ${root.title} · `:''}{changes.length} changes · {stateCounts['on-main']} on main · {stateCounts.waiting} waiting · {stateCounts.reverted} reverted · {stateCounts.abandoned} abandoned{summaryVerdict ? ` · ${reviewStateLabel(summaryVerdict,currentVersions)}`:''}</p>
    {#if selected}<p class="font-mono text-xs">{selected.file.previousPath?`${selected.file.previousPath} → `:''}{selected.file.path}</p><p>{selected.file.status} · {@render delta(selected)}{selected.label?` · ${selected.label}`:''}{selected.file.partIds?.length ? ` · ${selected.file.partIds.join(', ')}`:''}</p>{/if}
    {#if parts.length}<label class="scope-picker">Review scope<select value={taskId} disabled={!!review.editor||review.busy} onchange={event=>{const id=event.currentTarget.value;detailsOpen=false;void leave(()=>onselecttask(id));}}><option value={scope.taskId}>Whole request</option>{#each parts as part (part.id)}<option value={part.id}>{part.title}</option>{/each}</select></label>{/if}
    <div class="mode-picker" role="group" aria-label="Diff selection"><Button size="sm" variant="ghost" aria-pressed={mode==='all'} onclick={()=>{chooseMode('all');detailsOpen=false;}}>All files</Button><Button size="sm" variant="ghost" aria-pressed={mode==='since'} disabled={!previousReview||!!review.editor} onclick={()=>{chooseMode('since');detailsOpen=false;}}>Since my review{#if newer.length}<span class="new-count">{newer.length}</span>{/if}</Button></div>
    <Button variant="outline" onclick={()=>{detailsOpen=false;review.trayOpen=false;showTimeline=true;}}><HistoryIcon size={15}/>Timeline</Button>
   </PhoneCodeSheet>
   <PhoneCodeSheet bind:open={searchOpen} title="Go to file"><input class="file-query" aria-label="Filter changed files" placeholder="Filter changed files…" bind:value={fileQuery}/><p class="muted">{viewedCount} of {rows.length} viewed</p>{#each groups as group (group.key)}{@const matches=group.rows.filter(row=>row.file.path.toLowerCase().includes(fileQuery.toLowerCase()))}{#if matches.length}<h3 class="font-semibold text-xs">{group.title}{#if group.partIds.length===1}<span class="muted"> · {partLabel(group.partIds[0]!)}</span>{:else if group.partIds.length>1}<span class="muted"> · Shared</span>{/if}</h3>{#each matches as row (row.key)}<div class="flex items-center gap-2"><Button variant="outline" class="flex-1 min-w-0 justify-start whitespace-normal text-left" disabled={!!review.editor} aria-current={selected?.key===row.key?'true':undefined} onclick={()=>{chooseFile(row);searchOpen=false;}}>{row.file.path}{row.label?` · ${row.label}`:''} {@render delta(row)}</Button><label class="sheet-viewed"><input type="checkbox" aria-label={`Viewed ${row.file.path}${row.label?` · ${row.label}`:''}`} checked={isFileViewed(row,review.viewed)} disabled={!row.file.contentHash||!review.loaded} onchange={event=>void toggleViewed(row,event.currentTarget)}/></label></div>{/each}{/if}{/each}</PhoneCodeSheet>
  {:else}<header class="review-header">
   <div class="topline"><Button bind:ref={closeButton} variant="ghost" size="icon" aria-label="Close changes" onclick={()=>void leave(onclose)}><XIcon /></Button><nav class="code-tabs" aria-label="Code view">{#if onfiles}<button onclick={()=>void leave(onfiles!)}>Files</button>{/if}<span aria-current="page">Changes</span></nav><Button size="sm" variant="ghost" onclick={()=>void leave(onstart)}><ListIcon size={15}/>All tasks</Button><span class="spacer"></span><Button size="sm" variant="ghost" onclick={()=>revision++}>Refresh</Button></div>
   <div class="title-row"><div class="title-block"><div class="title"><span class="task-id-chip">{taskId}</span><Dialog.Title class="text-base font-semibold">{title}</Dialog.Title></div><p>{scope.kind==='part'&&root?`Part of ${root.title} · `:''}{listing?`${changes.length} ${changes.length===1?'change':'changes'}${stateCounts['on-main']?` · ${stateCounts['on-main']} on main`:''}${stateCounts.waiting?` · ${stateCounts.waiting} waiting`:''}${stateCounts.reverted?` · ${stateCounts.reverted} reverted`:''}${stateCounts.abandoned?` · ${stateCounts.abandoned} abandoned`:''}`:'Reading changes…'}{#if summaryVerdict}<span class="verdict-summary" data-verdict={reviewStateLabel(summaryVerdict,currentVersions)}>{' · '}{reviewStateLabel(summaryVerdict,currentVersions)}</span>{/if}</p></div>
    {#if parts.length}<label class="scope-picker"><span class="sr-only">Review scope</span><select value={taskId} disabled={!!review.editor||review.busy} onchange={event=>{const id=event.currentTarget.value;void leave(()=>onselecttask(id));}}><option value={scope.taskId}>Whole request</option>{#each parts as part (part.id)}<option value={part.id}>{part.title}</option>{/each}</select></label>{/if}
   </div>
   <div class="tools-row"><div class="mode-picker" role="group" aria-label="Diff selection"><Button size="sm" variant="ghost" aria-pressed={mode==='all'} onclick={()=>chooseMode('all')}>All files</Button><Button size="sm" variant="ghost" aria-pressed={mode==='since'} disabled={!previousReview||!!review.editor} onclick={()=>chooseMode('since')}>Since my review{#if newer.length}<span class="new-count">{newer.length}</span>{/if}</Button></div>
    <span class="spacer"></span>{#if !wide.current}<Button variant="outline" size="sm" onclick={()=>{fileListOpen=true;showTimeline=false;}}>Files · {rows.length}</Button>{/if}<Button variant="ghost" size="sm" aria-pressed={timelineOpen&&!review.trayOpen} onclick={()=>{fileListOpen=false;review.trayOpen=false;showTimeline=!timelineOpen;}}><HistoryIcon size={15}/>Timeline</Button>{#if wide.current}<div class="mode-picker" role="group" aria-label="Diff layout"><Button size="sm" variant="ghost" aria-pressed={!split} onclick={()=>split=false}>Unified</Button><Button size="sm" variant="ghost" aria-pressed={split} onclick={()=>split=true}>Split</Button></div>{/if}</div>
  </header>{/if}
  <Dialog.Description class="sr-only">Review the task's attributed changes, compare versions and send a numbered review to its coordinator.</Dialog.Description>
  {#if mode==='compare'&&comparison}<p class="notice">Comparing versions of {comparison.subject} · {comparison.versions?.before.slice(0,8)} → {comparison.versions?.after.slice(0,8)}</p>{/if}
  {#if mode==='since'&&previousReview}<p class="notice">Since the review at {timeLabel(review.latestReview?.at)}. {comparedRows?`${rows.length} changed ${rows.length===1?'file':'files'}.`:'Comparing reviewed versions…'}{#if inactiveSinceReview}{' '}{inactiveSinceReview} reviewed {inactiveSinceReview===1?'change is':'changes are'} now inactive; see the change history.{/if}</p>{/if}
  {#if mode==='all'&&listing?.diffMode==='replayed'&&allRows.some(row=>row.file.perCommit)}<p class="notice">Some files conflict when combined. They are shown per commit.</p>{/if}
  {#if (mode==='all'?listing?.truncated:comparisonsTruncated)}<p class="notice">The file list is truncated. Review the remaining files separately.</p>{/if}
  {#if comparisonProblems.length}<div class="notice" role="alert">{comparisonProblems.join(' · ')}</div>{/if}
  {#if review.loadProblem}<p class="notice" role="alert">{review.loadProblem} <button class="compare-link" onclick={()=>void review.refresh()}>Retry</button></p>{/if}
  <div class="review-body">
   {#if wide.current||fileListOpen}{@render fileRail()}{/if}
   <section class="file-review" aria-label="Selected file changes">
    {#if listProblem}<p class="empty" role="alert">{listProblem} <Button variant="outline" size="sm" onclick={()=>revision++}>Retry</Button></p>
    {:else if !listing||mode!=='all'&&!comparedRows}<p class="empty" role="status">Reading changes…</p>
    {:else if !selected}<p class="empty" role="status">{mode==='since'?(inactiveSinceReview?'No comparable active file changes. Previously reviewed changes are now inactive.':'No file content changed in the selected versions.'):changes.length?'No active file changes in this task.':'No commits have been attributed to this task yet.'}</p>
    {:else}
     {#if phone.current}<div class="phone-file-row"><Button size="icon" variant="ghost" aria-label="Previous file" aria-keyshortcuts="Alt+[" disabled={selectedIndex<=0||!!review.editor} onclick={()=>moveFile(-1)}><ChevronLeftIcon/></Button><span>File {selectedIndex+1} of {rows.length} · {@render delta(selected)}</span><label><input type="checkbox" checked={isFileViewed(selected,review.viewed)} disabled={!selected.file.contentHash||!review.loaded} onchange={event=>void toggleViewed(selected!,event.currentTarget)}/>Viewed</label><Button size="icon" variant="ghost" aria-label="Next file" aria-keyshortcuts="Alt+]" disabled={selectedIndex>=rows.length-1||!!review.editor} onclick={()=>moveFile(1)}><ChevronRightIcon/></Button></div>{:else}<div class="file-header"><div class="file-path"><b>{selected.file.path}</b><p>{selected.file.previousPath?`${selected.file.previousPath} → `:''}{selectedIndex+1} of {rows.length} · {@render delta(selected)}{#if selected.label}{' · '}{selected.label}{/if}</p></div><div class="file-actions"><label><input type="checkbox" checked={isFileViewed(selected,review.viewed)} disabled={!selected.file.contentHash||!review.loaded} onchange={event=>void toggleViewed(selected!,event.currentTarget)}/>Viewed</label><Button size="icon-sm" variant="ghost" aria-label="Previous file" disabled={selectedIndex<=0||!!review.editor} onclick={()=>moveFile(-1)}><ChevronLeftIcon/></Button><Button size="icon-sm" variant="ghost" aria-label="Next file" disabled={selectedIndex>=rows.length-1||!!review.editor} onclick={()=>moveFile(1)}><ChevronRightIcon/></Button></div></div>{/if}
     {#if review.markProblem}<p class="notice" role="alert">{review.markProblem}</p>{/if}
     {#if outdated.length}<details class="outdated-comments"><summary>Earlier comments · {outdated.length} · Outdated lines</summary>{#each outdated as comment (comment.id)}<SavedLineComment {comment} session={review} compact/>{/each}</details>{/if}
     {#if fileProblem}<p class="empty" role="alert">{fileProblem}</p>{:else if !display}<p class="empty" role="status">Reading file…</p>{:else if display.kind==='compare'}
      {#key selected.key}{#await loadCodeComparison()}<p class="empty">Opening diff…</p>{:then {default:CodeComparison}}<CodeComparison phoneHeader bind:phoneActions path={selected.file.path} layout={wide.current&&split?'split':'unified'} {lineReview} beforeLabel={selected.versions?'Reviewed version':'Before'} afterLabel={selected.versions?'Current version':'After'} before={{content:display.before,truncated:false}} after={{content:display.after,truncated:false}}/>{:catch}<p class="empty" role="alert">Could not load the diff viewer.</p>{/await}{/key}
     {:else if display.kind==='binary'}<p class="empty">Binary or non-text file. No text diff.</p>{:else if display.kind==='patch'}<p class="notice">This file is too large to compare.{display.truncated?' Showing a truncated patch.':''}</p><pre class="plain-patch">{display.patch??'No patch available.'}</pre>{:else if display.kind==='text'}<div class="plain-sides"><pre class="plain-patch">{display.before}</pre><pre class="plain-patch">{display.after}</pre></div>{:else}<p class="empty">This file may contain sensitive material.</p>{/if}
    {/if}
   </section>
   {#if timelineOpen&&!review.trayOpen}{@render historyPanel()}{/if}
   <TaskReviewTray session={review} onsend={send} inlineEditor={!!lineReview&&review.editor?.anchor.path===selected?.file.path}/>
  </div>
  {#if phone.current}<footer class="phone-verdict-bar verdict-bar">
   {#if review.status || review.problem || review.meaningful && (!review.stored || review.saving)}<div class="review-status" role="status">{review.problem || review.status || (review.saving?'Saving draft…':'Unsaved draft')}</div>{/if}
   {#if review.meaningful || review.editor}<Button variant="outline" size="sm" aria-expanded={review.trayOpen} disabled={!review.loaded} onclick={()=>review.trayOpen=!review.trayOpen}>Review · {review.comments.length}</Button>{/if}
   <Button variant="outline" size="sm" class="request-verdict" aria-pressed={review.verdict==='request-changes'} disabled={!review.loaded||!listing||!!listProblem||review.busy} onclick={()=>review.chooseVerdict('request-changes',false)}>Request changes</Button>
   <Button variant="outline" size="sm" class="approve-verdict" aria-pressed={review.verdict==='approve'} disabled={!review.loaded||!listing||!!listProblem||review.busy} onclick={()=>review.chooseVerdict('approve',false)}>Approve</Button>
   {#if review.meaningful}<Button size="sm" disabled={!review.canSend} onclick={()=>void send()}>{review.busy?'Sending…':'Send review'}</Button>{/if}
  </footer>{:else}<footer class="verdict-bar"><div class="review-status" role="status">{review.status||(!review.loaded?'Reading review…':review.saving?'Saving draft…':review.meaningful&&review.stored?'Draft saved':review.meaningful?'Unsaved draft':'Review the code at these versions')}</div><Button variant="outline" size="sm" aria-expanded={review.trayOpen} disabled={!review.loaded} onclick={()=>review.trayOpen=!review.trayOpen}>Review · {review.comments.length}</Button><Button variant="outline" size="sm" class="request-verdict" aria-pressed={review.verdict==='request-changes'} disabled={!review.loaded||!listing||!!listProblem||review.busy} onclick={()=>review.chooseVerdict('request-changes')}>Request changes</Button><Button variant="outline" size="sm" class="approve-verdict" aria-pressed={review.verdict==='approve'} disabled={!review.loaded||!listing||!!listProblem||review.busy} onclick={()=>review.chooseVerdict('approve')}>Approve</Button></footer>{/if}
 </Dialog.Content>
</Dialog.Root>

<style>
.review-header{flex:none;background:var(--chat-surface);border-bottom:1px solid var(--chat-border);padding:max(5px,env(safe-area-inset-top)) 12px 7px;display:grid;gap:6px}
 .topline,.title-row,.tools-row,.title{display:flex;align-items:center;gap:8px;min-width:0}
 .topline{gap:6px}
 .spacer{flex:1}
 .code-tabs,.mode-picker{display:flex;align-items:center;gap:3px;background:var(--chat-surface-2);border:1px solid var(--chat-border);border-radius:8px;padding:2px}
 .code-tabs button,.code-tabs span{padding:5px 9px;font-size:12px;font-weight:600}
 .code-tabs span,.mode-picker :global(button[aria-pressed='true']){background:var(--chat-bg);border-radius:6px;box-shadow:inset 0 0 0 1px var(--chat-border)}
 .code-tabs button{color:var(--chat-fg-muted)}
 .title-block{min-width:0;flex:1}
 .title-block p,.file-header p{font-size:12px;color:var(--chat-fg-muted);margin-top:3px}
 .title :global([data-slot='dialog-title']){min-width:0;overflow-wrap:anywhere}
 .scope-picker select{max-width:16rem;min-height:34px;background:var(--chat-surface-2);border:1px solid var(--chat-border);border-radius:7px;padding:4px 8px;font-size:12px}
 .new-count{margin-left:4px;color:var(--accent-2);font-size:11px}
 .verdict-summary[data-verdict='Approved']{color:var(--chat-success)}
 .notice{background:var(--chat-surface-2);border-bottom:1px solid var(--chat-border);padding:6px 12px;font-size:12px;color:var(--chat-fg-muted);flex:none}
 .review-body{display:flex;min-height:0;flex:1;position:relative}
 .file-rail,.history-panel{display:flex;flex-direction:column;min-height:0;flex:0 0 clamp(15rem,21vw,19rem);overflow:auto;background:var(--chat-surface);border-inline-end:1px solid var(--chat-border)}
 .history-panel{flex-basis:clamp(14rem,20vw,19rem);border-inline-end:0;border-inline-start:1px solid var(--chat-border)}
 .file-rail header,.history-panel header{display:flex;align-items:center;justify-content:space-between;padding:12px;border-bottom:1px solid var(--chat-border);flex:none}
 .file-rail header strong,.history-panel header strong{font-size:13px}
 .file-rail header p,.history-panel header p,.muted{color:var(--chat-fg-muted);font-size:12px}
 .part-files{padding:8px;border-bottom:1px solid var(--chat-border)}
 .part-heading{display:flex;align-items:start;justify-content:space-between;gap:4px;padding:4px 4px 7px}
 .part-heading span:first-child{font-size:10px;color:var(--chat-fg-muted)}
 .part-heading h3{font-weight:650;font-size:13px;overflow-wrap:anywhere}
 .part-verdict{font-size:10px;color:var(--chat-fg-muted);text-align:right;max-width:90px}
 .part-verdict[data-verdict='Approved']{color:var(--chat-success)}
 .part-verdict[data-verdict='Approved earlier']{color:var(--chat-warning)}
 .file-row{display:flex;align-items:center;gap:3px;border-radius:7px;padding-right:5px}
 .file-row.current{background:var(--chat-surface-2);box-shadow:inset 2px 0 var(--accent-2)}
 .file-row:hover{background:var(--chat-surface-2)}
 .file-select{display:flex;gap:6px;align-items:center;flex:1;min-width:0;text-align:left;padding:6px 5px;min-height:40px}
 .file-name{display:flex;flex-direction:column;min-width:0;flex:1}
 .file-name b{font-size:12px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .file-name small{font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--chat-fg-muted)}
 .status-tile{font-size:10px;font-weight:700;color:var(--chat-warning);background:color-mix(in oklab,currentColor 12%,transparent);border-radius:4px;line-height:1.3rem;width:1.3rem;text-align:center;flex:none}
 .status-tile[data-status='added']{color:var(--chat-success)}
 .status-tile[data-status='deleted']{color:var(--chat-danger)}
 .status-tile[data-status='renamed']{color:var(--accent-2)}
 .delta{white-space:nowrap;font:11px var(--font-mono)}
 input[type='checkbox']{accent-color:var(--accent-2)}
 .file-review{display:flex;flex-direction:column;min-width:0;min-height:0;flex:1;background:var(--chat-bg)}
 .file-header{display:flex;align-items:center;justify-content:space-between;gap:5px;padding:6px 10px;border-bottom:1px solid var(--chat-border);flex:none}
 .file-path{min-width:0;overflow-wrap:anywhere;font:12px var(--font-mono)}
 .file-path p{font:11px var(--font-sans);margin-top:3px}
 .file-actions{display:flex;align-items:center;flex:none;gap:3px}
 .file-actions label{display:flex;align-items:center;gap:4px;font-size:12px}
 .outdated-comments{border-bottom:1px solid var(--chat-border);background:var(--chat-surface);padding:6px 10px;max-height:38%;overflow:auto}
 .outdated-comments summary{font-size:12px;color:var(--chat-warning);cursor:pointer}
 .outdated-comments :global(article){margin-top:6px}
 .empty{padding:20px;color:var(--chat-fg-muted);font-size:14px}
 .plain-patch{padding:12px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--code-size,12px) var(--font-mono)}
 .plain-sides{display:grid;grid-template-columns:1fr 1fr;overflow:auto}
 .history-scroll{min-height:0;overflow:auto;padding:6px 12px 12px}
 .change-row{padding:9px 0;border-bottom:1px solid var(--chat-border)}
 .change-subject{font-size:13px;font-weight:600;overflow-wrap:anywhere}
 .change-meta{display:flex;align-items:center;flex-wrap:wrap;gap:4px;font-size:11px;color:var(--chat-fg-muted);margin:4px 0}
 .state-dot{height:7px;width:7px;background:var(--chat-fg-muted);border-radius:50%;flex:none}
 .state-dot[data-state='on-main']{background:var(--chat-success)}
 .state-dot[data-state='waiting']{background:var(--chat-warning)}
 .state-dot[data-state='reverted']{background:var(--chat-danger)}
 .compare-link{font-size:11px;color:var(--accent-2);text-decoration:underline}
 .older{font-size:12px;padding:8px 0;color:var(--chat-fg-muted)}
 .timeline-heading{font-size:13px;font-weight:650;padding:14px 0 10px}
 .timeline li{display:flex;gap:8px;position:relative;padding-bottom:14px}
 .timeline li:not(:last-child)::before{content:'';position:absolute;left:3px;top:8px;bottom:-2px;width:1px;background:var(--chat-border)}
 .time-dot{height:7px;width:7px;border-radius:50%;background:var(--accent-2);margin-top:4px;flex:none}
 .timeline small{display:block;font-size:10px;color:var(--chat-fg-muted)}
 .timeline b{display:block;font-size:12px;font-weight:600}
 .timeline p{font-size:11px;color:var(--chat-fg-muted);overflow-wrap:anywhere}
 .timeline-comments{font-size:11px;margin-top:5px;color:var(--chat-fg-muted)}
 .timeline-comments summary{cursor:pointer;color:var(--accent-2)}
 .timeline-comments article{margin-top:6px;padding:5px;border:1px solid var(--chat-border);border-radius:5px}
 .timeline-comments blockquote{font:var(--code-size,10px) var(--font-mono);white-space:pre-wrap;overflow-wrap:anywhere;border-inline-start:2px solid var(--chat-border);padding-inline-start:4px;margin:4px 0}
 .verdict-bar{background:var(--chat-surface);border-top:1px solid var(--chat-border);flex:none;display:flex;align-items:center;gap:6px;padding:8px 12px max(8px,env(safe-area-inset-bottom))}
 .review-status{flex:1;color:var(--chat-fg-muted);font-size:12px}
 .verdict-bar :global(.request-verdict[aria-pressed='true']){color:var(--chat-warning);border-color:var(--chat-warning)}
 .verdict-bar :global(.approve-verdict){color:var(--chat-success)}
 .verdict-bar :global(.approve-verdict[aria-pressed='true']){border-color:var(--chat-success);background:color-mix(in oklab,var(--chat-success) 10%,var(--chat-surface))}
@media(max-width:760px ){
  .review-header{padding:4px 7px 6px;gap:5px}
 .topline{gap:3px}
 .topline :global(button){min-height:40px}
 .title-row{align-items:flex-start;flex-wrap:wrap;gap:3px}
 .title-block{flex-basis:100%}
 .title-block p{font-size:11px}
 .title :global([data-slot='dialog-title']){font-size:14px}
 .scope-picker{width:100%}
 .scope-picker select{max-width:100%;min-height:34px;width:100%}
 .tools-row{gap:3px}
 .tools-row :global(button){font-size:11px;padding-inline:6px;min-height:38px}
 .mode-picker{gap:0}
 .file-header{flex-wrap:wrap;padding:5px 8px}
 .file-path{flex:1}
 .file-actions :global(button){min-height:40px;min-width:36px}
 .file-actions label{min-height:40px}
 .file-rail,.history-panel{position:absolute;inset:auto 0 0;z-index:7;height:min(75dvh,37rem);border:1px solid var(--chat-border);border-radius:14px 14px 0 0}
 .file-select{min-height:48px}
 .file-row input{width:18px;height:18px;margin:9px}
 .history-panel{height:min(82dvh,40rem)}
 .verdict-bar{flex-wrap:wrap;gap:5px;padding:5px 7px max(6px,env(safe-area-inset-bottom))}
 .review-status{flex-basis:100%;font-size:11px}
 .verdict-bar :global(button){min-height:44px;flex:1;white-space:nowrap;padding-inline:7px;font-size:12px}
 .plain-sides{grid-template-columns:1fr}
 .notice{font-size:11px;padding:5px 8px}}
 @media(max-width:640px){
  .phone-file-row{display:flex;align-items:center;justify-content:space-between;gap:4px;padding:0 4px;border-bottom:1px solid var(--chat-border);font-size:12px;color:var(--chat-fg-muted)}
  .phone-file-row label{display:flex;align-items:center;gap:4px;min-height:44px}
  .phone-file-row :global(button){min-height:44px;min-width:44px}
  .phone-verdict-bar{gap:4px;padding-inline:5px}
  .phone-verdict-bar :global(button){font-size:11px;padding-inline:5px;min-width:0}
  .sheet-viewed{display:grid;place-items:center;width:44px;min-height:44px;flex:none}
  .file-query{min-height:44px;border:1px solid var(--chat-border);border-radius:7px;padding:6px 9px;font-size:16px}
 }
</style>
