import type { SharedBrowser } from "./shared-browser.ts";
import { CdpError, type CdpConnection } from "./shared-browser-cdp.ts";
import { siteHost } from "./shared-browser-sites.ts";

type JiraIssue = { key: string; fields: Record<string, unknown> };
type Answer = { issues: JiraIssue[] } | { status: number; retryAfter?: string };
const REST_MS = 10 * 60_000;

/** One queue per site across cards and board reads. A refusal must stop the next batch too. */
export class JiraBrowser {
	readonly #pending = new Map<string, Promise<unknown>>();
	readonly #rest = new Map<string, { until: number; message: string }>();
	constructor(private readonly browser: SharedBrowser | undefined, private readonly now = Date.now) {}

	message(site: string): string {
		const pause = this.#rest.get(site);
		if (pause && pause.until > this.now()) return pause.message;
		if (!this.browser?.enabled) return "Jira is unavailable. Shared browser is off.";
		const host = siteHost(site);
		if (host && this.browser.host.blocks.cooldown(host)) return "Jira asked this computer to wait.";
		if (host && this.browser.sites.ruleFor(host).rule === "never") return "This Jira site is blocked in Shared browser.";
		for (const tab of this.browser.host.tabs.values()) {
			if (tab.control) return "Jira reads pause during Take over.";
			if (tab.signIn) return "Jira reads pause during sign-in.";
			if (tab.block && tab.block.host === host) return "Jira stopped a request in Shared browser.";
		}
		return "This ticket is missing or Jira denied access.";
	}

