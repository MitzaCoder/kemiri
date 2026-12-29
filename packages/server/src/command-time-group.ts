/**
 * Sorts the shell commands of one run into time groups. The rules read program and script names only and know no
 * project. They also read the scripts that the run itself wrote, because agents often write a script and then run it.
 */
export type CommandTimeGroup = "browser" | "checks" | "waiting" | "commands";
type WorkGroup = "browser" | "checks";

const names = (text: string) => new Set(text.split(" "));

const BROWSERS = names("agent-browser playwright puppeteer chromium chromium-browser chrome google-chrome google-chrome-stable firefox");
const BROWSER_MENTION = /\b(?:agent-browser|playwright|puppeteer|chromium)\b/;
/** The harness tells its agents to call agent-browser `ab`. The subcommand tells it from ApacheBench. */
const SHORT_BROWSER = /^\$?\{?ab\}?$/i;
const BROWSER_COMMAND = /^(?:open|eval|screenshot|snapshot|click|fill|type|press|wait|set|get|close|errors|console|record|scroll|hover|mouse|network)$/;
const CHECKS = names("pytest jest vitest mocha ava cypress eslint oxlint stylelint tsc vue-tsc svelte-check mypy pyright ruff flake8 pylint " +
 "golangci-lint staticcheck shellcheck ctest tox nox rspec rubocop phpunit phpstan ktlint detekt swiftlint make cmake ninja gradle gradlew mvn mvnw sbt xcodebuild msbuild webpack rollup esbuild");
/** Programs whose first word says what they do: `cargo test`, `npm run lint`, `bunx tsc`. */
const TOOLCHAINS = names("npm pnpm yarn bun bunx npx deno cargo go dotnet swift flutter dart mix zig bazel nix just task vite turbo nx uv uvx poetry");
const INTERPRETERS = names("node bun deno python python3 ruby perl php bash sh zsh tsx ts-node");
/** A task or script name such as "test:unit", "check-types" or "build.sh". */
const CHECK_NAME = /(?:^|[-_.:])(?:tests?|checks?|typecheck|lint|clippy|vet|analyze|build|compile|verify)(?:[-_.:]|$)/i;
/** Words that stand in front of the program they run. */
const PREFIXES = names("if then else elif do while until ! time nohup setsid exec env command nice ionice timeout stdbuf sudo xargs {");
const TAKES_OPTIONS = names("env nice ionice timeout stdbuf sudo xargs setsid");
const SHELL_FILE = /(?:^[^.]+|\.(?:sh|bash|zsh))$/;
const SCRIPT_FILE = /(?:^[^.]+|\.(?:sh|bash|zsh|[cm]?[jt]s|py|rb))$/;

/** Longer text is a file being written, not a longer list of commands. */
const LONGEST_COMMAND = 100_000;

type Reading = { groups: Set<WorkGroup>; sleepMs: number; waits: boolean };
type SimpleCommands = { commands: string[][]; inner: string[] };

const fileName = (path: string) => path.split("/").at(-1)!;

/** The text of a here-document is not a command. When it goes to a file, it may be a script that runs later. */
function withoutHereDocuments(script: string, wroteFile: (file: string, content: string) => void): string {
 if (!script.includes("<<")) return script;
 const lines = script.split("\n");
 const kept: string[] = [];
 const unended = new Set<string>();
 for (let index = 0; index < lines.length; index++) {
  const line = lines[index]!;
  kept.push(line);
  const start = /(?<!<)<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1/.exec(line);
  if (!start || unended.has(start[2]!)) continue;
  let end = index + 1;
  while (end < lines.length && /^[ \t]*(\w+)(?=[\s)]|$)/.exec(lines[end]!)?.[1] !== start[2]) end++;
  if (end === lines.length) { unended.add(start[2]!); continue; }
  const command = `${line.slice(0, start.index).split(/[;&|]/).at(-1)} ${line.slice(start.index + start[0].length)}`;
  const file = />{1,2}[ \t]*["']?([^\s"';&|<>]+)/.exec(command)?.[1];
  if (file) wroteFile(file, lines.slice(index + 1, end).join("\n"));
  // `$(cat <<E … E` ends with its closing bracket on the last line.
  kept.push(lines[end]!.replace(/^[ \t]*\w+/, ""));
  index = end;
 }
 return kept.join("\n");
}

