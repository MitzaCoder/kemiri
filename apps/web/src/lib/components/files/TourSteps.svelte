<script lang="ts">
 import type { CodeTour } from '@kemiri/protocol';
 import type { TourPosition } from '#lib/code/code-tour.js';
 let { tour, position, onstep }: { tour: CodeTour; position: TourPosition; onstep: (id: string) => void } = $props();
 const mainStep = $derived(position.parent ?? position.step);
 const lanes = $derived(tour.lanes?.length ? tour.lanes : [{id: '', label: 'Path'}]);
</script>
<div class="tour-steps" aria-label="Tour steps">
 <header><span class="eyebrow">CODE TOUR · {tour.path.length} STEPS</span><h3>{tour.title}</h3><p>{tour.summary}</p><small>Read from code · Nothing was run</small><small title={tour.commit}>Written against commit {tour.commit.slice(0, 12)}</small></header>
 <div class="tour-map" aria-label="Path mini map">
  {#each lanes as lane}
   <div class="map-lane"><span>{lane.label}</span><div class="map-nodes" style:grid-template-columns={`repeat(${tour.path.length}, minmax(18px, 1fr))`}>
    {#each tour.path as step, i}
     {#if (step.lane ?? lanes[0]?.id) === lane.id}<button class="map-node" class:chosen={mainStep.id === step.id} class:branch={!!step.sides?.length} title={step.title} aria-label={`Jump to step ${i+1}: ${step.title}`} onclick={() => onstep(step.id)}>{i+1}</button>{:else}<span class="map-gap"></span>{/if}
    {/each}
   </div></div>
  {/each}
 </div>
 <label class="phone-jump">Jump to step <select value={position.step.id} onchange={event => onstep(event.currentTarget.value)}>
  {#each tour.path as step, i}<option value={step.id}>{i+1}. {step.title}</option>{#each step.sides ?? [] as side}{#each side.path as child}<option value={child.id}>↳ {child.title}</option>{/each}{/each}{/each}
 </select></label>
 <ol class="step-list">
  {#each tour.path as step, i}
   <li><button class="step-row" class:chosen={mainStep.id === step.id} aria-current={position.step.id === step.id ? 'step' : undefined} onclick={() => onstep(step.id)}><span class="step-number">{i+1}</span><span><strong>{step.title}</strong><small>{step.lane ? (tour.lanes?.find(lane => lane.id === step.lane)?.label ?? step.lane) + ' · ' : ''}{step.arrive?.kind ?? 'note'}{step.arrive?.found ? ' · ✓ text found' : ''}</small></span></button>
    {#each step.sides ?? [] as side}<button class="side-row" class:chosen={position.side === side} onclick={() => onstep(side.path[0]!.id)}>↳ {side.kind === 'error' ? 'Error: ' : ''}{side.title}</button>{/each}
    {#if step.loop}<small class="loop">↶ {step.loop.label}</small>{/if}
   </li>
  {/each}
 </ol>
</div>
<style>
 .tour-steps{display:flex;flex-direction:column;gap:12px;padding:12px;background:var(--chat-surface);min-width:0}
 header{display:grid;gap:5px} h3{font-size:15px;font-weight:700;line-height:1.3} p{font-size:12px;color:var(--chat-fg-muted)} small,.eyebrow{font-size:10px;color:var(--chat-fg-muted)} .eyebrow{letter-spacing:.05em;font-weight:700;color:var(--accent-2)}
 .tour-map{display:grid;gap:6px;border:1px solid var(--chat-border);border-radius:9px;padding:8px;overflow:auto}
 .map-lane{display:grid;gap:3px;font-size:10px;color:var(--chat-fg-muted)} .map-nodes{display:grid;gap:1px;align-items:center;min-width:max-content} .map-node{border:1px solid var(--chat-border);border-radius:50%;width:18px;height:18px;text-align:center;font-size:10px;background:var(--chat-bg)} .map-node.chosen{background:var(--accent-2);color:var(--chat-bg);font-weight:700} .map-node.branch{border-style:dashed} .map-gap{height:1px;background:var(--chat-border)}
 .step-list{display:grid;gap:3px} .step-row{display:flex;gap:8px;align-items:flex-start;text-align:left;width:100%;padding:7px 5px;border-radius:7px;font-size:12px} .step-row strong{display:block;font-weight:600} .step-row small{display:block;margin-top:2px} .step-number{flex:none;color:var(--chat-fg-muted);width:1.5em;text-align:center;font-variant-numeric:tabular-nums} .step-row.chosen,.side-row.chosen{background:color-mix(in oklab,var(--accent-2) 13%,var(--chat-surface));color:var(--accent-2)} .side-row{display:block;text-align:left;margin-left:22px;padding:4px;color:var(--chat-fg-muted);font-size:11px;border-radius:4px} .loop{display:block;margin-left:22px} .phone-jump{display:none}
 @media(max-width:640px){.tour-steps{padding:7px 10px;gap:6px}header p,header small,.step-list{display:none}header{gap:1px}h3{font-size:13px}.tour-map{display:grid;gap:4px;padding:4px}.map-lane{gap:1px}.map-node{height:22px;width:22px}.phone-jump{display:flex;align-items:center;gap:6px;font-size:11px}.phone-jump select{min-width:0;flex:1;background:var(--chat-bg);border:1px solid var(--chat-border);border-radius:5px;padding:6px}}
</style>
