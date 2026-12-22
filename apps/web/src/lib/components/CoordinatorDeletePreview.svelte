<script lang="ts">
	import type { ThreadsDeletePreviewResponse } from '@kemiri/protocol';
	import { Button } from './ui/button/index.js';

	let { preview, title, pending, cancel, confirm }: {
		preview: ThreadsDeletePreviewResponse; title: string; pending: boolean;
		cancel: () => void; confirm: (keepOpenTasks: boolean, removeSoleWriterNotes: boolean) => void;
	} = $props();
	let keep = $state(false);
	let removeNotes = $state(false);
	const { erased, changed, kept } = $derived(preview);
	const chats = $derived(erased.chats);
	const running = $derived(Number(chats.runningTurn) + chats.runningWorkers + chats.runningJobs);
	const count = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`;
</script>

<div class="text-[13px] leading-snug">
	<section>
		<h3>Erased</h3>
		<dl>
			<dt>Chats</dt><dd>{title}, {count(chats.jobs, 'job')} and {count(chats.workers, 'worker')} · {count(chats.messageCount, 'message')}</dd>
			<dt>Tasks</dt><dd>{erased.requests.count + erased.parts.count}, with reports and history · {erased.openTasks.count} open
				{#if erased.openTasks.count}
					<label class="mt-1 flex items-center gap-2 text-(--chat-fg-muted)"><input type="checkbox" bind:checked={keep} disabled={pending} />Keep the {count(erased.openTasks.count, 'open task')} in General</label>
				{/if}
			</dd>
			<dt>Decisions</dt><dd>{erased.questions.count + erased.decisions.count} questions and decisions</dd>
			<dt>Answers</dt><dd>{erased.answers.count}</dd>
			<dt>Artifacts</dt><dd>{count(erased.artifacts.count, 'file')} in {count(erased.artifactVersions.count, 'version')}</dd>
			<dt>Schedules</dt><dd>{erased.schedules.count}</dd>
			<dt>Workspaces</dt><dd>{erased.workspaces.count}</dd>
			{#if erased.ignoredFiles}<dt>Files</dt><dd class="text-amber-700 dark:text-amber-400">Ignored files in its folders, such as .env, are erased too.</dd>{/if}
		</dl>
	</section>
	<section>
		<h3>Changed</h3>
		<dl>
			<dt>Memory</dt><dd>{count(kept.memoryNotes.count, 'note')} {kept.memoryNotes.count === 1 ? 'stays' : 'stay'} by default. Who wrote them is forgotten.
				{#if kept.soleWriterNotes.count}
					<label class="mt-1 flex items-center gap-2 text-(--chat-fg-muted)"><input type="checkbox" bind:checked={removeNotes} disabled={pending} />Remove notes only it wrote ({kept.soleWriterNotes.count})</label>
				{/if}
			</dd>
			<dt>Other tasks</dt><dd>{count(changed.handBack.count, 'part')} returned to request owners. {count(changed.blockers.count, 'blocker')} and {count(changed.links.count, 'link')} removed.</dd>
		</dl>
	</section>
	<section>
		<h3>Stays</h3>
		<dl>
			{#if kept.handedAway.count}<dt>Tasks</dt><dd>{kept.handedAway.count} handed to other coordinators</dd>{/if}
			<dt>Code</dt><dd>Commits in the repository and on GitHub, including changes not on main.</dd>
		</dl>
	</section>
	{#if running}
		<p class="my-2 font-semibold text-amber-700 dark:text-amber-400">● {count(running, 'turn')} running. Work stops before deletion.</p>
	{/if}
	<div class="mt-3 flex justify-end gap-2">
		<Button variant="outline" disabled={pending} onclick={cancel}>Cancel</Button>
		<Button class="max-sm:flex-1" variant="destructive" disabled={pending} onclick={() => confirm(keep, removeNotes)}>{running ? 'Stop and delete' : 'Delete forever'}</Button>
	</div>
</div>

<style>
	section { border-top: 1px solid var(--chat-border); padding: .5rem 0; }
	h3, dt { color: var(--chat-fg-muted); }
	h3 { font-size: .6875rem; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; margin-bottom: .35rem; }
	dl { display: grid; grid-template-columns: 6rem 1fr; gap: .3rem .5rem; overflow-wrap: anywhere; }
</style>
