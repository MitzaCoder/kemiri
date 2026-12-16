<script lang="ts">
 import type { PullReviewNotesResponse } from '@kemiri/protocol';
 import { Button } from '#lib/components/ui/button/index.js';
 import Sparkles from '@lucide/svelte/icons/sparkles';
 import ChevronDown from '@lucide/svelte/icons/chevron-down';
 import ChevronRight from '@lucide/svelte/icons/chevron-right';
 let { response, busy, canStart, onstart, onfile, phone = false, path, fileCount = 0, onopen }: { response: PullReviewNotesResponse; busy: boolean; canStart: boolean; onstart: () => void; onfile: (path: string) => void; phone?: boolean; path?: string; fileCount?: number; onopen?: () => void } = $props();
 const read = $derived(response.read);
 let open = $state(false);
 const ready = $derived(read?.status === 'ready' && !response.stale);
 const rank = $derived(read ? read.risks.findIndex(risk => risk.path === path) : -1);
 const ordinal = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10 > 3 ? 0 : n % 10]);
</script>
{#if phone}
 <!-- One line above the code: closed it says what it is, opened it names where the code goes, once read it gives this file's place in the order. -->
 <div class="agent-line" class:running={read?.status === 'running'} data-agent-line>
  {#if ready}
   <button class="head" onclick={() => onopen?.()} aria-label="Open the read order"><Sparkles size={15}/><b>{rank >= 0 ? `Read this ${ordinal(rank + 1)}` : 'Low risk'}</b><span>{rank >= 0 ? read?.risks[rank]?.reason : 'The agent left no notes here.'}</span><ChevronRight size={15}/></button>
  {:else if read?.status === 'running'}
   <div class="head" role="status"><Sparkles size={15}/><b>Reading {fileCount} changed {fileCount === 1 ? 'file' : 'files'}…</b></div><div class="shimmer"></div>
  {:else}
   <button class="head" aria-expanded={open} onclick={() => open = !open}><Sparkles size={15}/><b>{read?.status === 'failed' ? 'Pre-read did not finish' : response.stale && read ? 'Pre-read is out of date' : 'Pre-read with agent'}</b><span>private</span><span class="chev" class:flip={open}><ChevronDown size={15}/></span></button>
   {#if open}<div class="more">
    {#if read?.status === 'failed'}<p role="alert" class="text-(--chat-danger)">{read.error}</p>{/if}
    {#if response.stale && read}<p>A newer version is available. Refresh, then read again.</p>{/if}
    <p>{response.model ? `Changed code is sent to ${response.model}. Nothing runs and nothing is posted.` : 'Configure a worker model first.'}</p>
    <button class="pill" disabled={busy || !canStart || !response.model} onclick={onstart}><Sparkles size={14}/>Start pre-read</button>
   </div>{/if}
  {/if}
 </div>
{:else}
<details open class="agent-read">
 <summary>Agent pre-read · private {#if read?.status === 'ready'} · {read.notes.filter(note => note.status === 'open').length} open notes{/if}</summary>
 <div class="agent-content">
  {#if response.stale}<p class="font-semibold">Stale · a newer version is available. Refresh and read again.</p>{/if}
  {#if read?.status === 'running'}<p role="status">Agent is reading changed files…</p>{:else if read?.status === 'ready'}
   <p>{read.summary}</p>
   {#if read.risks.length}<h3>Risk map · read in this order</h3><ol>{#each read.risks as risk, index}<li><button onclick={() => onfile(risk.path)}>{index + 1}. {risk.path}</button><span>{risk.reason}</span></li>{/each}</ol>{/if}
   {#if response.stale}<p>{read.notes.length} notes on the earlier version. They cannot be accepted.</p>{/if}
  {:else if read?.error}<p role="alert">{read.error}</p>{/if}
  <p class="text-xs text-(--chat-fg-muted)">{read ? `${read.model} · ${read.version.head.slice(0, 8)} · ` : ''}Tests not run. No code execution or posting.</p>
  {#if !read || read.status === 'failed' || response.stale}
   <Button size="sm" variant="outline" disabled={busy || !canStart || !response.model || read?.status === 'running'} onclick={onstart}>Pre-read with agent</Button>
   <p class="text-xs text-(--chat-fg-muted)">{response.model ? `Changed code is sent to ${response.model}.` : 'Configure a worker model first.'}</p>
  {/if}
 </div>
</details>
{/if}
<style>
 .agent-read { border:1px solid var(--chat-border); border-inline-start:3px solid #8b5cf6; border-radius:8px; margin:5px 8px; overflow:auto; max-height: min(40vh, 280px); flex:none; font-size:13px; background:var(--chat-surface); }
 summary { padding:7px 10px; font-weight:650; cursor:pointer; }
 .agent-content { padding:0 10px 8px; display:grid; gap:6px; overflow-wrap:anywhere; }
 h3 { font-weight:600; }
 li { display:grid; margin:3px 0; }
 li button { text-align:left; text-decoration:underline; font-family:monospace; }
 .agent-line { --tone:var(--agent-tone,#c026d3); flex:none; margin:0 8px 6px; border-radius:14px; background:color-mix(in srgb,var(--tone) 8%,transparent); font:12.5px/1.4 var(--font-sans); overflow:hidden; }
 .head { display:flex; align-items:center; gap:8px; width:100%; min-height:40px; padding:0 10px 0 11px; text-align:left; }
 .head :global(svg:first-child) { color:var(--tone); flex:none; }
 .head b { font-weight:650; white-space:nowrap; }
 .head span { color:var(--chat-fg-muted); flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
 .head :global(svg:last-child), .chev { color:var(--chat-fg-muted); flex:none; }
 .chev { display:grid; flex:none!important; transition:transform .3s; }.chev.flip { transform:rotate(180deg); }
 .more { display:grid; gap:8px; padding:0 12px 12px 37px; color:var(--chat-fg-muted); animation:open .34s cubic-bezier(.2,.8,.2,1) both; }
 .more p { margin:0; }
 @keyframes open { from { opacity:0; transform:translateY(-4px); } }
 .pill { display:inline-flex; align-items:center; gap:6px; justify-self:start; height:36px; padding:0 15px; border-radius:999px; font-weight:650; color:var(--tone); background:color-mix(in srgb,var(--tone) 16%,transparent); }
 .pill:disabled { opacity:.4; }
 .running .head :global(svg:first-child) { animation:pulse 1.4s ease-in-out infinite; }
 @keyframes pulse { 50% { opacity:.35; transform:scale(.86); } }
 .shimmer { height:2px; margin:0 12px 9px 37px; border-radius:2px; background:linear-gradient(90deg,transparent,var(--tone),transparent); background-size:50% 100%; background-repeat:no-repeat; animation:shim 1.5s ease-in-out infinite; }
 @keyframes shim { from { background-position:-60% 0; } to { background-position:160% 0; } }
 @media (prefers-reduced-motion:reduce) { .more, .running .head :global(svg:first-child), .shimmer { animation-duration:.01ms; } .chev { transition-duration:.01ms; } }
</style>
