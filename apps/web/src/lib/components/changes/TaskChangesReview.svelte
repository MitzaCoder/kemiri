<script lang="ts">
 import { useCodeDock } from '#lib/code/code-dock.js';
 const dock = useCodeDock();
 $effect(() => railOnly?undefined:dock?.register('timeline', historyPanel));
 import { page } from "$app/state";
 import CodeTabs from '../files/CodeTabs.svelte';
 import { useCodeTabNavigation } from '#lib/code/code-tab-navigation.svelte.js';
 import { diffTabFromUrl,diffTabHref,diffTabIdentity } from '#lib/code/code-tab-route.js';
 import { diffComparisonFromUrl } from "#lib/code/project-changes.js";
 import { useCodeChips,hiddenCodePath } from "#lib/code/code-chips.js";
 import type { CodeContextAnchor } from "@kemiri/protocol";
 import { onDestroy, untrack, tick, type Snippet } from 'svelte';
 import { useCodeResume, initialResume, resumeScroll } from '#lib/code/code-resume-context.js';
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
 import { captureQuickOpen } from '#lib/code/quick-open.js';
 import { focusCodeView } from '#lib/code/code-chat.js';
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
 import ChangedFileTree from './ChangedFileTree.svelte';
 import ChangedFileListResize from './ChangedFileListResize.svelte';
 import { orderChangedFiles } from '#lib/code/changed-file-tree.js';

 let { railOnly=false,routeUrl,backendId, client, projectId, scope, board, onclose, onfiles, onquickopen, onstart, onselecttask, chatButton, chatDockOpen = false }: {
  railOnly?:boolean;routeUrl?:URL;backendId:string; client:HarnessClient; projectId:string; scope:TaskCodeReviewScope; board?:ProjectBoard;
  onclose:()=>void; onfiles?:()=>void; onquickopen?:()=>void; onstart:()=>void; onselecttask:(taskId:string)=>void; chatButton?: Snippet; chatDockOpen?: boolean;
 } = $props();
 const resume = useCodeResume();
 const tabs=useCodeTabNavigation();
 const viewUrl=$derived(routeUrl??new URL(page.url.href));
 const linkedDiff=$derived(diffTabFromUrl(viewUrl));
 const resumeSlot = untrack(() => `task-review:${JSON.stringify(scope)}`);
 const remembered = initialResume<{query:string;hideViewed:boolean;width:number;collapsed:string[];split:boolean;mode:'all'|'since'|'compare';comparison?:ReviewComparison;key?:string;path?:string;timeline?:boolean} | undefined>(resume,resumeSlot,undefined);
 const scrollRail = resumeScroll(resume, `${resumeSlot}:scroll`);
 const taskId = untrack(() => reviewTargetId(scope));
 const source = {kind:'task' as const,taskId};
 const review = untrack(() => new TaskReviewSession(scope,backendId,projectId,client));
 const wide = new MediaQuery('(min-width: 761px)');
 const phone = new MediaQuery('(max-width: 640px)');
 let detailsOpen = $state(false);
 let searchOpen = $state(false);
 let fileQuery = $state(remembered?.query ?? '');
 let hideViewed = $state(remembered?.hideViewed ?? false);
 let fileListWidth = $state(remembered?.width ?? 240);
 let collapsedFolders = $state.raw(new Set<string>(Array.isArray(remembered?.collapsed) ? remembered.collapsed : []));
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
 let mode = $state<'all'|'since'|'compare'>(remembered?.mode ?? 'all');
 let comparison = $state.raw<ReviewComparison | undefined>(remembered?.comparison);
 let comparedRows = $state.raw<TaskReviewFile[]>();
 let comparisonProblems = $state<string[]>([]);
 let comparisonsTruncated = $state(false);
 let selectionKey = $state<string | undefined>(remembered?.key);
 let wantedPath = $state<string | undefined>(remembered?.path);
 let split = $state(remembered?.split ?? false);
 let showTimeline = $state<boolean | undefined>(remembered?.timeline);
 let fileListOpen = $state(false);
 let boardTimeline = $state.raw<BoardTimelineEntry[]>([]);
 let closeButton = $state<HTMLButtonElement|null>(null);
 let codeWidth = $state(0);
 const timelineOpen = $derived(showTimeline ?? (spacious.current && codeWidth >= 1100));
 let diffWidth = $state(0);
 const splitVisible = $derived(wide.current && split && (!chatDockOpen || !diffWidth || diffWidth >= 720));
 const changes = $derived(listing?.changes ?? []);
 const allRows = $derived(reviewFileRows(listing?.files ?? [],taskId));
 const groups = $derived(groupReviewFiles(mode === 'all' ? allRows : comparedRows ?? [], parts));
 const rows = $derived(groups.flatMap(group=>orderChangedFiles(group.rows,row=>row.file.path)));
 const treeGroups = $derived(groups.map(group=>({key:group.key,entries:group.rows.map(row=>({key:row.key,file:row.file,label:row.label,viewed:isFileViewed(row,review.viewed),canMarkViewed:!!row.file.contentHash&&review.loaded}))})));
 function rowHref(row:TaskReviewFile){return diffTabHref(new URL(viewUrl.href),{path:row.file.path,versions:row.versions,commitHash:row.commitHash??(row.source.kind==='commit'?row.source.hash:undefined),mode});}
 const selected = $derived(tabs&&linkedDiff ? rows.find(row=>diffTabIdentity(new URL(rowHref(row),page.url.href))===diffTabIdentity(viewUrl)) : rows.find(row=>row.key===selectionKey) ?? rows.find(row=>row.file.path===wantedPath) ?? rows.find(row=>!row.file.binary) ?? rows[0]);
 $effect(()=>{if(tabs&&!railOnly&&selected&&!linkedDiff){const href=rowHref(selected);untrack(()=>void tabs.openDiff(href));}});
 $effect(()=>{if(tabs&&listing&&review.loaded&&(mode==='all'||comparedRows)){const url=new URL(viewUrl.href),marks=rows.map(row=>({href:rowHref(row),viewed:isFileViewed(row,review.viewed),deleted:row.file.status==='deleted'}));untrack(()=>tabs.publishDiffMarks(url,marks));}});
 $effect(()=>{if(!railOnly&&review.editor)untrack(()=>resume?.keepActive());});
 $effect(()=>railOnly?undefined:tabs?.registerLeaveReview(async()=>{review.persist();const ok=await review.flush();if(!ok)review.openTray();return ok;}));
 const selectedIndex = $derived(selected ? rows.indexOf(selected) : -1);
 $effect(()=>{
  resume?.set(resumeSlot,{query:fileQuery,hideViewed,width:fileListWidth,collapsed:[...collapsedFolders].slice(-200),split,mode,comparison,key:selected?.key ?? selectionKey,path:selected?.file.path ?? wantedPath,timeline:showTimeline});
  
 });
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
 const chips=useCodeChips();
 const chipSource=$derived<CodeContextAnchor['source']>({kind:'part',taskId:scope.taskId,partId:scope.kind==='part'?scope.partId:scope.taskId,
  ...(selected?.versions ? {versions:selected.versions} : selected?.source.kind==='commit' ? {commitHash:selected.source.hash} : selected?.commitHash ? {commitHash:selected.commitHash} : mode==='all' && listing?.diffMode==='range' && listing.commits.length===1 ? {commitHash:listing.commits[0]!.hash} : {})});
 $effect(()=>{
  const diff=linkedDiff,pin=diffComparisonFromUrl(viewUrl), requestedMode=viewUrl.searchParams.get('diffMode');
  if(!diff && !requestedMode)return;
  wantedPath=diff?.path; selectionKey=undefined;
  if(requestedMode==='since'){mode='since';comparison=undefined;}
  else if(pin && requestedMode!=='all') { const key=pin.versions?`${pin.versions.before}:${pin.versions.after}`:pin.commitHash!;if(untrack(()=>comparison?.key)!==key)comparison={key,subject:'Cited version',...pin,partIds:[]}; mode='compare'; }
  else { mode='all'; comparison=undefined; }
 });
 $effect(()=>{
  if(railOnly||!chips?.enabled())return;
  chips.openFile(selected&&file&&!file.sensitive&&!hiddenCodePath(selected.file.path)?{path:selected.file.path,source:chipSource}:undefined);
  return ()=>chips.openFile();
 });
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
 $effect(()=>{ if(!railOnly)review.persist(); });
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
  if(railOnly||!row||tabs&&!linkedDiff)return;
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
 async function leave(action:()=>void){review.persist();if(await review.flush())action();else review.openTray();}
 function chooseFile(row:TaskReviewFile){if(tabs){fileListOpen=false;void tabs.openDiff(rowHref(row));return;}selectionKey=row.key;wantedPath=row.file.path;fileListOpen=false;}
 function chooseMode(next:'all'|'since'){if(review.editor)return;wantedPath=selected?.file.path;selectionKey=undefined;mode=next;if(tabs){const url=new URL(viewUrl.href);for(const key of ['diffPath','diffLine','diffSide','diffBefore','diffAfter','diffCommit'])url.searchParams.delete(key);url.searchParams.set('diffMode',next);void tabs.openHref(url.pathname+url.search+url.hash);}}
 function compareChange(change:TaskChangeSetEntry){
  const after=change.selectedHash??change.versions.filter(version=>version.available!==false).at(-1)?.hash;
  const before=previousReview?.versions.find(version=>version.changeKey===change.key && version.hash!==after)?.hash ?? change.versions.filter(version=>version.available!==false && version.hash!==after && version.firstSeen).at(-1)?.hash ?? change.versions.filter(version=>version.available!==false && version.hash!==after).at(-1)?.hash;
  if(!before||!after||review.editor)return;
  wantedPath=selected?.file.path;selectionKey=undefined;comparison={key:`${before}:${after}`,subject:change.subject,versions:{before,after},partIds:change.partIds};mode='compare';
  if(tabs&&wantedPath)void tabs.openDiff(diffTabHref(new URL(viewUrl.href),{path:wantedPath,versions:{before,after},mode:'compare'}));
 }
 function moveFile(step:number){const row=rows[selectedIndex+step];if(row&&!review.editor)chooseFile(row);}
 function shortcuts(event:KeyboardEvent){if(event.key==='Escape'&&review.editor){event.preventDefault();event.stopPropagation();review.cancel();return;}if(!event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||!(event.target instanceof HTMLElement)||event.target.closest('select,input:not([type=checkbox]),textarea'))return;if(event.code==='BracketLeft'||event.code==='BracketRight'){event.preventDefault();moveFile(event.code==='BracketLeft'?-1:1);}}
 async function toggleViewed(row:TaskReviewFile,input:HTMLInputElement){if(row.file.contentHash)await review.setViewed({path:row.file.path,contentHash:row.file.contentHash},input.checked);if(input.isConnected)input.checked=isFileViewed(row,review.viewed);}
 async function send(){const path=selected?.file.path;await review.send();if(review.status==='Review sent to the coordinator.'){wantedPath=path;selectionKey=undefined;chooseMode('all');}}
 function partLabel(id:string){const part=parts.find(part=>part.id===id);if(!part)return '';return reviewStateLabel(part.codeReview,reviewedVersions(changes.filter(change=>change.partIds.includes(id))));}
 function timeLabel(at?:string){return at&&Number.isFinite(Date.parse(at))?formatTime(at,{hour:'numeric',minute:'2-digit'}):'';}
