<script lang="ts">
 import type { PullReviewNotesResponse } from '@kemiri/protocol';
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
 <!-- The wide card lives in the Overview: closed it offers the pre-read, while reading it pulses, once read it gives the summary and the reading order. -->
 <section class="agent-card" class:running={read?.status === 'running'} aria-label="Agent pre-read" data-agent-card>
  {#if read?.status === 'running'}
   <div class="card-head" role="status"><Sparkles size={15}/>Reading {fileCount} changed {fileCount === 1 ? 'file' : 'files'}…</div><div class="shimmer wide"></div>
  {:else if ready && read}
   <div class="card-head"><Sparkles size={15}/>Pre-read <span>· private · {read.notes.filter(note => note.status === 'open').length} open {read.notes.filter(note => note.status === 'open').length === 1 ? 'note' : 'notes'}</span></div>
   <p class="sum">{read.summary}</p>
   {#if read.risks.length}<h3 class="lab">Read in this order</h3><ol class="order">{#each read.risks as risk, index (risk.path)}<li><button onclick={() => onfile(risk.path)}><b>{index + 1}</b><span><span class="name">{risk.path.split('/').at(-1)}</span><small>{risk.reason}</small></span></button></li>{/each}</ol>{/if}
   <p class="fine">{read.model} · {read.version.head.slice(0, 8)} · Tests not run. No code execution or posting.</p>
  {:else}
   <div class="card-head"><Sparkles size={15}/>{read?.status === 'failed' ? 'Pre-read did not finish' : response.stale && read ? 'Pre-read is out of date' : 'Pre-read with agent'} <span>· private</span></div>
   {#if read?.status === 'failed'}<p role="alert" class="text-(--chat-danger)">{read.error}</p>{/if}
   {#if response.stale && read}<p>A newer version is available. Refresh, then read again.</p>{/if}
   <p class="note">{response.model ? `Changed code is sent to ${response.model}. Nothing runs and nothing is posted.` : 'Configure a worker model first.'}</p>
   <button class="pill" disabled={busy || !canStart || !response.model} onclick={onstart}><Sparkles size={14}/>Start pre-read</button>
  {/if}
 </section>
{/if}
<style>
 .agent-card { --tone:var(--agent-tone,#c026d3); margin:0 0 20px; padding:14px 16px; border-radius:16px; background:color-mix(in srgb,var(--tone) 8%,transparent); font:13px/1.5 var(--font-sans); overflow-wrap:anywhere; animation:open .4s cubic-bezier(.2,.8,.2,1) both; }
 .card-head { display:flex; align-items:center; gap:7px; font-weight:650; }
 .card-head :global(svg) { color:var(--tone); flex:none; }
 .card-head span { font-weight:500; color:var(--chat-fg-muted); }
 .agent-card p { margin:6px 0 10px; color:var(--chat-fg-muted); line-height:1.55; }
 .agent-card p.sum { color:var(--chat-fg); }
 .agent-card p.fine { margin:6px 0 0; font-size:11.5px; }
 .lab { margin:14px 0 4px; font-size:11px; font-weight:650; letter-spacing:.04em; text-transform:uppercase; color:var(--chat-fg-muted); }
 .order { list-style:none; display:grid; gap:1px; margin:2px -8px 6px; padding:0; }
 .order button { display:flex; gap:10px; width:100%; padding:7px 8px; border-radius:10px; text-align:left; transition:background .18s; }
 .order button:hover { background:color-mix(in srgb,var(--tone) 9%,transparent); }
 .order b { flex:none; width:20px; height:20px; border-radius:50%; display:grid; place-items:center; font-size:11px; background:color-mix(in srgb,var(--tone) 16%,transparent); color:var(--tone); }
 .order .name { font:600 12.5px var(--font-mono); }
 .order small { display:block; color:var(--chat-fg-muted); font-size:12px; line-height:1.45; }
 .agent-card.running .card-head :global(svg) { animation:pulse 1.4s ease-in-out infinite; }
 .shimmer.wide { margin:10px 0 2px; }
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
 @media (prefers-reduced-motion:reduce) { .more, .running .head :global(svg:first-child), .shimmer, .agent-card, .agent-card.running .card-head :global(svg) { animation-duration:.01ms; } .chev { transition-duration:.01ms; } }
</style>
