<script lang="ts">
 import { useCodeDock } from '#lib/code/code-dock.js';
 import { untrack } from 'svelte';
 const dock = useCodeDock();
 $effect(() => dock?.register('review', draftContent));
 $effect(() => {if(dock&&open)untrack(()=>dock.open('review'));});
 import { onMount } from 'svelte';
 import type { HarnessClient } from '@kemiri/client';
 import type { PullDraftAnchor, PullDraftItem, PullDraftState, PullReviewPreview, PullReviewSnapshot, PullReviewSource, PullReviewReadFileResponse, PullReviewVerdict } from '@kemiri/protocol';
 import { Button } from '#lib/components/ui/button/index.js';
 import PhoneCodeSheet from '../files/PhoneCodeSheet.svelte';
 let { client,projectId,source,review,backendName,path,file,mode,requestedAnchor,requestedThread,open=$bindable(false),draftItems=$bindable([]),onposted }: {
  client:HarnessClient;projectId:string;source:PullReviewSource;review:PullReviewSnapshot;backendName:string;path?:string;file?:PullReviewReadFileResponse;mode:'all'|'since';requestedAnchor?:PullDraftAnchor;requestedThread?:{id:string};open?:boolean;draftItems?:PullDraftItem[];onposted?:()=>void;
 }=$props();
 let draftState=$state.raw<PullDraftState>(); let preview=$state.raw<PullReviewPreview>();let previewOpen=$state(false);let busy=$state(false);let error=$state('');let now=$state(Date.now());
 let reading=false;let readGeneration=0;let body=$state('');let replacement=$state('');let suggest=$state(false);let summary=$state('');let verdict=$state<PullReviewVerdict>('COMMENT');let side=$state<'before'|'after'>('after');let start=$state(1);let end=$state(1);let threadId=$state('');let editing=$state<string>();let editorKind=$state<'line'|'reply'|undefined>();
 const target=$derived({projectId,source,account:review.account,version:review.version});
 const submission=$derived(draftState?.submission);const holding=$derived(submission?.state==='holding');const locked=$derived(holding||submission?.state==='publishing'||submission?.state==='uncertain');const stale=$derived(!!draftState&&(draftState.draft.version.head!==review.version.head||draftState.draft.version.base!==review.version.base));const seconds=$derived(holding?Math.min(10,Math.max(0,Math.ceil((Date.parse(submission!.undoUntil)-now)/1000))):0);
 const lines=$derived((file?.[side]?.text??'').split(/\r\n|\r|\n/));const quote=$derived(lines.slice(start-1,end).join('\n'));
 
 $effect(()=>{const items=stale?[]:draftState?.draft.items??[];if(JSON.stringify(items)!==JSON.stringify(draftItems))draftItems=items;});
 const itemCount=$derived(draftState?.draft.items.length??0);
 function apply(next:PullDraftState) {now=Date.now();const was=draftState?.submission?.state;const changed=next.draft.revision!==draftState?.draft.revision;draftState=next;if(changed){summary=next.draft.summary;verdict=next.draft.verdict;}if(was!=='posted'&&next.submission?.state==='posted')onposted?.();if(next.submission?.state==='holding'||next.submission?.state==='publishing'){open=false;previewOpen=true;}}
 async function reload(){if(busy||reading)return;reading=true;const generation=readGeneration;try{const fresh=await client.readPullDraft(target);if(!busy&&generation===readGeneration)apply(fresh);}catch(e){error=e instanceof Error?e.message:'Could not read the draft.';}finally{reading=false;}}
 onMount(()=>{void reload();const timer=setInterval(()=>{now=Date.now();if(!busy&&(holding||submission?.state==='publishing'||(!editorKind&&summary===draftState?.draft.summary&&verdict===draftState?.draft.verdict&&!previewOpen)))void reload();},700);return()=>clearInterval(timer);});
 $effect(()=>{review.version.head;review.version.base;void reload();});
 $effect(()=>{const anchor=requestedAnchor;if(anchor){untrack(()=>dock?.open('review'));open=true;editorKind='line';side=anchor.side;start=anchor.startLine;end=anchor.endLine;body='';suggest=false;replacement='';editing=undefined;}});
 $effect(()=>{const id=requestedThread?.id;if(id){untrack(()=>dock?.open('review'));open=true;editorKind='reply';threadId=id;body='';suggest=false;editing=undefined;}});
 async function run(action:()=>Promise<void>){if(busy)return;readGeneration++;busy=true;error='';try{await action();}catch(e){error=e instanceof Error?e.message:'Could not save the review.';}finally{busy=false;}}
 async function save(items:PullDraftItem[],nextSummary=summary,nextVerdict=verdict){if(!draftState)return;apply(await client.savePullDraft({...target,expectedRevision:draftState.draft.revision,items,summary:nextSummary,verdict:nextVerdict}));}
 function addLine(){if(!file||!path||mode!=='all')return;dock?.open('review');open=true;editorKind='line';side=file.after?'after':'before';start=1;end=1;body='';suggest=false;replacement='';editing=undefined;}
 function addReply(id:string){open=true;editorKind='reply';threadId=id;body='';suggest=false;editing=undefined;}
 function addResolution(id:string,resolved:boolean){if(!draftState)return;void run(async()=>{await save([...draftState!.draft.items.filter(item=>item.kind!=='resolve'||item.threadId!==id),{kind:'resolve',id:crypto.randomUUID(),threadId:id,resolved}]);});}
 function edit(item:PullDraftItem){if(item.kind==='line'){if(item.anchor.path!==path){error='Open the drafted file to edit its lines.';return;}editorKind='line';side=item.anchor.side;start=item.anchor.startLine;end=item.anchor.endLine;body=item.body;suggest=item.suggestion!==undefined;replacement=item.suggestion??'';editing=item.id;}else if(item.kind==='reply'){editorKind='reply';threadId=item.threadId;body=item.body;editing=item.id;}}
 function saveItem(){if(!draftState||!editorKind)return;const id=editing??crypto.randomUUID();let item:PullDraftItem;if(editorKind==='reply')item={kind:'reply',id,threadId,body};else if(path&&file&&start>0&&end>=start&&end<=lines.length)item={kind:'line',id,anchor:{path,side,startLine:start,endLine:end,quote},body,...(suggest?{suggestion:replacement}:{})};else return;void run(async()=>{await save([...draftState!.draft.items.filter(row=>row.id!==id),item]);editorKind=undefined;editing=undefined;});}
 function openPreview(){void run(async()=>{if(!draftState)return;if(summary!==draftState.draft.summary||verdict!==draftState.draft.verdict)await save(draftState.draft.items);preview=await client.previewPullReview({...target,expectedRevision:draftState!.draft.revision});open=false;previewOpen=true;});}
 function submit(){if(!preview)return;void run(async()=>{apply(await client.submitPullReview({...target,previewId:preview!.id,submissionId:crypto.randomUUID()}));preview=undefined;});}
 function undo(){if(!submission)return;void run(async()=>{apply(await client.cancelPullReview({...target,submissionId:submission!.id}));preview=undefined;});}
