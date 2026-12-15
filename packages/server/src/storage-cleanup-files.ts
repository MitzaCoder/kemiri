/** Untrusted workspace trees: never follow links or treat a cached size as a deletion manifest. */
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, open, readdir, readFile, realpath, rename, rmdir, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { Stats } from "node:fs";

export const DAY = 86_400_000;
export type FileProof = { bytes: number; digest: string; identity: string };
export class CleanupRefusal extends Error {}
export function requireSafe(condition: unknown, reason: string): asserts condition {
	if (!condition) throw new CleanupRefusal(reason);
}

export async function owned(path: string) {
	const stat = await lstat(path);
	requireSafe(stat.uid === process.getuid?.() && !stat.isSymbolicLink() && await realpath(path) === path, "Not a canonical, owned path.");
	return stat;
}

export function fileIdentity(info: Stats) {
	return [info.dev, info.ino, info.size, info.mode, info.mtimeMs, info.ctimeMs].join(":");
}

/** A single, unlinked copy. Replacements, new links and files in use as a SQLite store are not copies. */
export async function copyProof(path: string, cutoff: number): Promise<FileProof> {
	const info = await owned(path);
	requireSafe(info.isFile() && info.nlink === 1 && info.mtimeMs <= cutoff && info.ctimeMs <= cutoff, "Copy is too new, linked or not a file.");
	return { bytes: info.blocks * 512, digest: fileIdentity(info), identity: fileIdentity(info) };
}

// Even in a generated folder, evidence of persistent state disqualifies the entire tree.
const protectedName = /^(?:\.git|\.jj|\.hg|\.svn|\.ssh|\.env(?:\..*)?|\.npmrc|\.netrc|id_rsa.*|id_ed25519.*|credentials\.json|PG_VERSION|pg_wal|data\.mdb|ibdata\d+|dump\.rdb|local\.properties|secrets?|.*\.(?:db[0-9]*|sqlite[0-9]*|mdb|ldb|sst|realm|duckdb|bak|backup|sql|pem|key|p12|pfx|jks|keystore)(?:[-.].*)?)$/i;

// A SQLite database need not have an extension. Its page size is a multiple of 512 bytes.
async function rejectDatabase(path: string, info: Stats) {
	if (!info.isFile() || info.size < 512 || info.size % 512 !== 0) return;
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const header = Buffer.alloc(16);
		const { bytesRead } = await file.read(header, 0, header.length, 0);
		requireSafe(bytesRead === header.length && header.toString() !== "SQLite format 3\0", "Possible local database.");
	} finally { await file.close(); }
}

const gradleOutput = new Set(["generated", "intermediates", "kotlin", "outputs", "tmp", "reports", "test-results", "classes", "resources", "libs", "kspCaches"]);
const svelteOutput = new Set(["generated", "output", "types", "vite", "adapter-auto", "cloudflare", "tsconfig.json", "ambient.d.ts", "non-ambient.d.ts"]);
async function checkGeneratedChild(rootName: string, path: string, name: string, info: Stats) {
	const unexpected = "Unexpected item in generated folder.";
	if (rootName === "build") requireSafe(info.isDirectory() && gradleOutput.has(name), unexpected);
	else if (rootName === ".svelte-kit") requireSafe(svelteOutput.has(name), unexpected);
	else {
		requireSafe(rootName === "node_modules", unexpected);
		if (info.isSymbolicLink()) return;
		if (info.isFile()) requireSafe(name === ".package-lock.json" || name === ".modules.yaml", unexpected);
		else if (![".bun", ".pnpm", ".bin", ".vite", ".vite-temp", ".cache"].includes(name) && !name.startsWith("@")) {
			requireSafe((await lstat(join(path, "package.json")).catch(() => undefined))?.isFile(), unexpected);
		}
	}
}

async function checkMounts(root: string) {
	if (process.platform !== "linux") return;
	for (const row of (await readFile("/proc/self/mountinfo", "utf8")).trim().split("\n")) {
		const mount = row.split(" ")[4]?.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
		requireSafe(mount && mount !== root && !mount.startsWith(root + "/"), "Folder contains a mount.");
	}
}

type Inventory = { path: string; dev: number; ino: number; leaves: { name: string; ino: number; mtime: number; size: number }[] }[];

/** Hash the complete ordered inventory, including inode and change time. Symlinks within generated
 * dependencies are leaves, never roots. Hardlinked dependency files are not credited as freed bytes. */
