<script module lang="ts">
 import type { PullDraftAnchor } from '@kemiri/protocol';
 /** What the phone dock and the wide top bar read from the draft, and the doors they open into it. */
 export type PullDockState = { count: number; posting?: boolean; seconds: number; publishing: boolean; posted: boolean; canComment: boolean; error: string; openReview: () => void; openComment: (anchor: PullDraftAnchor) => void; openReply: (threadId: string) => void; undo: () => void };
</script>
<script lang="ts">
 import { useCodeDock } from '#lib/code/code-dock.js';
 import { untrack } from 'svelte';
 const dock = useCodeDock();
 $effect(() => { if (phone) return; return dock?.register('review', draftContent); });
 $effect(() => {if(dock&&open&&!phone)untrack(()=>dock.open('review'));});
 import { onMount } from 'svelte';
 import type { HarnessClient } from '@kemiri/client';
 import type { PullDraftItem, PullDraftState, PullReviewPreview, PullReviewSnapshot, PullReviewSource, PullReviewReadFileResponse, PullReviewVerdict } from '@kemiri/protocol';
 import { Button } from '#lib/components/ui/button/index.js';
 import PhoneCodeSheet from '../files/PhoneCodeSheet.svelte';
  let { client,projectId,source,review,backendName,path,file,mode,requestedAnchor,requestedThread,open=$bindable(false),draftItems=$bindable([]),onposted,phone=false,dockState=$bindable(),onsettings }: {
  client:HarnessClient;projectId:string;source:PullReviewSource;review:PullReviewSnapshot;backendName:string;path?:string;file?:PullReviewReadFileResponse;mode:'all'|'since';requestedAnchor?:PullDraftAnchor;requestedThread?:{id:string};open?:boolean;draftItems?:PullDraftItem[];onposted?:()=>void;phone?:boolean;dockState?:PullDockState;onsettings?:()=>void;
 }=$props();
 let draftState=$state.raw<PullDraftState>(); let preview=$state.raw<PullReviewPreview>();let previewOpen=$state(false);let busy=$state(false);let error=$state('');let now=$state(Date.now());
 let reviewOpen=$state(false);let editorSheet=$state(false);$effect(()=>{editorSheet=!!editorKind&&phone;});$effect(()=>{if(phone&&!editorSheet&&untrack(()=>editorKind))editorKind=undefined;});let changeLines=$state(false);let reading=false;let readGeneration=0;let body=$state('');let replacement=$state('');let suggest=$state(false);let summary=$state('');let verdict=$state<PullReviewVerdict>('COMMENT');let side=$state<'before'|'after'>('after');let start=$state(1);let end=$state(1);let threadId=$state('');let editing=$state<string>();let editorKind=$state<'line'|'reply'|undefined>();
 const target=$derived({projectId,source,account:review.account,version:review.version});
 const submission=$derived(draftState?.submission);const holding=$derived(submission?.state==='holding');const locked=$derived(holding||submission?.state==='publishing'||submission?.state==='uncertain');const stale=$derived(!!draftState&&(draftState.draft.version.head!==review.version.head||draftState.draft.version.base!==review.version.base));const seconds=$derived(holding?Math.min(10,Math.max(0,Math.ceil((Date.parse(submission!.undoUntil)-now)/1000))):0);
 const lines=$derived((file?.[side]?.text??'').split(/\r\n|\r|\n/));const quote=$derived(lines.slice(start-1,end).join('\n'));
 
 $effect(()=>{const items=stale?[]:draftState?.draft.items??[];if(JSON.stringify(items)!==JSON.stringify(draftItems))draftItems=items;});
 const itemCount=$derived(draftState?.draft.items.length??0);
 function apply(next:PullDraftState) {now=Date.now();const was=draftState?.submission?.state;const changed=next.draft.revision!==draftState?.draft.revision;draftState=next;if(changed){summary=next.draft.summary;verdict=next.draft.verdict;}if(was!=='posted'&&next.submission?.state==='posted')onposted?.();if(next.submission?.state==='holding'||next.submission?.state==='publishing'){open=false;previewOpen=false;reviewOpen=false;}}
 async function reload(){if(busy||reading)return;reading=true;const generation=readGeneration;try{const fresh=await client.readPullDraft(target);if(!busy&&generation===readGeneration)apply(fresh);}catch(e){error=e instanceof Error?e.message:'Could not read the draft.';}finally{reading=false;}}
 onMount(()=>{void reload();const timer=setInterval(()=>{now=Date.now();if(!busy&&(holding||submission?.state==='publishing'||(!editorKind&&summary===draftState?.draft.summary&&verdict===draftState?.draft.verdict&&!previewOpen)))void reload();},700);return()=>clearInterval(timer);});
 $effect(()=>{review.version.head;review.version.base;void reload();});
 $effect(()=>{const anchor=requestedAnchor;if(anchor){untrack(()=>{if(!phone)dock?.open('review');});open=!phone;editorKind='line';changeLines=false;side=anchor.side;start=anchor.startLine;end=anchor.endLine;body='';suggest=false;replacement='';editing=undefined;}});
 $effect(()=>{const id=requestedThread?.id;if(id){untrack(()=>{if(!phone)dock?.open('review');});open=!phone;editorKind='reply';threadId=id;body='';suggest=false;editing=undefined;}});
 $effect(()=>{dockState={count:itemCount,posting:draftState?.posting,seconds,publishing:submission?.state==='publishing',posted:submission?.state==='posted',canComment:!!draftState&&!locked&&!stale&&mode==='all'&&!!file&&(!!file.before||!!file.after),error,openReview:()=>{if(phone)reviewOpen=true;else{open=true;dock?.open('review');}void reload();},openComment:anchor=>{if(!phone){dock?.open('review');open=true;}else open=false;editorKind='line';changeLines=false;side=anchor.side;start=anchor.startLine;end=anchor.endLine;body='';suggest=false;replacement='';editing=undefined;},openReply:id=>addReply(id),undo};});
 async function run(action:()=>Promise<void>){if(busy)return;readGeneration++;busy=true;error='';try{await action();}catch(e){error=e instanceof Error?e.message:'Could not save the review.';}finally{busy=false;}}
 async function save(items:PullDraftItem[],nextSummary=summary,nextVerdict=verdict){if(!draftState)return;apply(await client.savePullDraft({...target,expectedRevision:draftState.draft.revision,items,summary:nextSummary,verdict:nextVerdict}));}
 function addLine(){if(!file||!path||mode!=='all')return;dock?.open('review');open=true;editorKind='line';side=file.after?'after':'before';start=1;end=1;body='';suggest=false;replacement='';editing=undefined;}
 function addReply(id:string){open=!phone;editorKind='reply';threadId=id;body='';suggest=false;editing=undefined;}
 function addResolution(id:string,resolved:boolean){if(!draftState)return;void run(async()=>{await save([...draftState!.draft.items.filter(item=>item.kind!=='resolve'||item.threadId!==id),{kind:'resolve',id:crypto.randomUUID(),threadId:id,resolved}]);});}
 function edit(item:PullDraftItem){if(item.kind==='line'){if(item.anchor.path!==path){error='Open the drafted file to edit its lines.';return;}editorKind='line';side=item.anchor.side;start=item.anchor.startLine;end=item.anchor.endLine;body=item.body;suggest=item.suggestion!==undefined;replacement=item.suggestion??'';editing=item.id;}else if(item.kind==='reply'){editorKind='reply';threadId=item.threadId;body=item.body;editing=item.id;}}
 function saveItem(){if(!draftState||!editorKind)return;const id=editing??crypto.randomUUID();let item:PullDraftItem;if(editorKind==='reply')item={kind:'reply',id,threadId,body};else if(path&&file&&start>0&&end>=start&&end<=lines.length)item={kind:'line',id,anchor:{path,side,startLine:start,endLine:end,quote},body,...(suggest?{suggestion:replacement}:{})};else return;void run(async()=>{await save([...draftState!.draft.items.filter(row=>row.id!==id),item]);editorKind=undefined;editing=undefined;});}
 function openPreview(){void run(async()=>{if(!draftState)return;if(summary!==draftState.draft.summary||verdict!==draftState.draft.verdict)await save(draftState.draft.items);preview=await client.previewPullReview({...target,expectedRevision:draftState!.draft.revision});open=false;previewOpen=true;});}
 function submit(){if(!preview)return;void run(async()=>{apply(await client.submitPullReview({...target,previewId:preview!.id,submissionId:crypto.randomUUID()}));preview=undefined;});}
 function undo(){if(!submission)return;void run(async()=>{apply(await client.cancelPullReview({...target,submissionId:submission!.id}));preview=undefined;});}
