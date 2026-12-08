<script lang="ts">
 import type { CodeTour, TourStep } from '@kemiri/protocol';
 import type { TourPosition, TourComparison } from '#lib/code/code-tour.js';
 let { tour, position, onstep, comparison }: { tour: CodeTour; position: TourPosition; onstep: (id: string) => void; comparison?: TourComparison } = $props();
 const mainStep = $derived(position.parent ?? position.step);
 const moved = $derived([...comparison?.matches.values() ?? []].filter(match => match.status === 'moved').length);
 const stale = $derived([...comparison?.matches.values() ?? []].filter(match => match.status === 'stale').length);
 function mark(id: string) { return comparison?.matches.get(id)?.status; }
 function mapMark(step: TourStep) {
  const marks = [mark(step.id), ...(step.sides ?? []).flatMap(side => side.path.map(child => mark(child.id)))];
  return marks.includes('stale') ? 'stale' : marks.includes('moved') ? 'moved' : mark(step.id);
 }
 function mapLabel(step: TourStep) { const state = mapMark(step); return (state === 'moved' || state === 'stale') ? ` · ${state === mark(step.id) ? '' : 'Side path '}${state === 'moved' ? 'Moved' : 'Stale'}` : ''; }
 function label(id: string) { const state = mark(id); return state === 'moved' ? ' · Moved' : state === 'stale' ? ' · Stale' : ''; }
 const lanes = $derived(tour.lanes?.length ? tour.lanes : [{id: '', label: 'Path'}]);