export async function buildProof(root: string, cutoff: number, signal: AbortSignal, inventory?: Inventory, rootName = basename(root)): Promise<FileProof> {
	const info = await owned(root);
	requireSafe(info.isDirectory() && info.dev === (await lstat(dirname(root))).dev, "Not a local folder.");
	await checkMounts(root);
	const hash = createHash("sha256");
	let bytes = 0;
	const pending = [""];
	while (pending.length) {
		signal.throwIfAborted();
		const relative = pending.pop()!;
		const dir = join(root, relative);
		const folder = await owned(dir);
		requireSafe(folder.isDirectory() && folder.dev === info.dev && folder.mtimeMs <= cutoff, "Folder is new or changed.");
		// Renaming the reviewed root into quarantine changes only its own ctime.
		hash.update(JSON.stringify([relative, folder.dev, folder.ino, folder.mode, folder.mtimeMs]));
		bytes += folder.blocks * 512;
		const leaves: Inventory[number]["leaves"] = [];
		inventory?.push({ path: dir, dev: folder.dev, ino: folder.ino, leaves });
		const names = (await readdir(dir)).sort();
		const stats = await Promise.all(names.map(name => lstat(join(dir, name))));
		for (const [index, name] of names.entries()) {
			const child = stats[index]!;
			requireSafe(!protectedName.test(name) && !name.includes("\uFFFD"), "Folder may contain private or persistent data.");
			requireSafe(child.dev === info.dev && child.uid === info.uid && child.mtimeMs <= cutoff, "Contents changed recently or belong to someone else.");
			if (!relative) await checkGeneratedChild(rootName, join(dir, name), name, child);
			await rejectDatabase(join(dir, name), child);
			if (child.isDirectory()) pending.push(join(relative, name));
			else {
				requireSafe(child.isFile() || child.isSymbolicLink(), "Folder contains a special file.");
				if (child.nlink === 1) bytes += child.blocks * 512;
				if (inventory) leaves.push({ name, ino: child.ino, mtime: child.mtimeMs, size: child.size });
				hash.update(JSON.stringify([name, fileIdentity(child), child.nlink]));
			}
		}
	}
	return { bytes, digest: hash.digest("hex"), identity: fileIdentity(info) };
}

/** Isolate by atomic rename, then check the moved object before irreversible removal. Never
 * recursively remove the original name. If the name was reused, retain both instead of overwriting. */
export async function removeReviewed(path: string, proof: FileProof, signal: AbortSignal, build?: { cutoff: number; stillIdle: () => Promise<void>; projectDir: string }) {
	const inventory: Inventory = [];
	// A temporary name inside the checkout might not be ignored and could enter a jj snapshot.
	const staging = build?.projectDir ?? dirname(path);
	requireSafe((await owned(staging)).isDirectory(), "Missing staging directory.");
	const moved = join(staging, `.kemiri-cleanup-${randomUUID()}`);
	const before = await owned(path);
	requireSafe(fileIdentity(before) === proof.identity, "Item changed after review.");
	signal.throwIfAborted();
	await rename(path, moved);
	try {
		const after = await owned(moved);
		requireSafe(after.ino === before.ino && after.dev === before.dev && after.mtimeMs === before.mtimeMs && after.size === before.size, "Item replaced during cleanup.");
		if (build) requireSafe((await buildProof(moved, build.cutoff, signal, inventory, basename(path))).digest === proof.digest, "Folder changed after review.");
		else requireSafe(after.isFile() && after.nlink === 1, "Copy was replaced.");
		await build?.stillIdle();
		signal.throwIfAborted();
	} catch (error) {
		const absent = await lstat(path).then(() => false, cause => cause.code === "ENOENT");
		// A POSIX rename can overwrite an unrelated file created after the absence check.
		const restore = () => build ? rename(moved, path) : link(moved, path).then(() => unlink(moved));
		if (!absent || !await restore().then(() => true, () => false)) throw new CleanupRefusal(`Cannot restore original name. Copy kept at ${moved}.`);
		throw error;
	}
	if (!build) return unlink(moved);
	// Never rm -r: even after isolation, a process holding an open directory could add files.
	// Only unlink inventoried leaves; rmdir refuses a directory with anything unexpected in it.
	try {
		for (const folder of inventory.reverse()) {
			signal.throwIfAborted();
			const current = await owned(folder.path);
			requireSafe(current.ino === folder.ino && current.dev === folder.dev, "Folder replaced.");
			const removed = await Promise.allSettled(folder.leaves.map(async leaf => {
				const file = join(folder.path, leaf.name);
				const info = await lstat(file);
				requireSafe(info.ino === leaf.ino && info.dev === folder.dev && info.mtimeMs === leaf.mtime && info.size === leaf.size, "File changed.");
				await unlink(file);
			}));
			requireSafe(removed.every(item => item.status === "fulfilled"), "Folder changed during removal.");
			await rmdir(folder.path);
		}
	} catch {
		throw new CleanupRefusal(`Cleanup stopped. Remaining files kept at ${moved}.`);
	}
}
