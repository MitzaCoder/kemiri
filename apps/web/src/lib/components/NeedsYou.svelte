<script lang="ts">
	import CircleHelp from '@lucide/svelte/icons/circle-help';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import ListChecks from '@lucide/svelte/icons/list-checks';
	import CheckCheck from '@lucide/svelte/icons/check-check';
	import Clock from '@lucide/svelte/icons/clock';
	import LaterMenu from './LaterMenu.svelte';
	import ProjectLaterMenu from './ProjectLaterMenu.svelte';
	import { harness } from '#lib/harness.svelte.js';
	import { laterDateLabel } from '#lib/attention-later.js';
	import type { projectLaterLinks } from '#lib/sidebar-attention.js';
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import { needsYouTotal, type ProjectAttentionLink } from '#lib/sidebar-attention.js';
	let { links, later, pullLater = [], onnavigate }: { links: ProjectAttentionLink[]; later: ReturnType<typeof projectLaterLinks>; pullLater?: ProjectAttentionLink[]; onnavigate: () => void } = $props();
	const count = $derived(needsYouTotal(links));
</script>

{#snippet action(link: ProjectAttentionLink)}
	{@const backend = harness.backend(link.backendId)}
	<div class="attention-row">
	<a href={link.href} onclick={onnavigate} class:review={link.kind === 'review'} title="{link.backendName} · {link.projectName} — {link.label}">
		<span class="action-icon" aria-hidden="true">
			{#if link.kind === 'question'}<CircleHelp size={15} />{:else if link.kind === 'warning'}<TriangleAlert size={15} />{:else if link.kind === 'steps'}<ListChecks size={15} />{:else if link.kind === 'review'}<CheckCheck size={15} />{:else}<CircleX size={15} />{/if}
		</span>
		<span class="action-label"><strong>{link.label}</strong><small>{link.projectName}<span class="sr-only"> · {link.backendName}</span></small></span>
		<ArrowUpRight size={13} class="jump" aria-hidden="true" />
	</a>
	{#if backend && link.pull && link.account && link.pull.attentionKey}
		<LaterMenu compact target={{ target: { pullRef: link.pull.url }, revision: link.pull.laterRevision ?? 0, label: link.label, urgent: false, later: link.pull.later }}
			save={async (target, deadline) => { const response = await backend.client.setPullRequestLater({ account: link.account!, url: link.pull!.url, attentionKey: link.pull!.attentionKey!, expectedRevision: target.revision, ...deadline }); backend.pullRequests = response.catalogue; return response; }} />
	{:else if backend && (['question', 'warning', 'review', 'steps'].includes(link.kind) || (link.kind === 'worker' && link.taskId))}
		<ProjectLaterMenu {backend} projectId={link.projectId} label={`${link.label} in ${link.projectName}`} kind={link.kind} />
	{/if}
	</div>
{/snippet}

{#if links.length > 0 || later.length > 0 || pullLater.length > 0}
	<section data-no-task-preview class="needs-you" class:quiet={!count} aria-label={count ? "Needs you" : "Later"} data-sidebar-attention>
		{#if count}<div class="attention-heading"><h3>Needs you</h3><span aria-label="{count} outstanding actions">{count}</span></div>{/if}
		{#each links.slice(0, 3) as link (link.key)}{@render action(link)}{/each}
		{#if links.length > 3}
			<details><summary>{links.length - 3} more to check</summary>{#each links.slice(3) as link (link.key)}{@render action(link)}{/each}</details>
		{/if}
		{#if pullLater.length}<div class="attention-heading"><h3>Later</h3></div>{#each pullLater as link (link.key)}{@render action(link)}{#if link.pull?.later}<p class="px-3 pb-1 text-[10px] text-(--chat-fg-muted)">Back {laterDateLabel(link.pull.later.until)}</p>{/if}{/each}{/if}
		{#each later as project (project.href)}
			<a class="later-line" href={project.href} onclick={onnavigate} aria-label={`Later in ${project.name}: ${project.count}`}>
				<Clock size={14} aria-hidden="true" /> <span>Later · {project.count}{later.length > 1 ? ` · ${project.name}` : ''}{#if project.next}<small>Next back {laterDateLabel(project.next)}</small>{/if}</span>
				<ArrowUpRight size={13} class="ml-auto shrink-0" aria-hidden="true" />
			</a>
		{/each}
	</section>
{/if}

<style>
	.needs-you { margin: 6px 3px 14px; overflow: hidden; border: 1px solid color-mix(in oklab, var(--chat-warning) 30%, var(--chat-border)); border-radius: 13px; background: linear-gradient(125deg, color-mix(in oklab, var(--chat-warning) 7%, var(--chat-surface)), var(--chat-surface) 70%); box-shadow: 0 4px 18px color-mix(in oklab, var(--chat-shadow) 7%, transparent); animation: arrive 200ms ease-out; }
	.attention-heading { display: flex; align-items: center; justify-content: space-between; padding: 10px 11px 7px; font-size: 10px; font-weight: 650; letter-spacing: .08em; text-transform: uppercase; color: var(--chat-fg-muted); }
	.attention-heading > span { display: grid; place-items: center; min-width: 20px; height: 20px; padding: 0 5px; border-radius: 7px; background: color-mix(in oklab, var(--chat-warning) 13%, transparent); color: var(--chat-warning); font-size: 11px; letter-spacing: 0; }
	.quiet { border-color: var(--chat-border); background: var(--chat-surface); box-shadow: none; }
	.attention-row { display: flex; align-items: center; padding-right: 7px; }
	.attention-row a { flex: 1; min-width: 0; }
	.later-line { color: var(--chat-fg-muted); font-size: 11px; }
	.later-line:hover { background: var(--chat-surface-2); }
	a { display: flex; min-height: 48px; align-items: center; gap: 9px; margin: 0 4px 3px; padding: 7px; border-radius: 9px; transition: background 150ms; }
	a:hover { background: color-mix(in oklab, var(--chat-warning) 9%, transparent); }
	a:focus-visible, summary:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
	.action-icon { display: grid; place-items: center; width: 27px; height: 29px; flex-shrink: 0; border-radius: 9px; color: var(--chat-warning); background: color-mix(in oklab, var(--chat-warning) 11%, transparent); }
	.action-label { flex: 1; min-width: 0; }
	strong, small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	strong { font-size: 12px; font-weight: 600; color: var(--chat-fg); }
	small { margin-top: 2px; font-size: 10px; color: var(--chat-fg-subtle); }
	:global(.needs-you .jump) { color: var(--chat-fg-subtle); }
	.review .action-icon { background: var(--chat-surface-2); color: var(--chat-fg-muted); }
	.review strong { color: var(--chat-fg-muted); font-weight: 500; }
	summary { padding: 9px 11px; cursor: pointer; color: var(--chat-fg-muted); font-size: 11px; border-top: 1px solid var(--chat-border); }
	@keyframes arrive { from { opacity: 0; transform: translateY(-3px); } to { opacity: 1; transform: translateY(0); } }
	@media (prefers-reduced-motion: reduce) { .needs-you { animation: none; } a { transition: none; } }
</style>
