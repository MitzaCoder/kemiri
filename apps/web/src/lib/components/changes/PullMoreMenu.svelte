<script lang="ts">
 import { tick } from 'svelte';
 import Ellipsis from '@lucide/svelte/icons/ellipsis';
 import * as Popover from '#lib/components/ui/popover/index.js';
 /** More in the top bar of a wide pull request: what is rarely needed. Remember this version says when it was last remembered. */
 type Item = { label: string; hint?: string; disabled?: boolean; href?: string; run?: () => void };
 let { items }: { items: Item[] } = $props();
 let open = $state(false);
 async function run(item: Item) { open = false; await tick(); item.run?.(); }
</script>
<Popover.Root bind:open>
 <Popover.Trigger class="more-trigger" aria-label="More" title="More"><Ellipsis size={18}/></Popover.Trigger>
 <Popover.Content align="end" class="z-[70] w-64 max-w-[calc(100vw-16px)] gap-0 p-1" aria-label="More">
  {#each items as item (item.label)}
   {#if item.href}<a class="action" href={item.href} target="_blank" rel="noreferrer" onclick={() => open = false}><span>{item.label}</span></a>
   {:else}<button class="action" disabled={item.disabled} onclick={() => void run(item)}><span>{item.label}</span>{#if item.hint}<small>{item.hint}</small>{/if}</button>{/if}
  {/each}
 </Popover.Content>
</Popover.Root>
<style>
 :global(.more-trigger) { display: grid; place-items: center; flex: none; width: 30px; height: 30px; border-radius: 10px; color: var(--chat-fg-muted); transition: background .18s, color .18s; }
 :global(.more-trigger:hover), :global(.more-trigger[data-state='open']) { background: var(--chat-surface-2); color: var(--chat-fg); }
 .action { display: flex; flex-direction: column; align-items: flex-start; width: 100%; padding: 8px 11px; text-align: left; border-radius: 10px; font-size: 13px; }
 .action:hover, .action:focus-visible { background: var(--chat-surface-2); }
 .action:disabled { opacity: .5; }
 small { font-size: 11px; color: var(--chat-fg-muted); }
</style>
