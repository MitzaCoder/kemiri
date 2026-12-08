import { HARNESS_FEATURES, type CodeRoot, type WorkerSummary } from "@kemiri/protocol";
import { expect, spyOn, test } from "bun:test";
import { mkdir, readFile, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createSetup, TestClient } from "./support.ts";

function command(cwd: string, ...argv: string[]) {
 const child = Bun.spawnSync(argv, { cwd });
 if (child.exitCode !== 0) throw new Error(child.stderr.toString());
 return child.stdout.toString().trim();
}

test("code sources include forgotten jj workspaces and read pinned revisions without modifying the checkout", async () => {
 const setup = await createSetup();
 const client = await TestClient.open(setup.server);
 try {
  const root = setup.projectDir;
  command(root, "git", "init", "-q", "-b", "main");
  command(root, "git", "config", "user.name", "Example");
  command(root, "git", "config", "user.email", "example@example.invalid");
  await mkdir(join(root, "src"));
  await writeFile(join(root, "src", "hours.txt"), "Closed\n");
  await writeFile(join(root, ".env.sample"), "synthetic\n");
  command(root, "git", "add", ".");
  command(root, "git", "commit", "-qm", "Initial");
  const first = command(root, "git", "rev-parse", "HEAD");
  command(root, "git", "branch", "release/1");
  await writeFile(join(root, "src", "hours.txt"), "Open\n");
  command(root, "git", "commit", "-qam", "Hours");
  const main = command(root, "git", "rev-parse", "HEAD");
  command(root, "jj", "git", "init", "--colocate");
  const { id: projectId } = await setup.server.manager.store.add(root);
  const workspaces = setup.server.manager.store.workspacesDir(projectId);
  await mkdir(workspaces, { recursive: true });
  const orphan = join(workspaces, "forgotten");
  command(root, "jj", "workspace", "add", "-r", "release/1", orphan);
  await writeFile(join(orphan, "src", "hours.txt"), "Weekend\n");
  await writeFile(join(orphan, "new.txt"), "new\n");
  const op = () => command(orphan, "jj", "--at-op=@", "op", "log", "--no-graph", "-n", "1", "-T", "id");
  const before = op();
  const indexFile = join(root, ".git", "index");
  const index = await readFile(indexFile);
  const hello = await client.hello();
  expect(hello).toMatchObject({ features: expect.arrayContaining(["code-sources", "code-sources-facts"]) });
  const reply = await client.request({ type: "code.sources.list", projectId });
  const workspace: CodeRoot = { kind: "workspace", workspaceId: "forgotten" };
  const revision: CodeRoot = { kind: "revision", commit: first };
  expect(reply).toMatchObject({ type: "code.sources.list", integration: { kind: "revision", commit: main }, truncated: false,
   sources: expect.arrayContaining([
    expect.objectContaining({ root: workspace, commit: first, ahead: 0, behind: 1, uncommitted: 2, group: "finished" }),
    expect.objectContaining({ root: revision, label: "release/1", behind: 1 }),
   ]) });
  const resolved = await client.request({ type: "code.sources.resolve", projectId, revision: "release/1" });
  expect(resolved).toMatchObject({ source: { root: revision, commit: first } });
  const changeId = command(root, "jj", "--ignore-working-copy", "log", "--no-graph", "-r", first, "-T", "change_id");
  expect(await client.request({ type: "code.sources.resolve", projectId, revision: changeId })).toMatchObject({ source: { root: revision } });
  expect(await client.request({ type: "files.list", projectId, root: revision, path: "src" })).toMatchObject({ entries: [expect.objectContaining({ name: "hours.txt", kind: "file", size: 7 })] });
  expect(await client.request({ type: "files.search", projectId, root: revision, query: "hours" })).toMatchObject({ paths: ["src/hours.txt"] });
  expect(await client.request({ type: "files.find", projectId, root: revision, query: "src" })).toMatchObject({ entries: [expect.objectContaining({ path: "src", kind: "dir" })] });
  expect(await client.request({ type: "files.find", projectId, root: revision, query: "new" })).toMatchObject({ entries: [] });
  expect(await client.request({ type: "files.find", projectId, root: workspace, query: "new" })).toMatchObject({ entries: [expect.objectContaining({ path: "new.txt", kind: "file" })] });
  expect(await client.request({ type: "files.find", projectId, root: revision, query: "env" })).toMatchObject({ entries: [] });
  expect(await client.request({ type: "files.find", projectId, root: revision, query: "env", showHidden: true })).toMatchObject({ entries: [expect.objectContaining({ path: ".env.sample", kind: "file" })] });
  expect(await client.request({ type: "files.find", projectId, root: revision, query: "", suffixPath: "hours.txt" })).toMatchObject({ suffixMatch: true, entries: [{ path: "src/hours.txt" }], matchCount: 1, truncated: false });
  expect(await client.request({ type: "files.read", projectId, root: revision, path: "src/hours.txt" })).toMatchObject({ text: "Closed\n" });
  expect(await client.request({ type: "files.read", projectId, root: workspace, path: "src/hours.txt" })).toMatchObject({ text: "Weekend\n" });
  expect(await client.request({ type: "files.read", projectId, root: revision, path: ".env.sample" })).toMatchObject({ sensitive: true });
  expect(await client.request({ type: "files.read", projectId, root: revision, path: ".git/config" })).toMatchObject({ type: "error" });
  expect(await client.request({ type: "files.list", projectId, root: { kind: "workspace", workspaceId: "../forgotten" }, path: "" })).toMatchObject({ type: "error" });
  expect(await client.request({ type: "code.sources.changed", projectId, root: workspace })).toMatchObject({ paths: expect.arrayContaining(["src/hours.txt", "new.txt"]), integration: { kind: "revision", commit: main }, truncated: false });
  expect(await client.request({ type: "code.sources.changed", projectId, root: revision })).toMatchObject({ paths: ["src/hours.txt"], truncated: false });
  expect(op()).toBe(before);
  expect(await readFile(indexFile)).toEqual(index);
  expect(await readFile(join(orphan, "src", "hours.txt"), "utf8")).toBe("Weekend\n");
 } finally { client.close(); await setup.cleanup(); }
});

