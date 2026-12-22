import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findBrowserExecutable } from "../src/agent-browser.ts";
import { SharedBrowser } from "../src/shared-browser.ts";
import { JiraBrowser } from "../src/jira-browser.ts";
import { RefDetailsService } from "../src/ref-details.ts";
import { RefStatusService } from "../src/ref-status.ts";

const chromium = findBrowserExecutable();
test.skipIf(!chromium)("Jira uses only the configured site and a signed-in hidden page, sharing browser pauses", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "jira-browser-"));
	const browser = new SharedBrowser({ dataDir, log() {}, findChromium: () => chromium, agentCommand: async () => null });
	const hits: string[] = [];
	const batches: number[] = [];
	const issue = { key: "EX-42", fields: { summary: "Keep filters when reopening the board", status: { name: "In review", statusCategory: { key: "indeterminate" } },
		issuetype: { name: "Story" }, priority: { name: "High" }, assignee: { displayName: "Sam", emailAddress: "private" },
		customfield_10: [{ boardId: 7, name: "Sprint 12", state: "active" }], description: "Restore the selected filters after a reload." } };
	let mode = "normal";
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
		const url = new URL(request.url);
		if (url.pathname !== "/favicon.ico") hits.push(url.pathname);
		if (url.pathname === "/login") return new Response("Ready", { headers: { "Set-Cookie": "session=test; Path=/; HttpOnly; SameSite=Strict" } });
		if (mode === "redirect") return Response.redirect(`${url.origin}/login`);
		if (mode === "pause") return new Response(null, { status: 429, headers: { "Retry-After": "900" } });
		if (!request.headers.get("cookie")?.includes("session=test")) return new Response(null, { status: 401 });
		if (url.pathname === "/rest/api/2/myself") return Response.json({ accountId: "private" });
		if (url.pathname === "/rest/api/3/search/jql") {
			batches.push(Number(url.searchParams.get("maxResults")));
			return Response.json({ issues: url.searchParams.get("jql")?.includes("EX-42") ? [issue] : [] });
		}
		if (url.pathname === "/rest/api/3/issue/EX-42") return Response.json(issue);
		return new Response(null, { status: 404 });
	} });
	try {
		const site = server.url.origin;
		const links = { jiraSite: site, jiraProjects: ["EX"], githubRepos: [] };
		let time = Date.now();
		const now = () => time;
		const jiraBrowser = new JiraBrowser(browser, now);
		const options = { jiraBrowser, now, jiraSite: async () => site, log() {}, run: async () => ({ exitCode: 1, missing: false, stdout: "", stderr: "unauthorized" }) };
		const cards = new RefDetailsService(options);
		const board = new RefStatusService({ ...options, jiraSite: async () => undefined });
		await browser.open();
		expect(await cards.details("EX-42", links)).toMatchObject({ kind: "jiraUnavailable" });
		expect(browser.host.connected).toBe(false);
		await browser.setEnabled(true);
		const signedOut = await cards.details("EX-42", links);
		expect(signedOut).toMatchObject({ message: "Jira is signed out on this computer." });
		expect(await board.statuses(["EX-42"], links)).toEqual([]);
		expect(hits).toEqual(["/rest/api/2/myself"]);
		await browser.sites.set(site, "always");
		const tab = await browser.host.tabFor({ key: "test", projectId: "p", label: "test", threadId: "test", kind: "worker", conversationId: 1 });
		await browser.host.takeOver(tab.tabId, { holder: "test", label: "test", steal: false });
		await browser.host.connection!.send("Page.navigate", { url: `${site}/login` }, tab.sessionId);
		time += 600_001;
		expect(await board.statuses(["EX-42"], links)).toEqual([]);
		await browser.host.handBack(tab.tabId, "test");
		const found = await cards.details("EX-42", links);
		expect(found).toMatchObject({ kind: "jira", title: issue.fields.summary, status: "In review", sprint: "Sprint 12", assignee: "Sam" });
		expect(await board.statuses(Array.from({ length: 51 }, (_, n) => `EX-${n+1}`), links)).toMatchObject([{ title: issue.fields.summary, category: "in_progress" }]);
		expect(batches).toEqual([50, 1]);
		expect(browser.host.list()).toHaveLength(1);
		expect(tab.url).toBe(`${site}/login`);
		const before = hits.length;
		await browser.sites.set(site, "never");
		expect(await board.statuses(["EX-98"], links)).toEqual([]);
		await browser.sites.set(site, "always");
		tab.block = { host: server.url.hostname, step: "Human verification required", verification: true };
		expect(await board.statuses(["EX-98"], links)).toEqual([]);
		browser.host.blocks.clear(tab);
		expect(await cards.details(`${site}/browse/EX-42`, { ...links, jiraSite: null })).toMatchObject({ kind: "jiraUnavailable" });
		expect(await board.statuses([`${site}/browse/EX-42`], { ...links, jiraSite: null })).toEqual([]);
		expect(await cards.details("EX-42", links)).toEqual(found);
		expect(hits.length).toBe(before);
		mode = "redirect";
		time += 600_001;
		expect(await cards.details("EX-42", links)).toEqual(found);
		expect(hits.length).toBe(before + 1);
		mode = "pause";
		time += 600_001;
		await board.statuses(["EX-99"], links);
		expect(browser.host.blocks.cooldown("127.0.0.1")).toContain("Retry-After");
		time += 600_001;
		await board.statuses(["EX-99"], links);
		expect(hits.length).toBe(before + 2);
	} finally {
		server.stop(true);
		await browser.host.disconnect(true);
		await rm(dataDir, { recursive: true, force: true });
	}
}, 30_000);
