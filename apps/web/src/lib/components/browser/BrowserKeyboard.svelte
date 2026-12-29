<script lang="ts">
	import type { BrowserInputEvent, BrowserPageEvent } from '@kemiri/protocol';
	import { browserShortcut, keyInput, textChunks } from '#lib/browser-input.js';
	import type { Navigate } from '#lib/browser-navigation.js';
	let { page, send, navigate, edit, copy, leave, label, enabled }: {
		page?: BrowserPageEvent; send:(event:BrowserInputEvent, tap?:boolean) => void; navigate:Navigate;
		edit:()=>void; copy:()=>void; leave:()=>void; label:string; enabled:boolean;
	} = $props();
	let input = $state<HTMLInputElement>();
	let composing = false;
	let committed = '';
	const secret = $derived(page?.sensitive || page?.focus === 'password');
	const mode = $derived(page?.focus === 'number' ? 'decimal' : page?.focus === 'none' || page?.focus === 'password' ? 'text' : page?.focus);
	let blurTimer: ReturnType<typeof setTimeout>;
	export function focus(touch = false) {
		if (!enabled) return;
		clearTimeout(blurTimer);
		input?.focus({ preventScroll:true });
		// The gesture has to open the keyboard synchronously. A tap on a non-field
		// may not produce a focus event at all when nothing was focused before.
		if (touch) blurTimer = setTimeout(() => { if (!page || page.focus === 'none') input?.blur(); }, 350);
	}
	export function blur() {
		clearTimeout(blurTimer);
		if (input && input === document.activeElement) { input.blur(); return true; }
		return false;
	}
	// Keep the input mounted during a layout change, but never commit text
	// that began on an earlier document or stream.
	export function cancelComposition() {
		composing = false;
		committed = '';
		if (input) input.value = '';
	}
	$effect(() => { if (!enabled) cancelComposition(); });
	$effect(() => () => clearTimeout(blurTimer));
	function text(value:string) { for (const chunk of textChunks(value)) send({ type:'text', text:chunk },true); }
	function key(e: KeyboardEvent, action:'down'|'up') {
		e.stopPropagation();
		if (composing || !enabled) return;
		const shortcut = browserShortcut(e);
		if (shortcut) {
			if (shortcut === 'local') return;
			e.preventDefault();
			if (action === 'down' && !e.repeat) {
				if (shortcut === 'address') edit();
				else if (shortcut === 'copy') copy();
				else navigate(shortcut);
			}
			return;
		}
		if ((e.getModifierState('AltGraph') || e.ctrlKey && e.altKey) && e.key.length === 1) {
			e.preventDefault(); if (action === 'down') text(e.key); return;
		}
		const event = keyInput(e,action);
		if (!event) return;
		e.preventDefault(); send(event,action === 'down');
		if (e.key === 'Escape' && event.type === 'key' && action === 'down') { send({...event, action:'up'}); leave(); }
	}
	function before(event: InputEvent) {
		if (composing || event.isComposing) return;
		const name = { deleteContentBackward:'Backspace', deleteContentForward:'Delete', insertLineBreak:'Enter', insertParagraph:'Enter' }[event.inputType];
		if (!name) return;
		event.preventDefault();
		for (const action of ['down','up'] as const) send({ type:'key', action, key:name, code:name, keyCode:name === 'Enter' ? 13 : name === 'Backspace' ? 8 : 46, text:name === 'Enter' && action === 'down' ? '\r' : '', modifiers:0 }, action === 'down');
	}
	function compositionEnd(e:CompositionEvent) {
		if (!composing) return;
		composing = false;
		if (!e.data) send({ type:'composition', text:'', start:0,end:0 });
		else text(e.data);
		committed = e.data;
		queueMicrotask(() => committed = '');
		if (input) input.value = '';
	}
	function changed(e:Event) {
		if (composing || (e as InputEvent).isComposing || !input) return;
		if (input.value !== committed) text(input.value);
		input.value = '';
	}
</script>
<span id="browser-key-instructions" class="sr-only">Escape then Tab leaves page controls</span>
<input bind:this={input} disabled={!enabled} class="keys" aria-label={label} aria-describedby="browser-key-instructions" type={secret ? 'password' : 'text'} inputmode={mode} autocomplete={secret ? 'new-password' : 'off'} autocapitalize={secret ? 'off' : 'sentences'} autocorrect={secret ? 'off' : 'on'} spellcheck={!secret}
	onkeydown={e => key(e,'down')} onkeyup={e => key(e,'up')} oninput={changed} onbeforeinput={before}
	oncompositionstart={() => composing = true} oncompositionend={compositionEnd}
	oncompositionupdate={e => { if (composing) send({type:'composition', text:e.data, start:e.data.length, end:e.data.length},true); }}
	onpaste={e => { e.preventDefault(); text(e.clipboardData?.getData('text/plain') || ''); }}/>
<style>
	.keys { position:absolute; top:0; left:0; width:1px; height:1px; font-size:16px; opacity:0; padding:0; border:0; pointer-events:none; }
</style>