</script>
<div class="flex flex-wrap items-center gap-2 border-b border-(--chat-border) px-2 py-1 text-sm">
 <Button size="sm" variant="outline" onclick={()=>{open=true;dock?.open('review');void reload();}}>Private draft · {itemCount}</Button>
 <Button size="sm" variant="outline" disabled={!draftState||locked||stale||mode!=='all'||!file||(!file.before&&!file.after)} onclick={addLine}>Draft comment</Button>
 <Button size="sm" disabled={!draftState?.posting||locked||stale||busy} onclick={()=>{open=true;openPreview();}}>Submit review…</Button>
 {#if holding}<Button size="sm" variant="outline" onclick={undo} disabled={busy||seconds===0}>Undo ({seconds}s)</Button>{/if}
 {#if submission && !locked}<Button size="sm" variant="ghost" onclick={()=>{preview=undefined;previewOpen=true;}}>Receipt · {submission.state}</Button>{/if}
 {#if error&&!open&&!previewOpen}<p role="alert" class="text-xs text-(--chat-warning)">{error}</p>{/if}
 {#if !draftState?.posting}<span class="text-xs text-(--chat-fg-muted)">Posting off</span>{/if}
</div>
{#snippet draftContent()}
 <div class="space-y-3 p-3">
 <p class="text-xs text-(--chat-fg-muted)">Nothing is posted until Submit review. Drafts are saved on this backend.</p>
 {#if error}<p role="alert" class="text-(--chat-warning)">{error}</p>{/if}
 {#if draftState}
  {#if !draftState.posting}<p class="text-sm">Posting is off. Enable Allow posting reviews to GitHub in Project settings → Tickets and pull requests.</p>{/if}
  {#if stale}<p role="status">This draft belongs to an earlier head. It cannot be posted from this version.</p><Button variant="outline" disabled={busy||locked} onclick={()=>void run(()=>save([], '', 'COMMENT'))}>Discard earlier draft</Button>{/if}
  {#each draftState.draft.items as item (item.id)}<div class="rounded border border-(--chat-border) p-2 space-y-1" aria-label="Private draft item">
   <p class="font-medium text-sm">{item.kind==='line'?`${item.anchor.path} · ${item.anchor.side} ${item.anchor.startLine}–${item.anchor.endLine}`:item.kind==='reply'?'Reply to thread':item.resolved?'Resolve thread':'Unresolve thread'}</p>
   {#if item.kind!=='resolve'}<p class="whitespace-pre-wrap break-words">{item.body}</p>{/if}{#if item.kind==='line'&&item.suggestion!==undefined}<pre class="whitespace-pre-wrap break-words">Suggested replacement: {item.suggestion}</pre>{/if}
   <div class="flex gap-2">{#if item.kind!=='resolve'}<Button size="sm" variant="ghost" disabled={locked||stale||busy} onclick={()=>edit(item)}>Edit</Button>{/if}<Button size="sm" variant="ghost" disabled={locked||busy||stale} onclick={()=>void run(()=>save(draftState!.draft.items.filter(row=>row.id!==item.id)))}>Remove</Button></div>
  </div>{/each}
  {#if editorKind==='line'}<div class="rounded border border-(--chat-border) p-3 space-y-2"><h3 class="font-semibold">Draft line comment · {path}</h3><div class="flex gap-2"><label class="flex-1">Side<select class="draft-input" bind:value={side}><option value="before" disabled={!file?.before}>Before</option><option value="after" disabled={!file?.after}>After</option></select></label><label>First line<input class="draft-input w-20" type="number" min="1" max={lines.length} bind:value={start}/></label><label>Last line<input class="draft-input w-20" type="number" min={start} max={lines.length} bind:value={end}/></label></div><pre class="max-h-28 overflow-auto whitespace-pre-wrap text-xs">{quote}</pre></div>{/if}
  {#if editorKind}<label>{editorKind==='reply'?'Draft reply':'Draft comment'}<textarea class="draft-input" rows="3" bind:value={body}></textarea></label>{#if editorKind==='line'}<label class="flex gap-2"><input type="checkbox" bind:checked={suggest}/>Suggest an edit</label>{#if suggest}<label>Replacement<textarea class="draft-input font-mono" rows="3" bind:value={replacement}></textarea></label>{/if}{/if}<div class="flex gap-2"><Button disabled={busy||locked||stale||(!body.trim()&&!suggest)} onclick={saveItem}>Save private draft</Button><Button variant="ghost" onclick={()=>editorKind=undefined}>Cancel</Button></div>{/if}
  {#if review.threads.length}<h3 class="font-semibold">GitHub threads</h3>{#each review.threads as thread (thread.id)}<div class="rounded border border-(--chat-border) p-2"><p class="text-sm">{thread.path} · {thread.resolved?'Resolved':'Unresolved'}</p><p class="text-xs break-words">{thread.comments[0]?.body??''}</p><div class="flex flex-wrap gap-1"><Button size="sm" variant="ghost" disabled={locked||stale} onclick={()=>addReply(thread.id)}>Draft reply</Button><Button size="sm" variant="ghost" disabled={busy||locked||stale} onclick={()=>addResolution(thread.id,!thread.resolved)}>{thread.resolved?'Unresolve':'Resolve'} when I submit</Button></div></div>{/each}{/if}
  <label>Review summary<textarea class="draft-input" rows="3" bind:value={summary} disabled={locked||stale}></textarea></label>
  <label>Verdict<select class="draft-input" bind:value={verdict} disabled={locked||stale}><option value="COMMENT">Comment</option><option value="APPROVE" disabled={review.author===review.account||review.state!=="OPEN"}>Approve</option><option value="REQUEST_CHANGES" disabled={review.author===review.account||review.state!=="OPEN"}>Request changes</option></select></label>
  <div class="flex gap-2"><Button variant="outline" disabled={locked||stale||busy} onclick={()=>void run(()=>save(draftState!.draft.items))}>Save summary</Button><Button disabled={!draftState.posting||locked||stale||busy} onclick={openPreview}>Preview submit</Button></div>
 {/if}
</div>
{/snippet}
{#if !dock}<PhoneCodeSheet bind:open title="Private pull request draft">{@render draftContent()}</PhoneCodeSheet>{/if}
<PhoneCodeSheet bind:open={previewOpen} title={submission?.state==='posted'?'Review posted':'Submit review to GitHub'}>
 {#if error}<p role="alert" class="text-(--chat-warning)">{error}</p>{/if}
 {#if holding||submission?.state==='publishing'}<div role="status" class="rounded-xl border border-(--chat-border) bg-(--chat-surface-2) p-4 space-y-3"><p class="font-semibold">{holding&&seconds>0?`Posting in ${seconds} seconds`:'Preparing review…'}</p><p>{submission?.message}</p><Button disabled={!holding||busy||seconds===0} onclick={undo}>Undo</Button></div>
 {:else if submission&&['posted','uncertain','not-posted','cancelled'].includes(submission.state)&&!preview}<p role="status">{submission.message}</p>{#if submission.url}<a class="underline" href={submission.url} target="_blank" rel="noreferrer">View posted review on GitHub ↗</a>{/if}{#if submission.failedResolves?.length}<p>{submission.failedResolves.length} thread resolutions were not confirmed.</p>{/if}
 {:else if preview}<p class="text-sm">Posting as <strong>{preview.account}</strong> · {backendName}</p><p class="text-xs">Commit {preview.version.head.slice(0,12)} · {preview.verdict.replaceAll('_',' ')}</p><h3 class="font-semibold">Exactly what will post</h3>
 {#each preview.items as item (item.id)}<div class="rounded border border-(--chat-border) p-2 space-y-1"><p class="font-medium text-sm">{item.kind} · {item.location}</p><p class="whitespace-pre-wrap break-words">{item.body}</p>{#if item.notice}<p class="text-xs text-(--chat-warning)">{item.notice}</p>{/if}</div>{/each}
 <h3 class="font-semibold">Review summary</h3><p class="whitespace-pre-wrap break-words">{preview.summary||'No summary'}</p><p class="text-xs text-(--chat-fg-muted)">Nothing leaves the backend for ten seconds after Submit.</p><Button disabled={busy} onclick={submit}>Submit {preview.verdict==='APPROVE'?'approval':preview.verdict==='REQUEST_CHANGES'?'request changes':'comment'}</Button>{/if}
</PhoneCodeSheet>
<style>.draft-input{display:block;width:100%;min-height:40px;padding:8px;border:1px solid var(--chat-border);border-radius:6px;background:var(--chat-surface-2);font-size:14px}label{display:block;font-size:13px}</style>
