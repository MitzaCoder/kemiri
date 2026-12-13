<script lang="ts">
	import { useFilesNavigation } from '#lib/code/files-navigation.svelte.js';
	import { fileLine, pathInCheckout } from '#lib/code/file-location.js';
	import { overlayScroll } from '#lib/scrollbars.js';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import WrapToggle from '#lib/components/WrapToggle.svelte';
	import CodeBlock from '#lib/components/markdown/CodeBlock.svelte';
	import { formatArguments, toolCardStatus, type ToolPart } from '#lib/transcript.js';
	import { langFromPath, resultText, shortPath, splitNotice } from '#lib/chat/tools.js';
	import DiffView from './DiffView.svelte';
	import TranscriptImages from './TranscriptImages.svelte';

	/**
	 * What one tool call opens into: the command, the diff, the file content or
	 * the output. Shared by a call's own card and a line inside a coding group.
	 */
	let { part, cwd }: { part: ToolPart; cwd?: string } = $props();

	const status = $derived(toolCardStatus(part));
	const args = $derived((part.arguments ?? {}) as Record<string, unknown>);
	const path = $derived(typeof args.path === 'string' ? args.path : undefined);
	const files = useFilesNavigation();
	const checkoutPath = $derived(path && files?.available() ? pathInCheckout(path, files.checkout() ?? cwd) : undefined);
	const output = $derived(splitNotice(resultText(part.output)));
	const diff = $derived(
		typeof part.details === 'object' && part.details !== null
			? (part.details as { diff?: unknown }).diff
			: undefined
	);
	const edits = $derived(
		Array.isArray(args.edits) ? (args.edits as { oldText?: string; newText?: string }[]) : []
	);
	const editDiff = (edit: { oldText?: string; newText?: string }) => [
		...(edit.oldText ?? '').split('\n').map(line => `- ${line}`),
		...(edit.newText ?? '').split('\n').map(line => `+ ${line}`),
	].join('\n');
	const fullText = $derived(part.name === 'edit' ? typeof diff === 'string' ? diff : edits.length ? edits.map(editDiff).join('\n ...\n') : undefined
		: part.name === 'write' && typeof args.content === 'string' ? args.content
		: part.name === 'read' && output.body && status !== 'error' ? output.body : undefined);
	let fullView = $state(false);
</script>

{#if part.viaScript !== undefined}
	<details class="via-script border-b border-(--chat-border)/60">
		<summary class="cursor-pointer px-3.5 py-1.5 text-xs text-(--chat-fg-subtle) select-none">via script</summary>
		<CodeBlock code={part.viaScript.code} lang="javascript" bare />
	</details>
{/if}

{#if part.name === 'bash'}
	<div class="section-label">
		<span>Command</span>
		<span class="flex items-center gap-0.5">
			<WrapToggle defaultWrap />
			<CopyButton text={String(args.command ?? '')} />
		</span>
	</div>
	<CodeBlock code={String(args.command ?? '')} lang="bash" bare wrapByDefault streaming={status === 'preparing'} />
{:else if part.name === 'edit'}
	{#if typeof diff === 'string'}
		<DiffView {diff} lang={langFromPath(path)} />
	{:else if edits.length > 0}
		{#each edits as edit, index (index)}
			<div class="section-label"><span>Edit {index + 1}</span></div>
			<DiffView diff={editDiff(edit)} lang={langFromPath(path)} />
		{/each}
	{:else}
		<div class="section-label"><span>Arguments</span></div>
		<CodeBlock code={formatArguments(args)} lang="json" bare />
	{/if}
{:else if part.name === 'write'}
	<div class="section-label">
		<span>{shortPath(path ?? '', cwd)}</span>
		<CopyButton text={String(args.content ?? '')} />
	</div>
	<div class="relative">
	<div use:overlayScroll={'parent'} class="max-h-96 overflow-auto">
		<CodeBlock
			code={String(args.content ?? '')}
			lang={langFromPath(path)}
			bare
			streaming={status === 'preparing'}
		/>
	</div>
	</div>
{:else if part.name !== 'read'}
	<div class="section-label"><span>Arguments</span></div>
	<CodeBlock code={formatArguments(args)} lang="json" bare />
{/if}

{#if part.output !== undefined && part.name !== 'write' && (part.name !== 'edit' || status === 'error')}
	{#if output.body}
		<div class="section-label">
			<span>{status === 'error' ? 'Error' : 'Output'}</span>
			<CopyButton text={output.body} />
		</div>
		<div class="relative">
		<div use:overlayScroll={'parent'} class="max-h-96 overflow-auto" class:error={status === 'error'}>
			{#if part.name === 'read' && status !== 'error'}
				<CodeBlock code={output.body} lang={langFromPath(path)} bare />
			{:else}
				<pre class="output">{output.body}</pre>
			{/if}
		</div>
		</div>
	{/if}
	{#if output.notice}
		<p class="px-3.5 pb-2.5 text-xs text-(--chat-fg-subtle) italic">{output.notice}</p>
	{/if}
{:else if status === 'running' || status === 'preparing'}
	<p class="shimmer-text px-3.5 py-2.5 text-xs">Running…</p>
{/if}

{#if part.images && part.images.length > 0}
	<div class="section-label"><span>{part.images.length === 1 ? 'Image' : `Images (${part.images.length})`}</span></div>
	<div class="px-3.5 py-2.5" data-tool-images>
		<TranscriptImages images={part.images} size="large" align="start" />
	</div>
{/if}

{#if checkoutPath && files && ['read', 'write', 'edit'].includes(part.name)}
	<div class="section-label"><code class="truncate">{checkoutPath}</code><a class="shrink-0 rounded px-2 py-1 font-medium text-(--accent-2) hover:underline" href={files.href(checkoutPath, fileLine(args.offset))} onclick={event => {
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		event.preventDefault(); void files.open(checkoutPath, fileLine(args.offset));
	}}>Open file</a></div>
{/if}
{#if fullText !== undefined}
	<div class="section-label justify-end"><button type="button" class="min-h-8 rounded px-2 text-(--chat-fg-muted) hover:bg-(--chat-surface-2) hover:text-(--chat-fg)" onclick={() => fullView = true}>Open full view</button></div>
	{#if fullView}
		{#await import('./ToolCodeDialog.svelte') then { default: ToolCodeDialog }}
			<ToolCodeDialog bind:open={fullView} path={path ?? part.name} text={fullText} isDiff={part.name === 'edit'} notice={part.name === 'read' ? output.notice : undefined} />
		{/await}
	{/if}
{/if}

{#each part.diagnostics as diagnostic, index (index)}
	<p
		class="px-3.5 pb-2 text-xs {diagnostic.severity === 'error'
			? 'text-(--chat-danger)'
			: 'text-(--chat-warning)'}"
	>
		{diagnostic.severity === 'error' ? 'Error: ' : diagnostic.severity === 'warn' ? 'Warning: ' : ''}{diagnostic.message ??
			''}
	</p>
{/each}

<style>
	.output {
		margin: 0;
		padding: 0.5rem 0.875rem 0.875rem;
		font-family: var(--font-mono);
		font-size: var(--code-size, 0.78rem);
		line-height: 1.6;
		white-space: pre-wrap;
		word-break: break-word;
		color: var(--chat-fg-muted);
	}
	.error .output {
		color: var(--chat-danger);
	}
</style>
