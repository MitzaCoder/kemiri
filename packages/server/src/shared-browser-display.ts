import { accessSync, constants, readdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { serverSettings } from "./server-settings.ts";

/** Never borrow the desktop's DISPLAY. macOS Chrome uses native windows even with DISPLAY set. */
export function hiddenScreen() {
	if (process.platform !== "linux") return undefined;
	const display = serverSettings.KEMIRI_BROWSER_DISPLAY?.trim();
	if (display) return { display, xvfb: "" };
	const xvfb = Bun.which("Xvfb");
	return xvfb ? { display: "", xvfb } : undefined;
}

/** Use native EGL only where the backend can actually open a render node.
 * Otherwise keep Chromium's normal graphics selection and sandbox. */
export function hasRenderNode() {
	try {
		return readdirSync("/dev/dri").some(name => {
			if (!/^renderD\d+$/.test(name)) return false;
			try { accessSync(join("/dev/dri", name), constants.R_OK | constants.W_OK); return true; }
			catch { return false; }
		});
	} catch { return false; }
}

// Xauthority: FamilyWild, empty address and display number (Xvfb picks the number
// atomically with -displayfd), then length-prefixed protocol name and secret.
function authority() {
	return Buffer.concat([Buffer.from([255, 255, 0, 0, 0, 0, 0, 18]), Buffer.from("MIT-MAGIC-COOKIE-1"), Buffer.from([0, 16]), randomBytes(16)]);
}

// This parent lives in the detached scope, not the backend. It reaps its own X
// server even when Chromium crashes or is closed by a different backend process.
// All paths and settings are arguments, never interpolated into shell source.
const runOnScreen = `
dir=$1; display=$2; xvfb=$3; geometry=$4; shift 4
cleanup() {
	if [ -n "$server" ]; then kill "$server"; wait "$server"; fi
	rm -f -- "$dir/auth" "$dir/display" "$dir/pid"
	rmdir -- "$dir"
}
server=
trap cleanup EXIT
if [ -n "$xvfb" ]; then
	export XAUTHORITY="$dir/auth"
	"$xvfb" -displayfd 3 -auth "$XAUTHORITY" -nolisten tcp -dpi 96 -screen 0 "$geometry" 3>"$dir/display" &
	server=$!
	tries=0
	until read -r number < "$dir/display"; do
		tries=$((tries+1))
		[ "$tries" -lt 200 ] || exit 1
		kill -0 "$server" || exit 1
		sleep 0.05
	done
	display=:$number
fi
export DISPLAY="$display"
"$@" &
browser=$!
echo "$browser" > "$dir/pid"
wait "$browser"
`;

export async function screenCommand(directory: string, screen: NonNullable<ReturnType<typeof hiddenScreen>>, geometry: string, command: string[]) {
	const dir = await mkdtemp(join(directory, "screen-"));
	if (screen.xvfb) await writeFile(join(dir, "auth"), authority(), { mode: 0o600 });
	return { dir, command: ["/bin/sh", "-c", runOnScreen, "shared-browser", dir, screen.display, screen.xvfb, geometry, ...command] };
}
