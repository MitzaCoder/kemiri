import { expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { acpElicitation, acpPermission, type AcpOwnerQuestion } from "../src/official-agents/acp-interactions.ts";

const options = [{ kind: "allow_once", optionId: "once" }, { kind: "allow_always", optionId: "always" }, { kind: "reject_once", optionId: "deny" }];

test("only canonical, located file operations in the worker workspace can proceed automatically", async () => {
 const root = await mkdtemp(join(tmpdir(), "acp-scope-"));
 try {
  const cwd = join(root, "workspace"), outside = join(root, "outside");
  await mkdir(cwd); await mkdir(outside);
  await writeFile(join(outside, "file.txt"), "fixture");
  await symlink(outside, join(cwd, "escape"));
  await symlink(join(outside, "missing"), join(cwd, "broken"));
  const questions: AcpOwnerQuestion[] = [];
  const ask = async (question: AcpOwnerQuestion) => { questions.push(question); return "Deny"; };
  const permission = (path: string, kind = "edit") => acpPermission({ sessionId: "fixture", toolCall: { title: "Edit fixture", kind, locations: [{ path }] }, options }, cwd, ask, false);
  expect(await permission("new-file.txt")).toEqual(options[0]);
  expect(questions).toHaveLength(0);
  for (const path of ["../outside/file.txt", join(root, "outside", "file.txt"), "escape/file.txt", "broken", "escape/../file.txt"]) expect(await permission(path)).toEqual(options[2]);
  expect(await permission("file.txt", "execute")).toEqual(options[2]);
  expect(questions).toHaveLength(6);
  const reviewable = await acpPermission({ toolCall: { kind: "execute", title: "Run fixture command", rawInput: { command: "printf fixture" } }, options }, cwd, async question => { questions.push(question); return "Approve once"; }, false);
  expect(reviewable).toEqual(options[0]);
  expect(questions.at(-1)?.text).toContain('"command":"printf fixture"');
  for (const rawInput of [{ command: "x".repeat(1900) }, { token: "synthetic-fixture" }]) {
   expect(await acpPermission({ toolCall: { kind: "execute", title: "Run fixture command", rawInput }, options }, cwd, async () => { throw new Error("Unreviewable request reached owner"); }, false)).toEqual(options[2]);
  }
  const persistentOnly = await acpPermission({ toolCall: { kind: "read", locations: [{ path: "file.txt" }] }, options: [options[1]!] }, cwd, ask, false);
  expect(persistentOnly).toBeUndefined();
 } finally { await rm(root, { recursive: true, force: true }); }
});

test("structured form fields map user-facing labels back to native typed values", async () => {
 const answers = ["Minimal", "2", "Yes", "Leave blank"];
 expect(await acpElicitation({ sessionId: "fixture", mode: "form", message: "Choose a plan", requestedSchema: { type: "object", properties: {
  approach: { type: "string", oneOf: [{ const: "small", title: "Minimal" }] },
  count: { type: "integer", minimum: 1, maximum: 3 },
  enabled: { type: "boolean" },
  comment: { type: "string" },
 }, required: ["approach", "count", "enabled"] } }, async () => answers.shift()!, false)).toEqual({ action: "accept", content: { approach: "small", count: 2, enabled: true } });
});

test("unsupported or credential-bearing forms never reach the board", async () => {
 const ask = async () => { throw new Error("unexpected question"); };
 for (const request of [
  { mode: "url", message: "Authorize access" },
  { mode: "form", message: "Enter a password", requestedSchema: { type: "object", properties: { value: { type: "string" } } } },
  { mode: "form", message: "Choose an item", requestedSchema: { type: "object", properties: { field: { type: "object" } } } },
 ]) expect(await acpElicitation(request, ask, false)).toEqual({ action: "decline" });
});