</script>
<div class="tour-steps" aria-label="Tour steps">
 <header><span class="eyebrow">CODE TOUR · {tour.path.length} STEPS</span><h3>{tour.title}</h3><p>{tour.summary}</p><small>Read from code · Nothing was run</small><small title={tour.commit}>Written against commit {tour.commit.slice(0, 12)}</small></header>
 {#if comparison?.canCompare}
  <div class="tour-mode">
   {#if comparison.current}
    <div class="mode-actions"><span class="mode-current">Current code</span><button onclick={comparison.showPinned}>As written</button><button disabled={comparison.checking} onclick={comparison.refresh}>Refresh</button></div>
    {#if comparison.checking}<p role="status">Checking saved anchors…</p>
    {:else if comparison.problem}<p role="alert">{comparison.problem}</p>
    {:else}
     <div class="match-count"><span class="moved">↗ {moved} moved</span><span class="stale">! {stale} stale</span>{#if !moved && !stale}<span>All anchors unchanged</span>{/if}</div>
     {#if (moved || stale) && comparison.canRepair}<button class="repair" disabled={comparison.repairState === 'sending' || comparison.repairState === 'sent'} onclick={comparison.repair}>{comparison.repairState === 'sent' ? 'Repair requested ✓' : comparison.repairState === 'sending' ? 'Sending…' : 'Ask agent to repair'}</button>{/if}
     {#if comparison.repairProblem}<p role="alert">{comparison.repairProblem}</p>{/if}
    {/if}
   {:else}<div class="mode-actions"><span>As written</span><button onclick={comparison.showCurrent}>Show on current code</button></div>{/if}
  </div>
 {/if}
 <div class="tour-map" aria-label="Path mini map">
  {#each lanes as lane}
   <div class="map-lane"><span>{lane.label}</span><div class="map-nodes" style:grid-template-columns={`repeat(${tour.path.length}, minmax(18px, 1fr))`}>
    {#each tour.path as step, i}
     {#if (step.lane ?? lanes[0]?.id) === lane.id}<button class="map-node" class:chosen={mainStep.id === step.id} class:branch={!!step.sides?.length} class:moved={mapMark(step) === 'moved'} class:stale={mapMark(step) === 'stale'} title={step.title + mapLabel(step)} aria-label={`Jump to step ${i+1}: ${step.title}${mapLabel(step)}`} onclick={() => onstep(step.id)}>{i+1}{#if mapMark(step) === 'moved'}<sup>↗</sup>{:else if mapMark(step) === 'stale'}<sup>!</sup>{/if}</button>{:else}<span class="map-gap"></span>{/if}
    {/each}
   </div></div>
  {/each}
 </div>
 <label class="phone-jump">Jump to step <select value={position.step.id} onchange={event => onstep(event.currentTarget.value)}>
  {#each tour.path as step, i}<option value={step.id}>{i+1}. {step.title}{label(step.id)}</option>{#each step.sides ?? [] as side}{#each side.path as child}<option value={child.id}>↳ {child.title}{label(child.id)}</option>{/each}{/each}{/each}
 </select></label>
 <ol class="step-list">
  {#each tour.path as step, i}
   <li><button class="step-row" class:chosen={mainStep.id === step.id} aria-current={position.step.id === step.id ? 'step' : undefined} onclick={() => onstep(step.id)}><span class="step-number">{i+1}</span><span><strong>{step.title}</strong><small>{step.lane ? (tour.lanes?.find(lane => lane.id === step.lane)?.label ?? step.lane) + ' · ' : ''}{step.arrive?.kind ?? 'note'}{step.arrive?.found ? (comparison?.current ? ' · ✓ as written' : ' · ✓ text found') : ''}{#if mark(step.id) === 'moved'} <b class="moved"> · ↗ Moved</b>{:else if mark(step.id) === 'stale'} <b class="stale"> · ! Stale</b>{/if}</small></span></button>
    {#each step.sides ?? [] as side}<button class="side-row" class:chosen={position.side === side} onclick={() => onstep(side.path[0]!.id)}>↳ {side.kind === 'error' ? 'Error: ' : ''}{side.title}{#if side.path.some(child => mark(child.id) === 'stale')} <b class="stale"> · ! Stale</b>{:else if side.path.some(child => mark(child.id) === 'moved')} <b class="moved"> · ↗ Moved</b>{/if}</button>{/each}
    {#if step.loop}<small class="loop">↶ {step.loop.label}</small>{/if}
   </li>
  {/each}
 </ol>
</div>
<style>
 .tour-steps{display:flex;flex-direction:column;gap:12px;padding:12px;background:var(--chat-surface);min-width:0}
 header{display:grid;gap:5px} h3{font-size:15px;font-weight:700;line-height:1.3} p{font-size:12px;color:var(--chat-fg-muted)} small,.eyebrow{font-size:10px;color:var(--chat-fg-muted)} .eyebrow{letter-spacing:.05em;font-weight:700;color:var(--accent-2)}
 .tour-mode{display:grid;gap:6px;font-size:11px;border:1px solid var(--chat-border);padding:7px;border-radius:8px}.mode-actions{display:flex;flex-wrap:wrap;gap:4px;align-items:center;justify-content:space-between}.mode-actions button,.repair{background:var(--chat-bg);border:1px solid var(--chat-border);border-radius:5px;padding:5px 7px;font-weight:600}.mode-current{font-weight:700;color:var(--accent-2)}.match-count{display:flex;gap:8px;align-items:center;font-size:11px;font-weight:600}.moved{color:var(--accent-2)}.stale{color:var(--chat-warning)}.repair{background:color-mix(in oklab,var(--chat-warning) 10%,var(--chat-surface));color:var(--chat-warning)}.repair:disabled{opacity:.65}.map-node.moved{border:1.5px solid var(--accent-2)}.map-node.stale{border:1.5px solid var(--chat-warning);color:var(--chat-warning)}.map-node{position:relative}.map-node sup{position:absolute;right:-3px;top:-4px;font-size:9px;line-height:1;background:var(--chat-surface);color:inherit;border-radius:3px}.map-node.chosen.stale{background:color-mix(in oklab,var(--chat-warning) 18%,var(--chat-bg));color:var(--chat-warning)}
 .tour-map{display:grid;gap:6px;border:1px solid var(--chat-border);border-radius:9px;padding:8px;overflow:auto}
 .map-lane{display:grid;gap:3px;font-size:10px;color:var(--chat-fg-muted)} .map-nodes{display:grid;gap:1px;align-items:center;min-width:max-content} .map-node{border:1px solid var(--chat-border);border-radius:50%;width:18px;height:18px;text-align:center;font-size:10px;background:var(--chat-bg)} .map-node.chosen{background:var(--accent-2);color:var(--chat-bg);font-weight:700} .map-node.branch{border-style:dashed} .map-gap{height:1px;background:var(--chat-border)}
 .step-list{display:grid;gap:3px} .step-row{display:flex;gap:8px;align-items:flex-start;text-align:left;width:100%;padding:7px 5px;border-radius:7px;font-size:12px} .step-row strong{display:block;font-weight:600} .step-row small{display:block;margin-top:2px} .step-number{flex:none;color:var(--chat-fg-muted);width:1.5em;text-align:center;font-variant-numeric:tabular-nums} .step-row.chosen,.side-row.chosen{background:color-mix(in oklab,var(--accent-2) 13%,var(--chat-surface));color:var(--accent-2)} .side-row{display:block;text-align:left;margin-left:22px;padding:4px;color:var(--chat-fg-muted);font-size:11px;border-radius:4px} .loop{display:block;margin-left:22px} .phone-jump{display:none}
 @media(max-width:640px){.tour-steps{padding:7px 10px;gap:6px}.tour-mode{gap:4px;padding:4px 7px;grid-template-columns:1fr auto;align-items:center}.mode-actions,.tour-mode p{grid-column:1/-1}.mode-actions button,.repair{padding:5px 7px;min-height:28px}.repair{justify-self:end}header p,header small,.step-list{display:none}header{gap:1px}h3{font-size:13px}.tour-map{display:grid;gap:4px;padding:4px}.map-lane{gap:1px}.map-node{height:22px;width:22px}.phone-jump{display:flex;align-items:center;gap:6px;font-size:11px}.phone-jump select{min-width:0;flex:1;background:var(--chat-bg);border:1px solid var(--chat-border);border-radius:5px;padding:6px}}
</style>
