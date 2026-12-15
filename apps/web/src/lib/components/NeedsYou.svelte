<script lang="ts">
	import CircleHelp from '@lucide/svelte/icons/circle-help';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import ListChecks from '@lucide/svelte/icons/list-checks';
	import CheckCheck from '@lucide/svelte/icons/check-check';
	import Clock from '@lucide/svelte/icons/clock';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import LaterMenu from './LaterMenu.svelte';
	import ProjectLaterMenu from './ProjectLaterMenu.svelte';
	import { harness } from '#lib/harness.svelte.js';
	import { laterDateLabel } from '#lib/attention-later.js';
	import type { projectLaterLinks } from '#lib/sidebar-attention.js';
	import { needsYouTotal, type ProjectAttentionLink } from '#lib/sidebar-attention.js';
	let { links, later, pullLater = [], onnavigate }: { links: ProjectAttentionLink[]; later: ReturnType<typeof projectLaterLinks>; pullLater?: ProjectAttentionLink[]; onnavigate: () => void } = $props();
	const count = $derived(needsYouTotal(links));
</script>

{#snippet action(link: ProjectAttentionLink)}
	{@const backend = harness.backend(link.backendId)}
	<div class="attention-row" class:review={link.kind === 'review'}>
		<a href={link.href} onclick={onnavigate} title="{link.backendName} · {link.projectName} — {link.label}">
			<span class="action-icon" aria-hidden="true">
				{#if link.kind === 'question'}<CircleHelp size={15} />{:else if link.kind === 'warning'}<TriangleAlert size={15} />{:else if link.kind === 'steps'}<ListChecks size={15} />{:else if link.kind === 'review'}<CheckCheck size={15} />{:else}<CircleX size={15} />{/if}
			</span>
			<span class="what">{link.label}</span>
			<span class="where">{link.projectName}<span class="sr-only"> · {link.backendName}</span></span>
		</a>
		{#if backend && link.pull && link.account && link.pull.attentionKey}
			<span class="row-later">
				<LaterMenu compact target={{ target: { pullRef: link.pull.url }, revision: link.pull.laterRevision ?? 0, label: link.label, urgent: false, later: link.pull.later }}
					save={async (target, deadline) => { const response = await backend.client.setPullRequestLater({ account: link.account!, url: link.pull!.url, attentionKey: link.pull!.attentionKey!, expectedRevision: target.revision, ...deadline }); backend.pullRequests = response.catalogue; return response; }} />
			</span>
		{:else if backend && (['question', 'warning', 'review', 'steps'].includes(link.kind) || (link.kind === 'worker' && link.taskId))}
			<span class="row-later">
				<ProjectLaterMenu {backend} projectId={link.projectId} label={`${link.label} in ${link.projectName}`} kind={link.kind} />
			</span>
		{/if}
	</div>
{/snippet}

{#if links.length > 0 || later.length > 0 || pullLater.length > 0}
	<section data-no-task-preview class="needs-you" class:quiet={!count} aria-label={count ? "Needs you" : "Later"} data-sidebar-attention>
		{#if count}
			<div class="panel-heading">
				<h3>Needs you</h3>
				<span class="n" aria-label="{count} outstanding actions">{#key count}{count > 99 ? '99+' : count}{/key}</span>
			</div>
		{/if}
		{#each links.slice(0, 3) as link (link.key)}{@render action(link)}{/each}
		{#if links.length > 3}
			<details class="more">
				<summary><span class="chev" aria-hidden="true"><ChevronRight size={14} /></span><span>{links.length - 3} more</span></summary>
				{#each links.slice(3) as link (link.key)}{@render action(link)}{/each}
			</details>
		{/if}
		{#if pullLater.length}
			<div class="sub-heading"><h3>Later</h3></div>
			{#each pullLater as link (link.key)}
				{@render action(link)}
				{#if link.pull?.later}<p class="later-back">Back {laterDateLabel(link.pull.later.until)}</p>{/if}
			{/each}
		{/if}
		{#each later as project (project.href)}
			<a class="later-line" href={project.href} onclick={onnavigate} aria-label={`Later in ${project.name}: ${project.count}`}>
				<Clock size={14} aria-hidden="true" />
				<span class="later-text">Later · {project.count}{later.length > 1 ? ` · ${project.name}` : ''}</span>
				{#if project.next}<small>Next back {laterDateLabel(project.next)}</small>{/if}
			</a>
		{/each}
	</section>
{/if}

<style>
	.needs-you {
		margin: 2px 0 6px;
		padding: 2px;
		overflow: hidden;
		border-radius: 10px;
		background: color-mix(in oklab, var(--chat-warning) 8%, var(--chat-surface));
	}
	.quiet { background: var(--chat-surface); }
	.panel-heading,
	.sub-heading { display: flex; align-items: center; justify-content: space-between; gap: 6px; height: 28px; padding: 0 8px; }
	.panel-heading h3 { font-size: 12px; font-weight: 650; color: color-mix(in oklab, var(--chat-warning) 62%, var(--chat-fg)); }
	.sub-heading h3 { font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--chat-fg-muted); }
	.n {
		display: grid; place-items: center; min-width: 20px; height: 18px; padding: 0 6px; border-radius: 9px;
		font-size: 11px; line-height: 1; font-weight: 650; font-variant-numeric: tabular-nums;
		background: color-mix(in oklab, var(--chat-warning) 13%, transparent);
		color: color-mix(in oklab, var(--chat-warning) 62%, var(--chat-fg));
		animation: num-in 160ms ease-out;
	}
	.attention-row {
		display: flex; align-items: center; min-height: var(--sb-needs, 30px);
		padding: 0 4px 0 8px; border-radius: 8px; transition: background 120ms;
	}
	.attention-row:hover { background: color-mix(in oklab, var(--chat-warning) 9%, transparent); }
	.attention-row > a { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; color: inherit; text-decoration: none; }
	.attention-row > a:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; border-radius: 6px; }
	.action-icon { display: grid; place-items: center; width: 15px; height: 15px; flex: none; color: color-mix(in oklab, var(--chat-warning) 62%, var(--chat-fg)); }
	.what { flex: none; font-size: calc(var(--sb-name, 13px) - .5px); font-weight: 600; color: var(--chat-fg); white-space: nowrap; }
	.where { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--sb-small, 11.5px); color: var(--chat-fg-muted); }
	.row-later { display: flex; align-items: center; flex: none; }
	.attention-row :global(.later-trigger) { width: 22px; min-width: 22px; min-height: 22px; padding: 0; border-radius: 6px; color: var(--chat-fg-subtle); }
	.attention-row :global(.later-trigger svg) { width: 14px; height: 14px; }
	.attention-row :global(.row-later button:not(.later-trigger)) { min-height: 28px; height: 28px; padding: 0 7px; font-size: 11.5px; }
	.review .action-icon { color: var(--chat-fg-muted); }
	.review .what { color: var(--chat-fg-muted); font-weight: 500; }
	.more summary {
		display: flex; align-items: center; gap: 4px; min-height: 28px; padding: 0 8px; border-radius: 8px;
		cursor: pointer; list-style: none; font-size: var(--sb-small, 11.5px); color: var(--chat-fg-muted);
	}
	.more summary::-webkit-details-marker { display: none; }
	.more summary:hover { background: color-mix(in oklab, var(--chat-warning) 7%, transparent); }
	.more summary:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
	.more .chev { display: grid; place-items: center; width: 14px; height: 14px; flex: none; color: var(--chat-fg-subtle); transition: transform 150ms; }
	.more[open] .chev { transform: rotate(90deg); }
	.later-line {
		display: flex; align-items: center; gap: 6px; min-height: 28px; margin: 0 2px 2px; padding: 0 8px;
		border-radius: 8px; font-size: var(--sb-small, 11.5px); color: var(--chat-fg-muted); text-decoration: none;
	}
	.later-line:hover { background: var(--chat-surface-2); }
	.later-line:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
	.later-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.later-line small { flex: none; font-size: 10.5px; color: var(--chat-fg-subtle); }
	.later-back { padding: 0 8px 4px 31px; font-size: 10.5px; color: var(--chat-fg-muted); }
	@keyframes num-in { from { opacity: .25; } to { opacity: 1; } }
	@media (pointer: coarse) {
		.attention-row :global(.later-trigger) { width: 32px; min-width: 32px; min-height: 34px; }
	}
	@media (prefers-reduced-motion: reduce) {
		.n { animation: none; }
		.attention-row, .more .chev { transition: none; }
	}
</style>
