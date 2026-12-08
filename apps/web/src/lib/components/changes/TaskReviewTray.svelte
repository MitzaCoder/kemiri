<script lang="ts">
 import { useCodeDock } from '#lib/code/code-dock.js';
 import { untrack } from 'svelte';
 const dock = useCodeDock();
 $effect(() => dock?.register('review', panel));
 $effect(() => { if (dock && session.trayOpen) untrack(() => { session.trayOpen = false; dock.open('review'); }); });
 import { tick } from 'svelte';
 import { MediaQuery } from 'svelte/reactivity';
 import XIcon from '@lucide/svelte/icons/x';
 import { Button } from '#lib/components/ui/button/index.js';
 import type { TaskReviewSession } from '#lib/code/task-review-session.svelte.js';
 import type { TaskCodeReviewVerdict } from '@kemiri/protocol';
 import LineReviewCard from '../review/LineReviewCard.svelte';
 import SavedLineComment from '../review/SavedLineComment.svelte';
 let { session, onsend, inlineEditor }: { session: TaskReviewSession; onsend: () => Promise<void>; inlineEditor: boolean } = $props();
 const phone = new MediaQuery('(max-width: 640px)');
 const choices: { value: TaskCodeReviewVerdict; label: string }[] = [{value:'comment',label:'Comment'},{value:'request-changes',label:'Request changes'},{value:'approve',label:'Approve'}];

 let panelClose = $state<HTMLButtonElement|null>(null);
 let trayOpener: HTMLElement|undefined;
 $effect(() => { if(phone.current && session.trayOpen && panelClose){trayOpener=document.activeElement instanceof HTMLElement?document.activeElement:undefined;panelClose.focus();} });
 let sheet = $state<HTMLElement>();
 $effect(() => { if (phone.current && session.editor && sheet) sheet.focus({preventScroll:true}); });
 async function dismiss() { await session.flush(); if (session.stored) { session.trayOpen = false; dock?.close(); await tick(); if (phone.current) trayOpener?.focus(); } }
