<script lang="ts">
	import { Compartment, EditorState, Text } from '@codemirror/state';
	import type { CodeViewAction } from './phone-code-actions.js';
	import { openSearchPanel } from '@codemirror/search';
	import { untrack } from 'svelte';
	import { useCodeResume, initialResume } from './code-resume-context.js';
	import { resumeEditor } from './code-resume-editor.js';
	import { citationHref } from './code-citation.js';
	import { codeSelectionMenu } from './code-selection-menu.js';
	import { commentOnCode, commentOnVisibleCode, drawLineReview, lineReviewExtensions, reviewLineNumbers, type LineReviewTarget } from './line-review-editor.js';
	import type { CodeSide } from './code-review.js';
	import { BlockType, Decoration, EditorView, ViewPlugin, keymap } from '@codemirror/view';
	import { getChunks, goToNextChunk, goToPreviousChunk, MergeView, unifiedMergeView } from '@codemirror/merge';
	import { MediaQuery } from 'svelte/reactivity';
	import { Button } from '#lib/components/ui/button/index.js';
	import { codeLanguageForPath } from './languages.js';
	import { loadCodeLanguage } from './language-extensions.js';
	import { readonlyCodeExtensions } from './readonly-editor.js';
	import type { PullReviewThreadPlacement, PullDraftAnchor, PullDraftItem, PullAgentNote } from '@kemiri/protocol';
	import { drawPullThreads, drawExplainPills, drawPickedLine, pullPhoneExtensions, pullThreadExtensions, tappedLine } from './pull-thread-editor.js';
	import { page } from '$app/state';
 import { copyText } from '#lib/clipboard.js';
 import { parseCodeLines, type CodeContextAnchor } from '@kemiri/protocol';
 import { useCodeChips, codeRangeChip, hiddenCodePath } from './code-chips.js';
 import { comparisonState, type ComparisonText } from './artifact-comparison.js';

	let { before, after, path, beforeLabel, afterLabel, layout, lineReview, pullThreads, pullDrafts, pullAgentNotes, onAgentNote, onPullAnchor, onPullReply, onPullComment, pullCommentDisabled = false, onExplain, explainPills = false, pickedLine, onPickLine, chipSource, sensitive = false, phoneHeader = false, phoneActions = $bindable([]) }: {
		explainPills?: boolean; pickedLine?: number; onPickLine?: (line: number) => void;
		chipSource?: CodeContextAnchor['source']; sensitive?: boolean; phoneHeader?: boolean; phoneActions?: CodeViewAction[]; before: ComparisonText; after: ComparisonText; path: string; beforeLabel: string; afterLabel: string; layout?: 'unified' | 'split'; lineReview?: LineReviewTarget; pullThreads?: PullReviewThreadPlacement[]; pullDrafts?:PullDraftItem[]; pullAgentNotes?:PullAgentNote[];onAgentNote?:(id:string,action:"accept"|"dismiss")=>void; onPullAnchor?:(anchor:PullDraftAnchor)=>void; onPullReply?:(threadId:string)=>void; onPullComment?:(anchor:PullDraftAnchor)=>void; pullCommentDisabled?:boolean; onExplain?:(question:string)=>void;
	} = $props();
	const wide = new MediaQuery('(min-width: 768px)');
	let preferSplit = $state(false);
	const chips = useCodeChips();
 const linked = $derived(page.url.searchParams.get('diffPath') === path ? parseCodeLines(page.url.searchParams.get('diffLine') ?? '') : undefined);
 const linkedBefore = $derived(page.url.searchParams.get('diffSide') === 'before');
 const split = $derived(!!linked && linkedBefore || (layout !== undefined ? layout === 'split' : wide.current && preferSplit));
 const canAsk = $derived(!!chipSource && chips?.enabled());
 const linkedExtension = new Compartment();
	const comparison = $derived(comparisonState(before, after));
	/** A pull request draft comment on the selected lines, or on the first visible line when nothing is selected. */
	function pullComment(): void {
		const view = editor;
		if (!view || !onPullComment) return;
		const doc = view.state.doc, main = view.state.selection.main;
		let from = main.from, to = main.to;
		if (main.empty) {
			const top = Math.max(0, view.scrollDOM.getBoundingClientRect().top, view.dom.closest('.comparison-content')?.getBoundingClientRect().top ?? 0);
			const block = view.viewportLineBlocks.flatMap(line => Array.isArray(line.type) ? line.type : [line])
				.find(line => line.type === BlockType.Text && line.bottom > top - view.documentTop && view.visibleRanges.some(range => line.from >= range.from && line.from <= range.to));
			from = to = block?.from ?? view.visibleRanges[0]?.from ?? 0;
		}
		const first = doc.lineAt(from), last = doc.lineAt(to);
		onPullComment({ path, side: after.content.length > 0 || !before.content ? 'after' : 'before', startLine: first.number, endLine: last.number, quote: doc.sliceString(first.from, last.to) });
	}

	let host = $state<HTMLDivElement>();
	let editor = $state.raw<EditorView>();
	let beforeEditor = $state.raw<EditorView>();
	const phone = new MediaQuery('(max-width: 640px)');
	const resume = useCodeResume();
	let wrap = $state(initialResume(resume,'wrap',true));
	$effect(()=>{if(phoneHeader) resume?.set('wrap',wrap);});
	const wrapExtension = new Compartment();
	let precise = $state(true);
	let count = $state(0);
	let navigation = $state('');
	let ready = $state(false);
	let failed = $state(false);
	const diffConfig = { scanLimit: 500, timeout: 100 };
	const collapseUnchanged = { margin: 3, minSize: 4 };
	// Merge's built-in collapse widget is clickable but is not keyboard-focusable.
	const accessibleCollapse = ViewPlugin.fromClass(class {
		readonly observer: MutationObserver;
		constructor(view: EditorView) {
			const labelWidgets = () => {
				for (const widget of view.dom.querySelectorAll<HTMLElement>('.cm-collapsedLines:not([role])')) {
					widget.tabIndex = 0;
					widget.setAttribute('role', 'button');
					widget.setAttribute('aria-label', `Show ${widget.textContent}`);
					const show = document.createElement('span');
					show.className = 'cm-showUnchanged';
					show.textContent = ' · Show';
					show.style.pointerEvents = 'none';
					widget.append(show);
					widget.addEventListener('keydown', event => {
						if (event.key !== 'Enter' && event.key !== ' ') return;
						event.preventDefault();
						event.stopPropagation();
						view.focus();
						widget.click();
					});
				}
			};
			this.observer = new MutationObserver(labelWidgets);
			this.observer.observe(view.dom, { childList: true, subtree: true });
			labelWidgets();
		}
		destroy() { this.observer.disconnect(); }
	});

	$effect(() => {
		const parent = host, oldText = before.content, newText = after.content, showSplit = split;
		const oldLabel = beforeLabel, newLabel = afterLabel, language = codeLanguageForPath(path), target = lineReview, threads = pullThreads, drafts=pullDrafts,notes=pullAgentNotes,onNote=onAgentNote;
		const selectionMenu = canAsk && !phone.current && !!target;
        if (!parent) return;
		let disposed = false;
		let destroy: (() => void) | undefined;
		let stopResume: (() => void)[] = []; 
		navigation = '';
		ready = false;
		failed = false;
		void loadCodeLanguage(language).then(extension => {
			if (disposed) return;
			const extensions = (label: string, side: 'before' | 'after') => readonlyCodeExtensions(label, extension, [wrapExtension.of(untrack(() => wrap) ? EditorView.lineWrapping : []), accessibleCollapse, linkedExtension.of([]), EditorView.domEventHandlers({ focus: () => { lastSide = side; } }),
				...(selectionMenu && !target?.disabledSides?.includes(side) ? [codeSelectionMenu({
                    ask: view => askSelection(view, side),
                    comment: view => { if (lineReview) commentOnCode(view, lineReview, side); },
                    copyLink: view => copyLink(view, side),
                })] : []),
                keymap.of([{ key: 'Alt-a', run: view => { if (!canAsk) return false; askSelection(view, side); return true; } }, { key: 'Alt-ArrowDown', run: goToNextChunk }, { key: 'Alt-ArrowUp', run: goToPreviousChunk }]),
				...(threads||drafts||notes ? pullThreadExtensions : []),
				...(explainPills||onPickLine ? [...(threads||drafts||notes ? [] : pullThreadExtensions), ...pullPhoneExtensions] : []),
				...(onPickLine && side === 'after' ? [EditorView.domEventHandlers({ click: (event, view) => { const line = tappedLine(view, event); if (line) onPickLine(line); return false; } })] : []),
				...(target ? [lineReviewExtensions(target, side, !showSplit)] : [])], target ? reviewLineNumbers(target, side) : onPullAnchor ? {domEventHandlers:{click(view,line){const at=view.state.doc.lineAt(line.from);onPullAnchor?.({path,side,startLine:at.number,endLine:at.number,quote:at.text});return true;}}} : undefined);
			if (showSplit) {
				const merge = new MergeView({ parent,
					a: { doc: oldText, extensions: extensions(oldLabel, 'before') }, b: { doc: newText, extensions: extensions(newLabel, 'after') },
					diffConfig, collapseUnchanged: linked || threads?.some(row=>row.line!==null)||drafts?.length||notes?.length ? undefined : collapseUnchanged, gutter: true });
				editor = merge.b;
				beforeEditor = merge.a;
				destroy = () => merge.destroy();
			} else {
				const view = new EditorView({ parent, state: EditorState.create({ doc: newText, extensions: [
					extensions(`${oldLabel} to ${newLabel}, unified changes`, 'after'),
					unifiedMergeView({ original: oldText, diffConfig, collapseUnchanged: linked || threads?.some(row=>row.line!==null)||drafts?.length||notes?.length ? undefined : collapseUnchanged, mergeControls: false, gutter: true }),
				] }) });
				editor = view;
				destroy = () => view.destroy();
			}
			if (phoneHeader) {
				stopResume.push(resumeEditor(resume,path,editor,'after',showSplit ? parent : editor.scrollDOM,target?.sideHashes?.after));
				if (beforeEditor) stopResume.push(resumeEditor(resume,path,beforeEditor,'before',parent,target?.sideHashes?.before));
			}
			const chunks = getChunks(editor.state)?.chunks ?? [];
			if (target) {
				target.session.reconcile(target.source, path, 'before', target.disabledSides?.includes('before') ? undefined : Text.of(oldText.split(/\r\n?|\n/)), target.previousPath, target.sideHashes?.before);
				target.session.reconcile(target.source, path, 'after', target.disabledSides?.includes('after') ? undefined : editor.state.doc, target.previousPath, target.sideHashes?.after);
			}
			if (threads||drafts||notes) { drawPullThreads(editor, threads??[], 'after', !showSplit,onPullReply,drafts,notes,onNote); if (beforeEditor) drawPullThreads(beforeEditor, threads??[], 'before', false,onPullReply,drafts,notes,onNote); }
			count = chunks.length;
			precise = chunks.every(chunk => chunk.precise);
			if (explainPills && !showSplit) drawExplainPills(editor, index => explainHunk(index));
			ready = true;
		}).catch(() => { if (!disposed) failed = true; });
		return () => { disposed = true; stopResume.forEach(stop=>stop()); destroy?.(); editor = undefined; beforeEditor = undefined; };
	});

	$effect(() => {
		const target = lineReview, view = editor, oldView = beforeEditor, isPhone = phone.current, unified = !split;
		if (!target || !view) return;
		target.session.comments; target.session.sentComments; target.session.editor?.id; target.session.editor?.anchor; target.session.editor?.outdated;
		untrack(() => {
			drawLineReview(view, target, 'after', isPhone, unified);
			if (oldView) drawLineReview(oldView, target, 'before', isPhone);
		});
	});

	function goToChange(direction: 'previous' | 'next') {
		const view = editor;
		if (!view) return;
		const go = direction === 'previous' ? goToPreviousChunk : goToNextChunk;
		if (go(view)) {
			navigation = `Change at ${afterLabel}, line ${view.state.doc.lineAt(view.state.selection.main.head).number}.`;
			return;
		}
		navigation = direction === 'previous' ? 'No previous change.' : 'No next change.';
	}

 function explainHunk(index?:number) {
  const view=editor;if(!view||(!onExplain&&!canAsk))return;
  const chunks=getChunks(view.state)?.chunks??[];
  const position=view.state.selection.main.head;
  const chunk=index!==undefined?chunks[index]:chunks.find(row=>position>=row.fromB&&position<=row.toB)??chunks.find(row=>row.fromB>=position)??chunks.at(-1);
  if(!chunk)return;
  const oldDoc=Text.of(before.content.split(/\r\n?|\n/)), newDoc=view.state.doc;
  const range=(doc:Text,start:number,end:number)=>`${doc.lineAt(Math.min(start,doc.length)).number}–${doc.lineAt(Math.min(Math.max(start,end-1),doc.length)).number}`;
  if (canAsk && chipSource) {
   if (!confirmCode()) return;
   const anchors: CodeContextAnchor[] = [];
   for (const [doc, start, end, side] of [[oldDoc,chunk.fromA,chunk.toA,'before'], [newDoc,chunk.fromB,chunk.toB,'after']] as const) {
    if (end <= start) continue;
    anchors.push(codeRangeChip(doc,path,chipSource,side,doc.lineAt(Math.min(start,doc.length)).number,doc.lineAt(Math.min(Math.max(start,end-1),doc.length)).number,lineReview?.sideHashes?.[side]));
   }
   if (anchors.length) chips?.ask(anchors,'Explain this change.');
   return;
  }
  onExplain?.(`Explain the change in ${path}, before lines ${range(oldDoc,chunk.fromA,chunk.toA)}, after lines ${range(newDoc,chunk.fromB,chunk.toB)}.`);
 }

	function confirmCode() { return !sensitive && !hiddenCodePath(path) || window.confirm('Attach selected lines from this hidden file to the chat?'); }
 function selectedRange(view: EditorView) {
  const { from, to } = view.state.selection.main;
  return { start: view.state.doc.lineAt(from).number, end: view.state.doc.lineAt(to > from ? to - 1 : to).number };
 }
 function askSelection(view: EditorView, side: 'before' | 'after') {
  if (!chipSource || !confirmCode()) return;
  const range = selectedRange(view);
  chips?.ask([codeRangeChip(view.state.doc,path,chipSource,side,range.start,range.end,lineReview?.sideHashes?.[side])]);
 }
 let lastSide = $state<'before'|'after'>(initialResume(resume,'tab-set',undefined) && resume?.activeTab()?.side === 'before' ? 'before' : 'after');
 function activeEditor() { return lastSide === 'before' ? beforeEditor ?? editor : editor; }
 function ask() { const view = activeEditor(); if (view) askSelection(view, view === beforeEditor ? 'before' : 'after'); }
 function copyLink(view = activeEditor(), side: 'before' | 'after' = view === beforeEditor ? 'before' : 'after') {
  if (!view) return;
  const range = selectedRange(view); const url = new URL(page.url.href);
  if (chipSource) {
   const reference={path,line:range.start,endLine:range.end};
   void copyText(new URL(citationHref(url,reference,[{path,source:chipSource,side,startLine:range.start,endLine:range.end}],{kind:'project'}),url.href).href);
  } else {
   url.searchParams.set('diffPath', path); url.searchParams.set('diffLine', `${range.start}-${range.end}`); url.searchParams.set('diffSide', side);
   void copyText(url.href);
  }
 }
 $effect(() => {
  const range = linked, view = linkedBefore ? beforeEditor : editor;
  if (!view || !range) return;
  const ranges = [];
  for (let n=range.line; n<=Math.min(range.endLine??range.line,view.state.doc.lines); n++) ranges.push(Decoration.line({class:'linked-code-line'}).range(view.state.doc.line(n).from));
  view.dispatch({effects:linkedExtension.reconfigure(EditorView.decorations.of(Decoration.set(ranges)))});
  if (range.line <= view.state.doc.lines) view.dispatch({effects:EditorView.scrollIntoView(view.state.doc.line(range.line).from,{y:'center'})});
 });
 function comment() {
		const old = beforeEditor?.hasFocus || lineReview?.disabledSides?.includes('after');
		const view = old ? beforeEditor ?? editor : editor;
		if (view && lineReview) commentOnVisibleCode(view, lineReview, old && beforeEditor ? 'before' : 'after');
	}
	$effect(() => {
		const view = editor, line = pickedLine; ready;
		if (view && onPickLine) untrack(() => drawPickedLine(view, line));
	});
	$effect(() => {
		const wrapping = wrap;
		for (const view of [editor, beforeEditor]) view?.dispatch({ effects: wrapExtension.reconfigure(wrapping ? EditorView.lineWrapping : []) });
	});
	$effect(() => {
		if (!phoneHeader) return;
		phoneActions = [
			{ label: 'Wrap lines', pressed: wrap, disabled: !ready, run: () => wrap = !wrap },
			{ label: 'Find', disabled: !ready, run: () => { if (editor) openSearchPanel(editor); } },
			...(lineReview ? [{ label: 'Comment', disabled: !ready, shortcut: 'Alt+C', run: comment }] : []),
			...(canAsk ? [{label:'Ask',shortcut:'Alt+A',disabled:!ready,run:ask},{label:'Copy link',disabled:!ready,run:()=>copyLink()}] : []),
            ...(onExplain || canAsk ? [{label:'Explain hunk',disabled:!ready||count===0,run:()=>explainHunk()}] : []),
			{ label: 'Previous change', disabled: !ready, run: () => goToChange('previous') },
			{ label: 'Next change', disabled: !ready, run: () => goToChange('next') },
		];
		return () => { phoneActions = []; };
	});
