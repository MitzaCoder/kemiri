/**
 * Synthetic shared-browser proof. Starts a temporary backend (its own data directory, never a real one), a made-up site called
 * Tessera and a scripted model, and serves the built web app. A scripted coordinator hands a task to a scripted worker, which uses
 * the real `browser_*` tools against a real Chromium and the pinned agent-browser, with a visible pause between steps.
 *
 *   DEMO_AGENT_BROWSER=<path to agent-browser> DEMO_WEB_DIR=apps/web/build bun packages/server/scripts/shared-browser-demo.ts
 *
 * Optional: DEMO_OUTPUT (default /tmp/shared-browser-demo.json), DEMO_STEP_MS (pause before each worker step, default 1600),
 * DEMO_ENABLED=1 (turn the browser on for the project before the first prompt). The script waits; stop it with SIGTERM.
 *
 * DEMO_LOGIN=1 makes Tessera ask for a sign-in (user `alex`, password from DEMO_PASSWORD, default `tessera-canary-9d41`) and the
 * scripted worker waits at the sign-in page until the owner has taken the tab over, signed in by hand and handed it back; then it
 * carries on signed in. The output file also names the data directory, so a proof run can look for the password in it.
 */
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { TranscriptContext } from "@earendil-works/pi-ai";
import { resolve } from "node:path";
import { createSetup, errorOf, TestClient } from "../test/support.ts";

import { childEnvironment } from "../src/child-environment.ts";

const env = childEnvironment();
const output = env.DEMO_OUTPUT ?? "/tmp/shared-browser-demo.json";
const stepMs = Number(env.DEMO_STEP_MS ?? 1600);
const agentBrowser = env.DEMO_AGENT_BROWSER;
if (!agentBrowser) throw new Error("Set DEMO_AGENT_BROWSER to the agent-browser executable");

