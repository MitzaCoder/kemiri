import { expect, it } from "bun:test";
import type { Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { withPlanReminders } from "../scripts/eval-plan-reminder.ts";

function results(count: number): Message[] {
 return Array.from({ length: count }, (_, i) => ({
  role: "toolResult", toolName: "read", toolCallId: String(i), timestamp: i,
  content: [{ type: "text", text: "data" }], isError: false,
 }));
}
function progress(isError = false, writePlan = true): Message[] {
 const call = fauxToolCall("task_progress", writePlan ? { plan: ["A", "B", "C"].map(text => ({ text })) } : {});
 return [fauxAssistantMessage([call]), {
  role: "toolResult", toolName: call.name, toolCallId: call.id, timestamp: 0, content: [], isError,
 }];
}
function notes(messages: Message[]) {
 return withPlanReminders(messages).flatMap((message, index) => message === messages[index] ? [] : [index]);
}

it("asks for a missing plan once on the eighth result without mutating the transcript", () => {
 const short = results(7);
 expect(withPlanReminders(short)).toBe(short);
 const long = results(25);
 expect(notes(long)).toEqual([7]);
 expect(withPlanReminders(long)[7]!.content).toEqual([{ type: "text", text: "data" }, { type: "text", text: expect.stringContaining("Set a") }]);
 expect(long[7]!.content).toHaveLength(1);
});

it("waits twelve calls with a plan and restarts the count after any progress call", () => {
 const messages = [...progress(), ...results(24), ...progress(false, false), ...results(12)];
 expect(notes(messages)).toEqual([13, 39]);
 expect(JSON.stringify(withPlanReminders(messages)[13])).toContain("tick finished steps");
});

it("does not count a rejected plan or carry an earlier assignment into a new request", () => {
 expect(notes([...progress(true), ...results(8)])).toEqual([9]);
 expect(notes([...progress(), ...results(15), { role: "user", timestamp: 1, content: "Next assignment" }, ...results(8)])).toEqual([25]);
});