	async read(site: string, keys: string[], details: boolean): Promise<JiraIssue[] | undefined> {
		const host = siteHost(site);
		if (!host || !/^https?:\/\//.test(site) || !this.browser?.enabled) return;
		const previous = this.#pending.get(host);
		const reading = (previous ?? Promise.resolve()).then(() => this.#read(host, site, keys, details));
		this.#pending.set(host, reading);
		try { return await reading; }
		finally { if (this.#pending.get(host) === reading) this.#pending.delete(host); }
	}

	async #read(host: string, site: string, keys: string[], details: boolean) {
		const browser = this.browser!;
		const allowed = () => browser.enabled && browser.sites.ruleFor(host).rule !== "never" && !browser.host.blocks.cooldown(host)
			&& ![...browser.host.tabs.values()].some(tab => tab.control || tab.signIn || tab.block?.host === host);
		if (!allowed() || (this.#rest.get(site)?.until ?? 0) > this.now()) return;
		try {
			const cdp = await browser.host.connect();
			if (!allowed()) return;
			const answer = await requestIssues(cdp, site, keys, details, allowed);
			if (!answer) return;
			if ("issues" in answer) return answer.issues;
			if (answer.status === 404 && details) return [];
			if (answer.retryAfter) browser.host.blocks.recordResponse(host, answer.status, { "retry-after": answer.retryAfter });
			const message = answer.status === 401 ? "Jira is signed out on this computer."
				: answer.status === 403 ? "Jira refused access on this computer."
				: "Jira is temporarily unavailable on this computer.";
			this.#rest.set(site, { until: this.now() + REST_MS, message });
		} catch {
			this.#rest.set(site, { until: this.now() + REST_MS, message: "Jira is temporarily unavailable on this computer." });
		}
	}
}

async function createHiddenPage(cdp: CdpConnection) {
	const create = () => cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank", background: true, hidden: true });
	try { return await create(); }
	catch (error) {
		// Chromium 157 checks for an existing frame to detect remote debugging.
		// With --no-startup-window there may be none yet. Never navigate the blank tab.
		if (!(error instanceof CdpError) || !error.message.includes("Hidden target can be created only when remote debugging is enabled")) throw error;
		const blank = await cdp.send("Target.createTarget", { url: "about:blank", background: true });
		try { return await create(); }
		finally { await cdp.send("Target.closeTarget", { targetId: blank.targetId }).catch(() => undefined); }
	}
}

/** Give an empty document the site's origin without loading the site's scripts, redirects or service worker.
 * Only the synthetic document is intercepted. Chromium handles credentials on the REST calls itself. */
async function requestIssues(cdp: CdpConnection, site: string, keys: string[], details: boolean, allowed: () => boolean): Promise<Answer | undefined> {
	const { targetId } = await createHiddenPage(cdp);
	try {
		const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
		const send = (method: string, params: object) => cdp.send(method, params, sessionId, 15_000);
		await send("Network.setBypassServiceWorker", { bypass: true });
		await send("Page.enable", {});
		await send("Fetch.enable", { patterns: [{ resourceType: "Document" }] });
		// Page.navigate can resolve before the renderer has committed the new origin.
		const committed = Promise.withResolvers<boolean>();
		const unsubscribe = cdp.on(event => {
			if (event.sessionId === sessionId && event.method === "Page.frameNavigated" && event.params.frame.url === `${site}/`) committed.resolve(true);
			if (event.sessionId !== sessionId || event.method !== "Fetch.requestPaused") return;
			void send("Fetch.fulfillRequest", { requestId: event.params.requestId, responseCode: 200,
				responseHeaders: [{ name: "Content-Type", value: "text/html" }, { name: "Cache-Control", value: "no-store" }],
				body: Buffer.from('<!doctype html><link rel="icon" href="data:,">').toString("base64") }).catch(() => undefined);
		});
		const timeout = setTimeout(() => committed.resolve(false), 15_000);
		try {
			const navigation = await send("Page.navigate", { url: `${site}/` });
			if (navigation.errorText || !(await committed.promise)) throw new Error("Jira page failed");
		} finally { clearTimeout(timeout); unsubscribe(); }
		await send("Fetch.disable", {});
		if (!allowed()) return;
		const evaluate = async (expression: string) => {
			const { result } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
			if (!result.value) throw new Error("Jira read failed");
			return result.value;
		};
		// Search can return public tickets (or an empty list) to an anonymous caller. Require a real session first.
		const fetchJson = (path: string, select: string) => evaluate(`(async () => {
			if (location.origin !== ${JSON.stringify(new URL(site).origin)}) return;
			const response = await fetch(${JSON.stringify(site + path)}, { credentials: 'include', mode: 'same-origin', redirect: 'manual', cache: 'no-store', headers: { Accept: 'application/json' } });
			if (response.type === 'opaqueredirect') return { status: 401 };
			if (!response.ok) return { status: response.status, retryAfter: response.headers.get('Retry-After') };
			const headers = response.headers;
			if (headers.has('x-dd-b') || headers.has('x-datadome') || /^challenge$/i.test(headers.get('cf-mitigated')) ||
				/^(challenge|captcha)$/i.test(headers.get('x-amzn-waf-action'))) return { status: 403 };
			const data = await response.json();
			${select}
		})()`);
		const login = await fetchJson("/rest/api/2/myself", `return data.accountId ? {cloud:true} : data.name ? {cloud:false} : {status:401};`);
		if ("status" in login) return login.status === 404 ? { status: 503 } : login;
		if (!allowed()) return;
		const api = login.cloud ? "/rest/api/3" : "/rest/api/2";
		const query = new URLSearchParams({ jql: `key in (${keys.join(", ")})`, fields: "summary,status", maxResults: String(keys.length) });
		const path = details ? `/issue/${encodeURIComponent(keys[0]!)}?fields=*navigable` : `/search${login.cloud ? "/jql" : ""}?${query}`;
		return await fetchJson(api + path, `
			const issues = ${details ? "[data]" : "data.issues"};
			return { issues: issues.map(({key, fields:f}) => {
				const fields = {summary:f.summary, status:{name:f.status.name, statusCategory:{key:f.status.statusCategory?.key}}};
				if (${details}) {
					Object.assign(fields, {updated:f.updated, description:f.description, issuetype:{name:f.issuetype?.name}, priority:{name:f.priority?.name},
						assignee:{displayName:f.assignee?.displayName}, reporter:{displayName:f.reporter?.displayName},
						parent:{key:f.parent?.key,fields:{summary:f.parent?.fields?.summary,issuetype:{name:f.parent?.fields?.issuetype?.name}}}});
					for (const [name,value] of Object.entries(f)) if (name.startsWith('customfield_') && Array.isArray(value))
						fields[name] = value.filter(s=>s?.boardId != null).map(({boardId,name,state})=>({boardId,name,state}));
				}
				return {key,fields};
			}) };`);
	} finally { await cdp.send("Target.closeTarget", { targetId }).catch(() => undefined); }
}
