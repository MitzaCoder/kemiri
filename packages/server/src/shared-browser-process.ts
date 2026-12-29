/**
 * The shared browser's Chromium: one process per backend with one lasting profile folder under the backend's data
 * directory. It is started detached, so a backend restart or deploy leaves it running, and found again through the
 * saved DevTools endpoint. A planned stop uses `Browser.close`, which lets Chromium write its cookies.
 *
 * Kemiri's own launcher: this module sets the flags itself and never inherits `AGENT_BROWSER_ALLOWED_DOMAINS` or any
 * other worker-browser setting. The pinned CLI refuses an allowed-domains list together with `--cdp`.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readlink, rm } from "node:fs/promises";
import { BROWSER_SCREENS, type BrowserScreen } from "@kemiri/protocol";
import { hostname } from "node:os";
import { join } from "node:path";
import { type BrowserGraphics, browserGraphics, chosenGraphicsCard, graphicsFlags, onlyWithCard } from "./browser-graphics.ts";
import { hiddenScreen, screenCommand } from "./shared-browser-display.ts";
import { linuxBrowserAdvice } from "./agent-browser.ts";
import { childEnvironment } from "./child-environment.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { CdpConnection } from "./shared-browser-cdp.ts";
import { runUserScopeCommand } from "./managed-app-process.ts";
import { scopeCommand, UserScopeProbe, userScopeEnvironment } from "./user-scopes.ts";

export type ChromiumHandle = { displayDir?: string; screen?: BrowserScreen; port: number; wsUrl: string; version: string; pid: number | undefined; headed: boolean; adopted: boolean; graphics?: BrowserGraphics; chosenCard?: string };
type ChromiumRecord = { displayDir?: string; screen?: BrowserScreen; pid: number | undefined; port: number; startedAt: string; wsUrl?: string; headed?: boolean;
	/** What it draws on, and the setting it was started with (empty for none). */
	graphics?: BrowserGraphics; chosenCard?: string };

export const CHROMIUM_FLAGS = [
	"--no-first-run",
	"--no-default-browser-check",
	"--disable-background-networking",
	"--disable-features=Translate,MediaRouter,OptimizationHints",
	"--password-store=basic",
	// A page cannot find the machine's addresses through WebRTC.
	"--webrtc-ip-handling-policy=disable_non_proxied_udp",
] as const;

export async function chromiumVersionOf(port: number): Promise<{ webSocketDebuggerUrl: string; browser: string } | undefined> {
	try {
		const response = await fetch(`http://127.0.0.1:${port}/json/version`, { redirect: "error", signal: AbortSignal.timeout(2_000) });
		if (!response.ok) return undefined;
		const body = await response.json() as { webSocketDebuggerUrl?: string; Browser?: string };
		return typeof body.webSocketDebuggerUrl === "string" && body.webSocketDebuggerUrl.startsWith(`ws://127.0.0.1:${port}/devtools/browser/`)
			? { webSocketDebuggerUrl: body.webSocketDebuggerUrl, browser: String(body.Browser ?? "") } : undefined;
	} catch { return undefined; }
}

function readEndpoint(profile: string): { port: number } | undefined {
	try {
		const [port] = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n");
		const number = Number(port);
		return Number.isInteger(number) && number > 0 && number < 65536 ? { port: number } : undefined;
	} catch { return undefined; }
}

export const SCREEN_FAILURE = `The shared browser could not start on its hidden screen. Check that Xvfb can start. ${linuxBrowserAdvice}.`;
/** Linux only. One line per system, for the owner to copy; a list, so that Markdown views keep the lines apart. */
export const XVFB_MISSING = [
	"The shared browser needs Xvfb, a hidden screen, on the computer Kemiri runs on. Install it there, then try again.",
	"- Debian or Ubuntu: sudo apt install xvfb",
	"- Fedora: sudo dnf install xorg-x11-server-Xvfb",
	"- Arch: sudo pacman -S xorg-server-xvfb",
	"- Nix: nix profile install nixpkgs#xvfb",
].join("\n");

/** Never remove a lock by age or by a failed DevTools probe. Chromium arbitrates
 * stale local locks itself, without a check-then-unlink race with another launch. */
export async function checkProfile(profile: string): Promise<void> {
	if (process.platform !== "linux") return;
	if (Buffer.byteLength(join(profile, "SingletonSocket")) >= 108) {
		throw new Error("The shared browser profile path is too long. Use a shorter backend data directory (socket path must be under 108 bytes).");
	}
	const lock = await readlink(join(profile, "SingletonLock")).catch(error => {
		if (error.code !== "ENOENT") throw new Error("Cannot verify the shared browser profile lock. Check the profile before restarting.");
	});
	if (!lock) return;
	const match = /^(.+)-(\d+)$/.exec(lock);
	const pid = Number(match?.[2]);
	if (match?.[1] === hostname() && Number.isSafeInteger(pid) && pid > 1 && pid <= 0x7fffffff) {
		try { process.kill(pid, 0); } catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
		}
	}
	throw new Error("The shared browser profile is locked. Close the other browser using this profile before restarting.");
}

