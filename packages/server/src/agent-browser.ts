import { childEnvironment } from "./child-environment.ts";
import { serverSettings } from "./server-settings.ts";

export const linuxBrowserAdvice = "Install a sandboxed browser package for this system (for example, Google Chrome on Ubuntu). Do not disable the sandbox";

export function findBrowserExecutable(setting = serverSettings.KEMIRI_BROWSER_EXECUTABLE, path = childEnvironment().PATH ?? ""): string | null {
	if (setting?.trim()) return Bun.which(setting.trim(), { PATH: path });
	for (const name of ["google-chrome", "google-chrome-stable", "chrome", "chromium", "chromium-browser",
		...(process.platform === "darwin" ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"] : [])]) {
		const found = Bun.which(name, { PATH: path });
		if (found) return found;
	}
	return null;
}

