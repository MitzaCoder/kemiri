<script lang="ts">
	import BrainIcon from '@lucide/svelte/icons/brain';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import CpuIcon from '@lucide/svelte/icons/cpu';
	import ImageIcon from '@lucide/svelte/icons/image';
	import XIcon from '@lucide/svelte/icons/x';
	import * as Popover from '#lib/components/ui/popover/index.js';
	import ModelSearchList from '#lib/components/ModelSearchList.svelte';
	import { sameModel, shortModelLabel, thinkingForModel } from '#lib/models.js';
	import { withoutWorkerOnly } from '#lib/official-agents.js';
	import { THINKING_ORDER, thinkingBars, thinkingLabel } from '#lib/thinking.js';
	import type { ModelInfo, ModelRef, ProviderInfo, ThinkingLevel } from '@kemiri/protocol';

	/**
	 * The coordinator's model and thinking level share a chip and a searchable popover. Every pick saves at once and
	 * shows at once; a failed save puts the previous choice back and says why inside the popover. The popover stays
	 * open after a model pick so the thinking level can follow, and closes with Escape, a click outside or the close
	 * button. `onchange` resolves to an error message when the save failed. Worker-only models (official agents)
	 * are not offered.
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
		onchange: (model: ModelRef, level: ThinkingLevel | null) => Promise<string | undefined> | void;
		disabled?: boolean;
	} = $props();

	type Choice = { model: ModelRef; level: ThinkingLevel | null };

	let open = $state(false);
	/** The choice shown while its save is in flight, and until the stored choice catches up. */
	let pending = $state<Choice | null>(null);
	let saveError = $state<string | undefined>(undefined);
	let sent: Choice | null = null;
	let saving = false;

	const shownModel = $derived(pending?.model ?? value);
	const shownLevel = $derived(pending === null ? thinkingLevel : pending.level);
	const current = $derived(models.find((model) => shownModel !== null && sameModel(model, shownModel)));
	const fullName = $derived(current?.name ?? shownModel?.modelId ?? 'Choose a model');
	const shortName = $derived(shortModelLabel(shownModel, models, 'Choose a model'));
	const description = $derived(`Coordinator model: ${fullName}; thinking: ${thinkingLabel(shownLevel)}`);
	const levels = $derived([null, ...THINKING_ORDER.filter((level) => current?.thinkingLevels.includes(level))]);
	const storedKey = $derived(`${value?.provider}/${value?.modelId}/${thinkingLevel}`);

	// The stored choice changed (our save arrived, or another device saved): show it instead of the pending one.
	$effect(() => {
		void storedKey;
		if (!saving) pending = null;
	});

	const compact = new Intl.NumberFormat(undefined, { notation: 'compact' });

	function choose(model: ModelRef, level: ThinkingLevel | null): void {
		if (disabled) return;
		if (shownModel !== null && sameModel(model, shownModel) && level === shownLevel) return;
		saveError = undefined;
		pending = { model, level };
		void flush();
	}

	/** Saves one choice at a time; a pick made meanwhile is saved after it. A failure restores the stored choice. */
	async function flush(): Promise<void> {
		if (saving) return;
		saving = true;
		try {
			while (pending !== null && pending !== sent) {
				const target = pending;
				sent = target;
				const error = await Promise.resolve(onchange(target.model, target.level)).catch((caught: unknown) => caught instanceof Error ? caught.message : String(caught));
				if (error !== undefined) {
					pending = null;
					saveError = error;
					return;
				}
			}
		} finally {
			saving = false;
			sent = null;
		}
	}

	function select(model: ModelInfo): void {
		choose({ provider: model.provider, modelId: model.modelId }, thinkingForModel(model, shownLevel));
	}
</script>

<Popover.Root bind:open>
	<Popover.Trigger
		class="chip min-w-0 max-w-[min(18rem,100%)] max-sm:gap-1 max-sm:px-1.5"
		{disabled}
		title={description}
		aria-label={description}
	>
		<CpuIcon class="size-3.5 shrink-0 text-(--accent-2)" aria-hidden="true" />
		<span class="model-name min-w-0 truncate">{shortName}</span>
		{#if shownModel !== null}<span class="model-thinking shrink-0 whitespace-nowrap text-(--chat-fg-subtle)">· {shownLevel === null ? 'Default' : thinkingLabel(shownLevel)}</span>{/if}
		<ChevronDownIcon class="size-3 shrink-0 opacity-60 max-sm:hidden" aria-hidden="true" />
	</Popover.Trigger>
	<Popover.Content side="top" align="start" class="w-[26rem] max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-1.5rem)] overflow-y-auto gap-0 p-0" aria-label="Main chat model and thinking level">
		<div class="flex items-center justify-between gap-2 pr-2 pl-3.5 pt-3 pb-1">
			<h2 class="text-sm font-semibold">Main chat model</h2>
			<Popover.Close class="flex size-8 items-center justify-center rounded-full text-(--chat-fg-muted) hover:bg-(--chat-surface-2)" aria-label="Close"><XIcon class="size-4" aria-hidden="true" /></Popover.Close>
		</div>
		<ModelSearchList
			models={withoutWorkerOnly(models)}
			{providers}
			selected={(model) => shownModel !== null && sameModel(model, shownModel)}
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
								aria-pressed={shownLevel === level}
								disabled={disabled || !current}
								onclick={() => shownModel !== null && choose(shownModel, level)}>
								<span class="flex h-3 shrink-0 items-end gap-[2px]" aria-hidden="true">
									{#each [1, 2, 3, 4] as bar (bar)}
										<span class="w-[3px] rounded-full {bar <= thinkingBars(level) ? 'bar-on' : 'bg-(--chat-border-strong)'}" style:height="{35 + bar * 16}%"></span>
									{/each}
								</span>
								{thinkingLabel(level)}
							</button>
						{/each}
					</div>
					{#if saveError}<p class="px-1.5 pt-2 text-xs break-words text-(--chat-danger)" role="status">Could not save: {saveError}</p>{/if}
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
