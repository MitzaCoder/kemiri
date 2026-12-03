<script lang="ts">
 import type { Snippet } from 'svelte';
 import * as Dialog from '#lib/components/ui/dialog/index.js';
 import X from '@lucide/svelte/icons/x';
 import { tick } from 'svelte';
 let { open = $bindable(false), title, children, onfocus }: { open?: boolean; title: string; children: Snippet; onfocus?: () => void } = $props();
</script>
<Dialog.Root bind:open>
 <Dialog.Content showCloseButton={false} class="flex flex-col gap-0 rounded-t-2xl rounded-b-none inset-x-0 bottom-0 top-auto w-full max-w-none max-h-[87dvh] translate-x-0 translate-y-0 p-0 overflow-hidden sm:max-w-none" onOpenAutoFocus={onfocus ? event => { event.preventDefault(); void tick().then(onfocus); } : undefined}>
  <header class="flex items-center justify-between gap-2 px-4 pt-2 pb-1"><Dialog.Title>{title}</Dialog.Title><button class="sheet-close" aria-label={`Close ${title}`} onclick={()=>open=false}><X size={20}/></button></header>
  <Dialog.Description class="sr-only">{title}</Dialog.Description>
  <div class="min-h-0 overflow-auto overscroll-contain px-4 pb-4 sheet-content">{@render children()}</div>
 </Dialog.Content>
</Dialog.Root>
<style>
 .sheet-close{display:grid;place-items:center;min-width:44px;min-height:44px;border-radius:8px;flex:none}
 .sheet-content{display:grid;gap:10px;overflow-wrap:anywhere}
 .sheet-content :global(button),.sheet-content :global(select){min-height:44px}
</style>
