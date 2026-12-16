<script lang="ts">
	import QuoteIcon from '@lucide/svelte/icons/quote';
	import { quoteFromSelection, selectionInWholeWords, type SelectionEdge } from '#lib/chat/quotes.js';

	/** A selection gets its own row outside the scroll area, never over the text. */
	let { scope, onquote }: { scope: HTMLElement | null | undefined; onquote: (quote: string) => void } = $props();

	let shown = $state<string>();
	/** The quote under a press on the button, kept in case the press itself clears the selection. */
	let pressed: string | undefined;
	let dragging = false;
	let frame = 0;

	function edge(node: Node, offset: number): SelectionEdge | undefined {
		return node instanceof Text ? { text: node.data, offset } : undefined;
	}

	function selectionInScope(): string | undefined {
		const selection = document.getSelection();
		if (scope == null || selection === null || selection.isCollapsed || selection.rangeCount === 0) return undefined;
		const range = selection.getRangeAt(0);
		if (!scope.contains(range.startContainer) || !scope.contains(range.endContainer)) return undefined;
		const common = range.commonAncestorContainer;
		const element = common instanceof Element ? common : common.parentElement;
		if (element?.closest('textarea, input, form, [contenteditable="true"]') != null) return undefined;
		const quote = quoteFromSelection(
			selectionInWholeWords(
				selection.toString(),
				edge(range.startContainer, range.startOffset),
				edge(range.endContainer, range.endOffset)
			)
		);
		return quote || undefined;
	}

	function update(): void {
		frame = 0;
		if (pressed === undefined) shown = dragging ? undefined : selectionInScope();
	}

	function schedule(): void {
		if (frame === 0) frame = requestAnimationFrame(update);
	}

	function hide(): void {
		if (pressed === undefined) shown = undefined;
	}

	function quote(): void {
		const text = pressed ?? shown;
		pressed = undefined;
		shown = undefined;
		document.getSelection()?.removeAllRanges();
		if (text !== undefined) onquote(text);
	}

	$effect(() => () => cancelAnimationFrame(frame));
</script>

<svelte:document onselectionchange={schedule} />
<svelte:window
	onpointerdown={(event) => {
		if (event.pointerType === 'mouse' && event.button === 0 && pressed === undefined) dragging = true;
	}}
	onpointerup={() => {
		dragging = false;
		schedule();
	}}
	onpointercancel={() => {
		dragging = false;
		pressed = undefined;
		schedule();
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape') hide();
	}}
/>

{#if shown}
	<button
		type="button"
		class="mx-auto flex h-10 w-full max-w-2xl shrink-0 items-center gap-2 rounded-xl bg-(--chat-surface-2)/60 px-4 text-sm text-(--accent-2) hover:bg-(--chat-surface-2)"
		onpointerdown={(event) => {
			event.preventDefault();
			pressed = shown;
		}}
		onclick={quote}
		title="Quote this in your message"
		data-selection-quote
	>
		<QuoteIcon class="size-3.5 text-(--accent-2)" />
		Quote
		<span class="truncate text-xs text-(--chat-fg-muted)">{shown}</span>
	</button>
{/if}
