/**
 * Taking over a tab, end to end: a real Chromium with a temporary profile, the pinned agent-browser CLI, a synthetic site
 * with a sign-in form and every kind of native UI. Skipped when Chromium or the CLI is not available
 * (`TEST_AGENT_BROWSER` names the CLI binary).
 */
import { afterEach, expect, test } from "bun:test";
import { readdir, readFile, rm, stat } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import { join } from "node:path";
import { encodeBrowserAck, decodeBrowserPicture, BROWSER_MODIFIER, encodeBrowserInput, type BrowserInputEvent, type BrowserStatus, type BrowserTab } from "@kemiri/protocol";
import { childEnvironment } from "../src/child-environment.ts";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { authenticatorCode } from "../src/shared-browser-vault.ts";
import { createSetup, entryText, errorOf, TestClient, ViewClient } from "./support.ts";

const chromium = Bun.which("chromium") ?? Bun.which("chromium-browser") ?? Bun.which("google-chrome");
const cli = childEnvironment().TEST_AGENT_BROWSER;
const available = Boolean(chromium && cli && (await Bun.file(cli).exists()));
const stack = available ? test : test.skip;

const faux = { provider: "faux", modelId: "faux-1" };
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

// RFC 6238 Appendix B uses the ASCII sequence 1234567890 twice.
const RFC6238_VECTOR = "GEZDGNBVGY3TQOJQ".repeat(2);
const CANARY = "kemiri-canary-7f3a91c2";

