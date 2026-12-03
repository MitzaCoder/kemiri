<script lang="ts">
	import { Compartment, EditorState } from '@codemirror/state';
	import { Decoration, EditorView } from '@codemirror/view';
	import { openSearchPanel } from '@codemirror/search';
	import { copyText } from '#lib/clipboard.js';
	import type { CodeViewAction } from './phone-code-actions.js';
	import { untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { commentOnVisibleCode, drawLineReview, lineReviewExtensions, reviewLineNumbers, type LineReviewTarget } from './line-review-editor.js';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { codeLanguageForPath } from './languages.js';
	import { loadCodeLanguage } from './language-extensions.js';
	import { readonlyCodeExtensions } from './readonly-editor.js';
	import { sourceOffsets, sourceSelection, type SourceReview } from './source-review.js';

	let { changedLines = [], text, path, languageHint, compact = false, roomy = false, review = $bindable(), oncomment, ongeometry, lineReview, line, onquote, oncopylink, phoneHeader = false, phoneActions = $bindable([]) }: {
		phoneHeader?: boolean; phoneActions?: CodeViewAction[]; changedLines?: number[]; text: string; path: string; languageHint?: string; compact?: boolean; roomy?: boolean; review?: SourceReview;
		oncomment?: () => void; ongeometry?: () => void; lineReview?: LineReviewTarget; line?: number; onquote?: (quote: string) => void; oncopylink?: (line: number) => void;
	} = $props();
	const phone = new MediaQuery('(max-width: 640px)');
	let host = $state<HTMLDivElement>();
	let editor = $state.raw<EditorView>();
	let wrap = $state(true);
	let hasSelection = $state(false);
	const wrapExtension = new Compartment();
	const languageExtension = new Compartment();
	const changedExtension = new Compartment();
	function selectedLines(view: EditorView) {
		const {from, to} = view.state.selection.main;
		const first = view.state.doc.lineAt(from), last = view.state.doc.lineAt(to > from ? to - 1 : to);
		return { line: first.number, text: view.state.doc.sliceString(first.from, last.to) };
	}
	$effect(() => {
		const view = editor, reveal = line;
		if (!view || !reveal) return;
		const position = view.state.doc.line(Math.min(reveal, view.state.doc.lines)).from;
		view.dispatch({ selection: { anchor: position }, effects: EditorView.scrollIntoView(position, { y: 'center' }) });
	});
	const language = $derived(languageHint ?? codeLanguageForPath(path));

	$effect(() => {
		const parent = host;
		const source = text;
		const label = `${path} source`;
		const target = lineReview;
		if (!parent) return;
		const offsets = sourceOffsets(source);
		let lastSelection: { from: number; to: number } | undefined;
		const view = new EditorView({ parent, state: EditorState.create({ doc: source, extensions: readonlyCodeExtensions(label, languageExtension.of([]), [
			changedExtension.of([]),
			...(target ? [lineReviewExtensions(target, 'file')] : []),
			wrapExtension.of(untrack(() => wrap) ? EditorView.lineWrapping : []),
			EditorView.updateListener.of(update => {
				if (update.selectionSet) hasSelection = !update.state.selection.main.empty;
				if (update.geometryChanged || update.viewportChanged) ongeometry?.();
			}),
		], target ? reviewLineNumbers(target, 'file') : undefined) }) });
		const position = (anchor: string) => {
			if (!/^s:\d{1,9}$/.test(anchor)) return;
			const offset = Number(anchor.slice(2));
			if (offset < source.length) return offsets.normalizedOffset(offset);
		};
		editor = view;
		if (target) untrack(() => target.session.reconcile(target.source, target.path, 'file', view.state.doc));
		hasSelection = false;
		review = {
			selection() {
				const { from, to } = view.state.selection.main;
				lastSelection = { from, to };
				return sourceSelection(view.state.doc, from, to, offsets.originalOffset);
			},
			rect(anchor) {
				const at = anchor ? position(anchor) : lastSelection?.from;
				if (at === undefined || !view.visibleRanges.some(range => at >= range.from && at <= range.to)) return;
				const coords = view.coordsAtPos(at);
				if (!coords) return;
				const bounds = parent.getBoundingClientRect();
				return { x: bounds.left, y: coords.top, width: bounds.width, height: coords.bottom - coords.top };
			},
			reveal(anchor) {
				const at = position(anchor);
				if (at !== undefined) view.dispatch({ effects: EditorView.scrollIntoView(at, { y: 'center' }) });
			},
			clearSelection() {
				lastSelection = undefined;
				view.dispatch({ selection: { anchor: view.state.selection.main.head } });
			},
		};
		return () => { view.destroy(); editor = undefined; review = undefined; };
	});
	$effect(() => {
		const view = editor;
		const requested = language;
		if (!view) return;
		let disposed = false;
		void loadCodeLanguage(requested).then(extension => {
			if (!disposed) view.dispatch({ effects: languageExtension.reconfigure(extension) });
		});
		return () => { disposed = true; };
	});
		$effect(() => {
		const target = lineReview, view = editor, isPhone = phone.current;
		if (!target || !view) return;
		target.session.comments; target.session.sentComments; target.session.editor?.id; target.session.editor?.anchor; target.session.editor?.outdated;
		untrack(() => drawLineReview(view, target, 'file', isPhone));
	});
	$effect(() => {
		const view = editor, lines = changedLines;
		if (!view) return;
		const ranges = lines.filter(line => line > 0 && line <= view.state.doc.lines).map(line => Decoration.line({ class: 'changed-here-line' }).range(view.state.doc.line(line).from));
		view.dispatch({ effects: changedExtension.reconfigure(EditorView.decorations.of(Decoration.set(ranges, true))) });
	});
	$effect(() => { editor?.dispatch({ effects: wrapExtension.reconfigure(wrap ? EditorView.lineWrapping : []) }); });

	$effect(() => {
		if (!phoneHeader) return;
		phoneActions = [
			{ label: 'Wrap lines', pressed: wrap, run: () => wrap = !wrap },
			{ label: 'Find', disabled: !editor, run: () => { if (editor) openSearchPanel(editor); } },
			...(lineReview ? [{ label: 'Comment', shortcut: 'Alt+C', run: () => { if (editor && lineReview) commentOnVisibleCode(editor, lineReview, 'file'); } }] : []),
			...(hasSelection && onquote ? [{ label: 'Quote in chat', run: () => { if (editor) onquote?.(selectedLines(editor).text); } }] : []),
			...(hasSelection && oncopylink ? [{ label: 'Copy link', run: () => { if (editor) oncopylink?.(selectedLines(editor).line); } }] : []),
			{ label: 'Copy source', run: () => { void copyText(text); } },
		];
		return () => { phoneActions = []; };
	});
</script>

<div class="code-viewer" class:compact class:roomy>
	{#if !phoneHeader || !phone.current}<div class="code-toolbar" role="group" aria-label="Source controls">
		<span class="mr-auto text-xs text-(--chat-fg-muted)">{language} · Read-only</span>
		<Button size="sm" variant="ghost" onclick={() => editor && openSearchPanel(editor)}>Find</Button>
		<Button size="sm" variant="ghost" aria-pressed={wrap} onclick={() => wrap = !wrap}>Wrap</Button>
		{#if lineReview}<Button size="sm" variant="ghost" aria-keyshortcuts="Alt+C" onclick={() => editor && lineReview && commentOnVisibleCode(editor, lineReview, 'file')}>Comment</Button>{:else if oncomment}<Button size="sm" variant="ghost" disabled={!hasSelection} onclick={oncomment} title="Select text to comment">Comment<span class="sr-only"> on selection</span></Button>{/if}
		{#if hasSelection && onquote}<Button size="sm" variant="ghost" onclick={() => editor && onquote?.(selectedLines(editor).text)}>Quote in chat</Button>{/if}
		{#if hasSelection && oncopylink}<Button size="sm" variant="ghost" onclick={() => editor && oncopylink?.(selectedLines(editor).line)}>Copy link</Button>{/if}
		<CopyButton {text} label="Copy source" />
	</div>{/if}
	<div class="code-document" bind:this={host}></div>
</div>

<style>
	:global(.cm-line.changed-here-line) { box-shadow:inset 3px 0 var(--chat-warning); }
	.code-viewer { display: flex; flex-direction: column; height: min(60dvh, 36rem); min-width: 0; }
	.code-viewer.compact { height: 16rem; }
	.code-viewer.roomy { height: 100%; min-height: 0; }
	.code-toolbar { display: flex; flex-wrap: wrap; align-items: center; padding: 2px 8px; gap: 2px; border-bottom: 1px solid var(--chat-border); background: var(--chat-surface); }
	.code-document { flex: 1; min-width: 0; min-height: 0; }
	@media (pointer: coarse) { .code-toolbar :global(button) { min-height: 44px; } }
</style>
