<script module lang="ts">
 export function age(at: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(at)) / 60000));
  return minutes < 1 ? 'Just now' : minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.floor(minutes / 60)} h ago` : `${Math.floor(minutes / 1440)} d ago`;
 }
 export function reviewWords(value?: string | null) {
  switch(value?.toUpperCase()) {
   case 'APPROVED': return 'Approved';
   case 'CHANGES_REQUESTED': return 'Changes requested';
   case 'REVIEW_REQUIRED': return 'Needs a review';
   default: return 'No review decision';
  }
 }
 export function mergeWords(state: string | undefined, base: string) {
  switch(state) {
   case 'CLEAN': case 'HAS_HOOKS': return 'Ready to merge';
   case 'BEHIND': return `Out of date with ${base}`;
   case 'DIRTY': case 'BLOCKED': case 'DRAFT': case 'UNSTABLE': return 'Not ready to merge yet';
   default: return 'Merge status unknown';
  }
 }
</script>
<script lang="ts">
 import type { HarnessClient } from '@kemiri/client';
 import type { PullRequestRow, PullReviewSnapshot, RefDetails } from '@kemiri/protocol';
 import { checksWords, reviewLines } from '#lib/ref-card.js';
 import PullAvatar from './PullAvatar.svelte';
 import Markdown from './markdown/Markdown.svelte';
 let {client,projectId,ref,row,snapshot}: {client:HarnessClient; projectId:string; ref:string; row?:PullRequestRow; snapshot?:PullReviewSnapshot} = $props();
 let pr = $state.raw<Extract<RefDetails,{kind:'pull'}>>();
 let loading = $state(true);
 $effect(() => {
  let disposed = false;
  loading = true; pr = undefined;
  void client.readRefDetails(projectId,ref).catch(() => null).then(result => {
   if(disposed) return;
   if(result?.kind === 'pull') pr = result;
   loading = false;
  });
  return () => { disposed = true; };
 });
 const info = $derived(pr?.overview);
 const source = $derived(pr ?? row ?? snapshot);
 const author = $derived(info?.authorName ?? row?.authorName ?? source?.author ?? 'Unknown');
 const created = $derived(info?.createdAt ?? row?.createdAt);
 const updated = $derived(pr?.updatedAt ?? row?.updatedAt);
 const pullState = $derived(pr?.state ?? snapshot?.state.toLowerCase() ?? (row?.draft ? 'draft' : 'open'));
</script>
<article class="space-y-3 text-sm [overflow-wrap:anywhere]">
 {#if source}
  <h2 class="text-xl font-semibold leading-tight">{source.title}</h2>
  <div class="flex items-center gap-2 text-xs text-(--chat-fg-muted)">
   <PullAvatar name={author} url={info?.avatarUrl ?? row?.avatarUrl}/>
   <div><strong class="text-(--chat-fg)">{author}</strong> {source.author !== author ? source.author ?? '' : ''}
    {#if created} opened it {age(created)}{/if}{#if updated} · updated {age(updated)}{/if}
    <div class="mt-1"><span class="capitalize text-(--accent-2)">{pullState}</span> · {source.headBranch} into {source.baseBranch}</div>
   </div>
  </div>
  {#if pr || row}
   {@const size = pr ?? row!}
   <p class="font-medium">+{size.additions} −{size.deletions} in {size.changedFiles} files {#if info} · {info.commitCount} commits · {info.commentCount ?? 0} comments{/if}</p>
  {/if}
 {/if}
 {#if loading}<p role="status">Reading GitHub…</p>{:else if !pr || pr.stale}<p role="status">Could not refresh this overview. Check the link or try again later.</p>{/if}
 {#if pr}
  <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl border border-(--chat-border) p-3">
   <dt>Review</dt><dd>{reviewLines(pr.reviews).map(line => line.text).join(' · ')}</dd>
   <dt>Checks</dt><dd class:text-destructive={!!pr.checks?.failing}>{pr.checks ? checksWords(pr.checks) : 'No checks'}</dd>
   {#if pullState === 'open' || pullState === 'draft'}<dt>Merge</dt><dd>{mergeWords(info?.mergeState,pr.baseBranch)}. {pr.conflicts === null ? 'Checking for conflicts' : `${pr.conflicts ? 'Has' : 'No'} conflicts with ${pr.baseBranch}`}.</dd>{/if}
  </dl>
  <h3>About</h3>
  <Markdown source={info?.body.trim() || snapshot?.body || row?.description || 'No description'} imageLink={pr.url}/>
  <h3>People</h3>
  {#each [{label:'Waiting on',names:pr.reviews.waitingOn},{label:'Asked for changes',names:pr.reviews.changesRequestedBy},{label:'Approved',names:pr.reviews.approvedBy}] as group}
   {#each group.names as login}
    {@const person = info?.people.find(person => person.login === login)}
    <div class="flex items-center gap-2"><PullAvatar name={person?.name ?? login} url={person?.avatarUrl}/><div><strong>{person?.name ?? login}</strong> {person?.name ? login : ''}<div class="text-xs">{group.label}{#if person?.submittedAt && group.label !== 'Waiting on'} · {age(person.submittedAt)}{/if}</div></div></div>
   {/each}
  {/each}
  <p>Assigned to {info?.assignees.join(', ') || 'nobody'}</p>
  <h3>Checks · {pr.checks ? checksWords(pr.checks) : 'none'}</h3>
  {#each pr.checks?.failingNames ?? [] as check}<a href={`${pr.url}/checks`} target="_blank" rel="noreferrer">{check} failed ↗</a>{/each}
  {#if info?.checkNames.length}<p>{info.checkNames.join(' · ')}</p>{/if}
  <h3>Changes</h3>
  {#each info?.folders.slice(0,6) ?? [] as folder}<p>{folder}</p>{/each}
  {#each snapshot?.commits.map(commit => `${commit.hash.slice(0,8)} · ${commit.subject}`) ?? info?.commits ?? [] as commit}<p>{commit}</p>{/each}
  <a href={`${pr.url}/commits`} target="_blank" rel="noreferrer">All commits ↗</a>
  {#if info}
   <h3>Comments on the code</h3>
   <p>{info.openThreads} still open · {info.settledThreads} settled{info.moreThreads ? ' · More on GitHub' : ''}</p>
   {#if info.latestComment}<p>{info.latestComment}</p>{/if}
   <h3>Linked</h3>
   {#if info.labels.length}<p>{info.labels.join(' · ')}</p>{/if}
   {#if info.milestone}<p>Milestone · {info.milestone}</p>{/if}
   {#each info.issues as issue}<a href={issue.url} target="_blank" rel="noreferrer">#{issue.number} {issue.title} · {issue.state.toLowerCase()}</a>{:else}<p>No linked issues</p>{/each}
  {/if}
  <p class="text-xs text-(--chat-fg-muted)">{pr.repo} #{pr.number} · Checked {age(pr.checkedAt)}</p>
 {:else if snapshot}
  <p>{reviewWords(snapshot.reviewDecision)} · {snapshot.mergeable === 'MERGEABLE' ? `No conflicts with ${snapshot.baseBranch}` : snapshot.mergeable === 'CONFLICTING' ? `Has conflicts with ${snapshot.baseBranch}` : 'Checking for conflicts'}</p>
  <p>{snapshot.body || 'No description'}</p>
  {#each snapshot.checks as check}<p>{check.name} · {check.state.toLowerCase().replaceAll('_',' ')}</p>{/each}
  {#each snapshot.commits as commit}<p>{commit.hash.slice(0,8)} · {commit.subject}</p>{/each}
 {:else if row}<p>{row.description}</p>{/if}
 {#if source}<a href={source.url} target="_blank" rel="noreferrer">Open on GitHub ↗</a>{/if}
</article>
<style>
 h3{font-weight:600;font-size:1rem;border-top:1px solid var(--chat-border);padding-top:.8rem}
 dt{font-weight:600;color:var(--chat-fg-muted)}
 a{display:block;color:var(--accent-2);text-decoration:underline}
</style>
