<script lang="ts">
 import ChevronLeft from '@lucide/svelte/icons/chevron-left';
 import ChevronRight from '@lucide/svelte/icons/chevron-right';
 import MessageSquare from '@lucide/svelte/icons/message-square';
 import Lock from '@lucide/svelte/icons/lock';
 import Check from '@lucide/svelte/icons/check';
 import X from '@lucide/svelte/icons/x';
 /** The floating dock: file stepping and Viewed on the left, Ask and Review on the right; a held review replaces it with Undo. */
 let { index, total, viewed, viewedDisabled = false, onprev, onnext, onviewed, onask, askDot = false, review, onreview, onundo, line, oncomment, onaskline, oncopy, onclearline }: {
  index: number; total: number; viewed: boolean; viewedDisabled?: boolean; onprev: () => void; onnext: () => void; onviewed: (checked: boolean) => void;
  onask: () => void; askDot?: boolean;
  review?: { count: number; posting?: boolean; seconds: number; publishing: boolean; posted: boolean };
  onreview: () => void; onundo: () => void;
  line?: { number: number; canComment: boolean; canAsk: boolean }; oncomment: () => void; onaskline: () => void; oncopy: () => void; onclearline: () => void;
 } = $props();
 let bump = $state(false);
 let lastCount = 0;
 $effect(() => { const count = review?.count ?? 0; if (count > lastCount) { bump = true; setTimeout(() => bump = false, 500); } lastCount = count; });
 let shownLine = $state<number>();
 $effect(() => { if (line) shownLine = line.number; });
 const holding = $derived(!!review && (review.seconds > 0 || review.publishing));
 const ring = $derived(Math.max(0, Math.min(1, (review?.seconds ?? 0) / 10)));
