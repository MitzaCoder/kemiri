<script lang="ts">
 import type { TourStep } from '@kemiri/protocol';
 let { step, commit }: { step: TourStep; commit: string } = $props();
</script>
<aside class="saved-quote" aria-label="Saved code quote">
 <header><strong>As written</strong><span title={commit}>{commit.slice(0, 12)}</span></header>
 {#if step.at}<p title={step.at.path}>{step.at.path}:{step.at.lines[0]}–{step.at.lines[1]}</p>{/if}
 <pre>{step.pin?.quote ?? 'No saved quote.'}</pre>
</aside>
<style>
 .saved-quote{display:flex;flex-direction:column;min-width:0;min-height:0;background:var(--chat-surface);border-inline-end:1px solid var(--chat-border);border-top:2px solid var(--chat-warning);flex:0 0 38%;overflow:hidden}
 header{display:flex;justify-content:space-between;align-items:center;gap:5px;padding:7px 10px;font-size:11px;background:color-mix(in oklab,var(--chat-warning) 9%,var(--chat-surface));color:var(--chat-fg-muted)}header strong{color:var(--chat-warning)}p{font:10px var(--font-mono);padding:5px 10px;overflow-wrap:anywhere;color:var(--chat-fg-muted)}pre{font:12px/1.5 var(--font-mono);padding:8px 10px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;flex:1;margin:0}
 @media(max-width:640px){.saved-quote{flex:0 0 auto;max-height:44%;border-inline-end:0;border-bottom:1px solid var(--chat-border)}header{padding:4px 8px}p{padding:2px 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}pre{padding:4px 8px;font-size:11px}}
</style>
