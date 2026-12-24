<script lang="ts">
	import { tick } from 'svelte';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import BotIcon from '@lucide/svelte/icons/bot';
	import CheckIcon from '@lucide/svelte/icons/check';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import * as Popover from '#lib/components/ui/popover/index.js';
	import ModelSearchList from '#lib/components/ModelSearchList.svelte';
	import { sameModel, shortModelLabel } from '#lib/models.js';
	import { thinkingLabel } from '#lib/thinking.js';
	import { OFFICIAL_AGENT_LABEL } from '#lib/official-agents.js';
	import { projectWorkerModelRows } from '#lib/worker-model-hint.js';
	import {
		THINKING_LEVELS,
		type ModelInfo,
		type ModelRef,
		type ProviderInfo,
		type ThinkingLevel,
		type WorkerModel
	} from '@kemiri/protocol';

	/**
	 * The worker model and thinking level carried by the coordinator's messages:
	 * one chip in the composer, next to the coordinator's own pickers. Picking one
	 * stores it on the backend at once (`workers.defaults.set`), and it also rides
	 * on the next message for a backend that predates that request. The coordinator
	 * can still name a model when it delegates.
	 *
	 * `null` means "let the coordinator or the project decide".
	 */
	let {
		workChoice,
		models,
		providers = [],
		projectWorkerModels = [],
		workerSettingsHref,
		usesProjectWorkerDefault = false,
		usesThreadWorkerDefault = false,
		model,
		thinkingLevel,
		onModelChange,
		onThinkingChange,
		disabled = false
	}: {
		workChoice?: { id: string; title: string; direct: boolean; choose(direct: boolean): Promise<string | undefined> };
		models: readonly ModelInfo[];
		providers?: readonly ProviderInfo[];
		projectWorkerModels?: readonly WorkerModel[];
		workerSettingsHref?: string;
		usesProjectWorkerDefault?: boolean;
		usesThreadWorkerDefault?: boolean;
		model: ModelRef | null;
		thinkingLevel: ThinkingLevel | null;
		onModelChange: (model: ModelInfo | null) => void;
		onThinkingChange: (level: ThinkingLevel | null) => void;
		disabled?: boolean;
	} = $props();

	let open = $state(false);
	let choosingModel = $state(false);
	let modelButton = $state<HTMLButtonElement>();
	async function backToWork() {
		choosingModel = false;
		await tick();
		modelButton?.focus();
	}
	let saving = $state(false);
	let refusal = $state<string>();
	const direct = $derived(workChoice?.direct === true);

	async function chooseWork(buildHere: boolean) {
		if (!workChoice || saving) return;
		refusal = undefined;
		if (direct !== buildHere) {
			saving = true;
			try {
				refusal = await workChoice.choose(buildHere);
			} finally {
				saving = false;
			}
		}
		if (!refusal) open = false;
	}

	const current = $derived(
		model === null
			? undefined
			: models.find((entry) => entry.provider === model?.provider && entry.modelId === model?.modelId)
	);
	const projectRows = $derived(projectWorkerModelRows(projectWorkerModels, models, usesProjectWorkerDefault || usesThreadWorkerDefault ? null : thinkingLevel));
	const inheritedLabel = $derived(usesThreadWorkerDefault ? 'Project default' : 'Worker default');
	const label = $derived(current?.name ?? model?.modelId ?? (usesProjectWorkerDefault ? 'No worker model' : inheritedLabel));
	const shortLabel = $derived(shortModelLabel(model, models, usesProjectWorkerDefault ? 'No worker model' : inheritedLabel));
	const description = $derived(`Worker model: ${label}; thinking: ${thinkingLabel(thinkingLevel)}`);
	const defaultSummary = $derived(projectRows.length === 0
		? 'No project worker models. No backend fallback. Choose a model in Project settings → Workers.'
		: `Project settings → Workers\n${projectRows.map((row) => `${row.order}. ${row.name} · ${row.provider} · ${row.thinking ?? 'model default'} · ${row.role}`).join('\n')}`);
	const levels = $derived<readonly ThinkingLevel[]>(current?.thinkingLevels ?? THINKING_LEVELS);

	function chooseDefault(): void {
		onModelChange(null);
		open = false;
	}
</script>

