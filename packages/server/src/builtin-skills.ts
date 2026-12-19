/** Bundled lazy skills: private, content-addressed copies shared by source and compiled releases. */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { childEnvironment } from "./child-environment.ts";
import { writeFileAtomicSync } from "./fs-json.ts";
import { packagedResources } from "./packaged-resources.ts";

/** Availability gates only bundled fallbacks, never project or personal skills. */
export function builtinSkillAvailable(name: string, browserCommand?: () => string | null): boolean {
	return name !== "agent-browser" || browserCommand?.() != null;
}

function validateSkillPath(name: string): void {
	const parts = name.split("/");
	if (parts.some(part => !/^[a-zA-Z0-9.-]+$/.test(part) || part === "." || part === "..")) {
		throw new Error("Invalid bundled skill filename");
	}
}

/** All files under each skill folder, keyed by relative path; also used by the binary builder. */
export function builtinSkillFiles(sourceDirectory: string): Record<string, string> {
	const files: Record<string, string> = {};
	function visit(directory: string, prefix = ""): void {
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			const name = prefix ? `${prefix}/${entry.name}` : entry.name;
			validateSkillPath(name);
			const path = join(directory, entry.name);
			if (entry.isDirectory()) visit(path, name);
			else if (entry.isFile()) {
				if (prefix) files[name] = path;
			} else throw new Error("Bundled skill assets must be regular files or directories");
		}
	}
	visit(sourceDirectory);
	return files;
}

// Materialized scripts run outside the checkout. Bundle marked entrypoints with their
// dependencies once per source backend, or once at build time for standalone binaries.
const bundles = new Map<string, Buffer>();
export function skillBytes(path: string): Buffer {
	const source = readFileSync(path);
	if (!source.subarray(0, 32).toString().startsWith("// @bundle-skill\n")) return source;
	const key = path + createHash("sha256").update(source).digest("hex");
	const cached = bundles.get(key);
	if (cached) return cached;
	const build = Bun.spawnSync([process.execPath, "build", path, "--target=bun", "--minify"], {
		cwd: dirname(path), env: childEnvironment(), stdout: "pipe", stderr: "pipe",
	});
	if (!build.success) throw Error(`Cannot bundle skill: ${build.stderr.toString()}`);
	bundles.set(key, build.stdout);
	return build.stdout;
}

export function builtinSkillsDirectory(configDir: string, sourceDirectory = join(import.meta.dir, "../skills")): string {
	const assets = packagedResources.skills ?? builtinSkillFiles(sourceDirectory);
	const contents = Object.keys(assets).sort().map(name => {
		validateSkillPath(name);
		if (!name.includes("/")) throw new Error("Bundled skill files must be inside a skill folder");
		return [name, skillBytes(assets[name]!)] as const;
	});
	const hash = createHash("sha256");
	for (const [name, bytes] of contents) hash.update(JSON.stringify([name, bytes.length])).update(bytes);
	const directory = join(configDir, "builtin-skills", hash.digest("hex").slice(0, 16));
	mkdirSync(directory, { recursive: true, mode: 0o700 });
	for (const [name, bytes] of contents) {
		const path = join(directory, name);
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		// Repair missing/changed copies, but don't rewrite them on every prompt render.
		let same = false;
		try { same = readFileSync(path).equals(bytes); } catch { /* First materialization. */ }
		if (!same) writeFileAtomicSync(path, bytes, 0o600);
	}
	return directory;
}
