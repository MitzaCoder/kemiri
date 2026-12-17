<script lang="ts">
	import type { SkillMode } from '@kemiri/protocol';
	import { SKILL_MODE_LABEL } from '#lib/project-skills.js';
	import SkillIcon from './SkillIcon.svelte';

	/**
	 * The mode of one skill as a row of labelled choices with a thumb that glides to the picked one. Arrow keys move
	 * between choices; only the picked one is in the tab order.
	 */
	let { modes, value, label, onchange }: { modes: readonly SkillMode[]; value: SkillMode; label: string; onchange: (mode: SkillMode) => void } = $props();
	let buttons = $state<HTMLButtonElement[]>([]);
	let x = $state(0);
	let width = $state(0);
	let dial = $state<HTMLDivElement>();
	function place() {
		const button = buttons[modes.indexOf(value)];
		if (!button || !button.offsetWidth) return;
		x = button.offsetLeft; width = button.offsetWidth;
	}
	$effect(() => { void value; void modes; place(); });
	$effect(() => {
		if (!dial || typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(place);
		observer.observe(dial);
		return () => observer.disconnect();
	});
	function key(event: KeyboardEvent) {
		const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
		if (!step) return;
		const next = modes[Math.max(0, Math.min(modes.length - 1, modes.indexOf(value) + step))]!;
		event.preventDefault();
		onchange(next);
		buttons[modes.indexOf(next)]?.focus();
	}
</script>

<div class="dial" role="radiogroup" tabindex="-1" aria-label={label} data-mode={value} bind:this={dial} onkeydown={key}>
	<span class="thumb" style:transform="translateX({x}px)" style:width="{width}px"></span>
	{#each modes as mode, index (mode)}
		<button type="button" role="radio" aria-checked={mode === value} tabindex={mode === value ? 0 : -1} data-mode={mode} bind:this={buttons[index]} onclick={() => onchange(mode)}>
			<SkillIcon name={mode} size={16} /><span>{SKILL_MODE_LABEL[mode]}</span>
		</button>
	{/each}
</div>

<style>
	.dial { --thumb: color-mix(in srgb, var(--primary) 20%, transparent); position: relative; display: flex; padding: 3px; border-radius: 14px; background: color-mix(in srgb, var(--fg) 5%, transparent); transition: background 0.25s; }
	.dial[data-mode='never'] { --thumb: color-mix(in srgb, var(--fg) 11%, transparent); }
	.dial[data-mode='always'] { --thumb: color-mix(in srgb, var(--primary) 32%, transparent); }
	.thumb { position: absolute; top: 3px; bottom: 3px; left: 0; border-radius: 11px; background: var(--thumb); transition: transform 0.32s var(--ease), width 0.32s var(--ease), background 0.25s; }
	button { position: relative; z-index: 1; flex: 1 1 auto; min-width: 0; height: 50px; padding: 0 5px; border-radius: 11px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; font-size: 11px; font-weight: 600; white-space: nowrap; color: var(--muted); opacity: 0.75; cursor: pointer; transition: opacity 0.2s, color 0.2s; }
	button:hover { opacity: 1; color: var(--fg); }
	button[aria-checked='true'] { opacity: 1; color: var(--ptext); }
	.dial[data-mode='never'] button[aria-checked='true'] { color: var(--fg); }
	@media (max-width: 420px) { button { font-size: 10.5px; letter-spacing: -0.01em; } }
	@media (prefers-reduced-motion: reduce) { .thumb, .dial, button { transition: none; } }
</style>