const needsLogin = env.DEMO_LOGIN === "1";
const password = env.DEMO_PASSWORD ?? "tessera-canary-9d41";
const page = (title: string, body: string, nav = "") => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>:root{color-scheme:light}body{margin:0;font:15px/1.5 system-ui,sans-serif;color:#17202a;background:#fff}
nav{display:flex;gap:6px;align-items:center;padding:12px 18px;border-bottom:1px solid #e6eaee}nav b{display:flex;gap:7px;align-items:center;margin-right:12px}
nav b i{width:14px;height:14px;border-radius:4px;background:#0f766e;transform:rotate(45deg) scale(.82)}nav a{padding:4px 10px;border-radius:7px;color:#64707d;text-decoration:none}nav a.on{background:#f4f6f8;color:#17202a;font-weight:600}
main{padding:22px 18px 90px;max-width:760px}h1{font-size:20px;margin:0 0 12px}.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.cards div{background:#f4f6f8;border-radius:10px;padding:12px}.cards small{display:block;color:#64707d}
.row{display:grid;grid-template-columns:1fr auto auto;gap:14px;padding:12px 8px;border-bottom:1px solid #e6eaee;align-items:center;color:inherit;text-decoration:none}.row:hover{background:#f4f6f8}.paid{font-size:12px;padding:2px 8px;border-radius:999px;background:#d7efec;color:#0f766e;font-weight:600}
button{border:0;border-radius:9px;background:#0f766e;color:#fff;font:600 14px system-ui;padding:9px 16px;cursor:pointer}.toast{margin-top:14px;padding:10px 12px;border-radius:10px;background:#17202a;color:#fff;display:none}.toast.on{display:block}</style>
<nav><b><i></i>Tessera</b>${nav}</nav><main>${body}</main>`, { headers: { "content-type": "text/html" } });
const tabs = (on: string) => ["Overview:/", "Billing:/billing", "Team:/team", "Preferences:/prefs"].map(item => { const [label, href] = item.split(":"); return `<a class="${label === on ? "on" : ""}" href="${href}">${label}</a>`; }).join("");
const site = Bun.serve({
	hostname: "127.0.0.1", port: 0,
	async fetch(request) {
		const path = new URL(request.url).pathname;
		const signedIn = /(?:^|; )tsid=alex/.test(request.headers.get("cookie") ?? "");
		if (needsLogin && path === "/signin" && request.method === "POST") {
			const form = new URLSearchParams(await request.text());
			if (form.get("user") === "alex" && form.get("pass") === password) return new Response(null, { status: 303, headers: { location: "/", "set-cookie": "tsid=alex; Path=/; HttpOnly" } });
			return page("Tessera · Sign in", `<h1>Sign in to Tessera</h1><p style="color:#b42318">That name and password do not match.</p><form method="post" action="/signin"><p><label>Name<br><input name="user" aria-label="Name" autocomplete="off" style="padding:8px;width:260px"></label></p><p><label>Password<br><input name="pass" type="password" aria-label="Password" autocomplete="off" style="padding:8px;width:260px"></label></p><button>Sign in</button></form>`);
		}
		if (needsLogin && !signedIn) return page("Tessera · Sign in", `<h1>Sign in to Tessera</h1><p style="color:#64707d">Sign in to see your invoices.</p><form method="post" action="/signin"><p><label>Name<br><input name="user" aria-label="Name" autocomplete="off" style="padding:8px;width:260px"></label></p><p><label>Password<br><input name="pass" type="password" aria-label="Password" autocomplete="off" style="padding:8px;width:260px"></label></p><button>Sign in</button></form>`);
		if (path === "/") return page("Tessera · Overview", `<h1>Good afternoon, Alex</h1><div class="cards"><div><small>Plan</small><b>Studio</b></div><div><small>Seats</small><b>4 of 5</b></div><div><small>Next invoice</small><b>1 Dec</b></div></div><p style="color:#64707d">Everything is up to date.</p>`, tabs("Overview"));
		if (path === "/billing") return page("Tessera · Billing", `<h1>Invoices</h1><a class="row" href="/invoice/2026-11"><b>November 2026</b><span>€48.00</span><em class="paid">Paid</em></a><a class="row" href="/invoice/2026-10"><b>October 2026</b><span>€48.00</span><em class="paid">Paid</em></a><a class="row" href="/invoice/2026-09"><b>September 2026</b><span>€36.00</span><em class="paid">Paid</em></a>`, tabs("Billing"));
		if (path === "/team") return page("Tessera · Team", `<h1>Team</h1><div class="cards"><div><small>Alex</small><b>Owner</b></div><div><small>Sam</small><b>Billing</b></div><div><small>Robin</small><b>Viewer</b></div></div>`, tabs("Team"));
		if (path.startsWith("/invoice/")) return page("Tessera · Invoice", `<h1>Invoice ${path.slice(9)}</h1><p>Studio plan, 4 seats. Total €48.00.</p><button id="pdf" onclick="document.getElementById('t').classList.add('on')">Download PDF</button><div class="toast" id="t">tessera-${path.slice(9)}.pdf is ready</div>`, tabs("Billing"));
		// Native page UI, for the take-over proof: a drop-down, a date, a suggestion list, a file chooser, a dialog and a download.
		if (path === "/prefs") return page("Tessera · Preferences", `<h1>Preferences</h1><p><label>Plan<br><select id="plan" aria-label="Plan" style="padding:8px;width:260px"><option>Starter</option><option selected>Studio</option><option>Team</option></select></label></p><p><label>Invoice day<br><input id="day" type="date" aria-label="Invoice day" style="padding:8px;width:260px"></label></p><p><label>Reply-to<br><input id="mail" list="people" aria-label="Reply-to" style="padding:8px;width:260px"><datalist id="people"><option value="alex@example.com"><option value="alice@example.com"><option value="billing@example.com"></datalist></label></p><p><label>Logo<br><input id="logo" type="file" aria-label="Logo"></label></p><p><button id="rename" onclick="const n = prompt('Rename this workspace', 'Household'); if (n) document.getElementById('ws').textContent = n">Rename workspace</button> <a href="/invoice.txt" download style="margin-left:12px">Download invoice list</a></p><p>Workspace: <b id="ws">Household</b></p>`, tabs("Preferences"));
		if (path === "/invoice.txt") return new Response("November 2026\t48.00\nOctober 2026\t48.00\n", { headers: { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="tessera-invoices.txt"' } });
		return new Response("not found", { status: 404 });
	},
});
const SITE = `http://tessera.localhost:${site.port}`;

const webDir = resolve(env.DEMO_WEB_DIR ?? "apps/web/build");
const origin = env.DEMO_ORIGIN;
const setup = await createSetup({
	terminals: false, webDir, ...(origin ? { allowedOrigins: origin.split(",") } : {}),
	sharedBrowser: { agentCommand: async () => agentBrowser },
});
const client = await TestClient.open(setup.server);
await client.hello();
const added = await client.request({ type: "projects.add", path: setup.projectDir });
if (added.type !== "projects.add") throw errorOf(added);
const projectId = added.project.id;
const configured = await client.request({ type: "projects.configure", projectId, name: "Household admin", coordinatorModel: { provider: "faux", modelId: "faux-1" }, workerModels: [{ provider: "faux", modelId: "faux-1" }] });
if (configured.type !== "projects.configure") throw errorOf(configured);
const { runtime } = await setup.server.manager.open(projectId);
const task = await runtime.board.saveTask({ task: { title: "File the November invoice", description: "Get November's invoice from Tessera and file it under Invoices.", acceptance: null, status: "in_progress", blockedBy: [], blockedReason: null, writeScopes: [] } }, "user");
if (env.DEMO_ENABLED === "1") await client.request({ type: "browser.settings.set", enabled: true, project: { projectId, enabled: true, roles: ["workers", "coordinator"] } });

const lastText = (request: TranscriptContext) => {
	const content = request.messages.findLast(message => message.role !== "system")?.content;
	return typeof content === "string" ? content : Array.isArray(content) ? content.map(part => part.type === "text" ? part.text : "").join("") : "";
};
const refOf = (text: string, pattern: RegExp) => pattern.exec(text)?.[1] ?? "e1";
const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) => fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
let stage = 0;
let snapshot = "";
/** The worker's script: open, then look, click, look, click, look, click, read, report. A step follows each tool result. */
function worker(text: string) {
	if (text.startsWith("Open Tessera")) { stage = 1; return call("browser_open", { url: `${SITE}/` }); }
	// Signed out: the agent does not type a password. It waits for the owner, and its calls are held while the owner is in control.
	if (needsLogin && (stage === -1 || text.includes("owner took over this tab"))) { stage = 2; return call("browser_snapshot", {}); }
	// Only the worker's own tool results carry page text; a coordinator request in between must not use up a step.
	if (stage === 0 || !text.includes("<untrusted-page")) return undefined;
	if (text.includes("[ref=")) snapshot = text;
	if (needsLogin && stage === 2 && text.includes('button "Sign in"')) { stage = -1; return call("browser_wait", { ms: 1500 }); }
	switch (stage++) {
		case 1: case 3: case 5: return call("browser_snapshot", {});
		case 2: return call("browser_click", { ref: refOf(snapshot, /link "Billing" \[ref=(e\d+)\]/) });
		case 4: return call("browser_click", { ref: refOf(snapshot, /link "November 2026[^"]*" \[ref=(e\d+)\]/) });
		case 6: return call("browser_click", { ref: refOf(snapshot, /button "Download PDF" \[ref=(e\d+)\]/) });
		case 7: return call("browser_text", {});
		case 8: return fauxAssistantMessage(`Opened the November invoice on Tessera and pressed Download PDF. The site shows tessera-2026-11.pdf is ready.${needsLogin ? " I did not type a password; you signed in." : ""}`);
		default: return undefined;
	}
}
function coordinator(text: string) {
	if (text.startsWith("Get November")) return fauxAssistantMessage([
		{ type: "text", text: "I'll open Tessera in the shared browser." } as never,
		fauxToolCall("worker_spawn", { id: "invoice", task: "Open Tessera in the shared browser, go to Billing, open November 2026 and press Download PDF. Tell me what the page says.", taskId: task.id, isolation: "shared" }),
	], { stopReason: "toolUse" });
	return undefined;
}
setup.faux.setResponses(Array.from({ length: 400 }, () => async (request: TranscriptContext) => {
	const text = lastText(request);
	const reply = coordinator(text) ?? worker(text);
	if (reply !== undefined && !text.startsWith("Get November")) await Bun.sleep(stepMs);
	return reply ?? fauxAssistantMessage("Done.");
}));
await Bun.write(output, JSON.stringify({ url: setup.server.url, projectId, taskId: task.id, site: SITE, pid: process.pid, sitePort: site.port, dataDir: setup.dataDir, cliDir: setup.server.sharedBrowser?.runner.directory }));
console.log(`Synthetic shared-browser backend at ${setup.server.url}, site at ${SITE}`);
process.on("SIGTERM", async () => { client.close(); await setup.server.sharedBrowser?.host.disconnect(true).catch(() => undefined); site.stop(true); await setup.cleanup(); process.exit(0); });
await new Promise(() => {});
