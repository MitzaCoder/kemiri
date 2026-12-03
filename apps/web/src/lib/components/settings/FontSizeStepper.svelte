<script lang="ts">
	import { FONT_SIZES, type FontSizeKind, type FontSizePreference } from '#lib/font-size.js';
	import { Button } from '#lib/components/ui/button/index.js';
	let { kind, label, preference, onchange }: { kind: FontSizeKind; label: string; preference: FontSizePreference; onchange: (size: FontSizePreference) => void } = $props();
	const range = $derived(FONT_SIZES[kind]);
	const size = $derived(preference ?? 13);
</script>
<div class="flex min-w-0 flex-col gap-2">
	<div class="flex items-center gap-2">
		<Button variant="outline" aria-label={`Decrease ${label.toLowerCase()}`} disabled={size <= range.min} onclick={() => onchange(size - 1)}>−</Button>
		<span class="min-w-20 text-center text-sm tabular-nums" aria-live="polite">{preference === null ? 'Automatic' : `${size} px`}</span>
		<Button variant="outline" aria-label={`Increase ${label.toLowerCase()}`} disabled={size >= range.max} onclick={() => onchange(size + 1)}>+</Button>
		<Button variant="ghost" aria-label={`Reset ${label.toLowerCase()}`} disabled={preference === null} onclick={() => onchange(null)}>Auto</Button>
	</div>
	<div class="overflow-hidden whitespace-nowrap text-(--chat-fg-muted)" style:font-family={kind === 'terminal' ? 'var(--font-terminal)' : 'var(--font-mono)'} style:font-size={`var(--${kind}-size, 13px)`} style:line-height="1.65">{kind === 'terminal' ? '$ echo "Hello"' : 'const answer = 42;'}</div>
</div>
