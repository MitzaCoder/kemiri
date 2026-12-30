/**
 * The file side of deleting a project: what may be erased at all, and erasing it. Everything here takes paths below the
 * data directory's own `projects` and `deleted-projects` folders and refuses the rest.
 */
import { chmod, lstat, opendir, realpath, rmdir, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import { ServerError } from "./errors.ts";

export const DELETED_PROJECTS_DIR = "deleted-projects";

export const isWithin = (path: string, folder: string) => {
	const part = relative(folder, path);
	return part === "" || (part !== ".." && !part.startsWith("../") && !isAbsolute(part));
};

/** The real path of the deepest part that still exists, with the missing rest appended: a code folder may be gone. */
export async function realPathOrNearest(path: string): Promise<string> {
	const rest: string[] = [];
	for (let at = path;;) {
		const real = await realpath(at).catch(() => undefined);
		if (real !== undefined) return join(real, ...rest);
		const parent = dirname(at);
		if (parent === at) return path;
		rest.unshift(relative(parent, at));
		at = parent;
	}
}

const refuse = (message: string): never => { throw new ServerError("bad_request", message); };

/**
 * The project's folder when it is safe to erase: a real folder directly in the data directory's `projects`, holding
 * neither its own code folder nor another project's, and not lying inside its own. Undefined when it is already gone.
 */
export async function erasableProjectFolder(dataDir: string, id: string, codeFolder: string, otherCodeFolders: readonly string[]): Promise<string | undefined> {
	const projects = join(await realpath(dataDir), "projects");
	if (await realpath(projects) !== projects) refuse("Kemiri's projects folder is a link to another place. Kemiri does not delete through links.");
	const folder = join(projects, id);
	if (dirname(folder) !== projects) refuse("This is not a project folder.");
	const info = await lstat(folder).catch(error => { if (error.code !== "ENOENT") throw error; });
	if (!info || info.isFile()) return undefined;
	if (!info.isDirectory() || await realpath(folder) !== folder) refuse("This project's data folder is a link to another place. Kemiri does not delete through links.");
	const code = await realPathOrNearest(codeFolder);
	if (isWithin(code, folder)) refuse("This project's code folder lies inside the data Kemiri would erase. Move the code out first.");
	if (isWithin(folder, code)) refuse("This project's code folder contains Kemiri's own data, so Kemiri does not delete it.");
	for (const other of otherCodeFolders) {
		if (isWithin(await realPathOrNearest(other), folder)) refuse("Another project's code folder lies inside the data Kemiri would erase. Delete or move that project first.");
	}
	return folder;
}

/**
 * Erase a folder without following a link or entering another disk mounted in it. Work is spread over many short steps,
 * so the server keeps answering. A folder that refuses to be emptied (Go's module cache is read-only) is opened first.
 */
export async function eraseTree(root: string, signal?: AbortSignal): Promise<{ files: number }> {
	const info = await lstat(root).catch(error => { if (error.code !== "ENOENT") throw error; });
	if (!info) return { files: 0 };
	if (!info.isDirectory()) { await unlink(root); return { files: 1 }; }
	const device = info.dev;
	let files = 0;
	const gone = (error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; };
	async function empty(folder: string): Promise<void> {
		signal?.throwIfAborted();
		const held = await lstat(folder);
		if (held.dev !== device) throw new Error("Another disk is mounted inside the project's data.");
		if ((held.mode & 0o700) !== 0o700) await chmod(folder, 0o700);
		let batch: Promise<void>[] = [];
		const folders: string[] = [];
		for await (const entry of await opendir(folder, { bufferSize: 64 })) {
			const path = join(folder, entry.name);
			if (entry.isDirectory()) { folders.push(path); continue; }
			files++;
			batch.push(unlink(path).catch(gone));
			if (batch.length < 32) continue;
			await Promise.all(batch);
			batch = [];
			signal?.throwIfAborted();
		}
		await Promise.all(batch);
		for (const path of folders) await remove(path);
	}
	async function remove(folder: string): Promise<void> {
		// Something that was still ending may write once more while its folder is emptied.
		for (let attempt = 1; ; attempt++) {
			await empty(folder);
			try { return await rmdir(folder); }
			catch (error) {
				const code = (error as NodeJS.ErrnoException).code;
				if (code === "ENOENT") return;
				if (code !== "ENOTEMPTY" && code !== "EEXIST" || attempt === 5) throw error;
			}
			await Bun.sleep(50 * attempt);
		}
	}
	await remove(root);
	return { files };
}

/** Bytes on disk and the number of files, links not followed. Stops at the signal with what it counted. */
export async function measureTree(root: string, signal: AbortSignal): Promise<{ bytes: number; files: number; partial: boolean }> {
	const pending = [root];
	let bytes = 0, files = 0;
	while (pending.length) {
		if (signal.aborted) return { bytes, files, partial: true };
		const folder = pending.pop()!;
		try {
			let batch: Promise<void>[] = [];
			const measure = async (path: string) => {
				const info = await lstat(path).catch(() => undefined);
				if (info) bytes += info.blocks * 512;
			};
			for await (const entry of await opendir(folder, { bufferSize: 64 })) {
				const path = join(folder, entry.name);
				if (entry.isDirectory()) pending.push(path); else files++;
				batch.push(measure(path));
				if (batch.length < 64) continue;
				await Promise.all(batch);
				batch = [];
				if (signal.aborted) return { bytes, files, partial: true };
			}
			await Promise.all(batch);
		} catch { /* Gone or unreadable: not counted. */ }
	}
	return { bytes, files, partial: false };
}
