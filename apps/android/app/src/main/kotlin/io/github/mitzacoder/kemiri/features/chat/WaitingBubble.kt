package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.DraftCache
import io.github.mitzacoder.kemiri.features.tasks.withTaskReference
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

@Composable
internal fun WaitingBubble(message: WaitingMessage, transcript: TranscriptScope, previews: List<TranscriptImage>,
                           enabled: Boolean, acting: Boolean, takeBack: (Boolean) -> Unit, resend: () -> Unit) {
    val client = transcript.context?.backend?.client
    val lost = message.delivery == Delivery.Withdrawn
    val failed = message.delivery == Delivery.Failed
    val label = when (message.delivery) {
        Delivery.Sending -> "Sending…"
        Delivery.Waiting -> if (message.input?.mode == "followUp") "Waiting · next turn" else "Waiting · next step"
        Delivery.Failed -> "Send failed · retry in composer"
        Delivery.Withdrawn -> "Not sent · removed from queue"
    }
    Column(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalAlignment = Alignment.End) {
        if (message.files.isNotEmpty()) FileChips(message.files, client)
        val text = message.task?.let { withTaskReference(it, message.text) } ?: message.text
        if (text.isNotEmpty()) UserMessage(ChatPart(message.key, "user", text, codeAnchors = message.anchors), transcript.context, transcript.artifacts, waiting = true)
        if (previews.isNotEmpty()) TranscriptImageStrip(previews, client, Alignment.End)
        if (message.imageCount > previews.size) Text("${message.imageCount - previews.size} image(s) attached")
        FlowRow(horizontalArrangement = Arrangement.End, itemVerticalAlignment = Alignment.CenterVertically) {
            Text(label, color = if (lost || failed) Jarvis.colors.warning else Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelSmall)
            if (message.input != null) {
                if (lost && message.input.resend != null) TextButton(enabled = enabled && !acting, onClick = resend) { Text("Resend") }
                TextButton(enabled = (enabled || lost) && !acting, onClick = { takeBack(true) }) { Text("Edit") }
                TextButton(enabled = (enabled || lost) && !acting, onClick = { takeBack(false) }) { Text(if (lost) "Dismiss" else "Cancel") }
            }
        }
    }
}

/** Resolve attachments before withdrawing. A failed download must leave the message intact. */
internal suspend fun WaitingMessage.editImages(context: ProjectScreenContext, cache: DraftCache, previews: List<TranscriptImage>): List<DraftImage> {
    local?.let { return it.images }
    val restored = ChatDraftState()
    check(previews.size == imageCount) { "Images unavailable. Edit this message on the device that sent it." }
    for (image in previews) {
        val bytes = loadTranscriptImageBytes(image, context.backend.client) ?: error("Could not load the attached image.")
        restored.attach(cache, bytes, sniffImageType(bytes) ?: error("Unsupported image"), image.name)?.let { error(it) }
    }
    return restored.images
}

/** Recheck against the live composer after the request too: typing and synced drafts can race Edit. */
internal fun WaitingMessage.restoreProblem(chat: CoordinatorChatState, files: List<ChatFile>): String? {
    if (input?.resend?.fileIds.orEmpty().any { id -> this.files.none { it.id == id } })
        return "Files unavailable. Edit this message on the device that sent it."
    val draft = chat.draft
    if (!draft.loaded || chat.submitting.value || chat.attaching.value || chat.pending != null) return "Finish the current send before editing."
    if (draft.discussion != null || (draft.taskId != null && task != null && draft.taskId != task) ||
        (discussionReference(text) != null && !draft.content().isEmptyDraft())) return "Finish the current draft before editing this message."
    if (files.size + this.files.size + imageCount + draft.images.size > INPUT_MAX_IMAGES || anchors.size + draft.codeAnchors.size > 8)
        return "The combined draft has too many attachments."
    return draftLimitError(draft.content().copy(text = restoredText(draft.wireText)))
}

internal fun WaitingMessage.restoredText(draft: String) = listOf(text, draft).filter { it.isNotEmpty() }.joinToString("\n\n")
