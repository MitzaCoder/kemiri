/**
 * T621: tool-result images are stored by reference (capped in size) and hydrated back for the model,
 * while legacy inline tool-result images are lazily externalized on `conversation.watch` and `conversation.page`.
 */
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { writeFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node";
import {
	TOOL_IMAGE_MAX_BYTES,
	TOOL_IMAGE_MAX_EDGE,
	parseAttachmentUrl,
	type EntryRecord,
	type TranscriptImageRef,
} from "@kemiri/protocol";
import { ChatFileStore } from "../src/chat-files.ts";
import { hydrateMessageImages, prepareStoredToolImage, probeImageDimensions } from "../src/transcript-images.ts";
import { createSetup, entryText, TestClient, ViewClient, type TestSetup } from "./support.ts";

const cleanups: (() => Promise<void>)[] = [];
const clients: TestClient[] = [];

afterEach(async () => {
	for (const client of clients.splice(0)) client.close();
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

const TINY_PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
	"base64",
);

/** Valid PNG encoder (RGB, 8-bit) with deterministic pixels so tests need no external fixture files. */
function makeSyntheticPng(width: number, height: number, noisy = false): Uint8Array {
	const crcTable = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		crcTable[n] = c >>> 0;
	}
	const crc32 = (buf: Uint8Array): number => {
		let c = 0xffffffff;
		for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
		return (c ^ 0xffffffff) >>> 0;
	};
	const chunk = (type: string, data: Uint8Array): Uint8Array => {
		const out = new Uint8Array(12 + data.length);
		const view = new DataView(out.buffer);
		view.setUint32(0, data.length, false);
		for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
		out.set(data, 8);
		view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
		return out;
	};
	const ihdr = new Uint8Array(13);
	const ihdrView = new DataView(ihdr.buffer);
	ihdrView.setUint32(0, width, false);
	ihdrView.setUint32(4, height, false);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 2; // RGB
	const rowBytes = 1 + width * 3;
	const raw = new Uint8Array(rowBytes * height);
	let seed = 0x12345678;
	for (let y = 0; y < height; y++) {
		const rowOffset = y * rowBytes;
		raw[rowOffset] = 0; // filter None
		for (let x = 0; x < width; x++) {
			const idx = rowOffset + 1 + x * 3;
			if (noisy) {
				seed ^= seed << 13;
				seed ^= seed >>> 17;
				seed ^= seed << 5;
				raw[idx] = seed & 0xff;
				raw[idx + 1] = (seed >>> 8) & 0xff;
				raw[idx + 2] = (seed >>> 16) & 0xff;
			} else {
				raw[idx] = (x * 7) & 0xff;
				raw[idx + 1] = (y * 11) & 0xff;
				raw[idx + 2] = ((x + y) * 5) & 0xff;
			}
		}
	}
	const compressed = deflateSync(raw, { level: noisy ? 1 : 6 });
	const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const chunks = [sig, chunk("IHDR", ihdr), chunk("IDAT", compressed), chunk("IEND", new Uint8Array(0))];
	const total = chunks.reduce((sum, part) => sum + part.length, 0);
	const out = new Uint8Array(total);
	let pos = 0;
	for (const part of chunks) {
		out.set(part, pos);
		pos += part.length;
	}
	return out;
}

function deterministicPayload(byteLength: number, seed: number): string {
	const buf = Buffer.allocUnsafe(byteLength);
	let x = (seed * 2654435761) >>> 0;
	for (let i = 0; i < byteLength; i += 4) {
		x ^= x << 13;
		x ^= x >>> 17;
		x ^= x << 5;
		buf.writeUInt32LE(x >>> 0, i < byteLength - 3 ? i : byteLength - 4);
	}
	return buf.toString("base64");
}

/** The clients that read image references say so in `hello`; older ones keep getting inline images (T703). */
async function openProject(clientFeatures: readonly string[] = ["transcript-image-refs"]): Promise<{ test: TestSetup; client: TestClient; projectId: string }> {
	const test = await createSetup({ terminals: false });
	cleanups.push(test.cleanup);
	const client = await TestClient.open(test.server);
	clients.push(client);
	await client.request({ type: "hello", protocolVersion: 1, client: { name: "test", version: "0", features: [...clientFeatures] } });
	const added = await client.request({ type: "projects.add", path: test.projectDir });
	if (added.type !== "projects.add") throw new Error(JSON.stringify(added));
	await client.request({
		type: "projects.configure",
		projectId: added.project.id,
		coordinatorModel: { provider: "faux", modelId: "faux-1" },
		coordinatorThinkingLevel: "low",
	});
	return { test, client, projectId: added.project.id };
}

describe("tool-result transcript images", () => {
	it("stores read-tool images by reference, serves them over /attachments, and hydrates inline base64 for the model", async () => {
		const { test, client, projectId } = await openProject();
		const shot = makeSyntheticPng(32, 24);
		const shotPath = join(test.projectDir, "screen.png");
		await writeFile(shotPath, shot);

		let seenImageBlock: { type: string; data?: string; mimeType?: string; url?: string } | undefined;
		test.faux.setResponses([
			() =>
				fauxAssistantMessage(
					[{ type: "toolCall", id: "call-read-shot", name: "read", arguments: { path: "screen.png" } }],
					{ stopReason: "toolUse" },
				),
			(context) => {
				const toolResult = context.messages.find((message) => message.role === "toolResult");
				if (toolResult && Array.isArray(toolResult.content)) {
					seenImageBlock = toolResult.content.find((block) => block.type === "image") as typeof seenImageBlock;
				}
				return fauxAssistantMessage("Inspected the screenshot.");
			},
		]);

		const view = new ViewClient(client);
		await view.start(projectId);
		const submitted = await client.request({
			type: "conversation.submit",
			projectId,
			requestId: "read-shot",
			content: "Inspect screen.png",
		});
		expect(submitted.type).toBe("conversation.submit");
		await view.waitForView((value) => value.entries.some((entry) => entryText(entry) === "Inspected the screenshot."));

		// 1. Model received the standard inline base64 ImageContent unchanged.
		expect(seenImageBlock).toBeDefined();
		expect(seenImageBlock?.type).toBe("image");
		expect(seenImageBlock?.mimeType).toBe("image/png");
		expect(seenImageBlock?.data).toBe(Buffer.from(shot).toString("base64"));
		expect(seenImageBlock?.url).toBeUndefined();

		// 2. Wire watch entry holds a small TranscriptImageRef with no inline base64 data.
		const watchRes = await client.request({ type: "conversation.watch", projectId });
		if (watchRes.type !== "conversation.watch") throw new Error(JSON.stringify(watchRes));
		const toolEntry = watchRes.view.entries.find((entry) => entry.kind === "pi.tool-result");
		expect(toolEntry).toBeDefined();
		const msg = (toolEntry?.model?.[0] as { content?: Array<Record<string, unknown>> }) ?? {};
		const ref = msg.content?.find((block) => block.type === "image") as TranscriptImageRef | undefined;
		expect(ref).toBeDefined();
		expect("data" in (ref ?? {})).toBe(false);
		expect(ref?.mimeType).toBe("image/png");
		expect(ref?.size).toBe(shot.byteLength);
		expect(ref?.url).toMatch(/^\/attachments\/[a-z0-9][a-z0-9._-]*\/[1-9][0-9]*\/[a-f0-9]{32}$/);

		// 3. Stored durable SQLite entry also holds the reference (not inline base64).
		const { conversation } = await test.server.manager.conversation(projectId);
		const durablePage = await conversation.entries({ order: "descending" }, 10, undefined, BACKGROUND_CONTEXT);
		const durableTool = durablePage.items.find((entry) => entry.kind === "pi.tool-result");
		expect(JSON.stringify(durableTool)).not.toContain(Buffer.from(shot).toString("base64"));
		expect(JSON.stringify(durableTool)).toContain(ref!.url);

		// 4. Fetching the reference URL over HTTP returns the exact stored bytes.
		const downloaded = await fetch(`${test.server.url}${ref!.url}`);
		expect(downloaded.status).toBe(200);
		expect(Buffer.from(await downloaded.arrayBuffer()).equals(shot)).toBe(true);

		// 5. Deleting the attachment file falls back cleanly to a text placeholder during hydration.
		const parsed = parseAttachmentUrl(ref!.url)!;
		const stored = await test.server.manager.files.get(parsed.projectId, parsed.conversationId, parsed.attachmentId);
		await rm(stored.path);
		const hydratedMissing = await hydrateMessageImages(
			durableTool!.model as never,
			projectId,
			test.server.manager.files,
		);
		const fallbackContent = (hydratedMissing[0] as { content: Array<{ type: string; text?: string }> }).content;
		expect(fallbackContent.some((block) => block.type === "text" && block.text?.includes("no longer available"))).toBe(true);
	});

	it("caps oversized screenshots to 2560 px and 1.5 MiB while keeping small PNGs lossless", async () => {
		const processor = await createNodePhotonImages({ worker: false });

		// Small crisp PNG stays untouched (lossless).
		const small = makeSyntheticPng(120, 80);
		const keptSmall = await prepareStoredToolImage(small, "image/png", processor);
		expect(keptSmall.mimeType).toBe("image/png");
		expect(keptSmall.bytes).toEqual(small);
		expect(keptSmall.note).toBeUndefined();

		// Oversized dimensions (> 2560 px) get downscaled to fit within 2560 px.
		const wide = makeSyntheticPng(2800, 100);
		const resizedWide = await prepareStoredToolImage(wide, "image/png", processor);
		const wideDims = probeImageDimensions(resizedWide.bytes);
		expect(wideDims).toBeDefined();
		expect(wideDims!.width).toBeLessThanOrEqual(TOOL_IMAGE_MAX_EDGE);
		expect(wideDims!.height).toBeLessThanOrEqual(TOOL_IMAGE_MAX_EDGE);
		expect(resizedWide.bytes.byteLength).toBeLessThanOrEqual(TOOL_IMAGE_MAX_BYTES);

		// Oversized bytes (> 1.5 MiB noisy PNG) get re-encoded under 1.5 MiB raw.
		const noisy = makeSyntheticPng(1100, 800, true);
		expect(noisy.byteLength).toBeGreaterThan(TOOL_IMAGE_MAX_BYTES);
		const capped = await prepareStoredToolImage(noisy, "image/png", processor);
		expect(capped.bytes.byteLength).toBeLessThanOrEqual(TOOL_IMAGE_MAX_BYTES);
		expect(capped.mimeType).toBe("image/jpeg");
	}, 30_000);

	it("keeps watch fast and tiny on a 230-image reference-stored transcript and lazily externalizes legacy inline images", async () => {
		const { test, client, projectId } = await openProject();
		const { conversation } = await test.server.manager.conversation(projectId);
		const files = test.server.manager.files;

		// Seed 230 reference-stored tool-result screenshots (simulating a long post-fix session).
		for (let i = 1; i <= 230; i++) {
			const stored = await files.putBytes(projectId, Number(conversation.id), `shot-${i}.png`, "image/png", TINY_PNG);
			const callId = `ref-call-${i}`;
			const s1 = await conversation.submit({
				type: "write",
				entry: {
					kind: "pi.assistant",
					model: [{
						role: "assistant",
						content: [{ type: "toolCall", id: callId, name: "read", arguments: { path: `shot-${i}.png` } }],
						api: "faux", provider: "faux", model: "faux-1",
						usage: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 120, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
						stopReason: "toolUse", timestamp: Date.now(),
					}],
				},
			}, BACKGROUND_CONTEXT);
			await s1.status(BACKGROUND_CONTEXT);
			const s2 = await conversation.submit({
				type: "write",
				entry: {
					kind: "pi.tool-result",
					model: [{
						role: "toolResult",
						toolCallId: callId,
						toolName: "read",
						content: [{
							type: "image",
							mimeType: stored.mimeType,
							url: stored.url,
							attachmentId: stored.id,
							size: stored.size,
							name: stored.name,
						} as never],
						isError: false,
						timestamp: Date.now(),
					}],
					data: { diagnostics: [] },
				},
			}, BACKGROUND_CONTEXT);
			await s2.status(BACKGROUND_CONTEXT);
		}

		// Also append 5 legacy inline base64 tool-result images (1 MiB each) at the tail to verify lazy externalization.
		const legacyRaw = Buffer.from(deterministicPayload(1024 * 1024, 42), "base64");
		const legacyB64 = legacyRaw.toString("base64");
		for (let i = 1; i <= 5; i++) {
			const callId = `legacy-call-${i}`;
			const s1 = await conversation.submit({
				type: "write",
				entry: {
					kind: "pi.assistant",
					model: [{
						role: "assistant",
						content: [{ type: "toolCall", id: callId, name: "read", arguments: { path: `legacy-${i}.png` } }],
						api: "faux", provider: "faux", model: "faux-1",
						usage: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 120, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
						stopReason: "toolUse", timestamp: Date.now(),
					}],
				},
			}, BACKGROUND_CONTEXT);
			await s1.status(BACKGROUND_CONTEXT);
			const s2 = await conversation.submit({
				type: "write",
				entry: {
					kind: "pi.tool-result",
					model: [{
						role: "toolResult",
						toolCallId: callId,
						toolName: "read",
						content: [{ type: "image", data: legacyB64, mimeType: "image/png" }],
						isError: false,
						timestamp: Date.now(),
					}],
					data: { diagnostics: [] },
				},
			}, BACKGROUND_CONTEXT);
			await s2.status(BACKGROUND_CONTEXT);
		}
		client.close();

		// Restart server and measure cold first watch.
		const server2 = await test.restart();
		const client2 = await TestClient.open(server2);
		clients.push(client2);
		await client2.request({ type: "hello", protocolVersion: 1, client: { name: "test", features: ["transcript-image-refs"] } });

		const t0 = performance.now();
		const watch = await client2.request({ type: "conversation.watch", projectId });
		const watchMs = performance.now() - t0;
		if (watch.type !== "conversation.watch") throw new Error(JSON.stringify(watch));

		// Windowed: 50 newest entries with `before` pointing to older history.
		expect(watch.view.entries).toHaveLength(50);
		expect(watch.view.before).toBeDefined();
		expect(watchMs).toBeLessThan(5_000);

		// Wire payload contains ZERO inline base64 tool-result images (under 100 KB total!).
		const serialized = JSON.stringify(watch);
		expect(serialized.length).toBeLessThan(100_000);
		const tailTool = [...watch.view.entries].reverse().find((entry) => entry.kind === "pi.tool-result");
		const tailBlock = ((tailTool?.model?.[0] as { content?: Array<Record<string, unknown>> })?.content ?? []).find(
			(block) => block.type === "image",
		) as TranscriptImageRef | undefined;
		expect(tailBlock?.url).toMatch(/^\/attachments\//);
		expect("data" in (tailBlock ?? {})).toBe(false);

		// Lazily extracted legacy bytes are served intact over HTTP.
		const fetched = await fetch(`${server2.url}${tailBlock!.url}`);
		expect(fetched.status).toBe(200);
		expect(Buffer.from(await fetched.arrayBuffer()).equals(legacyRaw)).toBe(true);

		// Paging older entries also sends lightweight references.
		const page = await client2.request({
			type: "conversation.page",
			projectId,
			limit: 50,
			order: "descending",
			before: watch.view.before,
		});
		if (page.type !== "conversation.page") throw new Error(JSON.stringify(page));
		expect(page.entries).toHaveLength(50);
		expect(JSON.stringify(page).length).toBeLessThan(100_000);

		// SQLite file stays small (mostly just the 5 legacy inline entries, not 230 images).
		const dbSize = (await stat(server2.manager.store.sessionPath(projectId))).size;
		expect(dbSize).toBeLessThan(15 * 1024 * 1024);
	}, 60_000);

	it("ChatFileStore.putBytes is idempotent and deduplicates identical images", async () => {
		const test = await createSetup({ terminals: false });
		cleanups.push(test.cleanup);
		const store = new ChatFileStore(test.dataDir);
		const [first, second] = await Promise.all([
			store.putBytes("proj-a", 1, "a.png", "image/png", TINY_PNG),
			store.putBytes("proj-a", 1, "b.png", "image/png", TINY_PNG),
		]);
		expect(first.id).toBe(second.id);
		expect(first.url).toBe(second.url);
		const loaded = await store.readBytes("proj-a", 1, first.id);
		expect(loaded?.bytes).toEqual(TINY_PNG);
	});
});

describe("pasted user transcript images (T625)", () => {
	it("stores pasted images by reference in SQLite and watch/page while hydrating inline base64 for the model", async () => {
		const { test, client, projectId } = await openProject();
		const firstPng = Buffer.from(deterministicPayload(1024 * 1024, 101), "base64");
		const secondPng = Buffer.from(deterministicPayload(1024 * 1024, 202), "base64");
		const firstB64 = firstPng.toString("base64");
		const secondB64 = secondPng.toString("base64");

		let seenUserImages: Array<{ type: string; data?: string; mimeType?: string; url?: string }> = [];
		test.faux.setResponses([
			(context) => {
				const user = context.messages.find((message) => message.role === "user");
				if (user && Array.isArray(user.content)) {
					seenUserImages = user.content.filter((block) => block.type === "image") as typeof seenUserImages;
				}
				return fauxAssistantMessage("Saw both pasted images.");
			},
		]);

		const view = new ViewClient(client);
		await view.start(projectId);
		const submitted = await client.request({
			type: "conversation.submit",
			projectId,
			requestId: "paste-two",
			content: [
				{ type: "text", text: "Compare these two screenshots." },
				{ type: "image", data: firstB64, mimeType: "image/png" },
				{ type: "image", data: secondB64, mimeType: "image/png" },
			],
		});
		expect(submitted.type).toBe("conversation.submit");
		await view.waitForView((value) => value.entries.some((entry) => entryText(entry) === "Saw both pasted images."));

		// 1. Model received both exact inline base64 images.
		expect(seenUserImages).toHaveLength(2);
		expect(seenUserImages[0]).toEqual({ type: "image", data: firstB64, mimeType: "image/png" });
		expect(seenUserImages[1]).toEqual({ type: "image", data: secondB64, mimeType: "image/png" });

		// 2. Wire watch payload stays tiny (references only, no multi-MiB base64).
		const watchRes = await client.request({ type: "conversation.watch", projectId });
		if (watchRes.type !== "conversation.watch") throw new Error(JSON.stringify(watchRes));
		expect(JSON.stringify(watchRes).length).toBeLessThan(100_000);
		const userEntry = watchRes.view.entries.find((entry) => entry.kind === "pi.user");
		expect(userEntry).toBeDefined();
		const userContent = ((userEntry?.model?.[0] as { content?: Array<Record<string, unknown>> })?.content ?? []);
		const refs = userContent.filter((block) => block.type === "image") as TranscriptImageRef[];
		expect(refs).toHaveLength(2);
		for (const ref of refs) {
			expect("data" in ref).toBe(false);
			expect(ref.url).toMatch(/^\/attachments\/[a-z0-9][a-z0-9._-]*\/[1-9][0-9]*\/[a-f0-9]{32}$/);
		}

		// 3. Durable SQLite entry stores references (not inline base64).
		const { conversation } = await test.server.manager.conversation(projectId);
		const durablePage = await conversation.entries({ order: "descending" }, 10, undefined, BACKGROUND_CONTEXT);
		const durableUser = durablePage.items.find((entry) => entry.kind === "kemiri.owner-chat");
		expect(durableUser).toBeDefined();
		const durableJson = JSON.stringify(durableUser);
		expect(durableJson).not.toContain(firstB64.slice(0, 64));
		expect(durableJson).not.toContain(secondB64.slice(0, 64));
		expect(durableJson).toContain(refs[0]!.url);
		expect(durableJson).toContain(refs[1]!.url);

		// 4. conversation.page also sends references only, and HTTP returns exact original bytes.
		const pageRes = await client.request({ type: "conversation.page", projectId, limit: 10, order: "descending" });
		if (pageRes.type !== "conversation.page") throw new Error(JSON.stringify(pageRes));
		expect(JSON.stringify(pageRes).length).toBeLessThan(100_000);
		const fetchedFirst = await fetch(`${test.server.url}${refs[0]!.url}`);
		const fetchedSecond = await fetch(`${test.server.url}${refs[1]!.url}`);
		expect(fetchedFirst.status).toBe(200);
		expect(fetchedSecond.status).toBe(200);
		expect(Buffer.from(await fetchedFirst.arrayBuffer()).equals(firstPng)).toBe(true);
		expect(Buffer.from(await fetchedSecond.arrayBuffer()).equals(secondPng)).toBe(true);
	}, 20_000);

	it("lazily externalizes legacy inline pasted images in pi.user entries on watch and page", async () => {
		const { test, client, projectId } = await openProject();
		const { conversation } = await test.server.manager.conversation(projectId);
		const legacyRaw = Buffer.from(deterministicPayload(1024 * 1024, 303), "base64");
		const legacyB64 = legacyRaw.toString("base64");

		const written = await conversation.submit({
			type: "write",
			entry: {
				kind: "kemiri.owner-chat",
				model: [{
					role: "user",
					content: [
						{ type: "text", text: "Legacy pasted screenshot" },
						{ type: "image", data: legacyB64, mimeType: "image/png" },
					],
					timestamp: Date.now(),
				}],
			},
		}, BACKGROUND_CONTEXT);
		await written.status(BACKGROUND_CONTEXT);

		const watchRes = await client.request({ type: "conversation.watch", projectId });
		if (watchRes.type !== "conversation.watch") throw new Error(JSON.stringify(watchRes));
		expect(JSON.stringify(watchRes).length).toBeLessThan(100_000);
		const userEntry = watchRes.view.entries.find((entry) => entry.kind === "pi.user");
		const ref = ((userEntry?.model?.[0] as { content?: Array<Record<string, unknown>> })?.content ?? []).find(
			(block) => block.type === "image",
		) as TranscriptImageRef | undefined;
		expect(ref?.url).toMatch(/^\/attachments\//);
		expect("data" in (ref ?? {})).toBe(false);

		const pageRes = await client.request({ type: "conversation.page", projectId, limit: 10, order: "descending" });
		if (pageRes.type !== "conversation.page") throw new Error(JSON.stringify(pageRes));
		expect(JSON.stringify(pageRes).length).toBeLessThan(100_000);

		const fetched = await fetch(`${test.server.url}${ref!.url}`);
		expect(fetched.status).toBe(200);
		expect(Buffer.from(await fetched.arrayBuffer()).equals(legacyRaw)).toBe(true);
	}, 20_000);

	it("forwards pasted images to workers by reference without copying base64 into worker SQLite or duplicating files", async () => {
		const { test, client, projectId } = await openProject();
		await client.request({
			type: "projects.configure",
			projectId,
			workerModels: [{ provider: "faux", modelId: "faux-1" }],
		});
		const pastedPng = makeSyntheticPng(40, 30);
		const pastedB64 = Buffer.from(pastedPng).toString("base64");

		let workerSeenImage: { type: string; data?: string; mimeType?: string; url?: string } | undefined;
		let spawned = false;
		const reply = (context: { messages: ReadonlyArray<{ role: string; content: unknown }> }) => {
			const textOf = (content: unknown) =>
				typeof content === "string"
					? content
					: Array.isArray(content)
						? content.filter((b): b is { type: "text"; text: string } => typeof b === "object" && b !== null && (b as { type?: unknown }).type === "text").map((b) => b.text).join("\n")
						: "";
			const firstUser = context.messages.find((message) => message.role === "user");
			if (textOf(firstUser?.content).includes("Inspect the pasted image.")) {
				if (firstUser && Array.isArray(firstUser.content)) {
					workerSeenImage = firstUser.content.find((block) => block.type === "image") as typeof workerSeenImage;
				}
				return fauxAssistantMessage("Worker saw the image.");
			}
			const lastUser = [...context.messages].reverse().find((message) => message.role === "user");
			if (textOf(lastUser?.content).includes("[worker img-worker reported]")) {
				return fauxAssistantMessage("Worker reported back.");
			}
			if (!spawned) {
				spawned = true;
				return fauxAssistantMessage(
					[{
						type: "toolCall",
						id: "call-spawn-img",
						name: "worker_spawn",
						arguments: { id: "img-worker", task: "Inspect the pasted image.", includeImages: true, isolation: "shared" },
					}],
					{ stopReason: "toolUse" },
				);
			}
			return fauxAssistantMessage("Spawned worker.");
		};
		test.faux.setResponses([reply, reply, reply, reply]);

		const view = new ViewClient(client);
		await view.start(projectId);
		const submitted = await client.request({
			type: "conversation.submit",
			projectId,
			requestId: "forward-img",
			content: [
				{ type: "text", text: "Send this screenshot to a worker." },
				{ type: "image", data: pastedB64, mimeType: "image/png" },
			],
		});
		expect(submitted.type).toBe("conversation.submit");
		await view.waitForView((value) => value.entries.some((entry) => entryText(entry) === "Worker reported back."));

		// 1. Worker model received the exact hydrated inline base64 image.
		expect(workerSeenImage).toEqual({ type: "image", data: pastedB64, mimeType: "image/png" });

		// 2. Worker watch and durable SQLite entry hold the coordinator's TranscriptImageRef (zero inline base64).
		const { conversation: coordinatorConv } = await test.server.manager.conversation(projectId);
		const { conversation: workerConv } = await test.server.manager.workerConversation(projectId, "img-worker");
		const workerWatch = await client.request({ type: "conversation.watch", projectId, workerId: "img-worker" });
		if (workerWatch.type !== "conversation.watch") throw new Error(JSON.stringify(workerWatch));
		const workerUserEntry = workerWatch.view.entries.find((entry) => entry.kind === "pi.user");
		const workerRef = ((workerUserEntry?.model?.[0] as { content?: Array<Record<string, unknown>> })?.content ?? []).find(
			(block) => block.type === "image",
		) as TranscriptImageRef | undefined;
		expect(workerRef).toBeDefined();
		expect("data" in (workerRef ?? {})).toBe(false);
		expect(workerRef?.url).toContain(`/attachments/${projectId}/${coordinatorConv.id}/`);

		const workerDurable = await workerConv.entries({ order: "descending" }, 10, undefined, BACKGROUND_CONTEXT);
		expect(JSON.stringify(workerDurable.items)).not.toContain(pastedB64);

		// 3. No attachment directory was created for the worker (no duplicate copy on disk).
		await expect(stat(test.server.manager.files.directory(projectId, Number(workerConv.id)))).rejects.toThrow();
	}, 20_000);
});

describe("transcript images across client versions (T703)", () => {
	const pasted = Buffer.from(deterministicPayload(64 * 1024, 404), "base64");
	const pastedB64 = pasted.toString("base64");

	async function writeUserImage(test: TestSetup, projectId: string, block: Record<string, unknown>) {
		const { conversation } = await test.server.manager.conversation(projectId);
		const written = await conversation.submit({
			type: "write",
			entry: { kind: "kemiri.owner-chat", model: [{ role: "user", content: [{ type: "text", text: "Screenshot" }, block as never], timestamp: Date.now() }] },
		}, BACKGROUND_CONTEXT);
		await written.status(BACKGROUND_CONTEXT);
	}

	const imageBlocks = (entry: EntryRecord | undefined) =>
		((entry?.model?.[0] as { content?: Array<Record<string, unknown>> } | undefined)?.content ?? []).filter(block => block.type === "image");

	it("gives a client without transcript-image-refs the stored image inline, on watch and page", async () => {
		const { test, client, projectId } = await openProject([]);
		const stored = await test.server.manager.files.putBytes(projectId, 1, "pasted.png", "image/png", pasted);
		await writeUserImage(test, projectId, { type: "image", mimeType: "image/png", url: stored.url, attachmentId: stored.id, size: stored.size, name: stored.name });

		const watch = await client.request({ type: "conversation.watch", projectId });
		if (watch.type !== "conversation.watch") throw new Error(JSON.stringify(watch));
		expect(imageBlocks(watch.view.entries.find(entry => entry.kind === "pi.user"))).toEqual([{ type: "image", data: pastedB64, mimeType: "image/png" }]);

		const page = await client.request({ type: "conversation.page", projectId, limit: 10, order: "descending" });
		if (page.type !== "conversation.page") throw new Error(JSON.stringify(page));
		expect(imageBlocks(page.entries.find(entry => entry.kind === "pi.user"))).toEqual([{ type: "image", data: pastedB64, mimeType: "image/png" }]);
	}, 20_000);

	it("leaves legacy inline images inline and writes no attachment for a client without transcript-image-refs", async () => {
		const { test, client, projectId } = await openProject([]);
		const put = spyOn(test.server.manager.files, "putBytes");
		await writeUserImage(test, projectId, { type: "image", data: pastedB64, mimeType: "image/png" });
		const watch = await client.request({ type: "conversation.watch", projectId });
		if (watch.type !== "conversation.watch") throw new Error(JSON.stringify(watch));
		expect(imageBlocks(watch.view.entries.find(entry => entry.kind === "pi.user"))).toEqual([{ type: "image", data: pastedB64, mimeType: "image/png" }]);
		expect(put).not.toHaveBeenCalled();
	}, 20_000);

	it("says an image is gone, in text, when its file was removed", async () => {
		const { test, client, projectId } = await openProject([]);
		const stored = await test.server.manager.files.putBytes(projectId, 1, "gone.png", "image/png", pasted);
		await writeUserImage(test, projectId, { type: "image", mimeType: "image/png", url: stored.url, attachmentId: stored.id, size: stored.size, name: stored.name });
		await rm(stored.path);
		const watch = await client.request({ type: "conversation.watch", projectId });
		if (watch.type !== "conversation.watch") throw new Error(JSON.stringify(watch));
		const content = (watch.view.entries.find(entry => entry.kind === "pi.user")?.model?.[0] as { content: Array<{ type: string; text?: string }> }).content;
		expect(content.at(-1)).toEqual({ type: "text", text: "[Image attachment gone.png is no longer available.]" });
	}, 20_000);

	it("keeps the inline image and still answers when an attachment cannot be written", async () => {
		const { test, client, projectId } = await openProject();
		spyOn(test.server.manager.files, "putBytes").mockRejectedValue(Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }));
		await writeUserImage(test, projectId, { type: "image", data: pastedB64, mimeType: "image/png" });

		const watch = await client.request({ type: "conversation.watch", projectId });
		if (watch.type !== "conversation.watch") throw new Error(JSON.stringify(watch));
		expect(imageBlocks(watch.view.entries.find(entry => entry.kind === "pi.user"))).toEqual([{ type: "image", data: pastedB64, mimeType: "image/png" }]);
		const page = await client.request({ type: "conversation.page", projectId, limit: 10, order: "descending" });
		if (page.type !== "conversation.page") throw new Error(JSON.stringify(page));
		expect(imageBlocks(page.entries.find(entry => entry.kind === "pi.user"))).toEqual([{ type: "image", data: pastedB64, mimeType: "image/png" }]);
	}, 20_000);

	it("externalizes the same legacy image once the disk accepts writes again", async () => {
		const { test, client, projectId } = await openProject();
		const put = spyOn(test.server.manager.files, "putBytes").mockRejectedValueOnce(new Error("EROFS"));
		await writeUserImage(test, projectId, { type: "image", data: pastedB64, mimeType: "image/png" });
		const first = await client.request({ type: "conversation.page", projectId, limit: 10, order: "descending" });
		if (first.type !== "conversation.page") throw new Error(JSON.stringify(first));
		expect(imageBlocks(first.entries.find(entry => entry.kind === "pi.user"))[0]).toHaveProperty("data");
		const second = await client.request({ type: "conversation.page", projectId, limit: 10, order: "descending" });
		if (second.type !== "conversation.page") throw new Error(JSON.stringify(second));
		expect(imageBlocks(second.entries.find(entry => entry.kind === "pi.user"))[0]).toHaveProperty("url");
		expect(put).toHaveBeenCalledTimes(2);
	}, 20_000);
});
