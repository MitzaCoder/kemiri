import { expect, test } from "bun:test";
import { join } from "node:path";
import { PullRequestReader } from "../src/pull-requests.ts";
import { runHostCommand } from "../src/host-commands.ts";
import { createSetup, TestClient } from "./support.ts";

const fixture = join(import.meta.dir, "fixtures", "pull-requests");
const stub = (command: string, args: readonly string[], options: { timeoutMs: number; cwd?: string }) => {
	expect(command).toBe("gh");
	expect(options.timeoutMs).toBeGreaterThan(0);
	return runHostCommand(join(fixture, "gh"), args, options);
};

test("classifies open pulls once, retains the active account, and coalesces concurrent reads", async () => {
	let reads = 0;
	const service = new PullRequestReader(async () => new Map([["example-org/bakery", ["bakery"]]]), (...args) => { reads++; return stub(...args); });
	const [one, two] = await Promise.all([service.read(), service.read()]);
	expect(one).toEqual(two);
	expect(one.account).toBe("sample-account");
	expect(one.error).toBeNull();
	expect(one.rows).toHaveLength(4);
	expect(one.rows.find(row => row.number === 42)).toMatchObject({ waiting: true, own: false, projectIds: ["bakery"], checks: "SUCCESS" });
	expect(one.rows.find(row => row.number === 43)).toMatchObject({ waiting: false, own: true, review: "CHANGES_REQUESTED", checks: "FAILURE" });
	expect(one.rows.find(row => row.number === 44)).toMatchObject({ waiting: false, own: false });
	expect(one.rows.find(row => row.number === 45)?.projectIds).toEqual([]);
	await service.read();
	expect(reads).toBe(1);
});

test("a legacy client never receives the list; a capable client reads the fake executable", async () => {
	const setup = await createSetup({ githubReviews: { run: stub } });
	const old = await TestClient.open(setup.server);
	await old.hello();
	expect((await old.request({ type: "pull-requests.list" })).type).toBe("error");
	const client = await TestClient.open(setup.server);
	await client.request({ type: "hello", protocolVersion: 1, client: { name: "test", features: ["pull-requests"] } });
	const added = await client.request({ type: "projects.add", path: setup.projectDir });
	if (added.type !== "projects.add") throw new Error("Could not create project");
	await client.request({ type: "projects.configure", projectId: added.project.id, links: { jiraSite: null, jiraProjects: [], githubRepos: ["example-org/bakery"] } });
	const result = await client.request({ type: "pull-requests.list" });
	expect(result.type).toBe("pull-requests.list");
	if (result.type === "pull-requests.list") expect(result.catalogue.rows.find(row => row.number === 42)?.projectIds).toEqual([added.project.id]);
	client.close(); old.close();
});
