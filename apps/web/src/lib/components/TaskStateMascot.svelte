<script lang="ts">
 import './mascot-motion.css';
 import { page } from '$app/state';
 import type { Snippet } from 'svelte';
 import { taskMascotSvg, type TaskMascotKind } from '#lib/generated/task-mascot.js';
 import { taskMascotsPreference } from '#lib/task-mascots-preference.svelte.js';
 import { observeTaskMascot } from '#lib/task-mascot-motion.js';
 import { taskFromUrl } from '#lib/tasks.js';
 let { kind, identity, stamp, label, size = 24, reserveSpace = false, decorative = false, motionAllowed = true, fallback }: {
  kind?: TaskMascotKind; identity: string; stamp?: string; label?: string; size?: number;
  reserveSpace?: boolean; decorative?: boolean; motionAllowed?: boolean; fallback: Snippet;
 } = $props();
 const id = $props.id();
 const shownKind = $derived(taskMascotsPreference.enabled ? kind : undefined);
 const scopedIdentity = $derived(identity.startsWith('project:') ? identity : `${page.params?.backend ?? ''}/${page.params?.id ?? ''}/${identity}`);
 // The task sheet blurs and covers the list, but intersection alone still sees it.
 const coveredBySheet = $derived(!identity.startsWith('header:') && !!page.url && !!taskFromUrl(page.url));
 const picture = $derived(shownKind && taskMascotSvg(shownKind,size,id,{ animate:false, label, decorative }));
 const slotWidth = $derived(taskMascotsPreference.enabled && (reserveSpace || shownKind) ? size + (size === 20 ? 4 : 8) : undefined);
</script>

<span class="task-mascot-slot" class:reserved={slotWidth !== undefined} style:width={slotWidth !== undefined ? `${slotWidth}px` : undefined}
 data-task-mascot-slot={shownKind} data-mascot-reserved={slotWidth !== undefined ? '' : undefined}
 use:observeTaskMascot={{ kind:shownKind, identity:scopedIdentity, stamp, motionAllowed:motionAllowed && taskMascotsPreference.enabled && !coveredBySheet }}>
 {#if picture}{@html picture}{:else}{@render fallback()}{/if}
</span>

<style>
 .task-mascot-slot { display:inline-flex; flex-shrink:0; align-items:center; justify-content:center; }
 .task-mascot-slot.reserved { min-height:20px; }
 /* The approved Needs you loop has a long rest. A live arrival uses its nudge
    once, skipping that rest, and then holds the generated resting pose. */
 :global(.mascot-motion[data-arrival] *) {
  animation-iteration-count:1 !important;
  animation-delay:var(--mascot-arrival-delay,0ms) !important;
  animation-fill-mode:both;
 }
</style>
