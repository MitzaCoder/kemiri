<script lang="ts">
	import ModelSpeeds from './ModelSpeeds.svelte';
	import Banner from '#lib/components/Banner.svelte';
	import ContextGiven from '#lib/components/ContextGiven.svelte';
	import ContextNumbers from '#lib/components/ContextNumbers.svelte';
	import ContextUsage from '#lib/components/ContextUsage.svelte';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import { contextPaths } from '#lib/context.js';
	import { activityFacts, activityView, funFacts, glanceNumbers, sinceLabel, spendTotals, toolBars, type GlanceIdentity } from '#lib/glance.js';
	import { overlayScroll } from '#lib/scrollbars.js';
	import type { ConversationContext } from '@kemiri/protocol';

	/**
	 * The sidebar's Info tab, "Glance": who this conversation is, how full its context is and whether that is healthy,
	 * its story in a few numbers, and what the model is given besides the transcript. Rows open in place; long lists
	 * are inside them.
	 *
	 * Live: the server pushes the whole context on every change, and the conversation's spend ledger arrives with the
	 * transcript, so this renders the current ones without any state of its own beyond what is open.
	 */
	let {
		identity,
		context,
		spendDoc,
		since,
		loaded,
		error,
		canCompact = false,
		compacting = false,
		compactError,
		oncompact,
		inspectHref, usageHref,
		skillsHref
	}: {
		/** Who this is: name, kind, model, and for a coordinator its area. */
		identity: GlanceIdentity;
		context: ConversationContext | undefined;
		/** The conversation's `pi.usage` document from its view: tokens and money so far. */
		spendDoc?: unknown;
		/** "Started today at 14:02", when the client knows it. */
		since?: string;
		/** The first `conversation.context` answer has arrived. */
		loaded: boolean;
		error?: string;
		/** Only the coordinator's conversation can be summarised from the app. */
		canCompact?: boolean;
		/** A summary is running, from the screen's request or the server's usage. */
		compacting?: boolean;
		compactError?: string;
		oncompact?: (instructions?: string) => void | Promise<void>;
		/** Where "Open in Usage" goes. */
		inspectHref?: string; usageHref?: string;
		/** Where "Open Skills" goes: the Skills tab, when this conversation has one. */
		skillsHref?: string;
	} = $props();

	const paths = $derived(context === undefined ? [] : contextPaths(context));
	const spend = $derived(spendTotals(spendDoc));
	const now = $derived(Date.now());
	const stats = $derived(context?.stats);
	const numbers = $derived(glanceNumbers(spend, stats, now));
	const facts = $derived(
		funFacts({
			...(spend === undefined ? {} : { spend }),
			...(context?.usage === undefined ? {} : { usage: context.usage }),
			extra: activityFacts(stats?.activity)
		})
	);
</script>

<div class="relative flex min-h-0 flex-1 flex-col">
	<div
		data-context-panel
		use:overlayScroll={'parent'}
		class="@container min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4"
	>
		<div class="mx-auto flex w-full max-w-3xl flex-col gap-[1.625rem]">
			<header class="glance-id" data-glance-identity>
				<div class="glance-name">
					<i style:background={identity.color} aria-hidden="true"></i>
					<span class="min-w-0 truncate">{identity.name}</span>
					<span class="glance-kind">{identity.kind}</span>
				</div>
				{#if identity.area !== undefined}
					<p class="glance-area">{identity.area || 'No area set'}</p>
				{/if}
				{#if inspectHref}<a class="text-sm underline underline-offset-4" href={inspectHref}>Inspect conversation</a>{/if}
    <div class="glance-meta">
					{#if identity.model}
						<span>{identity.model}{identity.thinking ? ` · ${identity.thinking}` : ''}</span>
					{/if}
					{#each paths as row, index (row.label)}
						<span class="min-w-0" class:basis-full={index > 0} title={row.full}>
							{#if index > 0}<em>works in</em>{/if}
							<code class="min-w-0 truncate">{row.short}</code>
							<CopyButton text={row.full} label="Copy the {row.label.toLowerCase()} path" class="shrink-0" />
						</span>
					{/each}
				</div>
			</header>

			{#if error}
				<Banner tone="error">{error}</Banner>
			{/if}

			{#if context === undefined}
				{#if !loaded && !error}
					<p class="glance-quiet">Loading the conversation's context…</p>
				{:else if !error}
					<p class="glance-quiet">This conversation's context is not available.</p>
				{/if}
			{:else}
				{#if context.usage}
					<ContextUsage
						usage={context.usage}
						{stats}
						{canCompact}
						{compacting}
						{compactError}
						{oncompact}
						{now}
						{usageHref}
					/>
				{/if}
				<ContextNumbers
					{numbers}
					since={since ?? sinceLabel(stats?.startedAt ?? null, now)}
					{facts}
					activity={activityView(stats?.activity)}
					tools={toolBars(stats)}
				/>
				{#if stats?.activity?.modelSpeeds}
					<ModelSpeeds models={stats.activity.modelSpeeds} />
				{/if}
				<ContextGiven {context} window={context.usage?.contextWindow ?? null} {skillsHref} />
			{/if}
		</div>
	</div>
</div>

<style>
	.glance-name {
		display: flex;
		min-width: 0;
		align-items: center;
		gap: 0.5rem;
		font-size: 1.2rem;
		font-weight: 650;
		letter-spacing: -0.01em;
	}
	.glance-name i {
		width: 0.6em;
		height: 0.6em;
		flex: none;
		border-radius: 50%;
	}
	.glance-kind {
		flex: none;
		border-radius: 999px;
		background: var(--chat-surface);
		padding: 2px 0.5rem;
		color: var(--chat-fg-muted);
		font-size: 0.68rem;
		font-weight: 550;
		letter-spacing: 0;
	}
	.glance-area {
		margin-top: 0.1875rem;
		color: var(--chat-fg-muted);
		font-size: 0.9rem;
		overflow-wrap: anywhere;
		white-space: pre-line;
	}
	.glance-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.125rem 0.875rem;
		margin-top: 0.5rem;
		color: var(--chat-fg-muted);
		font-size: 0.8125rem;
	}
	.glance-meta > span {
		display: inline-flex;
		min-width: 0;
		align-items: center;
		gap: 0.25rem;
	}
	.glance-meta em {
		color: var(--chat-fg-subtle);
		font-style: normal;
		white-space: nowrap;
	}
	.glance-meta code {
		font-family: var(--font-mono, ui-monospace, monospace);
		font-size: 0.75rem;
	}
	.glance-quiet {
		color: var(--chat-fg-subtle);
		font-size: 0.875rem;
	}
</style>
