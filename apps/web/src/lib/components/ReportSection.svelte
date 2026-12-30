<!--
	{ task, section, class? }: render one report body from the task's ID and report.
	The host owns the section heading, its anchor and its placement. Proof uses the standard
	project artifact context if provided; the report and captions do not require it.
-->
<script lang="ts">
	import type { ReportSectionViews } from '@kemiri/protocol';
	import type { Artifact, ReportBlock, ReportBlockSection } from '@kemiri/protocol';
	import { artifactScope, useArtifactFeed } from '#lib/artifacts.svelte.js';
	import { artifactTitle } from '#lib/artifacts.js';
	import { numericColumns, readReportSection, reportBlockGroups, reportProofArtifact, type TaskReportSections } from '#lib/report-sections.js';
	import { isReportSectionView } from '#lib/report-section-view.js';
	import ReportSectionView from './ReportSectionView.svelte';
	import ReportSectionBody from './ReportSectionBody.svelte';
	import ArtifactDialog from './artifacts/ArtifactDialog.svelte';
	import ArtifactThumb from './artifacts/ArtifactThumb.svelte';
	import Markdown from './markdown/Markdown.svelte';
	import ReportStepCopy from './ReportStepCopy.svelte';

	let { task, section, class: className = '' }: {
		task: { id: string; report: TaskReportSections & { sectionViews?: ReportSectionViews } };
		section: ReportBlockSection;
		class?: string;
	} = $props();
	const content = $derived(readReportSection(task.report, section));
	const scope = artifactScope();
	const artifactConnection = $derived(scope?.());
	const view = $derived(section === 'results' || section === 'notDone' ? task.report.sectionViews?.[section] : undefined);
	const proofFeed = useArtifactFeed(() => artifactConnection?.available && content.kind === 'blocks' &&
		content.blocks.some(block => block.kind === 'proof')
		? { client: artifactConnection.client, projectId: artifactConnection.projectId, filter: { taskId: task.id } }
		: undefined);
	/** A title reads as the start of its paragraph, so it ends like a sentence. */
	const boldStart = (title: string) => /[.!?:…]$/.test(title.trim()) ? title.trim() : `${title.trim()}.`;
	let preview = $state<Artifact>();
	let previewOpen = $state(false);
</script>

