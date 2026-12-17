import { afterEach, expect, test } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { chmod, mkdir, mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSetup } from "./support.ts";
import { resetGitCapabilityProbes } from "../src/task-changes.ts";
import { LOCAL_FILES_KEPT, workspaceWorkReason } from "../src/workspace-cleanup.ts";
import { WorkersDoc, type WorkerRecord } from "../src/workers.ts";

function command(cwd: string, ...args: string[]) {
 const child = Bun.spawnSync(args, { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
 if (child.exitCode !== 0) throw new Error(`${args.join(" ")}: ${child.stderr.toString()}`);
 return child.stdout.toString().trim();
}
const jj = (cwd: string, ...args: string[]) => command(cwd, "jj", "--config", 'user.name="Fixture"', "--config", 'user.email="fixture@example.invalid"', "--config", 'signing.behavior="drop"', ...args);
async function init(root: string, branch = "main") {
 command(root, "git", "init", "-q", "-b", branch);
 await writeFile(join(root, "base.txt"), "base\n");
 await writeFile(join(root, "package.json"), "{}");
 await writeFile(join(root, ".gitignore"), "node_modules/\n.env\nlocal-data/\n");
 command(root, "git", "add", ".");
 command(root, "git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "Baseline");
 jj(root, "git", "init", "--colocate");
}
async function commit(root: string, file: string, content = `${file}\n`) {
 await writeFile(join(root, file), content);
 jj(root, "commit", "-m", file);
 return jj(root, "log", "--no-graph", "-r", "@-", "-T", "commit_id");
}
const exists = (path: string) => stat(path).then(() => true, () => false);
const taskless = (id: string, path: string, conversationId: number): WorkerRecord => ({ id, title: id, conversationId, isolation: "workspace", workspacePath: path,
 model: { provider: "faux", modelId: "faux-1" }, thinkingLevel: null, status: "done", taskId: null, spawnedByCallId: null,
 createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), lastReport: "Result", failure: null, anchorTaskId: 1 });

afterEach(() => resetGitCapabilityProbes());

test("a finished workspace with ignored local files is never an automatic cleanup candidate", async () => {
 const dir = await mkdtemp(join(tmpdir(), "workspace-local-files-"));
 const root = join(dir, "repo"), managed = join(dir, "workspaces");
 try {
  await mkdir(root); await mkdir(managed); await init(root);
  const add = async (name: string, files: Record<string, string>) => {
   const path = join(managed, name);
   jj(root, "workspace", "add", path, "--name", `harness-${name}`, "-r", "main");
   for (const [file, content] of Object.entries(files)) { await mkdir(join(path, file, ".."), { recursive: true }); await writeFile(join(path, file), content); }
   return path;
  };
  await add("clean", {});
  await add("env", { ".env": "SECRET=1\n" });
  await add("database", { "local-data/app.db": "rows" });
  await add("dependencies", { "node_modules/.bun/lib.js": "generated" });
  await add("dependencies-and-env", { "node_modules/.bun/lib.js": "generated", ".env": "SECRET=1\n" });
  await add("unproven-dependencies", { "node_modules/lib.js": "no generator marker" });
  const reason = (name: string) => workspaceWorkReason(root, join(managed, name), managed, `harness-${name}`, AbortSignal.timeout(30_000));
  expect(await reason("clean")).toBeNull();
  expect(await reason("dependencies")).toBeNull();
  for (const name of ["env", "database", "dependencies-and-env", "unproven-dependencies"]) expect({ name, reason: await reason(name) }).toEqual({ name, reason: LOCAL_FILES_KEPT });
 } finally { await rm(dir, { recursive: true, force: true }); }
}, 60_000);

test("the sweep keeps ignored local files across a restart and still removes a clean landed workspace", async () => {
 const setup = await createSetup();
 try {
  await init(setup.projectDir);
  const project = await setup.server.manager.store.add(setup.projectDir);
  const { runtime } = await setup.server.manager.open(project.id);
  const kept = await runtime.workers.createWorkspace("with-database");
  const clean = await runtime.workers.createWorkspace("clean");
  await mkdir(join(kept, "local-data"));
  await writeFile(join(kept, "local-data/app.db"), "rows");
  await writeFile(join(kept, ".env"), "SECRET=1\n");
  await runtime.harness.commit(async tx => {
   const doc = await tx.doc(WorkersDoc, runtime.conversation.id);
   for (const [name, path] of [["with-database", kept], ["clean", clean]] as const) {
    doc.workers[name] = taskless(name, path, (await tx.createConversation({ ownership: { kind: "ownerless" } })).id);
   }
  }, BACKGROUND_CONTEXT);
  await runtime.storage.sweep();
  expect(await exists(clean)).toBe(false);
  expect(await exists(join(kept, "local-data/app.db"))).toBe(true);
  expect(jj(setup.projectDir, "workspace", "list", "--ignore-working-copy")).toContain("harness-with-database");
  const item = (await runtime.storage.list()).items.find(item => item.path === kept);
  expect(item).toMatchObject({ removable: false, reason: LOCAL_FILES_KEPT });
  const report = await Bun.file(join(setup.dataDir, "projects", project.id, "workspace-cleanup.json")).json();
  expect(report.kept).toContainEqual({ id: "worker:main/with-database", reason: LOCAL_FILES_KEPT });
  // Even an explicit request for exactly this workspace does not delete it.
  expect((await runtime.storage.clean(["worker:main/with-database"])).refused).toEqual([{ id: "worker:main/with-database", reason: LOCAL_FILES_KEPT }]);
  const restarted = await setup.restart();
  const { runtime: next } = await restarted.manager.open(project.id);
  await next.storage.sweep();
  expect(await Bun.file(join(kept, ".env")).text()).toBe("SECRET=1\n");
 } finally { await setup.cleanup(); }
}, 60_000);

test("cleanup follows the project's integration branch, not a bookmark named main", async () => {
 const dir = await mkdtemp(join(tmpdir(), "workspace-integration-"));
 try {
  const results: Record<string, unknown> = {};
  for (const [label, branch, ref] of [["master", "master", undefined], ["trunk", "trunk", undefined], ["develop", "develop", "refs/heads/develop"], ["none", "main", null]] as const) {
   const root = join(dir, label), managed = join(dir, `${label}-workspaces`);
   await mkdir(root); await mkdir(managed); await init(root, branch);
   const landed = join(managed, "landed"), unlanded = join(managed, "unlanded");
   jj(root, "workspace", "add", landed, "--name", "harness-landed", "-r", branch);
   jj(root, "workspace", "add", unlanded, "--name", "harness-unlanded", "-r", branch);
   const hash = await commit(landed, "landed.txt");
   jj(root, "bookmark", "set", branch, "-r", hash);
   if (label === "trunk") {
    // Only a remote's default bookmark is "trunk()"; no local main or master exists here.
    const remote = join(dir, "remote.git");
    command(dir, "git", "init", "-q", "--bare", remote);
    jj(root, "git", "remote", "add", "origin", remote);
    jj(root, "git", "push", "--remote", "origin", "--bookmark", "trunk");
    jj(root, "bookmark", "forget", "trunk");
    command(root, "git", "update-ref", "-d", "refs/heads/trunk");
   }
   await commit(unlanded, "unlanded.txt");
   const reason = (name: string, path: string) => workspaceWorkReason(root, path, managed, `harness-${name}`, AbortSignal.timeout(30_000), ref);
   results[label] = [await reason("landed", landed), await reason("unlanded", unlanded)];
  }
  expect(results.master).toEqual([null, expect.stringContaining("on main")]);
  expect(results.trunk).toEqual([null, expect.stringContaining("on main")]);
  expect(results.develop).toEqual([null, expect.stringContaining("on main")]);
  expect(results.none).toEqual(["No integration branch is configured, so landing cannot be proven.", "No integration branch is configured, so landing cannot be proven."]);
 } finally { await rm(dir, { recursive: true, force: true }); }
}, 90_000);

test("a project whose branch is master gets automatic cleanup, and a deliberate request can remove an orphaned workspace", async () => {
 const setup = await createSetup();
 try {
  await init(setup.projectDir, "master");
  const project = await setup.server.manager.store.add(setup.projectDir);
  const { runtime } = await setup.server.manager.open(project.id);
  const landed = await runtime.workers.createWorkspace("landed");
  const orphan = await runtime.workers.createWorkspace("orphan");
  const fresh = await runtime.workers.createWorkspace("fresh");
  const live = await runtime.workers.createWorkspace("live-orphan-unlanded");
  await commit(live, "work.txt");
  await runtime.harness.commit(async tx => {
   const doc = await tx.doc(WorkersDoc, runtime.conversation.id);
   doc.workers.landed = taskless("landed", landed, (await tx.createConversation({ ownership: { kind: "ownerless" } })).id);
  }, BACKGROUND_CONTEXT);
  const old = new Date(Date.now() - 3_600_000);
  for (const path of [orphan, live]) await utimes(path, old, old);
  await runtime.storage.sweep();
  expect(await exists(landed)).toBe(false);
  // The unattended sweep and a "clean everything" request never touch a workspace nobody claims.
  expect(await exists(orphan)).toBe(true);
  expect((await runtime.storage.clean()).removed).toEqual([]);
  expect(await exists(orphan)).toBe(true);
  // A workspace that was just created may still be in the middle of its spawn.
  expect((await runtime.storage.clean(["worker:main/fresh"])).removed).toEqual([]);
  expect(await exists(fresh)).toBe(true);
  const removed = await runtime.storage.clean(["worker:main/orphan"]);
  expect(removed.removed).toEqual(["worker:main/orphan"]);
  expect(await exists(orphan)).toBe(false);
  expect(jj(setup.projectDir, "workspace", "list", "--ignore-working-copy")).not.toContain("harness-orphan:");
 } finally { await setup.cleanup(); }
}, 60_000);

test("on a Git without patch-id --verbatim, a patch comparison is never guessed and the reason says why", async () => {
 const dir = await mkdtemp(join(tmpdir(), "workspace-old-git-"));
 const root = join(dir, "repo"), managed = join(dir, "workspaces"), stubs = join(dir, "bin");
 const originalPath = process.env.PATH;
 try {
  await mkdir(root); await mkdir(managed); await mkdir(stubs); await init(root);
  const git = Bun.which("git")!;
  // Git 2.34 answers "usage" (exit 129) to an option it does not know.
  await writeFile(join(stubs, "git"), `#!/bin/sh\nfor argument in "$@"; do if [ "$argument" = "--verbatim" ]; then echo "usage: git patch-id" >&2; exit 129; fi; done\nexec ${git} "$@"\n`);
  await chmod(join(stubs, "git"), 0o755);
  const patched = join(managed, "patched"), tree = join(managed, "tree");
  jj(root, "workspace", "add", patched, "--name", "harness-patched", "-r", "main");
  jj(root, "workspace", "add", tree, "--name", "harness-tree", "-r", "main");
  await commit(patched, "feature.txt", "feature\n");
  await commit(tree, "same.txt", "same\n");
  // Main gets the same patch as a separate commit, then moves the file on, so only a patch comparison can prove it.
  jj(root, "new", "main");
  await commit(root, "feature.txt", "feature\n");
  await commit(root, "feature.txt", "feature, then changed\n");
  await commit(root, "same.txt", "same\n");
  jj(root, "bookmark", "set", "main", "-r", "@-");
  const reason = (name: string, path: string) => workspaceWorkReason(root, path, managed, `harness-${name}`, AbortSignal.timeout(30_000));
  expect(await reason("patched", patched)).toBeNull();
  expect(await reason("tree", tree)).toBeNull();
  process.env.PATH = `${stubs}:${originalPath}`;
  resetGitCapabilityProbes();
  const old = await reason("patched", patched);
  expect(old).toContain("Not all its work is proven to be on main.");
  expect(old).toContain("Git 2.38");
  // Proofs that never need a patch identity are unchanged.
  expect(await reason("tree", tree)).toBeNull();
 } finally {
  process.env.PATH = originalPath;
  await rm(dir, { recursive: true, force: true });
 }
}, 60_000);

test("landing is read from jj bookmarks, which a non-colocated repository never exports as Git refs", async () => {
 const dir = await mkdtemp(join(tmpdir(), "workspace-noncolocated-"));
 const root = join(dir, "repo"), managed = join(dir, "workspaces");
 try {
  await mkdir(root); await mkdir(managed);
  jj(root, "git", "init", "--no-colocate");
  await writeFile(join(root, "base.txt"), "base\n");
  jj(root, "commit", "-m", "base");
  jj(root, "bookmark", "set", "master", "-r", "@-");
  const landed = join(managed, "landed"), unlanded = join(managed, "unlanded");
  jj(root, "workspace", "add", landed, "--name", "harness-landed", "-r", "master");
  jj(root, "workspace", "add", unlanded, "--name", "harness-unlanded", "-r", "master");
  jj(root, "bookmark", "set", "master", "-r", await commit(landed, "landed.txt"));
  await commit(unlanded, "unlanded.txt");
  const reason = (name: string, path: string) => workspaceWorkReason(root, path, managed, `harness-${name}`, AbortSignal.timeout(30_000));
  expect(await reason("landed", landed)).toBeNull();
  expect(await reason("unlanded", unlanded)).toContain("on main");
 } finally { await rm(dir, { recursive: true, force: true }); }
}, 30_000);

test("the startup and hourly sweep leaves an archived project closed and its workspaces alone", async () => {
 const setup = await createSetup();
 try {
  await init(setup.projectDir);
  const project = await setup.server.manager.store.add(setup.projectDir);
  const { runtime } = await setup.server.manager.open(project.id);
  const path = await runtime.workers.createWorkspace("finished");
  await runtime.harness.commit(async tx => {
   const doc = await tx.doc(WorkersDoc, runtime.conversation.id);
   doc.workers.finished = taskless("finished", path, (await tx.createConversation({ ownership: { kind: "ownerless" } })).id);
  }, BACKGROUND_CONTEXT);
  await setup.server.manager.configure(project.id, { archived: true });
  const restarted = await setup.restart();
  await restarted.manager.sweepFinishedWorkspaces(new AbortController().signal);
  expect(restarted.manager.openProjectStorage(project.id)).toBeUndefined();
  expect(await exists(path)).toBe(true);
 } finally { await setup.cleanup(); }
}, 60_000);
