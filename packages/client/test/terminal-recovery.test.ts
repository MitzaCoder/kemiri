import { afterEach, describe, expect, it } from "bun:test";
import { PROTOCOL_VERSION, TERMINAL_FRAME, encodeTerminalFrame } from "@kemiri/protocol";
import { HarnessClient } from "../src/client.ts";
import type { HarnessWebSocket } from "../src/websocket.ts";

class StubTerminalSocket implements HarnessWebSocket {
	onopen: (() => void) | null = null;
	onmessage: ((event: { data: unknown }) => void) | null = null;
	onclose: ((event: { code?: number; reason?: string }) => void) | null = null;
	onerror: ((event: unknown) => void) | null = null;
	closed = false;

	constructor(private readonly onOpenRequest: (socket: StubTerminalSocket, request: Record<string, unknown>) => void) {
		queueMicrotask(() => this.onopen?.());
	}

	send(data: string | Uint8Array): void {
		if (typeof data !== "string") return;
		const req = JSON.parse(data) as Record<string, unknown>;
		if (req.type === "hello") {
			queueMicrotask(() =>
				this.onmessage?.({
					data: JSON.stringify({
						type: "hello",
						id: req.id,
						protocolVersion: PROTOCOL_VERSION,
						server: { name: "stub", version: "0" },
						features: ["terminal"],
					}),
				}),
			);
			return;
		}
		if (req.type === "terminal.open") {
			this.onOpenRequest(this, req);
			return;
		}
		if (req.type === "terminal.close" || req.type === "terminal.resize") {
			queueMicrotask(() =>
				this.onmessage?.({
					data: JSON.stringify({ type: req.type, id: req.id, terminalId: req.terminalId }),
				}),
			);
		}
	}

	close(code = 1000, reason = ""): void {
		if (this.closed) return;
		this.closed = true;
		queueMicrotask(() => this.onclose?.({ code, reason }));
	}
}

const clients: HarnessClient[] = [];
afterEach(() => {
	for (const client of clients.splice(0)) client.close();
});

async function waitFor(what: string, check: () => boolean, timeoutMs = 2_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!check()) {
		if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
		await Bun.sleep(5);
	}
}

