import type { HarnessClient } from '@kemiri/client';
import type { PullReviewSnapshot, RefDetails } from '@kemiri/protocol';
import { checksWords, reviewLines } from '#lib/ref-card.js';
import { reviewGlance } from '#lib/code/pull-reading.js';
import { age, mergeWords, reviewWords } from '../PullOverview.svelte';

/**
 * What the wide pull request screen knows about the pull request itself: the GitHub overview and the words for it.
 * The glance line under the title and the Overview page read the same model, so they cannot disagree.
 * Call it while a component is being created; it loads the overview and reloads when the pull request changes.
 */
export function createPullOverview(getClient: () => HarnessClient, getProjectId: () => string, getReview: () => PullReviewSnapshot | undefined) {
 let pr = $state.raw<Extract<RefDetails, { kind: 'pull' }>>();
 let loading = $state(true);
 $effect(() => {
  const ref = getReview()?.url, client = getClient(), projectId = getProjectId();
  if (!ref) return;
  let disposed = false;
  loading = true; pr = undefined;
  void client.readRefDetails(projectId, ref).catch(() => null).then(result => {
   if (disposed) return;
   if (result?.kind === 'pull') pr = result;
   loading = false;
  });
  return () => { disposed = true; };
 });
 const review = $derived(getReview());
 const info = $derived(pr?.overview);
 const author = $derived(info?.authorName ?? review?.author ?? 'Unknown');
 const state = $derived(pr?.state ?? review?.state.toLowerCase() ?? 'open');
 const failing = $derived(!!pr?.checks?.failing || !!review?.checks.some(check => ['FAILURE', 'ERROR', 'TIMED_OUT'].includes(check.state.toUpperCase())));
 const body = $derived(info?.body.trim() || review?.body || 'No description');
 const lines = $derived(pr ? reviewLines(pr.reviews) : [{ tone: 'todo', text: reviewWords(review?.reviewDecision) }]);
 const reviewShort = $derived(pr ? reviewGlance(pr.reviews) : reviewWords(review?.reviewDecision));
 const checks = $derived(pr ? pr.checks ? checksWords(pr.checks) : 'No checks' : review?.checks.length ? `${review.checks.length} ${review.checks.length === 1 ? 'check' : 'checks'}` : 'No checks');
 const conflicts = $derived(pr ? pr.conflicts : review?.mergeable === 'CONFLICTING' ? true : review?.mergeable === 'MERGEABLE' ? false : null);
 const merge = $derived(pr && info ? mergeWords(info.mergeState, pr.baseBranch) : conflicts === null ? 'Checking for conflicts' : `${conflicts ? 'Has' : 'No'} conflicts with ${review?.baseBranch ?? 'the base'}`);
 const live = $derived(state === 'open' || state === 'draft');
 const people = $derived(pr ? [{ label: 'Waiting on', names: pr.reviews.waitingOn }, { label: 'Asked for changes', names: pr.reviews.changesRequestedBy }, { label: 'Approved', names: pr.reviews.approvedBy }].filter(group => group.names.length) : []);
 return {
  get pr() { return pr; }, get loading() { return loading; }, get info() { return info; }, get author() { return author; }, get state() { return state; },
  get failing() { return failing; }, get body() { return body; }, get lines() { return lines; }, get reviewShort() { return reviewShort; }, get checks() { return checks; }, get merge() { return merge; },
  get live() { return live; }, get people() { return people; },
  get updated() { return pr?.updatedAt; },
  age,
 };
}
export type PullOverview = ReturnType<typeof createPullOverview>;
