<script module lang="ts">
	/** The reader's last Page/Source choice for an HTML artifact, kept while the page lives. */
	let htmlView: 'page' | 'source' | undefined;
</script>

<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { userActivationActive } from '#lib/browser-support.js';
	import ArtifactReview from './ArtifactReview.svelte';
	import { DropdownMenu } from 'bits-ui';
	import EllipsisVerticalIcon from '@lucide/svelte/icons/ellipsis-vertical';
	import { copyText } from '#lib/clipboard.js';
	import { harness } from '#lib/harness.svelte.js';
	import { artifactPageDocument, observeArtifactTheme, type ArtifactPageTheme } from '#lib/artifact-page.js';
	import { overlayScroll } from '#lib/scrollbars.js';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import WrapTextIcon from '@lucide/svelte/icons/wrap-text';
	import CodeXmlIcon from '@lucide/svelte/icons/code-xml';
	import BookOpenTextIcon from '@lucide/svelte/icons/book-open-text';
	import type { HarnessClient } from '@kemiri/client';
	import type { Artifact } from '@kemiri/protocol';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { page as route } from '$app/state';
	import { goto } from '$app/navigation';
	import { projectHref } from '#lib/backends.js';
	import { PROJECT_ROOT, withFile } from '#lib/code/file-location.js';
	import { parseCodeHref } from '@kemiri/protocol';
	import { loadCodeViewer } from '#lib/code/load-viewer.js';
	import { fitsCodeView } from '#lib/code/limits.js';
	import type { SourceReview } from '#lib/code/source-review.js';
	import { ARTIFACT_FRAME_SANDBOX, isHtmlArtifact, openArtifactPreview } from '#lib/artifact-preview.js';
	import { formatBytes, isMarkdownArtifact, MEDIA_RETRY_LIMIT } from '#lib/artifacts.js';
	import { useArtifactSource } from '#lib/artifacts.svelte.js';
	import { ArtifactReadError, artifactReadProblem, artifactTextReadLimit, readArtifactText } from '#lib/artifact-text.js';

	/**
	 * A text artifact (a log, a report) read in place: its first `TEXT_PREVIEW_BYTES`, monospace, wrapped or not. A
	 * Markdown one is rendered, with its source a toggle away. An HTML one is the page itself, in a sandboxed frame (see
	 * `lib/artifact-preview.ts`), with its source a toggle away and Copy always copying the source. A token the backend
	 * refuses is renewed and read again. `roomy` is the full viewer's, where the dialog scrolls the page itself: the text
	 * then grows to its own length and the page fills the room the dialog has. An HTML artifact also offers a new tab
	 * with the same sandboxed page.
	 */
	let {
		artifact,
		client,
		compact = false,
		roomy = false,
		fullSpace = false,
		menuActions,
		reviewSourceThreadId,
		onclose
	}: { artifact: Artifact; client: HarnessClient; compact?: boolean; roomy?: boolean; fullSpace?: boolean; menuActions?: Snippet; reviewSourceThreadId?: string; onclose?: () => void } = $props();

	let content = $state<string | undefined>(undefined);
	let artifactTheme = $state<ArtifactPageTheme>({ mode: 'light', tokens: {} });
	const project = $derived(harness.backends.find((backend) => backend.client === client)?.projects.find((project) => project.id === artifact.projectId));
	// A restored preview must not briefly allow connections before its project's privacy setting arrives.
	const blockRequests = $derived(project === undefined || project.blockArtifactRequests === true);
	const pageDocument = $derived(content === undefined ? '' : artifactPageDocument(content, artifactTheme, blockRequests, fullSpace, roomy));
	onMount(() => {
		const stopTheme = observeArtifactTheme(theme => { artifactTheme = theme; });
		// Keyboard events inside an opaque-origin frame cannot bubble to the dialog.
		const closeFromFrame = (event: MessageEvent) => {
			if (!frame || event.source !== frame.contentWindow || event.origin !== 'null') return;
			if (fullSpace && event.data === 'kemiri:close-artifact' && !review?.cancelTransient()) onclose?.();
			if (event.data?.kind !== 'kemiri:open-code' || !userActivationActive(navigator)) return;
			const reference = typeof event.data.href === 'string' && event.data.href.length <= 15000 ? parseCodeHref(event.data.href) : undefined;
			const backend = harness.backends.find(backend => backend.client === client);
			if (!reference || !backend?.features?.includes('project-files') || !project) {
				tabProblem = 'This code link is invalid or project files are unavailable.';
				return;
			}
			// The owning project is taken from the artifact, never from the frame message.
			const target = new URL(projectHref(backend.id, artifact.projectId), location.href);
			onclose?.();
			void goto(withFile(target, { root: PROJECT_ROOT, ...reference }), { reset: false, persistState: true });
		};
		window.addEventListener('message', closeFromFrame);
		return () => {
			stopTheme();
			window.removeEventListener('message', closeFromFrame);
		};
	});
	let problem = $state<string | undefined>(undefined);
	let truncated = $state(false);
	let wrap = $state(true);
	let showSource = $state(false);
	let view = $state<'page' | 'source' | undefined>(htmlView);
	const markdown = $derived(isMarkdownArtifact(artifact));
	const html = $derived(isHtmlArtifact(artifact));
	const readLimit = $derived(artifactTextReadLimit(html));
	const rendered = $derived(markdown && !showSource);
	/**
	 * Whether an HTML artifact shows its source. The reader's own choice wins; otherwise a page cut short by the preview
	 * limit opens as source, because half a document renders as something the worker never wrote.
	 */
	const htmlSource = $derived(view !== undefined ? view === 'source' : truncated);
	const page = $derived(html && !htmlSource);
	/** The two ways an HTML artifact is read, in the header's segmented control. */
	const VIEWS = [
		{ key: 'page', label: 'Page' },
		{ key: 'source', label: 'Source' }
	] as const;
	let failures = 0;
	let attempt = $state(0);
	let tabProblem = $state('');
	let frame = $state<HTMLIFrameElement>();
	let layout = $state<HTMLDivElement>();
	let readingSurface = $state<HTMLDivElement>();
	let readingBody = $state<HTMLElement>();
	let review = $state<ArtifactReview>();
	let sourceReview = $state.raw<SourceReview>();
	const backendId = $derived(harness.backends.find(backend => backend.client === client)?.id);
	const fitsViewer = $derived(content !== undefined && fitsCodeView(content));
	const codeReview = $derived(!!(roomy && backendId && fitsViewer && !rendered && !page));
	let menuOpen = $state(false);
	let copyStatus = $state('');
	async function copySource(): Promise<void> {
		copyStatus = content !== undefined && await copyText(content) ? 'Source copied.' : 'Could not copy the source.';
	}

	const source = useArtifactSource(() => ({ client, projectId: artifact.projectId, artifactId: artifact.id }));
	const url = $derived(source.current?.url);

	$effect(() => {
		artifact.id;
		content = undefined;
		problem = undefined;
		truncated = false;
		tabProblem = '';
	});

	$effect(() => {
		attempt;
		if (url === undefined) return;
		const controller = new AbortController();
		void read(url, controller.signal);
		return () => controller.abort();
	});

	async function read(from: string, signal: AbortSignal): Promise<void> {
		try {
			const preview = await readArtifactText(from, artifact.size, signal, fetch, readLimit);
			if (signal.aborted) return;
			truncated = preview.truncated;
			content = preview.content;
			problem = undefined;
			failures = 0;
		} catch (error) {
			if (signal.aborted) return;
			if (error instanceof ArtifactReadError && [401, 403, 410].includes(error.status) && failures < MEDIA_RETRY_LIMIT) {
				failures += 1;
				const recovered = await source.current?.recover();
				if (signal.aborted) return;
				const renewed = source.current?.url;
				if (recovered && renewed) {
					// A URL minted in the same second can be identical; retry explicitly.
					await read(renewed, signal);
					return;
				}
			}
			problem = artifactReadProblem(error);
		}
	}

	function retry(): void {
		failures = 0;
		problem = undefined;
		if (url === undefined) void source.current?.recover();
		attempt += 1;
	}

	function setView(next: 'page' | 'source'): void {
		view = next;
		htmlView = next;
	}

	/** The HTML page in a tab of its own, sandboxed away from this app's origin (see `lib/artifact-preview.ts`). */
	function openTab(): void {
		if (content === undefined) return;
		tabProblem = openArtifactPreview(content, artifact.name, { theme: artifactTheme, blockRequests }) ? '' : 'The browser blocked the new tab. Allow pop-ups for this site and try again.';
	}
