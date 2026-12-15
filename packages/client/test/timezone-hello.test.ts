import { afterEach, describe, expect, it } from "bun:test";
import { HarnessClient, type HarnessWebSocket } from "../src/index.ts";

type StubMessage = { type: string; id?: string; client?: { timezone?: string } };

class StubSocket implements HarnessWebSocket {
	onopen: (() => void) | null = null;
	onmessage: ((event: { data: unknown }) => void) | null = null;
	onclose: ((event: { code?: number; reason?: string }) => void) | null = null;
	onerror: ((event: unknown) => void) | null = null;
	readonly sent: StubMessage[] = [];

	send(data: string): void {
		const message = JSON.parse(data) as StubMessage;
		this.sent.push(message);
		if (message.type === "hello") {
			queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({
				type: "hello", id: message.id, protocolVersion: 1,
				server: { name: "stub", version: "0" }, features: ["projects"],
			}) }));
		}
	}

	close(): void { this.onclose?.({ code: 1000, reason: "stub closed" }); }
}

const clients: HarnessClient[] = [];
afterEach(() => { for (const client of clients.splice(0)) client.close(); });

async function helloOf(timezone?: string): Promise<StubMessage | undefined> {
	const socket = new StubSocket();
	const client = new HarnessClient({
		url: "ws://stub.invalid/ws",
		clientName: "timezone-test",
		requestTimeoutMs: 2_000,
		reconnect: false,
		...(timezone === undefined ? {} : { timezone }),
		webSocketFactory: () => {
			queueMicrotask(() => socket.onopen?.());
			return socket;
		},
	});
	clients.push(client);
	client.connect();
	await client.whenReady();
	return socket.sent.find((message) => message.type === "hello");
}

describe("hello time zone", () => {
	it("reports an explicit zone in hello", async () => {
		expect((await helloOf("Europe/Bucharest"))?.client?.timezone).toBe("Europe/Bucharest");
	});

	it("defaults to the platform's current zone", async () => {
		const expected = Intl.DateTimeFormat().resolvedOptions().timeZone;
		expect((await helloOf())?.client?.timezone).toBe(expected || undefined);
	});
});
