import { expect, test } from "bun:test";
import { HarnessClient } from "../src/index.ts";
import { createSetup, TestClient } from "../../server/test/support.ts";
import { syntheticRemote, links, source } from "../../server/test/fixtures/pull-requests/remote.ts";

test("a pull review can finish after the ordinary client request deadline", async () => {
	const fixture = await syntheticRemote();
	let client: HarnessClient | undefined;
	try {
		const setup = await createSetup({ githubReviews: { remote: () => fixture.remote, run: async (command, args, options) => {
			if (args.some(arg => arg.startsWith("query=query($owner:"))) await Bun.sleep(200);
			return fixture.run(command, args, options);
		} } });
		const admin = await TestClient.open(setup.server);
		await admin.hello();
		const added = await admin.request({ type: "projects.add", path: setup.projectDir });
		if (added.type !== "projects.add") throw Error("No project");
		await admin.request({ type: "projects.configure", projectId: added.project.id, links: await links() });
		admin.close();
		client = new HarnessClient({ url: setup.server.url.replace(/^http/, "ws") + "/ws", clientFeatures: ["pull-requests", "pull-diffs"], requestTimeoutMs: 50, reconnect: false });
		await client.whenReady(5_000);
		const review = await client.readPullReview(added.project.id, source.ref);
		expect(review.title).toBe("Add allergen filter");
		expect(review.files).toHaveLength(2);
	} finally { client?.close(); await fixture.close(); }
});

