import { expect, test } from "bun:test";
import { InboxDoc, type ConversationId, type SubmissionId } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { mkdir, mkdtemp, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSetup } from "./support.ts";
import { ProjectStorage, workerCleanupReason } from "../src/storage.ts";
import { workspaceWorkReason } from "../src/workspace-cleanup.ts";
import { WorkersDoc, type WorkerRecord } from "../src/workers.ts";

function command(cwd: string, ...args: string[]) {
 const child = Bun.spawnSync(args, { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
 if (child.exitCode !== 0) throw new Error(`${args.join(" ")}: ${child.stderr.toString()}`);
 return child.stdout.toString().trim();
}
const jj = (cwd: string, ...args: string[]) => command(cwd, "jj", "--config", 'user.name="Fixture"', "--config", 'user.email="fixture@example.invalid"', "--config", 'signing.behavior="drop"', ...args);
async function init(root: string) {
 command(root, "git", "init", "-q", "-b", "main");
 await writeFile(join(root, "base.txt"), "base\n");
 command(root, "git", "add", ".");
 command(root, "git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "Baseline");
 jj(root, "git", "init", "--colocate");
 return jj(root, "log", "--no-graph", "-r", "main", "-T", "commit_id");
}
async function commit(root: string, file: string, content = `${file}\n`) {
 await writeFile(join(root, file), content);
 jj(root, "commit", "-m", file);
 return jj(root, "log", "--no-graph", "-r", "@-", "-T", "commit_id");
}
const exists = (path: string) => stat(path).then(() => true, () => false);

// Exercise actual jj histories without a common change ID, including an old on-disk operation after a rewrite.
test("read-only workspace proof covers ancestry, duplicate, rebase, squash, dirty and unlanded work", async () => {
 const dir = await mkdtemp(join(tmpdir(), "workspace-cleanup-"));
 const root = join(dir, "repo"), managed = join(dir, "workspaces");
 try {
  await mkdir(root); await mkdir(managed);
  const baseline = await init(root);
  const add = (name: string, revision = baseline) => {
   const path = join(managed, name);
   jj(root, "workspace", "add", path, "--name", `harness-${name}`, "-r", revision);
   return path;
  };
  const reason = (name: string) => workspaceWorkReason(root, join(managed, name), managed, `harness-${name}`, AbortSignal.timeout(20_000));
  add("empty");
  const duplicate = add("duplicate"), rebased = add("rebased"), squashed = add("squashed"), unlanded = add("unlanded"), dirty = add("dirty"), snapped = add("snapped");
  const duplicateHash = await commit(duplicate, "duplicate.txt");
  const rebasedHash = await commit(rebased, "rebased.txt");
  await commit(squashed, "squash-a.txt"); await commit(squashed, "squash-b.txt");
  await commit(unlanded, "unlanded.txt");
  await writeFile(join(dirty, "base.txt"), "edit\n");
  await writeFile(join(snapped, "draft.txt"), "draft\n"); jj(snapped, "status");
  jj(root, "new", "main");
  await commit(root, "main-only.txt"); jj(root, "bookmark", "set", "main", "-r", "@-");
  // Cherry copy using independent commit identity.
  const copyHash = await commit(root, "duplicate.txt"); expect(copyHash).not.toBe(duplicateHash);
  jj(root, "bookmark", "set", "main", "-r", "@-");
  jj(root, "rebase", "-r", rebasedHash, "-d", "main");
  jj(root, "bookmark", "set", "main", "-r", 'heads(descendants(main) & description(exact:"rebased.txt\\n"))');
  jj(root, "new", "main");
  await writeFile(join(root, "squash-a.txt"), "squash-a.txt\n");
  await writeFile(join(root, "squash-b.txt"), "squash-b.txt\n");
  await commit(root, "unrelated.txt"); jj(root, "bookmark", "set", "main", "-r", "@-");
  add("direct", "main");
  const conflicting = await commit(add("conflict"), "base.txt", "worker version\n");
  const other = await commit(root, "base.txt", "another version\n");
  jj(root, "rebase", "-s", conflicting, "-d", other);
  expect(await reason("conflict")).toBe("It has unresolved conflicts.");
  const opBefore = jj(root, "--ignore-working-copy", "op", "log", "--no-graph", "-n", "1", "-T", "id");
  for (const name of ["empty", "direct", "duplicate", "rebased", "squashed"]) expect({ name, reason: await reason(name) }).toEqual({ name, reason: null });
  expect(await reason("unlanded")).toContain("on main");
  expect(await workspaceWorkReason(root, unlanded, managed, "harness-unlanded", AbortSignal.abort())).toContain("canceled");
  expect(await workspaceWorkReason(root, unlanded, managed, "wrong-name", AbortSignal.timeout(5000))).toContain("could not be verified");
  expect(await reason("dirty")).toBe("It has uncommitted edits.");
  expect(await reason("snapped")).toBe("It has uncommitted edits.");
  expect(jj(root, "--ignore-working-copy", "op", "log", "--no-graph", "-n", "1", "-T", "id")).toBe(opBefore);
  await symlink(root, join(managed, "link"));
  expect(await reason("link")).not.toBeNull();
  expect(await workspaceWorkReason(root, root, managed, "default", AbortSignal.timeout(5000))).not.toBeNull();
 } finally { await rm(dir, { recursive: true, force: true }); }
}, 60_000);

const taskInput = { title: "Synthetic cleanup task", description: "", acceptance: null, status: "todo" as const, blockedBy: [], blockedReason: null, writeScopes: [] };
function record(id: string, path: string, taskId: string | null, status: WorkerRecord["status"], conversationId: number): WorkerRecord {
 return { id, title: id, conversationId, isolation: "workspace", workspacePath: path, model: { provider: "faux", modelId: "faux-1" }, thinkingLevel: null, status, taskId, spawnedByCallId: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), lastReport: "Result", failure: null, anchorTaskId: 1 };
}

test("task closure and explicit cleanup keep live workers, open tasks, unlanded work, unknown history and thread checkouts", async () => {
 const setup = await createSetup();
 try {
  const root = setup.projectDir;
  await init(root);
  const project = await setup.server.manager.store.add(root);
  const { runtime } = await setup.server.manager.open(project.id);
  const closing = await runtime.board.saveTask({ task: taskInput }, "user");
  const open = await runtime.board.saveTask({ task: { ...taskInput, title: "Still open" } }, "user");
  const paths = new Map<string, string>();
  const records: WorkerRecord[] = [];
  for (const [name, taskId, status] of [["landed", closing.id, "idle"], ["empty", closing.id, "done"], ["unlanded", closing.id, "done"], ["dirty", closing.id, "done"], ["live", closing.id, "running"], ["open", open.id, "done"]] as const) {
   const path = await runtime.workers.createWorkspace(name);
   if (name === "landed") {
    const hash = await commit(path, "landed.txt"); jj(root, "bookmark", "set", "main", "-r", hash);
   }
   if (name === "unlanded") await commit(path, "not-landed.txt");
   if (name === "dirty") await writeFile(join(path, "draft.txt"), "not committed\n");
   paths.set(name, path); records.push(record(name, path, taskId, status, 1000 + records.length));
  }
  const unknown = await runtime.workers.createWorkspace("unknown");
  const threadCheckout = join(setup.dataDir, "projects", project.id, "threads", "synthetic", "checkout");
  await mkdir(join(threadCheckout, ".."), { recursive: true }); jj(root, "workspace", "add", threadCheckout, "--name", "harness-thread-synthetic", "-r", "main");
  await runtime.harness.commit(async tx => { const doc = await tx.doc(WorkersDoc, runtime.conversation.id); for (const row of records) { row.conversationId = (await tx.createConversation({ ownership: { kind: "ownerless" } })).id; doc.workers[row.id] = row; } }, BACKGROUND_CONTEXT);
  expect((await runtime.storage.clean(["worker:main/empty"])).refused[0]?.reason).toContain("not closed");
  await runtime.board.saveTask({ taskId: closing.id, expectedRevision: closing.revision, task: { ...taskInput, status: "done" } }, "user");
  // Closing the task drives the watch. No explicit cleanup or worker forget is needed.
  const deadline = Date.now() + 20_000;
  while ((await exists(paths.get("landed")!) || await exists(paths.get("empty")!)) && Date.now() < deadline) await Bun.sleep(50);
  expect(await exists(paths.get("landed")!)).toBe(false);
  expect(await exists(paths.get("empty")!)).toBe(false);
  expect(jj(root, "workspace", "list", "--ignore-working-copy")).not.toContain("harness-landed");
  const refused = await runtime.storage.clean(["worker:main/unlanded", "worker:main/dirty", "worker:main/live", "worker:main/open", "worker:main/unknown", "thread:synthetic"]);
  expect(refused.removed).toEqual([]);
  await runtime.storage.sweep();
  const listed = (await runtime.storage.list()).items;
  const report = await Bun.file(join(setup.dataDir, "projects", project.id, "workspace-cleanup.json")).json();
  for (const { id, reason } of refused.refused) {
   expect(listed.find(item => item.id === id)).toMatchObject({ removable: false, reason });
   expect(report.kept).toContainEqual({ id, reason });
  }
  expect(refused.refused.map(row => row.reason)).toEqual([expect.stringContaining("main"), expect.stringContaining("uncommitted"), expect.stringContaining("running"), expect.stringContaining("not closed"), expect.stringContaining("history"), expect.stringContaining("Thread checkouts")]);
  for (const name of ["unlanded", "dirty", "live", "open"]) expect(await exists(paths.get(name)!)).toBe(true);
  await runtime.workers.withWorkspaceOperation(unknown, async () => {
   const busy = (await runtime.storage.list()).items.find(item => item.path === unknown);
   expect(busy).toMatchObject({ removable: false, reason: "Its workspace is busy." });
  });
  expect(await exists(threadCheckout)).toBe(true); expect(await exists(unknown)).toBe(true);
  expect((await readdir(root)).includes(".jj")).toBe(true);
  expect(workerCleanupReason(record("no-task", unknown, null, "done", 999), [])).toBeNull();
 } finally { await setup.cleanup(); }
}, 60_000);


test("startup recovers a previously pruned release and sweeps it without opening the project in the client", async () => {
 const setup = await createSetup();
 try {
  await init(setup.projectDir);
  const project = await setup.server.manager.store.add(setup.projectDir);
  const { runtime } = await setup.server.manager.open(project.id);
  const task = await runtime.board.saveTask({ task: taskInput }, "user");
  const path = await runtime.workers.createWorkspace("historical");
  await runtime.harness.commit(async tx => {
   const doc = await tx.doc(WorkersDoc, runtime.conversation.id);
   const conversation = await tx.createConversation({ ownership: { kind: "ownerless" } });
   doc.workers.historical = record("historical", path, task.id, "done", conversation.id);
  }, BACKGROUND_CONTEXT);
  // Simulate the old pruneDone implementation while the work was still retained.
  await runtime.harness.commit(async tx => { delete (await tx.doc(WorkersDoc, runtime.conversation.id)).workers.historical; }, BACKGROUND_CONTEXT);
  await runtime.board.saveTask({ taskId: task.id, expectedRevision: task.revision, task: { ...taskInput, status: "done" } }, "user");
  await runtime.storage.sweep();
  expect(await exists(path)).toBe(true);
  const restarted = await setup.restart();
  const deadline = Date.now() + 20_000;
  while (await exists(path) && Date.now() < deadline) await Bun.sleep(50);
  expect(await exists(path)).toBe(false);
  const { runtime: next } = await restarted.manager.open(project.id);
  await next.storage.sweep(); // Directory removal precedes the final transaction that clears the saved path.
  // The old record remains historical, with the path cleared by the same removal operation.
  expect((await next.workers.state()).workers.historical).toMatchObject({ status: "done", workspacePath: null });
 } finally { await setup.cleanup(); }
}, 60_000);

test("a verbatim patch over 8 MiB must match through its last line, including for a squash", async () => {
 const dir = await mkdtemp(join(tmpdir(), "large-patch-"));
 const root = join(dir, "repo"), managed = join(dir, "workers");
 try {
  await mkdir(root); await mkdir(managed); await init(root);
  const prefix = `${"a".repeat(1023)}\n`.repeat(8300);
  const large = async (path: string, suffix: string) => {
   await writeFile(join(path, "large.txt"), `${prefix}${suffix}\n`);
   jj(path, "--config", "snapshot.max-new-file-size=12000000", "commit", "-m", "large");
  };
  for (const name of ["exact", "different", "squash"]) {
   const path = join(managed, name);
   jj(root, "workspace", "add", path, "--name", name, "-r", "main");
   if (name === "squash") await commit(path, "small.txt");
   await large(path, name === "different" ? "unlanded" : "landed");
  }
  await large(root, "landed");
  // Recreate the combined patch on main from a clean base, then edit it again so tree equality cannot prove it.
  await rm(join(root, "large.txt"));
  jj(root, "commit", "-m", "remove large file");
  await writeFile(join(root, "small.txt"), "small.txt\n");
  await large(root, "landed");
  await commit(root, "large.txt", "final\n");
  jj(root, "bookmark", "set", "main", "-r", "@-");
  const reason = (name: string) => workspaceWorkReason(root, join(managed, name), managed, name, AbortSignal.timeout(20_000));
  expect(await reason("exact")).toBeNull();
  expect(await reason("different")).toContain("Not all");
  expect(await reason("squash")).toBeNull();
 } finally { await rm(dir, { recursive: true, force: true }); }
}, 60_000);

test("a timeout and a provenance failure keep only those workspaces, not every later candidate", async () => {
 const setup = await createSetup();
 try {
  await init(setup.projectDir);
  const project = await setup.server.manager.store.add(setup.projectDir);
  const { runtime } = await setup.server.manager.open(project.id);
  await runtime.storage.stop(); // Drive the sweep once with a shorter deadline, not through the watcher.
  const directory = join(setup.dataDir, "projects", project.id);
  const messages: string[] = [];
  const storage = new ProjectStorage({ projectPath: () => setup.projectDir, workspacesDir: join(directory, "workspaces"),
   threadsDir: join(directory, "threads"), workers: runtime.workers, threads: runtime.threads, now: Date.now,
   log: message => messages.push(message), workspaceTimeoutMs: 4000 });
  const rows: WorkerRecord[] = [];
  for (const name of ["a-timeout", "b-provenance", "c-finished", "d-finished", "e-finished", "f-unlanded", "g-queued"]) {
   const path = await runtime.workers.createWorkspace(name);
   if (name === "f-unlanded") await commit(path, "not-on-main.txt");
   rows.push(record(name, path, null, "done", 0));
  }
  await runtime.harness.commit(async tx => {
   const doc = await tx.doc(WorkersDoc, runtime.conversation.id);
   for (const row of rows) {
    row.conversationId = (await tx.createConversation({ ownership: { kind: "ownerless" } })).id;
    doc.workers[row.id] = row;
    if (row.id === "g-queued") {
     const inbox = await tx.doc(InboxDoc, row.conversationId as ConversationId);
     inbox.items.push({ id: 1 as SubmissionId, mode: "followUp", content: "Still queued" });
    }
   }
  }, BACKGROUND_CONTEXT);
  const original = runtime.workers.recordWorkspaceChanges.bind(runtime.workers);
  runtime.workers.recordWorkspaceChanges = async (path, worker, threadId, signal) => {
   if (worker.id === "a-timeout") {
    if (!signal!.aborted) await new Promise(resolve => signal!.addEventListener("abort", resolve, { once: true }));
    signal!.throwIfAborted();
   }
   if (worker.id === "b-provenance") throw new Error("Synthetic ledger error");
   return original(path, worker, threadId, signal);
  };
  await storage.sweep();
  const listed = (await storage.list()).items;
  expect(listed.map(item => item.label).sort()).toEqual(["a-timeout", "b-provenance", "f-unlanded", "g-queued"]);
  for (const [label, expected] of [["a-timeout", "timed out"], ["b-provenance", "could not be recorded"], ["f-unlanded", "on main"], ["g-queued", "still active"]] as const) {
   const item = listed.find(item => item.label === label)!;
   expect(item.removable).toBe(false);
   expect(item.reason).toContain(expected);
   expect(messages).toContain(`storage: kept ${item.id}: ${item.reason}`);
  }
  expect(await Bun.file(join(directory, "workspaces/f-unlanded/not-on-main.txt")).text()).toBe("not-on-main.txt\n");
  await storage.stop();
 } finally { await setup.cleanup(); }
}, 30_000);

test("incomplete task history and an unreleased taskless worker are not cleanup candidates", () => {
 const worker = record("worker", "/workspace", "T1", "idle", 1);
 expect(workerCleanupReason(undefined, [])).toContain("history is missing");
 expect(workerCleanupReason(worker, [])).toBe("Its task history is missing.");
 expect(workerCleanupReason({ ...worker, taskId: null }, [])).toBe("Its worker has not been released.");
 expect(workerCleanupReason(worker, [{ id: "T1", status: "dropped" }])).toBeNull();
});

test("review only removes a still-ignored generated folder, never unlanded work, local data or a changed selection", async () => {
 const { StorageCleanup } = await import("../src/storage-cleanup.ts");
 const { buildRoots } = await import("../src/storage-build-cleanup.ts");
 const { DAY } = await import("../src/storage-cleanup-files.ts");
 let now = Date.now();
 const setup = await createSetup({ now: () => now });
 try {
  const root = setup.projectDir;
  await init(root);
  await writeFile(join(root, "package.json"), "{}");
  await writeFile(join(root, "build.gradle"), "");
  const main = await commit(root, ".gitignore", "node_modules/\nlocal-data/\n.env\n");
  jj(root, "bookmark", "set", "main", "-r", main);
  const manager = setup.server.manager;
  const project = await manager.store.add(root);
  const { runtime } = await manager.open(project.id);
  const task = await runtime.board.saveTask({ task: taskInput }, "user");
  const path = await runtime.workers.createWorkspace("retained");
  await commit(path, "unlanded.txt");
  const packages = join(path, "node_modules");
  await mkdir(join(packages, ".bun"), { recursive: true });
  await writeFile(join(packages, ".bun/library.js"), "generated");
  await mkdir(join(path, "build/intermediates"), { recursive: true });
  await writeFile(join(path, "build/owned.txt"), "not ignored");
  expect(await buildRoots(path, root, AbortSignal.timeout(10_000))).toEqual(["node_modules"]);
  command(path, "git", "add", "--force", "node_modules/.bun/library.js");
  expect(await buildRoots(path, root, AbortSignal.timeout(10_000))).toBeEmpty();
  command(path, "git", "rm", "--cached", "--force", "node_modules/.bun/library.js");
  await rm(join(path, "build"), { recursive: true });
  await mkdir(join(path, "local-data"));
  await writeFile(join(path, "local-data/app.db"), "local");
  await writeFile(join(path, ".env"), "local");
  await runtime.harness.commit(async tx => {
   const doc = await tx.doc(WorkersDoc, runtime.conversation.id);
   const worker = record("retained", path, task.id, "idle", (await tx.createConversation({ ownership: { kind: "ownerless" } })).id);
   doc.workers.retained = worker;
  }, BACKGROUND_CONTEXT);
  await runtime.storage.sweep();
  const cleanup = new StorageCleanup({ manager, log: () => {}, signal: AbortSignal.timeout(60_000), now: () => now });
  const review = () => cleanup.review(project.id);
  expect((await review()).entries).toBeEmpty();
  await runtime.board.saveTask({ taskId: task.id, expectedRevision: task.revision, task: { ...taskInput, status: "done" } }, "user");
  await runtime.storage.sweep();
  now += 6 * DAY;
  expect((await review()).entries).toBeEmpty();
  now += 2 * DAY;
  const first = await review();
  expect(first.entries.map(entry => entry.path)).toEqual([packages]);
  expect(await exists(packages)).toBe(true);
  const database = join(packages, "personal.sqlite");
  await writeFile(database, "private");
  const refused = await cleanup.apply({ reviewId: first.reviewId, itemIds: [first.entries[0]!.id] });
  expect(refused.refused).toHaveLength(1);
  expect(await Bun.file(database).text()).toBe("private");
  expect((await review()).entries).toBeEmpty();
  await rm(database);
  const hidden = join(packages, ".bun/local-data");
  await writeFile(hidden, Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.alloc(496)]));
  expect((await review()).entries).toBeEmpty();
  await rm(hidden);
  const beforeResume = await review();
  const setStatus = (status: "running" | "idle") => runtime.harness.commit(async tx => {
   const doc = await tx.doc(WorkersDoc, runtime.conversation.id);
   doc.workers.retained!.status = status;
  }, BACKGROUND_CONTEXT);
  await setStatus("running");
  expect((await cleanup.apply({ reviewId: beforeResume.reviewId, itemIds: [beforeResume.entries[0]!.id] })).refused).toHaveLength(1);
  expect(await exists(packages)).toBe(true);
  await setStatus("idle");
  // Returning to idle triggers a sweep. Review skips the workspace while that sweep holds its lock.
  await runtime.storage.sweep();
  const second = await review();
  expect(second.entries).toHaveLength(1);
  const applied = await cleanup.apply({ reviewId: second.reviewId, itemIds: [second.entries[0]!.id] });
  expect(applied.refused).toBeEmpty();
  expect(applied.removed).toHaveLength(1);
  expect(await exists(packages)).toBe(false);
  for (const file of ["unlanded.txt", "local-data/app.db", ".env"]) expect(await exists(join(path, file))).toBe(true);
 } finally { await setup.cleanup(); }
}, 60_000);