</script>

<div bind:this={layout} class:review-layout={roomy} class:code-review={codeReview}>
<div class={fullSpace ? 'html-viewport' : 'overflow-hidden rounded-2xl border border-(--chat-border) bg-(--chat-bg)/60'} data-artifact-text>
	{#if fullSpace}
		<div class="html-actions">
			<DropdownMenu.Root bind:open={menuOpen}>
				<DropdownMenu.Trigger class="html-actions-trigger" aria-label="Artifact actions" title="Artifact actions" data-artifact-actions><EllipsisVerticalIcon class="size-5" /></DropdownMenu.Trigger>
				<DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={6} class="html-actions-menu" data-artifact-actions-menu>
					<DropdownMenu.Item disabled={content === undefined} onSelect={() => setView(page ? 'source' : 'page')}>{page ? 'Show HTML source' : 'Show page'}</DropdownMenu.Item>
					{#if !page && !fitsViewer}<DropdownMenu.Item onSelect={() => wrap = !wrap}>{wrap ? 'Do not wrap lines' : 'Wrap lines'}</DropdownMenu.Item>{/if}
					<DropdownMenu.Item disabled={content === undefined || !page} onSelect={() => frame?.contentWindow?.postMessage('kemiri:print-artifact', '*')}>Print</DropdownMenu.Item>
					<DropdownMenu.Item disabled={content === undefined} onSelect={openTab}>Open in a new tab</DropdownMenu.Item>
					<DropdownMenu.Item disabled={content === undefined} onSelect={() => void copySource()}>Copy HTML source</DropdownMenu.Item>
					{@render menuActions?.()}
				</DropdownMenu.Content></DropdownMenu.Portal>
			</DropdownMenu.Root>
		</div>
		<p class="sr-only" role="status">{copyStatus}</p>
	{:else}
	<div class="flex items-center gap-1 border-b border-(--chat-border) px-2.5 py-1 text-xs text-(--chat-fg-subtle)">
		<span class="min-w-0 flex-1 truncate font-mono">{artifact.name}</span>
		{#if markdown}
			<button
				type="button"
				class="grid size-7 place-items-center rounded-md hover:bg-(--chat-surface-2) aria-pressed:text-(--accent-2)"
				aria-pressed={showSource}
				onclick={() => (showSource = !showSource)}
				title={showSource ? 'Show it rendered' : 'Show the Markdown source'}
				aria-label="Show the Markdown source"
			>
				{#if showSource}<BookOpenTextIcon class="size-3.5" />{:else}<CodeXmlIcon class="size-3.5" />{/if}
			</button>
		{/if}
		{#if html}
			<div class="flex shrink-0 items-center rounded-md bg-(--chat-surface-2)/70 p-0.5" role="group" aria-label="Show the page or its source" data-artifact-html-view>
				{#each VIEWS as option (option.key)}
					<button
						type="button"
						class="rounded px-1.5 py-0.5 font-medium aria-pressed:bg-(--chat-bg) aria-pressed:text-(--accent-2) hover:text-(--chat-fg)"
						aria-pressed={(option.key === 'page') === page}
						onclick={() => setView(option.key)}
						title={option.key === 'page' ? 'Show the page as it renders' : 'Show the HTML source'}
						data-artifact-view={option.key}
					>{option.label}</button>
				{/each}
			</div>
		{/if}
		{#if !rendered && !page && !fitsViewer}
			<button
				type="button"
				class="grid size-7 place-items-center rounded-md hover:bg-(--chat-surface-2) aria-pressed:text-(--accent-2)"
				aria-pressed={wrap}
				onclick={() => (wrap = !wrap)}
				title={wrap ? 'Do not wrap lines' : 'Wrap lines'}
				aria-label="Wrap lines"
			>
				<WrapTextIcon class="size-3.5" />
			</button>
		{/if}
		{#if html && content !== undefined}
			<Button variant="ghost" size="icon-sm" onclick={openTab} title="Open in a new tab" aria-label="Open in a new tab" data-artifact-new-tab>
				<ExternalLinkIcon />
			</Button>
		{/if}
		{#if content !== undefined && (rendered || page || !fitsViewer)}
			<CopyButton text={content} label="Copy the text" />
		{/if}
	</div>
	{/if}
	{#if tabProblem}<p class="border-b border-(--chat-border) px-3 py-1.5 text-xs text-(--chat-danger)" role="alert">{tabProblem}</p>{/if}
	{#if content !== undefined}
		{#if page}
			<div class:html-document={fullSpace} class="relative">
				<iframe
					bind:this={frame}
					title={artifact.name}
					sandbox={ARTIFACT_FRAME_SANDBOX}
					referrerpolicy="no-referrer"
					srcdoc={pageDocument}
					class="page-frame block w-full border-0 bg-white"
					class:compact
					class:roomy
					class:fullSpace
					data-artifact-page
				></iframe>
			</div>
		{:else if rendered}
			<div bind:this={readingSurface} class="relative reading-document">
			<div bind:this={readingBody} use:overlayScroll={'parent'} class="text-body rendered overflow-auto px-4 py-3" class:compact class:roomy data-artifact-markdown>
				<Markdown source={content} />
			</div>
			</div>
		{:else}
			<div bind:this={readingSurface} class:html-source={fullSpace} class="relative reading-document">
			{#if codeReview && backendId}
				{#await import('#lib/code/ReviewedSource.svelte')}
					<p class="p-3 text-xs" role="status">Opening Source review…</p>
				{:then { default: ReviewedSource }}
					{#key `${artifact.id}:${artifact.version ?? 1}`}
						<ReviewedSource text={content} path={artifact.name} languageHint={html ? 'html' : markdown ? 'markdown' : undefined} {backendId} projectId={artifact.projectId} artifactId={artifact.id} version={artifact.version ?? 1} {client} threadId={reviewSourceThreadId ?? route.params.threadId} taskId={artifact.taskId ?? undefined} {onclose} />
					{/key}
				{:catch}
					<pre class="p-3 text-xs whitespace-pre-wrap">{content}</pre>
				{/await}
			{:else if fitsViewer}
				{#await loadCodeViewer()}
					<p class="p-3 text-xs" role="status">Opening source…</p>
				{:then { default: CodeViewer }}
					<CodeViewer text={content} path={artifact.name} languageHint={html ? 'html' : markdown ? 'markdown' : undefined} {compact} {roomy} bind:review={sourceReview} oncomment={roomy ? () => review?.commentOnSource() : undefined} ongeometry={() => review?.refreshGeometry()} />
				{:catch}
					<p class="px-3 py-2 text-xs" role="status">Could not open the source viewer. Showing plain text.</p>
			<pre bind:this={readingBody} use:overlayScroll={'parent'} class="text-body m-0 overflow-auto px-3 py-2.5 font-mono text-[0.78rem] leading-relaxed" class:wrap class:compact class:roomy>{content}</pre>
				{/await}
			{:else}
				<p class="px-3 py-2 text-xs" role="status">Source exceeds the viewer limits. Showing plain text.</p>
			<pre bind:this={readingBody} use:overlayScroll={'parent'} class="text-body m-0 overflow-auto px-3 py-2.5 font-mono text-[0.78rem] leading-relaxed" class:wrap class:compact class:roomy>{content}</pre>
			{/if}
			</div>
		{/if}
		{#if truncated}
			<p class="border-t border-(--chat-border) px-3 py-1.5 text-xs text-(--chat-fg-subtle)" data-artifact-truncated>
				The first {formatBytes(readLimit)}{artifact.size > 0 ? ` of ${formatBytes(artifact.size)}` : ''};
				{#if html}{page ? 'the page is drawn from that part only' : 'a page cannot be shown whole, so this is its source'}; {/if}download it for the rest.
			</p>
		{/if}
	{:else if problem || source.current?.error}
		<div class="px-3 py-3 text-xs" role="alert">
			<p class="text-(--chat-danger)">{problem ?? source.current?.error}</p>
			<button type="button" class="mt-2 min-h-9 rounded-md border border-(--chat-border) px-3 font-medium text-(--chat-fg) hover:bg-(--chat-surface-2)" onclick={retry}>Retry</button>
		</div>
	{:else}
		<p class="px-3 py-3 text-xs text-(--chat-fg-subtle)">Reading…</p>
	{/if}
</div>
{#if roomy && !codeReview}{#key `${artifact.id}:${artifact.version ?? 1}`}<ArtifactReview bind:this={review} {artifact} {client} {layout} surface={page ? frame : readingSurface} textRoot={page ? undefined : readingBody} sourceReview={!page && !rendered ? sourceReview : undefined} anchorKind={page ? 'p' : rendered ? 'm' : 's'} {frame} {reviewSourceThreadId} {onclose} />{/key}{/if}
</div>

<style>
	.review-layout { container:artifact-review / inline-size; position:relative; display:flex; flex:1; min-height:0; min-width:0; }
	.review-layout > :first-child { flex:1; min-width:0; min-height:0; display:flex; flex-direction:column; padding-bottom:65px; }
	.review-layout.code-review > :first-child { padding-bottom: 0; }
	.review-layout .reading-document { flex:1; min-height:0; overflow:auto; }
	.review-layout .html-document { padding-bottom:64px; }
	.review-layout .html-viewport { padding-bottom:0; }
	.html-viewport { position:relative; display:flex; flex:1; min-height:0; flex-direction:column; background:var(--chat-bg); }
	.html-source { flex:1; min-height:0; overflow:auto; padding-top:50px; }
	.html-document { flex:1; min-height:0; }
	.html-document .page-frame.fullSpace { height:100%; }
	.html-actions { position:absolute; top:max(10px, env(safe-area-inset-top)); right:max(10px, env(safe-area-inset-right)); z-index:10; }
	:global(.html-actions-trigger) { display:grid; place-items:center; width:40px; height:40px; cursor:pointer; border:0; border-radius:999px; color:var(--chat-fg); background:var(--chat-surface); box-shadow:0 1px 8px #0003; opacity:.88; }
	:global(.html-actions-trigger:hover), :global(.html-actions-trigger:focus-visible) { opacity:1; outline:2px solid var(--accent-2); outline-offset:2px; }
	:global(.html-actions-menu) { z-index:100; min-width:220px; max-width:calc(100vw - 24px); max-height:calc(100dvh - 70px); overflow-y:auto; padding:6px; border:1px solid var(--chat-border); border-radius:12px; background:var(--chat-surface); color:var(--chat-fg); box-shadow:0 8px 32px #0003; font-size:14px; }
	:global(.html-actions-menu [role=menuitem]) { padding:9px 12px; border-radius:6px; cursor:pointer; outline:none; }
	:global(.html-actions-menu [data-highlighted]) { background:var(--chat-surface-2); }
	:global(.html-actions-menu [data-disabled]) { opacity:.4; cursor:default; }

	.text-body {
		max-height: min(60dvh, 36rem);
		white-space: pre;
		tab-size: 4;
		color: var(--chat-fg);
	}
	.text-body.compact {
		max-height: 16rem;
	}
	/* The full viewer's dialog scrolls the page; the text itself must not become a second scroll area. */
	.text-body.roomy {
		max-height: none;
		overflow: visible;
		overscroll-behavior: auto;
	}
	.text-body.rendered {
		white-space: normal;
		overflow-x: hidden;
	}
	.text-body.wrap {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	/*
	 * The rendered page. It is its own document, so no `roomy` height rule of the text body applies: the frame takes the
	 * room the dialog has above its title and note (the roomy HTML dialog is at most `min(90dvh, 64rem)` tall), and in
	 * the chat or a list it keeps the text body's frame.
	 */
	.page-frame {
		height: min(60dvh, 36rem);
	}
	.page-frame.compact {
		height: 16rem;
	}
	.page-frame.roomy {
		height: clamp(16rem, calc(90dvh - 14rem), 46rem);
	}
</style>
