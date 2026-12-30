<script lang="ts">
	import { Dialog } from 'bits-ui';
	import OnePageTaskView from '../../src/lib/components/task-view/OnePageTaskView.svelte';
	import type { TaskViewModel } from '../../src/lib/task-view/model.svelte.js';
	let { model }: { model: TaskViewModel } = $props();
</script>

<Dialog.Root open>
	{#snippet editor()}{/snippet}
	<OnePageTaskView {model} {editor} compact={false} />
</Dialog.Root>
