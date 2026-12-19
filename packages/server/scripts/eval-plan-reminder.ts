import type { Message } from "@earendil-works/pi-ai";

// Project the same sentence onto the same result on every request. This keeps the
// model prefix stable without changing the saved transcript or tracking timers.
export function withPlanReminders(messages: readonly Message[]): readonly Message[] {
 const start = messages.findLastIndex(message => message.role === "user");
 let projected: Message[] | undefined;
 let hasPlan = false, calls = 0;
 const planWrites = new Set<string>();
 for (let i = start + 1; i < messages.length; i++) {
  const message = messages[i]!;
  if (message.role === "assistant") {
   for (const block of message.content) {
    if (block.type === "toolCall" && block.name === "task_progress" && (block.arguments.plan || block.arguments.tick)) planWrites.add(block.id);
   }
  }
  if (message.role !== "toolResult") continue;
  if (message.toolName === "task_progress") {
   if (!message.isError && planWrites.has(message.toolCallId)) hasPlan = true;
   calls = 0;
   continue;
  }
  if (++calls !== (hasPlan ? 12 : 8)) continue;
  const text = hasPlan
   ? "[Board] Call task_progress now to tick finished steps or revise the plan if it changed."
   : "[Board] Set a 3–7 step plan now with task_progress, ticking already finished steps.";
  projected ??= [...messages];
  projected[i] = { ...message, content: [...message.content, { type: "text", text: `\n${text}` }] };
 }
 return projected ?? messages;
}
