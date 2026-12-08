import { MAX_FILE_BYTES, MAX_FILE_LIST_ENTRIES, type FileListEntry } from "@kemiri/protocol";
import { createHash } from "node:crypto";
import { detectMimeType } from "./artifacts.ts";
import { isCodePath } from "./code-path.ts";
import { cancelledFileFind, fileSearchInventory, findFilePaths, waitForFileInventory, type FileSearchInventory, type FileSearchOptions, type SearchFilePath } from "./file-search.ts";
import { ServerError } from "./errors.ts";
import { gitHashPattern, type WorktreeGit } from "./git-worktree.ts";
import { isSensitiveCodePath, type ProjectFiles } from "./project-files.ts";

const MAX_TREE_BYTES = 8 * 1024 * 1024;
const MAX_TREE_INVENTORY_BYTES = 32 * 1024 * 1024;

export function* nulRecords(bytes: Buffer): Iterable<string> {
 const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
 for (let start = 0, end; (end = bytes.indexOf(0, start)) >= 0; start = end + 1) {
  try { yield decoder.decode(bytes.subarray(start, end)); } catch { /* Non-UTF-8 paths cannot be addressed by the client. */ }
 }
}

function treeEntry(record: string) {
 const tab = record.indexOf("\t");
 const [mode, kind, hash, size] = record.slice(0, tab).trim().split(/\s+/);
 const name = record.slice(tab + 1);
 if (tab < 0 || !hash || !gitHashPattern.test(hash) || !name || !isCodePath(name) || (kind !== "tree" && kind !== "blob")) return;
 return { name, hash, kind: (kind === "tree" ? "dir" : mode === "120000" ? "link" : "file") as FileListEntry["kind"], size: size === "-" ? 0 : Number(size) };
}

/** Commit-addressed Git objects only. Never checks out or follows a tree symlink. */
export class RevisionFiles implements Pick<ProjectFiles, "list" | "search" | "find" | "read"> {
 readonly #inventories = new Map<string, Promise<FileSearchInventory>>();
 constructor(readonly git: WorktreeGit) {}
 #inventory(commit: string, showHidden: boolean) {
  const key = `${commit}\0${showHidden}`;
  const cached = this.#inventories.get(key);
  if (cached) return cached;
  if (this.#inventories.size >= 8) this.#inventories.delete(this.#inventories.keys().next().value!);
  const inventory = (async () => {
   if (!gitHashPattern.test(commit)) throw new ServerError("bad_request", "Expected a full commit ID");
   try {
    if ((await this.git(["cat-file", "-t", commit], { maxBytes: 64 })).stdout.toString().trim() !== "commit") throw new Error("Not a commit");
   } catch { throw new ServerError("not_found", "No such commit"); }
   const { stdout, truncated } = await this.git(["ls-tree", "-r", "-t", "-z", commit], { maxBytes: MAX_TREE_INVENTORY_BYTES, keepPrefix: true });
   function* paths(): Iterable<SearchFilePath> {
    for (const record of nulRecords(stdout)) {
     const entry = treeEntry(record);
     if (entry) yield { path: entry.name, kind: entry.kind === "dir" ? "dir" : "file" };
    }
   }
   return fileSearchInventory(paths(), truncated, showHidden);
  })();
  this.#inventories.set(key, inventory);
  void inventory.catch(() => { if (this.#inventories.get(key) === inventory) this.#inventories.delete(key); });
  return inventory;
 }
 async #time(commit: string) {
  if (!gitHashPattern.test(commit)) throw new ServerError("bad_request", "Expected a full commit ID");
  try {
   if ((await this.git(["cat-file", "-t", commit], { maxBytes: 64 })).stdout.toString().trim() !== "commit") throw new Error("Not a commit");
   return (await this.git(["show", "-s", "--no-show-signature", "--format=%cI", commit, "--"], { maxBytes: 4096 })).stdout.toString().trim(); }
  catch { throw new ServerError("not_found", "No such commit"); }
 }
 #tree(commit: string, path: string) {
  if (!isCodePath(path) || (path && path.split("/").some(part => !part || part === "."))) throw new ServerError("invalid_path", "Invalid revision path");
  return path ? `${commit}:${path}` : commit;
 }
 async list(commit: string, path: string, showHidden = false) {
  const modifiedAt = await this.#time(commit);
  const tree = this.#tree(commit, path);
  const result = await this.git(["ls-tree", "-l", "-z", tree], { maxBytes: MAX_TREE_BYTES, keepPrefix: true }).catch(() => { throw new ServerError("not_found", "No directory at this revision"); });
  const entries: FileListEntry[] = [];
  for (const record of nulRecords(result.stdout)) {
   const entry = treeEntry(record);
   if (!entry || (!showHidden && entry.name.startsWith("."))) continue;
   const { hash: _, ...metadata } = entry;
   entries.push({ ...metadata, modifiedAt });
  }
  entries.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || a.name.localeCompare(b.name));
  return { entries: entries.slice(0, MAX_FILE_LIST_ENTRIES), truncated: result.truncated || entries.length > MAX_FILE_LIST_ENTRIES };
 }
 async find(commit: string, query: string, options: FileSearchOptions = {}) {
  if (options.signal?.aborted) return cancelledFileFind();
  const inventory = await waitForFileInventory(this.#inventory(commit, options.suffixPath !== undefined || options.showHidden === true), options.signal);
  return inventory ? findFilePaths(inventory, query, options) : cancelledFileFind();
 }
 async search(commit: string, query: string, signal?: AbortSignal) {
  const result = await this.find(commit, query, { filesOnly: true, signal });
  return { paths: result.entries.map(entry => entry.path) };
 }
 async read(commit: string, path: string, reveal = false): ReturnType<ProjectFiles["read"]> {
  const modifiedAt = await this.#time(commit);
  const object = this.#tree(commit, path);
  const type = await this.git(["cat-file", "-t", object]).catch(() => { throw new ServerError("not_found", "No file at this revision"); });
  if (type.stdout.toString().trim() !== "blob") throw new ServerError("bad_request", "Only Git blobs can be read");
  const size = Number((await this.git(["cat-file", "-s", object], { maxBytes: 4096 })).stdout.toString().trim());
  const metadata = { size, modifiedAt };
  if (isSensitiveCodePath(path) && !reveal) return { ...metadata, sensitive: true };
  if (size > MAX_FILE_BYTES) return { ...metadata, tooLarge: true };
  const { stdout } = await this.git(["cat-file", "blob", object], { maxBytes: MAX_FILE_BYTES + 1 });
  if (!stdout.subarray(0, 8192).includes(0)) {
   try { return { ...metadata, text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(stdout), hash: createHash("sha256").update(stdout).digest("hex") }; }
   catch { /* binary */ }
  }
  const mime = detectMimeType(path, stdout.subarray(0, 8192));
  return { ...metadata, binary: true, mimeType: mime === "text/plain" ? "application/octet-stream" : mime };
 }
}
