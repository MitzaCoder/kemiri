<script lang="ts">
	import type { ProjectsDeletePreviewResponse } from '@kemiri/protocol';
	import { countOf, erasedRows, lostSummary, lostText, lostWork, runningText, unlandedText } from '#lib/project-delete.js';
	import { Button } from './ui/button/index.js';

	/** What deleting a project does: what goes, what the owner would regret, what is stopped, what stays. */
	let { preview, computer }: { preview: ProjectsDeletePreviewResponse; computer: string } = $props();
	/** A project can have dozens of workspaces. The worst come first and the rest are one press away. */
	const FIRST = 5;
	let all = $state(false);
	const { erased, kept } = $derived(preview);
	const lost = $derived(lostWork(preview.workspaces));
	const shown = $derived(all || lost.length <= FIRST + 1 ? lost : lost.slice(0, FIRST));
	const running = $derived(runningText(preview));
	const unlanded = $derived(unlandedText(preview.workspaces));
</script>

<section aria-labelledby="delete-erased">
	<h3 id="delete-erased">Erased</h3>
	{#if !preview.storeReadable}
		<p class="mb-1.5">Kemiri cannot open this project's history, so its chats and tasks could not be counted. You can still delete it.</p>
	{/if}
	<dl>
		{#each erasedRows(preview) as { label, text } (label)}<dt>{label}</dt><dd>{text}</dd>{/each}
	</dl>
</section>
{#if lost.length || erased.savedChanges}
	<section aria-labelledby="delete-lost">
		<h3 id="delete-lost" class="lost">Would be lost{lost.length > 1 ? ` · ${countOf(lost.length, 'workspace')}` : ''}</h3>
		{#if lost.length}
			{#if lost.length > FIRST + 1}<p class="mb-1.5">{lostSummary(lost)}</p>{/if}
			<ul id="delete-lost-list">
				{#each shown as workspace (workspace.path)}
					<li><strong title={workspace.path}>{workspace.label}</strong><span>{lostText(workspace)}</span></li>
				{/each}
			</ul>
			{#if shown.length < lost.length || all}
				<Button variant="link" size="sm" class="h-7 px-0 max-sm:h-10" aria-expanded={all} aria-controls="delete-lost-list" onclick={() => { all = !all; }}>{all ? 'Show fewer' : `Show all ${lost.length}`}</Button>
			{/if}
		{/if}
		{#if erased.savedChanges}<p class="mt-1">Changes saved from {countOf(erased.savedChanges, 'deleted coordinator')} are erased too.</p>{/if}
	</section>
{/if}
{#if running}
	<section><p class="font-semibold text-amber-700 dark:text-amber-400"><span aria-hidden="true" class="mr-1">●</span>{running}</p></section>
{/if}
<section aria-labelledby="delete-stays">
	<h3 id="delete-stays">Stays</h3>
	<ul class="stays">
		{#if unlanded}<li>{unlanded}</li>{/if}
		{#if kept.sameFolderProjects.length}<li>{kept.sameFolderProjects.join(', ')} {kept.sameFolderProjects.length === 1 ? 'uses' : 'use'} the same code and {kept.sameFolderProjects.length === 1 ? 'is' : 'are'} not affected.</li>{/if}
		{#if kept.globalNotes}<li>{countOf(kept.globalNotes, 'shared memory note')}, without this project's name.</li>{/if}
		<li>Its costs, in {computer}'s Usage under Deleted projects.</li>
	</ul>
</section>

<style>
	section { border-top: 1px solid var(--chat-border); padding: .5rem 0; overflow-wrap: anywhere; }
	section:first-child { border-top: 0; padding-top: 0; }
	h3, dt { color: var(--chat-fg-muted); }
	h3 { font-size: .6875rem; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; margin-bottom: .3rem; }
	h3.lost { color: var(--color-amber-700); }
	:global(.dark) h3.lost { color: var(--color-amber-400); }
	dl { display: grid; grid-template-columns: 5.5rem 1fr; gap: .2rem .5rem; }
	#delete-lost-list { display: grid; gap: .3rem; }
	#delete-lost-list li { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: .5rem; }
	#delete-lost-list strong { font-weight: 600; }
	.stays { display: grid; gap: .2rem; }
</style>
