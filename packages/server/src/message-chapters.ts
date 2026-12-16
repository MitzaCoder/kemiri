import type { EntryRecord } from "@earendil-works/pi-durable";
import { isHarnessInput } from "./compaction.ts";
import { describeContent, splitTaskReference } from "./queued-inputs.ts";
import { OWNER_CHAT_ENTRY } from "./wire.ts";

/** Numbered quote/comment pairs keep the writer's comments, never the quoted reply. */
function chapterWords(text: string): string {
	const lines = text.trim().split("\n");
	if (lines[0] === "Quote 1:" && lines[1]?.startsWith(">")) {
		const end = lines.indexOf("Message:");
		const comments = lines.slice(0, end === -1 ? undefined : end).filter(line => line.startsWith("| ")).map(line => line.slice(2));
		if (end >= 0) comments.push(...lines.slice(end + 1));
		return comments.join(" ");
	}
	const first = lines.findIndex(line => line.trim() && !/^ {0,3}>/.test(line));
	return first < 0 ? "" : lines.slice(first).join(" ");
}

/** Never send model instructions, quoted replies or image bytes in the chapter index. */
export function messageChapter(entry: EntryRecord) {
	if (entry.kind !== OWNER_CHAT_ENTRY && entry.kind !== "pi.user") return;
	const data = entry.data as { harnessInput?: string; ownerQuestion?: string; taskId?: string; peerDisplayContent?: unknown } | undefined;
	const message = entry.model?.find(m => m.role === "user");
	if (message?.role !== "user") return;
	const { text, images } = describeContent(data?.peerDisplayContent ?? message.content);
	if (entry.kind === "pi.user" && (data?.harnessInput || isHarnessInput(text.trimStart()) || /^\[board\]/i.test(text))) return;
	const reference = splitTaskReference(data?.ownerQuestion ?? text);
	const taskId = data?.taskId ?? reference.taskId;
	const words = chapterWords(reference.text).replace(/\s+/g, " ").trim();
	const preview = words ? Array.from(words.slice(0, 360)).slice(0, 180).join("") : images ? `${images} picture${images === 1 ? "" : "s"}` : "Message";
	return { entryId: Number(entry.id), timestamp: message.timestamp, preview, pictures: images, ...(taskId ? { taskId } : {}) };
}
