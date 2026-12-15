<script lang="ts">
	import { copyCodeSelection, highlightedValueBreaks, plainValueParts } from '#lib/markdown/value-breaks.js';
	import { codeExceedsFoldRows, FOLDED_CODE_ROWS, valueCharacterCount } from '#lib/markdown/value-display.js';
	import type { HighlightedCode } from '#lib/markdown/highlight.js';

	let { text, wrapped, canFold, highlighted, focusable = false, valueBreaks = true }: {
		text: string;
		wrapped: boolean;
		canFold: boolean;
		highlighted?: HighlightedCode;
		focusable?: boolean;
		valueBreaks?: boolean;
	} = $props();
	const contentId = $props.id();
	let content = $state<HTMLSpanElement>();
	let exceedsPreview = $state(false);
	let expanded = $state(false);
	const showToggle = $derived(wrapped && canFold && exceedsPreview);
	const folded = $derived(showToggle && !expanded);
	const markBreaks = $derived(wrapped && valueBreaks);
	const syntaxHtml = $derived(highlighted && (markBreaks ? highlightedValueBreaks(highlighted.html) : highlighted.html));
	const textEntries = $derived(plainValueParts(text, markBreaks));

	$effect(() => {
		const element = content;
		if (!wrapped || !canFold || !element) {
			exceedsPreview = false;
			return;
		}
		// Observe the natural content, not the four-row viewport which is clipped when folded.
		const observer = new ResizeObserver(([entry]) => {
			if (entry) exceedsPreview = codeExceedsFoldRows(entry.contentRect.height, Number.parseFloat(getComputedStyle(element).lineHeight));
		});
		observer.observe(element);
		return () => observer.disconnect();
	});

	function toggle(event: MouseEvent) {
		// A manual expansion grows the transcript but is not new output to follow to the bottom.
		event.currentTarget?.dispatchEvent(new Event('preserve-transcript-position', { bubbles: true }));
		expanded = !expanded;
	}
</script>

{#snippet brokenText(parts: string[])}
	{#each parts as part, index}{#if index > 0}<wbr />{/if}{part}{/each}
{/snippet}

<!-- Keep the same pre so highlighting never resets horizontal scroll or focus. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling) -->
<pre class:shiki={focusable} class:plain={!highlighted} style={highlighted?.preStyle} tabindex={focusable ? 0 : undefined} oncopy={copyCodeSelection}><code id={contentId} class:folded style:--folded-code-rows={FOLDED_CODE_ROWS}><span class="code-content" bind:this={content}>{#if syntaxHtml}{@html syntaxHtml}{:else}{#each textEntries as { grouped, breakAfter, parts }}{#if grouped}<span class="code-value-entry">{@render brokenText(parts)}</span>{:else}{@render brokenText(parts)}{/if}{#if breakAfter}<wbr />{/if}{/each}{/if}</span></code></pre>
{#if showToggle}
	<button type="button" class="fold-toggle" aria-expanded={expanded} aria-controls={contentId} onclick={toggle}>
		{expanded ? 'Show less' : `Show all · ${valueCharacterCount(text).toLocaleString()} characters`}
	</button>
{/if}

<style>
	code, .code-content { display: block; }
	.code-content :global(.code-value-entry) {
		display: inline-block;
		max-inline-size: 100%;
		vertical-align: top;
		text-indent: 0;
	}
	.folded { max-block-size: calc(var(--folded-code-rows) * 1lh); overflow: clip; }
	.fold-toggle {
		display: block;
		width: 100%;
		min-height: 2rem;
		padding: .25em .85em;
		border-top: 1px solid var(--chat-border);
		color: var(--chat-fg-muted);
		font-size: .75rem;
		text-align: left;
		user-select: none;
	}
	.fold-toggle:hover { background: var(--chat-surface-2); color: var(--chat-fg); }
	.fold-toggle:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
</style>