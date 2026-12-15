/**
 * How a backend's connection reads: the badge's words and tone, and the dot's colour.
 * The badge component and the projects sidebar's rail both read these.
 */
import { describe, expect, test } from "bun:test";
import { connectionBadgeClass, connectionDotClass, connectionStatusLabel, connectionView } from "../src/lib/connection.ts";

describe("connection view", () => {
	test("names each state and its tone", () => {
		expect(connectionView({ status: "ready", attempt: 0 })).toEqual({
			label: "Connected",
			tone: "ok",
			title: undefined,
		});
		expect(connectionView({ status: "connecting", attempt: 0 })).toMatchObject({ label: "Connecting…", tone: "warn" });
		expect(connectionView({ status: "closed", attempt: 0 })).toMatchObject({ label: "Offline", tone: "err" });
		expect(connectionView({ status: "idle", attempt: 0 })).toMatchObject({ label: "Starting…", tone: "muted" });
	});

	test("counts reconnect attempts so a stuck backend is visible", () => {
		expect(connectionView({ status: "reconnecting", attempt: 0 }).label).toBe("Reconnecting…");
		expect(connectionView({ status: "reconnecting", attempt: 3 }).label).toBe("Reconnecting (3)…");
	});

	test("the sidebar status drops the retry counter while the tooltip and Settings keep it", () => {
		expect(connectionStatusLabel({ status: "reconnecting", attempt: 1341 })).toBe("Reconnecting…");
		expect(connectionView({ status: "reconnecting", attempt: 1341 }).label).toBe("Reconnecting (1341)…");
		expect(connectionStatusLabel({ status: "connecting", attempt: 0 })).toBe("Connecting…");
		expect(connectionStatusLabel({ status: "closed", attempt: 0 })).toBe("Offline");
		expect(connectionStatusLabel({ status: "ready", attempt: 0 })).toBe("Connected");
	});

	test("the tooltip prefers what went wrong over the server's name", () => {
		expect(connectionView({ status: "closed", attempt: 0, error: "Connection refused" }).title).toBe(
			"Connection refused",
		);
		expect(
			connectionView({ status: "ready", attempt: 0, server: { name: "aiki", version: "0.1.0" } }).title,
		).toBe("aiki");
	});

	test("every tone has a badge and a dot", () => {
		expect(connectionBadgeClass("ok")).toContain("emerald");
		expect(connectionBadgeClass("warn")).toContain("amber");
		expect(connectionBadgeClass("err")).toContain("destructive");
		expect(connectionBadgeClass("muted")).toContain("muted-foreground");
		expect(connectionDotClass("ok")).toContain("emerald");
		expect(connectionDotClass("warn")).toContain("amber");
		expect(connectionDotClass("err")).toContain("destructive");
		expect(connectionDotClass("muted")).toContain("muted-foreground");
	});
});
