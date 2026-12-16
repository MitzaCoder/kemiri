<script lang="ts">
	import Segmented from '../settings/Segmented.svelte';
	import { chatView } from '#lib/chat/view.svelte.js';
	let { onpick }: { onpick?: () => void } = $props();
</script>

<Segmented label="Chat view" compact options={[{ value: 'clean', label: 'Clean' }, { value: 'advanced', label: 'Advanced' }]}
	value={chatView.current} onchange={value => { chatView.set(value); onpick?.(); }} />
