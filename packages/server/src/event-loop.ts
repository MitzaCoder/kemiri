/**
 * Let everything that waits run once: sockets, timers and other requests. Awaiting storage does not do that. SQLite answers
 * in this thread, so a chain of storage reads and commits holds the whole server until it ends, however many awaits it has.
 */
export function eventLoopTurn(): Promise<void> {
	return new Promise(resolve => setImmediate(resolve));
}

/** Wait a moment before the next piece of a long background job nobody is waiting for, so what a user asked for goes first. */
export function backgroundPause(): Promise<void> {
	return new Promise(resolve => setTimeout(resolve, BACKGROUND_PAUSE_MS));
}

const BACKGROUND_PAUSE_MS = 20;
