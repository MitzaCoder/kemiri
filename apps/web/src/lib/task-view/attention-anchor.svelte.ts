import { tick } from 'svelte';

/** Reveal an attention link on navigation, not on subsequent versions of its task. */
export function watchTaskAttentionAnchor(read: () => {
	requestedId: string | null;
	taskId: string | undefined;
	hash: string;
	host: HTMLElement | null;
}): void {
	// The reader may depend on a replaced board snapshot. Only primitive navigation
	// identity (and the actual sheet element) should invalidate the scroll effect.
	const requestedId = $derived(read().requestedId);
	const taskId = $derived(read().taskId);
	const hash = $derived(read().hash);
	const host = $derived(read().host);
	$effect(() => {
		if (!host || !taskId || requestedId !== taskId || !/^task-(?:steps|needs-you|question-[\w%-]+)$/.test(hash)) return;
		let cancelled = false;
		void tick().then(() => {
			if (!cancelled) host.querySelector<HTMLElement>(`#${CSS.escape(hash)}`)?.scrollIntoView({ block: 'nearest' });
		});
		return () => { cancelled = true; };
	});
}