</script>

<svelte:window onfocus={()=>void review.refresh()}/>

{#snippet delta(row:TaskReviewFile)}<span class="delta"><span class="text-(--chat-success)">+{row.file.additions}</span> <span class="text-(--chat-danger)">−{row.file.deletions}</span></span>{/snippet}
{#snippet groupHeading(key:string)}
 {@const group=groups.find(group=>group.key===key)!}
 <div class="part-heading"><div><span>{group.partIds.join(' · ')}</span><h3>{!group.partIds.length&&scope.kind==='part'?title:!group.partIds.length&&parts.length?'On the request itself':group.title}</h3></div>{#if group.partIds.length===1}<span class="part-verdict" data-verdict={partLabel(group.partIds[0]!)}>{partLabel(group.partIds[0]!)}</span>{:else if group.partIds.length>1}<span class="part-verdict">Shared</span>{/if}</div>
{/snippet}
{#snippet fileTree()}
 <ChangedFileTree restoreSelection={!!remembered} groups={treeGroups} selectedKey={selected?.key} {groupHeading} disabled={!railOnly&&!!review.editor} bind:query={fileQuery} bind:hideViewed bind:collapsed={collapsedFolders} onselect={key=>{const row=rows.find(row=>row.key===key);if(row&&(railOnly||!review.editor)){chooseFile(row);searchOpen=false;}}} onviewed={(entry,checked)=>{if(entry.file.contentHash)void review.setViewed({path:entry.file.path,contentHash:entry.file.contentHash},checked);}}/>
{/snippet}
{#snippet fileRail()}
 <aside id="changed-files-list" class="file-rail" use:scrollRail style:--file-list-width={`${fileListWidth}px`}>
  {#if !wide.current}<header><strong>Files</strong><Button size="icon" variant="ghost" aria-label="Close files list" onclick={()=>fileListOpen=false}><XIcon /></Button></header>{/if}
  {@render fileTree()}
 </aside>
{/snippet}

{#snippet changeRow(change:TaskChangeSetEntry)}
 <div class="change-row"><div class="change-subject">{change.subject||'Untitled change'}</div><div class="change-meta"><span class="state-dot" data-state={change.state}></span><span>{changeStateLabel[change.state]}</span><span>· {change.versions.length} {change.versions.length===1?'version':'versions'}</span>{#if change.shared}<span>· Shared</span>{/if}</div>
 {#if change.empty}<small class="muted">No file changes</small>{/if}{#if change.attributionConflict}<small class="text-(--chat-warning)">Attribution needs checking</small>{/if}{#if change.probablySame}<small class="muted">Probably the same change</small>{/if}
 {#if change.versions.filter(version=>version.available!==false).length>1}<button class="compare-link" onclick={()=>compareChange(change)} disabled={!!review.editor}>Compare versions</button>{/if}</div>
{/snippet}

{#snippet historyPanel()}
 <aside class="history-panel" class:docked={!!dock} aria-label="Change history">
  <header><div><strong>Changes</strong><p>{changes.length} {changes.length===1?'change':'changes'}, each counted once</p></div><Button size="icon" variant="ghost" aria-label="Close timeline" onclick={()=>{showTimeline=false;dock?.close();}}><XIcon /></Button></header>
  <div class="history-scroll">
   {#each changes.filter(change=>change.state!=='abandoned') as change (change.key)}{@render changeRow(change)}{/each}
   {#if stateCounts.abandoned}<details class="older"><summary>{stateCounts.abandoned} older {stateCounts.abandoned===1?'attempt':'attempts'}</summary>{#each changes.filter(change=>change.state==='abandoned') as change (change.key)}{@render changeRow(change)}{/each}</details>{/if}
   <h3 class="timeline-heading">How it got here</h3>
   {#if !timeline.length}<p class="muted">No recorded runs or reviews yet.</p>{/if}
   <ol class="timeline">{#each timeline as event (event.key)}<li><span class="time-dot"></span><div><small>{timeLabel(event.at)}</small><b>{event.title}</b>{#if event.detail}<p>{event.detail}</p>{/if}{#if event.feedback?.codeReview?.comments.length}<details class="timeline-comments"><summary>Comments and replies</summary>{#each event.feedback.codeReview.comments as comment (comment.number)}<article><b>Comment {comment.number} · {comment.state==='resolved'?'Resolved':'Open'}</b><p>{comment.path}:{comment.startLine}</p><blockquote>{comment.quotedText}</blockquote><p>{comment.note}</p>{#if comment.reply}<b>Agent reply</b><p>{comment.reply}</p>{/if}</article>{/each}</details>{/if}</div></li>{/each}</ol>
  </div>
 </aside>
{/snippet}

{#if railOnly}<section class="rail-only-changes" aria-label="Browse task changes"><header><strong>{taskId} · {title}</strong><Button size="sm" variant="ghost" onclick={onstart}>All tasks</Button></header>{#if listing}{@render fileTree()}{:else}<p class="empty">{listProblem||'Reading changes…'}</p>{/if}</section>{:else}
<!-- svelte-ignore a11y_no_noninteractive_element_interactions (keyboard shortcuts are scoped to code) -->
<section aria-label="Task changes review" data-task-changes-review use:focusCodeView use:captureQuickOpen={() => { if(onquickopen) void leave(onquickopen); else if(phone.current) searchOpen=true; else { fileListOpen=true; void tick().then(()=>document.querySelector<HTMLInputElement>('[data-task-changes-review] input[aria-label="Filter changed files"]')?.focus()); } }} onkeydown={event => { shortcuts(event); if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); void leave(onclose); } }} bind:clientWidth={codeWidth} class="flex h-full min-h-0 w-full flex-col overflow-hidden bg-(--chat-bg)">
  {#if phone.current}
   <h2 class="sr-only">{taskId} · {title} · Changes</h2>
   <PhoneCodeHeader title={selected?.file.path.split('/').at(-1) ?? 'Changes'} subtitle={`${selected?.file.status ?? 'Changes'} · ${taskId}${mode==='since'?' · Since my review':mode==='compare'?' · Compared versions':''} · ${selected ? parentFolder(selected.file.path) || 'Root' : ''}`} ondetails={()=>detailsOpen=true} {detailsOpen} onsearch={()=>{fileQuery='';searchOpen=true;showTimeline=false;}} onclose={()=>void leave(onclose)} closeLabel="Close changes" actions={headerActions} bind:closeButton />
   <PhoneCodeSheet bind:open={detailsOpen} title="Change details">
    <p class="font-semibold">{taskId} · {title}</p>
    <p class="muted">{scope.kind==='part'&&root?`Part of ${root.title} · `:''}{changes.length} changes · {stateCounts['on-main']} on main · {stateCounts.waiting} waiting · {stateCounts.reverted} reverted · {stateCounts.abandoned} abandoned{summaryVerdict ? ` · ${reviewStateLabel(summaryVerdict,currentVersions)}`:''}</p>
    {#if selected}<p class="font-mono text-xs">{selected.file.previousPath?`${selected.file.previousPath} → `:''}{selected.file.path}</p><p>{selected.file.status} · {@render delta(selected)}{selected.label?` · ${selected.label}`:''}{selected.file.partIds?.length ? ` · ${selected.file.partIds.join(', ')}`:''}</p>{/if}
    {#if parts.length}<label class="scope-picker">Review scope<select value={taskId} disabled={!!review.editor||review.busy} onchange={event=>{const id=event.currentTarget.value;detailsOpen=false;void leave(()=>onselecttask(id));}}><option value={scope.taskId}>Whole request</option>{#each parts as part (part.id)}<option value={part.id}>{part.title}</option>{/each}</select></label>{/if}
    <div class="mode-picker" role="group" aria-label="Diff selection"><Button size="sm" variant="ghost" aria-pressed={mode==='all'} onclick={()=>{chooseMode('all');detailsOpen=false;}}>All files</Button><Button size="sm" variant="ghost" aria-pressed={mode==='since'} disabled={!previousReview||!!review.editor} onclick={()=>{chooseMode('since');detailsOpen=false;}}>Since my review{#if newer.length}<span class="new-count">{newer.length}</span>{/if}</Button></div>
    <Button variant="outline" onclick={()=>{detailsOpen=false;review.trayOpen=false;showTimeline=true;dock?.open('timeline');}}><HistoryIcon size={15}/>Timeline</Button>
   </PhoneCodeSheet>
   <PhoneCodeSheet bind:open={searchOpen} title="Go to file">{@render fileTree()}</PhoneCodeSheet>
  {:else}<header class="review-header">
   <div class="topline"><Button bind:ref={closeButton} variant="ghost" size="icon" aria-label="Close changes" onclick={()=>void leave(onclose)}><XIcon /></Button><nav class="code-tabs" aria-label="Code view">{#if onfiles}<button aria-current={tabs?.rail==='files'?'page':undefined} onclick={()=>void leave(onfiles!)}>Files</button>{/if}<button aria-current={tabs?.rail!=='files'?'page':undefined} onclick={()=>tabs?.selectRail('changes')}>Changes</button></nav><Button size="sm" variant="ghost" onclick={()=>void leave(onstart)}><ListIcon size={15}/>All tasks</Button><span class="spacer"></span><Button size="sm" variant="ghost" onclick={()=>revision++}>Refresh</Button></div>
   <div class="title-row"><div class="title-block"><div class="title"><span class="task-id-chip">{taskId}</span><h2 class="text-base font-semibold">{title}</h2></div><p>{scope.kind==='part'&&root?`Part of ${root.title} · `:''}{listing?`${changes.length} ${changes.length===1?'change':'changes'}${stateCounts['on-main']?` · ${stateCounts['on-main']} on main`:''}${stateCounts.waiting?` · ${stateCounts.waiting} waiting`:''}${stateCounts.reverted?` · ${stateCounts.reverted} reverted`:''}${stateCounts.abandoned?` · ${stateCounts.abandoned} abandoned`:''}`:'Reading changes…'}{#if summaryVerdict}<span class="verdict-summary" data-verdict={reviewStateLabel(summaryVerdict,currentVersions)}>{' · '}{reviewStateLabel(summaryVerdict,currentVersions)}</span>{/if}</p></div>
    {#if parts.length}<label class="scope-picker"><span class="sr-only">Review scope</span><select value={taskId} disabled={!!review.editor||review.busy} onchange={event=>{const id=event.currentTarget.value;void leave(()=>onselecttask(id));}}><option value={scope.taskId}>Whole request</option>{#each parts as part (part.id)}<option value={part.id}>{part.title}</option>{/each}</select></label>{/if}
   </div>
   <div class="tools-row"><div class="mode-picker" role="group" aria-label="Diff selection"><Button size="sm" variant="ghost" aria-pressed={mode==='all'} onclick={()=>chooseMode('all')}>All files</Button><Button size="sm" variant="ghost" aria-pressed={mode==='since'} disabled={!previousReview||!!review.editor} onclick={()=>chooseMode('since')}>Since my review{#if newer.length}<span class="new-count">{newer.length}</span>{/if}</Button></div>
    <span class="spacer"></span>{#if !wide.current}<Button variant="outline" size="sm" onclick={()=>{fileListOpen=true;showTimeline=false;}}>Files · {rows.length}</Button>{/if}{#if !dock}<Button variant="ghost" size="sm" aria-pressed={timelineOpen&&!review.trayOpen} onclick={()=>{fileListOpen=false;review.trayOpen=false;showTimeline=!timelineOpen;}}><HistoryIcon size={15}/>Timeline</Button>{/if}{#if wide.current}<div class="mode-picker" role="group" aria-label="Diff layout"><Button size="sm" variant="ghost" aria-pressed={!splitVisible} onclick={()=>split=false}>Unified</Button><Button size="sm" variant="ghost" aria-pressed={splitVisible} onclick={()=>split=true}>Split</Button></div>{/if}</div>
  </header>{/if}
  <p class="sr-only">Review the task's attributed changes, compare versions and send a numbered review to its coordinator.</p>
  {#if mode==='compare'&&comparison}<p class="notice">Comparing versions of {comparison.subject} · {comparison.versions?.before.slice(0,8)} → {comparison.versions?.after.slice(0,8)}</p>{/if}
  {#if mode==='since'&&previousReview}<p class="notice">Since the review at {timeLabel(review.latestReview?.at)}. {comparedRows?`${rows.length} changed ${rows.length===1?'file':'files'}.`:'Comparing reviewed versions…'}{#if inactiveSinceReview}{' '}{inactiveSinceReview} reviewed {inactiveSinceReview===1?'change is':'changes are'} now inactive; see the change history.{/if}</p>{/if}
  {#if mode==='all'&&listing?.diffMode==='replayed'&&allRows.some(row=>row.file.perCommit)}<p class="notice">Some files conflict when combined. They are shown per commit.</p>{/if}
  {#if (mode==='all'?listing?.truncated:comparisonsTruncated)}<p class="notice">The file list is truncated. Review the remaining files separately.</p>{/if}
  {#if comparisonProblems.length}<div class="notice" role="alert">{comparisonProblems.join(' · ')}</div>{/if}
  {#if review.loadProblem}<p class="notice" role="alert">{review.loadProblem} <button class="compare-link" onclick={()=>void review.refresh()}>Retry</button></p>{/if}
  <div class="review-body">
   {#if (wide.current||fileListOpen)&&(!tabs||tabs.rail==='changes'||phone.current)}{@render fileRail()}{/if}
   {#if wide.current&&(!tabs||tabs.rail==='changes')}<ChangedFileListResize bind:width={fileListWidth}/>{/if}
   <section class="file-review" aria-label="Selected file changes" bind:clientWidth={diffWidth}>
    {#if !phone.current&&tabs}<CodeTabs blocked={detailsOpen||searchOpen||!!review.editor}/>{/if}
    {#if listProblem}<p class="empty" role="alert">{listProblem} <Button variant="outline" size="sm" onclick={()=>revision++}>Retry</Button></p>
    {:else if !listing||mode!=='all'&&!comparedRows}<p class="empty" role="status">Reading changes…</p>
    {:else if !selected&&linkedDiff&&tabs}<p class="empty" role="status">This file is no longer part of this review. <Button variant="outline" onclick={()=>tabs.close([tabs.active?.id??''])}>Close tab</Button></p>
    {:else if !selected}<p class="empty" role="status">{mode==='since'?(inactiveSinceReview?'No comparable active file changes. Previously reviewed changes are now inactive.':'No file content changed in the selected versions.'):changes.length?'No active file changes in this task.':'No commits have been attributed to this task yet.'}</p>
    {:else}
     {#if phone.current}<div class="phone-file-row"><Button size="icon" variant="ghost" aria-label="Previous file" aria-keyshortcuts="Alt+[" disabled={selectedIndex<=0||!!review.editor} onclick={()=>moveFile(-1)}><ChevronLeftIcon/></Button><span>File {selectedIndex+1} of {rows.length} · {@render delta(selected)}</span><label><input type="checkbox" checked={isFileViewed(selected,review.viewed)} disabled={!selected.file.contentHash||!review.loaded} onchange={event=>void toggleViewed(selected!,event.currentTarget)}/>Viewed</label><Button size="icon" variant="ghost" aria-label="Next file" aria-keyshortcuts="Alt+]" disabled={selectedIndex>=rows.length-1||!!review.editor} onclick={()=>moveFile(1)}><ChevronRightIcon/></Button></div>{:else}<div class="file-header"><div class="file-path"><b>{selected.file.path}</b><p>{selected.file.previousPath?`${selected.file.previousPath} → `:''}{selectedIndex+1} of {rows.length} · {@render delta(selected)}{#if selected.label}{' · '}{selected.label}{/if}</p></div><div class="file-actions"><label><input type="checkbox" checked={isFileViewed(selected,review.viewed)} disabled={!selected.file.contentHash||!review.loaded} onchange={event=>void toggleViewed(selected!,event.currentTarget)}/>Viewed</label><Button size="icon-sm" variant="ghost" aria-label="Previous file" disabled={selectedIndex<=0||!!review.editor} onclick={()=>moveFile(-1)}><ChevronLeftIcon/></Button><Button size="icon-sm" variant="ghost" aria-label="Next file" disabled={selectedIndex>=rows.length-1||!!review.editor} onclick={()=>moveFile(1)}><ChevronRightIcon/></Button></div></div>{/if}
     {#if review.markProblem}<p class="notice" role="alert">{review.markProblem}</p>{/if}
     {#if outdated.length}<details class="outdated-comments"><summary>Earlier comments · {outdated.length} · Outdated lines</summary>{#each outdated as comment (comment.id)}<SavedLineComment {comment} session={review} compact/>{/each}</details>{/if}
     {#if fileProblem}<p class="empty" role="alert">{fileProblem}</p>{:else if !display}<p class="empty" role="status">Reading file…</p>{:else if display.kind==='compare'}
      {#key selected.key}{#await loadCodeComparison()}<p class="empty">Opening diff…</p>{:then {default:CodeComparison}}<CodeComparison {chipSource} phoneHeader bind:phoneActions path={selected.file.path} layout={splitVisible?'split':'unified'} {lineReview} beforeLabel={selected.versions?'Reviewed version':'Before'} afterLabel={selected.versions?'Current version':'After'} before={{content:display.before,truncated:false}} after={{content:display.after,truncated:false}}/>{:catch}<p class="empty" role="alert">Could not load the diff viewer.</p>{/await}{/key}
     {:else if display.kind==='binary'}<p class="empty">Binary or non-text file. No text diff.</p>{:else if display.kind==='patch'}<p class="notice">This file is too large to compare.{display.truncated?' Showing a truncated patch.':''}</p><pre class="plain-patch">{display.patch??'No patch available.'}</pre>{:else if display.kind==='text'}<div class="plain-sides"><pre class="plain-patch">{display.before}</pre><pre class="plain-patch">{display.after}</pre></div>{:else}<p class="empty">This file may contain sensitive material.</p>{/if}
    {/if}
   </section>
   {#if !dock&&timelineOpen&&!review.trayOpen}{@render historyPanel()}{/if}
   <TaskReviewTray session={review} onsend={send} inlineEditor={!!lineReview&&review.editor?.anchor.path===selected?.file.path}/>
  </div>
  {#if phone.current}<footer class="phone-verdict-bar verdict-bar">
   {#if review.status || review.problem || review.meaningful && (!review.stored || review.saving)}<div class="review-status" role="status">{review.problem || review.status || (review.saving?'Saving draft…':'Unsaved draft')}</div>{/if}
   {#if review.meaningful || review.editor}<Button variant="outline" size="sm" aria-expanded={review.trayOpen} disabled={!review.loaded} onclick={()=>{if(dock)dock.open('review');else review.trayOpen=!review.trayOpen;}}>Review · {review.comments.length}</Button>{/if}
   <Button variant="outline" size="sm" class="request-verdict" aria-pressed={review.verdict==='request-changes'} disabled={!review.loaded||!listing||!!listProblem||review.busy} onclick={()=>review.chooseVerdict('request-changes',false)}>Request changes</Button>
   <Button variant="outline" size="sm" class="approve-verdict" aria-pressed={review.verdict==='approve'} disabled={!review.loaded||!listing||!!listProblem||review.busy} onclick={()=>review.chooseVerdict('approve',false)}>Approve</Button>
   {#if chatButton}{@render chatButton()}{/if}
   {#if review.meaningful}<Button size="sm" disabled={!review.canSend} onclick={()=>void send()}>{review.busy?'Sending…':'Send review'}</Button>{/if}
  </footer>{:else}<footer class="verdict-bar"><div class="review-status" role="status">{review.status||(!review.loaded?'Reading review…':review.saving?'Saving draft…':review.meaningful&&review.stored?'Draft saved':review.meaningful?'Unsaved draft':'Review the code at these versions')}</div><Button variant="outline" size="sm" aria-expanded={review.trayOpen} disabled={!review.loaded} onclick={()=>{if(dock)dock.open('review');else review.trayOpen=!review.trayOpen;}}>Review · {review.comments.length}</Button><Button variant="outline" size="sm" class="request-verdict" aria-pressed={review.verdict==='request-changes'} disabled={!review.loaded||!listing||!!listProblem||review.busy} onclick={()=>review.chooseVerdict('request-changes')}>Request changes</Button><Button variant="outline" size="sm" class="approve-verdict" aria-pressed={review.verdict==='approve'} disabled={!review.loaded||!listing||!!listProblem||review.busy} onclick={()=>review.chooseVerdict('approve')}>Approve</Button></footer>{/if}
 </section>{/if}

<style>
 .rail-only-changes{height:100%;overflow:auto;background:var(--chat-surface);min-width:0}.rail-only-changes header{display:flex;align-items:center;gap:4px;padding:8px;font-size:12px;border-bottom:1px solid var(--chat-border)}.rail-only-changes header strong{flex:1}
.review-header{flex:none;background:var(--chat-surface);border-bottom:1px solid var(--chat-border);padding:max(5px,env(safe-area-inset-top)) 12px 7px;display:grid;gap:6px}
 .topline,.title-row,.tools-row,.title{display:flex;align-items:center;gap:8px;min-width:0}
 .topline{gap:6px}
 .spacer{flex:1}
 .code-tabs,.mode-picker{display:flex;align-items:center;gap:3px;background:var(--chat-surface-2);border:1px solid var(--chat-border);border-radius:8px;padding:2px}
 .code-tabs button{padding:5px 9px;font-size:12px;font-weight:600}
 .code-tabs button[aria-current],.mode-picker :global(button[aria-pressed='true']){background:var(--chat-bg);border-radius:6px;box-shadow:inset 0 0 0 1px var(--chat-border)}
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
 .file-rail{flex-basis:min(var(--file-list-width),48vw);border-inline-end:0}
 .history-panel{flex-basis:clamp(14rem,20vw,19rem);border-inline-end:0;border-inline-start:1px solid var(--chat-border)}
 .file-rail header,.history-panel header{display:flex;align-items:center;justify-content:space-between;padding:12px;border-bottom:1px solid var(--chat-border);flex:none}
 .file-rail header strong,.history-panel header strong{font-size:13px}
 .file-rail header p,.history-panel header p,.muted{color:var(--chat-fg-muted);font-size:12px}
 .part-heading{display:flex;align-items:start;justify-content:space-between;gap:4px;padding:4px 4px 7px}
 .part-heading span:first-child{font-size:10px;color:var(--chat-fg-muted)}
 .part-heading h3{font-weight:650;font-size:13px;overflow-wrap:anywhere}
 .part-verdict{font-size:10px;color:var(--chat-fg-muted);text-align:right;max-width:90px}
 .part-verdict[data-verdict='Approved']{color:var(--chat-success)}
 .part-verdict[data-verdict='Approved earlier']{color:var(--chat-warning)}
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
 }
 .history-panel.docked { position:static; flex:1; width:100%; height:100%; border:0; border-radius:0; }
</style>
