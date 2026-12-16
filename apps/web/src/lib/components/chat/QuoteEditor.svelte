<script lang="ts">
	import XIcon from '@lucide/svelte/icons/x';
	import { readQuote, storeQuote } from '#lib/chat/quotes.js';

	let { quote, index, onfocus, onblur, onchange, onremove }: {
		quote: string; index: number; onfocus: () => void; onblur: () => void; onchange: (value: string) => void; onremove: () => void;
	} = $props();
	const pair = $derived(readQuote(quote));
	let editing = $state(false);
</script>

<div class="flex shrink-0 items-start gap-1 border-l-2 border-(--accent-2)/60 pl-3" data-quote-chip>
	<div class="min-w-0 flex-1">
		<textarea rows="1" class="block w-full resize-none bg-transparent text-base text-(--chat-fg-muted) outline-none sm:text-xs sm:leading-5 {editing ? 'max-h-28 [field-sizing:content]' : 'truncate overflow-hidden'}"
			aria-label="Edit quote {index + 1}" placeholder="Enter a quote or remove it" value={pair.quote}
			onfocus={() => { editing = true; onfocus(); }} onblur={() => { editing = false; onblur(); }}
			oninput={event => onchange(storeQuote(event.currentTarget.value, pair.comment))}></textarea>
		<textarea rows="1" class="block max-h-24 w-full resize-none bg-transparent text-base leading-6 outline-none placeholder:text-(--chat-fg-subtle) sm:text-sm [field-sizing:content]"
			data-quote-comment {onfocus} {onblur} aria-label="Comment on quote {index + 1}" placeholder="Add a comment…" value={pair.comment}
			oninput={event => onchange(storeQuote(pair.quote, event.currentTarget.value))}></textarea>
	</div>
	<button type="button" class="grid size-9 place-items-center rounded-full text-(--chat-fg-subtle) hover:bg-(--chat-surface-2)" onclick={onremove} aria-label="Remove quote {index + 1}">
		<XIcon class="size-4" />
	</button>
</div>
