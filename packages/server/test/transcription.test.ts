import { createModels } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider, fauxText } from "@earendil-works/pi-ai/providers/faux";
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { authSecret } from "../src/device-auth.ts";
import { handleTranscription, speechService, tidyTimeoutMs, transcriptionSettings } from "../src/transcription.ts";
import { createSetup } from "./support.ts";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function recording(seconds = 1) {
	const wav = Buffer.alloc(44 + 32000 * seconds);
	wav.write("RIFF");
	wav.writeUInt32LE(wav.length - 8, 4);
	wav.write("WAVEfmt ", 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(16000, 24);
	wav.writeUInt32LE(32000, 28);
	wav.writeUInt16LE(2, 32);
	wav.writeUInt16LE(16, 34);
	wav.write("data", 36);
	wav.writeUInt32LE(wav.length - 44, 40);
	return wav;
}

function engine(fetch: (request: Request) => Response | Promise<Response>) {
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
	cleanups.push(() => server.stop(true));
	return { endpoint: new URL("/v1/audio/transcriptions", server.url), model: "local-test" };
}

async function directory() {
	const path = await mkdtemp(join(tmpdir(), "speech-"));
	cleanups.push(() => rm(path, { recursive: true, force: true }));
	return path;
}

function take(body: BodyInit = recording(), language = "auto", type = "audio/wav") {
	return new Request(`http://localhost/transcription?requestId=take-1&language=${language}`, {
		method: "POST", body, headers: { "content-type": type },
	});
}

test("device-authenticated discovery and transcription leave no recording on disk", async () => {
	const received: FormData[] = [];
	const { endpoint, model } = engine(async request => {
		if (request.headers.get("content-type") === "application/json") return new Response(null, { status: 404 });
		received.push(await request.formData());
		return Response.json({ text: "Bună", language: received.at(-1)?.get("language") ?? "ro", ignored: "private" });
	});
	const configDir = await directory();

	const { server, dataDir, cleanup } = await createSetup({ auth: { mode: "required" }, configDir, terminals: false });
	cleanups.push(cleanup);
	const url = `${server.url}/transcription`;
	const grant = server.auth.bootstrap();
	const { credentials } = await server.auth.redeem({ grantId: grant.requestId, secret: grant.secret,
		claimId: "a".repeat(32), claimSecret: authSecret("aiki_c1"), label: "Test device", platform: "android" }, "loopback", true);
	const headers = { authorization: `Bearer ${credentials!.accessToken}`, "content-type": "audio/wav" };
	const post = { method: "POST", body: recording(), headers };
	expect((await fetch(url)).status).toBe(401);
	expect((await fetch(url, { ...post, headers: {} })).status).toBe(401);
	expect((await fetch(url, { headers: { ...headers, origin: "https://example.org" } })).status).toBe(403);
	const settings = `${url}/settings`;
	const save = { method: "POST", body: JSON.stringify({ url: endpoint, model, autoLanguages: ["ro", "en"] }),
		headers: { ...headers, "content-type": "application/json" } };
	expect(await (await fetch(url, { headers })).json()).toMatchObject({ reason: "not_configured" });
	expect((await fetch(settings, { ...save, headers: {} })).status).toBe(401);
	expect((await fetch(settings, { ...save, headers: { ...headers, origin: "https://example.org" } })).status).toBe(403);
	expect((await fetch(settings, save)).status).toBe(200);
	expect((await fetch(settings, { ...save, body: JSON.stringify({ url: "https://example.org", model }) })).status).toBe(400);
	expect(await transcriptionSettings(configDir)).toMatchObject({ model, endpoint });
	const other = await createSetup({ auth: { mode: "required" }, terminals: false });
	cleanups.push(other.cleanup);
	expect((await fetch(`${other.server.url}/transcription/settings`, save)).ok).toBe(false);
	const capability = await fetch(url, { headers });
	expect(capability.headers.get("cache-control")).toBe("no-store");
	expect(await capability.json()).toMatchObject({ available: true, engine: { url: endpoint.href, model }, maxSeconds: 120 });
	const files = async () => (await readdir(dataDir, { recursive: true })).sort();
	const before = await files();
	for (const language of ["auto", "ro", "en"]) {
		const response = await fetch(`${url}?requestId=take-${language}&language=${language}`, post);
		expect(await response.json()).toEqual({ requestId: `take-${language}`, durationMs: 1000, elapsedMs: expect.any(Number), text: "Bună", language: language === "auto" ? "ro" : language });
		const form = received.at(-1)!;
		expect(form.get("language")).toBe(language === "auto" ? null : language);
		expect(form.get("model")).toBe(model);
		expect(form.get("response_format")).toBe("verbose_json");
		expect(Buffer.from(await (form.get("file") as File).arrayBuffer())).toEqual(post.body);
	}
	expect((await fetch(`${url}?requestId=large`, { ...post, body: recording(121) })).status).toBe(413);
	expect(await files()).toEqual(before);
	await server.auth.revoke(credentials!.sessionId);
	expect((await fetch(url, post)).status).toBe(403);
	expect((await fetch(settings, save)).status).toBe(403);
	server.auth.setMode("optional");
	expect((await fetch(settings, { ...save, headers: {} })).status).toBe(401);
	expect((await fetch(url)).status).toBe(401);
	// Like attachments, speech routes need no device token when authentication is off. Origin checks stay.
	server.auth.setMode("off");
	expect((await fetch(url)).status).toBe(200);
	expect((await fetch(settings, { ...save, headers: {} })).status).toBe(200);
	expect((await fetch(`${url}?requestId=take-off`, { ...post, headers: { "content-type": "audio/wav" } })).status).toBe(200);
	expect((await fetch(url, { headers: { origin: "https://example.org" } })).status).toBe(403);
	expect(received).toHaveLength(4);
});

test("settings report a missing endpoint without storing its response or blocking recovery", async () => {
	const path = await directory();
	let missing = true;
	const { endpoint, model } = engine(() => missing
		? new Response("private diagnostics", { status: 404 }) : Response.json({ text: "hello" }));
	const handle = await speechService(path);
	const url = "http://localhost/transcription";
	const read = async () => (await handle(new Request(url))).json();
	const settings = { url: endpoint, model, responseFormat: "json", autoOnly: true };
	await handle(new Request(`${url}/settings`, { method: "POST", body: JSON.stringify(settings) }));
	expect((await handle(take())).status).toBe(502);
	const discovery = await read();
	expect(discovery).toMatchObject({ lastError: "engine_not_found", languages: ["auto"], engine: { responseFormat: "json" } });
	expect(JSON.stringify(discovery)).not.toContain("private diagnostics");
	missing = false;
	expect((await handle(take())).status).toBe(200);
	expect(await read()).not.toHaveProperty("lastError");
});

test("JSON-only local adapters advertise automatic detection and receive the loaded model name", async () => {
	const path = await directory();
	for (const model of ["turbo", "paraFloat"]) {
		const { endpoint } = engine(async request => {
			if (request.headers.get("content-type") === "application/json") return new Response(null, { status: 404 });
			const form = await request.formData();
			return form.get("model") === model && form.get("response_format") === "json" && !form.has("language")
				? Response.json({ text: "test" }) : new Response(null, { status: 400 });
		});
		await writeFile(join(path, "transcription.json"), JSON.stringify({ url: endpoint, model, responseFormat: "json", autoOnly: true }));
		const settings = await transcriptionSettings(path);
		const discovery = await handleTranscription(new Request("http://localhost/transcription"), settings);
		expect(await discovery.json()).toMatchObject({ available: true, languages: ["auto"], engine: { model } });
		expect((await handleTranscription(take(recording(), "ro"), settings)).status).toBe(400);
		expect(await (await handleTranscription(take(), settings)).json()).toMatchObject({ text: "test", language: null });
	}
});

test("unconfigured, remote and offline destinations disable discovery", async () => {
	const path = await directory();
	const discover = async () => (await handleTranscription(new Request("http://localhost/transcription"), await transcriptionSettings(path))).json();
	expect(await discover()).toMatchObject({ available: false, reason: "not_configured" });
	for (const url of ["https://example.org/", "http://example.org/", "http://127.0.0.1:1/"]) {
		await writeFile(join(path, "transcription.json"), JSON.stringify({ url, model: "test" }));
		expect(await discover()).toMatchObject({ available: false });
	}
});

test("check bytes and actual duration before contacting the engine", async () => {
	let calls = 0;
	const settings = engine(() => { calls++; return Response.json({ text: "ok" }); });
	const oversized = recording(132);
	const stream = new ReadableStream({ start(c) { c.enqueue(oversized); c.close(); } });
	const forged = recording(121);
	forged.writeUInt32LE(2, 40);
	for (const request of [take(oversized), take(stream), take(recording(121))])
		expect((await handleTranscription(request, settings)).status).toBe(413);
	for (const request of [take(forged), take("bad"), take(recording(), "fr")])
		expect((await handleTranscription(request, settings)).status).toBe(400);
	expect((await handleTranscription(take(recording(), "auto", "audio/webm"), settings)).status).toBe(415);
	expect(calls).toBe(0);
	expect(await (await handleTranscription(take(recording(120)), settings)).json()).toMatchObject({ language: null, durationMs: 120000 });
});

test("engine timeout, redacted failure and no redirect or retry", async () => {
	let calls = 0;
	const settings = engine(async request => {
		calls++;
		await request.arrayBuffer();
		if (calls === 1) await Bun.sleep(300);
		if (calls === 2) return Response.redirect(request.url, 307);
		return new Response("secret", { status: 500 });
	});
	expect((await handleTranscription(take(), settings, 80)).status).toBe(504);
	for (let i = 0; i < 2; i++)
		expect(await (await handleTranscription(take(), settings)).json()).toEqual({ error: { code: "engine_failed" } });
	expect(calls).toBe(3);
});

test("cleanup reserves startup time and scales continuously up to 30 seconds", () => {
	expect(tidyTimeoutMs(" Bună,  lume!\n")).toBe(2080);
	expect(tidyTimeoutMs("word ".repeat(300))).toBe(14_000);
	expect(tidyTimeoutMs("word ".repeat(300), 6)).toBe(20_000);
	expect(tidyTimeoutMs("word ".repeat(300), 10)).toBe(30_000);
});

test("speech settings default to neutral automatic language only with cleanup off", async () => {
	const { endpoint, model } = engine(() => Response.json({ text: "hello" }));
	const dir = await directory();
	const service = await speechService(dir);
	const saved = await (await service(new Request("http://localhost/transcription/settings", {
		method: "POST", body: JSON.stringify({ url: endpoint, model }),
	}))).json();
	expect(saved).toMatchObject({ languages: ["auto"], engine: { tidy: false, tidyModel: "", autoOnly: true, responseFormat: "verbose_json" } });
	expect(JSON.stringify(saved.engine)).not.toMatch(/gemma|ro"|"en"/);
	const response = await service(take());
	expect(response.headers.has("X-Kemiri-Tidying")).toBe(false);
	expect(await response.json()).toMatchObject({ text: "hello" });
	// Cleanup needs a model, and a pair alone enables manual languages.
	const save = (extra: object) => service(new Request("http://localhost/transcription/settings", {
		method: "POST", body: JSON.stringify({ url: endpoint, model, ...extra }),
	}));
	expect((await save({ tidy: true })).status).toBe(400);
	expect((await save({ tidy: true, tidyModel: "local" })).status).toBe(200);
	expect(await (await save({ autoLanguages: ["de", "fr"] })).json()).toMatchObject({ languages: ["auto", "de", "fr"] });
	expect(await (await save({})).json()).toMatchObject({ languages: ["auto", "de", "fr"], engine: { autoLanguages: ["de", "fr"] } });
	for (const autoLanguages of [["ro"], ["en", "ro", "en"]]) expect((await save({ autoLanguages })).status).toBe(400);
	expect(await (await save({ autoLanguages: ["ro", "en", "fr"] })).json()).toMatchObject({ languages: ["auto", "ro", "en", "fr"] });
});

test("existing files keep their saved settings and files from before the neutral defaults keep their old behaviour", async () => {
	const { endpoint, model } = engine(() => Response.json({ text: "hello" }));
	const dir = await directory();
	const path = join(dir, "transcription.json");
	const saved = { url: endpoint.href, model, tidy: true, tidyProvider: "", tidyModel: "my-local-model", tidySecondsPer100Words: 6, responseFormat: "json", autoOnly: false, autoLanguages: ["ro", "en"] };
	await writeFile(path, JSON.stringify(saved));
	await speechService(dir);
	expect(JSON.parse(await Bun.file(path).text())).toEqual(saved);
	expect(await transcriptionSettings(dir)).toMatchObject({ tidy: true, tidyModel: "my-local-model", autoLanguages: ["ro", "en"], autoOnly: false });

	// A file that left tidy, the cleanup model and languages unset used the old defaults. Make them explicit once.
	const minimal = { url: endpoint.href, model, tidyProvider: "anthropic", tidyModel: "claude-example", tidy: false };
	await writeFile(path, JSON.stringify(minimal));
	const service = await speechService(dir);
	expect(JSON.parse(await Bun.file(path).text())).toEqual({ ...minimal, autoOnly: false, autoLanguages: ["ro", "en"] });
	expect(await (await service(new Request("http://localhost/transcription"))).json()).toMatchObject({
		languages: ["auto", "ro", "en"], engine: { tidy: false, tidyModel: "claude-example", tidyProvider: "anthropic" } });
	await writeFile(path, JSON.stringify({ url: endpoint.href, model }));
	await speechService(dir);
	expect(JSON.parse(await Bun.file(path).text())).toEqual({ url: endpoint.href, model, tidy: true, tidyModel: "gemma4-e4b", autoOnly: false, autoLanguages: ["ro", "en"] });
	expect(await transcriptionSettings(dir)).toMatchObject({ tidy: true, tidyModel: "gemma4-e4b", autoLanguages: ["ro", "en"] });
});

test("the cleanup prompt does not assume particular languages", async () => {
	const prompts: string[] = [];
	const { endpoint, model } = engine(async req => {
		if (new URL(req.url).pathname !== "/v1/chat/completions") return Response.json({ text: "Hello there my friend." });
		prompts.push((await req.json()).messages[0].content);
		return Response.json({ choices: [{ finish_reason: "stop", message: { content: "Hello there my friend." } }] });
	});
	await (await handleTranscription(take(), { endpoint, model, tidy: true, tidyModel: "local" })).json();
	expect(prompts).toHaveLength(1);
	expect(prompts[0]).not.toMatch(/Romanian|Trimite/);
});

test("speech settings use same-origin local cleanup when enabled, preserve the original and allow opt-out", async () => {
	const raw = " Trimite, trimite mesajul mâine.\n";
	const edits: unknown[] = [];
	const { endpoint, model } = engine(async req => {
		if (new URL(req.url).pathname !== "/v1/chat/completions") return Response.json({ text: raw });
		edits.push(await req.json());
		return Response.json({ choices: [{ finish_reason: "stop", message: { content: "Trimite mesajul mâine." } }] });
	});
	const dir = await directory();
	const service = await speechService(dir);
	const save = (extra: object) => service(new Request("http://localhost/transcription/settings", {
		method: "POST", body: JSON.stringify({ url: endpoint, model, ...extra }),
	}));
	expect((await save({ tidy: true, tidyModel: " " })).status).toBe(400);
	for (const tidySecondsPer100Words of [0, 11, 1.5, "4", null])
		expect((await save({ tidySecondsPer100Words })).status).toBe(400);
	expect(await (await save({ tidy: true, tidyModel: "gemma4-e4b" })).json()).toMatchObject({ engine: { tidy: true, tidyModel: "gemma4-e4b", tidySecondsPer100Words: 4 } });
	expect(await (await service(take())).json()).toMatchObject({ text: "Trimite mesajul mâine.", original: raw });
	await save({ tidy: true, tidyModel: "local", tidySecondsPer100Words: 7 });
	expect(await transcriptionSettings(dir)).toMatchObject({ tidySecondsPer100Words: 7 });
	const response = await service(take());
	expect(response.headers.get("X-Kemiri-Tidying")).toBe("1");
	await response.json();
	await save({ tidy: false });
	const restarted = await speechService(dir);
	const untidied = await restarted(take());
	expect(untidied.headers.has("X-Kemiri-Tidying")).toBe(false);
	expect(await untidied.json()).toMatchObject({ text: raw });
	expect(edits).toMatchObject([{ model: "gemma4-e4b" }, { model: "local" }]);
	expect(edits).toHaveLength(2);
});

test("cleanup rejects answers, truncation, changed numbers or negatives, redirects and timeouts", async () => {
	const text = "Please do not send 2 messages.";
	let calls = 0;
	const settings = { ...engine(async req => {
		if (new URL(req.url).pathname !== "/v1/chat/completions") return Response.json({ text });
		const content = ["OK!", "Please do send 2 messages.", text.replace("2", "4"), text + " Now."][calls++];
		if (calls === 5) return Response.redirect(req.url);
		if (calls === 6) await Bun.sleep(200);
		return Response.json({ choices: [{ finish_reason: calls === 4 ? "length" : "stop", message: { content: content ?? text + "!" } }] });
	}), tidy: true, tidyModel: "tiny" };
	for (let i = 0; i < 6; i++) {
		const result = await (await handleTranscription(take(), settings, i === 5 ? 100 : 1000)).json();
		expect(result).toMatchObject({ text });
		expect(result).not.toHaveProperty("original");
	}
	expect(calls).toBe(6);
});

test("only the selected account receives text, never audio or a fallback request", async () => {
	const models = createModels();
	const faux = fauxProvider();
	models.setProvider(faux.provider);
	const text = "Please, please check the forecast.";
	const edit = "Please check the forecast.";
	let prompt: unknown;
	faux.setResponses([(context) => {
		prompt = context.messages.filter(message => message.role !== "system");
		return fauxAssistantMessage([fauxText(edit)]);
	}]);
	let calls = 0;
	const { endpoint, model } = engine(() => { calls++; return Response.json({ text }); });
	const service = await speechService(await directory(), models);
	const save = (tidyModel: string) => service(new Request("http://localhost/transcription/settings", {
		method: "POST", body: JSON.stringify({ url: endpoint, model, tidy: true, tidyProvider: faux.provider.id, tidyModel }),
	}));
	expect((await save("missing")).status).toBe(400);
	expect((await save(faux.getModel().id)).status).toBe(200);
	expect(await (await service(take())).json()).toMatchObject({ text: edit, original: text });
	expect(prompt).toMatchObject([{ role: "user", content: JSON.stringify(text) }]);
	expect(calls).toBe(1);
});

test("weak auto decodes compare the configured alternative and keep scores private", async () => {
	const calls: (FormDataEntryValue | null)[] = [];
	const { endpoint, model } = engine(async request => {
		const code = (await request.formData()).get("language");
		calls.push(code);
		return Response.json(code === "fr"
			? { text: "bonjour", language: "french", segments: [{ avg_logprob: -0.10 }] }
			: { text: "wrong", language: "german", segments: [
				{ avg_logprob: -0.01, tokens: [1] }, { avg_logprob: -0.25, tokens: [2, 3, 4, 5] },
			] });
	});
	const path = await directory();
	await writeFile(join(path, "transcription.json"), JSON.stringify({ url: endpoint, model, tidy: false, autoLanguages: ["de", "fr"] }));
	const settings = await transcriptionSettings(path);
	expect(await (await handleTranscription(take(), settings)).json()).toEqual({
		requestId: "take-1", durationMs: 1000, elapsedMs: expect.any(Number), language: "french", text: "bonjour",
	});
	expect(calls).toEqual([null, "fr"]);
	const discovery = await handleTranscription(new Request("http://localhost/transcription"), settings);
	expect(await discovery.json()).toMatchObject({ languages: ["auto", "de", "fr"] });
	expect((await handleTranscription(take(recording(), "ro"), settings)).status).toBe(400);
});

test("Romanian detected as Polish is recovered by comparing forced Romanian and English", async () => {
	const calls: (FormDataEntryValue | null)[] = [];
	const settings = engine(async request => {
		const code = (await request.formData()).get("language");
		calls.push(code);
		if (!code) return Response.json({ text: "Dzień dobry", language: "polish", segments: [{ avg_logprob: -0.01 }] });
		return Response.json(code === "ro"
			? { text: "Bună ziua", language: "romanian", segments: [{ avg_logprob: -0.2 }] }
			: { text: "Banana", language: "en", segments: [{ avg_logprob: -0.21 }] });
	});
	const path = await directory();
	await writeFile(join(path, "transcription.json"), JSON.stringify({ url: settings.endpoint, model: settings.model, autoLanguages: ["en", "ro"] }));
	const configured = await transcriptionSettings(path);
	expect(await (await handleTranscription(take(), configured)).json()).toMatchObject({ text: "Bună ziua", language: "romanian" });
	expect(calls).toEqual([null, "en", "ro"]);
	for (const config of [settings, { ...settings, responseFormat: "json" as const, autoLanguages: ["en", "ro"] }]) {
		expect(await (await handleTranscription(take(), config)).json()).toMatchObject({ language: "polish" });
	}
	expect(calls.length).toBe(5);
});

test("missing labels force all choices and conflicting overrides cannot leak through", async () => {
	const settings = engine(async request => {
		const code = (await request.formData()).get("language");
		if (code === "en") return new Response(null, { status: 500 });
		if (code === "fr") return Response.json({ text: "bonjour" });
		return Response.json({ text: "wrong", language: code ? "pl" : undefined });
	});
	const config = { ...settings, autoLanguages: ["ro", "en", "fr"] };
	expect(await (await handleTranscription(take(), config)).json()).toMatchObject({ text: "bonjour", language: "fr" });
	expect((await handleTranscription(take(), { ...settings, autoLanguages: ["ro", "en"] })).status).toBe(502);
	expect((await handleTranscription(take(recording(), "ro"), config)).status).toBe(502);
});

test("forced, confident, unscored and auto-only takes never trigger another decode", async () => {
	let calls = 0;
	let score: number | undefined = -0.1;
	const settings = { ...engine(() => {
		calls++;
		return Response.json({ text: "test", language: "ro", segments: [{ avg_logprob: score }] });
	}), autoOnly: false, autoLanguages: ["ro", "en"] };
	await handleTranscription(take(), settings);
	score = undefined;
	await handleTranscription(take(), settings);
	score = -0.9;
	await handleTranscription(take(recording(), "ro"), settings);
	await handleTranscription(take(), { ...settings, autoOnly: true });
	expect(calls).toBe(4);
});

test("a failed, empty or marginal alternative does not replace the first decode", async () => {
	let alternative = new Response(null, { status: 500 });
	const settings = { ...engine(async request => (await request.formData()).has("language") ? alternative :
		Response.json({ text: "original", language: "romanian", segments: [{ avg_logprob: -0.3 }] })), autoOnly: false, autoLanguages: ["ro", "en"] };
	for (const response of [alternative, Response.json({ text: "", segments: [{ avg_logprob: -0.1 }] }),
		Response.json({ text: "tie", segments: [{ avg_logprob: -0.29 }] })]) {
		alternative = response;
		expect(await (await handleTranscription(take(), settings)).json()).toMatchObject({ text: "original" });
	}
});
