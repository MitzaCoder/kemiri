<script lang="ts">
	import { useFilesNavigation } from '#lib/code/files-navigation.svelte.js';
	import { parseCodeReference, type CodeContextAnchor } from '@kemiri/protocol';
	import { renderCodeLinks } from '#lib/markdown/code-links.js';
	import { useOpenTaskId } from '#lib/task-detail-context.js';
	import { renderInline, toBlocks } from '#lib/markdown/parse.js';
	import { useRefLinks } from '#lib/ref-links.svelte.js';
	import { linkRefMentions } from '#lib/refs.js';
	import DiffView from '../chat/DiffView.svelte';
	import CodeBlock from './CodeBlock.svelte';
	import { useTaskLinks } from '#lib/task-links.svelte.js';
	import { overlayScrollWithin } from '#lib/scrollbars.js';

	/**
	 * Rendered model markdown; code blocks get highlighting and a copy button. On a project's screens, ticket keys and PR
	 * numbers its link settings know become links (`provideRefLinks`).
	 */
	let {
		source,
		streaming = false,
		userMessage = false,
		inline = false,
		class: className = '', codeAnchors = []
	}: { source: string; streaming?: boolean; userMessage?: boolean; inline?: boolean; class?: string; codeAnchors?: readonly CodeContextAnchor[] } = $props();

	const refLinks = useRefLinks();
	const taskLinks = useTaskLinks();
	const openTaskId = useOpenTaskId();
	const linked = $derived.by(() => {
		const links = refLinks()?.links;
		return links === undefined ? source : linkRefMentions(source, links, { streaming });
	});
	const files = useFilesNavigation();
	const blocks = $derived(toBlocks(linked, streaming, userMessage, taskLinks()?.title, openTaskId()));

	function fileLinks(html: string): string {
		return files?.available() ? renderCodeLinks(html, reference => files.referenceHref(reference, codeAnchors)) : html;
	}
	function openReference(event: MouseEvent) {
		if (!files?.available() || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[data-checkout-reference]') : null;
		const label = anchor?.dataset.checkoutReference;
		if (!label) return;
		const reference = parseCodeReference(label);
		if (!reference) return;
		event.preventDefault();
		void files.openReference(reference, codeAnchors);
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (delegates native anchor clicks) -->
<div onclick={openReference} class="md {className}" class:streaming class:md-user={userMessage} use:overlayScrollWithin={'.md-table'}>
	{#if inline}
		<!-- Sanitized with DOMPurify in renderInline(). -->
		{@html fileLinks(renderInline(linked, taskLinks()?.title, openTaskId()))}
	{:else}
		{#each blocks as block (block.key)}
			{#if block.kind === 'code'}
				{#if block.lang.trim().split(/\s+/)[0]?.toLowerCase() === 'diff'}
					<DiffView diff={block.code} format="patch" enhanced={block.closed} />
				{:else}
					<CodeBlock code={block.code} lang={block.lang} streaming={!block.closed} />
				{/if}
			{:else}
				<!-- Sanitized with DOMPurify in toBlocks(). -->
				{@html fileLinks(block.html)}
			{/if}
		{/each}
	{/if}
</div>
