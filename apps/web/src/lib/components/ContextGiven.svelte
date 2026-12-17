<script lang="ts">
	import ArrowUpRightIcon from '@lucide/svelte/icons/arrow-up-right';
	import BookOpenIcon from '@lucide/svelte/icons/book-open';
	import FileTextIcon from '@lucide/svelte/icons/file-text';
	import SearchIcon from '@lucide/svelte/icons/search';
	import TextIcon from '@lucide/svelte/icons/text';
	import WrenchIcon from '@lucide/svelte/icons/wrench';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import Item from '#lib/components/glance/Item.svelte';
	import Row from '#lib/components/glance/Row.svelte';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import { overlayScroll } from '#lib/scrollbars.js';
	import {
		contextFileRows,
		filterSkills,
		filterTools,
		formatBytes,
		groupTools,
		humanPath,
		skillGroups,
		skillSourceGroups,
		systemPromptStats,
		textBytes,
		type SkillSourceGroup
	} from '#lib/context.js';
	import { instructionsMeta, promptMakeup, skillsMeta, toolsMeta } from '#lib/glance.js';
	import type { ConversationContext, SkillInfo } from '@kemiri/protocol';

	/**
	 * "What the model is given": a thin bar for what the system prompt is made of, then four rows that open in place:
	 * the instruction files, the skills (offered, read, held back, with today's full list inside until the Skills tab
	 * exists), the tools and the full system prompt.
	 */
	let {
		context,
		window,
		skillsHref
	}: { context: ConversationContext; window: number | null; skillsHref?: string } = $props();

	const makeup = $derived(promptMakeup(context, window));
	const files = $derived(contextFileRows(context.contextFiles, context));
	const instructionBytes = $derived(
		formatBytes(context.contextFiles.reduce((sum, file) => sum + textBytes(file.content), 0))
	);
	const skills = $derived(skillGroups(context.skills));
	const heldBack = $derived(context.skillsHeldBack ?? 0);
	const toolGroups = $derived(groupTools(context.tools));
	const promptStats = $derived(systemPromptStats(context.systemPrompt));

	let openRows = $state({ instructions: false, skills: false, tools: false, prompt: false });
	let skillQuery = $state('');
	let toolQuery = $state('');
	let toolGroup = $state('');
	let availableOpen = $state(false);

	const matchedSkills = $derived(skillGroups(filterSkills(context.skills, skillQuery)));
	const visibleTools = $derived(
		groupTools(filterTools(context.tools, toolQuery)).filter((group) => toolGroup === '' || group.key === toolGroup)
	);
	const toolCount = $derived(visibleTools.reduce((sum, group) => sum + group.tools.length, 0));

	const partColors = {
		own: 'var(--accent-2)',
		instructions: 'var(--accent-4)',
		skills: 'var(--accent-1)',
		model: 'var(--accent-3)'
	} as const;

	function skillPath(skill: SkillInfo): string {
		return humanPath(skill.path, context).short;
	}
</script>