<Popover.Root bind:open onOpenChange={(value) => {
	if (value) { choosingModel = false; refusal = undefined; }
}}>
	<Popover.Trigger
		class="chip {direct ? 'shrink-0 !text-(--accent-2)' : ''} min-w-0 max-w-[min(13rem,100%)] max-sm:min-w-7 max-sm:gap-1 max-sm:px-1.5"
		{disabled}
		title={direct ? 'Builds itself' : `${description}\n${defaultSummary}`}
		aria-label={workChoice ? `Who does the work: ${direct ? 'Builds itself' : description}` : description}
	>
		{#if direct}
			<PencilIcon class="size-3.5 shrink-0" aria-hidden="true" />
			<span class="whitespace-nowrap">Builds itself</span>
		{:else}
		<BotIcon class="size-3.5 shrink-0 text-(--accent-2)" aria-hidden="true" />
		<span class="worker-model-name min-w-0 truncate">{shortLabel}</span>
		{/if}
		<span class="worker-model-name max-sm:hidden"><ChevronDownIcon class="size-3 shrink-0 opacity-60" aria-hidden="true" /></span>
	</Popover.Trigger>

	<Popover.Content side="top" align="start" class="w-[26rem] max-w-[calc(100vw-1.5rem)] gap-0 p-0 {workChoice ? 'max-h-[min(85dvh,var(--bits-popover-content-available-height))] overflow-y-auto rounded-2xl' : ''}">
		{#if workChoice && !choosingModel}
			<div class="space-y-1 p-2" role="group" aria-label="Who does the work">
				<h3 class="px-3 py-2 font-semibold">Who does the work</h3>
				{#each [true, false] as buildHere}
					<button type="button" class="choice" aria-pressed={direct === buildHere} aria-disabled={saving}
						onclick={() => chooseWork(buildHere)}>
						{#if buildHere}<PencilIcon aria-hidden="true" />{:else}<BotIcon aria-hidden="true" />{/if}
						<span class="min-w-0 flex-1 wrap-anywhere">
							<span class="block font-medium">{buildHere ? `${workChoice.title} itself` : 'Workers'}</span>
							<span class="mt-0.5 block text-xs text-(--chat-fg-muted)">{buildHere
								? 'Reads, edits and runs commands in this chat. No workers, no background jobs.'
								: `${workChoice.title} plans and reviews. Workers build in chats of their own.`}</span>
						</span>
						<CheckIcon class={direct === buildHere ? '' : 'invisible'} aria-hidden="true" />
					</button>
					{#if refusal && buildHere !== direct}
						<p role="alert" class="px-3 py-1 text-xs wrap-anywhere text-(--chat-danger)">{refusal}</p>
					{/if}
				{/each}
				<button type="button" bind:this={modelButton} class="choice border-t border-(--chat-border)" disabled={saving} onclick={() => choosingModel = true}>
					<span class="min-w-0 flex-1 space-y-1 text-xs">
						<span class="block font-semibold">Worker models</span>
						{#if !usesProjectWorkerDefault && model}
							<span class="block truncate">{label} · This chat</span>
						{:else}
							{#each projectRows as row (row.key)}
								<span class="flex gap-2 text-(--chat-fg-muted)"><span class="flex-1 truncate">{row.order}. {row.name}</span>{row.role}</span>
							{:else}None set{/each}
						{/if}
					</span>
					<ChevronDownIcon class="-rotate-90" aria-hidden="true" />
				</button>
				<p class="px-3 py-1 text-xs text-(--chat-fg-subtle)">Applies from the next message.</p>
			</div>
		{:else}
		{#if workChoice}<button class="choice" type="button" onclick={backToWork}>‹ Who does the work</button>{/if}
		<ModelSearchList
			{models}
			{providers}
			selected={(entry) => model !== null && sameModel(entry, model)}
			onpick={(entry) => {
				onModelChange(entry);
				if (usesProjectWorkerDefault || usesThreadWorkerDefault) open = false;
			}}
			placeholder="Search models for new workers…"
		>
			{#snippet top()}
				<section class="m-1 mb-2 rounded-lg border border-(--chat-border) bg-(--chat-surface-2)/50 p-3" aria-label="Project worker models">
					<div class="flex items-center justify-between gap-3 text-xs">
						<h3 class="font-semibold">Project worker models</h3>
						{#if workerSettingsHref}<a class="shrink-0 text-(--accent-2) underline underline-offset-2" href={workerSettingsHref}>{usesProjectWorkerDefault ? 'Settings → Workers' : 'Change'}</a>{/if}
					</div>
					<p class="mt-1 text-[0.6875rem] text-(--chat-fg-subtle)">{usesProjectWorkerDefault ? "Changes this project's default worker model." : usesThreadWorkerDefault ? 'A model picked here applies only to this chat’s new workers.' : 'From project settings · tried in order'}</p>
					<ol class="mt-2 space-y-2">
						{#each projectRows as row (row.key)}
							<li class="flex items-start gap-2 text-xs">
								<span class="text-(--chat-fg-subtle)">{row.order}.</span>
								<div class="min-w-0 flex-1"><p class="break-words font-medium">{row.name}</p><p class="break-all text-[0.6875rem] text-(--chat-fg-subtle)">{row.provider}{row.officialAgent ? ` · ${OFFICIAL_AGENT_LABEL}` : ''} · {row.thinking ?? 'Model default'}</p></div>
								<span class="text-[0.6875rem] text-(--chat-fg-subtle)">{row.role}</span>
							</li>
						{:else}
							<li class="text-xs text-(--chat-fg-muted)">None set. No backend fallback; choose a worker model to start workers.</li>
						{/each}
					</ol>
					{#if !usesProjectWorkerDefault}<p class="mt-2 text-[0.6875rem] text-(--chat-fg-subtle)">{model !== null ? 'Your composer pick overrides this list. ' : ''}{!usesThreadWorkerDefault && thinkingLevel !== null ? 'Thinking comes from your composer pick. ' : ''}The coordinator can name another model.</p>{/if}
				</section>
				{#if !usesProjectWorkerDefault}
				<button
					type="button"
					class="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-(--chat-surface-2) {model ===
					null
						? 'bg-(--chat-surface-2)'
						: ''}"
					onclick={chooseDefault}
				>
					<BotIcon class="size-4 shrink-0 text-(--chat-fg-subtle)" />
					<span class="min-w-0 flex-1">
						<span class="block text-sm font-medium">{inheritedLabel}</span>
						<span class="block text-[0.6875rem] text-(--chat-fg-subtle)">
							{usesThreadWorkerDefault ? 'Use the project worker models in order' : "Whatever the coordinator names, else the project's worker models"}
						</span>
					</span>
					<CheckIcon class="size-4 shrink-0 {model === null ? 'text-(--accent-2)' : 'invisible'}" />
				</button>
				{/if}
			{/snippet}

			{#snippet footer()}
				{#if model !== null || (!usesProjectWorkerDefault && !usesThreadWorkerDefault)}
				<div class="border-t border-(--chat-border) p-2">
					<p
						class="px-1.5 pt-0.5 pb-1.5 text-[0.6875rem] font-semibold tracking-wide text-(--chat-fg-subtle) uppercase"
					>
						Thinking level
					</p>
					<div class="flex flex-wrap gap-1">
						<button
							type="button"
							class="level {thinkingLevel === null ? 'level-on' : ''}"
							onclick={() => {
								onThinkingChange(null);
								open = false;
							}}
						>
							Model default
						</button>
						{#each levels as level (level)}
							<button
								type="button"
								class="level {thinkingLevel === level ? 'level-on' : ''}"
								onclick={() => {
									onThinkingChange(level);
									open = false;
								}}
							>
								{level}
							</button>
						{/each}
					</div>
				</div>
				{/if}
			{/snippet}
		</ModelSearchList>
		{/if}
	</Popover.Content>
</Popover.Root>

<style>
	.choice {
		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
		width: 100%;
		padding: 0.75rem;
		border-radius: 0.75rem;
		text-align: left;
	}
	.choice :global(svg) { width: 1rem; height: 1rem; margin-top: 0.125rem; color: var(--chat-fg-subtle); }
	.choice:hover { background: var(--chat-surface-2); }
	.choice[aria-pressed='true'] { background: color-mix(in srgb, var(--accent-2) 10%, transparent); }
	.choice[aria-pressed='true'] :global(svg) { color: var(--accent-2); }
	.choice:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
	/* Preserve the main model and thinking word when only the worker glyph fits. */
	@container composer-settings (width < 16rem) {
		.worker-model-name { display: none; }
	}
	.level {
		padding: 0.25rem 0.625rem;
		border-radius: 999px;
		font-size: 0.75rem;
		font-weight: 500;
		color: var(--chat-fg-muted);
		transition:
			background 0.15s,
			color 0.15s;
	}
	.level:hover {
		background: var(--chat-surface-2);
		color: var(--chat-fg);
	}
	.level-on {
		background: color-mix(in oklab, var(--accent-2) 16%, transparent);
		color: var(--accent-2);
	}
</style>
