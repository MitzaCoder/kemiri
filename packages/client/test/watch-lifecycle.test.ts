import { afterEach, describe, expect, it } from "bun:test";
import { PROTOCOL_VERSION } from "@kemiri/protocol";
import { ClientError, HarnessClient } from "../src/index.ts";
import type { HarnessWebSocket } from "../src/websocket.ts";

class StubWatchSocket implements HarnessWebSocket {
	onopen: (() => void) | null = null;
	onmessage: ((event: { data: unknown }) => void) | null = null;
	onclose: ((event: { code?: number; reason?: string }) => void) | null = null;
	onerror: ((event: unknown) => void) | null = null;
	closed = false;

	constructor(private readonly onMessage: (socket: StubWatchSocket, request: Record<string, unknown>) => void) {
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
						features: [],
					}),
				}),
			);
			return;
		}
		this.onMessage(this, req);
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

function emptyView(projectId: string) {
	return {
		conversation: { id: "c-1", projectId, kind: "coordinator" },
		entries: [],
		before: null,
		run: null,
		queued: [],
	};
}

describe("closed client and ConversationWatch permanence", () => {
	it("never reopens an explicitly closed client when a watch attach was in flight", async () => {
		let socketOpens = 0;
		const client = new HarnessClient({
			url: "ws://stub.example.com/ws",
			requestTimeoutMs: 500,
			reconnect: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0 },
			heartbeat: { intervalMs: 60_000, timeoutMs: 10_000 },
			webSocketFactory: () => {
				socketOpens += 1;
				return new StubWatchSocket(() => {
					// Leave conversation.watch pending until client.close() rejects it.
				});
			},
		});
		clients.push(client);
		await client.whenReady();
		expect(socketOpens).toBe(1);

		const watch = client.watchConversation("proj-1", {
			retry: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0 },
		});
		await Bun.sleep(10);
		client.close();
		await Bun.sleep(120);

		expect(client.state.status).toBe("closed");
		expect(socketOpens).toBe(1);
		watch.stop();
	});

	it("never reopens an explicitly closed client when a watch retry timer was already scheduled", async () => {
		let socketOpens = 0;
		const client = new HarnessClient({
			url: "ws://stub.example.com/ws",
			requestTimeoutMs: 500,
			reconnect: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0 },
			heartbeat: { intervalMs: 60_000, timeoutMs: 10_000 },
			webSocketFactory: () => {
				socketOpens += 1;
				return new StubWatchSocket((ws, req) => {
					if (req.type === "conversation.watch") {
						queueMicrotask(() =>
							ws.onmessage?.({
								data: JSON.stringify({
									type: "error",
									id: req.id,
									error: { code: "internal", message: "transient failure" },
								}),
							}),
						);
					}
				});
			},
		});
		clients.push(client);
		await client.whenReady();

		const watch = client.watchConversation("proj-1", {
			retry: { initialDelayMs: 40, maxDelayMs: 40, jitter: 0 },
		});
		await waitFor("watch to enter reconnecting", () => watch.status === "reconnecting");
		client.close();
		await Bun.sleep(120);

		expect(client.state.status).toBe("closed");
		expect(socketOpens).toBe(1);
		watch.stop();
	});

	it("rejects request() and whenReady() on a closed client without reopening, until explicit connect()", async () => {
		let socketOpens = 0;
		const client = new HarnessClient({
			url: "ws://stub.example.com/ws",
			requestTimeoutMs: 500,
			reconnect: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0 },
			heartbeat: { intervalMs: 60_000, timeoutMs: 10_000 },
			webSocketFactory: () => {
				socketOpens += 1;
				return new StubWatchSocket((ws, req) => {
					if (req.type === "conversation.watch") {
						queueMicrotask(() =>
							ws.onmessage?.({
								data: JSON.stringify({
									type: "conversation.watch",
									id: req.id,
									watchId: `w-${socketOpens}`,
									conversationId: "c-1",
									view: emptyView(String(req.projectId)),
								}),
							}),
						);
					} else if (req.type === "projects.list") {
						queueMicrotask(() => ws.onmessage?.({ data: JSON.stringify({ type: "projects.list", id: req.id, projects: [] }) }));
					}
				});
			},
		});
		clients.push(client);
		await client.whenReady();
		const watch = client.watchConversation("proj-1", { retry: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0 } });
		await waitFor("watch live", () => watch.status === "live");

		client.close();
		expect(client.state.status).toBe("closed");

		const reqErr = await client.request({ type: "projects.list" }).catch((error: unknown) => error);
		expect(reqErr).toBeInstanceOf(ClientError);
		expect((reqErr as ClientError).code).toBe("closed");

		const readyErr = await client.whenReady(100).catch((error: unknown) => error);
		expect(readyErr).toBeInstanceOf(ClientError);
		expect((readyErr as ClientError).code).toBe("closed");

		await Bun.sleep(60);
		expect(socketOpens).toBe(1);
		expect(client.state.status).toBe("closed");

		// Explicit connect() reopens the client and existing watches reattach.
		client.connect();
		await waitFor("watch live again", () => client.state.status === "ready" && watch.status === "live");
		expect(socketOpens).toBe(2);
		watch.stop();
	});

	it("reattaches a watch when close() and connect() are called back-to-back while attach is in flight", async () => {
		let socketOpens = 0;
		const client = new HarnessClient({
			url: "ws://stub.example.com/ws",
			requestTimeoutMs: 500,
			reconnect: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0 },
			heartbeat: { intervalMs: 60_000, timeoutMs: 10_000 },
			webSocketFactory: () => {
				const gen = ++socketOpens;
				return new StubWatchSocket((ws, req) => {
					if (req.type === "conversation.watch") {
						if (gen === 1) return; // Hang on socket 1 until close() rejects it.
						queueMicrotask(() =>
							ws.onmessage?.({
								data: JSON.stringify({
									type: "conversation.watch",
									id: req.id,
									watchId: `w-${gen}`,
									conversationId: "c-1",
									view: emptyView(String(req.projectId)),
								}),
							}),
						);
					}
				});
			},
		});
		clients.push(client);
		await client.whenReady();

		const watch = client.watchConversation("proj-1", { retry: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0 } });
		await Bun.sleep(10);
		client.close();
		client.connect();

		await waitFor("watch live on replacement connection", () => client.state.status === "ready" && watch.status === "live");
		expect(socketOpens).toBe(2);
		watch.stop();
	});

	it("stops retrying on permanent errors including unknown_thread and auth failures", async () => {
		const permanentCodes = [
			"unknown_project",
			"unknown_worker",
			"unknown_thread",
			"bad_request",
			"unsupported_protocol",
			"unknown_model",
			"unknown_provider",
			"auth_required",
			"auth_invalid",
			"auth_expired",
			"auth_revoked",
			"permission_denied",
		] as const;

		for (const code of permanentCodes) {
			let watchRequests = 0;
			const client = new HarnessClient({
				url: "ws://stub.example.com/ws",
				requestTimeoutMs: 500,
				heartbeat: { intervalMs: 60_000, timeoutMs: 10_000 },
				webSocketFactory: () =>
					new StubWatchSocket((ws, req) => {
						if (req.type === "conversation.watch") {
							watchRequests += 1;
							queueMicrotask(() =>
								ws.onmessage?.({
									data: JSON.stringify({
										type: "error",
										id: req.id,
										error: { code, message: `Permanent error: ${code}` },
									}),
								}),
							);
						}
					}),
			});
			clients.push(client);
			await client.whenReady();

			const watch = client.watchConversation("proj-1", {
				retry: { initialDelayMs: 10, maxDelayMs: 20, jitter: 0 },
			});
			await waitFor(`watch to end for ${code}`, () => watch.status === "ended");
			await Bun.sleep(50);
			expect(watchRequests).toBe(1);
			expect(watch.error).toBe(`Permanent error: ${code}`);
			watch.stop();
			client.close();
		}
	});
});
