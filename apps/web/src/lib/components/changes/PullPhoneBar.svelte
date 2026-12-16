<script lang="ts">
 import { tick } from 'svelte';
 import ArrowLeft from '@lucide/svelte/icons/arrow-left';
 import Search from '@lucide/svelte/icons/search';
 import Ellipsis from '@lucide/svelte/icons/ellipsis';
 import ChevronDown from '@lucide/svelte/icons/chevron-down';
 import Check from '@lucide/svelte/icons/check';
 import CodeTabs from '../files/CodeTabs.svelte';
 import * as Popover from '#lib/components/ui/popover/index.js';
 import type { CodeViewAction } from '#lib/code/phone-code-actions.js';
 /** The one 48 px bar: back, the file with its chevron, find a file and More. It slides away while the code scrolls down. */
 let { title, position, added, removed, sinceReview = false, hidden = false, filesEnabled = true, onback, onfiles, onsearch, actions, tabsOpen = $bindable(false), tabCount = $bindable(0), closeButton = $bindable(null) }: {
  title: string; position: string; added?: number; removed?: number; sinceReview?: boolean; hidden?: boolean; filesEnabled?: boolean;
  onback: () => void; onfiles: () => void; onsearch: () => void; actions: CodeViewAction[]; tabsOpen?: boolean; tabCount?: number; closeButton?: HTMLButtonElement | null;
 } = $props();
 let menuOpen = $state(false);
 async function run(action: CodeViewAction) { menuOpen = false; await tick(); action.run(); }
</script>
<header class="pull-bar" class:hidden data-pull-bar inert={hidden}>
 <button bind:this={closeButton} class="icon" aria-label="Back" onclick={onback}><ArrowLeft size={20}/></button>
 <button class="location" disabled={!filesEnabled} aria-label={`${title}, file ${position}. Choose a changed file`} aria-haspopup="dialog" onclick={onfiles}>
  <span class="filename"><strong>{title}</strong><ChevronDown size={14}/></span>
  <span class="where">{position}{#if added !== undefined && removed !== undefined} · <span class="plus">+{added}</span> <span class="minus">−{removed}</span>{/if}{#if sinceReview} · <span class="since">since my review</span>{/if}</span>
 </button>
 <CodeTabs compact bind:listOpen={tabsOpen} bind:count={tabCount} blocked={menuOpen}/>
 <button class="icon" aria-label="Find a file" title="Find a file" aria-haspopup="dialog" disabled={!filesEnabled} onclick={onsearch}><Search size={20}/></button>
 <Popover.Root bind:open={menuOpen}>
  <Popover.Trigger class="icon" aria-label="More" title="More"><Ellipsis size={22}/></Popover.Trigger>
  <Popover.Content align="end" class="z-[70] w-64 max-w-[calc(100vw-16px)] max-h-[75dvh] overflow-auto gap-0 p-1" aria-label="More">
   {#each actions as action (action.label)}
    <button class="action" aria-pressed={action.pressed} disabled={action.disabled} onclick={() => void run(action)}><span>{action.label}</span>{#if action.pressed}<Check size={16} aria-hidden="true"/>{/if}</button>
   {/each}
  </Popover.Content>
 </Popover.Root>
</header>
<style>
 .pull-bar{position:absolute;inset:0 0 auto 0;z-index:5;display:flex;align-items:center;gap:2px;min-height:calc(48px + env(safe-area-inset-top));padding:env(safe-area-inset-top) 4px 0;background:color-mix(in srgb,var(--chat-bg) 86%,transparent);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);transition:transform .34s cubic-bezier(.2,.8,.2,1)}
 .pull-bar.hidden{transform:translateY(-102%)}
 .pull-bar :global(.icon){display:grid;place-items:center;flex:none;width:40px;height:40px;border-radius:14px;color:var(--chat-fg);transition:background .15s}
 .pull-bar :global(.icon:active),.location:active{background:var(--chat-surface-2)}
 .pull-bar :global(.icon:disabled){opacity:.4}
 .location{min-width:0;flex:1;text-align:left;display:grid;gap:0;padding:4px 6px;border-radius:12px;min-height:44px;align-content:center}
 .filename,.where{display:flex;align-items:center;gap:4px;min-width:0}
 .filename strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px;font-weight:650;line-height:1.25}.filename :global(svg){flex:none;color:var(--chat-fg-muted)}
 .where{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;color:var(--chat-fg-muted)}
 .plus{color:var(--chat-success);font-family:var(--font-mono)}.minus{color:var(--chat-danger);font-family:var(--font-mono)}.since{color:var(--accent-2);font-weight:600}
 .action{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:44px;padding:6px 12px;text-align:left;border-radius:12px;font-size:13.5px}
 .action:hover,.action:focus-visible{background:var(--chat-surface-2)}.action:disabled{opacity:.5}
 @media (prefers-reduced-motion:reduce){.pull-bar{transition-duration:.01ms}}
</style>