</script>

{#snippet plainVersions()}
	<div class="plain-versions">
		{#each [{ ...before, label: beforeLabel }, { ...after, label: afterLabel }] as preview (preview.label)}
			<section class="min-w-0">
				<h3 class="mb-1 text-sm font-medium">{preview.label}{preview.truncated ? ' · preview truncated' : ''}</h3>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex (the scrollable preview needs keyboard focus) -->
				<pre class="max-h-[50dvh] overflow-auto whitespace-pre-wrap break-all rounded border border-(--chat-border) p-3 text-xs" tabindex="0">{preview.content}</pre>
			</section>
		{/each}
	</div>
{/snippet}

{#if comparison === 'too-large' || failed}
	<p class="px-4 py-2 text-sm" role="status">{failed ? 'The comparison could not be drawn.' : 'These versions exceed the comparison limits.'} Showing plain text previews instead.</p>
	{@render plainVersions()}
{:else if comparison === 'same' && !lineReview && !pullThreads?.length}
	<p class="px-4 py-8 text-sm" role="status">{layout ? 'There are no text changes in this file.' : 'There are no text changes between these versions.'}</p>
{:else}
	{#if !phoneHeader || !phone.current}<div class="comparison-controls" role="group" aria-label="Compare controls">
		<span class="mr-auto px-1 text-xs text-(--chat-fg-muted)" role="status">{ready ? `${count} ${count === 1 ? 'change' : 'changes'}${precise ? '' : ' · approximate'}` : 'Calculating changes…'}</span>
		{#if layout === undefined && wide.current}
			<Button size="sm" variant="ghost" aria-pressed={!split} onclick={() => preferSplit = false}>Unified</Button>
			<Button size="sm" variant="ghost" aria-pressed={split} onclick={() => preferSplit = true}>Split</Button>
		{/if}
		<Button size="sm" variant="ghost" aria-pressed={wrap} onclick={()=>wrap=!wrap}>Wrap</Button>
		{#if lineReview}<Button size="sm" variant="ghost" disabled={!ready} title="Comment on selected or first visible lines (Alt+C)" aria-keyshortcuts="Alt+C" onclick={() => {
			const old = beforeEditor?.hasFocus || lineReview?.disabledSides?.includes('after');
			const view = old ? beforeEditor ?? editor : editor;
			if (view && lineReview) commentOnVisibleCode(view, lineReview, old && beforeEditor ? 'before' : 'after');
		}}>Comment</Button>{/if}
		{#if onPullComment}<Button size="sm" variant="ghost" disabled={!ready || pullCommentDisabled} title="Comment on the selected or first visible lines as a private draft" onclick={pullComment}>Comment</Button>{/if}
		{#if canAsk}<Button size="sm" variant="ghost" aria-keyshortcuts="Alt+A" onclick={ask}>Ask</Button><Button size="sm" variant="ghost" onclick={() => copyLink()}>Copy link</Button>{/if}
        {#if onExplain || canAsk}<Button size="sm" variant="outline" disabled={!ready||count===0} onclick={()=>explainHunk()}>Explain hunk</Button>{/if}
		<Button size="sm" variant="ghost" disabled={!ready} onclick={() => goToChange('previous')} aria-label="Previous change" title="Previous change (Alt+↑)">↑ Previous</Button>
		<Button size="sm" variant="ghost" disabled={!ready} onclick={() => goToChange('next')} aria-label="Next change" title="Next change (Alt+↓)">↓ Next</Button>
	</div>{/if}
	{#if phoneHeader && phone.current && ready && !precise}<p class="px-3 py-1 text-xs text-(--chat-warning)" role="status">Approximate changes</p>{/if}
	<p class="sr-only" role="status">{navigation}</p>
	{#if split}<div class="version-headings" aria-hidden="true"><span>{beforeLabel}</span><span>{afterLabel}</span></div>{/if}
	<div class="comparison-content" class:split bind:this={host}></div>
{/if}

<style>
	.comparison-content :global(.linked-code-line) { background: color-mix(in srgb, var(--accent-2) 20%, transparent); }
 .comparison-controls, .version-headings { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; padding: 4px 10px; background: var(--chat-surface); border-bottom: 1px solid var(--chat-border); }
	.version-headings span { flex: 1; padding: 0 8px; color: var(--chat-fg-muted); font-size: 12px; }
	.comparison-content { min-height: 0; flex: 1; }
	.comparison-content.split { overflow: auto; background: var(--code-view-bg, white); }
	:global(.dark) .comparison-content.split { --code-view-bg: var(--chat-bg); }
	.comparison-content.split :global(.cm-mergeView) { overflow: visible; }
	.comparison-content :global(.cm-merge-a .cm-changedLineGutter::after), .comparison-content :global(.cm-deletedLineGutter::after) { content: '−'; color: var(--chat-danger); }
	.comparison-content :global(.cm-merge-b .cm-changedLineGutter::after) { content: '+'; color: var(--chat-success); }
	.comparison-controls :global(button[aria-pressed='true']) { background: var(--chat-surface-2); color: var(--chat-fg); }
	.comparison-content :global(.cm-changeGutter) { width: 1.4ch !important; }
	.comparison-content :global(.cm-changedLineGutter), .comparison-content :global(.cm-deletedLineGutter) { width: 1.4ch; background: none !important; }
	/* The deleted widget uses the same text inset as a normal CodeMirror line. */
	.comparison-content :global(.cm-deletedChunk) { padding-inline: 8px 10px; }
	.comparison-content :global(.cm-showUnchanged) { font-weight: 700; }
	.comparison-content :global(.cm-mergeSpacer) { background: repeating-linear-gradient(135deg, transparent 0 5px, var(--chat-border) 5px 6px); }
	.plain-versions { overflow: auto; display: grid; gap: 8px; padding: 8px 16px 16px; }
	@media (min-width: 768px) { .plain-versions { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
	@media (max-width: 640px), (pointer: coarse) { .comparison-controls :global(button) { min-height: 44px; } }
	/* Folds are 30 px hairline rows on a phone: the count sits between two fading rules. */
	@media (max-width: 640px) {
		.comparison-content :global(.cm-collapsedLines) { display: flex; align-items: center; justify-content: center; gap: 10px; height: 30px; padding: 0 16px; background: none; color: var(--chat-fg-muted); font: 500 11.5px/1 var(--font-sans); }
		.comparison-content :global(.cm-collapsedLines::before), .comparison-content :global(.cm-collapsedLines::after) { content: ''; flex: 1; height: 1px; background: linear-gradient(90deg, transparent, var(--chat-border)); }
		.comparison-content :global(.cm-collapsedLines::after) { background: linear-gradient(270deg, transparent, var(--chat-border)); }
		.comparison-content :global(.cm-showUnchanged) { display: none; }
	}
</style>
