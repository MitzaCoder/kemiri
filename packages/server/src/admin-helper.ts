/** Runs only as a child. No diagnostic channel, inherited secrets, password arguments or secret files. */
import { dlopen, ptr } from "bun:ffi";
import { createECDH, createDecipheriv } from "node:crypto";
import { closeSync, readSync, writeSync } from "node:fs";
import { createInterface } from "node:readline";
import { adminPath, inspectCommand, trustedProgram } from "./admin-command.ts";
import { childEnvironment } from "./child-environment.ts";

const libc = dlopen("libc.so.6", {
	prctl: { args: ["i32", "i32", "i32", "i32", "i32"], returns: "i32" },
	socketpair: { args: ["i32", "i32", "i32", "ptr"], returns: "i32" },
}).symbols;
function protect() {
	if (libc.prctl(4, 0, 0, 0, 0) !== 0 || libc.prctl(3, 0, 0, 0, 0) !== 0) throw Error();
}
function send(value: object) {
	writeSync(1, JSON.stringify(value) + "\n");
}
function askpass() {
	// fd 0 is an unnamed socket inherited directly from sudo. Only sudo receives stdout.
	writeSync(0, "?");
	const bytes = Buffer.alloc(256);
	try {
		for (let n = 0; n < bytes.length; n++) {
			if (readSync(0, bytes, n, 1, null) !== 1) throw Error();
			if (bytes[n] === 10) {
				if (!n || writeSync(1, bytes, 0, n + 1) !== n + 1) throw Error();
				return;
			}
		}
		throw Error();
	} finally {
		bytes.fill(0);
	}
}
function openSeal(key: ReturnType<typeof createECDH>, aad: string, sealed: string) {
	const bytes = Buffer.from(sealed, "base64");
	const secret = key.computeSecret(bytes.subarray(0, 65));
	try {
		const decipher = createDecipheriv("aes-256-gcm", secret, bytes.subarray(65, 77));
		decipher.setAAD(Buffer.from(aad));
		decipher.setAuthTag(bytes.subarray(-16));
		const password = decipher.update(bytes.subarray(77, -16));
		decipher.final();
		if (!password.length || password.length > 254 || [0, 10, 13].some((b) => password.includes(b))) throw Error();
		return password;
	} finally {
		secret.fill(0);
	}
}
// sudo runs this fixed barrier, never a project script. Only fixed shell code, argv passed literally.
// A closed channel or failed recheck cannot launch anything. No command inherits the socket.
const barrier = `printf '!' >&0 || exit 125
IFS= read -r answer || exit 125
[ "$answer" = go ] || exit 125
exec </dev/null 2>&1
cd -- "$1" || exit 125
shift
exec "$@"`;
async function run() {
	const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
	const { command, sudo, aad, ask } = JSON.parse((await lines.next()).value!);
	const key = createECDH("prime256v1");
	send({ publicKey: key.generateKeys("base64") });
	const sealed = (await lines.next()).value!;
	const unchanged = () => {
		try {
			return inspectCommand(command, command.cwd).fingerprint === command.fingerprint;
		} catch {
			return false;
		}
	};
	if (!unchanged()) return send({ status: "file_changed" });
	const password = openSeal(key, aad, sealed);
	const fds = new Int32Array(2);
	try {
		const env = trustedProgram(["/run/current-system/sw/bin/env", "/usr/bin/env"]);
		const timeout = trustedProgram(["/run/current-system/sw/bin/timeout", "/usr/bin/timeout"]);
		if (libc.socketpair(1, 0x80001, 0, ptr(fds)) !== 0) throw Error(); // AF_UNIX, STREAM | CLOEXEC
		const fd = fds[0]!;
		const child = Bun.spawn(
			[
				sudo,
				"-A",
				"-k",
				"--",
				"/bin/sh",
				"-c",
				barrier,
				"admin",
				command.cwd,
				env,
				"-i",
				`PATH=${adminPath}`,
				"HOME=/root",
				"LANG=C",
				timeout,
				"-k",
				"5",
				String(command.timeoutSeconds),
				...command.argv,
			],
			{
				cwd: "/",
				env: childEnvironment({ PATH: adminPath, SUDO_ASKPASS: ask, LANG: "C", BUN_DISABLE_CRASH_REPORTING: "1" }),
				stdin: fds[1]!,
				stdout: "pipe",
				stderr: "ignore",
			},
		);
		closeSync(fds[1]!);
		let used = false,
			started = false,
			changed = false;
		const byte = Buffer.alloc(1);
		try {
			while (readSync(fd, byte, 0, 1, null) === 1) {
				if (byte[0] === 63 && !used) {
					used = true;
					if (writeSync(fd, password) !== password.length) throw Error();
					password.fill(0);
					writeSync(fd, "\n");
				} else if (byte[0] === 33) {
					if (!unchanged()) {
						changed = true;
						break;
					}
					password.fill(0);
					send({ status: "ready", used });
					if ((await lines.next()).value !== "go") throw Error();
					writeSync(fd, "go\n");
					started = true;
					break;
				} else break; // No second password, even on a PAM retry.
			}
		} finally {
			closeSync(fd);
			password.fill(0);
		}
		let output = Buffer.alloc(0);
		for await (const chunk of child.stdout) if (started) output = Buffer.concat([output, chunk]).subarray(-50000);
		const exitCode = await child.exited;
		if (!started) return send({ status: changed ? "file_changed" : used ? "could_not_sign_in" : "unavailable" });
		send({ status: exitCode === 124 ? "timed_out" : "ran", exitCode, output: output.toString() });
	} finally {
		password.fill(0);
	}
}
export async function adminHelper(mode: string | undefined) {
	try {
		protect();
		if (mode === "ask") askpass();
		else await run();
		process.exit(0);
	} catch {
		process.exit(1);
	}
}
if (import.meta.main) await adminHelper(process.argv[3]);
