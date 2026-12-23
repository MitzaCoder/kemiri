package io.github.mitzacoder.kemiri.features.chat

import io.github.mitzacoder.kemiri.features.tasks.parseTaskReference
import io.github.mitzacoder.kemiri.protocol.*

internal fun typedQueue(queue: List<QueuedInput>?) = queue.orEmpty()
    .filter { (it.images ?: 0) > 0 || injectedInput(it.text) == null }
    .sortedBy { it.id }

internal fun messageKey(requestId: String?, submissionId: Long?): String? =
    requestId?.let { "msg-$it" } ?: submissionId?.let { "input-$it" }

/** Only an untagged, new entry can fall back to text, once per entry. */
internal fun withdrawnInputs(previous: List<QueuedInput>, queue: List<QueuedInput>, entries: List<EntryRecord>, seen: Long): List<QueuedInput> {
    val remaining = queue.mapTo(mutableSetOf()) { it.id }
    val placed = entries.mapNotNullTo(mutableSetOf()) { it.submissionId }
    val untagged = entries.filter { it.kind == "pi.user" && it.id > seen && it.submissionId == null }.toMutableList()
    return previous.filter { input ->
        if (input.id in remaining || input.id in placed) return@filter false
        val match = untagged.firstOrNull { entry ->
            if (input.requestId != null && entry.requestId != null) input.requestId == entry.requestId
            else parseTaskReference(entry.model.orEmpty().mapNotNull { it.obj() }.filter { it.s("role") == "user" }
                .joinToString("\n") { contentText(it["content"]) }).text == input.text
        }
        if (match != null) untagged.remove(match)
        match == null
    }
}

internal data class LocalSend(
    val admission: PendingAdmission,
    val files: List<ChatFile>,
    val images: List<DraftImage>,
    val previews: List<TranscriptImage>,
    val submissionId: Long? = null,
    val listed: Boolean = false,
)

internal enum class Delivery { Sending, Waiting, Failed, Withdrawn }

internal data class WaitingMessage(val delivery: Delivery, val input: QueuedInput?, val local: LocalSend?) {
    val key = checkNotNull(messageKey(local?.admission?.requestId ?: input?.requestId, input?.id))
    val retryId = "resend-queue-${input?.id}"
    private val attachments = splitFileMessage(input?.text.orEmpty())
    val text = local?.admission?.message ?: input?.resend?.text ?: attachments.text
    val task = local?.admission?.taskId ?: input?.taskId
    val anchors = local?.admission?.codeAnchors ?: input?.resend?.codeAnchors.orEmpty()
    // The server includes image metadata in the file suffix as well as in imageIds.
    val files = local?.files ?: attachments.files.filterNot { it.id in input?.resend?.imageIds.orEmpty() }
    val imageCount = input?.images?.toInt() ?: local?.images?.size ?: 0
    fun previews(project: String, conversation: Long?) = local?.previews ?: input?.resend?.imageIds.orEmpty().mapNotNull { id ->
        val url = "/attachments/$project/$conversation/$id"
        if (ATTACHMENT_IMAGE_URL_REGEX.matches(url)) TranscriptImage(url = url) else null
    }
}

/** The watch may beat the submit reply, or skip the queued snapshot entirely. */
internal fun waitingMessages(queue: List<QueuedInput>?, entries: List<EntryRecord>, local: List<LocalSend>,
                            lost: List<QueuedInput>, failed: LocalSend?, dismissed: Set<Long>): List<WaitingMessage> {
    if (queue.isNullOrEmpty() && local.isEmpty() && lost.isEmpty() && failed == null) return emptyList()
    val requests = entries.mapNotNullTo(mutableSetOf()) { it.requestId }
    val submissions = entries.mapNotNullTo(mutableSetOf()) { it.submissionId }
    val sends = local.associateByTo(linkedMapOf()) { it.admission.requestId }
    fun bubble(input: QueuedInput, delivery: Delivery): WaitingMessage? {
        val send = sends.remove(input.requestId) ?: sends.values.find { it.submissionId == input.id }?.also { sends.remove(it.admission.requestId) }
        if (input.id in dismissed || input.id in submissions || input.requestId in requests) return null
        input.requestId?.let { requests.add(it) }
        return WaitingMessage(delivery, input, send)
    }
    val waiting = typedQueue(queue).mapNotNull { bubble(it, Delivery.Waiting) }
    return buildList {
        lost.sortedBy { it.id }.mapNotNullTo(this) { bubble(it, Delivery.Withdrawn) }
        if (failed != null && failed.admission.requestId !in requests && failed.admission.requestId !in sends)
            add(WaitingMessage(Delivery.Failed, null, failed))
        addAll(waiting)
        for (send in sends.values) if (send.admission.requestId !in requests && send.submissionId !in submissions && send.submissionId !in dismissed)
            add(WaitingMessage(if (send.submissionId == null) Delivery.Sending else Delivery.Waiting, null, send))
    }
}