/** Split a script into simple commands. Quotes keep their text in one word; `$(…)` is returned apart. */
function simpleCommands(text: string): SimpleCommands {
 const commands: string[][] = [];
 const inner: string[] = [];
 let words: string[] = [], word = "", open = false, quote = "";
 const endWord = () => { if (open) words.push(word); word = ""; open = false; };
 const endCommand = () => { endWord(); if (words.length) commands.push(words); words = []; };
 for (let index = 0; index < text.length; index++) {
  const char = text[index]!;
  if (quote !== "'" && char === "\\") { word += text[++index] ?? ""; open = true; continue; }
  if (quote !== "'" && char === "$" && text[index + 1] === "(" && text[index + 2] !== "(") {
   let depth = 1, end = index + 2;
   for (; end < text.length && depth; end++) { if (text[end] === "(") depth++; else if (text[end] === ")") depth--; }
   inner.push(text.slice(index + 2, end - 1));
   open = true; index = end - 1; continue;
  }
  if (quote) { if (char === quote) quote = ""; else word += char; continue; }
  if (char === "'" || char === '"') { quote = char; open = true; continue; }
  if (char === "#" && !open) { while (index + 1 < text.length && text[index + 1] !== "\n") index++; continue; }
  if (char === ">" || char === "<") {
   // A redirection and its file say nothing about the program.
   if (/^\d*$/.test(word)) { word = ""; open = false; }
   endWord();
   while (/[<>&]/.test(text[index + 1] ?? "")) index++;
   while (text[index + 1] === " ") index++;
   while (index + 1 < text.length && !/[\s;&|()]/.test(text[index + 1]!)) index++;
   continue;
  }
  if (/\s/.test(char) && char !== "\n") { endWord(); continue; }
  if (/[\n;&|()]/.test(char)) { endCommand(); if (char === "(" && text[index + 1] === ")") { commands.push(["()"]); index++; } continue; }
  word += char; open = true;
 }
 endCommand();
 return { commands, inner };
}

function sleepLength(argument: string): number {
 const [, count, unit] = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(argument) ?? [];
 return count ? Number(count) * { "": 1_000, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit ?? ""]! : 0;
}

export class CommandTimeGroups {
 /** Scripts this run wrote, by file name, and what they use. */
 readonly #written = new Map<string, Set<WorkGroup>>();

 /** Remember what a script written by the run uses. A script that names an earlier one uses the same. */
 wroteFile(path: string, content: string): void {
  const file = fileName(path);
  if (!SCRIPT_FILE.test(file)) return;
  const groups = SHELL_FILE.test(file) ? this.#read(content).groups : new Set<WorkGroup>();
  if (BROWSER_MENTION.test(content)) groups.add("browser");
  for (const [other, uses] of this.#written) if (other !== file && content.includes(other) && other.includes(".")) for (const group of uses) groups.add(group);
  this.#written.set(file, groups);
 }

 /**
  * - Fixed sleeps that fill half of the call or more: waiting.
  * - A browser or a check, whatever stands around it: that group. Both in one call: commands.
  * - Neither: waiting when the call sleeps in a loop or waits for something else, otherwise commands.
  */
 group(command: string, durationMs: number): CommandTimeGroup {
  const { groups, sleepMs, waits } = this.#read(command.slice(0, LONGEST_COMMAND));
  if (sleepMs > 0 && sleepMs >= durationMs / 2) return "waiting";
  if (groups.size > 1) return "commands";
  return [...groups][0] ?? (waits ? "waiting" : "commands");
 }

 #programGroups(program: string, args: readonly string[]): Iterable<WorkGroup> {
  const rest = args.filter(arg => !arg.startsWith("-"));
  if ((program === "playwright" || program === "cypress") && rest[0] === "test") return ["checks"];
  if (BROWSERS.has(program) || SHORT_BROWSER.test(program) && BROWSER_COMMAND.test(rest[0] ?? "")) return ["browser"];
  if (CHECKS.has(program)) return ["checks"];
  const subject = /^(?:run|exec|x|tool)$/.test(rest[0] ?? "") ? rest.slice(1) : rest;
  const task = subject[0] ? fileName(subject[0]) : "";
  if (TOOLCHAINS.has(program) && task && (BROWSERS.has(task) || CHECKS.has(task))) return this.#programGroups(task, subject.slice(1));
  const script = INTERPRETERS.has(program) || program === "." || program === "source" ? task : TOOLCHAINS.has(program) ? "" : program;
  const uses = script ? this.#written.get(script) : undefined;
  if (uses?.size) return uses;
  if ((program === "python" || program === "python3") && args[0] === "-m" && args[1]) return this.#programGroups(args[1], args.slice(2));
  if (args[0] === "--test" && INTERPRETERS.has(program)) return ["checks"];
  return CHECK_NAME.test(TOOLCHAINS.has(program) || INTERPRETERS.has(program) ? task : /\.\w+$/.test(program) ? program : "") ? ["checks"] : [];
 }

