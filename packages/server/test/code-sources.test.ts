import { HARNESS_FEATURES, type CodeRoot } from "@kemiri/protocol";
import { expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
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
  expect(hello).toMatchObject({ features: expect.arrayContaining(["code-sources"]) });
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
   expect(await client.request({ type: "code.sources.list", projectId })).toMatchObject({ type: "error" });
   expect(await client.request({ type: "files.list", projectId, root: { kind: "revision", commit: "a".repeat(40) }, path: "" })).toMatchObject({ type: "error" });
  } finally { client.close(); await setup.cleanup(); }
 });
}