/** A synthetic site: a sign-in form, a members page, and one page with every kind of native UI. */
function demoSite() {
	const state = { posts: [] as string[], uploaded: "", auth: "", hits: [] as string[], chosen: "" };
	const html = (title: string, body: string, headers: Record<string, string> = {}) =>
		new Response(`<!doctype html><title>${title}</title><body style="font:16px sans-serif;margin:24px">${body}</body>`, { headers: { "content-type": "text/html", ...headers } });
	const server = Bun.serve({
		hostname: "127.0.0.1", port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			const signedIn = /(?:^|; )sid=member/.test(request.headers.get("cookie") ?? "");
			state.hits.push(`${request.method} ${url.pathname}`);
			if (url.pathname === "/") return signedIn
				? html("Members", `<h1>Welcome back, Alex</h1><a href="/native">native</a>`)
				: html("Sign in", `<h1>Sign in</h1><form method="post" action="/login"><label>Name <input name="user" aria-label="Name" autocomplete="off"></label><label>Password <input name="pass" type="password" aria-label="Password" autocomplete="off"></label><button id="go">Sign in</button></form>`);
			if (url.pathname === "/login" && request.method === "POST") {
				const form = new URLSearchParams(await request.text());
				state.posts.push(`${form.get("user")}:${form.get("pass")}`);
				if (form.get("pass") === CANARY && form.get("user") === "member") return html("Code", `<form action="/verify" method="post"><input name="code" autocomplete="one-time-code"></form>`);
				if (form.get("pass") === "open-sesame") return new Response(null, { status: 303, headers: { location: "/", "set-cookie": "sid=member; Path=/; HttpOnly" } });
				return html("Sign in", "<h1>Wrong password</h1>");
			}
			if (url.pathname === "/verify") {
				const code = new URLSearchParams(await request.text()).get("code");
				if (code === "654321" || [Date.now(), Date.now() - 30000].some(time => code === authenticatorCode(RFC6238_VECTOR, time))) return html("Signed in", "Members only");
			}
			if (url.pathname === "/native") return html("Native", `
				<select id="pick" aria-label="Plan"><option value="s">Starter<option value="p">Studio<option value="t">Team</select>
				<input id="when" type="date" aria-label="Day"><input id="tone" type="color" value="#336699" aria-label="Tone">
				<input id="fruit" list="fruits" aria-label="Fruit"><datalist id="fruits"><option value="apple"><option value="pear"><option value="peach"></datalist>
				<input id="file" type="file" aria-label="Receipt">
				<button id="ask" onclick="document.title = 'answer:' + prompt('Name your plan', 'Studio')">Ask</button>
				<button id="confirm" onclick="document.title = 'confirmed:' + confirm('Delete everything?')">Confirm</button>
				<button id="win" onclick="window.open('/popup', '_blank')">Open window</button>
				<a target="_blank" href="/popup">Open link</a>
				<a id="dl" href="/report.txt" download>Download</a>
				<a id="secret" href="/secret">Members only</a>
				<div id="out"></div>
				<script>for (const id of ['pick','when','tone','fruit','file']) document.getElementById(id).addEventListener('change', event => { document.getElementById('out').textContent += id + '=' + (event.target.files ? event.target.files[0].name : event.target.value) + ';'; });</script>`);
			if (url.pathname === "/bar") return html("Bar", `<div style="position:fixed;left:0;top:0;width:100vw;height:12px;background:#cc3333"></div>`);
			if (url.pathname === "/popup") return html("Popup", `<h1>Sign in with a provider</h1><button id="approve" onclick="window.opener.postMessage('approved', '*'); window.close()">Approve</button>`);
			if (url.pathname === "/report.txt") return new Response("quarterly numbers", { headers: { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="report.txt"' } });
			if (url.pathname === "/secret") {
				const header = request.headers.get("authorization");
				if (!header) return new Response("no", { status: 401, headers: { "www-authenticate": 'Basic realm="Members"' } });
				state.auth = Buffer.from(header.replace(/^Basic /, ""), "base64").toString();
				return html("Secret", `<h1>Secret page for ${state.auth.split(":")[0]}</h1>`);
			}
			return new Response("not found", { status: 404 });
		},
	});
	cleanup.push(() => server.stop(true));
	return { server, state, origin: `http://127.0.0.1:${server.port}` };
}

async function fixture(options: { navigation?: boolean; log?: (message: string) => void } = {}) {
	const logs: string[] = [];
	const setup = await createSetup({
		terminals: false, log: message => { logs.push(message); options.log?.(message); },
		sharedBrowser: { agentCommand: async () => cli!, retryDelays: [100], askTimeoutMs: 30_000 },
	});
	const client = await TestClient.open(setup.server);
	cleanup.push(() => client.close());
	const hello = await client.request({ type: "hello", protocolVersion: 1, client: { name: "browser-test", features: options.navigation ? ["browser-navigation"] : [] } });
	if (hello.type !== "hello") throw errorOf(hello);
	const added = await client.request({ type: "projects.add", path: setup.projectDir });
	if (added.type !== "projects.add") throw errorOf(added);
	const projectId = added.project.id;
	const configured = await client.request({ type: "projects.configure", projectId, coordinatorModel: faux, workerModels: [faux] });
	if (configured.type !== "projects.configure") throw errorOf(configured);
	const { runtime } = await setup.server.manager.open(projectId);
	cleanup.push(async () => {
		await setup.server.sharedBrowser?.runner.stopAll().catch(() => undefined);
		await setup.server.sharedBrowser?.host.disconnect(true).catch(() => undefined);
		await rm(setup.server.sharedBrowser!.runner.directory, { recursive: true, force: true });
	});
	await client.request({ type: "browser.settings.set", enabled: true, project: { projectId, enabled: true, roles: ["coordinator"] } });
	await client.request({ type: "browser.site.set", host: "127.0.0.1", rule: "always" });
	return { setup, client, projectId, runtime, browser: setup.server.sharedBrowser!, logs };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function status(client: TestClient): Promise<BrowserStatus> {
	const response = await client.request({ type: "browser.status" });
	if (response.type !== "browser.status") throw errorOf(response);
	return response.status;
}

async function until<T>(check: () => Promise<T | undefined | false> | T | undefined | false, what: string, ms = 20_000): Promise<T> {
	const end = Date.now() + ms;
	while (Date.now() < end) { const value = await check(); if (value) return value; await Bun.sleep(30); }
	throw new Error(`Timed out waiting for ${what}`);
}

const outputs: string[] = [];
async function callTool(runtime: Fixture["runtime"], name: string, args: Record<string, unknown>) {
	const tool = runtime.registry.snapshot().tools().find(entry => entry.tool.name === name)?.tool;
	if (!tool) throw new Error(`No tool ${name}`);
	const api = { conversationId: runtime.conversation.id, details: async () => undefined } as never;
	const result = await tool.execute(args as never, api, { abortSignal: new AbortController().signal } as never) as { output: { text: string }[]; isError?: boolean };
	const text = result.output.map(part => part.text).join("");
	outputs.push(text);
	return { text, isError: result.isError === true };
}

/** What a person does at the client: take the tab, then send input frames. */
function owner(fixture: Fixture, tabId: number, holder = "web-test-holder") {
	const connection = fixture.client;
	const input = (event: BrowserInputEvent) => connection.sendBinary(encodeBrowserInput(tabId, event));
	const page = (expression: string) => {
		const tab = [...fixture.browser.host.tabs.values()].find(candidate => candidate.tabId === tabId)!;
		const sessionId = tab.popup?.sessionId || tab.sessionId;
		return fixture.browser.host.connection!.send<{ result: { value: any } }>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId).then(result => result.result.value);
	};
	const center = async (selector: string): Promise<{ x: number; y: number }> => {
		const rect = await page(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
		return rect;
	};
	const api = {
		holder, input, page, center,
		takeOver: async (steal = false) => fixture.client.request({ type: "browser.takeover", tabId, holder, label: "this browser", ...(steal ? { steal } : {}) }),
		handBack: async () => fixture.client.request({ type: "browser.handback", tabId, holder }),
		click: async (selector: string) => {
			const { x, y } = await center(selector);
			input({ type: "mouse", action: "move", button: 0, buttons: 0, modifiers: 0, clickCount: 0, x, y });
			input({ type: "mouse", action: "down", button: 1, buttons: 1, modifiers: 0, clickCount: 1, x, y });
			input({ type: "mouse", action: "up", button: 1, buttons: 0, modifiers: 0, clickCount: 1, x, y });
		},
		type: (text: string) => {
			for (const char of text) {
				input({ type: "key", action: "down", modifiers: 0, keyCode: char.toUpperCase().charCodeAt(0), key: char, code: "", text: char });
				input({ type: "key", action: "up", modifiers: 0, keyCode: char.toUpperCase().charCodeAt(0), key: char, code: "", text: "" });
			}
		},
		press: (key: string, keyCode: number, text = "") => {
			input({ type: "key", action: "down", modifiers: 0, keyCode, key, code: key, text });
			input({ type: "key", action: "up", modifiers: 0, keyCode, key, code: key, text: "" });
		},
		tab: async (): Promise<BrowserTab> => (await status(fixture.client)).tabs.find(candidate => candidate.tabId === tabId)!,
		standIn: async (kind: string) => until(async () => { const current = await api.tab(); return current.standIn?.kind === kind ? current.standIn : undefined; }, `a ${kind} stand-in`),
	};
	return api;
}

async function openSite(fixture: Fixture, path: string, origin: string): Promise<number> {
	const opened = await callTool(fixture.runtime, "browser_open", { url: `${origin}${path}` });
	expect(opened.isError, opened.text).toBe(false);
	return (await status(fixture.client)).tabs[0]!.tabId;
}

async function everyFile(root: string, skip: (path: string) => boolean): Promise<string[]> {
	const found: string[] = [];
	const walk = async (directory: string) => {
		for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
			const path = join(directory, entry.name);
			if (skip(path)) continue;
			if (entry.isDirectory()) await walk(path); else if (entry.isFile() && (await stat(path)).size < 50_000_000) found.push(path);
		}
	};
	await walk(root);
	return found;
}

const probe = `({ nativeOpen: Function.prototype.toString.call(window.open).includes("[native code]"),
	marks: Reflect.ownKeys(globalThis).map(String).filter(key => /kemiri|^__kn|^__save/i.test(key)) })`;

stack("device prompts cannot stall a hidden tab and taking over does not change webdriver", async () => {
	const f = await fixture();
	const site = demoSite();
	const me = owner(f, await openSite(f, "/", site.origin));
	expect(await me.page("navigator.webdriver")).toBe(false);
	expect(await me.page(probe)).toEqual({ nativeOpen: true, marks: [] });
	expect(await me.page("Notification.permission")).toBe("default");
	expect(await me.page(`new Promise(resolve => {
		navigator.geolocation.getCurrentPosition(() => resolve("allowed"), error => resolve(error.code));
		setTimeout(() => resolve("still waiting"), 3000);
	})`)).toBe(1); // PERMISSION_DENIED
	expect(await me.takeOver()).toMatchObject({ granted: true });
	expect(await me.page("navigator.webdriver")).toBe(false);
	expect(await me.page(probe)).toEqual({ nativeOpen: true, marks: [] });
	await me.handBack();
}, 30_000);

stack("the owner signs in by hand: the agent's calls wait, nothing typed is kept, the agent carries on signed in", async () => {
	const fixtureValue = await fixture();
	const { client, runtime, browser, setup, logs } = fixtureValue;
	const site = demoSite();
	const tabId = await openSite(fixtureValue, "/", site.origin);
	const snapshotBefore = await callTool(runtime, "browser_snapshot", {});
	expect(snapshotBefore.text).toContain('textbox "Name"');
	expect((await status(client)).capabilities.input).toBe(true);

	const me = owner(fixtureValue, tabId);
	const taken = await me.takeOver();
	expect(taken).toMatchObject({ type: "browser.takeover", granted: true, tab: { driver: "owner", control: { holder: "web-test-holder", label: "this browser" } } });
	expect(JSON.stringify(taken)).not.toContain("connection");
	await me.handBack();

	// A call that is running when the owner takes over is cancelled, and says why.
	const running = callTool(runtime, "browser_wait", { ms: 3_000 });
	await Bun.sleep(600);
	const cut = await me.takeOver();
	expect(cut).toMatchObject({ granted: true });
	const ranResult = await running;
	expect(ranResult).toMatchObject({ isError: true, text: expect.stringContaining("owner took over this tab while the call ran") });
	await me.handBack();
	expect(await me.takeOver()).toMatchObject({ granted: true });

	// The agent's next call waits. It does not run: the proxy refuses the CLI while the owner drives.
	const waiting = callTool(runtime, "browser_snapshot", {});
	await until(async () => (await me.tab()).held === true, "the agent's call to be held");
	expect((await me.tab()).driver).toBe("owner");
	const hitsBefore = site.state.hits.length;

	// Another client cannot take it without saying so, and its input is ignored.
	const other = await TestClient.open(setup.server);
	cleanup.push(() => other.close());
	await other.hello();
	const refused = await other.request({ type: "browser.takeover", tabId, holder: "someone-else", label: "the laptop" });
	expect(refused).toMatchObject({ type: "browser.takeover", granted: false, tab: { control: { holder: "web-test-holder" } } });
	expect((await other.request({ type: "browser.handback", tabId, holder: "web-test-holder" })).type).toBe("error");
	expect(await other.request({ type: "browser.takeover", tabId, holder: "web-test-holder", label: "another browser" })).toMatchObject({ granted: false });

	// The owner signs in by hand: click, type, Tab, type, Enter. Every keystroke is an input frame.
	await me.click('input[aria-label="Name"]');
	other.sendBinary(encodeBrowserInput(tabId, { type: "text", text: "intruder" }));
	me.type("alex");
	await me.click('input[aria-label="Password"]');
	me.type(CANARY);
	await until(async () => (await me.page(`document.querySelector('input[type=password]').value`)) === CANARY, "the password to be typed");
	expect(await me.page(`document.querySelector('input[aria-label=Name]').value`)).toBe("alex");
	me.press("Enter", 13, "\r");
	await until(() => site.state.posts.length === 1, "the form to be sent");
	expect(site.state.posts[0]).toBe(`alex:${CANARY}`);
	// The password was wrong on purpose: the canary is not the password. Type the real one.
	await until(async () => (await me.page("document.title")) === "Sign in", "the page to answer");
	await me.page("location.href = '/'");
	await until(async () => (await me.page("!!document.querySelector('input[type=password]')")) === true, "the form again");
	await me.click('input[aria-label="Name"]');
	me.type("alex");
	await me.click('input[aria-label="Password"]');
	me.type("open-sesame");
	me.press("Enter", 13, "\r");
	await until(async () => (await me.page("document.body?.innerText"))?.includes("Welcome back, Alex"), "the members page");
	expect(site.state.posts.some(post => post.includes("intruder"))).toBe(false);

	// While the owner drove, the held call never reached the page, and nothing about the owner's page was kept.
	expect(site.state.hits.slice(hitsBefore).every(hit => hit.startsWith("POST /login") || hit.startsWith("GET /"))).toBe(true);
	expect((await me.tab()).held).toBe(true);
	await browser.host.save();
	const saved = JSON.parse(await readFile(join(browser.directory, "tabs.json"), "utf8"));
	expect(JSON.stringify(saved)).not.toContain(CANARY);

	// Hand back: the waiting call returns with a note, and the agent sees the signed-in page.
	const back = await me.handBack();
	expect(back).toMatchObject({ type: "browser.handback", tab: { driver: "idle" } });
	const prompt = (await me.tab()).signIn!;
	expect(prompt.phase).toBe("remember");
	expect(await client.request({ type: "browser.signedin", change: { action: "remember", origin: prompt.origin, token: prompt.token } })).toMatchObject({ saved: [{ origin: site.origin, rule: "ask" }] });
	const snapshot = await waiting;
	expect(snapshot.isError).toBe(false);
	expect(snapshot.text).toContain("The owner was in control of this tab");
	expect(snapshot.text).toContain("link \"native\"");
	expect((await callTool(runtime, "browser_text", {})).text).toContain("Welcome back, Alex");
	// Nothing the owner typed, and no value of a password box, reaches the agent.
	expect((await callTool(runtime, "browser_snapshot", { interactive: false })).text).not.toContain(CANARY);
	expect((await callTool(runtime, "browser_text", {})).text).not.toContain(CANARY);

	// Privacy: the canary is in no tool result, no log line, and no file the backend or the CLI wrote, except the browser's own profile.
	const profile = join(browser.directory, "profile");
	const files = [
		...await everyFile(setup.dataDir, path => path.startsWith(profile)),
		...await everyFile(browser.runner.directory, () => false),
	];
	const leaks: string[] = [];
	for (const path of files) if ((await readFile(path)).includes(CANARY)) leaks.push(path);
	expect(leaks).toEqual([]);
	expect(outputs.some(text => text.includes(CANARY))).toBe(false);
	expect(logs.some(line => line.includes(CANARY))).toBe(false);
}, 120_000);

stack("an owner who drops off keeps the tab for a short while, then it goes back to the agent", async () => {
	const fixtureValue = await fixture();
	const { runtime, browser, setup } = fixtureValue;
	const site = demoSite();
	const tabId = await openSite(fixtureValue, "/", site.origin);
	const first = await TestClient.open(setup.server);
	cleanup.push(() => first.close());
	await first.hello();
	const taken = await first.request({ type: "browser.takeover", tabId, holder: "h1", label: "the laptop" });
	expect(taken).toMatchObject({ granted: true });
	first.close();
	// Within the grace the same holder takes it back from a new socket.
	await Bun.sleep(200);
	const second = await TestClient.open(setup.server);
	cleanup.push(() => second.close());
	await second.hello();
	expect(await second.request({ type: "browser.takeover", tabId, holder: "h1", label: "the laptop" })).toMatchObject({ granted: true });
	expect(browser.host.tab(tabId)!.control?.holder).toBe("h1");
	// A second device may take it when it says so.
	expect(await second.request({ type: "browser.takeover", tabId, holder: "h2", label: "the phone" })).toMatchObject({ granted: false });
	expect(await second.request({ type: "browser.takeover", tabId, holder: "h2", label: "the phone", steal: true })).toMatchObject({ granted: true, tab: { control: { holder: "h2", label: "the phone" } } });
	// A stale holder cannot hand it back.
	expect((await second.request({ type: "browser.handback", tabId, holder: "h1" })).type).toBe("error");
	// A closed connection keeps the tab for a grace; here the host hands it back by hand, as its timer would.
	second.close();
	const waiting = callTool(runtime, "browser_text", {});
	await Bun.sleep(300);
	expect(browser.host.tab(tabId)!.held.size).toBe(1);
	await browser.host.handBack(tabId, undefined, "disconnected");
	expect((await waiting).text).toContain("handed it back");
}, 90_000);

stack("native UI the picture does not show is answered by the owner: dialogs, drop-downs, pickers, suggestions, files, sign-in prompts, downloads, windows", async () => {
	const fixtureValue = await fixture();
	const { setup, browser } = fixtureValue;
	const site = demoSite();
	const tabId = await openSite(fixtureValue, "/native", site.origin);
	const me = owner(fixtureValue, tabId);
	expect(await me.takeOver()).toMatchObject({ granted: true });
	const request = (message: Record<string, unknown>) => fixtureValue.client.request({ ...message, tabId, holder: me.holder } as never);

	// A drop-down: the click is reported as a stand-in, the choice is applied by the host and fires the page's own events.
	await me.click("#pick");
	const select = await me.standIn("select") as Extract<BrowserTab["standIn"], { kind: "select" }>;
	expect(select.options.map(option => option.label)).toEqual(["Starter", "Studio", "Team"]);
	expect(select.label).toBe("Plan");
	expect(await request({ type: "browser.standin", standIn: select.id, value: "2" })).toMatchObject({ type: "browser.standin" });
	await until(async () => (await me.page("document.getElementById('pick').value")) === "t", "the drop-down to change");
	expect(await me.page("document.getElementById('out').textContent")).toContain("pick=t;");
	expect((await me.tab()).standIn).toBeUndefined();

	// A date and a colour.
	await me.click("#when");
	const date = await me.standIn("picker") as Extract<BrowserTab["standIn"], { kind: "picker" }>;
	expect(date.input).toBe("date");
	await request({ type: "browser.standin", standIn: date.id, value: "2026-12-24" });
	await until(async () => (await me.page("document.getElementById('when').value")) === "2026-12-24", "the date");
	await me.click("#tone");
	const colour = await me.standIn("picker") as Extract<BrowserTab["standIn"], { kind: "picker" }>;
	expect(colour).toMatchObject({ input: "color", value: "#336699" });
	await request({ type: "browser.standin", standIn: colour.id, value: "#ff8800" });
	await until(async () => (await me.page("document.getElementById('tone').value")) === "#ff8800", "the colour");

	// Suggestions for a datalist: typing narrows them; choosing one fills the field.
	await me.click("#fruit");
	me.type("pe");
	const list = await until(async () => {
		const suggestions = (await me.tab()).standIn;
		return suggestions?.kind === "datalist" && suggestions.options.length === 2 && suggestions;
	}, "suggestions after typing");
	expect(list.options.map(option => option.value)).toEqual(["pear", "peach"]);
	await request({ type: "browser.standin", standIn: list.id, value: "peach" });
	await until(async () => (await me.page("document.getElementById('fruit').value")) === "peach", "the suggestion");

	// A file chooser: the owner's file comes from the client; the page sees its name and content.
	await me.click("#file");
	const chooser = await me.standIn("file");
	expect(chooser).toMatchObject({ kind: "file", multiple: false });
	await request({ type: "browser.upload", standIn: chooser.id, files: [{ name: "../receipt.txt", data: Buffer.from("lunch 12.50").toString("base64") }] });
	await until(async () => (await me.page("document.getElementById('file').files.length")) === 1, "the file");
	expect(await me.page("document.getElementById('file').files[0].name")).toBe("receipt.txt");
	expect(await me.page("document.getElementById('file').files[0].text()")).toBe("lunch 12.50");
	// Too much is refused, and nothing is written.
	await me.click("#file");
	const again = await me.standIn("file");
	expect((await request({ type: "browser.upload", standIn: again.id, files: [{ name: "big.bin", data: "A".repeat(23 * 1024 * 1024) }] })).type).toBe("error");
	await request({ type: "browser.upload", standIn: again.id, cancel: true });
	expect((await me.tab()).standIn).toBeUndefined();

	// Page dialogs. Answered outside the input queue: input does not wait on a dialog.
	await me.click("#ask");
	const prompt = await me.standIn("dialog") as Extract<BrowserTab["standIn"], { kind: "dialog" }>;
	expect(prompt).toMatchObject({ dialogType: "prompt", message: "Name your plan", defaultPrompt: "Studio" });
	me.press("a", 65, "a"); // ignored while the dialog is open
	expect(await request({ type: "browser.dialog", standIn: prompt.id, accept: true, text: "Team plan" })).toMatchObject({ type: "browser.dialog" });
	await until(async () => (await me.page("document.title")) === "answer:Team plan", "the prompt's answer");
	await me.click("#confirm");
	const confirm = await me.standIn("dialog");
	expect(confirm).toMatchObject({ dialogType: "confirm" });
	await request({ type: "browser.dialog", standIn: confirm.id, accept: false });
	await until(async () => (await me.page("document.title")) === "confirmed:false", "the confirm's answer");

	// A download is kept for the owner and brought to the client, then removed from the backend.
	await me.click("#dl");
	const ready = await until(async () => (await me.tab()).downloads?.find(entry => entry.state === "ready"), "the download");
	expect(ready.name).toBe("report.txt");
	const file = await request({ type: "browser.download", downloadId: ready.id });
	expect(file).toMatchObject({ type: "browser.download", name: "report.txt", size: 17 });
	expect(Buffer.from((file as { data: string }).data, "base64").toString()).toBe("quarterly numbers");
	expect((await me.tab()).downloads ?? []).toEqual([]);

	// A window the page opens is adopted: the picture and the input follow it. Closing it brings the page back.
	await me.click("#win");
	await until(async () => (await me.tab()).popup?.host === "127.0.0.1", "the window to be adopted");
	await until(async () => (await me.page("document.title")) === "Popup", "input to follow the window");
	expect(await me.page(probe)).toEqual({ nativeOpen: true, marks: [] });
	await me.click("#approve");
	await until(async () => !(await me.tab()).popup, "the window to close itself");
	expect(await me.page("document.title")).toBe("confirmed:false");

	// The site's own sign-in prompt: the credentials go to that request and nowhere else.
	await me.click("#secret");
	const auth = await me.standIn("auth") as Extract<BrowserTab["standIn"], { kind: "auth" }>;
	expect(auth).toMatchObject({ origin: site.origin, realm: "Members", proxy: false });
	await request({ type: "browser.auth", standIn: auth.id, username: "alex", password: CANARY });
	await until(() => site.state.auth === `alex:${CANARY}`, "the credentials to reach the site");
	await until(async () => (await me.page("document.title")) === "Secret", "the secret page");

	// Handing back removes what the owner's session left on the backend.
	const transfer = join(browser.directory, "transfer");
	await me.handBack();
	expect(await readdir(transfer).catch(() => [])).toEqual([]);
	const files = await everyFile(setup.dataDir, path => path.startsWith(join(browser.directory, "profile")));
	for (const path of files) expect((await readFile(path)).includes(CANARY)).toBe(false);
}, 180_000);

stack("stage 1 behaviour holds while no one drives: dialogs are answered for the agent and a new window stays in the tab", async () => {
	const fixtureValue = await fixture();
	const { runtime, browser } = fixtureValue;
	const site = demoSite();
	const tabId = await openSite(fixtureValue, "/native", site.origin);
	const me = owner(fixtureValue, tabId);
	// No one holds the tab: the agent's click opens a window, which stays in the tab; a confirm is declined.
	const snapshot = await callTool(runtime, "browser_snapshot", {});
	const confirm = /button "Confirm" \[ref=(e\d+)\]/.exec(snapshot.text)![1]!;
	await callTool(runtime, "browser_click", { ref: confirm });
	await until(async () => (await me.page("document.title")) === "confirmed:false", "the declined confirm");
	const win = /button "Open window" \[ref=(e\d+)\]/.exec(snapshot.text)![1]!;
	await callTool(runtime, "browser_click", { ref: win });
	await until(async () => (await me.page("location.pathname")) === "/popup", "the window to open in the same tab");
	expect(browser.host.tab(tabId)!.popup).toBeUndefined();
	expect(site.state.hits.filter(hit => hit === "GET /popup")).toHaveLength(1);
	// Input from a client that does not hold the tab does nothing.
	fixtureValue.client.sendBinary(encodeBrowserInput(tabId, { type: "text", text: "nothing" }));
	await Bun.sleep(200);
	expect(await me.page("document.body.innerText")).not.toContain("nothing");
}, 90_000);

stack("a target=_blank link opens once in the agent tab", async () => {
	const f = await fixture();
	const site = demoSite();
	const me = owner(f, await openSite(f, "/native", site.origin));
	const snapshot = await callTool(f.runtime, "browser_snapshot", {});
	const link = /link "Open link" \[ref=(e\d+)\]/.exec(snapshot.text)![1]!;
	await callTool(f.runtime, "browser_click", { ref: link });
	await until(async () => (await me.page("document.title")) === "Popup", "the link in the agent tab");
	await Bun.sleep(300);
	expect(site.state.hits.filter(hit => hit === "GET /popup")).toHaveLength(1);
}, 30_000);

stack("sign-ins last in the profile across a Chromium restart; Sign out and clear removes a site's cookies and storage", async () => {
	const fixtureValue = await fixture();
	const { client, runtime, browser } = fixtureValue;
	const site = demoSite();
	const tabId = await openSite(fixtureValue, "/", site.origin);
	const me = owner(fixtureValue, tabId);
	await me.takeOver();
	await me.click('input[aria-label="Name"]');
	me.type("alex");
	await me.click('input[aria-label="Password"]');
	me.type("open-sesame");
	me.press("Enter", 13, "\r");
	await until(async () => (await me.page("document.body?.innerText"))?.includes("Welcome back"), "to sign in");
	await me.page("localStorage.setItem('draft', 'x'); 1");
	await me.handBack();

	// Chromium is closed the planned way and started again: the session cookie is still there.
	await browser.host.disconnect(true);
	await browser.runner.stopAll();
	expect(browser.host.connected).toBe(false);
	site.state.hits.length = 0;
	await browser.host.connect();
	await until(() => browser.host.tab(tabId)?.sessionId, "the tab to open again");
	await until(async () => (await callTool(runtime, "browser_text", {})).text.includes("Welcome back, Alex"), "the tab to still be signed in", 30_000);

	expect(site.state.hits.filter(hit => hit === "GET /")).toHaveLength(1);
	// The sites that hold cookies are listed by name and count, never by value.
	const listed = await client.request({ type: "browser.signedin" });
	expect(listed).toMatchObject({ type: "browser.signedin", running: true, sites: [{ host: "127.0.0.1", cookies: 1 }] });
	expect(JSON.stringify(listed)).not.toContain("member");
	const cleared = await client.request({ type: "browser.site.clear", host: "127.0.0.1" });
	expect(cleared).toMatchObject({ type: "browser.site.clear", host: "127.0.0.1", cookies: 1 });
	await until(async () => (await callTool(runtime, "browser_text", {})).text.includes("Sign in"), "the page to show signed out");
	expect(await client.request({ type: "browser.signedin" })).toMatchObject({ sites: [] });
	expect(await owner(fixtureValue, tabId).page("localStorage.getItem('draft')")).toBeNull();
}, 150_000);


/** The x of the last red pixel in row `y` of an 8-bit RGB or RGBA PNG. */
function lastRedPixel(png: Uint8Array, y: number): { width: number; red: number } {
	const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
	const width = view.getUint32(16), height = view.getUint32(20), colour = png[25]!;
	const bytes = colour === 6 ? 4 : 3;
	const chunks: Uint8Array[] = [];
	for (let at = 8; at < png.length;) {
		const length = view.getUint32(at), type = String.fromCharCode(...png.subarray(at + 4, at + 8));
		if (type === "IDAT") chunks.push(png.subarray(at + 8, at + 8 + length));
		at += 12 + length;
	}
	const raw = inflateSync(Buffer.concat(chunks));
	const stride = width * bytes;
	const rows: Uint8Array[] = [];
	for (let row = 0; row <= y && row < height; row++) {
		const filter = raw[row * (stride + 1)]!;
		const line = Uint8Array.from(raw.subarray(row * (stride + 1) + 1, (row + 1) * (stride + 1)));
		const up = rows[row - 1];
		for (let index = 0; index < stride; index++) {
			const left = index >= bytes ? line[index - bytes]! : 0, above = up?.[index] ?? 0, corner = index >= bytes ? up?.[index - bytes] ?? 0 : 0;
			const predictor = filter === 1 ? left : filter === 2 ? above : filter === 3 ? (left + above) >> 1
				: filter === 4 ? (() => { const p = left + above - corner, pa = Math.abs(p - left), pb = Math.abs(p - above), pc = Math.abs(p - corner); return pa <= pb && pa <= pc ? left : pb <= pc ? above : corner; })() : 0;
			line[index] = (line[index]! + predictor) & 0xff;
		}
		rows.push(line);
	}
	const line = rows[y]!;
	let red = -1;
	for (let x = 0; x < width; x++) if (line[x * bytes]! > 150 && line[x * bytes + 1]! < 110) red = x;
	return { width, red };
}

stack("a page the agent navigates is pictured whole, not small in the corner of its picture", async () => {
	const fixtureValue = await fixture();
	const site = demoSite();
	const tabId = await openSite(fixtureValue, "/bar", site.origin);
	const cdp = fixtureValue.browser.host.connection!;
	const tab = fixtureValue.browser.host.tab(tabId)!;
	for (const width of [1024, 640]) {
		const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId: tab.targetId!, flatten: true });
		await cdp.send("Page.enable", {}, sessionId);
		let frame: string | undefined;
		const off = cdp.on(event => { if (event.method === "Page.screencastFrame" && event.sessionId === sessionId) { frame = event.params.data; void cdp.send("Page.screencastFrameAck", { sessionId: event.params.sessionId }, sessionId); } });
		await cdp.send("Page.startScreencast", { format: "png", maxWidth: width, maxHeight: 4000 }, sessionId);
		await until(() => frame, `a ${width} px frame`);
		await cdp.send("Page.stopScreencast", {}, sessionId);
		off();
		const { width: frameWidth, red } = lastRedPixel(Buffer.from(frame!, "base64"), 3);
		expect(frameWidth).toBe(width);
		// The bar is as wide as the page, so it reaches the right edge of the picture.
		expect(red).toBeGreaterThanOrEqual(width - 2);
	}
}, 60_000);

