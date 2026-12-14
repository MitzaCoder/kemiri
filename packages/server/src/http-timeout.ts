/**
 * Bounded HTTP request helpers shared by push transports: per-request deadlines plus shutdown cancellation,
 * covering both header receipt and response-body reading without leaving dangling timers.
 */

export function isTimeoutError(error: unknown): boolean {
	return error instanceof Error && error.name === "TimeoutError";
}

export function isAbortError(error: unknown): boolean {
	return error instanceof Error && error.name === "AbortError";
}

function abortReason(signal: AbortSignal): unknown {
	return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

/**
 * Combines a wall-clock timeout with zero or more external abort signals (such as shutdown). Call `done()` in a
 * `finally` block so timers and listeners are removed as soon as the request settles.
 */
export function createRequestSignal(
	timeoutMs: number,
	...signals: (AbortSignal | undefined)[]
): { signal: AbortSignal; done: () => void } {
	const controller = new AbortController();
	const listeners: { signal: AbortSignal; onAbort: () => void }[] = [];
	const active = signals.filter((signal): signal is AbortSignal => signal !== undefined);

	for (const signal of active) {
		if (signal.aborted) {
			controller.abort(abortReason(signal));
			return { signal: controller.signal, done: () => undefined };
		}
	}

	const ms = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 1;
	const timer = setTimeout(() => {
		controller.abort(new DOMException(`The request timed out after ${ms}ms.`, "TimeoutError"));
	}, ms);
	timer.unref?.();

	const cleanup = () => {
		clearTimeout(timer);
		for (const { signal, onAbort } of listeners) signal.removeEventListener("abort", onAbort);
		listeners.length = 0;
	};

	for (const signal of active) {
		const onAbort = () => {
			cleanup();
			controller.abort(abortReason(signal));
		};
		listeners.push({ signal, onAbort });
		signal.addEventListener("abort", onAbort, { once: true });
	}

	return { signal: controller.signal, done: cleanup };
}

/**
 * Awaits `promise` unless `signal` aborts first. If aborted, attaches a catch handler to `promise` so a late
 * rejection from an underlying transport never triggers an unhandled rejection.
 */
export function raceSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
	if (signal.aborted) {
		promise.catch(() => undefined);
		return Promise.reject(abortReason(signal));
	}
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => {
			promise.catch(() => undefined);
			reject(abortReason(signal));
		};
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then(
			(value) => {
				signal.removeEventListener("abort", onAbort);
				resolve(value);
			},
			(error) => {
				signal.removeEventListener("abort", onAbort);
				reject(signal.aborted ? abortReason(signal) : error);
			},
		);
	});
}

/**
 * Reads `response.text()` while still bounded by `signal`. A timeout or shutdown abort cancels the response body
 * stream and rejects; non-abort read errors return `""` unless `throwOnReadError` is set.
 */
export async function readResponseText(
	response: Response,
	signal: AbortSignal,
	options?: { throwOnReadError?: boolean },
): Promise<string> {
	if (signal.aborted) {
		void response.body?.cancel().catch(() => undefined);
		throw abortReason(signal);
	}
	return await new Promise<string>((resolve, reject) => {
		const onAbort = () => {
			void response.body?.cancel().catch(() => undefined);
			reject(abortReason(signal));
		};
		signal.addEventListener("abort", onAbort, { once: true });
		response.text().then(
			(text) => {
				signal.removeEventListener("abort", onAbort);
				resolve(text);
			},
			(error) => {
				signal.removeEventListener("abort", onAbort);
				if (signal.aborted) reject(abortReason(signal));
				else if (options?.throwOnReadError) reject(error);
				else resolve("");
			},
		);
	});
}
