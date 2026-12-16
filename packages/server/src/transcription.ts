import { readFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { connect } from "node:net";
import { writeJsonFile } from "./fs-json.ts";
import { join } from "node:path";

const format = { contentType: "audio/wav", sampleRate: 16000, channels: 1, bitsPerSample: 16 };
const bytesPerSecond = format.sampleRate * 2;
const maxBytes = 4 * 1024 * 1024;
const maxSeconds = 120;

type Engine = { endpoint: URL; model: string; responseFormat?: "json" | "verbose_json"; autoOnly?: boolean };
type Settings = Engine | "not_configured" | "invalid_configuration";

function parseEngine(raw: string): Engine | undefined {
	try {
		const { url, model, responseFormat = "verbose_json", autoOnly = false } = JSON.parse(raw);
		const endpoint = new URL(url);
		// No DNS, credentials, query secrets or remote adapters.
		if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" || endpoint.username ||
			endpoint.password || endpoint.search || endpoint.hash || typeof model !== "string" || !model.trim() ||
			!["json", "verbose_json"].includes(responseFormat) || typeof autoOnly !== "boolean") return;
		return { endpoint, model: model.trim(), responseFormat, autoOnly };
	} catch { return; }
}

export async function transcriptionSettings(configDir: string): Promise<Settings> {
	try {
		return parseEngine(await readFile(join(configDir, "transcription.json"), "utf8")) ?? "invalid_configuration";
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOENT" ? "not_configured" : "invalid_configuration";
	}
}

function engineConfig({ endpoint, model, responseFormat, autoOnly }: Engine) {
	return { url: endpoint.href, model, responseFormat, autoOnly };
}

export async function speechService(configDir: string) {
	let settings = await transcriptionSettings(configDir);
	let lastError: string | undefined;
	return async (request: Request) => {
		if (new URL(request.url).pathname === "/transcription/settings") {
			if (request.method !== "POST") return new Response(null, { status: 405 });
			const engine = parseEngine(await request.text());
			if (!engine) return Response.json({ error: { code: "invalid_configuration" } }, { status: 400 });
			await writeJsonFile(join(configDir, "transcription.json"), engineConfig(engine));
			settings = engine;
			lastError = undefined;
			return handleTranscription(new Request(request.url), engine);
		}
		const current = settings;
		return handleTranscription(request, current, 120_000, lastError, error => {
			if (settings === current) lastError = error;
		});
	};
}

// Probe the listener, not the model: opening settings must not load a model or submit audio.
function listening(endpoint: URL): Promise<boolean> {
	return new Promise(resolve => {
		const socket = connect(Number(endpoint.port || 80), endpoint.hostname);
		function finish(available: boolean) {
			socket.destroy();
			resolve(available);
		}
		socket.setTimeout(1000, () => finish(false));
		socket.once("connect", () => finish(true));
		socket.once("error", () => finish(false));
	});
}

class RecordingError extends Error {
	constructor(readonly status: number, code: string) { super(code); }
}

async function readRecording(request: Request) {
	if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== format.contentType)
		throw new RecordingError(415, "expected_wav");
	const tooLarge = new RecordingError(413, "recording_too_large");
	if (Number(request.headers.get("content-length")) > maxBytes) throw tooLarge;
	const chunks: Uint8Array[] = [];
	let size = 0;
	if (request.body) for await (const chunk of request.body) {
		size += chunk.length;
		if (size > maxBytes) throw tooLarge;
		chunks.push(chunk);
	}
	// Accept only a canonical 44-byte PCM header, no other chunks or trailing data.
	const wav = Buffer.concat(chunks);
	const samples = size - 44;
	if (samples <= 0 || samples % 2 || wav.toString("latin1", 0, 4) !== "RIFF" || wav.readUInt32LE(4) !== size - 8 ||
		wav.toString("latin1", 8, 16) !== "WAVEfmt " || wav.readUInt32LE(16) !== 16 ||
		wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== format.channels ||
		wav.readUInt32LE(24) !== format.sampleRate || wav.readUInt32LE(28) !== bytesPerSecond ||
		wav.readUInt16LE(32) !== 2 || wav.readUInt16LE(34) !== format.bitsPerSample ||
		wav.toString("latin1", 36, 40) !== "data" || wav.readUInt32LE(40) !== samples)
		throw new RecordingError(400, "invalid_wav");
	if (samples > maxSeconds * bytesPerSecond) throw new RecordingError(413, "recording_too_long");
	return { wav, durationMs: samples * 1000 / bytesPerSecond };
}