for (const options of [{ projectFiles: false }, { features: HARNESS_FEATURES.filter(feature => feature !== "code-sources") }]) {
 test(`code sources capability is absent when disabled (${Object.keys(options)[0]})`, async () => {
  const setup = await createSetup(options);
  const client = await TestClient.open(setup.server);
  try {
   const { id: projectId } = await setup.server.manager.store.add(setup.projectDir);
   const hello = await client.hello();
   expect(hello.type === "hello" && hello.features?.includes("code-sources")).toBe(false);
   expect(hello.type === "hello" && hello.features?.includes("code-sources-facts")).toBe(false);
   expect(await client.request({ type: "code.sources.list", projectId })).toMatchObject({ type: "error" });
   expect(await client.request({ type: "files.list", projectId, root: { kind: "revision", commit: "a".repeat(40) }, path: "" })).toMatchObject({ type: "error" });
  } finally { client.close(); await setup.cleanup(); }
 });
}


test("workspace facts distinguish landed copies, pending work, task state and recency", async () => {
 const setup = await createSetup();
 const client = await TestClient.open(setup.server);
 try {
  const root = setup.projectDir;
  const jj = (...args: string[]) => command(root, "jj", ...args);
  command(root, "git", "init", "-q", "-b", "main");
  command(root, "git", "config", "user.name", "Example");
  command(root, "git", "config", "user.email", "example@example.invalid");
  await writeFile(join(root, "base.txt"), "base\n");
  command(root, "git", "add", ".");
  command(root, "git", "commit", "-qm", "Initial");
  jj("git", "init", "--colocate");
  const base = jj("log", "--no-graph", "-r", "main", "-T", "commit_id");
  const make = async (name: string, parent = base) => {
   jj("new", parent);
   await writeFile(join(root, `${name}.txt`), `${name}\n`);
   jj("commit", "-m", `${name}\n\nKemiri-Task: T1`);
   return jj("log", "--no-graph", "-r", "@-", "-T", "commit_id");
  };
  const fast = await make("fast");
  const rebased = await make("rebased");
  const squashA = await make("squash-a");
  const squashed = await make("squash-b", squashA);
  const duplicate = await make("duplicate");
  const waiting = await make("waiting");
  jj("bookmark", "set", "main", "-r", fast);
  jj("rebase", "-r", rebased, "-d", "main");
  // The original hash remains readable, but main now reaches its rewritten version.
  jj("bookmark", "set", "main", "-r", `heads(descendants(main) & description(exact:"rebased\n\nKemiri-Task: T1\n"))`);
  jj("squash", "--from", `${squashA} | ${squashed}`, "--into", "main", "-m", "Combined work");
  jj("duplicate", "--onto", "main", duplicate);
  jj("bookmark", "set", "main", "-r", `heads(descendants(main) & description(exact:"duplicate\n\nKemiri-Task: T1\n"))`);
  jj("git", "export");
  const { id: projectId } = await setup.server.manager.store.add(root);
  const { runtime } = await setup.server.manager.open(projectId);
  const task = await runtime.board.saveTask({ task: { title: "Finished task", status: "done", description: "", acceptance: null, blockedBy: [], blockedReason: null, writeScopes: [] } }, "user");
  const workspaces = setup.server.manager.store.workspacesDir(projectId);
  await mkdir(workspaces, { recursive: true });
  for (const [name, hash] of Object.entries({ fast, rebased, squashed, duplicate, waiting, "another-waiting": waiting })) {
   jj("workspace", "add", "-r", hash, join(workspaces, name));
  }
  const workers = await runtime.workers.list();
  const worker = { id: "waiting", title: "Worker title", status: "done", model: { provider: "faux", modelId: "faux-1" }, thinkingLevel: null, isolation: "workspace", conversationId: 1, createdAt: "2026-01-01T00:00:00Z", spawnedByCallId: null, lastReport: null, failure: null, workspacePath: join(workspaces, "waiting"), taskId: task.id, updatedAt: "2099-01-01T00:00:00Z" } satisfies WorkerSummary;
  const workerList = spyOn(runtime.workers, "list").mockResolvedValue({ ...workers, workers: [worker] });
  const unsaved = join(workspaces, "another-waiting", "draft.txt");
  await writeFile(unsaved, "draft\n");
  await utimes(unsaved, new Date("2098-01-01"), new Date("2098-01-01"));
  try {
   await client.hello();
   const response = await client.request({ type: "code.sources.list", projectId });
   if (response.type !== "code.sources.list") throw new Error(JSON.stringify(response));
   expect(response.truncated).toBe(false);
   const rows = response.sources.filter(source => source.root.kind === "workspace");
   const row = (name: string) => rows.find(source => source.root.kind === "workspace" && source.root.workspaceId === name)!;
   for (const name of ["fast", "rebased", "squashed", "duplicate"]) {
    expect(row(name)).toMatchObject({ landedOnMain: true, group: "leftover", uncommitted: 0, lastUsedAt: expect.any(String) });
    expect(row(name).taskState).toBeUndefined();
   }
   for (const name of ["rebased", "squashed", "duplicate"]) expect(row(name).ahead).toBeGreaterThan(0);
   expect(row("waiting")).toMatchObject({ landedOnMain: false, taskState: "done", group: "finished", label: "Finished task", lastUsedAt: "2099-01-01T00:00:00.000Z" });
   expect(row("another-waiting")).toMatchObject({ landedOnMain: false, group: "finished", uncommitted: 1, lastUsedAt: "2098-01-01T00:00:00.000Z" });
   expect(rows.filter(source => source.group === "finished").map(source => source.label)).toEqual(["Finished task", "another-waiting"]);
   // Refresh reflects the new integration tip, not a cached negative result.
   jj("bookmark", "set", "main", "-r", waiting, "--allow-backwards");
   jj("git", "export");
   const refreshed = await client.request({ type: "code.sources.list", projectId });
   expect(refreshed).toMatchObject({ sources: expect.arrayContaining([expect.objectContaining({ taskId: task.id, landedOnMain: true })]) });
  } finally { workerList.mockRestore(); }
 } finally { client.close(); await setup.cleanup(); }
}, 30_000);