</script>
{#snippet panel()}
 <aside class="task-review-tray" class:docked={!!dock} aria-label="Review draft">
  <header><div><h2>Review</h2><p>{session.comments.length} {session.comments.length === 1 ? 'comment' : 'comments'} · {session.saving ? 'Saving…' : session.stored ? 'Saved on the backend' : 'Unsaved changes'}</p></div><Button bind:ref={panelClose} size="icon" variant="ghost" aria-label="Close review draft" onclick={() => void dismiss()}><XIcon /></Button></header>
  <div class="tray-content">
   <div class="verdicts" role="group" aria-label="Review verdict">
    {#each choices as choice}<Button variant="outline" size="sm" aria-pressed={session.verdict === choice.value} disabled={session.busy} onclick={() => session.chooseVerdict(choice.value)}>{choice.label}</Button>{/each}
   </div>
   {#if session.verdict === 'approve'}<p class="review-note">Approves the code at these versions. Closing the task is a separate step.</p>{:else if session.verdict === 'request-changes'}<p class="review-note">The coordinator receives this review and passes it to the worker.</p>{/if}
   {#if session.earlierDraft}<div class="notice" role="status">This draft is for earlier versions. Check the current changes before sending.<Button variant="outline" size="sm" onclick={() => session.useCurrentVersions()}>Use current versions</Button></div>{/if}
   {#if session.editor && !phone.current && (!inlineEditor || session.editor.outdated)}<LineReviewCard {session} commentId={session.editor.id} />{/if}
   {#if session.editor && !phone.current && inlineEditor && !session.editor.outdated}<button class="continue" onclick={() => document.querySelector<HTMLElement>('[data-code-review-inline] textarea')?.focus()}>Continue comment in code</button>{/if}
   {#each session.comments as comment, index (comment.id)}<div><p class="draft-number">Draft comment {index+1}</p><SavedLineComment {comment} {session} compact /></div>{/each}
   {#if !session.comments.length}<p class="review-note">Use Comment or a line number to add a note to the code.</p>{/if}
   <label class="overall">Overall note<textarea bind:value={session.overall} disabled={session.busy} rows="3" maxlength="4000" placeholder="Anything about the whole review?"></textarea></label>
  </div>
  <footer>
   {#if session.problem}<p role="alert" class="text-xs text-(--chat-danger)">{session.problem}</p>{/if}
   {#if session.conflict}<Button variant="outline" onclick={() => void session.refresh(true)}>Reload shared draft</Button>{:else if session.problem && !session.stored && !session.saving}<Button variant="outline" onclick={() => void session.flush()}>Retry save</Button>{/if}
   {#if !phone.current || session.meaningful}<Button disabled={!session.canSend} onclick={() => void onsend()}>{session.busy ? 'Sending…' : 'Send review'}</Button>{/if}
   <p>Goes to the task's coordinator as feedback. Nothing is sent until Send review.</p>
  </footer>
 </aside>
{/snippet}
{#if !dock && session.trayOpen}{@render panel()}{/if}
{#if phone.current && session.editor}
 <div class="comment-scrim"></div>
 <!-- svelte-ignore a11y_no_noninteractive_tabindex (focus the editor sheet without opening the keyboard) -->
 <section class="phone-editor" aria-label="Comment on a code line" tabindex="0" bind:this={sheet}><LineReviewCard {session} commentId={session.editor.id} /></section>
{/if}
<style>
 .task-review-tray{flex:0 0 clamp(17rem,25vw,24rem);min-height:0;display:flex;flex-direction:column;background:var(--chat-surface);border-inline-start:1px solid var(--chat-border);z-index:5}
 header{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border-bottom:1px solid var(--chat-border)}
 h2{font-size:14px;font-weight:650}
 header p,footer p,.review-note,.draft-number{font-size:12px;color:var(--chat-fg-muted)}
 .tray-content{min-height:0;flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:12px}
 .verdicts{display:flex;flex-wrap:wrap;gap:4px}
 .verdicts :global(button[aria-pressed='true']){border-color:var(--accent-2);background:var(--chat-surface-2);color:var(--accent-2)}
 .notice{display:grid;gap:6px;border:1px solid var(--chat-border);background:var(--chat-surface-2);padding:8px;border-radius:8px;font-size:12px;color:var(--chat-warning)}
 .draft-number{padding-bottom:4px}
 .overall{font-size:12px;font-weight:600}
 .overall textarea{display:block;width:100%;font-weight:400;resize:vertical;border:1px solid var(--chat-border);border-radius:7px;padding:8px;margin-top:5px;background:var(--chat-bg);color:var(--chat-fg)}
 .continue{text-align:left;text-decoration:underline;color:var(--accent-2);font-size:12px}
 footer{flex:none;border-top:1px solid var(--chat-border);padding:10px 12px;display:grid;gap:6px}
 footer p{font-size:11px}
 @media(max-width:760px ){
  .task-review-tray{position:absolute;inset:auto 0 0;max-height:82dvh;height:min(38rem,82dvh);border:1px solid var(--chat-border);border-radius:14px 14px 0 0;z-index:8;padding-bottom:env(safe-area-inset-bottom)}
 .task-review-tray :global(button){min-height:40px}
 .overall textarea{font-size:16px}}
 .comment-scrim{position:absolute;inset:0;background:#0006;z-index:10}
 .phone-editor{position:absolute;inset:auto 0 0;z-index:11;max-height:86%;overflow:auto;padding:6px 6px max(6px,env(safe-area-inset-bottom));background:var(--chat-surface);border-radius:14px 14px 0 0}
 .task-review-tray.docked { position:static; width:100%; flex:1; height:100%; max-height:none; border:0; border-radius:0; z-index:auto; }
</style>