stack("saved sign-in holds calls through approval and the second factor and refuses a different port", async () => {
	const f = await fixture();
	const { client, runtime, browser, setup, logs } = f;
	const site = demoSite(), other = demoSite();
	const origin = site.origin;
	const saved = await client.request({ type: "browser.signedin", change: { action: "save", origin, username: "member", password: CANARY } });
	expect(saved).toMatchObject({ saved: [{ origin, rule: "ask", authenticator: false }] });
	const me = owner(f, await openSite(f, "/", other.origin));
	const wrong = callTool(runtime, "browser_sign_in", {});
	const manual = await until(async () => (await me.tab()).signIn, "manual prompt");
	expect(manual.phase).toBe("manual");
	await client.request({ type: "browser.signedin", change: { action: "cancel", origin: other.origin, token: manual.token } });
	expect((await wrong).isError).toBe(true);
	expect(other.state.posts).toEqual([]);
	await openSite(f, "/", origin);
	const requests: string[] = [];
	setup.faux.setResponses([
		request => { requests.push(JSON.stringify(request)); return fauxAssistantMessage([fauxToolCall("browser_sign_in", {})], { stopReason: "toolUse" }); },
		request => { requests.push(JSON.stringify(request)); return fauxAssistantMessage("Finished private request"); },
	]);
	const transcript = new ViewClient(client);
	await transcript.start(f.projectId);
	await client.request({ type: "conversation.submit", projectId: f.projectId, requestId: "private-demo", content: "Sign in to this demo." });
	const approval = await until(async () => (await me.tab()).signIn, "approval");
	expect(approval.phase).toBe("approve");
	await until(async () => (await runtime.board.state()).questions.some(q => q.status === "open" && q.text.includes("approve sign-in")), "approval alert");
	let finished = false;
	const capture = callTool(runtime, "browser_screenshot", {});
	const reading = callTool(runtime, "browser_text", {}).finally(() => { finished = true; });
	await until(async () => (await me.tab()).held, "agent held");
	await client.request({ type: "browser.signedin", change: { action: "approve", origin, token: approval.token } });
	const prompt = await until(async () => { const p = (await me.tab()).signIn; return p?.phase === "code" && p; }, "code prompt");
	await until(async () => (await runtime.board.state()).questions.some(q => q.status === "open" && q.text.includes("enter the code")), "code alert");
	expect(finished).toBe(false);
	expect(await everyFile(join(browser.runner.directory, "shots"), () => false)).toEqual([]);
	expect((await me.tab()).held).toBe(true);
	await client.request({ type: "browser.signedin", change: { action: "code", origin, token: prompt.token, code: "654321" } });
	await transcript.waitForView(view => view.entries.some(entry => entry.kind === "pi.assistant" && entryText(entry).includes("Finished private request")));
	expect(requests.length).toBe(2);
	expect(requests[1]!.includes("private sign-in form completed")).toBe(true);
	expect(JSON.stringify({ requests, view: transcript.view }).includes(CANARY)).toBe(false);
	expect((await reading).text).toContain("Members only");
	expect((await capture).isError).toBe(false);
	expect(await client.request({ type: "browser.signedin" })).toMatchObject({ saved: [{ origin, history: [{ completed: true }] }] });
	expect(JSON.stringify({ outputs, logs, saved }).includes(CANARY)).toBe(false);
	for (const path of [join(setup.configDir, "browser-sign-ins.key"), join(browser.directory, "sign-ins.enc")]) {
		expect((await stat(path)).mode & 0o777).toBe(0o600);
	}
	for (const path of [...await everyFile(setup.dataDir, p => p.startsWith(join(browser.directory, "profile"))), ...await everyFile(browser.runner.directory, () => false)]) {
		expect((await readFile(path)).includes(CANARY)).toBe(false);
	}
}, 120_000);

