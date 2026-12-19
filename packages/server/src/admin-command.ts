import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";

export const adminPath = "/run/current-system/sw/bin:/usr/sbin:/usr/bin:/sbin:/bin";
export function trustedProgram(paths: string[], setuid = false) {
	for (const path of paths) {
		if (!existsSync(path)) continue;
		const file = statSync(path);
		accessSync(path, constants.X_OK);
		if (!file.isFile() || file.uid !== 0 || file.mode & 0o022 || (setuid && !(file.mode & 0o4000))) break;
		return path;
	}
	throw Error("Missing trusted program");
}
export function linuxSudo() {
	if (
		process.platform !== "linux" ||
		!process.getuid?.() ||
		!/^NoNewPrivs:\s+0$/m.test(readFileSync("/proc/self/status", "utf8"))
	)
		throw Error("Unsupported service");
	trustedProgram(["/bin/sh"]);
	trustedProgram(["/run/current-system/sw/bin/env", "/usr/bin/env"]);
	trustedProgram(["/run/current-system/sw/bin/timeout", "/usr/bin/timeout"]);
	return trustedProgram(["/run/wrappers/bin/sudo", "/usr/bin/sudo"], true);
}
export type AdminInput = { argv: string[]; cwd?: string; timeoutSeconds?: number; reason: string };
export function inspectCommand(input: AdminInput, folder: string) {
	const { argv, reason, timeoutSeconds = 120 } = input;
	if (
		!argv[0] ||
		!reason.trim() ||
		argv.some((arg) => arg.includes("\0") || Buffer.from(arg).toString() !== arg) ||
		!Number.isInteger(timeoutSeconds) ||
		timeoutSeconds < 1 ||
		timeoutSeconds > 1800
	)
		throw Error("Invalid command");
	const cwd = realpathSync(resolve(folder, input.cwd ?? "."));
	if (!statSync(cwd).isDirectory()) throw Error("Not a directory");
	const name = argv[0];
	const executable = name.includes("/")
		? resolve(cwd, name)
		: adminPath
				.split(":")
				.map((dir) => resolve(dir, name))
				.find((path) => existsSync(path));
	if (!executable) throw Error("Program not found");
	accessSync(executable, constants.X_OK);
	const pins = [];
	for (const path of new Set([executable, ...argv.slice(1).map((arg) => resolve(cwd, arg))])) {
		if (!existsSync(path)) continue;
		const file = statSync(path);
		if (!file.isFile()) continue;
		pins.push({
			path,
			realPath: realpathSync(path),
			uid: file.uid,
			mode: file.mode,
			sha256: createHash("sha256").update(readFileSync(path)).digest("hex"),
		});
	}
	if (pins[0]?.path !== executable) throw Error("Expected executable file");
	const details = { argv: [executable, ...argv.slice(1)], reason, cwd, timeoutSeconds, pins };
	return { ...details, fingerprint: createHash("sha256").update(JSON.stringify(details)).digest("hex") };
}
