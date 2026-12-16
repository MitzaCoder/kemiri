<script lang="ts">
	import { useFilesNavigation } from '#lib/code/files-navigation.svelte.js';
	import { parseCodeReference, type CodeContextAnchor } from '@kemiri/protocol';
	import { renderCodeLinks } from '#lib/markdown/code-links.js';
	import { markdownDisplayNodes, type MarkdownDisplayNode } from '#lib/markdown/display-nodes.js';
	import { copyCodeSelection } from '#lib/markdown/value-breaks.js';
	import { shortCodeWraps } from '#lib/markdown/value-display.js';
	import { useOpenTaskId } from '#lib/task-detail-context.js';
	import { renderInline, toBlocks } from '#lib/markdown/parse.js';
	import { useRefLinks } from '#lib/ref-links.svelte.js';
	import { linkRefMentions } from '#lib/refs.js';
	import DiffView from '../chat/DiffView.svelte';
	import CodeBlock from './CodeBlock.svelte';
	import CopyButton from '#lib/components/CopyButton.svelte';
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
		imageLink, class: className = '', codeAnchors = []
	}: { source: string; streaming?: boolean; userMessage?: boolean; inline?: boolean; imageLink?: string; class?: string; codeAnchors?: readonly CodeContextAnchor[] } = $props();

	const refLinks = useRefLinks();
	const taskLinks = useTaskLinks();
	const openTaskId = useOpenTaskId();
	const projectLinks = $derived(refLinks()?.links);
	const files = useFilesNavigation();
	const blocks = $derived(toBlocks(source, streaming, userMessage, taskLinks()?.title, openTaskId(), projectLinks));
	const inlineSource = $derived(projectLinks === undefined ? source : linkRefMentions(source, projectLinks, { streaming }));

	function containerAttributes(element: Element, attributes: [string, string][]) {
		// These are DOMPurify's attributes. Set them as HTML attributes, not Svelte component props.
		function update(next: [string, string][]) {
			const names = new Set(next.map(([name]) => name));
			for (const [name] of attributes) if (!names.has(name)) element.removeAttribute(name);
			for (const [name, value] of next) if (element.getAttribute(name) !== value) element.setAttribute(name, value);
			attributes = next;
		}
		update(attributes);
		return { update };
	}

	function fileLinks(html: string): string {
		if (imageLink && /<img\b/i.test(html)) {
			const template = document.createElement('template');
			template.innerHTML = html;
			for (const image of template.content.querySelectorAll('img')) {
				const link = document.createElement('a');
				link.href = imageLink;
				link.textContent = 'View picture on GitHub';
				link.target = '_blank';
				link.rel = 'noreferrer';
				image.replaceWith(link);
			}
			html = template.innerHTML;
		}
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

{#snippet codeCard({ lang, code, closed }: { lang: string; code: string; closed: boolean })}
	{#snippet patchBody()}
		<DiffView diff={code} format="patch" enhanced={closed} />
	{/snippet}
	<CodeBlock {code} {lang} streaming={!closed} wrapByDefault={shortCodeWraps(code)} canFold={!streaming} markdown
		scrollingBody={lang.trim().split(/\s+/)[0]?.toLowerCase() === 'diff' ? patchBody : undefined} />
{/snippet}

{#snippet displayNodes(nodes: MarkdownDisplayNode[])}
	{#each nodes as node, index (index)}
		{#if node.kind === 'container'}
			<svelte:element this={node.tag} use:containerAttributes={node.attributes}>
				{@render displayNodes(node.children)}
			</svelte:element>
		{:else if node.kind === 'code'}
			{@render codeCard(node.content)}
		{:else if node.kind === 'inline-copy'}
			<CopyButton text={node.text} class="md-inline-copy" label="Copy inline code" />
		{:else}
			<!-- Already sanitized by toBlocks(). -->
			{@html node.html}
		{/if}
	{/each}
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (delegates native anchor clicks) -->
<div onclick={openReference} oncopy={copyCodeSelection} class="md {className}" class:streaming class:md-user={userMessage} use:overlayScrollWithin={'.md-table'}>
	{#if inline}
		{@render displayNodes(markdownDisplayNodes(fileLinks(renderInline(inlineSource, taskLinks()?.title, openTaskId()))))}
	{:else}
		{#each blocks as block (block.key)}
			{#if block.kind === 'code'}
				{@render codeCard(block)}
			{:else}
				{@render displayNodes(markdownDisplayNodes(fileLinks(block.html), block.nestedCode))}
			{/if}
		{/each}
	{/if}
</div>
