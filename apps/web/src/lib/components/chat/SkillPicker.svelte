<script lang="ts">
	import type { ProjectSkill } from '@kemiri/protocol';
	import { overlayScroll } from '#lib/scrollbars.js';
	import { skillMode, skillSlash } from '#lib/project-skills.js';
	import SkillIcon from '#lib/components/skills/SkillIcon.svelte';

	/**
	 * The skills the owner can name in a message, as big rows a thumb can hit: the ones set to On command first, then the
	 * automatic ones. The highlighted row is what Enter picks.
	 */
	let { choices, active, searching, onpick, onhover }: {
		choices: readonly ProjectSkill[];
		active: number;
		/** The owner is typing after the slash, so an empty list means no match rather than no skills. */
		searching: boolean;
		onpick: (skill: ProjectSkill) => void;
		onhover: (index: number) => void;
	} = $props();
	let list = $state<HTMLDivElement | undefined>(undefined);
	$effect(() => { list?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); });
</script>

<div class="absolute inset-x-0 bottom-full z-20 mb-2">
	<div bind:this={list} role="listbox" aria-label="Skills" data-skill-picker use:overlayScroll={'parent'}
		class="picker max-h-[min(18rem,40dvh)] overflow-y-auto overscroll-contain rounded-2xl border border-(--chat-border) bg-(--chat-bg) p-1 shadow-(--chat-shadow)">
		{#each choices as skill, index (skill.name)}
			<button type="button" role="option" aria-selected={index === active}
				class="grid min-h-11 w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-2.5 rounded-xl px-3 py-1.5 text-left text-sm transition-colors {index === active ? 'bg-(--chat-surface-2)' : ''}"
				onmousedown={(event) => event.preventDefault()} onmouseenter={() => onhover(index)} onclick={() => onpick(skill)}>
				<span class="icon"><SkillIcon name={skillMode(skill) === 'command' ? 'command' : 'automatic'} size={15} /></span>
				<span class="min-w-0"><strong class="block font-semibold">/{skillSlash(skill.name)}</strong><small class="block truncate text-xs text-(--chat-fg-muted)">{skill.description}</small></span>
			</button>
		{:else}
			<p class="px-3 py-3 text-sm text-(--chat-fg-subtle)">{searching ? 'No skill by that name.' : 'No skills to pick. Set one to On command or Automatic in the Skills tab.'}</p>
		{/each}
	</div>
</div>

<style>
	.icon { color: light-dark(#4f46e5, #a5b4fc); }
</style>