async function transcribe(engine: Engine, wav: Buffer<ArrayBuffer>, language: string, signal: AbortSignal) {
	const form = new FormData();
	form.set("file", new Blob([wav], { type: format.contentType }), "recording.wav");
	form.set("model", engine.model);
	form.set("response_format", engine.responseFormat ?? "verbose_json");
	if (language !== "auto") form.set("language", language);
	const multipart = new Response(form);
	const contentType = multipart.headers.get("content-type")!;
	const body = Buffer.from(await multipart.arrayBuffer());
	signal.throwIfAborted();
	// Bun fetch can inherit HTTP_PROXY even for loopback. Use a direct connection and never follow redirects.
	return new Promise<{ text: string; language: string | null }>((resolve, reject) => {
		const post = httpRequest(engine.endpoint, {
			method: "POST", agent: false, signal,
			headers: { "content-type": contentType, "content-length": body.length },
		}, async response => {
			try {
				if (response.statusCode === 404) throw new RecordingError(502, "engine_not_found");
				if (response.statusCode !== 200) throw new Error();
				let size = 0;
				const chunks: Buffer[] = [];
				for await (const chunk of response) {
					size += chunk.length;
					if (size > 1024 * 1024) throw new Error();
					chunks.push(chunk);
				}
				const result = JSON.parse(Buffer.concat(chunks).toString());
				if (typeof result.text !== "string") throw new Error();
				resolve({ text: result.text, language: typeof result.language === "string" ? result.language : null });
			} catch (error) {
				response.destroy();
				reject(error);
			}
		});
		post.on("error", reject);
		post.end(body);
	});
}

export async function handleTranscription(request: Request, settings: Settings, timeoutMs = 120_000, lastError?: string, report?: (error?: string) => void): Promise<Response> {
	const started = performance.now();
	const languages = typeof settings !== "string" && settings.autoOnly ? ["auto"] : ["auto", "ro", "en"];
	const failure = (status: number, code: string) => Response.json({ error: { code } }, { status });
	if (request.method === "GET") {
		if (typeof settings === "string") return Response.json({ available: false, reason: settings });
		const available = await listening(settings.endpoint);
		return Response.json({ available, ...(!available && { reason: "engine_offline" }),
			engine: engineConfig(settings), lastError, format, maxBytes, maxSeconds,
			languages, timeoutMs });
	}
	if (request.method !== "POST") return failure(405, "method_not_allowed");
	if (typeof settings === "string") return failure(503, settings);
	const params = new URL(request.url).searchParams;
	const requestId = params.get("requestId");
	const language = params.get("language") ?? "auto";
	if (!requestId || !/^[a-zA-Z0-9_-]{1,128}$/.test(requestId) || !languages.includes(language))
		return failure(400, "bad_request");
	try {
		const { wav, durationMs } = await readRecording(request);
		const timeout = AbortSignal.timeout(timeoutMs);
		try {
			const result = await transcribe(settings, wav, language, AbortSignal.any([request.signal, timeout]));
			report?.();
			return Response.json({ requestId, ...result, durationMs, elapsedMs: Math.round(performance.now() - started) });
		} catch (error) {
			if (!request.signal.aborted) report?.(error instanceof RecordingError ? error.message : timeout.aborted ? "engine_timeout" : "engine_failed");
			return timeout.aborted ? failure(504, "engine_timeout") : failure(502, "engine_failed");
		}
	} catch (error) {
		return error instanceof RecordingError ? failure(error.status, error.message) : failure(400, "upload_failed");
	}
}
