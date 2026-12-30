import { randomBytes } from "node:crypto";
import { chmodSync, closeSync, fsyncSync, linkSync, mkdirSync, openSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { chmod, link, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";

export type AtomicWriteOptions = {
	mode?: number;
	dirMode?: number;
	/** Create only when `path` does not already exist; throws `EEXIST` without overwriting on collision. */
	exclusive?: boolean;
};

function resolveOptions(options?: number | AtomicWriteOptions): Required<AtomicWriteOptions> {
	if (typeof options === "number") return { mode: options, dirMode: 0o700, exclusive: false };
	return { mode: options?.mode ?? 0o600, dirMode: options?.dirMode ?? 0o700, exclusive: options?.exclusive ?? false };
}

function temporaryPath(path: string): string {
	return `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
}

/**
 * Write text or bytes atomically: create a private temp file in the same directory, write and fsync,
 * apply the final mode, then publish via rename (or hard-link + unlink temp when `exclusive` is set).
 */
export async function writeFileAtomic(
	path: string,
	content: string | Uint8Array,
	options?: number | AtomicWriteOptions,
): Promise<void> {
	const { mode, dirMode, exclusive } = resolveOptions(options);
	await mkdir(dirname(path), { recursive: true, mode: dirMode });
	const temporary = temporaryPath(path);
	const handle = await open(temporary, "wx", mode);
	try {
		if (typeof content === "string") await handle.writeFile(content, "utf8");
		else await handle.writeFile(content);
		await handle.sync().catch(() => undefined);
	} catch (error) {
		await handle.close().catch(() => undefined);
		await unlink(temporary).catch(() => undefined);
		throw error;
	}
	await handle.close();
	try {
		await chmod(temporary, mode);
		if (exclusive) {
			try {
				await link(temporary, path);
			} catch (error) {
				const code = (error as NodeJS.ErrnoException).code;
				if (code === "EPERM" || code === "ENOTSUP" || code === "EOPNOTSUPP" || code === "EXDEV") {
					await rename(temporary, path);
					return;
				}
				throw error;
			}
			await unlink(temporary).catch(() => undefined);
			return;
		}
		await rename(temporary, path);
	} catch (error) {
		await unlink(temporary).catch(() => undefined);
		throw error;
	}
}

/** Synchronous counterpart to `writeFileAtomic` for constructors and synchronous persistence paths. */
export function writeFileAtomicSync(
	path: string,
	content: string | Uint8Array,
	options?: number | AtomicWriteOptions,
): void {
	const { mode, dirMode, exclusive } = resolveOptions(options);
	mkdirSync(dirname(path), { recursive: true, mode: dirMode });
	const temporary = temporaryPath(path);
	const fd = openSync(temporary, "wx", mode);
	try {
		writeFileSync(fd, content);
		try { fsyncSync(fd); } catch { /* Best-effort on filesystems without fsync. */ }
	} catch (error) {
		try { closeSync(fd); } catch { /* Already closed. */ }
		try { unlinkSync(temporary); } catch { /* Already removed. */ }
		throw error;
	}
	closeSync(fd);
	try {
		chmodSync(temporary, mode);
		if (exclusive) {
			try {
				linkSync(temporary, path);
			} catch (error) {
				const code = (error as NodeJS.ErrnoException).code;
				if (code === "EPERM" || code === "ENOTSUP" || code === "EOPNOTSUPP" || code === "EXDEV") {
					renameSync(temporary, path);
					return;
				}
				throw error;
			}
			try { unlinkSync(temporary); } catch { /* Already removed. */ }
			return;
		}
		renameSync(temporary, path);
	} catch (error) {
		try { unlinkSync(temporary); } catch { /* Already removed. */ }
		throw error;
	}
}

/** Read a JSON file, or undefined when it does not exist. A corrupt file throws instead of being replaced. */
export async function readJsonFile(path: string): Promise<unknown | undefined> {
	let text: string;
	try {
		text = await readFile(path, "utf8");
	} catch (error) {
		// ENOTDIR: a deleted project's folder, whose place an empty file holds.
		if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined;
		throw error;
	}
	return JSON.parse(text) as unknown;
}

/**
 * Write JSON atomically: a private temp file in the same directory, then a rename. The file mode is always applied, so
 * a file created by an older version or another user cannot keep wider permissions.
 */
export async function writeJsonFile(path: string, value: unknown, mode = 0o600): Promise<void> {
	await writeFileAtomic(path, `${JSON.stringify(value, null, "\t")}\n`, mode);
}
