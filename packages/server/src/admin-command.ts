import type { AdminRequest } from "@kemiri/protocol";
import { dlopen } from "bun:ffi";
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, lstatSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { resolve } from "node:path";

export const adminPath = process.platform === "darwin" ? "/usr/sbin:/usr/bin:/sbin:/bin" : "/run/current-system/sw/bin:/usr/sbin:/usr/bin:/sbin:/bin";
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
export const macAskpass = "/Library/PrivilegedHelperTools/kemiri-askpass";
export const perlPaths = ["/run/current-system/sw/bin/perl", "/usr/bin/perl"];
/** This kind of computer cannot run administrator commands. The message is shown in Settings. */
export class AdminUnsupported extends Error {}
/** Linux needs glibc: the server and the password helper call these functions directly. */
export function requireGlibc(library = "libc.so.6") {
	try {
		dlopen(library, {
			memfd_create: { args: ["ptr", "i32"], returns: "i32" },
			fcntl: { args: ["i32", "i32", "i32"], returns: "i32" },
			socketpair: { args: ["i32", "i32", "i32", "ptr"], returns: "i32" },
			prctl: { args: ["i32", "i32", "i32", "i32", "i32"], returns: "i32" },
		}).close();
	} catch {
		throw new AdminUnsupported("Administrator commands need a Linux system with glibc. This computer does not have it.");
	}
}
export function systemSudo(platform: NodeJS.Platform = process.platform) {
	if (platform === "darwin" && process.getuid?.()) {
		// This release does not install the password helper that macOS needs.
		if (!existsSync(macAskpass)) throw new AdminUnsupported("Administrator commands work on Linux only in this release.");
		for (const path of ["/Library", "/Library/PrivilegedHelperTools", macAskpass]) {
			const file = lstatSync(path);
			if (file.isSymbolicLink() || file.uid !== 0 || file.mode & 0o022 || (path === macAskpass && file.mode & 0o6000))
				throw Error("Untrusted password helper");
		}
		for (const path of ["/bin/sh", "/usr/bin/env", "/usr/bin/perl", macAskpass]) trustedProgram([path]);
		return trustedProgram(["/usr/bin/sudo"], true);
	}
	if (platform !== "linux") throw new AdminUnsupported("Administrator commands work on Linux only in this release.");
	requireGlibc();
	if (
		!["x64", "arm64"].includes(process.arch) ||
		!process.getuid?.() ||
		!/^NoNewPrivs:\s+0$/m.test(readFileSync("/proc/self/status", "utf8"))
	)
		throw Error("Unsupported service");
	trustedProgram(["/bin/sh"]);
	trustedProgram(["/run/current-system/sw/bin/env", "/usr/bin/env"]);
	trustedProgram(perlPaths);
	return trustedProgram(["/run/wrappers/bin/sudo", "/usr/bin/sudo"], true);
}
export type AdminInput = { argv: string[]; cwd?: string; timeoutSeconds?: number; reason: string };
type Pin = AdminRequest["pins"][number];
/** A larger file is not hashed. Its identity, size and times are pinned instead. */
export const hashLimit = 256 * 1024 * 1024;
const denied = (error: unknown) => ["EACCES", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "");

/** Read in pieces so a large file neither fills memory nor holds up the event loop. */
async function hashContents(path: string): Promise<{ sha256: string } | { unchecked: "unreadable" | "too_large" }> {
	try {
		// O_NONBLOCK: a file swapped for a pipe after stat must not hang the open.
		const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
		try {
			if ((await file.stat()).size > hashLimit) return { unchecked: "too_large" };
			const digest = createHash("sha256");
			const piece = Buffer.allocUnsafe(1 << 20);
			let total = 0;
			for (;;) {
				const { bytesRead } = await file.read(piece, 0, piece.length, null);
				if (!bytesRead) return { sha256: digest.digest("hex") };
				// Virtual files report size zero, so the limit also applies to what is read.
				if ((total += bytesRead) > hashLimit) return { unchecked: "too_large" };
				digest.update(piece.subarray(0, bytesRead));
			}
		} finally {
			await file.close();
		}
	} catch (error) {
		if (denied(error)) return { unchecked: "unreadable" };
		throw error;
	}
}

/** What must still be true of a named file when the command runs. Key order is part of the fingerprint. */
async function pinFile(path: string): Promise<Pin | undefined> {
	let file;
	try {
		file = statSync(path, { bigint: true });
	} catch (error) {
		// Anything else is not a file: a flag, a word, or a file the command will create.
		if (!denied(error)) return;
		let target = path;
		try {
			target = readlinkSync(path);
		} catch {
			/* Not a link we can see. */
		}
		return { path, realPath: target, uid: 0, mode: 0, sha256: "", unchecked: "hidden" };
	}
	if (!file.isFile()) return;
	const pin = { path, realPath: realpathSync(path), uid: Number(file.uid), mode: Number(file.mode) };
	const content = await hashContents(path);
	if ("sha256" in content) return { ...pin, sha256: content.sha256 };
	// ctime cannot be set back by a user, so a rewrite shows even if size and mtime are restored.
	const stamp = `${file.dev}:${file.ino}:${file.mtimeNs}:${file.ctimeNs}`;
	return { ...pin, sha256: "", unchecked: content.unchecked, size: Number(file.size), stamp };
}

export async function inspectCommand(input: AdminInput, folder: string) {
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
	try {
		accessSync(executable, constants.X_OK);
	} catch (error) {
		// sudo can run a program that only root may execute.
		if (!denied(error) || !(statSync(executable).mode & 0o111)) throw error;
	}
	const pins: Pin[] = [];
	// A flag such as -la is not a file, even when the folder cannot be searched to prove it.
	const named = new Map(argv.slice(1).map((arg) => [resolve(cwd, arg), arg.startsWith("-")]));
	for (const path of new Set([executable, ...named.keys()])) {
		const pin = await pinFile(path);
		if (pin && !(pin.unchecked === "hidden" && named.get(path))) pins.push(pin);
	}
	if (pins[0]?.path !== executable) throw Error("Expected executable file");
	const details = { argv: [executable, ...argv.slice(1)], reason, cwd, timeoutSeconds, pins };
	return { ...details, fingerprint: createHash("sha256").update(JSON.stringify(details)).digest("hex") };
}
