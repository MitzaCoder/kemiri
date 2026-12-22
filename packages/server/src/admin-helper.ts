/** Runs only as a child. No diagnostic channel, inherited secrets, password arguments or secret files. */
import { dlopen, ptr } from "bun:ffi";
import { createECDH, createDecipheriv } from "node:crypto";
import { closeSync, readSync, writeSync } from "node:fs";
import { createInterface } from "node:readline";
import { adminPath, inspectCommand, perlPaths, systemSudo, trustedProgram } from "./admin-command.ts";
import { childEnvironment } from "./child-environment.ts";

const mac = process.platform === "darwin";
const library = mac ? "/usr/lib/libSystem.B.dylib" : "libc.so.6";
const libc = dlopen(library, {
	socketpair: { args: ["i32", "i32", "i32", "ptr"], returns: "i32" },
	fcntl: { args: ["i32", "i32", "i32"], returns: "i32" },
}).symbols;
function protect() {
	if (mac) {
		const { ptrace, setrlimit } = dlopen(library, {
			ptrace: { args: ["i32", "i32", "ptr", "i32"], returns: "i32" },
			setrlimit: { args: ["i32", "ptr"], returns: "i32" },
		}).symbols;
		if (setrlimit(4, ptr(new BigUint64Array(2))) !== 0 || ptrace(31, 0, null, 0) !== 0) throw Error();
		return;
	}
	const { prctl } = dlopen(library, {
		prctl: { args: ["i32", "i32", "i32", "i32", "i32"], returns: "i32" },
	}).symbols;
	if (prctl(4, 0, 0, 0, 0) !== 0 || prctl(3, 0, 0, 0, 0) !== 0) throw Error();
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
// Root keeps the control socket. Only the child gets command stdin (/dev/null) and merged output.
// Never interpolate arguments. A single-element exec must not trigger Perl's shell fallback.
const supervisor = String.raw`
use strict;
use POSIX qw(:sys_wait_h setpgid);
use Time::HiRes qw(clock_gettime CLOCK_MONOTONIC);
my ($cwd, $limit, $prctl, @args) = @ARGV;
# PR_SET_CHILD_SUBREAPER: adopt even descendants that leave the process group.
if ($prctl) {
    syscall(0+$prctl,36,1,0,0,0) == 0 or die;
    -r "/proc/$$/task/$$/children" or die;
}
chdir($cwd) or die;
POSIX::write(0, "!", 1) == 1 or die;
my $go = "";
while (length $go < 3) { sysread(STDIN, $go, 3-length($go), length($go)) or die }
die unless $go eq "go\n";
my $deadline = clock_gettime(CLOCK_MONOTONIC) + $limit;
my $pid = fork();
die unless defined $pid;
if (!$pid) {
    setpgid(0,0) or die;
    open STDIN, '<', '/dev/null' or die;
    open STDERR, '>&', \*STDOUT or die;
    exec { $args[0] } @args;
    exit 127;
}
setpgid($pid,$pid);
my $result = "R";
my ($exit, $confirmed);
while (1) {
    my $done = waitpid(-1,WNOHANG);
    last if $done < 0;
    $confirmed = 1 if $done && $result ne "R" && ($? & 127) == 9;
    if ($done == $pid) {
        $exit = ($? & 127) ? 128 + ($? & 127) : $? >> 8;
        next;
    }
    next if $done;
    if ($result eq "R") {
        my $bits = "";
        vec($bits,0,1) = 1;
        my $ready = select($bits,undef,undef,0.05);
        next unless $ready || clock_gettime(CLOCK_MONOTONIC) >= $deadline;
        my $byte;
        $result = !$ready ? "T" : sysread(STDIN,$byte,1) && $byte eq "S" ? "S" : "I";
        # Never signal a numeric group after reaping its leader (PID reuse).
        unless (defined $exit || kill 9, -$pid) {
            kill 9, $pid;
            $result = "I" unless $prctl;
        }
    }
    if ($prctl) {
        # Each adopted child remains ours until reaped. Repeat for deeper generations.
        open my $children, '<', "/proc/$$/task/$$/children" or die;
        my $ids = <$children>;
        kill 9, split(' ', $ids) if $ids;
    }
    select undef,undef,undef,0.01;
}
die unless defined $exit;
$result = "R" unless $confirmed;
POSIX::write(0,$result,1) == 1 or die;
exit $exit;
`;
async function run() {
	const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
	const { command, sudo, aad, ask } = JSON.parse((await lines.next()).value!);
	const key = createECDH("prime256v1");
	send({ publicKey: key.generateKeys("base64") });
	const sealed = (await lines.next()).value!;
	const unchanged = async () => {
		try {
			return (await inspectCommand(command, command.cwd)).fingerprint === command.fingerprint;
		} catch {
			return false;
		}
	};
	if (!(await unchanged())) return send({ status: "file_changed" });
	if (mac && systemSudo() !== sudo) throw Error();
	const password = openSeal(key, aad, sealed);
	const fds = new Int32Array(2);
	try {
		const env = trustedProgram(mac ? ["/usr/bin/env"] : ["/run/current-system/sw/bin/env", "/usr/bin/env"]);
		const perl = trustedProgram(mac ? ["/usr/bin/perl"] : perlPaths);
		if (libc.socketpair(1, mac ? 1 : 0x80001, 0, ptr(fds)) !== 0) throw Error(); // AF_UNIX, STREAM | CLOEXEC
		if (mac && fds.some(fd => libc.fcntl(fd, 2, 1) !== 0)) throw Error();
		const fd = fds[0]!;
		const child = Bun.spawn(
			[
				sudo,
				"-A",
				"-k",
				"--",
				env,
				"-i",
				`PATH=${adminPath}`,
				mac ? "HOME=/var/root" : "HOME=/root",
				"LANG=C",
				perl, "-e", supervisor, "--", command.cwd,
				String(command.timeoutSeconds),
				mac ? "0" : process.arch === "x64" ? "157" : "167",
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
					password.fill(0); // sudo has it; the check below can take a while.
					if (!(await unchanged())) {
						changed = true;
						break;
					}
					send({ status: "ready", used });
					if ((await lines.next()).value !== "go") throw Error();
					writeSync(fd, "go\n");
					started = true;
					break;
				} else break; // No second password, even on a PAM retry.
			}
		} finally {
			if (!started) closeSync(fd);
			password.fill(0);
		}
		let output = Buffer.alloc(0);
		let dirty = false;
		if (started) void lines.next().then(({value}) => {
			if (started) writeSync(fd, value === "stop" ? "S" : "I");
		}).catch(() => process.exit(1));
		const live = setInterval(() => {
			if (dirty) send({ status: "output", output: output.toString() });
			dirty = false;
		}, 100);
		for await (const chunk of child.stdout) if (started) {
			output = Buffer.concat([output, chunk]).subarray(-50000);
			dirty = true;
		}
		clearInterval(live);
		const exitCode = await child.exited;
		if (!started) return send({ status: changed ? "file_changed" : used ? "could_not_sign_in" : "unavailable" });
		started = false;
		if (readSync(fd, byte, 0, 1, null) !== 1) throw Error();
		closeSync(fd);
		const status = byte[0] === 82 ? "ran" : byte[0] === 84 ? "timed_out" : byte[0] === 83 ? "stopped" : "interrupted";
		send({ status, exitCode, output: output.toString() });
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
