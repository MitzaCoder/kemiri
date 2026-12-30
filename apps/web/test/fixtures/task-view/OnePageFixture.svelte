<script lang="ts">
	import type { TaskViewDesignProps } from '../../../src/lib/task-view/designs.js';
	let { model }: TaskViewDesignProps = $props();
</script>

<p>One page: {model.task?.title}</p>