test("authenticator codes use the six low digits of the RFC 6238 vector", () => {
	expect(authenticatorCode(RFC6238_VECTOR, 59000)).toBe("287082");
	expect(() => authenticatorCode("not a key")).toThrow();
});

stack("an automatic sign-in uses TOTP but never trusts the cached tab address instead of the real frame", async () => {
	const f = await fixture();
	const site = demoSite(), other = demoSite();
	const saved = await f.client.request({ type: "browser.signedin", change: {
		action: "save", origin: site.origin, rule: "auto", username: "member", password: CANARY, authenticator: RFC6238_VECTOR,
	} });
	expect(saved).toMatchObject({ saved: [{ rule: "auto", authenticator: true }] });
	expect(JSON.stringify(saved).includes(RFC6238_VECTOR)).toBe(false);
	await openSite(f, "/", site.origin);
	expect((await callTool(f.runtime, "browser_sign_in", {})).isError).toBe(false);
	expect((await callTool(f.runtime, "browser_text", {})).text).toContain("Members only");
	const tabId = await openSite(f, "/", other.origin);
	// Simulate the cached address lagging behind a navigation to a visually identical login page.
	f.browser.host.tab(tabId)!.url = site.origin;
	expect((await callTool(f.runtime, "browser_sign_in", {})).isError).toBe(true);
	expect(other.state.posts).toEqual([]);
}, 120_000);

