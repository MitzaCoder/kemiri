<script lang="ts">
 import type { CodeTour, TourStepMatch } from '@kemiri/protocol';
 import { tourNeighbor, type TourPosition } from '#lib/code/code-tour.js';
 import Markdown from '../markdown/Markdown.svelte';
 let { tour, position, onstep, match }: { tour: CodeTour; position: TourPosition; onstep: (id: string) => void; match?: TourStepMatch } = $props();
 const step = $derived(position.step);
 const mainIndex = $derived(tour.path.findIndex(row => row.id === (position.parent ?? step).id));
 const previous = $derived(tourNeighbor(position, -1));
 const next = $derived(tourNeighbor(position, 1));
 // This is the reading path, not a runtime stack. Returns trim the inferred call chain.
 const breadcrumbs = $derived.by(() => {
  const chain: string[] = [];
  for (const row of tour.path.slice(0, mainIndex + 1)) {
   const label = row.at?.symbol ?? row.title;
   if (row.arrive?.kind === 'returns') { const index = chain.lastIndexOf(label); if (index >= 0) chain.splice(index + 1); else chain.push(label); }
   else if (chain.at(-1) !== label) chain.push(label);
  }
  if (position.parent) chain.push(step.at?.symbol ?? step.title);
  return chain;
 });
</script>
<section class="tour-explanation" aria-label="Step explanation">
 <div class="step-facts"><span class="position">STEP {mainIndex+1} OF {tour.path.length}{position.side ? ` · ${position.side.kind.toUpperCase()} ${position.index+1}/${position.path.length}` : ''}</span><span>{step.arrive?.found ? (match ? 'As written: ✓ via text found' : '✓ Via text found') : 'Agent’s reading · Nothing run'}</span></div>
 <nav class="breadcrumbs" aria-label="Reading chain" title={breadcrumbs.join(' › ')}>{breadcrumbs.join(' › ')}</nav>
 <h3>{step.title}</h3>
 {#if match?.status === 'moved'}<p class="moved-note">↗ Moved to {match.location?.path}:{match.location?.startLine}–{match.location?.endLine}. Exact saved text found.</p>
 {:else if match?.status === 'stale'}<p class="stale-note">! Stale · {match.reason === 'deleted' ? 'File no longer exists.' : match.reason === 'ambiguous' ? 'Saved text appears in multiple places.' : match.reason === 'unavailable' ? 'Current code is unavailable.' : 'Code changed.'} The explanation may be out of date.</p>{/if}
 {#if position.side?.when}<p class="condition">When: <code>{position.side.when}</code></p>{/if}
 <div class="explanation-body"><Markdown source={step.body} /></div>
 {#if step.arrive?.via}<p class="via">Via <code>{step.arrive.via}</code></p>{/if}
 <div class="step-actions">
  <button disabled={!previous} onclick={() => previous && onstep(previous)} aria-keyshortcuts="K ArrowLeft">← Previous</button>
  {#if position.parent}<button onclick={() => onstep(position.parent!.id)}>↰ Back to path</button>{/if}
  {#each step.sides ?? [] as side}<button onclick={() => onstep(side.path[0]!.id)}>↳ {side.title}</button>{/each}
  <button class="next" disabled={!next} onclick={() => next && onstep(next)} aria-keyshortcuts="J ArrowRight">{position.side && position.index === position.path.length-1 && next ? 'Rejoin path' : 'Next'} →</button>
 </div>
 <small class="phone-commit" title={tour.commit}>Written against commit {tour.commit.slice(0,12)} · Nothing was run</small>
</section>
<style>
 .tour-explanation{background:color-mix(in oklab,var(--accent-2) 7%,var(--chat-surface));border-bottom:1px solid var(--chat-border);border-inline-start:3px solid var(--accent-2);padding:10px 16px;display:flex;flex-direction:column;gap:6px;max-height:45%;overflow:auto;flex:none;min-height:0}
 .moved-note,.stale-note{font-size:12px;font-weight:600;overflow-wrap:anywhere}.moved-note{color:var(--accent-2)}.stale-note{color:var(--chat-warning)}
 .step-facts{display:flex;gap:8px;justify-content:space-between;font-size:10px;color:var(--chat-fg-muted);flex-wrap:wrap}.position{color:var(--accent-2);font-weight:700;letter-spacing:.04em}.breadcrumbs{font:10px var(--font-mono);color:var(--chat-fg-muted);overflow:auto;white-space:nowrap}h3{font-size:15px;font-weight:700}.explanation-body{font-size:13px;line-height:1.48}.via,.condition{font-size:11px;color:var(--chat-fg-muted);overflow-wrap:anywhere}.step-actions{display:flex;align-items:center;flex-wrap:wrap;gap:5px}.step-actions button{border:1px solid var(--chat-border);background:var(--chat-bg);border-radius:6px;padding:5px 9px;font-size:12px}.step-actions button:disabled{opacity:.4}.step-actions .next{margin-left:auto;background:var(--accent-2);color:var(--chat-bg);font-weight:700}.phone-commit{display:none}
 @media(max-width:640px){.tour-explanation{order:5;max-height:48%;border-inline-start:0;border-top:2px solid var(--accent-2);border-radius:12px 12px 0 0;padding:8px 12px;gap:4px}.step-actions button{min-height:38px}.phone-commit{display:block;color:var(--chat-fg-muted);font-size:10px}.explanation-body{font-size:12px}}
</style>
