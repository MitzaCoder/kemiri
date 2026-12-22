import { expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SharedBrowser } from "../src/shared-browser.ts";

async function startWithoutXvfb(platform: NodeJS.Platform) {
	const dataDir = await mkdtemp(join(tmpdir(), "no-xvfb-"));
	const real = process.platform;
	const which = Bun.which;
	const spy = spyOn(Bun, "which").mockImplementation((name, options) => name === "Xvfb" ? null : which(name, options));
	Object.defineProperty(process, "platform", { value: platform });
	const commands: string[][] = [];
	const browser = new SharedBrowser({ dataDir, log() {}, findChromium: () => "chromium", agentCommand: async () => null,
		startChromium(command) { commands.push(command); throw new Error("not started here"); } });
	try {
		const error = await browser.host.connect().then(() => "", (failure: Error) => failure.message);
		return { error, commands, status: await browser.status(), availability: await browser.availability(true) };
	} finally {
		Object.defineProperty(process, "platform", { value: real });
		spy.mockRestore();
		await rm(dataDir, { recursive: true, force: true });
	}
}

test.skipIf(Boolean(process.env.KEMIRI_BROWSER_DISPLAY))("a Linux start without Xvfb names the install command for common systems", async () => {
	const { error, commands, status, availability } = await startWithoutXvfb("linux");
	expect(commands).toEqual([]);
	for (const command of ["sudo apt install xvfb", "sudo dnf install xorg-x11-server-Xvfb", "sudo pacman -S xorg-server-xvfb", "nix profile install nixpkgs#xvfb"])
		expect(error).toContain(command);
	// Settings shows the same words, as does the agent's tool result, which carries the start error.
	expect(status).toMatchObject({ available: false, reason: error });
	expect(availability).toEqual({ available: false, reason: error });
});

test("macOS does not mention Xvfb", async () => {
	const { error, commands, status, availability } = await startWithoutXvfb("darwin");
	expect(commands[0]).toContain("--headless=new");
	expect(availability).toEqual({ available: true });
	expect(JSON.stringify([error, status.reason])).not.toContain("Xvfb");
});