</script>
{#snippet draftContent()}
 <div class="flex min-h-full flex-col gap-3 p-3">
 <p class="text-xs text-(--chat-fg-muted)">Nothing is posted until you submit. Drafts are saved on this backend.</p>
 {#if error}<p role="alert" class="text-(--chat-warning)">{error}</p>{/if}
 {#if draftState}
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
  <div class="flex gap-2"><Button variant="outline" disabled={locked||stale||busy} onclick={()=>void run(()=>save(draftState!.draft.items))}>Save summary</Button></div>
  <div class="review-foot">
   {#if submission?.message && submission.state!=='posted' && !holding}<p role="status" class="text-xs text-(--chat-warning)">{submission.message}</p>{/if}
   {#if submission?.state==='posted'&&!draftState.draft.items.length}<p class="text-sm text-(--chat-fg-muted)">Posted as {review.account}.</p>{#if submission.url}<a class="underline text-sm" href={submission.url} target="_blank" rel="noreferrer">View on GitHub ↗</a>{/if}
   {:else if draftState.posting}<p class="text-xs text-(--chat-fg-muted)">{holding?'Posting shortly. Undo is in the top bar.':`Posts as ${review.account} from ${backendName}. You can undo for ten seconds.`}</p><Button disabled={locked||stale||busy} onclick={openPreview}>Preview and submit</Button>
   {:else}<p class="text-xs text-(--chat-fg-muted)">🔒 Posting to GitHub is off for this project. Your drafts stay on this backend. Turn on Allow posting reviews to GitHub in Project settings → Tickets and pull requests.</p><div class="flex gap-2"><Button variant="outline" onclick={()=>onsettings?.()}>Turn posting on</Button><Button disabled>Submit…</Button></div>{/if}
   {#if submission && submission.state!=='posted' && !holding}<button class="receipt" onclick={()=>{preview=undefined;previewOpen=true;}}>Receipt · {submission.state}</button>{/if}
  </div>
 {/if}
</div>
{/snippet}
{#if !dock&&!phone}<PhoneCodeSheet bind:open title="Private pull request draft">{@render draftContent()}</PhoneCodeSheet>{/if}
{#snippet phoneReview()}
 {#if error}<p role="alert" class="note warn">{error}</p>{/if}
 {#if !draftState}<p class="note">Reading your draft…</p>{:else}
  {#if stale}<p class="note warn">This draft belongs to an earlier head. It cannot be posted from this version.</p><button class="link" disabled={busy||locked} onclick={()=>void run(()=>save([], '', 'COMMENT'))}>Discard earlier draft</button>{/if}
  {#if submission&&!locked&&submission.state!=='posted'&&submission.message}<p class="note">{submission.message}</p>{/if}
  <h3 class="lab">Comments · {draftState.draft.items.length}</h3>
  {#each draftState.draft.items as item (item.id)}<div class="item" aria-label="Private draft item">
   <p class="who">{item.kind==='line'?`${item.anchor.path.split('/').at(-1)} · line ${item.anchor.startLine}${item.anchor.endLine!==item.anchor.startLine?`–${item.anchor.endLine}`:''}${item.anchor.side==='before'?' · before':''}`:item.kind==='reply'?'Reply to a thread':item.resolved?'Resolve a thread when I submit':'Unresolve a thread when I submit'}</p>
   {#if item.kind!=='resolve'}<p class="body">{item.body}</p>{/if}{#if item.kind==='line'&&item.suggestion!==undefined}<pre>Suggested replacement: {item.suggestion}</pre>{/if}
   <div class="acts">{#if item.kind!=='resolve'}<button class="link" disabled={locked||stale||busy} onclick={()=>edit(item)}>Edit</button>{/if}<button class="link dim" disabled={locked||busy||stale} onclick={()=>void run(()=>save(draftState!.draft.items.filter(row=>row.id!==item.id)))}>Remove</button></div>
  </div>{:else}<p class="note">No comments yet. Tap a line in the code to add one.</p>{/each}
  {#if review.threads.length}<h3 class="lab">On GitHub · {review.threads.filter(thread=>!thread.resolved).length} open {review.threads.filter(thread=>!thread.resolved).length===1?'thread':'threads'}</h3>
   {#each review.threads as thread (thread.id)}<div class="item"><p class="who">{thread.path.split('/').at(-1)} · {thread.comments[0]?.author??'Unknown'}{thread.resolved?' · resolved':''}</p><p class="body">{thread.comments[0]?.body??''}</p><div class="acts"><button class="link" disabled={locked||stale} onclick={()=>addReply(thread.id)}>Draft reply</button><button class="link dim" disabled={busy||locked||stale} onclick={()=>addResolution(thread.id,!thread.resolved)}>{thread.resolved?'Unresolve':'Resolve'} when I submit</button></div></div>{/each}{/if}
  <h3 class="lab">Summary</h3><textarea class="field" rows="2" placeholder="Add a summary (optional)" aria-label="Review summary" bind:value={summary} disabled={locked||stale}></textarea>
  <h3 class="lab">Verdict</h3>
  <div class="segm" role="group" aria-label="Verdict">{#each [['COMMENT','Comment'],['APPROVE','Approve'],['REQUEST_CHANGES','Request changes']] as [value,label] (value)}<button aria-pressed={verdict===value} disabled={locked||stale||(value!=='COMMENT'&&(review.author===review.account||review.state!=='OPEN'))} onclick={()=>verdict=value as PullReviewVerdict}>{label}</button>{/each}</div>
  {#if summary!==draftState.draft.summary||verdict!==draftState.draft.verdict}<button class="link" disabled={locked||stale||busy} onclick={()=>void run(()=>save(draftState!.draft.items))}>Save summary and verdict</button>{/if}
  <div class="foot">
   {#if submission?.state==='posted'&&!draftState.draft.items.length}
    <p class="note">Posted as {review.account}. Tap to see it on GitHub.</p>{#if submission.url}<a class="pill" href={submission.url} target="_blank" rel="noreferrer">View on GitHub ↗</a>{/if}
   {:else if draftState.posting}
    <p class="note">Posts as {review.account} from {backendName}. You can undo for ten seconds.</p><button class="pill solid" disabled={locked||stale||busy} onclick={openPreview}>Preview and submit</button>
   {:else}
    <p class="note">🔒 Posting to GitHub is off for this project. Your drafts stay on this backend.</p>
    <button class="pill" onclick={()=>{reviewOpen=false;onsettings?.();}}>Turn posting on</button><button class="pill solid" disabled>Submit…</button>
   {/if}
  </div>
 {/if}
{/snippet}
{#if phone}
 <PhoneCodeSheet bind:open={reviewOpen} title="Your review">{@render phoneReview()}</PhoneCodeSheet>
 <PhoneCodeSheet bind:open={editorSheet} title={editorKind==='reply'?'Draft a reply':`Comment on line ${start}${end!==start?`–${end}`:''}`}>
  <p class="note">Saved as a private draft</p>
  {#if editorKind==='reply'}<p class="quote">{review.threads.find(thread=>thread.id===threadId)?.comments[0]?.body??''}</p>{:else if quote}<pre class="quote">{quote}</pre>{/if}
  <textarea class="field" rows="3" placeholder={editorKind==='reply'?'Write your reply':'Write your comment'} aria-label={editorKind==='reply'?'Draft reply':'Draft comment'} bind:value={body}></textarea>
  {#if editorKind==='line'}
   <label class="check"><input type="checkbox" bind:checked={suggest}/>Suggest an edit</label>{#if suggest}<textarea class="field font-mono" rows="3" aria-label="Replacement" bind:value={replacement}></textarea>{/if}
   <button class="link dim" onclick={()=>changeLines=!changeLines}>{changeLines?'Keep these lines':'Change lines'}</button>
   {#if changeLines}<div class="range"><label>Side<select class="field" bind:value={side}><option value="before" disabled={!file?.before}>Before</option><option value="after" disabled={!file?.after}>After</option></select></label><label>First<input class="field" type="number" min="1" max={lines.length} bind:value={start}/></label><label>Last<input class="field" type="number" min={start} max={lines.length} bind:value={end}/></label></div>{/if}
  {/if}
  {#if error}<p role="alert" class="note warn">{error}</p>{/if}
  <button class="pill solid" disabled={busy||locked||stale||(!body.trim()&&!suggest)} onclick={saveItem}>Save to draft</button>
 </PhoneCodeSheet>
{/if}
<PhoneCodeSheet bind:open={previewOpen} title={submission?.state==='posted'?'Review posted':'Submit review to GitHub'}>
 {#if error}<p role="alert" class="text-(--chat-warning)">{error}</p>{/if}
 {#if holding||submission?.state==='publishing'}<div role="status" class="rounded-xl border border-(--chat-border) bg-(--chat-surface-2) p-4 space-y-3"><p class="font-semibold">{holding&&seconds>0?`Posting in ${seconds} seconds`:'Preparing review…'}</p><p>{submission?.message}</p><Button disabled={!holding||busy||seconds===0} onclick={undo}>Undo</Button></div>
 {:else if submission&&['posted','uncertain','not-posted','cancelled'].includes(submission.state)&&!preview}<p role="status">{submission.message}</p>{#if submission.url}<a class="underline" href={submission.url} target="_blank" rel="noreferrer">View posted review on GitHub ↗</a>{/if}{#if submission.failedResolves?.length}<p>{submission.failedResolves.length} thread resolutions were not confirmed.</p>{/if}
 {:else if preview}<p class="text-sm">Posting as <strong>{preview.account}</strong> · {backendName}</p><p class="text-xs">Commit {preview.version.head.slice(0,12)} · {preview.verdict.replaceAll('_',' ')}</p><h3 class="font-semibold">Exactly what will post</h3>
 {#each preview.items as item (item.id)}<div class="rounded border border-(--chat-border) p-2 space-y-1"><p class="font-medium text-sm">{item.kind} · {item.location}</p><p class="whitespace-pre-wrap break-words">{item.body}</p>{#if item.notice}<p class="text-xs text-(--chat-warning)">{item.notice}</p>{/if}</div>{/each}
 <h3 class="font-semibold">Review summary</h3><p class="whitespace-pre-wrap break-words">{preview.summary||'No summary'}</p><p class="text-xs text-(--chat-fg-muted)">Nothing leaves the backend for ten seconds after Submit.</p><Button disabled={busy} onclick={submit}>Submit {preview.verdict==='APPROVE'?'approval':preview.verdict==='REQUEST_CHANGES'?'request changes':'comment'}</Button>{/if}
</PhoneCodeSheet>
<style>
 .review-foot{position:sticky;bottom:0;display:grid;gap:8px;margin:auto -12px -12px;padding:10px 12px 12px;border-top:1px solid var(--chat-border);background:var(--chat-surface)}
 .receipt{justify-self:start;font-size:12px;color:var(--chat-fg-muted);text-decoration:underline}
 .lab{margin:14px 0 4px;font-size:11.5px;font-weight:650;letter-spacing:.02em;text-transform:uppercase;color:var(--chat-fg-muted)}
 .item{padding:9px 12px 2px;border-radius:14px;background:var(--chat-surface-2);font-size:13px}.item .who{font-size:11.5px;color:var(--chat-fg-muted)}.item .body{margin:3px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}.item pre{white-space:pre-wrap;margin:3px 0 0;font-size:12px}
 .acts{display:flex;gap:2px;margin:2px 0 0 -8px}
 .link{padding:0 8px;min-height:44px;border-radius:10px;font-weight:650;color:var(--accent-2)}.link.dim{color:var(--chat-fg-muted)}.link:disabled{opacity:.4}
 .note{font-size:12.5px;color:var(--chat-fg-muted);margin:0}.note.warn{color:var(--chat-warning)}
 .field{display:block;width:100%;min-height:44px;padding:11px 12px;border:0;border-radius:14px;background:var(--chat-surface-2);font-size:14px;resize:none}
 .segm{display:flex;gap:2px;padding:3px;border-radius:999px;background:var(--chat-surface-2)}.segm button{flex:1;min-height:40px;padding:0 6px;border-radius:999px;font:600 12.5px var(--font-sans);color:var(--chat-fg-muted);white-space:nowrap;transition:background .2s,color .2s}.segm button[aria-pressed=true]{background:var(--chat-bg);color:var(--chat-fg)}.segm button:disabled{opacity:.4}
 .foot{position:sticky;bottom:-16px;display:grid;gap:8px;margin:8px -16px -16px;padding:10px 14px 16px;background:var(--chat-surface)}
 .pill{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border-radius:999px;font:650 13px var(--font-sans);color:var(--accent-2);background:color-mix(in srgb,var(--accent-2) 15%,transparent)}.pill.solid{color:var(--chat-bg);background:var(--accent-2)}.pill:disabled{opacity:.4;background:var(--chat-surface-2);color:var(--chat-fg-muted)}
 .quote{margin:0;padding:8px 12px;border-radius:12px;background:var(--chat-surface-2);font:11.5px/1.5 var(--font-mono);white-space:pre-wrap;overflow-wrap:anywhere}
 .check{display:flex;align-items:center;gap:8px;min-height:44px}.range{display:flex;gap:8px}.range label{flex:1}
 .draft-input{display:block;width:100%;min-height:40px;padding:8px;border:1px solid var(--chat-border);border-radius:6px;background:var(--chat-surface-2);font-size:14px}label{display:block;font-size:13px}</style>
