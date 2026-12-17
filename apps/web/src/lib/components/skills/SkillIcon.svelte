<script lang="ts">
	/** The small line icons of the Skills tab: the four modes and the few marks the list and the sources use. */
	const SKILL_ICON_PATHS = {
		never: '<circle cx="12" cy="12" r="8.5"/><path d="M6 18 18 6"/>',
		command: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><path d="M9.6 16 14.4 8"/>',
		automatic: '<path d="M12 3.5l1.9 6.6 6.6 1.9-6.6 1.9-1.9 6.6-1.9-6.6-6.6-1.9 6.6-1.9z"/>',
		always: '<path d="M6 16c5 0 7-8 12-8a4 4 0 0 1 0 8c-5 0-7-8-12-8a4 4 0 1 0 0 8"/>',
		search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
		copy: '<rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15"/>',
		folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
		box: '<path d="M12 3.5 20 8v8l-8 4.5L4 16V8z"/><path d="M4 8l8 4.5L20 8M12 12.5v8"/>',
		home: '<path d="M4 11.5 12 4.5l8 7"/><path d="M6.5 10v9.5h11V10"/>',
		cloud: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 11a3.8 3.8 0 0 1-.5 7.5z"/>',
		back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
		chev: '<path d="m9.5 6 6 6-6 6"/>',
		x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
		plus: '<path d="M12 5v14M5 12h14"/>',
		check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>'
	} as const;
	let { name, size = 14 }: { name: keyof typeof SKILL_ICON_PATHS; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block;flex:none">
	{@html SKILL_ICON_PATHS[name]}
</svg>
