import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import net from "node:net";
import { inflateRawSync, constants } from "node:zlib";
import { createSetup } from "./support.ts";

type Frame = { compressed: boolean; payload: Buffer };

/** A bare WebSocket client, because a real one hides whether a frame arrived compressed. */
async function exchange(url: string, offer: boolean, requests: object[]): Promise<Frame[]> {
	const { hostname, port, host } = new URL(url);
	const socket = net.connect(Number(port), hostname);
	const frames: Frame[] = [];
	let buffer = Buffer.alloc(0);
	let open = false;
	await new Promise<void>((resolve, reject) => {
		socket.on("error", reject);
		socket.on("connect", () => socket.write([
			"GET /ws HTTP/1.1", `Host: ${host}`, "Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Version: 13",
			`Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`, ...(offer ? ["Sec-WebSocket-Extensions: permessage-deflate"] : []), "", "",
		].join("\r\n")));
		socket.on("data", (data: Buffer) => {
			buffer = Buffer.concat([buffer, data]);
			if (!open) {
				const end = buffer.indexOf("\r\n\r\n");
				if (end < 0) return;
				open = true;
				buffer = buffer.subarray(end + 4);
				for (const request of requests) {
					const body = Buffer.from(JSON.stringify(request));
					// Masked with zeroes, so the payload stays as it is.
					const head = Buffer.alloc(8);
					head[0] = 0x81; head[1] = 0x80 | 126; head.writeUInt16BE(body.length, 2);
					socket.write(Buffer.concat([head, body]));
				}
			}
			while (buffer.length >= 2) {
				let length = buffer[1]! & 127, start = 2;
				if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); start = 4; }
				else if (length === 127) { if (buffer.length < 10) return; length = Number(buffer.readBigUInt64BE(2)); start = 10; }
				if (buffer.length < start + length) return;
				frames.push({ compressed: (buffer[0]! & 0x40) !== 0, payload: Buffer.from(buffer.subarray(start, start + length)) });
				buffer = buffer.subarray(start + length);
				if (frames.length === requests.length) resolve();
			}
		});
	}).finally(() => socket.destroy());
	return frames;
}
const inflate = (payload: Buffer) => inflateRawSync(Buffer.concat([payload, Buffer.from([0, 0, 255, 255])]), { finishFlush: constants.Z_SYNC_FLUSH }).toString();

test("long messages are compressed for clients that offer it, short ones and other clients get plain text", async () => {
	const setup = await createSetup();
	const requests = [{ type: "hello", id: "1", protocolVersion: 1, client: { name: "test", version: "1" } }, { type: "projects.list", id: "2" }];
	const [hello, projects] = await exchange(setup.server.url, true, requests);
	expect(hello!.compressed).toBe(true);
	expect(JSON.parse(inflate(hello!.payload))).toMatchObject({ type: "hello", id: "1" });
	expect(projects!.compressed).toBe(false);
	expect(JSON.parse(projects!.payload.toString())).toMatchObject({ type: "projects.list", projects: [] });

	const plain = await exchange(setup.server.url, false, requests);
	expect(plain.map(frame => frame.compressed)).toEqual([false, false]);
	expect(JSON.parse(plain[0]!.payload.toString())).toMatchObject({ type: "hello" });
});
