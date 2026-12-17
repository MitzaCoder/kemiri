<script lang="ts">
 /**
  * The Overview tab of a pull request on a wide screen: the whole overview as a page that fills the pane, with no
  * capped scroll box. Who opened it, review, checks, merge and size as tiles, the pre-read, the description, every
  * review thread, and people, checks, comments, linked work and commits beside them. Start reading hands the pane to the code.
  */
 import type { Snippet } from 'svelte';
 import type { PullReviewSnapshot } from '@kemiri/protocol';
 import ChevronRight from '@lucide/svelte/icons/chevron-right';
 import PullAvatar from '../PullAvatar.svelte';
 import Markdown from '../markdown/Markdown.svelte';
 import PullReviewThreads from './PullReviewThreads.svelte';
 import type { PullOverview } from './pull-overview.svelte.js';
 import { checksWords } from '#lib/ref-card.js';
 import { readingLabel } from '#lib/code/pull-reading.js';
 let { review, overview, started, fileName, onstart, agent }: { review: PullReviewSnapshot; overview: PullOverview; started: boolean; fileName?: string; onstart: () => void; agent?: Snippet } = $props();
 const pr = $derived(overview.pr), info = $derived(overview.info);
 const commits = $derived(review.commits.map(commit => `${commit.hash.slice(0, 8)} · ${commit.subject}`));
 const folders = $derived(info?.folders.slice(0, 6) ?? []);
 const reviewers = $derived(overview.people.flatMap(group => group.names).map(login => ({ login, person: info?.people.find(person => person.login === login) })).slice(0, 6));
 const checkBar = $derived(pr?.checks ? [...Array(Math.min(pr.checks.passed, 24)).fill('ok'), ...Array(Math.min(pr.checks.failing, 12)).fill('bad'), ...Array(Math.min(pr.checks.running, 12)).fill('run')] as ('ok' | 'bad' | 'run')[] : []);
 const openThreads = $derived(review.threads.filter(thread => !thread.resolved).length);
 const waitingLine = $derived(overview.lines.slice(1).map(line => line.text).join(' · '));
