<script lang="ts">
	import { useCodeChips, codeRangeChip, hiddenCodePath } from "#lib/code/code-chips.js";
	import { codeLineDocument } from "#lib/code/code-review.js";
	import { MediaQuery } from 'svelte/reactivity';
	import type { CodeViewAction } from '#lib/code/phone-code-actions.js';
	import { untrack } from 'svelte';
	import { useCodeResume, initialResume, resumeScroll } from '#lib/code/code-resume-context.js';
	import { goto } from '$app/navigation';
	import type { HarnessClient } from '@kemiri/client';
	import type { FileLocation } from '#lib/code/file-location.js';
	import { codeRootKey } from '#lib/code/file-location.js';
	import { CodeReviewSession } from '#lib/code/code-review-session.svelte.js';
	import { projectHref, threadHref } from '#lib/backends.js';
	import { loadCodeViewer } from '#lib/code/load-viewer.js';
	import { fitsCodeView } from '#lib/code/limits.js';
	import Markdown from '../markdown/Markdown.svelte';
	import CodeReviewTray from '../review/CodeReviewTray.svelte';
	import type { CodeReviewSource } from '#lib/code/code-review.js';
	let { changedLines = [], file, hash, text, backendId, projectId, taskId, threadId, client, markdown, sensitive = false, onquote, oncopylink, onclose, phoneActions = $bindable([]) }: {
		phoneActions?: CodeViewAction[]; changedLines?: number[]; file: FileLocation; hash: string; text: string; backendId: string; projectId: string; taskId?: string; threadId?: string;
		client: HarnessClient; markdown: boolean; sensitive?: boolean; onquote?: (quote: string) => void; oncopylink: (line: number, endLine: number) => void; onclose: () => void;
	} = $props();
	const chips = useCodeChips();
 function ask(start: number, end: number) {
  if ((sensitive || hiddenCodePath(file.path)) && !window.confirm('Attach selected lines from this hidden file to the chat?')) return;
  chips?.ask([codeRangeChip(codeLineDocument(text), file.path, file.root, 'file', start, end, hash)]);
 }
 const lineCount = $derived(text.split(/\r\n|\r|\n/).length);
	const rangeOutsideFile = $derived(file.line !== undefined && (file.endLine ?? file.line) > lineCount);
	const phone = new MediaQuery('(max-width: 640px)');
	let editorActions = $state<CodeViewAction[]>([]);
	const resume = useCodeResume();
	const previewSlot = untrack(()=>`markdown:${codeRootKey(file.root)}:${file.path}`);
	const scrollPreview = resumeScroll(resume,`${previewSlot}:scroll`);
	let sourceShown = $state(initialResume(resume,previewSlot,untrack(() => !markdown || !!file.line)));
	$effect(() => { if (file.line) sourceShown = true; });
	$effect(() => { if(markdown) resume?.set(previewSlot,sourceShown); });
	const source = $derived<CodeReviewSource>({ kind: 'file', root: codeRootKey(file.root), path: file.path, hash });
	const review = untrack(() => new CodeReviewSession(source, backendId, projectId, client, taskId, threadId));
	const lineReview = $derived({ session: review, source, path: file.path });
	$effect(() => review.persist());
	$effect(() => { if (review.editor) untrack(() => resume?.keepActive()); });
	async function draft() {
		await goto(review.recipient ? threadHref(backendId, projectId, review.recipient) : projectHref(backendId, projectId), { reset: false });
	}

	$effect(() => {
		phoneActions = [
			...(markdown ? [{ label: sourceShown ? 'Show preview' : 'Show source', run: () => sourceShown = !sourceShown }] : []),
			...(sourceShown && fitsCodeView(text) ? editorActions : []),
			{ label: 'Review comments', run: () => review.openTray() },
		];
		return () => { phoneActions = []; };
	});
</script>
<div class="checkout-text">
	{#if rangeOutsideFile}<p class="px-4 py-2 text-xs" role="alert">Linked lines {file.line}{file.endLine === undefined ? '' : `–${file.endLine}`} extend past the end of this file ({lineCount} lines).</p>{/if}
	{#if markdown && !phone.current}
		<div class="source-switch" role="group" aria-label="Markdown preview mode">
			<button aria-pressed={!sourceShown} onclick={() => sourceShown = false}>Rendered</button>
			<button aria-pressed={sourceShown} onclick={() => sourceShown = true}>Source</button>
		</div>
	{/if}
	{#if markdown && !sourceShown}
		<div class="rendered" use:scrollPreview><Markdown source={text} /></div>
	{:else if fitsCodeView(text)}
		<div class="source-and-review">
			<div class="source-editor">
				{#await loadCodeViewer() then {default: CodeViewer}}
					<CodeViewer phoneHeader bind:phoneActions={editorActions} {changedLines} {text} path={file.path} roomy {lineReview} line={file.line} endLine={file.endLine} {oncopylink} onask={chips?.enabled() ? ask : undefined} onquote={!chips?.enabled() && onquote ? onquote : undefined} />
				{:catch}<p class="m-5" role="alert">Could not load the source viewer.</p>{/await}
			</div>
			
		</div>
	{:else}
		<p class="px-4 py-2 text-xs" role="status">This file exceeds the interactive editor limit. Showing plain text.{#if file.line} The linked lines cannot be highlighted here.{/if}</p>
		<pre class="overflow-auto p-4 text-xs whitespace-pre-wrap break-all">{text}</pre>
	{/if}
	<CodeReviewTray inCodeDock compactPhone session={review} ondraft={() => void draft()} />
</div>
<style>
	.checkout-text, .source-and-review { display:flex; flex:1; min-height:0; min-width:0; }
	.checkout-text { flex-direction:column; }
	.source-editor { flex:1; min-width:0; }
	.source-switch { display:flex; align-items:center; padding:4px 10px; gap:4px; border-bottom:1px solid var(--chat-border); }
	.source-switch button { min-height:32px; padding:3px 9px; border:1px solid var(--chat-border); border-radius:6px; font-size:12px; }
	.source-switch [aria-pressed='true'] { background:var(--chat-surface-2); font-weight:700; }
	.rendered { min-height:0; overflow:auto; padding:16px clamp(12px, 4vw, 48px); }
	@media(max-width:640px) { .source-switch button { min-height:44px; } .source-editor { min-height:0; } .rendered { flex:1; } }
</style>
