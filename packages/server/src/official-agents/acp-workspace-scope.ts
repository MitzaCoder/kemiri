import { lstat, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

const isInside = (root: string, path: string) => {
 const rel = relative(root, path);
 return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
};
const protectedPath = (path: string) => path.split(sep).some(part => /^(?:\.env(?:\.|$)|\.ssh$|\.git-credentials$|\.netrc$|\.config$)/i.test(part));

/** Resolve symlinks in the nearest existing ancestor, including for a new file. */
async function workspacePath(cwd: string, path: string, target: "file" | "file-or-directory" | "possibly-new"): Promise<boolean> {
 if (!path || path.length > 1024 || /[\p{Cc}\p{Cf}\\]/u.test(path) || path.split(sep).includes("..")) return false;
 try {
  const root = await realpath(cwd);
  const absolute = resolve(cwd, path);
  if (!isInside(cwd, absolute) && !isInside(root, absolute)) return false;
  if (protectedPath(path)) return false;
  let ancestor = absolute;
  while (true) {
   try {
    const actual = resolve(await realpath(ancestor), relative(ancestor, absolute));
    if (!isInside(root, actual) || protectedPath(relative(root, actual))) return false;
    if (target === "possibly-new") return true;
    const entry = await stat(actual);
    // Do not open devices, sockets or FIFOs in an unsandboxed command.
    return entry.isFile() || (target === "file-or-directory" && entry.isDirectory());
   } catch (error) {
    if (target !== "possibly-new" || (error as NodeJS.ErrnoException).code !== "ENOENT" || dirname(ancestor) === ancestor) return false;
    // A broken symlink is not a missing path inside an existing safe ancestor.
    try { await lstat(ancestor); return false; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false; }
    ancestor = dirname(ancestor);
   }
  }
 } catch { return false; }
}

const onlyKeys = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every(key => keys.includes(key));
const riskWarning = /\b(?:dangerous|unsafe|irreversible|high[- ]risk|network access)\b/i;

/** The fallback for agy run_command, not a general shell parser or a command-prefix allowlist. */
async function workspaceReadCommand(raw: Record<string, unknown>, cwd: string, child: boolean): Promise<boolean> {
 if (!onlyKeys(raw, ["CommandLine", "Cwd", "BypassSandbox", "WaitMsBeforeAsync", "IsDaemon", "NotificationTimeoutSeconds", "toolSummary"]) ||
     typeof raw.CommandLine !== "string" || raw.CommandLine.length > 1800 ||
     (raw.BypassSandbox !== undefined && typeof raw.BypassSandbox !== "boolean") ||
     (raw.IsDaemon !== undefined && raw.IsDaemon !== false) ||
     [raw.WaitMsBeforeAsync, raw.NotificationTimeoutSeconds].some(value => value !== undefined && (!Number.isSafeInteger(value) || Number(value) < 0)) ||
     (raw.toolSummary !== undefined && (typeof raw.toolSummary !== "string" || riskWarning.test(raw.toolSummary)))) return false;
 // agy defaults the parent to the session cwd. A child must name its cwd explicitly.
 if (raw.Cwd === undefined ? child : typeof raw.Cwd !== "string" || !isAbsolute(raw.Cwd) || raw.Cwd.split(sep).includes("..") || resolve(raw.Cwd) !== resolve(cwd)) return false;
 // Accept only literal words and plain pipes. Shell expansions, quoting, redirects,
 // assignments, chains and explicit program paths must go through review.
 if (/[^a-zA-Z0-9_./+ |\-]/.test(raw.CommandLine)) return false;
 const stages = raw.CommandLine.split("|");
 if (stages.length > 8) return false;
 for (const [index, stage] of stages.entries()) {
  const [command, ...args] = stage.trim().split(/ +/);
  if (command === "pwd" && index === 0 && args.length === 0) continue;
  if (command === "ls" && index === 0) {
   if (args[0] && /^-[alh1]+$/.test(args[0])) args.shift();
   const paths = args.length ? args : ["."];
   if (paths.some(path => path.startsWith("-")) || !(await Promise.all(paths.map(path => workspacePath(cwd, path, "file-or-directory")))).every(Boolean)) return false;
   continue;
  }
  if (command === "head" || command === "tail") {
   if (args[0] && /^-\d{1,9}$/.test(args[0])) args.shift();
   else if (args[0] === "-n" && /^\d{1,9}$/.test(args[1] ?? "")) args.splice(0, 2);
  } else if (command === "wc") {
   if (args[0] && /^-[clmw]+$/.test(args[0])) args.shift();
  } else if (command !== "cat") return false;
  if ((index === 0 && args.length === 0) || args.some(path => path.startsWith("-")) ||
      !(await Promise.all(args.map(path => workspacePath(cwd, path, "file")))).every(Boolean)) return false;
 }
 return true;
}

const fileArguments = {
 read: ["Path", "StartLine", "EndLine", "ByteOffset"],
 edit: ["Path", "Content", "Overwrite", "Append", "Target", "Replacement"],
};

/** ACP locations are useful for file calls, but don't establish where a shell command runs. */
export async function isWorkspacePermission(call: Record<string, unknown>, locations: unknown[], cwd: string, child: boolean): Promise<boolean> {
 if (!onlyKeys(call, ["toolCallId", "name", "title", "kind", "status", "locations", "rawInput", "rawOutput", "content", "_meta"]) ||
     !emptyMetadata(call._meta) || call.rawOutput != null || (call.content != null && (!Array.isArray(call.content) || call.content.length > 0)) ||
     (call.locations != null && !Array.isArray(call.locations)) ||
     (typeof call.title === "string" && riskWarning.test(call.title)) || locations.length > 64) return false;
 const raw = call.rawInput;
 if (raw != null && (typeof raw !== "object" || Array.isArray(raw))) return false;
 const args = raw as Record<string, unknown> | null | undefined;
 const inWorkspace = (path: unknown) => typeof path === "string" && (!child || isAbsolute(path)) && workspacePath(cwd, path, "possibly-new");
 if (!(await Promise.all(locations.map(inWorkspace))).every(Boolean)) return false;
 if (call.kind === "execute" || ((call.kind == null || call.kind === "other") && call.name === "run_command")) {
  return (call.name === undefined || call.name === "run_command") && !!args && workspaceReadCommand(args, cwd, child);
 }
 if (call.kind !== "read" && call.kind !== "edit") return false;
 if (call.name != null && !(call.kind === "read" ? call.name === "read_file" : call.name === "edit_file" || call.name === "write_file")) return false;
 if (args) return onlyKeys(args, fileArguments[call.kind]) && !!(await inWorkspace(args.Path));
 return locations.length > 0;
}

export const emptyMetadata = (metadata: unknown) => metadata == null || (typeof metadata === "object" && !Array.isArray(metadata) && Object.keys(metadata).length === 0);
