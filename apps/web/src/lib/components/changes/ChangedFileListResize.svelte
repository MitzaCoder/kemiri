<script lang="ts">
 import { onMount } from 'svelte';
 let { width = $bindable(240) }: {width?:number} = $props();
 const storageKey = 'kemiri.changed-file-list-width';
 const minimum = 208;
 const maximum = 480;
 const clamp = (value:number) => Math.min(maximum, Math.max(minimum, Math.round(value)));
 let viewportWidth = $state(0);
 const availableMaximum = $derived(viewportWidth ? Math.min(maximum, Math.floor(viewportWidth * .48)) : maximum);
 const displayedWidth = $derived(Math.min(width,availableMaximum));
 let drag = $state<{pointerId:number; startX:number; startWidth:number}>();
 onMount(()=>{
  try {
   const saved=localStorage.getItem(storageKey);
   if(saved!==null&&Number.isFinite(Number(saved))) width=clamp(Number(saved));
  } catch { /* Optional device storage. */ }
 });
 function remember(){try{localStorage.setItem(storageKey,String(width));}catch{/* Optional device storage. */}}
 function resize(value:number){width=clamp(Math.min(value,availableMaximum));}
 function start(event:PointerEvent){
  if(event.button!==0)return;
  const handle=event.currentTarget as HTMLElement;
  handle.setPointerCapture(event.pointerId);
  drag={pointerId:event.pointerId,startX:event.clientX,startWidth:displayedWidth};
  event.preventDefault();
 }
 function move(event:PointerEvent){if(drag?.pointerId===event.pointerId)resize(drag.startWidth+event.clientX-drag.startX);}
 function finish(event:PointerEvent){if(drag?.pointerId===event.pointerId){drag=undefined;remember();}}
 function keyboard(event:KeyboardEvent){
  switch(event.key){
   case 'ArrowLeft':resize(displayedWidth-16);break;
   case 'ArrowRight':resize(displayedWidth+16);break;
   case 'Home':resize(minimum);break;
   case 'End':resize(availableMaximum);break;
   default:return;
  }
  event.preventDefault();remember();
 }
</script>
<svelte:window bind:innerWidth={viewportWidth}/>
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (a focusable separator is the ARIA window splitter widget) -->
<div class="resize-handle" class:dragging={!!drag} role="separator" aria-label="Resize changed files list" aria-controls="changed-files-list" aria-orientation="vertical" aria-valuemin={minimum} aria-valuemax={availableMaximum} aria-valuenow={displayedWidth} aria-valuetext={`${displayedWidth} pixels`} tabindex="0" onpointerdown={start} onpointermove={move} onpointerup={finish} onpointercancel={finish} onlostpointercapture={finish} onkeydown={keyboard}></div>
<style>
 .resize-handle{width:5px;flex:none;cursor:col-resize;touch-action:none;user-select:none;background:var(--chat-surface);border-inline-end:1px solid var(--chat-border)}
 .resize-handle:hover,.resize-handle:focus-visible,.resize-handle.dragging{background:var(--accent-2);outline:none}
</style>
