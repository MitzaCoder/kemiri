import { expect, test } from "bun:test";
import { fetchChannelRelease, fetchYankedTags, RELEASE_STATUS, compareReleaseVersions, releaseChannel, selectChannelRelease } from "./release-versions.ts";

test("SemVer ordering includes pilot, numeric identifiers, stable, build metadata and invalid tags", () => {
	const ordered = ["v0.1.0-pilot.1", "v0.1.0-pilot.2", "v0.1.0-pilot.10", "v0.1.0", "v0.1.1", "v1.0.0"];
	for (let i = 1; i < ordered.length; i++) {
		expect(compareReleaseVersions(ordered[i - 1]!, ordered[i]!)).toBe(-1);
		expect(compareReleaseVersions(ordered[i]!, ordered[i - 1]!)).toBe(1);
	}
	for (const [a, b] of [["1.0.0-alpha", "1.0.0-alpha.1"], ["1.0.0-1", "1.0.0-alpha"], ["1.0.0-beta.2", "1.0.0-beta.11"]]) expect(compareReleaseVersions(a!, b!)).toBe(-1);
	expect(compareReleaseVersions("v1.0.0+build.1", "1.0.0+other")).toBe(0);
	for (const invalid of ["latest", "01.2.3", "1.2", "1.2.3-pilot.01", "../../oops"]) expect(compareReleaseVersions(invalid, "1.0.0")).toBeUndefined();
});

test("pilot includes prereleases and stable; stable excludes prerelease flags and tags, drafts and invalid tags", () => {
	const release = (tag_name: string, prerelease = false, draft = false) => ({ tag_name, prerelease, draft });
	const feed = [release("v0.1.0"), release("v0.2.0-pilot.2", true), release("v0.2.0-pilot.1", true), release("v9.0.0", false, true), release("garbage")];
	expect(selectChannelRelease(feed, "stable")?.version).toBe("v0.1.0");
	expect(selectChannelRelease(feed, "pilot")?.version).toBe("v0.2.0-pilot.2");
	expect(selectChannelRelease([...feed, release("v0.2.0")], "pilot")?.version).toBe("v0.2.0");
	expect(selectChannelRelease([release("v0.1.0-pilot.1")], "stable")).toBeNull();
	expect(selectChannelRelease([release("v0.1.0", true)], "stable")).toBeNull();
	expect(selectChannelRelease(null, "pilot")).toBeNull();
	expect(releaseChannel("v0.1.0-pilot.1")).toBe("pilot");
	expect(releaseChannel("v0.1.0")).toBe("stable");
});

test("pilot never selects candidates, even when GitHub mislabels a prerelease", () => {
	const feed = ["v1.0.0-pilot.2", "v1.0.0-rc.2", "v1.0.0-rc.10", "v1.0.0-canary.3"].map(tag_name => ({ tag_name, draft: false, prerelease: false }));
	expect(selectChannelRelease(feed, "pilot")?.version).toBe("v1.0.0-pilot.2");
	expect(selectChannelRelease(feed, "stable")).toBeNull();
	expect(selectChannelRelease(feed, "rc")?.version).toBe("v1.0.0-rc.10");
	expect(releaseChannel("v1.0.0-rc.2")).toBe("rc");
});

test("the stop list only subtracts tags for this OS and fails open", async () => {
	const latest = "v1.1.0", previous = "v1.0.0";
	const feed = [latest, previous].map(tag_name => ({ tag_name, draft: false, prerelease: false }));
	const mock = (status: () => Response) => (async url => url === RELEASE_STATUS ? status() : Response.json(feed)) as typeof fetch;
	const mac = mock(() => Response.json({ yanked: { [latest]: { platforms: ["darwin"] } } }));
	expect(await fetchYankedTags(mac, "linux")).toEqual(new Set());
	expect(await fetchYankedTags(mac, "darwin")).toEqual(new Set([latest]));
	const halted = mock(() => Response.json({ yanked: { [latest]: { platforms: [process.platform] } } }));
	expect((await fetchChannelRelease("stable", halted)).version).toBe(previous);
	for (const status of [() => { throw Error("offline"); }, () => new Response("broken"), () => new Response(null, { status: 503 }), () => Response.json({ yanked: { [latest]: { platforms: "linux" } } })]) {
		expect((await fetchChannelRelease("stable", mock(status))).version).toBe(latest);
	}
});
