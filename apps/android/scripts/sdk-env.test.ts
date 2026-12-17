import { expect, test } from "bun:test";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scripts = import.meta.dir;
const tracked = ["sdk-env.sh", "build.sh", "../verification/device.sh", "../README.md"];

// The server refuses to start when both ~/.config/kemiri and ~/.config/aiki exist, so a build script that creates or
// names a file inside a Kemiri product folder can break a host (T707).
test("android build scripts never name or create a Kemiri product config or data folder", async () => {
	for (const file of tracked) {
		const text = await readFile(join(scripts, file), "utf8");
		expect(text, file).not.toMatch(/\.config\/(kemiri|aiki)(\/|\b(?!-))/);
		expect(text, file).not.toMatch(/\.local\/share\/(kemiri|aiki)\b/);
	}
});

test("sdk-env.sh reads local settings from a file beside the product folders and creates nothing in a fresh home", async () => {
	const home = await mkdtemp(join(tmpdir(), "kemiri-sdk-env-"));
	try {
		await writeFile(join(home, ".keep"), "");
		const before = (await readdir(home)).sort();
		const run = (env: Record<string, string>) => Bun.spawnSync(["bash", "-c", `source ${join(scripts, "sdk-env.sh")}; echo "$JAVA_HOME|$KEMIRI_GRADLE_HEAP"`], {
			env: { PATH: process.env.PATH ?? "", HOME: home, ...env }, stdout: "pipe", stderr: "pipe" });
		const none = run({});
		expect(none.exitCode).toBe(0);
		expect(none.stdout.toString().trim()).toBe("|");
		expect((await readdir(home)).sort()).toEqual(before);
		await writeFile(join(home, ".config-file"), "");
		await mkdir(join(home, ".config"));
		await writeFile(join(home, ".config", "kemiri-android-build.env"), "export JAVA_HOME=/example/jdk\nexport KEMIRI_GRADLE_HEAP=6g\n");
		expect(run({}).stdout.toString().trim()).toBe("/example/jdk|6g");
		// A file inside the product folder is not read.
		await rm(join(home, ".config", "kemiri-android-build.env"));
		await mkdir(join(home, ".config", "kemiri"));
		await writeFile(join(home, ".config", "kemiri", "android-build.env"), "export JAVA_HOME=/wrong\n");
		expect(run({}).stdout.toString().trim()).toBe("|");
	} finally {
		await rm(home, { recursive: true, force: true });
	}
});