</script>
<div class="pull-dock-wrap" data-pull-dock>
 <div class="line-bar" class:show={!!line} role="toolbar" aria-label="Actions for the selected line" inert={!line}>
  <span>Line {line?.number ?? shownLine}</span>
  {#if line?.canComment !== false && line}<button class="link" onclick={oncomment}>Comment</button>{/if}
  {#if line?.canAsk}<button class="link" onclick={onaskline}>Ask</button>{/if}
  <button class="link" onclick={oncopy}>Copy</button>
  <button class="icon" aria-label="Clear the line" onclick={onclearline}><X size={15}/></button>
 </div>
 <footer class="pull-dock" aria-label="Review actions">
  {#if holding}
   <div class="hold" role="status">
    <svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15"/><circle class="p" cx="18" cy="18" r="15" style:stroke-dashoffset={94.25 * (1 - ring)}/></svg>
    <span>{review?.publishing || (review?.seconds ?? 0) <= 0 ? 'Posting…' : `Posting in ${review?.seconds} s`}</span>
    <span class="grow"></span>
    <button class="pill" disabled={review?.publishing || (review?.seconds ?? 0) <= 0} onclick={onundo}>Undo</button>
   </div>
  {:else}
   <button class="icon step" aria-label="Previous file" title="Previous file (Alt+[)" disabled={index <= 0} onclick={onprev}><ChevronLeft size={20}/></button>
   <button class="viewed" aria-pressed={viewed} disabled={viewedDisabled} onclick={() => onviewed(!viewed)}><span class="tick"><Check size={13} strokeWidth={3}/></span><span>Viewed</span></button>
   <button class="icon step" aria-label="Next file" title="Next file (Alt+])" disabled={index < 0 || index >= total - 1} onclick={onnext}><ChevronRight size={20}/></button>
   <span class="grow"></span>
   <button class="quiet" aria-label="Ask the private reader" onclick={onask}><span class="chat"><MessageSquare size={17}/>{#if askDot}<i class="dot"></i>{/if}</span><span>Ask</span></button>
   {#if review}<button class="review" aria-label={`Your review, ${review.count} draft comments, posting ${review.posting ? 'on' : 'off'}`} onclick={onreview}>
    {#if review.posted && review.count === 0}<Check size={14}/>{:else if review.posting === false}<Lock size={13}/>{/if}
    <span>{review.posted && review.count === 0 ? 'Posted' : 'Review'}</span>{#if review.count}<b class:bump>{review.count}</b>{/if}
   </button>{/if}
  {/if}
 </footer>
</div>
<style>
 .pull-dock-wrap{position:absolute;left:10px;right:10px;bottom:calc(10px + env(safe-area-inset-bottom));z-index:4;display:grid;justify-items:center;gap:8px;pointer-events:none}
 .pull-dock-wrap>*{pointer-events:auto}
 .pull-dock{display:flex;align-items:center;width:100%;height:52px;padding:0 5px;border-radius:26px;background:color-mix(in srgb,var(--chat-surface-2) 82%,transparent);-webkit-backdrop-filter:blur(20px) saturate(1.4);backdrop-filter:blur(20px) saturate(1.4);box-shadow:var(--shadow-lg,0 14px 34px -10px rgb(0 0 0/.5)),inset 0 0 0 1px color-mix(in srgb,var(--chat-fg) 7%,transparent);font-size:13px}
 .pull-dock button{color:var(--chat-fg)}
 .pull-dock button:disabled{opacity:.32}
 .icon{display:grid;place-items:center;flex:none;width:34px;height:48px;border-radius:14px}
 .icon:not(:disabled):active{background:var(--chat-surface)}
 .step{width:40px}
 .grow{flex:1}
 .viewed{display:inline-flex;align-items:center;gap:6px;height:44px;padding:0 7px 0 5px;border-radius:14px;font-weight:600;color:var(--chat-fg-muted)!important;transition:color .25s}
 .viewed:active{background:var(--chat-surface)}
 .tick{width:20px;height:20px;border-radius:50%;display:grid;place-items:center;box-shadow:inset 0 0 0 1.6px var(--chat-fg-muted);color:transparent;transition:background .28s,box-shadow .28s,color .2s,transform .28s cubic-bezier(.3,1.6,.5,1)}
 .viewed[aria-pressed=true]{color:var(--chat-fg)!important}
 .viewed[aria-pressed=true] .tick{background:var(--chat-success);box-shadow:inset 0 0 0 1.6px var(--chat-success);color:var(--chat-bg);transform:scale(1.06)}
 .quiet{display:inline-flex;align-items:center;gap:5px;height:44px;padding:0 8px;border-radius:14px;font-weight:600}
 .quiet:active{background:var(--chat-surface)}
 .chat{position:relative;display:grid}
 .dot{position:absolute;top:-2px;right:-3px;width:7px;height:7px;border-radius:50%;background:#c026d3;box-shadow:0 0 0 2px var(--chat-surface-2)}
 .review{display:inline-flex;align-items:center;gap:5px;height:40px;padding:0 11px;margin-left:2px;border-radius:20px;white-space:nowrap;font-weight:650;color:var(--accent-2)!important;background:color-mix(in srgb,var(--accent-2) 16%,transparent);transition:transform .15s}
 .review:active{transform:scale(.97)}
 .review b{min-width:18px;height:18px;padding:0 5px;border-radius:9px;display:grid;place-items:center;font-size:11px;background:var(--accent-2);color:var(--chat-bg)}
 .review b.bump{animation:bump .5s cubic-bezier(.3,1.7,.5,1)}
 @keyframes bump{40%{transform:scale(1.5)}}
 .hold{display:flex;align-items:center;gap:10px;width:100%;padding:0 4px 0 8px;font-weight:600}
 .hold svg{width:26px;height:26px;transform:rotate(-90deg)}
 .hold circle{fill:none;stroke-width:3;stroke:var(--chat-surface)}
 .hold circle.p{stroke:var(--accent-2);stroke-linecap:round;stroke-dasharray:94.25;transition:stroke-dashoffset 1s linear}
 .pill{display:inline-flex;align-items:center;height:36px;padding:0 15px;border-radius:999px;font-weight:650;background:color-mix(in srgb,var(--accent-2) 15%,transparent)}
 .line-bar{display:flex;align-items:center;height:44px;padding:0 4px 0 14px;border-radius:22px;background:color-mix(in srgb,var(--chat-surface-2) 82%,transparent);-webkit-backdrop-filter:blur(20px);backdrop-filter:blur(20px);box-shadow:var(--shadow-lg,0 14px 34px -10px rgb(0 0 0/.5)),inset 0 0 0 1px color-mix(in srgb,var(--chat-fg) 7%,transparent);font-size:12.5px;white-space:nowrap;opacity:0;transform:translateY(10px) scale(.96);pointer-events:none;transition:opacity .22s,transform .3s cubic-bezier(.2,.9,.3,1.2)}
 .line-bar.show{opacity:1;transform:none;pointer-events:auto}
 .line-bar>span{color:var(--chat-fg-muted);margin-right:4px}
 .link{padding:0 10px;min-height:44px;font-weight:650;color:var(--accent-2)}
 .line-bar .icon{width:40px;height:40px;color:var(--chat-fg-muted)}
 @media (prefers-reduced-motion:reduce){.pull-dock *,.line-bar{transition-duration:.01ms!important;animation-duration:.01ms!important}.hold circle.p{transition-duration:1s!important}}
</style>
