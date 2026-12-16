<script lang="ts">
 import PullReviewThreads from './PullReviewThreads.svelte';
 import PullOverview from '../PullOverview.svelte';
 import type { PullReviewSnapshot } from '@kemiri/protocol';
 import type { HarnessClient } from '@kemiri/client';
 let {review,client,projectId}:{review:PullReviewSnapshot;client:HarnessClient;projectId:string}=$props();
</script>
<PullOverview {client} {projectId} ref={review.url} snapshot={review}/>
<PullReviewThreads title="All review threads" threads={review.threads.map(thread=>({thread,line:thread.line}))}/>
