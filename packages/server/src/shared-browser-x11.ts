import { readFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { join } from "node:path";

/** Without a window manager Chromium trims one pixel from both dimensions of a
 * screen-sized X11 window (even via Browser.setWindowBounds). Do just the resize
 * a WM would do, only on our private Xvfb. X11 core protocol, little endian. */
export async function fitXvfbWindow(dir: string, width: number, height: number) {
	const display = (await readFile(join(dir, "display"), "ascii")).trim();
	if (!/^\d+$/.test(display)) throw new Error("Invalid private display");
	const cookie = (await readFile(join(dir, "auth"))).subarray(-16);
	const socket = createConnection(`/tmp/.X11-unix/X${display}`);
	socket.setTimeout(3000, () => socket.destroy());
	const chunks = socket[Symbol.asyncIterator]();
	let pending = Buffer.alloc(0);
	async function read(size: number) {
		while (pending.length < size) {
			const chunk = await chunks.next();
			if (chunk.done) throw new Error("Private display disconnected");
			pending = Buffer.concat([pending, chunk.value]);
		}
		const result = pending.subarray(0, size);
		pending = pending.subarray(size);
		return result;
	}
	function request(opcode: number, ...words: number[]) {
		const data = Buffer.alloc((words.length + 1) * 4);
		data[0] = opcode;
		data.writeUInt16LE(words.length + 1, 2);
		words.forEach((value, i) => data.writeUInt32LE(value, (i + 1) * 4));
		socket.write(data);
	}
	async function reply() {
		const header = await read(32);
		if (header[0] !== 1) throw new Error("Private display rejected window request");
		return header;
	}
	try {
		socket.write(Buffer.concat([Buffer.from([108, 0, 11, 0, 0, 0, 18, 0, 16, 0, 0, 0]), Buffer.from("MIT-MAGIC-COOKIE-1\0\0"), cookie]));
		const setup = await read(8);
		if (setup[0] !== 1) throw new Error("Cannot access private display");
		const info = await read(setup.readUInt16LE(6) * 4);
		// The first screen follows the padded vendor name and pixmap formats.
		const root = info.readUInt32LE(32 + Math.ceil(info.readUInt16LE(16) / 4) * 4 + info[21]! * 8);
		request(15, root); // QueryTree
		const children = await read((await reply()).readUInt16LE(16) * 4);
		for (let i = children.length - 4; i >= 0; i -= 4) {
			const id = children.readUInt32LE(i);
			request(14, id); // GetGeometry
			const bounds = await reply();
			if (bounds.readUInt16LE(16) !== width - 1 || bounds.readUInt16LE(18) !== height - 1) continue;
			request(12, id, 15, 0, 0, width, height); // ConfigureWindow: x, y, width, height
			request(14, id);
			await reply();
			return;
		}
	} finally { socket.destroy(); }
}