 #read(script: string, functions = new Map<string, Set<WorkGroup>>(), variables = new Map<string, string>(), depth = 0): Reading {
  const reading: Reading = { groups: new Set(), sleepMs: 0, waits: false };
  if (depth > 3) return reading;
  const nested = (text: string) => {
   const other = this.#read(text, functions, variables, depth + 1);
   for (const group of other.groups) reading.groups.add(group);
   reading.sleepMs += other.sleepMs;
   reading.waits ||= other.waits;
  };
  const text = withoutHereDocuments(script, (file, content) => this.wroteFile(file, content)).replace(/\\\n/g, " ");
  const { commands, inner } = simpleCommands(text);
  const value = (word: string) => word.replace(/\$\{?(\w+)\}?/g, (whole, name: string) => variables.get(name) ?? whole);
  let loops = 0;
  let body: Set<WorkGroup> | undefined;
  for (const [index, command] of commands.entries()) {
   if (command[0] === "()") continue;
   // `ab() { agent-browser "$@"; }`: calling the short name is calling the program.
   if (commands[index + 1]?.[0] === "()") { body = new Set(); functions.set(command.at(-1)!, body); continue; }
   let words = command;
   for (let first = words[0]; first !== undefined; first = words[0]) {
    const assignment = /^(\w+)=(.*)$/s.exec(first);
    if (assignment) variables.set(assignment[1]!, value(assignment[2]!));
    else if (first === "for") { loops++; words = []; break; }
    else if (first === "done") { loops = Math.max(0, loops - 1); words = []; break; }
    else if (!PREFIXES.has(first)) break;
    if (first === "while" || first === "until") loops++;
    words = words.slice(1);
    if (TAKES_OPTIONS.has(first)) while (/^-|^\d+(?:\.\d+)?[smhd]?$/.test(words[0] ?? "")) words = words.slice(1);
   }
   // An unquoted `$AB` may hold a program and its first arguments.
   const [head = "", ...args] = words[0] ? [...value(words[0]).trim().split(/\s+/), ...words.slice(1).map(value)] : [];
   const program = fileName(head);
   const target = body ?? reading.groups;
   if (functions.get(program)) for (const group of functions.get(program)!) target.add(group);
   else if (/^(?:ba|z)?sh$/.test(program) && /^-[a-z]*c$/.test(args[0] ?? "")) nested(args[1] ?? "");
   else if (program === "sleep" && !body) {
    if (loops) reading.waits = true;
    else reading.sleepMs += args.reduce((sum, arg) => sum + sleepLength(arg), 0);
   } else if (program === "wait" || program === "inotifywait" || program === "tail" && args.some(arg => /^(?:-[a-z]*[fF]|--follow|--pid)/.test(arg))) reading.waits = true;
   else if (program === "ln" || program === "alias") for (const group of BROWSER_MENTION.test(args.join(" ")) ? ["browser" as const] : []) this.#written.set(program === "ln" ? fileName(args.at(-1)!) : args[0]!.split("=")[0]!, new Set([group]));
   else for (const group of this.#programGroups(program, args)) target.add(group);
   if (command.includes("}")) body = undefined;
  }
  for (const text of inner) nested(text);
  return reading;
 }
}
