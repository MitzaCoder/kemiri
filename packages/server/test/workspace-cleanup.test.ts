import { expect, test } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { mkdir, mkdtemp, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSetup } from "./support.ts";
import { workerCleanupReason } from "../src/storage.ts";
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
  const opBefore = jj(root, "--ignore-working-copy", "op", "log", "--no-graph", "-n", "1", "-T", "id");
  for (const name of ["empty", "direct", "duplicate", "rebased", "squashed"]) expect({ name, reason: await reason(name) }).toEqual({ name, reason: null });
  expect(await reason("unlanded")).toContain("on main");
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
  expect(refused.refused.map(row => row.reason)).toEqual([expect.stringContaining("main"), expect.stringContaining("uncommitted"), expect.stringContaining("running"), expect.stringContaining("not closed"), expect.stringContaining("history"), expect.stringContaining("Thread checkouts")]);
  for (const name of ["unlanded", "dirty", "live", "open"]) expect(await exists(paths.get(name)!)).toBe(true);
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
  // The old record remains historical, with the path cleared by the same removal operation.
  expect((await next.workers.state()).workers.historical).toMatchObject({ status: "done", workspacePath: null });
 } finally { await setup.cleanup(); }
}, 60_000);
