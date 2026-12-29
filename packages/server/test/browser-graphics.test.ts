import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserGraphics, graphicsFlags, onlyWithCard } from "../src/browser-graphics.ts";
import { childEnvironment } from "../src/child-environment.ts";
import { WorkerBrowserService, workerBrowserInstructions } from "../src/worker-browser.ts";

const SETTING = "KEMIRI_BROWSER_GRAPHICS_CARD";
const original = process.env[SETTING];
afterEach(() => { if (original === undefined) delete process.env[SETTING]; else process.env[SETTING] = original; });
// Made up: PCI bus ff, device 1f is not a graphics card on any computer that runs this suite.
const MISSING = "0000:ff:1f.7";
const linux = process.platform === "linux";

test("without a chosen card both browsers get the processor and nothing is started", async () => {
	delete process.env[SETTING];
	const logs: string[] = [];
	expect(await browserGraphics("/must/not/start", message => { logs.push(message); })).toEqual({});
	expect(logs).toEqual([]);
	expect(graphicsFlags({})).toEqual(linux ? ["--use-gl=angle", "--use-angle=swiftshader"] : []);
});

test.skipIf(!linux)("a wrong or missing card falls back to the processor and is logged once", async () => {
	const logs: string[] = [];
	const log = (message: string) => { logs.push(message); };
	process.env[SETTING] = "renderD128";
	expect((await browserGraphics("/must/not/start", log)).problem).toContain("not a PCI address");
	process.env[SETTING] = MISSING;
	const graphics = await browserGraphics("/must/not/start", log);
	expect(graphics).toEqual({ problem: `There is no graphics card at ${MISSING}. Browsers draw on the processor instead.` });
	await browserGraphics("/must/not/start", log);
	await browserGraphics("/must/not/start", log, true);
	expect(logs).toHaveLength(2);
	expect(graphicsFlags(graphics)).toContain("--use-angle=swiftshader");
});

test.skipIf(!linux)("a browser never starts when its card has no device, and systemd-run leaves the script alone", async () => {
	const root = await mkdtemp(join(tmpdir(), "browser-card-"));
	try {
		const started = join(root, "started");
		const command = onlyWithCard(MISSING, ["touch", started]);
		expect(command.join(" ")).not.toContain("${");
		// Fails either because the card is missing or because this computer refuses user namespaces.
		expect(await Bun.spawn(command, { env: childEnvironment(), stdout: "ignore", stderr: "ignore" }).exited).not.toBe(0);
		expect(await Bun.file(started).exists()).toBe(false);
	} finally { await rm(root, { recursive: true, force: true }); }
});

test.skipIf(!linux)("a worker's own flags cannot choose a card; a card that is gone moves a resumed worker to the processor and says so", async () => {
	delete process.env[SETTING];
	const root = await mkdtemp(join(tmpdir(), "browser-card-"));
	const chromium = join(root, "chromium");
	const cli = join(root, "cli");
	await writeFile(chromium, `#!/bin/sh\necho "$@"\n`, { mode: 0o755 });
	await writeFile(cli, `#!/bin/sh\nexec "$AGENT_BROWSER_EXECUTABLE_PATH" "$@"\n`, { mode: 0o755 });
	const logs: string[] = [];
	const options = { dataDir: root, log: (message: string) => { logs.push(message); }, findBrowser: () => chromium, command: () => cli };
	const service = new WorkerBrowserService(options);
	try {
		const browser = await service.prepare("project", 1, await service.ensureReady());
		if (typeof browser === "string") throw new Error(browser);
		expect(workerBrowserInstructions(browser)).toContain("It draws 3D on the processor");
		const open = async () => {
			const child = Bun.spawn([browser.launcher, "--use-angle=gl-egl"], { env: childEnvironment(), stdout: "pipe", stderr: "pipe" });
			return { out: (await new Response(child.stdout).text()).trim(), err: await new Response(child.stderr).text() };
		};
		expect(await open()).toEqual({ out: "--use-angle=gl-egl --use-gl=angle --use-angle=swiftshader", err: "" });

		const key = new Bun.Glob("*.json").scanSync(join(root, "tools/browser-workers")).next().value as string;
		const record = join(root, "tools/browser-workers", key);
		await writeFile(record, JSON.stringify({ ...browser, card: MISSING }));
		expect(workerBrowserInstructions({ ...browser, card: MISSING })).toContain(`It draws 3D on the graphics card ${MISSING}`);
		await new WorkerBrowserService(options).wait("project", 1);
		const resumed = await open();
		expect(resumed.out).toEndWith("--use-angle=swiftshader");
		expect(resumed.err).toContain("It now draws on the processor");
		expect(JSON.parse(await readFile(record, "utf8")).card).toBeUndefined();
		expect(logs.filter(line => line.includes(MISSING))).toHaveLength(1);
	} finally {
		await service.cleanup("project", 1, true);
		await rm(root, { recursive: true, force: true });
	}
});
