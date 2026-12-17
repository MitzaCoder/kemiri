<script lang="ts">
	import type { Snippet } from 'svelte';

	/**
	 * Content that opens and closes in place: the row grows from zero height to its own, so the rows below slide
	 * instead of jumping. Closed content is hidden from focus and screen readers. Motion is off for people who ask
	 * for less of it.
	 */
	let { open, id, children }: { open: boolean; id?: string; children: Snippet } = $props();
</script>

<div class="glance-fold" class:open {id}>
	<div class="glance-fold-inner">{@render children()}</div>
</div>

<style>
	.glance-fold {
		display: grid;
		grid-template-rows: 0fr;
		transition: grid-template-rows 0.32s cubic-bezier(0.2, 0.7, 0.2, 1);
	}
	.glance-fold.open {
		grid-template-rows: 1fr;
	}
	.glance-fold-inner {
		overflow: hidden;
		min-height: 0;
		visibility: hidden;
		transition: visibility 0.32s;
	}
	.glance-fold.open > .glance-fold-inner {
		visibility: visible;
	}
	@media (prefers-reduced-motion: reduce) {
		.glance-fold,
		.glance-fold-inner {
			transition: none;
		}
	}
</style>
