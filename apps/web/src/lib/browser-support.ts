/** A signal that aborts when any source does. `AbortSignal.any` is missing before Safari 17.4 and Firefox 124. */
export function anySignal(signals: readonly AbortSignal[]): AbortSignal {
	if (typeof AbortSignal.any === 'function') return AbortSignal.any([...signals]);
	const combined = new AbortController();
	const listeners: [AbortSignal, () => void][] = [];
	const abort = (source: AbortSignal) => {
		for (const [other, listener] of listeners) other.removeEventListener('abort', listener);
		combined.abort(source.reason);
	};
	for (const source of signals) {
		if (source.aborted) {
			abort(source);
			break;
		}
		const listener = () => abort(source);
		listeners.push([source, listener]);
		source.addEventListener('abort', listener, { once: true });
	}
	return combined.signal;
}

/** Safari has no `navigator.userActivation`. Without it, a link click cannot be tied to a gesture, so allow it. */
export function userActivationActive(browser: { userActivation?: { isActive: boolean } }): boolean {
	return browser.userActivation?.isActive ?? true;
}
