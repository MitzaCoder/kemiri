<script lang="ts">
 import MessageSquare from '@lucide/svelte/icons/message-square';
 import Lock from '@lucide/svelte/icons/lock';
 import Check from '@lucide/svelte/icons/check';
 import type { PullDockState } from './PullDraftPanel.svelte';
 /**
  * Ask and Review in the top bar of a wide pull request, the same two doors as the phone dock. Review carries the draft
  * count (it bumps when one is added) and a lock while posting is off. A held review replaces both with the Undo ring,
  * then Review reads Posted.
  */
 let { showAsk = true, askPressed = false, askDot = false, onask, review, reviewPressed = false, onreview }: {
  showAsk?: boolean; askPressed?: boolean; askDot?: boolean; onask: () => void; review?: PullDockState; reviewPressed?: boolean; onreview: () => void;
 } = $props();
 let bump = $state(false);
 let lastCount = 0;
 $effect(() => { const count = review?.count ?? 0; let timer: ReturnType<typeof setTimeout> | undefined; if (count > lastCount) { bump = true; timer = setTimeout(() => bump = false, 500); } lastCount = count; return () => clearTimeout(timer); });
 const holding = $derived(!!review && (review.seconds > 0 || review.publishing));
 const ring = $derived(Math.max(0, Math.min(1, (review?.seconds ?? 0) / 10)));
 const postedIdle = $derived(!!review && review.posted && review.count === 0);
</script>
{#if holding && review}
 <div class="hold" role="status" data-pull-hold>
  <svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15"/><circle class="p" cx="18" cy="18" r="15" style:stroke-dashoffset={94.25 * (1 - ring)}/></svg>
  <span>{review.publishing || review.seconds <= 0 ? 'Posting…' : `Posting in ${review.seconds} s`}</span>
  <button class="undo" disabled={review.publishing || review.seconds <= 0} onclick={() => review?.undo()}>Undo</button>
 </div>
{:else}
 {#if showAsk}<button class="ask" aria-pressed={askPressed} title="Ask the private reader (Alt+A)" onclick={onask}><span class="chat"><MessageSquare size={15}/>{#if askDot}<i class="dot" aria-label="New in chat"></i>{/if}</span>Ask</button>{/if}
 {#if review}<button class="review" aria-pressed={reviewPressed} aria-label={`Your review, ${review.count} draft comments, posting ${review.posting ? 'on' : 'off'}`} onclick={onreview}>
  {#if postedIdle}<Check size={14}/>{:else if review.posting === false}<Lock size={13}/>{/if}
  <span>{postedIdle ? 'Posted' : 'Review'}</span>{#if review.count && !postedIdle}<b class:bump>{review.count}</b>{/if}
 </button>{/if}
{/if}
<style>
 button { white-space: nowrap; }
 .ask { display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 9px; border-radius: 9px; font-size: 12px; font-weight: 600; color: var(--chat-fg-muted); transition: background .18s, color .18s; }
 .ask:hover, .ask[aria-pressed='true'] { background: var(--chat-surface-2); color: var(--chat-fg); }
 .chat { position: relative; display: grid; }
 .dot { position: absolute; top: -3px; right: -4px; width: 7px; height: 7px; border-radius: 50%; background: var(--agent-tone, #c026d3); box-shadow: 0 0 0 2px var(--chat-surface); }
 .review { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 11px; border-radius: 15px; font-weight: 650; font-size: 12.5px; color: var(--accent-2); background: color-mix(in srgb, var(--accent-2) 14%, transparent); transition: background .2s, transform .15s; }
 .review:active { transform: scale(.97); }
 .review[aria-pressed='true'] { background: color-mix(in srgb, var(--accent-2) 26%, transparent); }
 .review b { min-width: 17px; height: 17px; padding: 0 5px; border-radius: 9px; display: grid; place-items: center; font-size: 10.5px; background: var(--accent-2); color: var(--chat-bg); }
 .review b.bump { animation: bump .5s cubic-bezier(.3,1.7,.5,1); }
 @keyframes bump { 40% { transform: scale(1.5); } }
 .hold { display: inline-flex; align-items: center; gap: 8px; font-weight: 600; font-size: 12.5px; white-space: nowrap; }
 .hold svg { width: 22px; height: 22px; transform: rotate(-90deg); }
 .hold circle { fill: none; stroke-width: 3.4; stroke: var(--chat-surface-2); }
 .hold circle.p { stroke: var(--accent-2); stroke-linecap: round; stroke-dasharray: 94.25; transition: stroke-dashoffset 1s linear; }
 .undo { display: inline-flex; align-items: center; height: 32px; padding: 0 14px; border-radius: 999px; font-weight: 650; font-size: 12.5px; color: var(--accent-2); background: color-mix(in srgb, var(--accent-2) 14%, transparent); }
 .undo:disabled { opacity: .4; }
 @media (prefers-reduced-motion: reduce) { .review b.bump { animation-duration: .01ms; } .hold circle.p { transition-duration: 1s; } }
</style>
