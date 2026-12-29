/**
 * What Kemiri's own browsers (the shared browser and the workers' test browsers) draw 3D on: the one graphics card the
 * owner named in KEMIRI_BROWSER_GRAPHICS_CARD, or the processor. Linux only; elsewhere Chromium keeps its own choice.
 *
 * Naming a card to a driver is not enough: Mesa, the Vulkan loader and NVIDIA's libraries open other cards while they
 * look around. So a browser that may use a card runs in its own mount namespace whose /dev holds that card's nodes and
 * no other card's. Browsers without a card get Chromium's own software renderer, which opens no graphics device.
 */
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childEnvironment } from "./child-environment.ts";
import { serverSettings } from "./server-settings.ts";

/** `card` is a PCI address and only set when it really draws. `problem` says why a chosen card is not used. */
export type BrowserGraphics = { card?: string; name?: string; problem?: string };

const PROCESSOR_FLAGS = ["--use-gl=angle", "--use-angle=swiftshader"];
const CARD_FLAGS = [
	// Vulkan, because Mesa's EGL needs DRI3, which the shared browser's Xvfb does not have.
	"--use-gl=angle", "--use-angle=vulkan",
	// Pages are put together on the processor: without DRI3 the card cannot present a window, and it stays blank.
	"--disable-gpu-compositing",
	// If the card is lost later, WebGL fails in the page. It must not silently continue on the processor.
	"--disable-software-rasterizer",
];

export function chosenGraphicsCard(): string { return serverSettings.KEMIRI_BROWSER_GRAPHICS_CARD?.trim().toLowerCase() ?? ""; }

/** Appended last, so that they win over flags an agent passes. */
export function graphicsFlags(graphics: BrowserGraphics): string[] {
	if (process.platform !== "linux") return [];
	return graphics.card ? CARD_FLAGS : PROCESSOR_FLAGS;
}

// Runs as root of a new user namespace, which only grants rights over the new mounts. The second unshare returns to the
// real user without those rights, so the browser cannot undo this. The render node number is looked up at every start,
// because it can change. Everything arrives as arguments, never interpolated into the source.
// No braces around variables: systemd-run, which starts the shared browser, would expand them itself.
const onOneCard = `
set -e
uid=$1; gid=$2; slot=$3; shift 3
root=$(mktemp -d)
mount -t tmpfs -o mode=755 tmpfs "$root"
share() { if [ -d "/dev/$1" ]; then mkdir "$root/$1"; else : > "$root/$1"; fi; mount --rbind "/dev/$1" "$root/$1"; }
mkdir "$root/dri"
found=
for entry in /sys/bus/pci/devices/"$slot"/drm/renderD*; do
	node=dri/$(basename "$entry")
	if [ -e "/dev/$node" ]; then share "$node"; found=1; fi
done
if [ -r /proc/driver/nvidia/gpus/"$slot"/information ]; then
	while read -r key word number; do
		if [ "$key $word" = "Device Minor:" ]; then share "nvidia$number"; found=1; fi
	done < /proc/driver/nvidia/gpus/"$slot"/information
	for node in nvidiactl nvidia-modeset nvidia-uvm; do if [ -e "/dev/$node" ]; then share "$node"; fi; done
fi
if [ -z "$found" ]; then echo "no graphics device for $slot" >&2; exit 1; fi
for node in null zero full random urandom tty shm pts; do if [ -e "/dev/$node" ]; then share "$node"; fi; done
ln -s pts/ptmx "$root/ptmx"
ln -s /proc/self/fd "$root/fd"
ln -s fd/0 "$root/stdin"; ln -s fd/1 "$root/stdout"; ln -s fd/2 "$root/stderr"
mount --rbind "$root" /dev
umount -l "$root"
rmdir "$root"
exec unshare --user --map-user="$uid" --map-group="$gid" -- "$@"
`;

/** The command, seeing no graphics card but this one. Its process ID stays the one that was started. */
export function onlyWithCard(card: string, command: string[]): string[] {
	return ["unshare", "--user", "--map-root-user", "--mount", "--", "/bin/sh", "-c", onOneCard, "kemiri-browser",
		String(process.getuid!()), String(process.getgid!()), card, ...command];
}

const PROBE_PAGE = `data:text/html,<body><script>const g=document.createElement("canvas").getContext("webgl2");const d=g%26%26g.getExtension("WEBGL_debug_renderer_info");document.body.textContent="renderer["+(d?g.getParameter(d.UNMASKED_RENDERER_WEBGL):"")+"]"</script>`;

/** Draw on the card once, exactly as the browsers will, and read which renderer the page got. */
async function probe(chromium: string, card: string): Promise<BrowserGraphics> {
	const fallback = "Browsers draw on the processor instead.";
	if (!/^[0-9a-f]{4}:[0-9a-f]{2}:[0-9a-f]{2}\.[0-7]$/.test(card)) {
		return { problem: `KEMIRI_BROWSER_GRAPHICS_CARD is not a PCI address such as 0000:01:00.0. ${fallback}` };
	}
	if (!existsSync(`/sys/bus/pci/devices/${card}`)) return { problem: `There is no graphics card at ${card}. ${fallback}` };
	const profile = await mkdtemp(join(tmpdir(), "kemiri-card-"));
	try {
		const { DISPLAY: _display, WAYLAND_DISPLAY: _wayland, ...env } = childEnvironment();
		const child = Bun.spawn(onlyWithCard(card, [chromium, "--headless=new", `--user-data-dir=${profile}`, "--no-first-run",
			...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), ...CARD_FLAGS, "--dump-dom", PROBE_PAGE]),
		{ env, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 30_000, killSignal: "SIGKILL" });
		const [page, errors] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
		const renderer = /renderer\[(.*?)\]<\/body>/s.exec(page)?.[1];
		if (renderer === undefined) {
			const reason = errors.trim().split("\n").findLast(line => /^(unshare|mount|mktemp|no graphics device)\b/.test(line));
			return { problem: `The browser could not start with only the graphics card at ${card}${reason ? ` (${reason})` : ""}. ${fallback}` };
		}
		if (!renderer || /swiftshader|llvmpipe|softpipe/i.test(renderer)) return { problem: `The graphics card at ${card} could not draw a page. ${fallback}` };
		return { card, name: /Vulkan [\d.]+ \((.+?) \(/.exec(renderer)?.[1] ?? renderer };
	} catch (error) {
		return { problem: `The browser could not start with only the graphics card at ${card} (${error instanceof Error ? error.message : error}). ${fallback}` };
	} finally { await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined); }
}

const probes = new Map<string, Promise<BrowserGraphics>>();
let reported: string | undefined;
/**
 * The chosen card if it draws, otherwise the processor. One check serves both kinds of browser; `again` repeats it.
 * A problem is logged once, not for every browser.
 */
export async function browserGraphics(chromium: string, log: (message: string) => void, again = false): Promise<BrowserGraphics> {
	const card = chosenGraphicsCard();
	if (process.platform !== "linux" || !card) return {};
	const key = JSON.stringify([chromium, card]);
	let result = again ? undefined : probes.get(key);
	if (!result) probes.set(key, result = probe(chromium, card));
	const graphics = await result;
	if (graphics.problem && graphics.problem !== reported) log(`browser graphics: ${graphics.problem}`);
	reported = graphics.problem;
	return graphics;
}