test("buildRoots rejects case-folded tracked descendants and supports non-colocated jj workspaces", async () => {
 const { buildRoots } = await import("../src/storage-build-cleanup.ts");
 const dir = await mkdtemp(join(tmpdir(), "build-roots-safety-"));
 try {
  const repo = join(dir, "colocated");
  const ws = join(dir, "colocated-ws");
  await mkdir(join(repo, "Build/generated"), { recursive: true });
  await init(repo);
  await writeFile(join(repo, "build.gradle"), "");
  await writeFile(join(repo, ".gitignore"), "build/\n");
  await writeFile(join(repo, "Build/generated/kept.kt"), "val x = 1\n");
  jj(repo, "commit", "-m", "track Build");
  jj(repo, "bookmark", "set", "main", "-r", "@-");
  jj(repo, "workspace", "add", ws, "--name", "harness-case", "-r", "main");
  await mkdir(join(ws, "build/intermediates"), { recursive: true });
  expect(await buildRoots(ws, repo, AbortSignal.timeout(10_000))).toBeEmpty();

  const nonColoc = join(dir, "noncoloc");
  const nonColocWs = join(dir, "noncoloc-ws");
  await mkdir(nonColoc);
  jj(nonColoc, "git", "init", "--no-colocate");
  await writeFile(join(nonColoc, "package.json"), "{}");
  await writeFile(join(nonColoc, ".gitignore"), "node_modules/\n");
  jj(nonColoc, "commit", "-m", "init");
  jj(nonColoc, "bookmark", "set", "main", "-r", "@-");
  jj(nonColoc, "workspace", "add", nonColocWs, "--name", "harness-nc", "-r", "main");
  await mkdir(join(nonColocWs, "node_modules/.bun"), { recursive: true });
  expect(await buildRoots(nonColocWs, nonColoc, AbortSignal.timeout(10_000))).toEqual(["node_modules"]);
 } finally { await rm(dir, { recursive: true, force: true }); }
}, 30_000);