stack("phone layout is controller-only, remembers Desktop and sends a separate sharp region", async () => {
	const f = await fixture();
	const site = demoSite();
	const tabId = await openSite(f, "/", site.origin);
	const me = owner(f, tabId);
	const originalHeight = await me.page("innerHeight");
	const layout = { type: "browser.layout", host: "127.0.0.1", tabId, holder: me.holder, width: 390, height: 720 } as const;
	expect((await status(f.client)).capabilities.phone).toBe(true);
	expect((await f.client.request(layout)).type).toBe("error");
	await me.takeOver();
	expect(await f.client.request(layout)).toMatchObject({ layout: "phone", suggestDesktop: true });
	expect(await me.page("innerWidth")).toBe(390);
	await f.client.request({ ...layout, layout: "desktop" });
	expect(await me.page("innerWidth")).toBe(1024);
	f.client.onBinary(frame => {
		const picture = decodeBrowserPicture(frame);
		if (picture) f.client.sendBinary(encodeBrowserAck(tabId, picture.seq));
	});
	await f.client.request({ type: "browser.watch", tabId, maxWidth: 512 });
	await until(() => f.client.binaryFrames.length >= 1, "first screencast frame");
	await Bun.sleep(350); // Let the preceding layout changes finish painting before measuring the sharp request.
	const before = f.client.binaryFrames.length;
	const sharp = { type: "browser.sharp", tabId, holder: me.holder, x: 200, y: 80, width: 300, height: 480, scale: 3, token: 42 } as const;
	expect((await f.client.request(sharp)).type).toBe("browser.sharp");
	const frame = f.client.binaryFrames.find(frame => frame[0] === 19)!;
	expect(frame[8]).toBe(42);
	expect(frame[21]).toBe(0xff);
	await Bun.sleep(350);
	expect(f.client.binaryFrames.length).toBe(before + 1); // No clip-sized screencast or refresh loop.
	expect((await f.client.request({ ...sharp, x: 980 })).type).toBe("error");
	await me.handBack();
	expect(await me.page("innerHeight")).toBe(originalHeight);
	await me.takeOver();
	expect(await f.client.request(layout)).toMatchObject({ layout: "desktop", suggestDesktop: false });
}, 60_000);