{#snippet skillSources(sources: SkillSourceGroup[], showRead: boolean)}
	{#each sources as group (group.source)}
		<p class="glance-sub">{group.label} <span>({group.skills.length})</span></p>
		{#each group.scopes as scopeGroup (scopeGroup.scope)}
			{#each scopeGroup.skills as skill (skill.path)}
				<Item>
					{#snippet head()}
						<span class="min-w-0 flex-1 truncate text-xs font-medium">{skill.name}</span>
						<span class="glance-scope">{scopeGroup.label.toLowerCase()}</span>
						{#if skill.read && showRead}
							<span class="glance-read" title="This conversation read this SKILL.md">read</span>
						{/if}
					{/snippet}
					{#snippet children()}
						<div class="glance-skill">
							{#if skill.description.length > 0}<p>{skill.description}</p>{/if}
							<div class="flex min-w-0 items-center gap-1">
								<code class="min-w-0 flex-1 truncate" title={skill.path}>{skillPath(skill)}</code>
								<CopyButton text={skill.path} label="Copy the skill's path" class="shrink-0" />
							</div>
						</div>
					{/snippet}
				</Item>
			{/each}
		{/each}
	{/each}
{/snippet}

<section aria-label="What the model is given" class="glance-given" data-glance-given>
	<div class="glance-head">
		<h3>What the model is given</h3>
		<span><span class="glance-about">about </span>{makeup.tokensLabel.replace(/^about /, '')}{#if makeup.shareLabel}<span class="glance-share"> · {makeup.shareLabel}</span>{/if}</span>
	</div>
	<div class="glance-comp" role="img" aria-label="What the system prompt is made of">
		{#each makeup.parts as part (part.key)}
			<i style:flex-grow={part.tokens} style:background={partColors[part.key]}></i>
		{/each}
	</div>
	<div class="glance-leg">
		{#each makeup.parts as part (part.key)}
			<span><i style:background={partColors[part.key]}></i>{part.label} {(part.tokens / 1000).toFixed(1)}k</span>
		{/each}
	</div>

	<Row icon={FileTextIcon} label="Instructions" value={instructionsMeta(files.length, instructionBytes)} name="instructions" plain bind:open={openRows.instructions}>
		<div class="glance-in" data-context-section="instructions">
			{#if files.length === 0}
				<p class="glance-none">No instruction files are in the system prompt.</p>
			{/if}
			{#each files as row (row.full)}
				<Item>
					{#snippet head()}
						<span class="glance-badge">{row.kind === 'agents' ? row.originLabel : row.kindLabel}</span>
						<code class="min-w-0 flex-1 truncate" title={row.full}>{row.kind === 'model' ? row.name : row.kind === 'agents' ? row.short : ''}</code>
						<small>{row.size}</small>
					{/snippet}
					{#snippet children()}
						<div class="glance-file">
							<div class="flex min-w-0 items-center gap-1">
								<code class="min-w-0 flex-1 truncate" title={row.full}>{row.full}</code>
								<CopyButton text={row.full} label="Copy the file's path" class="shrink-0" />
							</div>
							<div class="glance-md"><Markdown source={row.file.content} /></div>
						</div>
					{/snippet}
				</Item>
			{/each}
		</div>
	</Row>

	<Row icon={BookOpenIcon} label="Skills" value={skillsMeta(context.skills.length, skills.read.length, heldBack)} name="skills" plain bind:open={openRows.skills}>
		<div class="glance-in" data-context-section="skills">
			{#if skillsHref}
				<a class="glance-open" href={skillsHref}>Open Skills <ArrowUpRightIcon class="size-3.5" /></a>
			{/if}
			{#if heldBack > 0}
				<p class="glance-none">{heldBack} more {heldBack === 1 ? 'is' : 'are'} held back by this project's settings.</p>
			{/if}
			{#if context.skills.length === 0}
				<p class="glance-none">No skills are offered to this conversation.</p>
			{:else}
				{#if context.skills.length > 8}
					<label class="glance-find">
						<SearchIcon class="size-4 shrink-0" />
						<input type="search" bind:value={skillQuery} placeholder="Filter skills" aria-label="Filter skills" />
					</label>
				{/if}
				{#if skillQuery.trim().length > 0}
					{@const matches = [...matchedSkills.read, ...matchedSkills.available]}
					<p class="glance-sub">Matches <span>({matches.length})</span></p>
					{@render skillSources(skillSourceGroups(matches), true)}
					{#if matches.length === 0}<p class="glance-none">No skills match "{skillQuery.trim()}".</p>{/if}
				{:else}
					{#if skills.read.length > 0}
						<p class="glance-sub">Read in this conversation <span>({skills.read.length})</span></p>
						{@render skillSources(skillSourceGroups(skills.read), false)}
					{/if}
					{#if skills.available.length > 0}
						<Item bind:open={availableOpen}>
							{#snippet head()}
								<span class="glance-sub tight">Available <span>({skills.available.length})</span></span>
							{/snippet}
							{#snippet children()}
								{@render skillSources(skillSourceGroups(skills.available), true)}
							{/snippet}
						</Item>
					{/if}
				{/if}
			{/if}
		</div>
	</Row>

	<Row icon={WrenchIcon} label="Tools" value={toolsMeta(context.tools.length, toolGroups.length)} name="tools" plain bind:open={openRows.tools}>
		<div class="glance-in" data-context-section="tools">
			{#if context.tools.length === 0}
				<p class="glance-none">This conversation has no tools.</p>
			{:else}
				{#if context.tools.length > 8}
					<label class="glance-find">
						<SearchIcon class="size-4 shrink-0" />
						<input type="search" bind:value={toolQuery} placeholder="Filter tools" aria-label="Filter tools" />
					</label>
				{/if}
				{#if toolGroups.length > 1}
					<div class="glance-chips" role="group" aria-label="Tool groups">
						<button type="button" class="glance-chip" aria-pressed={toolGroup === ''} onclick={() => (toolGroup = '')}>
							All {context.tools.length}
						</button>
						{#each toolGroups as group (group.key)}
							<button
								type="button"
								class="glance-chip"
								aria-pressed={toolGroup === group.key}
								onclick={() => (toolGroup = group.key)}
							>
								{group.label} {group.tools.length}
							</button>
						{/each}
					</div>
				{/if}
				{#each visibleTools as group (group.key)}
					{#each group.tools as tool (tool.name)}
						<div class="glance-tool">
							<code>{tool.name}</code>
							<span title={tool.description}>{tool.description}</span>
						</div>
					{/each}
				{/each}
				{#if toolCount === 0}<p class="glance-none">No tools match "{toolQuery.trim()}".</p>{/if}
			{/if}
		</div>
	</Row>

	<Row icon={TextIcon} label="Full system prompt" value={promptStats.size} name="prompt" plain bind:open={openRows.prompt}>
		<div class="glance-in" data-context-section="prompt">
			<div class="flex justify-end">
				<CopyButton text={context.systemPrompt} label="Copy the system prompt" />
			</div>
			<div class="relative">
				<pre use:overlayScroll={'parent'} class="glance-pre">{context.systemPrompt}</pre>
			</div>
		</div>
	</Row>
</section>

<style>
	.glance-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.625rem;
		margin-bottom: 0.625rem;
	}
	.glance-head h3 {
		color: var(--chat-fg-muted);
		font-size: 0.8125rem;
		font-weight: 600;
		white-space: nowrap;
	}
	.glance-head span {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--chat-fg-muted);
		font-size: 0.8125rem;
		font-variant-numeric: tabular-nums;
	}
	@container (max-width: 30rem) {
		.glance-share {
			display: none;
		}
	}
	@container (max-width: 23rem) {
		.glance-about {
			display: none;
		}
	}
	.glance-comp {
		display: flex;
		gap: 2px;
		height: 6px;
		overflow: hidden;
		border-radius: 999px;
	}
	.glance-comp i {
		flex-basis: 0;
		transition: flex-grow 1s cubic-bezier(0.2, 0.7, 0.2, 1);
	}
	.glance-leg {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 0.875rem;
		margin: 0.5rem 0 0.375rem;
		color: var(--chat-fg-muted);
		font-size: 0.75rem;
	}
	.glance-leg span {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
	}
	.glance-leg i {
		width: 8px;
		height: 8px;
		border-radius: 3px;
	}
	.glance-in {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
		padding: 0.125rem 0 0.75rem 2.05em;
	}
	.glance-none {
		color: var(--chat-fg-muted);
		font-size: 0.8125rem;
	}
	.glance-open {
		display: inline-flex;
		align-items: center;
		gap: 0.3125rem;
		align-self: flex-start;
		color: var(--tone-primary);
		font-size: 0.8125rem;
		font-weight: 550;
	}
	.glance-open:hover {
		opacity: 0.75;
	}
	.glance-sub {
		padding-top: 0.25rem;
		color: var(--chat-fg-muted);
		font-size: 0.75rem;
		font-weight: 600;
	}
	.glance-sub span {
		color: var(--chat-fg-subtle);
		font-weight: 400;
	}
	.glance-sub.tight {
		padding-top: 0;
	}
	.glance-badge {
		flex: none;
		border-radius: 999px;
		background: var(--chat-surface-2);
		padding: 1px 0.5rem;
		color: var(--chat-fg-muted);
		font-size: 0.6875rem;
		font-weight: 550;
	}
	.glance-in code {
		font-family: var(--font-mono, ui-monospace, monospace);
		font-size: 0.6875rem;
		color: var(--chat-fg-muted);
	}
	.glance-in small {
		flex: none;
		color: var(--chat-fg-muted);
		font-size: 0.6875rem;
	}
	.glance-scope {
		flex: none;
		color: var(--chat-fg-subtle);
		font-size: 0.6875rem;
	}
	.glance-read {
		flex: none;
		border-radius: 999px;
		background: color-mix(in oklab, var(--chat-success) 15%, transparent);
		padding: 1px 0.375rem;
		color: var(--chat-success);
		font-size: 0.625rem;
		font-weight: 600;
	}
	.glance-skill {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		padding: 0 0.25rem 0.5rem 1.375rem;
		color: var(--chat-fg-muted);
		font-size: 0.75rem;
		overflow-wrap: anywhere;
	}
	.glance-file {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		padding: 0 0 0.5rem 1.375rem;
	}
	.glance-md {
		border-radius: 0.75rem;
		background: var(--chat-surface);
		padding: 0.625rem 0.75rem;
		color: var(--chat-fg-muted);
		font-size: 0.8125rem;
	}
	.glance-find {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		border-radius: 0.625rem;
		background: var(--chat-surface);
		padding: 0 0.625rem;
		color: var(--chat-fg-muted);
	}
	.glance-find input {
		min-width: 0;
		flex: 1;
		background: none;
		padding: 0.4375rem 0;
		color: var(--chat-fg);
		font: inherit;
		font-size: 0.8125rem;
	}
	.glance-find input:focus-visible {
		outline: 2px solid var(--tone-ring);
		outline-offset: 6px;
	}
	.glance-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.375rem;
	}
	.glance-chip {
		border-radius: 999px;
		background: var(--chat-surface);
		padding: 0.1875rem 0.625rem;
		color: var(--chat-fg-muted);
		font-size: 0.75rem;
		transition:
			background 0.2s,
			color 0.2s;
	}
	.glance-chip[aria-pressed='true'] {
		background: var(--tone-primary);
		color: var(--tone-primary-fg);
	}
	.glance-chip:focus-visible {
		outline: 2px solid var(--tone-ring);
		outline-offset: 2px;
	}
	.glance-tool {
		display: grid;
		grid-template-columns: minmax(0, 10.5em) minmax(0, 1fr);
		gap: 0 0.75rem;
		align-items: baseline;
		padding: 0.25rem 0;
	}
	.glance-tool code {
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--chat-fg);
		font-weight: 500;
	}
	.glance-tool span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--chat-fg-muted);
		font-size: 0.75rem;
	}
	@container (max-width: 30rem) {
		.glance-tool {
			grid-template-columns: 1fr;
		}
		.glance-tool span {
			white-space: normal;
		}
		.glance-in {
			padding-left: 0.4em;
		}
	}
	.glance-pre {
		max-height: 16em;
		overflow: auto;
		margin: 0;
		border-radius: 0.75rem;
		background: var(--chat-surface);
		padding: 0.625rem 0.75rem;
		color: var(--chat-fg-muted);
		font: 0.6875rem/1.55 var(--font-mono, ui-monospace, monospace);
		white-space: pre-wrap;
		word-break: break-word;
	}
	@media (prefers-reduced-motion: reduce) {
		.glance-comp i,
		.glance-chip {
			transition: none;
		}
	}
</style>
