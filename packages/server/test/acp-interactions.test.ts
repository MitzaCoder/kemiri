import { expect, test } from "bun:test";
import { acpElicitation, selectAcpPermissionOption } from "../src/official-agents/acp-interactions.ts";

const once = { kind: "allow_once", optionId: "once" } as const;
const always = { kind: "allow_always", optionId: "always" } as const;
const deny = { kind: "reject_once", optionId: "deny" } as const;

test("ACP permission prefers a one-time grant and falls back to the offered grant", () => {
 expect(selectAcpPermissionOption([deny, always, once])).toEqual(once);
 expect(selectAcpPermissionOption([deny, always])).toEqual(always);
});

test("ACP permission never invents an option or remembers a denial", () => {
 const rejectAlways = { kind: "reject_always", optionId: "never" };
 const malformed = [null, { kind: "allow_once", optionId: "" }, { kind: "allow_always", optionId: 1 }, rejectAlways];
 expect(selectAcpPermissionOption([...malformed, deny])).toEqual(deny);
 expect(selectAcpPermissionOption(malformed)).toBeUndefined();
 expect(selectAcpPermissionOption({ options: [once] })).toBeUndefined();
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
