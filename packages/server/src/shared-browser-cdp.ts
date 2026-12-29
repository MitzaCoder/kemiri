/** A small Chrome DevTools Protocol client over one browser-level WebSocket, with flat sessions. */
export type CdpEvent = { method: string; params: Record<string, any>; sessionId?: string };
type Pending = { sessionId?: string; resolve: (value: any) => void; reject: (error: Error) => void; method: string; timer: ReturnType<typeof setTimeout> };

export class CdpError extends Error {
	constructor(readonly method: string, message: string, readonly code?: number) { super(`${method}: ${message}`); }
}

export class CdpConnection {
	readonly #pending = new Map<number, Pending>();
	readonly #listeners = new Set<(event: CdpEvent) => void>();
	readonly #closeListeners = new Set<() => void>();
	#next = 1;
	#closed = false;
	private constructor(readonly socket: WebSocket) {}

	static connect(url: string, timeoutMs = 10_000): Promise<CdpConnection> {
		return new Promise((resolve, reject) => {
			const socket = new WebSocket(url);
			const connection = new CdpConnection(socket);
			const timer = setTimeout(() => { socket.close(); reject(new Error("The browser did not accept a DevTools connection")); }, timeoutMs);
			socket.onopen = () => { clearTimeout(timer); resolve(connection); };
			socket.onerror = () => { clearTimeout(timer); reject(new Error("Could not connect to the browser's DevTools port")); };
			socket.onclose = () => connection.#handleClose();
			socket.onmessage = message => connection.#receive(message.data);
		});
	}

	get closed(): boolean { return this.#closed; }

	#handleClose(): void {
		if (this.#closed) return;
		this.#closed = true;
		for (const pending of this.#pending.values()) { clearTimeout(pending.timer); pending.reject(new CdpError(pending.method, "the browser connection closed")); }
		this.#pending.clear();
		for (const listener of this.#closeListeners) { try { listener(); } catch { /* A listener must not break the others. */ } }
	}

	#receive(data: unknown): void {
		let message: any;
		try { message = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data as ArrayBuffer)); } catch { return; }
		if (typeof message.id === "number") {
			const pending = this.#pending.get(message.id);
			if (!pending) return;
			this.#pending.delete(message.id);
			clearTimeout(pending.timer);
			if (message.error) pending.reject(new CdpError(pending.method, String(message.error.message ?? "failed"), message.error.code));
			else pending.resolve(message.result ?? {});
			return;
		}
		if (typeof message.method !== "string") return;
		// Chromium can silently discard commands such as Page.enable on detach. Do not
		// hold the tab's viewport queue until timeout after a viewer has been replaced.
		if (message.method === "Target.detachedFromTarget" && message.params?.sessionId) {
			for (const [id, pending] of this.#pending) if (pending.sessionId === message.params.sessionId) {
				clearTimeout(pending.timer);
				this.#pending.delete(id);
				pending.reject(new CdpError(pending.method, "session detached"));
			}
		}
		for (const listener of this.#listeners) { try { listener(message); } catch { /* A listener must not break the others. */ } }
	}

	send<T = any>(method: string, params: object = {}, sessionId?: string, timeoutMs = 30_000): Promise<T> {
		if (this.#closed) return Promise.reject(new CdpError(method, "the browser connection is closed"));
		const id = this.#next++;
		return new Promise<T>((resolve, reject) => {
			const timer = setTimeout(() => { this.#pending.delete(id); reject(new CdpError(method, "the browser did not answer in time")); }, timeoutMs);
			this.#pending.set(id, { resolve, reject, method, timer, sessionId });
			try { this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); }
			catch (error) { clearTimeout(timer); this.#pending.delete(id); reject(new CdpError(method, error instanceof Error ? error.message : "send failed")); }
		});
	}

	on(listener: (event: CdpEvent) => void): () => void { this.#listeners.add(listener); return () => this.#listeners.delete(listener); }
	onClose(listener: () => void): () => void { this.#closeListeners.add(listener); return () => this.#closeListeners.delete(listener); }
	close(): void { try { this.socket.close(); } catch { /* Already closed. */ } this.#handleClose(); }
}
