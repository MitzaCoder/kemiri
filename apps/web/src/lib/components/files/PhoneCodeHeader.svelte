<script lang="ts">
 import { tick } from 'svelte';
 import CodeTabs from './CodeTabs.svelte';
 import X from '@lucide/svelte/icons/x';
 import Search from '@lucide/svelte/icons/search';
 import Ellipsis from '@lucide/svelte/icons/ellipsis';
 import ChevronDown from '@lucide/svelte/icons/chevron-down';
 import BookOpen from '@lucide/svelte/icons/book-open';
 import FileCode from '@lucide/svelte/icons/file-code';
 import Check from '@lucide/svelte/icons/check';
 import * as Popover from '#lib/components/ui/popover/index.js';
 import type { CodeViewAction } from '#lib/code/phone-code-actions.js';
 let { title, subtitle, checkoutState = 'neutral', ondetails, onsearch, onclose, closeLabel, actions, closeButton = $bindable(null), detailsOpen = false, primaryAction }: {
  title: string; subtitle: string; checkoutState?: 'neutral' | 'clean' | 'dirty'; ondetails: () => void; onsearch: () => void; onclose: () => void;
  closeLabel: string; actions: CodeViewAction[]; closeButton?: HTMLButtonElement | null; detailsOpen?: boolean; primaryAction?: CodeViewAction;
 } = $props();
 let menuOpen = $state(false);
 async function run(action: CodeViewAction) { menuOpen = false; await tick(); action.run(); }
</script>
<header class="phone-code-header">
 <button bind:this={closeButton} class="icon" aria-label={closeLabel} onclick={onclose}><X size={20}/></button>
 <button class="location" aria-label={`${title}, ${subtitle}, opens location and source`} aria-haspopup="dialog" aria-expanded={detailsOpen} onclick={ondetails}>
  <span class="filename"><strong>{title}</strong><ChevronDown size={14}/></span>
  <span class="source"><span class="dot" data-state={checkoutState} aria-hidden="true"></span><span>{subtitle}</span></span>
 </button>
 {#if primaryAction}<button class="icon" aria-label={primaryAction.label} title={primaryAction.label} onclick={primaryAction.run}>{#if primaryAction.label==='Show source'}<FileCode size={19}/>{:else}<BookOpen size={19}/>{/if}</button>{/if}
 <CodeTabs compact blocked={detailsOpen||menuOpen}/>
 <button class="icon" aria-label="Go to file" title="Go to file" aria-haspopup="dialog" onclick={onsearch}><Search size={20}/></button>
 <Popover.Root bind:open={menuOpen}>
  <Popover.Trigger class="icon" aria-label="Code view actions" title="More actions"><Ellipsis size={22}/></Popover.Trigger>
  <Popover.Content align="end" class="z-[70] w-64 max-w-[calc(100vw-16px)] max-h-[75dvh] overflow-auto gap-0 p-1" aria-label="Code view actions">
   {#each actions as action (action.label)}
    <button class="action" aria-pressed={action.pressed} aria-keyshortcuts={action.shortcut} disabled={action.disabled} onclick={() => void run(action)}><span>{action.label}</span>{#if action.pressed}<Check size={16} aria-hidden="true"/>{/if}</button>
   {/each}
  </Popover.Content>
 </Popover.Root>
</header>
<style>
 .phone-code-header{display:flex;align-items:center;flex:none;gap:2px;padding: max(3px,env(safe-area-inset-top)) 4px 3px;background:var(--chat-surface);border-bottom:1px solid var(--chat-border);min-height:56px}
 .phone-code-header :global(.icon){display:grid;place-items:center;flex:none;width:44px;min-height:48px;border-radius:8px;color:var(--chat-fg)}
 .location{min-width:0;flex:1;text-align:left;display:grid;gap:2px;padding:4px;min-height:48px;align-content:center}
 .filename,.source{display:flex;align-items:center;gap:5px;min-width:0}
 .filename strong,.source>span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .filename strong{font-size:15px;font-weight:650}.filename :global(svg){flex:none;color:var(--chat-fg-muted)}
 .source{font-size:11px;color:var(--chat-fg-muted)}.dot{width:7px;height:7px;border-radius:50%;flex:none;background:var(--chat-fg-muted)}
 .dot[data-state=clean]{background:var(--chat-success)}.dot[data-state=dirty]{background:var(--chat-warning)}
 .action{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:44px;padding:6px 12px;text-align:left;border-radius:6px;font-size:13px}
 .action:hover,.action:focus-visible{background:var(--chat-surface-2)}.action:disabled{opacity:.5}
</style>
