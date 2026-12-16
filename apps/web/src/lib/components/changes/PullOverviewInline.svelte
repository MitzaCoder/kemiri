<script lang="ts">
 /**
  * The pull request overview on wide screens: a calm band at the top of the code view instead of a dialog. It shows
  * who opened the pull request, the review, checks and merge state at a glance, with the description clamped.
  * "Show details" opens the rest (people, checks, linked work, commits and review threads) without leaving the code.
  */
 import type { HarnessClient } from '@kemiri/client';
 import type { PullReviewSnapshot, RefDetails } from '@kemiri/protocol';
 import ChevronDown from '@lucide/svelte/icons/chevron-down';
 import { checksWords, reviewLines } from '#lib/ref-card.js';
 import PullAvatar from '../PullAvatar.svelte';
 import Markdown from '../markdown/Markdown.svelte';
 import { age, mergeWords, reviewWords } from '../PullOverview.svelte';
 import PullReviewThreads from './PullReviewThreads.svelte';
 let {client,projectId,review}:{client:HarnessClient;projectId:string;review:PullReviewSnapshot} = $props();
 let pr = $state.raw<Extract<RefDetails,{kind:'pull'}>>();
 let loading = $state(true);
 let open = $state(false);
 $effect(() => {
  const ref = review.url;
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
 const author = $derived(info?.authorName ?? review.author ?? 'Unknown');
 const pullState = $derived(pr?.state ?? review.state.toLowerCase());
 const updated = $derived(pr?.updatedAt);
 const failing = $derived(!!pr?.checks?.failing || review.checks.some(check => ['FAILURE','ERROR','TIMED_OUT'].includes(check.state.toUpperCase())));
 const body = $derived(info?.body.trim() || review.body || 'No description');
 const lines = $derived(pr ? reviewLines(pr.reviews) : [{tone:'todo',text:reviewWords(review.reviewDecision)}]);
 const checks = $derived(pr ? pr.checks ? checksWords(pr.checks) : 'No checks' : review.checks.length ? `${review.checks.length} ${review.checks.length === 1 ? 'check' : 'checks'}` : 'No checks');
 const conflicts = $derived(pr ? pr.conflicts : review.mergeable === 'CONFLICTING' ? true : review.mergeable === 'MERGEABLE' ? false : null);
 const merge = $derived(pr && info ? mergeWords(info.mergeState, pr.baseBranch) : conflicts === null ? 'Checking for conflicts' : `${conflicts ? 'Has' : 'No'} conflicts with ${review.baseBranch}`);
 const live = $derived(pullState === 'open' || pullState === 'draft');
 const groups = $derived(pr ? [{label:'Waiting on',names:pr.reviews.waitingOn},{label:'Asked for changes',names:pr.reviews.changesRequestedBy},{label:'Approved',names:pr.reviews.approvedBy}].filter(group => group.names.length) : []);
 const commits = $derived(review.commits.map(commit => `${commit.hash.slice(0,8)} · ${commit.subject}`));
 const folders = $derived(info?.folders.slice(0,6) ?? []);

 /** The first prose paragraph as plain words: no headings, comments, pictures or Markdown marks. */
 function firstParagraph(text: string): string {
  const paragraph = text.replace(/<!--[\s\S]*?-->/g,'').replace(/!\[[^\]]*\]\([^)]*\)/g,'').replace(/<img\b[^>]*>/gi,'').split(/\n\s*\n/).map(part => part.trim())
   .find(part => part && !/^#{1,6}\s/.test(part) && !/^(```|~~~|[-*_=]{3,}$)/.test(part));
  return (paragraph ?? '').replace(/\[([^\]\n]*)\]\([^)\n]*\)/g,'$1').replace(/^\s*[-*+]\s+/gm,'').replace(/[*_`>]/g,'').replace(/\s+/g,' ').trim();
 }
 const excerpt = $derived(firstParagraph(body));
</script>
<section class="overview" class:open aria-label="Pull request overview">
 <div class="who">
  <PullAvatar name={author} url={info?.avatarUrl}/>
  <p class="min-w-0 flex-1">
   <strong>{author}</strong>{#if pr?.author && pr.author !== author}{' '}<span class="muted">{pr.author}</span>{/if}
   {' '}<span class="muted">{info?.createdAt ? `opened it ${age(info.createdAt)}` : 'opened this'}{#if updated}{' '}· updated {age(updated)}{/if}</span>
   <span class="state">{pullState}</span>
   <span class="muted">{review.headBranch} into {review.baseBranch}</span>
  </p>
  <a class="quiet" href={review.url} target="_blank" rel="noreferrer">Open on GitHub ↗</a>
  <button class="toggle" type="button" aria-expanded={open} aria-controls="pull-overview-more" onclick={() => open = !open}>{open ? 'Show less' : 'Show details'}<ChevronDown size={14} class={open ? 'rotate-180' : ''}/></button>
 </div>
 <dl class="facts">
  <div><dt>Review</dt><dd>{lines.map(line => line.text).join(' · ')}</dd></div>
  <div><dt>Checks</dt><dd class:bad={failing}>{checks}</dd></div>
  {#if live}<div><dt>Merge</dt><dd>{merge}.</dd></div>{/if}
  {#if pr}<div><dt>Size</dt><dd><span class="add">+{pr.additions}</span> <span class="del">−{pr.deletions}</span> in {pr.changedFiles} files{#if info}{' '}· {info.commitCount} commits · {info.commentCount ?? 0} comments{/if}</dd></div>{/if}
 </dl>
 {#if loading}<p class="note" role="status">Reading GitHub…</p>{:else if !pr || pr.stale}<p class="note" role="status">Could not refresh the GitHub details. Showing what the review copy has.</p>{/if}
 <div class="body" id="pull-overview-more">
  {#if open}<div class="about"><Markdown source={body} imageLink={review.url}/></div>{:else}<p class="excerpt">{excerpt || 'No description'}</p>{/if}
  {#if open}
   <div class="side">
    {#if groups.length}
     <h3>People</h3>
     {#each groups as group}{#each group.names as login}
      {@const person = info?.people.find(person => person.login === login)}
      <div class="person"><PullAvatar name={person?.name ?? login} url={person?.avatarUrl}/><div><strong>{person?.name ?? login}</strong>{#if person?.name}{' '}<span class="muted">{login}</span>{/if}<div class="muted small">{group.label}{#if person?.submittedAt && group.label !== 'Waiting on'}{' '}· {age(person.submittedAt)}{/if}</div></div></div>
     {/each}{/each}
    {/if}
    {#if info}<p class="muted small">Assigned to {info.assignees.join(', ') || 'nobody'}</p>{/if}
    {#if pr}
     <h3>Checks · {pr.checks ? checksWords(pr.checks) : 'none'}</h3>
     {#each pr.checks?.failingNames ?? [] as check}<a href={`${pr.url}/checks`} target="_blank" rel="noreferrer">{check} failed ↗</a>{/each}
     {#if info?.checkNames.length}<p class="muted small">{info.checkNames.join(' · ')}</p>{/if}
    {:else}
     {#if review.checks.length}<h3>Checks</h3>{/if}
     {#each review.checks as check}<p class="small">{check.name} · <span class="muted">{check.state.toLowerCase().replaceAll('_',' ')}</span></p>{/each}
    {/if}
    {#if info}
     <h3>Comments on the code</h3>
     <p class="small">{info.openThreads} still open · {info.settledThreads} settled{info.moreThreads ? ' · More on GitHub' : ''}</p>
     {#if info.latestComment}<p class="muted small">{info.latestComment}</p>{/if}
     {#if info.labels.length || info.milestone || info.issues.length}
      <h3>Linked</h3>
      {#if info.labels.length}<p class="small">{info.labels.join(' · ')}</p>{/if}
      {#if info.milestone}<p class="small">Milestone · {info.milestone}</p>{/if}
      {#each info.issues as issue}<a href={issue.url} target="_blank" rel="noreferrer">#{issue.number} {issue.title} · {issue.state.toLowerCase()}</a>{/each}
     {/if}
    {/if}
    {#if folders.length || commits.length}
     <h3>Changes</h3>
     {#each folders as folder}<p class="small">{folder}</p>{/each}
     {#each commits as commit}<p class="small muted">{commit}</p>{/each}
     {#if pr}<a href={`${pr.url}/commits`} target="_blank" rel="noreferrer">All commits ↗</a>{/if}
    {/if}
    {#if pr}<p class="muted small">{pr.repo} #{pr.number} · Checked {age(pr.checkedAt)}</p>{/if}
   </div>
  {/if}
 </div>
 {#if open}<div class="threads"><PullReviewThreads title="All review threads" threads={review.threads.map(thread=>({thread,line:thread.line}))}/></div>{/if}
</section>
<style>
 .overview { padding: 10px max(14px, env(safe-area-inset-right)) 8px max(14px, env(safe-area-inset-left)); background: var(--chat-bg); font-size: .8125rem; overflow-wrap: anywhere; }
 .overview.open { max-height: min(46dvh, 420px); overflow-y: auto; }
 .who { display: flex; align-items: center; gap: 10px; }
 .who p { margin: 0; line-height: 1.35; }
 .muted { color: var(--chat-fg-muted); }
 .small { font-size: .75rem; }
 .state { margin-inline: 4px; padding: 1px 8px; border-radius: 99px; background: var(--chat-surface-2); color: var(--accent-2); font-size: .6875rem; font-weight: 600; text-transform: capitalize; }
 .quiet, .toggle, .side a { color: var(--accent-2); }
 .quiet { font-size: .75rem; white-space: nowrap; }
 .quiet:hover, .side a:hover { text-decoration: underline; }
 .toggle { display: inline-flex; align-items: center; gap: 3px; padding: 4px 9px; border-radius: 8px; font-size: .75rem; font-weight: 600; white-space: nowrap; }
 .toggle:hover { background: var(--chat-surface-2); }
 .toggle :global(svg) { transition: transform .15s; }
 .facts { display: flex; flex-wrap: wrap; gap: 4px 22px; margin: 8px 0 0 42px; }
 .facts > div { display: flex; gap: 6px; min-width: 0; }
 .facts dt { color: var(--chat-fg-muted); }
 .facts dd { margin: 0; font-weight: 500; }
 .facts .bad { color: var(--chat-danger); }
 .add { color: var(--chat-success); font-family: var(--font-mono); font-size: .75rem; }
 .del { color: var(--chat-danger); font-family: var(--font-mono); font-size: .75rem; }
 .note { margin: 6px 0 0 42px; color: var(--chat-fg-muted); font-size: .75rem; }
 .body { margin: 8px 0 0 42px; display: grid; gap: 4px 28px; grid-template-columns: minmax(0, 1fr); }
 .open .body { grid-template-columns: minmax(0, 1.7fr) minmax(220px, 1fr); }
 .about { min-width: 0; max-width: 70ch; }
 .excerpt { margin: 0; max-width: 80ch; color: var(--chat-fg-muted); line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
 .about { font-size: .8125rem; }
 .about :global(p), .about :global(li) { font-size: .8125rem; line-height: 1.55; }
 .about :global(h1), .about :global(h2), .about :global(h3) { font-size: .875rem; margin: .6rem 0 .2rem; }
 .side { min-width: 0; display: flex; flex-direction: column; gap: 4px; padding: 10px 14px; border-radius: 12px; background: var(--chat-surface); }
 .side h3 { margin-top: 10px; font-size: .6875rem; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--chat-fg-muted); }
 .side h3:first-child { margin-top: 0; }
 .side p { margin: 0; }
 .person { display: flex; align-items: center; gap: 8px; padding: 2px 0; }
 .threads { margin-left: 42px; }
 .threads :global(section) { border-top: 0; padding-inline: 0; }
 @media (max-width: 900px) { .open .body { grid-template-columns: minmax(0, 1fr); } .facts, .note, .body, .threads { margin-left: 0; } }
</style>