export class ChromiumProcess {
	readonly profile: string;
	readonly #recordPath: string;
	readonly #scope: UserScopeProbe;
	#ensuring: Promise<ChromiumHandle> | undefined;
	/** The Chromium this object last started or adopted, so a planned stop still finds it after its profile folder is gone. */
	#known: ChromiumHandle | undefined;

	get dimensions() { return BROWSER_SCREENS[this.options.screen()]; }

	constructor(readonly options: {
		screen: () => BrowserScreen;
		directory: string;
		executable: () => string | null;
		log: (message: string) => void;
		/** Test seam: how the process is started. */
		start?: (command: string[], env: Record<string, string | undefined>) => number | undefined;
		scopePrefix?: string;
	}) {
		this.profile = join(options.directory, "profile");
		this.#recordPath = join(options.directory, "chromium.json");
		this.#scope = new UserScopeProbe(userScopeEnvironment, runUserScopeCommand, reason => options.log(`shared browser: no user scope (${reason}); Chromium will not survive a backend service restart`));
	}

	/** Chromium is running now with this profile; its handle, or undefined. Never starts anything. */
	async adopt(): Promise<ChromiumHandle | undefined> {
		const record = await readJsonFile(this.#recordPath).catch(() => undefined) as ChromiumRecord | undefined;
		const endpoint = record?.wsUrl ? record : readEndpoint(this.profile);
		if (!endpoint) return undefined;
		const version = await chromiumVersionOf(endpoint.port);
		if (!version || (record?.wsUrl && record.wsUrl !== version.webSocketDebuggerUrl)) return undefined;
		return this.#known = { displayDir: record?.displayDir, screen: record?.screen, port: endpoint.port, wsUrl: version.webSocketDebuggerUrl, version: version.browser,
			pid: record?.port === endpoint.port ? record.pid : undefined, headed: record?.headed === true, adopted: true, graphics: record?.graphics, chosenCard: record?.chosenCard };
	}

	/** Adopt a running Chromium or start one. Concurrent callers share one start. */
	ensure(): Promise<ChromiumHandle> {
		if (!this.#ensuring) this.#ensuring = this.#ensure().finally(() => { this.#ensuring = undefined; });
		return this.#ensuring;
	}

	async #ensure(): Promise<ChromiumHandle> {
		const existing = await this.adopt();
		const preset = this.options.screen();
		// Compare the setting, not the result: a card that failed at the last start does not restart a running browser.
		if (existing?.screen === preset && (process.platform !== "linux" || existing.chosenCard === chosenGraphicsCard())) return existing;
		// A detached pre-preset browser, a backend stopped between saving and restarting, or another graphics card setting.
		if (existing) await this.close();
		const { width, height } = BROWSER_SCREENS[preset];
		const executable = this.options.executable();
		if (!executable) throw new Error("No Chromium or Chrome was found. Install one or set KEMIRI_BROWSER_EXECUTABLE.");
		await checkProfile(this.profile);
		await mkdir(this.profile, { recursive: true, mode: 0o700 });
		await rm(join(this.profile, "DevToolsActivePort"), { force: true });
		// Port zero itself switches on navigator.webdriver. Ask the OS for an ephemeral
		// port, then pass the number explicitly and verify Chromium's pid before use.
		const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
		const port = listener.port;
		listener.stop(true);
		const args = [`--user-data-dir=${this.profile}`, "--remote-debugging-address=127.0.0.1", `--remote-debugging-port=${port}`, ...CHROMIUM_FLAGS,
			`--window-size=${width},${height}`, "--window-position=0,0", "--force-device-scale-factor=1",
			...(process.getuid?.() === 0 ? ["--no-sandbox"] : []),
			// Keep session cookies but never open the previous windows before Fetch is attached.
			"--restore-last-session", "--no-startup-window"];
		const screen = hiddenScreen();
		if (screen) {
			const chosenCard = chosenGraphicsCard();
			// Nothing here controls a screen the owner runs: its X server can hand Chromium its own graphics card.
			const graphics: BrowserGraphics = chosenCard && screen.display
				? { problem: "A browser on the screen named by KEMIRI_BROWSER_DISPLAY cannot be kept on one graphics card. It draws on the processor instead." }
				: await browserGraphics(executable, this.options.log, true);
			if (chosenCard && screen.display) this.options.log(`browser graphics: ${graphics.problem}`);
			// Keep SwiftShader for 3D only. Simulating GPU composition is much slower on Xvfb.
			const launch = await screenCommand(this.options.directory, screen, `${width}x${height}x24`,
				[executable, "--ozone-platform=x11", ...args, ...graphicsFlags(graphics), ...(graphics.card ? [] : ["--disable-gpu-compositing"])]);
			await this.#launch(graphics.card ? onlyWithCard(graphics.card, launch.command) : launch.command);
			const handle = await this.#waitForBrowser(port, preset, { dir: launch.dir, graphics, chosenCard });
			if (handle) return handle;
			throw new Error(SCREEN_FAILURE);
		}
		if (process.platform === "linux") throw new Error(XVFB_MISSING);
		const pid = await this.#launch([executable, "--headless=new", `--screen-info={${width}x${height}}`, ...args]);
		const handle = await this.#waitForBrowser(port, preset, { pid });
		if (handle) return handle;
		throw new Error("Chromium did not start");
	}

