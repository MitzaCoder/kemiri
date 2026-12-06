<script lang="ts">
 import type { PullReviewNotesResponse } from '@kemiri/protocol';
 import { Button } from '#lib/components/ui/button/index.js';
 let { response, busy, canStart, onstart, onfile }: { response: PullReviewNotesResponse; busy: boolean; canStart: boolean; onstart: () => void; onfile: (path: string) => void } = $props();
 const read = $derived(response.read);
</script>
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
<style>
 .agent-read { border:1px solid var(--chat-border); border-inline-start:3px solid #8b5cf6; border-radius:8px; margin:5px 8px; overflow:auto; max-height: min(40vh, 280px); flex:none; font-size:13px; background:var(--chat-surface); }
 summary { padding:7px 10px; font-weight:650; cursor:pointer; }
 .agent-content { padding:0 10px 8px; display:grid; gap:6px; overflow-wrap:anywhere; }
 h3 { font-weight:600; }
 li { display:grid; margin:3px 0; }
 li button { text-align:left; text-decoration:underline; font-family:monospace; }
</style>
