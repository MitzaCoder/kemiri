<script lang="ts">
	import MessageSquare from '@lucide/svelte/icons/message-square';
	import ClipboardList from '@lucide/svelte/icons/clipboard-list';
	import Bookmark from '@lucide/svelte/icons/bookmark';
	import type { SidebarTab } from '#lib/sidebar.js';

	let { tabs, selected, count, attention, unread, pick }: {
		tabs: readonly SidebarTab[]; selected?: SidebarTab; count?: string; attention?: string; unread?: boolean;
		pick: (tab: 'chat' | 'board' | 'answers', button: HTMLButtonElement) => void;
	} = $props();
	const choices = $derived(([
		{ id: 'chat', name: 'Chat', icon: MessageSquare },
		{ id: 'board', name: 'Tasks', icon: ClipboardList },
		{ id: 'answers', name: 'Answers', icon: Bookmark }
	] as const).filter(tab => tab.id === 'chat' || tabs.includes(tab.id)));
	let held = $state('');
	let timer: ReturnType<typeof setTimeout>;
	function press(name: string) {
		clearTimeout(timer);
		held = '';
		timer = setTimeout(() => held = name, 500);
	}
	function release() {
		clearTimeout(timer);
		timer = setTimeout(() => held = '', 800);
	}
	function arrows(event: KeyboardEvent) {
		if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
		const buttons = [...(event.currentTarget as HTMLElement).querySelectorAll('button')];
		const i = buttons.indexOf(event.target as HTMLButtonElement);
		const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (i + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
		event.preventDefault();
		buttons[next]?.focus();
	}
</script>

<div class="views" role="tablist" tabindex="-1" aria-label="Project views" onkeydown={arrows} style:--index={Math.max(0, choices.findIndex(tab => tab.id === selected))}>
	{#each choices as tab (tab.id)}
		{@const active = tab.id === (selected ?? 'chat')}
		{@const description = tab.id === 'board' ? attention : tab.id === 'answers' && unread ? 'Unread answers' : undefined}
		<button role="tab" title={tab.name} aria-label={description ? `${tab.name}, ${description}` : tab.name}
			aria-selected={active} tabindex={active ? 0 : -1} onpointerdown={() => press(tab.name)} onpointerup={release}
			onpointercancel={release} oncontextmenu={event => event.preventDefault()}
			onclick={event => { if (!held || !event.detail) pick(tab.id, event.currentTarget); held = ''; }}>
			<tab.icon size={20} /><span>{tab.name}</span>
			{#if tab.id === 'board' && count}{#key count}<b>{count}</b>{/key}{/if}
			{#if tab.id === 'answers' && unread}<i></i>{/if}
			{#if held === tab.name}<small role="tooltip">{tab.name}</small>{/if}
		</button>
	{/each}
</div>

<style>
	.views { --target: 48px; display:flex; flex:none; position:relative; isolation:isolate; height:48px; }
	.views::before,.views::after { content:''; position:absolute; inset:6px 0; border-radius:12px; background:var(--chat-surface); z-index:-1; }
	.views::after { inset:9px auto 9px 3px; width:calc(var(--target) - 6px); border-radius:9px; background:light-dark(#e0e7ff,#312e81); transform:translateX(calc(var(--index) * var(--target))); }
	button { position:relative; display:grid; place-items:center; width:var(--target); color:var(--chat-fg-muted); cursor:pointer; user-select:none; -webkit-touch-callout:none; }
	button[aria-selected=true] { color:light-dark(#4338ca,#c7d2fe); }
	:global([data-theme=neutral]) .views::after { background:var(--chat-surface-2); }
	:global([data-theme=neutral]) button[aria-selected=true] { color:var(--chat-fg); }
	span { display:none; }
	b,i { position:absolute; right:1px; top:4px; min-width:16px; padding:0 3px; border-radius:10px; background:var(--chat-warning); color:var(--chat-bg); font-size:10px; line-height:16px; }
	i { top:10px; right:7px; min-width:7px; height:7px; background:var(--accent-2); }
	small { position:absolute; top:100%; background:var(--chat-fg); color:var(--chat-bg); padding:4px 8px; border-radius:6px; }
	@media (min-width:600px) { .views { --target:88px; } span { display:block; font-size:14px; } button :global(svg) { display:none; } }
	@media (prefers-reduced-motion:no-preference) {
		.views::after { transition:transform 350ms cubic-bezier(.3,1.25,.45,1); }
		button { transition:color 150ms; }
		b { animation:count 180ms; }
	}
	@keyframes count { from { opacity:0; transform:scale(.85); } }
</style>