	async #waitForBrowser(port: number, screen: BrowserScreen, start: { dir: string; graphics: BrowserGraphics; chosenCard: string } | { pid: number | undefined }) {
		const headed = "dir" in start;
		const browserPid = () => headed ? Number(readFileSync(join(start.dir, "pid"), "utf8")) : start.pid;
		try {
			for (let attempt = 0; attempt < 150; attempt++) {
				if (headed && !existsSync(start.dir)) return undefined;
				const version = await chromiumVersionOf(port);
				if (!version) { await Bun.sleep(100); continue; }
				const pid = browserPid();
				const wsUrl = version.webSocketDebuggerUrl;
				const cdp = await CdpConnection.connect(wsUrl, 3000);
				try {
					const { processInfo } = await cdp.send<{ processInfo: { type: string; id: number }[] }>("SystemInfo.getProcessInfo", {});
					if (!processInfo.some(p => p.type === "browser" && p.id === pid)) throw new Error("Unexpected Chromium on the debugging port");
				} finally { cdp.close(); }
				const record = { ...("dir" in start && existsSync(join(start.dir, "auth")) ? { displayDir: start.dir } : {}), screen, pid, port, wsUrl, headed, ...("dir" in start ? { graphics: start.graphics, chosenCard: start.chosenCard } : {}), startedAt: new Date().toISOString() } satisfies ChromiumRecord;
				await writeJsonFile(this.#recordPath, record, 0o600);
				return this.#known = { ...record, version: version.browser, adopted: false };
			}
			throw new Error(headed ? SCREEN_FAILURE : "Chromium did not start");
		} catch (error) {
			// A failed DevTools handshake must not leave a browser holding the profile.
			try { this.#terminate(browserPid()); } catch { /* No child. */ }
			throw error;
		}
	}

	async #launch(command: string[]): Promise<number | undefined> {
		const env = userScopeEnvironment();
		if (this.options.start) return this.options.start(command, env);
		const scope = await this.#scope.binary();
		// A previous scope can still be reaping Xvfb during a quick restart.
		const unit = this.options.scopePrefix ? `${this.options.scopePrefix}-${crypto.randomUUID()}.scope` : undefined;
		const full = scope ? scopeCommand(scope, command, { unit, description: "Kemiri shared browser" }) : command;
		const child = spawn(full[0]!, full.slice(1), { detached: true, stdio: "ignore", env: { ...childEnvironment(), ...(scope ? env : {}) } });
		child.on("error", error => this.options.log(`shared browser: could not start Chromium: ${error.message}`));
		child.unref();
		return child.pid;
	}

	/** Planned stop: `Browser.close` writes the cookie store, then wait for Chromium to be gone. */
	async close(connection?: CdpConnection): Promise<void> {
		const handle = (await this.adopt()) ?? this.#known;
		if (!handle) return;
		let own = connection;
		try {
			own ??= await CdpConnection.connect(handle.wsUrl, 3_000);
			await own.send("Browser.close", {}, undefined, 5_000).catch(() => undefined);
		} catch { /* Fall through to the signal below. */ }
		if (!connection) own?.close();
		for (let attempt = 0; attempt < 100; attempt++) {
			// DevTools can stop listening before Chromium releases the profile lock.
			if (!(await chromiumVersionOf(handle.port)) && !(handle.pid && this.#ownsPid(handle.pid))) break;
			await Bun.sleep(100);
		}
		this.#terminate(handle.pid);
		this.#known = undefined;
		await rm(this.#recordPath, { force: true });
	}

	#terminate(pid: number | undefined) {
		if (pid && pid > 1 && this.#ownsPid(pid)) { try { process.kill(pid, "SIGTERM"); } catch { /* Already gone. */ } }
	}

	/** The pid is a Chromium started with this profile (so a recycled pid is never signalled). */
	#ownsPid(pid: number): boolean {
		try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").includes(`--user-data-dir=${this.profile}`); } catch { return false; }
	}
}
