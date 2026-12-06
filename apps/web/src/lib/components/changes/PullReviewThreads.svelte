<script lang="ts">
 import type { PullReviewThreadPlacement } from '@kemiri/protocol';
 let {threads,title}:{threads:PullReviewThreadPlacement[];title:string}=$props();
</script>
{#if threads.length}<section class="max-h-[40vh] overflow-auto border-t border-(--chat-border) p-2 text-sm"><h3 class="font-semibold">{title}</h3>
 {#each threads as {thread,line} (thread.id)}<details class="my-2 rounded border border-(--chat-border) p-2" open={!thread.resolved}><summary>{thread.resolved?'Resolved':'Unresolved'} · {thread.path} · {thread.side} {line ?? thread.originalLine ?? 'unknown line'}{thread.outdated?' · Outdated':''}</summary>{#if thread.quote}<pre class="whitespace-pre-wrap">{thread.quote}</pre>{/if}{#each thread.comments as comment}<p class="text-xs text-(--chat-fg-muted)">{comment.author ?? 'Unknown'} · {comment.at}</p><p class="whitespace-pre-wrap break-words">{comment.body}</p>{/each}{#if thread.truncated}<p>More replies on GitHub</p>{/if}</details>{/each}
</section>{/if}
