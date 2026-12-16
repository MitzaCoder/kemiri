<script lang="ts">
	import BrainIcon from '@lucide/svelte/icons/brain';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import CpuIcon from '@lucide/svelte/icons/cpu';
	import ImageIcon from '@lucide/svelte/icons/image';
	import * as Popover from '#lib/components/ui/popover/index.js';
	import ModelSearchList from '#lib/components/ModelSearchList.svelte';
	import { sameModel, shortModelLabel, thinkingForModel } from '#lib/models.js';
	import { withoutWorkerOnly } from '#lib/official-agents.js';
	import { THINKING_ORDER, thinkingBars, thinkingLabel } from '#lib/thinking.js';
	import type { ModelInfo, ModelRef, ProviderInfo, ThinkingLevel } from '@kemiri/protocol';

	/**
	 * The coordinator's model and thinking level share a chip and a searchable popover.
	 * Changes are staged until Apply, so the model and effort are saved together. Worker-only models (official agents) are not offered.
	 */
	let {
		models,
		providers = [],
		value,
		thinkingLevel,
		onchange,
		disabled = false
	}: {
		models: readonly ModelInfo[];
		providers?: readonly ProviderInfo[];
		value: ModelRef | null;
		thinkingLevel: ThinkingLevel | null;
		onchange: (model: ModelRef, level: ThinkingLevel | null) => void;
		disabled?: boolean;
	} = $props();

	let open = $state(false);
	let pickedModel = $state<ModelRef | null>(null);
	let pickedThinking = $state<ThinkingLevel | null>(null);

	const current = $derived(models.find((model) => value !== null && sameModel(model, value)));
	const fullName = $derived(current?.name ?? value?.modelId ?? 'Choose a model');
	const shortName = $derived(shortModelLabel(value, models, 'Choose a model'));
	const description = $derived(`Coordinator model: ${fullName}; thinking: ${thinkingLabel(thinkingLevel)}`);
	const pickedInfo = $derived(models.find((model) => pickedModel !== null && sameModel(model, pickedModel)));
	const levels = $derived([null, ...THINKING_ORDER.filter((level) => pickedInfo?.thinkingLevels.includes(level))]);

	function changeOpen(next: boolean): void {
		open = next;
		if (next) {
			pickedModel = value === null ? null : { provider: value.provider, modelId: value.modelId };
			pickedThinking = thinkingLevel;
		}
	}

	const compact = new Intl.NumberFormat(undefined, { notation: 'compact' });

	function select(model: ModelInfo): void {
		pickedModel = { provider: model.provider, modelId: model.modelId };
		pickedThinking = thinkingForModel(model, pickedThinking);
	}

	function apply(): void {
		if (pickedModel === null || !pickedInfo || disabled) return;
		if (value === null || !sameModel(pickedModel, value) || pickedThinking !== thinkingLevel) {
			onchange(pickedModel, pickedThinking);
		}
		open = false;
	}
</script>

<Popover.Root {open} onOpenChange={changeOpen}>
	<Popover.Trigger
		class="chip min-w-0 max-w-[min(18rem,100%)] max-sm:gap-1 max-sm:px-1.5"
		{disabled}
		title={description}
		aria-label={description}
	>
		<CpuIcon class="size-3.5 shrink-0 text-(--accent-2)" aria-hidden="true" />
		<span class="model-name min-w-0 truncate">{shortName}</span>
		{#if value !== null}<span class="model-thinking shrink-0 whitespace-nowrap text-(--chat-fg-subtle)">· {thinkingLevel === null ? 'Default' : thinkingLabel(thinkingLevel)}</span>{/if}
		<ChevronDownIcon class="size-3 shrink-0 opacity-60 max-sm:hidden" aria-hidden="true" />
	</Popover.Trigger>
	<Popover.Content side="top" align="start" class="w-[26rem] max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-1.5rem)] overflow-y-auto gap-0 p-0" aria-label="Main chat model and thinking level">
		<h2 class="px-3.5 pt-3 pb-1 text-sm font-semibold">Main chat model</h2>
		<ModelSearchList
			models={withoutWorkerOnly(models)}
			{providers}
			selected={(model) => pickedModel !== null && sameModel(model, pickedModel)}
			onpick={select}
			clearOnPick={false}
			listClass="max-h-[min(24rem,40dvh)]"
		>
			{#snippet trailing(model)}
				{#if model.input.includes('image')}
					<span title="Accepts images"><ImageIcon class="size-3.5" /></span>
				{/if}
				{#if model.reasoning}
					<span title="Reasons"><BrainIcon class="size-3.5" /></span>
				{/if}
				<span class="w-9 text-right font-mono text-[0.6875rem]">{compact.format(model.contextWindow)}</span>
			{/snippet}
			{#snippet footer()}
				<div class="border-t border-(--chat-border) p-2">
					<p class="px-1.5 pb-1.5 text-[0.6875rem] font-semibold tracking-wide text-(--chat-fg-subtle) uppercase">Thinking level</p>
					<div class="flex flex-wrap gap-1" role="group" aria-label="Thinking level">
						{#each levels as level (level)}
							<button type="button"
								class="flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-(--chat-fg-muted) hover:bg-(--chat-surface-2) aria-pressed:bg-(--chat-surface-2) aria-pressed:text-(--chat-fg) disabled:opacity-50"
								aria-pressed={pickedThinking === level}
								disabled={disabled || !pickedInfo}
								onclick={() => pickedThinking = level}>
								<span class="flex h-3 shrink-0 items-end gap-[2px]" aria-hidden="true">
									{#each [1, 2, 3, 4] as bar (bar)}
										<span class="w-[3px] rounded-full {bar <= thinkingBars(level) ? 'bar-on' : 'bg-(--chat-border-strong)'}" style:height="{35 + bar * 16}%"></span>
									{/each}
								</span>
								{thinkingLabel(level)}
							</button>
						{/each}
					</div>
					<div class="mt-2 flex justify-end gap-2">
						<button type="button" class="rounded-full px-3 py-2 text-xs font-medium text-(--chat-fg-muted) hover:bg-(--chat-surface-2)" onclick={() => open = false}>Cancel</button>
						<button type="button" class="rounded-full bg-(--accent-2) px-4 py-2 text-xs font-semibold text-white disabled:opacity-50" disabled={disabled || !pickedInfo} onclick={apply}>Apply</button>
					</div>
				</div>
			{/snippet}
		</ModelSearchList>
	</Popover.Content>
</Popover.Root>

<style>
	@container composer-settings (width < 10.5rem) {
		.model-thinking { display: none; }
	}
	@container composer-settings (width < 7rem) {
		.model-name { display: none; }
	}
	.bar-on {
		background: var(--chat-grad);
		background-size: 400% 100%;
	}
</style>