stack("browser hand-back waits a second, cancels on takeover and does not duplicate a held call", async () => {
	const f = await fixture();
	const me = owner(f, await openSite(f, "/", demoSite().origin));
	const notices: string[] = [];
	f.setup.faux.setResponses(Array.from({ length: 5 }, () => request => {
		notices.push(JSON.stringify(request.messages.at(-1)));
		return fauxAssistantMessage("Ready.");
	}));
	await me.takeOver();
	await me.handBack();
	await me.takeOver();
	const held = callTool(f.runtime, "browser_snapshot", {});
	await until(async () => (await me.tab()).held, "snapshot waiting");
	await me.handBack();
	expect((await held).text).toContain("handed it back");
	await Bun.sleep(1200);
	expect(notices).toEqual([]);
	await me.takeOver();
	await me.handBack();
	await me.handBack(); // repeated request, no transition
	await Bun.sleep(500);
	expect(notices).toEqual([]);
	await until(() => notices.length, "hand-back message");
	expect(notices).toHaveLength(1);
	expect(notices[0]).toContain("127.0.0.1");
	expect(notices[0]).toContain("fresh browser_snapshot");
}, 40_000);

stack("owner links and windows respect Never, including links without an opener", async () => {
	const f = await fixture();
	const site = demoSite();
	const tabId = await openSite(f, "/native", site.origin);
	const me = owner(f, tabId);
	await me.takeOver();
	await f.client.request({ type: "browser.site.set", host: "never.localhost", rule: "never" });
	const checked = new Set<string>();
	const cdp = f.browser.host.connection!;
	cdp.on(event => {
		if (event.method === "Fetch.requestPaused") checked.add(event.params.request.url);
	});
	const forbidden = site.origin.replace("127.0.0.1", "never.localhost");
	for (const kind of ["ctrl", "middle", "blank", "noopener", "open"]) {
		await cdp.send("Page.navigate", { url: `${site.origin}/native?${kind}` }, f.browser.host.tab(tabId)!.sessionId);
		await until(async () => await me.page("location.search + document.readyState") === `?${kind}complete`, "fixture page");
		const url = `${forbidden}/${kind}`;
		await me.page(`document.body.innerHTML = '<a id="link" href="${url}">Visit</a>';
			if ('${kind}' === 'open') link.onclick = () => { window.open('${url}'); return false; };
			if (['blank','noopener'].includes('${kind}')) link.target = '_blank';
			if ('${kind}' === 'noopener') link.rel = 'noopener'`);
		await me.page("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
		const point = await me.center("#link");
		me.input({ type: "mouse", action: "move", button: 0, buttons: 0, clickCount: 0, modifiers: 0, ...point });
		const middle = kind === "middle";
		for (const action of ["down", "up"] as const) me.input({ type: "mouse", action, ...point, button: middle ? 2 : 1,
			buttons: action === "up" ? 0 : middle ? 4 : 1, modifiers: kind === "ctrl" ? 2 : 0, clickCount: 1 });
		await until(() => checked.has(url), `site check for ${kind}`, 3000);
		await Bun.sleep(200); // Let the denied navigation settle before closing the window.
		if (f.browser.host.tab(tabId)?.popup) await f.client.request({ type: "browser.popup.close", tabId, holder: me.holder });
	}
	expect(site.state.hits.filter(hit => /^GET \/(ctrl|middle|blank|noopener|open)$/.test(hit))).toEqual([]);
}, 45_000);

stack("browser shortcuts stay on the controlled page and page shortcuts still fire", async () => {
	const f = await fixture();
	const site = demoSite();
	const tabId = await openSite(f, "/native", site.origin);
	const me = owner(f, tabId);
	const other = await f.browser.host.tabFor({ key: "other", projectId: f.projectId, kind: "worker", label: "Other", conversationId: 2, threadId: "main" });
	const cdp = f.browser.host.connection!;
	await cdp.send("Page.navigate", { url: `${site.origin}/popup` }, other.sessionId);
	await until(async () => await owner(f, other.tabId).page("document.title") === "Popup", "other page");
	await me.takeOver();
	const key = (key: string, keyCode: number, modifiers = 0) => {
		for (const action of ["down", "up"] as const) me.input({ type: "key", action, key, keyCode, modifiers, code: key, text: "" });
	};
	site.state.hits.length = 0;
	for (const reload of [() => key("F5", 116), () => key("r", 82, 2)]) {
		await me.page("document.title = 'before reload'");
		reload();
		await until(async () => await me.page("document.title !== 'before reload' && document.readyState === 'complete'") === true, "reloaded page", 5000);
	}
	expect(site.state.hits.filter(hit => hit === "GET /native")).toHaveLength(2);
	await me.page(`history.pushState({}, '', '#next'); document.onkeydown = e => { if (e.ctrlKey && e.key === 'k') document.title = 'shortcut' }`);
	key("ArrowLeft", 37, 1);
	await until(async () => await me.page("location.hash") === "", "back");
	key("ArrowRight", 39, 1);
	await until(async () => await me.page("location.hash") === "#next", "forward");
	key("Tab", 9, 2);
	for (const k of "wtjhk") key(k, k.toUpperCase().charCodeAt(0), 2);
	await until(async () => await me.page("document.title") === "shortcut", "page shortcut", 3000);
	expect(site.state.hits).not.toContain("GET /popup");
	expect(await owner(f, other.tabId).page("document.title")).toBe("Popup");
}, 45_000);

stack("simultaneous viewer widths keep the page size and a stuck compositor recovers", async () => {
	const f = await fixture();
	const tabId = await openSite(f, "/native", demoSite().origin);
	const host = f.browser.host;
	const watch = (maxWidth: number) => host.watch(tabId, { maxWidth, send: () => true, ended: () => {} });
	const shots = callTool(f.runtime, "browser_screenshot", {});
	const views = await Promise.all([480, 640, 800].map(watch));
	await until(() => views.every(view => view.viewer.size.width === view.width), "pictures for all views", 5000);
	for (const view of views) view.stop();
	expect((await shots).isError).not.toBe(true);
	const tab = host.tab(tabId)!;
	await host.connection!.send("Emulation.setDeviceMetricsOverride", { width: 480, height: 239, deviceScaleFactor: 1, mobile: false }, tab.sessionId);
	const repaired = await watch(800);
	await until(() => repaired.viewer.size.width === repaired.width, "the restored picture", 5000);
	expect(f.logs.filter(line => line.includes("restoring") && line.includes("480x239"))).toHaveLength(1);
	repaired.stop();
}, 45_000);

stack("an expanded watch gets one high density still, without changing input coordinates or refreshing forever", async () => {
	const f = await fixture();
	const tabId = await openSite(f, "/native", demoSite().origin);
	const cdp = f.browser.host.connection!;
	const send = cdp.send.bind(cdp);
	const captureOrder: string[] = [];
	cdp.send = <T>(method: string, params?: object, session?: string, timeout?: number) => {
		if (["Page.startScreencast", "Page.stopScreencast", "Page.captureScreenshot"].includes(method)) captureOrder.push(method);
		return send<T>(method, params, session, timeout);
	};
	const widths: number[] = [];
	const css: number[] = [];
	f.client.onBinary(frame => {
		const picture = decodeBrowserPicture(frame);
		if (!picture) return;
		css.push(picture.width);
		// Chromium sends baseline JPEG. The start-of-frame segment carries the encoded width.
		const bytes = Buffer.from(picture.jpeg);
		const start = bytes.indexOf(Buffer.from([0xff, 0xc0]));
		if (start >= 0) widths.push(bytes.readUInt16BE(start + 7));
		f.client.sendBinary(encodeBrowserAck(tabId, picture.seq));
	});
	await f.client.request({ type: "browser.watch", tabId, maxWidth: 2310 });
	await until(() => widths.includes(2310), "density-aware still", 6000);
	await Bun.sleep(1250);
	expect(captureOrder).toEqual(["Page.startScreencast", "Page.stopScreencast", "Page.captureScreenshot", "Page.startScreencast"]);
	expect(widths[0]).toBe(1024);
	expect(widths.filter(width => width === 2310)).toHaveLength(1);
	expect(new Set(css)).toEqual(new Set([1366]));
}, 45_000);

const navigationTest = chromium ? test : test.skip;

async function controls() {
	const f = await fixture({ navigation: true });
	const site = demoSite();
	const tab = await f.browser.host.tabFor({ key: "page", projectId: f.projectId, kind: "thread", conversationId: 1, threadId: "main", label: "Page" });
	const { tabId } = tab;
	const me = owner(f, tabId);
	const page = () => f.browser.host.view(tab).page!;
	const fields = () => ({ tabId, holder: me.holder, pageId: page().pageId, revision: page().revision });
	const navigate = async (action: string, url?: string, targetPageId?: number) => {
		const reply = await f.client.request({ type: "browser.navigate", ...fields(), action, url, targetPageId });
		if (reply.type !== "browser.navigate") throw errorOf(reply);
		return reply;
	};
	const context = async (action: string, point?: { x: number; y: number }) => {
		const reply = await f.client.request({ type: "browser.context", ...fields(), action, ...point });
		if (reply.type !== "browser.context") throw errorOf(reply);
		return reply;
	};
	const loaded = (path: string) => until(async () => page().load === "ready" && await me.page("location.pathname") === path, path, 5000);
	const watch = async (client: TestClient) => {
		client.onBinary(frame => {
			const picture = decodeBrowserPicture(frame);
			if (picture) client.sendBinary(encodeBrowserAck(tabId, picture.seq));
		});
		await client.request({ type: "browser.watch", tabId });
	};
	return { ...f, ...me, site, tabId, page, fields, navigate, context, loaded, watch, me, root: tab };
}

navigationTest("page controls keep addresses, titles, prompts and pictures private and fence streams across child history", async () => {
	const { setup, client, me, page, navigate, loaded, watch, site, tabId, fields, browser, logs } = await controls();
	const other = await TestClient.open(setup.server);
	cleanup.push(() => other.close());
	await other.request({ type: "hello", protocolVersion: 1, client: { name: "observer", features: ["browser-navigation"] } });
	await other.request({ type: "browser.status", subscribe: true });
	await Promise.all([watch(client), watch(other)]);
	await until(() => other.binaryFrames.length > 0, "observer picture");
	const width = await me.page("innerWidth");
	expect(await me.takeOver()).toMatchObject({ granted: true });
	await until(() => other.messages.some(m => m.type === "browser.watch.state" && m.state === "private"), "private stream");
	const count = other.binaryFrames.length;
	await navigate("go", `${site.origin}/native?${CANARY}`);
	await loaded("/native");
	await until(() => client.messages.some(m => m.type === "browser.page" && m.url.endsWith(CANARY)), "private address");
	await me.page(`document.title = '${CANARY}'`);
	expect(page()).toMatchObject({ security: "insecure", origin: site.origin });
	const layout = { type: "browser.layout", host: "127.0.0.1", tabId, holder: me.holder, width: 437, height: 612, fit: true };
	await client.request(layout);
	expect(await me.page("[innerWidth,innerHeight]")).toEqual([437,612]);
	const stale = fields();
	await navigate("new", site.origin + "/popup");
	await loaded("/popup");
	expect(await client.request({ ...stale, type: "browser.navigate", action: "reload" })).toMatchObject({ type: "error" });
	expect(await me.page("innerWidth")).toBe(437);
	await navigate("go", site.origin + "/native");
	await loaded("/native");
	await until(() => page().canBack, "child history");
	await navigate("back"); await loaded("/popup");
	await until(() => page().canForward, "child forward history");
	await navigate("forward"); await loaded("/native");
	await me.page(`history.pushState({}, '', '#same')`);
	await until(() => client.messages.some(m => m.type === "browser.page" && m.url.endsWith("#same")), "same-document address");
	await until(() => client.messages.some(m => m.type === "browser.watch.state" && m.pageId === page().pageId && m.revision === page().revision && m.state === "live"), "live child");
	const seq = client.binaryFrames.map(frame => decodeBrowserPicture(frame)!.seq);
	expect(seq.every((n, i) => !i || n > seq[i-1]!)).toBe(true);
	await navigate("select", undefined, stale.pageId);
	await me.page(`setTimeout(() => prompt('${CANARY}'), 0); true`);
	await me.standIn("dialog");
	await browser.host.save();
	expect(JSON.stringify([await status(other), other.messages, logs, await readFile(join(browser.directory, "tabs.json"), "utf8")])).not.toContain(CANARY);
	expect(other.binaryFrames.length).toBe(count);
	await client.request({ type: "browser.stop", tabId });
	await me.handBack();
	expect(await me.tab()).toMatchObject({ stopped: true, driver: "stopped", children: [] });
	expect(await me.page("innerWidth")).toBe(width);
	await until(() => other.binaryFrames.length > count, "observer resumes");
}, 40_000);

navigationTest("page controls adopt modified links, blank targets and windows and close back to the opener", async () => {
	const { me, page, navigate, loaded, watch, site, client } = await controls();
	await watch(client);
	await me.takeOver();
	await navigate("go", site.origin + "/native");
	await loaded("/native");
	const root = page().pageId;
	for (const kind of ["ctrl", "middle", "blank", "noopener", "open"]) {
		await until(() => client.messages.some(m => m.type === "browser.watch.state" && m.pageId === root && m.revision === page().revision && m.state === "live"), "fresh frame", 4000);
		await me.page(`document.body.innerHTML = '<a id="link" href="/popup">Visit</a>';
			if ('${kind}' === 'open') link.onclick = () => { window.open('/popup'); return false; };
			if (['blank','noopener'].includes('${kind}')) link.target = '_blank';
			if ('${kind}' === 'noopener') link.rel = 'noopener'`);
		const point = await me.center("#link");
		const middle = kind === "middle";
		for (const action of ["down", "up"] as const) me.input({ type: "mouse", action, ...point, button: middle ? 2 : 1,
			buttons: action === "up" ? 0 : middle ? 4 : 1, modifiers: kind === "ctrl" ? 2 : 0, clickCount: 1 });
		await until(() => page().pageId !== root, kind, 4000);
		await loaded("/popup");
		await navigate("close", undefined, page().pageId);
		expect(page().pageId).toBe(root);
	}
	expect(site.state.hits.filter(hit => hit === "GET /popup")).toHaveLength(5);
}, 40_000);

navigationTest("page controls copy from focused fields and other sites but not passwords", async () => {
	const { me, navigate, loaded, context, site, browser, client } = await controls();
	await browser.sites.set("localhost", "always");
	await me.takeOver();
	await navigate("go", site.origin + "/native");
	await loaded("/native");
	await me.page(`fruit.value = 'first selection'; fruit.select()`);
	expect(await context("copy")).toMatchObject({ text: "first selection" });
	await me.page(`fruit.type = 'password'; fruit.select(); fruit.blur(); fruit.focus()`);
	await until(() => client.messages.some(m => m.type === "browser.page" && m.focus === "password" && m.sensitive), "password focus", 3000);
	expect((await context("copy")).text).toBeUndefined();
	const point = await me.center("#secret");
	expect(await context("copyLink", point)).toMatchObject({ text: site.origin + "/secret" });
	await me.page(`secret.oncontextmenu = e => e.preventDefault(); true`);
	expect((await context("menu", point)).handled).toBe(true);
	await me.page(`document.body.innerHTML = '<iframe src="${site.origin.replace("127.0.0.1", "localhost")}/native"></iframe>'`);
	const cdp = browser.host.connection!;
	const frame = await until(async () => (await cdp.send("Target.getTargets")).targetInfos.find((t: { type: string }) => t.type === "iframe"), "isolated child", 5000);
	const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: frame.targetId, flatten: true });
	await until(() => [...browser.host.tabs.values()].some(t => [...t.root.contexts.values()].some(c => c.frameId === frame.targetId)), "isolated world", 3000);
	await until(async () => (await cdp.send("Runtime.evaluate", { expression: `fruit.value='second selection';fruit.select();true` }, sessionId)).result.value, "frame selection", 3000);
	expect(await context("copy")).toMatchObject({ text: "second selection" });
	const rect = await me.page("document.querySelector('iframe').getBoundingClientRect().toJSON()");
	expect(await context("copy", { x: rect.x + 45, y: rect.y + 32 })).toMatchObject({ text: "second selection" });
}, 25_000);

