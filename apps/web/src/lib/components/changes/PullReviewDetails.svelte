<script lang="ts">
 import PullReviewThreads from './PullReviewThreads.svelte';
 import type { PullReviewSnapshot } from '@kemiri/protocol';
 let {review}:{review:PullReviewSnapshot}=$props();
</script>
<p class="text-sm text-(--chat-fg-muted)">{review.repo} · {review.author ?? 'Unknown'} · {review.headBranch} → {review.baseBranch}</p>
<p>{review.state} · {review.reviewDecision?.replaceAll('_',' ') ?? 'No review decision'} · {review.mergeable ?? 'Unknown merge status'}</p>
<p class="whitespace-pre-wrap break-words">{review.body || 'No description'}</p>
<h3 class="font-semibold">Checks</h3>
{#each review.checks as check}<p>{check.name} · {check.state}</p>{:else}<p>No checks</p>{/each}
<h3 class="font-semibold">Commits</h3>
{#each review.commits as commit}<p>{commit.hash.slice(0,8)} · {commit.subject}</p>{/each}
<p>{review.threads.filter(thread=>!thread.resolved).length} unresolved threads · {review.threads.filter(thread=>thread.resolved).length} resolved{review.threadsTruncated?' · More on GitHub':''}</p>
<a class="underline" href={review.url} target="_blank" rel="noreferrer">Open on GitHub ↗</a>

<PullReviewThreads title="All review threads" threads={review.threads.map(thread=>({thread,line:thread.line}))}/>
