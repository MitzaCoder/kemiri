<script lang="ts">
 import { withoutCodeRoute } from '#lib/code/code-tab-route.js';
 import { goto } from '$app/navigation';
 import { page } from '$app/state';
 import type { BackendConnection } from '#lib/harness.svelte.js';
 import type { PullRequestRow } from '@kemiri/protocol';
 import { MediaQuery } from 'svelte/reactivity';
 import Refresh from '@lucide/svelte/icons/refresh-cw';
 import Search from '@lucide/svelte/icons/search';
 import * as Dialog from './ui/dialog/index.js';
 import PullAvatar from './PullAvatar.svelte';
 import PullOverview, { age, reviewWords } from './PullOverview.svelte';
 let { backend, projectId, selectedRef }: { backend: BackendConnection; projectId: string; selectedRef: string | null } = $props();
 const catalogue = $derived(backend.pullRequests);
 const rows = $derived(catalogue?.rows.filter(row => row.projectIds.includes(projectId)) ?? []);
 let query = $state('');
 const term = $derived(query.trim().toLowerCase());
 const address = $derived(/^(https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+.*|[\w.-]*#\d+)$/.test(term));
 function matches(row: PullRequestRow) {
  return [row.title,row.url,row.repo,`#${row.number}`,row.headBranch,row.author,row.authorName,row.description].some(value => value?.toLowerCase().includes(term));
 }
 const others = $derived(catalogue?.rows.filter(row => !row.projectIds.length && matches(row)) ?? []);
 const visible = $derived(rows.filter(matches));
 const groups = $derived([
  { name: 'Waiting for your review', rows: visible.filter(row => row.waiting) },
  { name: 'Yours', rows: visible.filter(row => row.own && !row.waiting) },
  { name: 'Other open', rows: visible.filter(row => !row.own && !row.waiting) }
 ].filter(group => group.rows.length));
 const wide = new MediaQuery('(min-width: 641px)');
 /** Wide screens read the overview inside the code view, so a row opens that view and no dialog appears. */
 const inline = $derived(wide.current && !!backend.features?.includes('pull-diffs'));
 let selected = $state('');
 let open = $state(false);
 function show(ref: string) {
  selected = ref;
  if (inline) review(ref); else open = true;
 }
 $effect(() => { if (selectedRef && !backend.features?.includes('pull-diffs')) show(selectedRef); });
 const candidates = $derived(rows.filter(row => [row.url,`#${row.number}`,`${row.repo.split('/')[1]}#${row.number}`].some(value => value.toLowerCase() === selected.toLowerCase())));
 const row = $derived(candidates.length === 1 ? candidates[0] : undefined);
 function review(ref = row?.url ?? selected) {
  const url = withoutCodeRoute(new URL(page.url.href));
  url.searchParams.set('pullReview', ref);
  open = false;
  void goto(url.pathname + url.search + url.hash,{reset:false,persistState:true,state:page.state});
 }
</script>
<div class="min-w-0 w-full min-h-0 flex-1 overflow-y-auto p-3 text-sm" aria-label="Pull requests">
 <div class="flex items-center gap-2 text-xs text-(--chat-fg-muted)">
  <span class="min-w-0 flex-1 truncate"><strong class="text-(--chat-fg)">{rows.length} open</strong> · {catalogue?.account ?? 'Not connected'} on {backend.name}</span>
  {#if catalogue?.checkedAt}{age(catalogue.checkedAt)}{/if}
  <button class="p-2" title="Refresh pull requests" aria-label="Refresh" onclick={() => void backend.refreshPullRequests()}><Refresh size={15}/></button>
 </div>
 <form class="flex items-center gap-2 rounded-lg border border-(--chat-border) bg-(--chat-surface) px-3 text-xs" onsubmit={event => {event.preventDefault(); if(address) show(query.trim()); else if(visible.length === 1) show(visible[0]!.url);}}>
  <Search size={15}/><input class="min-w-0 flex-1 py-3" type="search" bind:value={query} placeholder="Find, or paste a link or #123" aria-label="Find, or paste a pull request link or number" />
  {#if address}<button class="text-(--accent-2) font-semibold">Open</button>{/if}
 </form>
 {#if catalogue?.error}<p role="status">{catalogue.error} Last results are shown.</p>{/if}
 {#if catalogue?.truncated}<p>Showing the most recently updated requests. More are on GitHub.</p>{/if}
 {#if !groups.length && !others.length}<p class="py-4">{term ? 'No matches' : 'No open pull requests'}</p>{/if}
 {#each groups as group (group.name)}
  <section><h3 class="flex justify-between mb-2 mt-4 font-semibold text-xs">{group.name}<span>{group.rows.length}</span></h3>
   <div class="rounded-xl border border-(--chat-border) divide-y divide-(--chat-border) bg-(--chat-surface)">
    {#each group.rows as item (item.url)}
     {@const name = item.authorName ?? item.author ?? 'Unknown'}
     {@const failing = item.checks === 'FAILURE' || item.checks === 'ERROR'}
     {@const task = item.taskLinks?.find(link => link.projectId === projectId)}
     <button class="flex w-full items-start gap-3 p-3 text-left hover:bg-(--chat-surface-2)" onclick={() => show(item.url)}>
      <PullAvatar {name} url={item.avatarUrl}/>
      <span class="min-w-0 flex-1 space-y-1 text-xs text-(--chat-fg-muted)">
       <span class="block font-semibold text-sm text-(--chat-fg) break-words">{item.title}</span>
       <span class="block" title={item.createdAt ? `Opened ${item.createdAt}` : item.headBranch}>{name} · {age(item.updatedAt)}</span>
       <span class="block truncate">{item.description.trim() || 'No description'}</span>
       <span class="flex flex-wrap gap-x-3 gap-y-1 pt-1">
        {#if item.draft}Draft{/if}<span class="text-(--accent-2)">{item.waiting ? 'Waiting on you' : reviewWords(item.review)}</span>
        <span class:text-destructive={failing}>{failing ? 'Checks failing' : item.checks === 'SUCCESS' ? 'Checks passed' : item.checks ? 'Checks pending' : 'No checks'}</span>
        <span class="font-mono">+{item.additions} −{item.deletions}</span>
        {#if item.commentCount}<span>{item.commentCount} {item.commentCount === 1 ? 'comment' : 'comments'}</span>{/if}
        {#if item.later}Later{/if}{#if task}<span>{task.taskId}</span>{/if}<span class="ml-auto">#{item.number}</span>
       </span>
      </span>
     </button>
    {/each}
   </div>
  </section>
 {/each}
 {#if others.length}<section><h3 class="font-semibold text-xs mt-4">Other repositories · {others.length}</h3>{#each others as item (item.url)}<a class="block rounded-lg border border-(--chat-border) p-3 text-xs mt-2" href={item.url} target="_blank" rel="noreferrer">{item.repo} #{item.number} · {item.title} ↗</a>{/each}</section>{/if}
</div>
<Dialog.Root bind:open>
 <Dialog.Content class="flex max-h-[92dvh] flex-col overflow-hidden p-0 gap-0 sm:max-w-2xl">
  <Dialog.Title class="px-5 py-4 text-sm">{row ? `#${row.number} · ${row.repo}` : 'Pull request'}</Dialog.Title>
  <Dialog.Description class="sr-only">Pull request overview</Dialog.Description>
  {#if backend.features?.includes('pull-diffs')}<button class="order-last mx-5 my-3 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground sm:absolute sm:top-[-6px] sm:right-8" onclick={() => review()}>Review changes</button>{/if}
  <div class="min-h-0 overflow-y-auto px-5 pb-5">
   {#if open}<PullOverview client={backend.client} {projectId} ref={row?.url ?? selected} {row}/>{/if}
  </div>
 </Dialog.Content>
</Dialog.Root>