navigationTest("page controls distinguish pending, cancel, failed TLS and a redirect blocked by Never", async () => {
	const { me, navigate, page, site, browser } = await controls();
	const slow = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
		if (new URL(request.url).pathname === "/slow") { await Bun.sleep(2000); return new Response("Slow"); }
		return Response.redirect(site.origin.replace("127.0.0.1", "never.localhost") + "/blocked");
	} });
	cleanup.push(() => slow.stop(true));
	await browser.sites.set("never.localhost", "never");
	await me.takeOver();
	await navigate("go", `${slow.url}slow`);
	await until(() => page().load === "loading" && page().pendingHost, "pending host", 3000);
	await navigate("cancel");
	await navigate("go", site.origin.replace("http:", "https:"));
	await until(() => page().load === "failed", "failed TLS", 5000);
	expect(page().security).not.toBe("secure");
	await navigate("new", String(slow.url));
	await until(async () => (await me.tab()).obstacle?.kind === "never", "Never", 5000);
	expect(site.state.hits).not.toContain("GET /blocked");
}, 25_000);

navigationTest("page controls reject an oversized download during progress and never expose it as ready", async () => {
	const { me, navigate, site, loaded, client, tabId } = await controls();
	await me.takeOver();
	await navigate("go", site.origin + "/native");
	await loaded("/native");
	await me.page(`dl.href = URL.createObjectURL(new Blob([new Uint8Array(17*1024*1024)])); dl.click()`);
	const transfer = await until(async () => (await me.tab()).downloads?.find(file => file.state !== "downloading"), "file limit", 5000);
	expect(transfer).toMatchObject({ state: "failed", reason: "tooLarge" });
	expect((await client.request({ type: "browser.download", tabId, holder: me.holder, downloadId: transfer.id })).type).toBe("error");
}, 15_000);