</script>
<div class="overview-page" data-pull-overview aria-label="Pull request overview" role="region">
 <div class="inner">
  <div class="who">
   <PullAvatar name={overview.author} url={info?.avatarUrl}/>
   <p class="min-w-0 flex-1">
    <strong>{overview.author}</strong>{#if pr?.author && pr.author !== overview.author}{' '}<span class="muted">{pr.author}</span>{/if}
    {' '}<span class="muted">{info?.createdAt ? `opened it ${overview.age(info.createdAt)}` : 'opened this'}{#if overview.updated}{' '}· updated {overview.age(overview.updated)}{/if}</span>
   </p>
   <a class="quiet" href={review.url} target="_blank" rel="noreferrer">Open on GitHub ↗</a>
   <button class="start" type="button" data-start-reading onclick={onstart}>{readingLabel(started, fileName)}<ChevronRight size={14} strokeWidth={2.4}/></button>
  </div>
  <h3 class="title">{review.title} <span class="muted">#{review.number}</span></h3>
  <p class="branches"><span class="state">{overview.state}</span><code>{review.headBranch}</code> into <code>{review.baseBranch}</code>{#if pr}<span>· {pr.repo}</span>{/if}</p>
  {#if overview.loading}<p class="note" role="status">Reading GitHub…</p>{:else if !pr || pr.stale}<p class="note" role="status">Could not refresh the GitHub details. Showing what the review copy has.</p>{/if}
  <div class="tiles">
   <div class="tile"><span class="k">Review</span><b>{overview.lines[0]?.text}</b>{#if waitingLine}<small>{waitingLine}</small>{/if}{#if reviewers.length}<div class="avs">{#each reviewers as row (row.login)}<PullAvatar small name={row.person?.name ?? row.login} url={row.person?.avatarUrl}/>{/each}</div>{/if}</div>
   <div class="tile"><span class="k">Checks</span><b class:bad={overview.failing}>{overview.checks}</b>{#if pr?.checks?.failingNames.length}<small>{pr.checks.failingNames.slice(0, 2).join(', ')} failed</small>{/if}{#if checkBar.length}<div class="ckbar" aria-hidden="true">{#each checkBar as kind}<i class={kind}></i>{/each}</div>{/if}</div>
   {#if overview.live}<div class="tile"><span class="k">Merge</span><b>{overview.merge}</b>{#if pr}<small>{pr.conflicts === null ? 'Checking for conflicts' : `${pr.conflicts ? 'Has' : 'No'} conflicts with ${pr.baseBranch}`}</small>{/if}</div>{/if}
   {#if pr}<div class="tile"><span class="k">Size</span><b><span class="add">+{pr.additions}</span> <span class="del">−{pr.deletions}</span> in {pr.changedFiles} {pr.changedFiles === 1 ? 'file' : 'files'}</b>{#if info}<small>{info.commitCount} {info.commitCount === 1 ? 'commit' : 'commits'} · {info.commentCount ?? 0} comments</small>{/if}</div>{/if}
  </div>
  <div class="cols">
   <div class="main">
    {@render agent?.()}
    <h3 class="lab">Description</h3>
    <div class="about"><Markdown source={overview.body} imageLink={review.url}/></div>
    <h3 class="lab threads-lab">All review threads · {openThreads} open, {review.threads.length - openThreads} settled</h3>
    <div class="threads"><PullReviewThreads title="" threads={review.threads.map(thread => ({ thread, line: thread.line }))}/></div>
    {#if !review.threads.length}<p class="muted small">No review threads yet.</p>{/if}
   </div>
   <aside class="side" aria-label="About this pull request">
    {#if overview.people.length}
     <h3>People</h3>
     {#each overview.people as group (group.label)}{#each group.names as login (login)}
      {@const person = info?.people.find(person => person.login === login)}
      <div class="person"><PullAvatar name={person?.name ?? login} url={person?.avatarUrl}/><div><strong>{person?.name ?? login}</strong>{#if person?.name}{' '}<span class="muted">{login}</span>{/if}<div class="muted small">{group.label}{#if person?.submittedAt && group.label !== 'Waiting on'}{' '}· {overview.age(person.submittedAt)}{/if}</div></div></div>
     {/each}{/each}
    {/if}
    {#if info}<p class="muted small">Assigned to {info.assignees.join(', ') || 'nobody'}</p>{/if}
    {#if pr}
     <h3>Checks · {pr.checks ? checksWords(pr.checks) : 'none'}</h3>
     {#each pr.checks?.failingNames ?? [] as check}<a href={`${pr.url}/checks`} target="_blank" rel="noreferrer">{check} failed ↗</a>{/each}
     {#if info?.checkNames.length}<p class="muted small">{info.checkNames.join(' · ')}</p>{/if}
    {:else}
     {#if review.checks.length}<h3>Checks</h3>{/if}
     {#each review.checks as check}<p class="small">{check.name} · <span class="muted">{check.state.toLowerCase().replaceAll('_', ' ')}</span></p>{/each}
    {/if}
    {#if info}
     <h3>Comments on the code</h3>
     <p class="small">{info.openThreads} still open · {info.settledThreads} settled{info.moreThreads ? ' · More on GitHub' : ''}</p>
     {#if info.latestComment}<p class="muted small">{info.latestComment}</p>{/if}
     {#if info.labels.length || info.milestone || info.issues.length}
      <h3>Linked</h3>
      {#if info.labels.length}<p class="small">{info.labels.join(' · ')}</p>{/if}
      {#if info.milestone}<p class="small">Milestone · {info.milestone}</p>{/if}
      {#each info.issues as issue (issue.number)}<a href={issue.url} target="_blank" rel="noreferrer">#{issue.number} {issue.title} · {issue.state.toLowerCase()}</a>{/each}
     {/if}
    {/if}
    {#if folders.length || commits.length}
     <h3>Changes</h3>
     {#each folders as folder (folder)}<p class="small">{folder}</p>{/each}
     {#each commits as commit (commit)}<p class="small muted">{commit}</p>{/each}
     {#if pr}<a href={`${pr.url}/commits`} target="_blank" rel="noreferrer">All commits ↗</a>{/if}
    {/if}
    {#if pr}<p class="muted small">{pr.repo} #{pr.number} · Checked {overview.age(pr.checkedAt)}</p>{/if}
   </aside>
  </div>
 </div>
</div>
<style>
 .overview-page { flex: 1; min-height: 0; overflow: auto; background: var(--chat-bg); font-size: .8125rem; overflow-wrap: anywhere; animation: ov-in .36s cubic-bezier(.2,.8,.2,1) both; }
 @keyframes ov-in { from { opacity: 0; transform: translateY(-10px); } }
 .inner { max-width: 1000px; margin: 0 auto; padding: 22px 28px 60px; }
 .muted { color: var(--chat-fg-muted); }
 .small { font-size: .75rem; }
 .who { display: flex; align-items: center; gap: 10px; font-size: .8125rem; }
 .who p { margin: 0; line-height: 1.35; }
 .quiet { color: var(--accent-2); font-size: .75rem; white-space: nowrap; }
 .quiet:hover, .side a:hover { text-decoration: underline; }
 .start { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; padding: 0 14px; border-radius: 999px; font-weight: 650; font-size: 12.5px; white-space: nowrap; color: var(--chat-bg); background: var(--accent-2); transition: transform .15s, filter .15s; }
 .start:hover { filter: brightness(1.06); }
 .start:active { transform: scale(.97); }
 .title { margin: 14px 0 8px; font-size: 23px; line-height: 1.22; letter-spacing: -.018em; font-weight: 680; }
 .title .muted { font-weight: 500; }
 .branches { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0; color: var(--chat-fg-muted); font-size: 12.5px; }
 .branches code { font: 11.5px var(--font-mono); padding: 1px 6px; border-radius: 6px; background: var(--chat-surface-2); }
 .state { display: inline-block; padding: 1px 9px; border-radius: 99px; background: color-mix(in srgb, var(--accent-2) 13%, transparent); color: var(--accent-2); font-size: 11px; font-weight: 650; }
 .note { margin: 8px 0 0; color: var(--chat-fg-muted); font-size: .75rem; }
 .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; margin: 20px 0 22px; }
 .tile { display: grid; gap: 3px; align-content: start; padding: 12px 14px 13px; border-radius: 14px; background: var(--chat-surface); }
 .tile .k { font-size: 11px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; color: var(--chat-fg-muted); }
 .tile b { font-size: 13.5px; font-weight: 650; line-height: 1.3; }
 .tile b.bad { color: var(--chat-danger); }
 .tile small { font-size: 12px; color: var(--chat-fg-muted); }
 .avs { display: flex; margin-top: 5px; }
 .avs :global(span) { margin-right: -4px; box-shadow: 0 0 0 2px var(--chat-surface); }
 .ckbar { display: flex; gap: 2px; margin-top: 8px; }
 .ckbar i { flex: 1; height: 4px; border-radius: 2px; background: var(--chat-success); }
 .ckbar i.bad { background: var(--chat-danger); }
 .ckbar i.run { background: var(--accent-2); animation: pulse 1.4s ease-in-out infinite; }
 @keyframes pulse { 50% { opacity: .3; } }
 .add { color: var(--chat-success); font-family: var(--font-mono); font-size: .75rem; }
 .del { color: var(--chat-danger); font-family: var(--font-mono); font-size: .75rem; }
 .cols { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(220px, 1fr); gap: 26px; }
 .main { min-width: 0; }
 .lab { margin: 14px 0 5px; font-size: 11px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; color: var(--chat-fg-muted); }
 .threads-lab { margin-top: 22px; }
 .about { max-width: 68ch; font-size: .84rem; }
 .about :global(p), .about :global(li) { font-size: .84rem; line-height: 1.62; }
 .about :global(h1), .about :global(h2), .about :global(h3) { font-size: .9rem; margin: .7rem 0 .25rem; }
 .threads :global(section) { max-height: none; overflow: visible; border-top: 0; padding-inline: 0; }
 .threads :global(h3) { display: none; }
 .side { align-self: start; min-width: 0; display: flex; flex-direction: column; gap: 3px; padding: 14px 16px; border-radius: 14px; background: var(--chat-surface); font-size: .78rem; }
 .side h3 { margin: 14px 0 5px; font-size: 11px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; color: var(--chat-fg-muted); }
 .side h3:first-child { margin-top: 0; }
 .side p { margin: 0; }
 .side a { color: var(--accent-2); }
 .person { display: flex; align-items: center; gap: 9px; padding: 3px 0; }
 @media (max-width: 900px) { .cols { grid-template-columns: minmax(0, 1fr); } .inner { padding-inline: 16px; } }
 @media (prefers-reduced-motion: reduce) { .overview-page, .ckbar i.run { animation-duration: .01ms; } }
</style>