{#snippet prose(text: string)}<Markdown source={text} inline class="report-block-prose" />{/snippet}

{#snippet reportBlock(block: ReportBlock)}
	{#if block.kind === 'outcome'}
		<div class:summary-lead={section === 'summary'}>{@render prose(block.text)}</div>
	{:else if block.kind === 'heading'}
		<h3 class="report-heading">{block.text}</h3>
	{:else if block.kind === 'text'}
		{@render prose(block.text)}
	{:else if block.kind === 'list'}
		<svelte:element this={block.ordered ? 'ol' : 'ul'} class={block.ordered ? 'report-steps' : 'report-bullets'}>
			{#each block.items as item}<li>{@render prose(item)}</li>{/each}
		</svelte:element>
	{:else if block.kind === 'table'}
		{@const numeric = numericColumns(block)}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (a wide table scrolls sideways, also from the keyboard) -->
		<div class="report-table" role="region" aria-label="Table: {block.columns.filter(Boolean).join(', ')}" tabindex="0">
			<table>
				<thead><tr>{#each block.columns as column, index}<th scope="col" class:numeric={numeric[index]}>{@render prose(column)}</th>{/each}</tr></thead>
				<tbody>
					{#each block.rows as row}
						<tr>
							{#each row as cell, index}
								{#if index === 0}<th scope="row">{@render prose(cell)}</th>
								{:else}<td class:numeric={numeric[index]}>{@render prose(cell)}</td>{/if}
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{:else if block.kind === 'finding' || block.kind === 'risk'}
		<strong>{boldStart(block.title)}</strong> {@render prose(block.text)}
	{:else if block.kind === 'setup'}
		<div class="report-setup">
			<h3 class="block-title">{block.title}</h3>
			<dl>
				{#each block.facts as fact}
					<div><dt>{fact.label}</dt><dd>{fact.value}</dd></div>
				{/each}
			</dl>
		</div>
	{:else if block.kind === 'proof'}
		{@const artifact = reportProofArtifact(block, proofFeed.current?.artifacts ?? [])}
		<figure class="report-proof">
			{#if artifact && artifactConnection}
				<button type="button" class="proof-button" aria-label="Open proof: {artifactTitle(artifact)}" title={artifactTitle(artifact)}
					onclick={() => { preview = artifact; previewOpen = true; }}>
					<ArtifactThumb {artifact} client={artifactConnection.client} class="aspect-video w-full" />
				</button>
			{/if}
			<figcaption>{@render prose(block.text)}
				{#if !artifact || !artifactConnection}<p class="report-label">{proofFeed.current && !proofFeed.current.loaded ? 'Loading proof…' : 'Proof file unavailable'}</p>{/if}</figcaption>
		</figure>
	{:else if block.kind === 'cleanup'}
		<div class="report-cleanup"><span class="report-label">Cleaned up:</span> {@render prose(block.text)}</div>
	{:else if block.kind === 'metric'}
		<div class="report-metric">
			<div class="metric-value">{block.value}{#if block.unit}<span>{` ${block.unit}`}</span>{/if}</div>
			<p class="block-title">{block.label}</p>
			{#if block.context}{@render prose(block.context)}{/if}
		</div>
	{:else if block.kind === 'step'}
		{@render prose(block.text)}
		{#if block.copyText !== undefined}<ReportStepCopy text={block.copyText} language={block.language} />{/if}
	{:else if block.kind === 'nextAction'}
		<div>{@render prose(block.text)}</div>
	{:else if block.kind === 'markdown'}
		<Markdown source={block.text} class="report-block-prose" />
	{/if}
{/snippet}

{#if content.kind === 'blocks'}
	<div class="report-blocks {className}">
		{#each reportBlockGroups(content.blocks) as group}
			{#if (group.kind === 'finding' || group.kind === 'risk') && section === 'notDone'}
				<ul class="report-bullets">{#each group.blocks as block}<li>{@render reportBlock(block)}</li>{/each}</ul>
			{:else if group.kind === 'finding' || group.kind === 'risk'}
				{#each group.blocks as block}<div class="report-paragraph">{@render reportBlock(block)}</div>{/each}
			{:else if group.kind === 'step'}
				<ol class="report-steps">{#each group.blocks as block}<li>{@render reportBlock(block)}</li>{/each}</ol>
			{:else if group.kind === 'metric' || group.kind === 'nextAction'}
				<div class:report-metrics={group.kind === 'metric'} class:report-actions={group.kind === 'nextAction'}>
					{#each group.blocks as block}{@render reportBlock(block)}{/each}
				</div>
			{:else}
				{#each group.blocks as block}{@render reportBlock(block)}{/each}
			{/if}
		{/each}
	</div>
	{#if artifactConnection && preview?.taskId === task.id && preview.projectId === artifactConnection.projectId}
		<ArtifactDialog artifact={preview} client={artifactConnection.client} bind:open={previewOpen} />
	{/if}
{:else}
	<ReportSectionBody {section} markdown={content.markdown} class={className} />
{/if}

{#if artifactConnection?.reportSectionViews && view !== undefined}
	{#if artifactConnection.available && isReportSectionView(view)}
		{#key JSON.stringify([artifactConnection.projectId, task.id, section, view.artifactId, view.version, view.label])}
			<ReportSectionView client={artifactConnection.client} projectId={artifactConnection.projectId} {view} />
		{/key}
	{:else}
		<p class="report-label">View unavailable</p>
	{/if}
{/if}

<style>
	.report-blocks {
		container: report-blocks / inline-size;
		display: grid;
		gap: 1em;
		min-inline-size: 0;
		max-inline-size: 42rem;
		line-height: var(--task-summary-line-height, 1.6);
		overflow-wrap: anywhere;
	}
	.report-blocks :global(.report-block-prose) { font-size: inherit; line-height: inherit; }
	.summary-lead { font-size: var(--task-summary-size, 1.125em); }
	.block-title { font-weight: 700; margin: 0; }
	.report-heading { margin: .5em 0 -.35em; font-size: 1.125rem; font-weight: 700; line-height: 1.35; letter-spacing: -.01em; }
	.report-heading:first-child { margin-block-start: 0; }
	.report-table { overflow-x: auto; }
	.report-table:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; }
	.report-table table { inline-size: 100%; border-collapse: collapse; font-size: .9375em; font-variant-numeric: tabular-nums; overflow-wrap: break-word; }
	.report-table th, .report-table td { padding: .5em 0 .5em 1.2em; border-block-end: 1px solid var(--chat-border); text-align: start; vertical-align: baseline; font-weight: 500; }
	.report-table :is(th, td):first-child { padding-inline-start: 0; }
	.report-table td:not(.numeric) { min-inline-size: 7em; font-weight: 400; }
	.report-table .numeric { text-align: end; white-space: nowrap; }
	.report-table thead th { padding-block-start: 0; color: var(--chat-fg-muted); font-size: .875em; }
	.report-label { color: var(--chat-fg-muted); font-size: .875em; font-weight: 600; }
	.report-bullets, .report-steps, .report-actions { display: grid; gap: .5em; margin: 0; }
	.report-bullets { list-style: disc; padding-inline-start: 1.1em; }
	.report-bullets li::marker { color: var(--chat-fg-subtle); }
	.report-paragraph :global(.report-block-prose), .report-bullets :global(.report-block-prose) { display: inline; }
	.report-paragraph strong, .report-bullets strong { font-weight: 650; }
	.report-steps { list-style: decimal; padding-inline-start: 1.6em; }
	.report-steps li { min-inline-size: 0; padding-inline-start: .2em; }
	.report-steps li::marker { color: var(--chat-fg-muted); font-weight: 650; }
	.report-setup {
		padding: .65em .85em;
		border: 1px solid var(--chat-border);
		border-radius: var(--radius-lg);
		background: var(--chat-surface-2);
	}
	.report-setup dl { margin: .35em 0 0; display: grid; gap: .3em; }
	.report-setup dl > div { display: grid; grid-template-columns: minmax(0, 9em) minmax(0, 1fr); column-gap: .8em; }
	.report-setup dt { color: var(--chat-fg-muted); }
	.report-setup dd { margin: 0; }
	@container report-blocks (max-width: 23rem) {
		.report-setup dl { gap: .45em; }
		.report-setup dl > div { grid-template-columns: minmax(0, 1fr); }
		.report-setup dt { line-height: 1.3; }
		.report-heading { font-size: 1.0625rem; }
	}
	.report-proof { display: grid; grid-template-columns: 7rem minmax(0, 1fr); align-items: center; gap: .85em; margin: 0; }
	.report-proof:not(:has(.proof-button)) { grid-template-columns: minmax(0, 1fr); }
	.proof-button { min-block-size: 2.75rem; overflow: hidden; border: 1px solid var(--chat-border); border-radius: var(--radius-md); cursor: pointer; }
	.proof-button:hover { border-color: var(--accent-2); }
	.proof-button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; }
	.report-cleanup :global(.report-block-prose) { display: inline; }
	.report-cleanup .report-label { margin-inline-end: .4em; }
	.report-metrics { display: flex; flex-wrap: wrap; gap: .75em 1em; }
	.report-metric { flex: 1 1 10em; min-inline-size: 0; border-inline-start: 1px solid var(--chat-border-strong); padding-inline-start: .75em; }
	.metric-value { font-size: 1.5em; line-height: 1.25; font-weight: 700; font-variant-numeric: tabular-nums; }
	.metric-value span { font-size: .65em; font-weight: 500; }
</style>
