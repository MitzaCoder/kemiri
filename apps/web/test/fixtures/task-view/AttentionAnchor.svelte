<script lang="ts">
	import { tick } from 'svelte';
	import { watchTaskAttentionAnchor } from '../../../src/lib/task-view/attention-anchor.svelte.js';
	let { onresult }: { onresult: (result: unknown) => void } = $props();
	let task = $state<{ id: string; report: string } | undefined>(undefined);
	let requestedId = $state<string | null>('T1');
	let hash = $state('task-steps');
	let host = $state<HTMLElement | null>(null);
	watchTaskAttentionAnchor(() => ({ requestedId, taskId: task?.id, hash, host }));

	async function settle() { await tick(); await tick(); }
	$effect.pre(() => {
		// Start with an unloaded task, as on an incoming link.
		void (async () => {
			await settle();
			task = { id: 'T1', report: 'First report' };
			await settle();
			const originalBody = host!;
			const firstReveal = originalBody.scrollTop > 0;
			originalBody.scrollTop = 600;
			const fold = originalBody.querySelector('details')!;
			fold.open = true;
			const paragraph = originalBody.querySelector('p')!;
			const selection = window.getSelection()!;
			selection.selectAllChildren(paragraph);
			task = { id: 'T1', report: 'Updated report' };
			await settle();
			const sameTask = { bodyUnchanged: host === originalBody, scroll: originalBody.scrollTop, foldOpen: fold.open, selection: selection.toString(), report: originalBody.querySelector('output')?.textContent };
			hash = 'task-question-Q1';
			await settle();
			const newAnchorReveal = originalBody.scrollTop > 600;
			originalBody.scrollTop = 600;
			requestedId = 'T2';
			task = { id: 'T2', report: 'Another task' };
			await settle();
			const newTaskReveal = originalBody.scrollTop > 600;
			onresult({ firstReveal, sameTask, newAnchorReveal, newTaskReveal });
		})();
	});
</script>

<div bind:this={host} style="height: 100px; overflow: auto; overflow-anchor: none;">
	{#if task}
		<div style="height: 200px"></div>
		<div id="task-steps">Steps</div>
		<div style="height: 500px"></div>
		<details><summary>Record</summary><p>Selected reading text</p></details>
		<output>{task.report}</output>
		<div style="height: 500px"></div>
		<div id="task-question-Q1">Question</div>
		<div style="height: 400px"></div>
	{/if}
</div>