describe("TerminalSession attach recovery", () => {
	it("retries automatically when terminal.open times out while the WebSocket stays ready", async () => {
		let openAttempts = 0;
		const sockets: StubTerminalSocket[] = [];
		const client = new HarnessClient({
			url: "ws://stub.example.com/ws",
			requestTimeoutMs: 50,
			reconnect: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0 },
			heartbeat: { intervalMs: 60_000, timeoutMs: 10_000 },
			webSocketFactory: () => {
				const socket = new StubTerminalSocket((ws, req) => {
					openAttempts += 1;
					if (openAttempts === 1) return; // First open hangs and times out on a healthy socket.
					queueMicrotask(() => {
						ws.onmessage?.({
							data: JSON.stringify({
								type: "terminal.open",
								id: req.id,
								terminalId: 1,
								session: (req.session as string | undefined) ?? "demo-1",
								created: req.session === undefined,
								cols: req.cols,
								rows: req.rows,
							}),
						});
						setTimeout(() => {
							ws.onmessage?.({ data: encodeTerminalFrame(TERMINAL_FRAME.output, 1, new TextEncoder().encode("ready\r\n")) });
						}, 0);
					});
				});
				sockets.push(socket);
				return socket;
			},
		});
		clients.push(client);
		await client.whenReady();

		const terminal = client.openTerminal({
			cols: 80,
			rows: 24,
			retry: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0, maxAttempts: 2 },
		});
		const outputs: string[] = [];
		terminal.onOutput((bytes) => outputs.push(new TextDecoder().decode(bytes)));

		await waitFor("attached after retry", () => terminal.state.status === "attached");
		expect(openAttempts).toBe(2);
		expect(sockets).toHaveLength(1);
		expect(terminal.state.session).toBe("demo-1");
		expect(terminal.state.error).toBeUndefined();
		await waitFor("output", () => outputs.join("").includes("ready"));
		await terminal.detach();
	});

	it("transitions to retryable failed after repeated timeouts while ready, and retry() recovers", async () => {
		let openAttempts = 0;
		let hang = true;
		const client = new HarnessClient({
			url: "ws://stub.example.com/ws",
			requestTimeoutMs: 40,
			reconnect: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0 },
			heartbeat: { intervalMs: 60_000, timeoutMs: 10_000 },
			webSocketFactory: () =>
				new StubTerminalSocket((ws, req) => {
					openAttempts += 1;
					if (hang) return;
					queueMicrotask(() =>
						ws.onmessage?.({
							data: JSON.stringify({
								type: "terminal.open",
								id: req.id,
								terminalId: openAttempts,
								session: (req.session as string | undefined) ?? "demo-1",
								created: req.session === undefined,
								cols: req.cols,
								rows: req.rows,
							}),
						}),
					);
				}),
		});
		clients.push(client);
		await client.whenReady();

		const terminal = client.openTerminal({
			cols: 80,
			rows: 24,
			retry: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0, maxAttempts: 2 },
		});

		await waitFor("failed after bounded retries", () => terminal.state.status === "failed");
		expect(openAttempts).toBe(3); // 1 initial + 2 retries
		expect(terminal.state.retryable).toBe(true);
		expect(terminal.state.errorCode).toBe("timeout");
		expect(terminal.state.error).toContain("terminal.open");

		// Stay failed without spinning while the user hasn't retried.
		await Bun.sleep(80);
		expect(openAttempts).toBe(3);

		// Explicit retry recovers once the backend answers.
		hang = false;
		terminal.retry();
		await waitFor("attached after manual retry", () => terminal.state.status === "attached");
		expect(openAttempts).toBe(4);
		expect(terminal.state.retryable).toBeUndefined();
		expect(terminal.state.error).toBeUndefined();
		await terminal.detach();
	});

	it("does not retry final errors and ignores retry() on them", async () => {
		let openAttempts = 0;
		const client = new HarnessClient({
			url: "ws://stub.example.com/ws",
			requestTimeoutMs: 100,
			heartbeat: { intervalMs: 60_000, timeoutMs: 10_000 },
			webSocketFactory: () =>
				new StubTerminalSocket((ws, req) => {
					openAttempts += 1;
					queueMicrotask(() =>
						ws.onmessage?.({
							data: JSON.stringify({
								type: "error",
								id: req.id,
								error: { code: "terminal_unavailable", message: "zellij is not installed" },
							}),
						}),
					);
				}),
		});
		clients.push(client);
		await client.whenReady();

		const terminal = client.openTerminal({
			cols: 80,
			rows: 24,
			retry: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0, maxAttempts: 2 },
		});
		await waitFor("failed", () => terminal.state.status === "failed");
		expect(openAttempts).toBe(1);
		expect(terminal.state.retryable).toBe(false);
		terminal.retry();
		await Bun.sleep(50);
		expect(openAttempts).toBe(1);
		expect(terminal.state.status).toBe("failed");
	});

	it("reattaches the same session with a screen reset when retry() follows a post-reconnect attach failure", async () => {
		let openAttempts = 0;
		let failReattach = true;
		const sockets: StubTerminalSocket[] = [];
		const seenSessions: (string | undefined)[] = [];
		const client = new HarnessClient({
			url: "ws://stub.example.com/ws",
			requestTimeoutMs: 40,
			reconnect: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0 },
			heartbeat: { intervalMs: 60_000, timeoutMs: 10_000 },
			webSocketFactory: () => {
				const socket = new StubTerminalSocket((ws, req) => {
					openAttempts += 1;
					seenSessions.push(req.session as string | undefined);
					if (openAttempts > 1 && failReattach) {
						queueMicrotask(() =>
							ws.onmessage?.({
								data: JSON.stringify({ type: "error", id: req.id, error: { code: "internal", message: "backend busy" } }),
							}),
						);
						return;
					}
					queueMicrotask(() =>
						ws.onmessage?.({
							data: JSON.stringify({
								type: "terminal.open",
								id: req.id,
								terminalId: openAttempts,
								session: (req.session as string | undefined) ?? "work-1",
								created: req.session === undefined,
								cols: req.cols,
								rows: req.rows,
							}),
						}),
					);
				});
				sockets.push(socket);
				return socket;
			},
		});
		clients.push(client);
		await client.whenReady();

		const terminal = client.openTerminal({
			cols: 80,
			rows: 24,
			retry: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0, maxAttempts: 1 },
		});
		let resets = 0;
		terminal.onReset(() => {
			resets += 1;
		});
		await waitFor("first attach", () => terminal.state.status === "attached");
		expect(terminal.state.session).toBe("work-1");
		expect(resets).toBe(0);

		// Drop the socket; reconnect succeeds, then reattach fails twice and becomes retryable failed.
		sockets[0]!.close(1012, "restart");
		await waitFor("failed after reattach retries", () => terminal.state.status === "failed");
		expect(terminal.state.retryable).toBe(true);
		expect(terminal.state.session).toBe("work-1");
		expect(terminal.state.errorCode).toBe("internal");

		failReattach = false;
		terminal.retry();
		await waitFor("reattached after retry", () => terminal.state.status === "attached");
		expect(resets).toBe(1);
		expect(seenSessions.at(-1)).toBe("work-1");
		await terminal.detach();
	});

	it("does not reopen a closed client when terminal.open is in flight or scheduled to retry", async () => {
		let socketOpens = 0;
		const client = new HarnessClient({
			url: "ws://stub.example.com/ws",
			requestTimeoutMs: 40,
			reconnect: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0 },
			heartbeat: { intervalMs: 60_000, timeoutMs: 10_000 },
			webSocketFactory: () => {
				socketOpens += 1;
				return new StubTerminalSocket(() => {
					// Hang terminal.open
				});
			},
		});
		clients.push(client);
		await client.whenReady();
		const terminal = client.openTerminal({
			cols: 80,
			rows: 24,
			retry: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0, maxAttempts: 2 },
		});
		await Bun.sleep(10);
		client.close();
		await Bun.sleep(120);
		expect(socketOpens).toBe(1);
		expect(client.state.status).toBe("closed");
		await terminal.detach();
	});
});
