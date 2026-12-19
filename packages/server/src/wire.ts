/** Durable records carry branded numeric IDs; the wire uses plain numbers. */
import type {
	ConversationRecord as DurableConversationRecord,
	EntryRecord as DurableEntryRecord,
} from "@earendil-works/pi-durable";
import type { ConversationRecord, EntryRecord } from "@kemiri/protocol";
import { acpToolLabel, acpToolStep } from "./official-agents/acp-activity.ts";

import { OWNER_CHAT_ENTRY, resendInput } from "./queued-inputs.ts";
import { THREAD_MESSAGE_ENTRY } from "./thread-messages.ts";

/** Presentation metadata only: pi-durable sends the model content, not entry.data. */
export function harnessEntry(harnessInput: "checkin" | "report" | "failure" | "board" | "reports" | "finished" | "failed" | "message" | "usage" | "brief" | "alert" | "approval", sourceId?: string) {
	return { kind: "pi.user", data: { harnessInput, ...(sourceId === undefined ? {} : { sourceId }) } };
}

/** A harness message has a display name but no conversation to open. */
export function browserNoticeEntry(sender = "Browser") {
	const entry = harnessEntry("message", sender);
	return { ...entry, data: { ...entry.data, systemSender: true } };
}

/** Durable provenance for chat submitted by a client, projected as the existing user entry on the wire. */
export { OWNER_CHAT_ENTRY };
/** A separate model-facing block; not part of the owner's note in the transcript. */
export const FEEDBACK_QUESTION_CHECK_PREFIX = "[board] Check open questions against this task note.\n";

function withoutFeedbackQuestionChecks(content: unknown): unknown {
	return Array.isArray(content) ? content.filter(block => block?.type !== "text" ||
		typeof block.text !== "string" || !block.text.startsWith(FEEDBACK_QUESTION_CHECK_PREFIX)) : content;
}

export const OWNER_RESEND_ENTRY = "kemiri.owner-resend";

export function wireEntry(entry: DurableEntryRecord): EntryRecord {
	if (entry.kind === OWNER_RESEND_ENTRY) {
		// The moved model input and its context edit are not a second display message.
		const data = entry.data as { requestId: string; source: number; at: number };
		return { id: entry.id, conversationId: entry.conversationId, kind: entry.kind, requestId: data.requestId,
			data: { source: data.source, at: data.at } };
	}
	const step = acpToolStep(entry);
	// Reuse the transcript's evidence anchor, without making a model-facing or executable tool result.
	if (step) return { id: entry.id, conversationId: entry.conversationId, kind: "pi.tool-result", model: [{
		role: "toolResult", toolCallId: `acp-entry-${entry.id}`, toolName: step.kind, timestamp: step.at,
		isError: step.status === "failed", content: [{ type: "text", text: `${acpToolLabel(step.kind)} (${step.status.replace("_", " ")})` }],
	}] };
	const userInput = entry.kind === OWNER_CHAT_ENTRY;
	const model = userInput ? entry.model?.map(message => message.role === "user" ?
		{ ...message, content: withoutFeedbackQuestionChecks(message.content) } : message) : entry.model;
	const data = (userInput ? { ...(entry.data as object), harnessInput: "owner" } : entry.data) as { peerDisplayContent?: unknown; requestId?: string } | undefined;
	return {
		id: entry.id,
		conversationId: entry.conversationId,
		...(userInput ? { resend: resendInput(model?.find(message => message.role === "user")?.content, data) } : {}),
		...(userInput && data?.requestId ? { requestId: data.requestId } : {}),
		kind: (entry.kind === OWNER_CHAT_ENTRY || entry.kind === THREAD_MESSAGE_ENTRY) ? "pi.user" : entry.kind,
		...(model === undefined ? {} : { model: model as unknown[] }),
		...(data === undefined ? {} : { data: userInput && data?.peerDisplayContent !== undefined ?
			{ ...data, peerDisplayContent: withoutFeedbackQuestionChecks(data.peerDisplayContent) } : data }),
		...(entry.head === undefined ? {} : { head: entry.head }),
		...(entry.edits === undefined ? {} : { edits: entry.edits as unknown[] }),
		...(entry.byTaskId === undefined ? {} : { byTaskId: entry.byTaskId }),
	};
}

export function wireConversation(record: DurableConversationRecord): ConversationRecord {
	return {
		id: record.id,
		...(record.parent === undefined
			? {}
			: { parent: { conversationId: record.parent.conversationId, at: record.parent.at } }),
		...(record.owner === undefined
			? {}
			: {
					owner: {
						conversationId: record.owner.conversationId,
						taskId: record.owner.taskId,
					},
				}),
	};
}
