package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import io.github.mitzacoder.kemiri.data.WatchState
import io.github.mitzacoder.kemiri.data.WatchStatus
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.serialization.json.*

// Both clients derive the same admission key. An ambiguous response or a tap on another
// device can only recover this submission. A new failure has its own entry/queue ID.
internal data class Resend(val id: String, val input: ResendInput) {
    fun request(projectId: String, threadId: String?) = ConversationSubmitRequest(
        projectId = projectId, threadId = threadId, requestId = id,
        content = JsonPrimitive(input.text), fileIds = input.fileIds, imageIds = input.imageIds,
        taskId = input.taskId, codeAnchors = input.codeAnchors, whenBusy = "steer", keepDraft = true,
    )
}

// Follow admission IDs, never message text. Older transcripts contain a whole pi.user for each attempt.
internal class ResendHistory(entries: List<EntryRecord>) {
    val original = mutableMapOf<Long, EntryRecord>()
    val latest = mutableMapOf<Long, EntryRecord>()
    init {
        val questions = mutableMapOf<Long, EntryRecord>()
        for (entry in entries) {
            if (entry.kind != "kemiri.owner-resend" && (entry.kind != "pi.user" || entry.resend == null)) continue
            val target = entry.requestId?.takeIf { it.startsWith("resend-entry-") }?.removePrefix("resend-entry-")?.toLongOrNull()
            val source = questions[target] ?: questions[(entry.data.obj()?.get("source") as? JsonPrimitive)?.longOrNull]
            questions[entry.id] = source ?: entry
            if (source != null) {
                original[entry.id] = source
                latest[source.id] = entry
            }
        }
    }
    fun resentAt(id: Long): Long? = latest[id]?.let { attempt ->
        ((attempt.data.obj()?.get("at") ?: attempt.model?.firstOrNull().obj()?.get("timestamp")) as? JsonPrimitive)?.longOrNull
    }
}

/** A successful assistant reply supersedes intermediate errors, including automatic retries. */
internal fun failedReplies(entries: List<EntryRecord>, live: JsonObject?): Map<Long, Resend> {
    val failed = mutableMapOf<Long, Resend>()
    val history = ResendHistory(entries)
    var question: EntryRecord? = null
    var modelError = false
    fun finish() {
        val entry = question ?: return
        val source = history.original[entry.id] ?: entry
        val latest = history.latest[source.id]
        if (latest != null && latest.id != entry.id) return
        if (modelError && source.resend != null) failed[source.id] = Resend("resend-entry-${entry.id}", source.resend)
    }
    for (entry in entries) when (entry.kind) {
        "pi.user", "kemiri.owner-resend", "pi.reset" -> {
            finish()
            question = entry
            modelError = false
        }
        "pi.assistant" -> entry.model?.lastAssistant()?.let { modelError = it.s("stopReason") == "error" }
    }
    val reason = live?.get("runFailure").obj()?.s("reason")
    if (reason in setOf("model_error", "network_error")) modelError = true
    if (live?.get("run") == null && reason != "aborted") finish()
    return failed
}

private fun List<JsonElement>.lastAssistant() = lastOrNull { it.obj()?.s("role") == "assistant" }.obj()

/** Compare consecutive live views only: a fresh watch cannot identify placements during disconnection. */
internal class ChatResends {
    private var previous = emptyList<QueuedInput>()
    private var seen = 0L
    // A placed entry may have only its submission tag. Remember the identity shown while waiting.
    private val inputKeys = mutableMapOf<Long, String>()
    fun entryKey(entry: EntryRecord) = inputKeys[entry.submissionId] ?: messageKey(entry.requestId, entry.submissionId)
    val local = mutableStateMapOf<String, LocalSend>()
    val lastAttempt = mutableStateOf<LocalSend?>(null)
    val withdrawing = mutableStateMapOf<Long, Boolean>()
    val dismissed = mutableStateMapOf<Long, Boolean>()
    val withdrawn = mutableStateMapOf<String, QueuedInput>()
    val sending = mutableStateMapOf<String, Boolean>()
    val accepted = mutableStateMapOf<String, Boolean>()
    fun observe(state: WatchState) {
        if (state.status != WatchStatus.Live || state.view == null) {
            previous = emptyList()
            return
        }
        val queue = typedQueue(state.view.queued)
        if (previous.isNotEmpty()) for (item in withdrawnInputs(previous, queue, state.entries, seen)) {
            val retry = "resend-queue-${item.id}"
            if (item.id !in dismissed && retry !in accepted) withdrawn[retry] = item
        }
        for (input in queue) {
            val request = input.requestId ?: local.values.find { it.submissionId == input.id }?.admission?.requestId
            inputKeys[input.id] = checkNotNull(messageKey(request, input.id))
        }
        previous = queue
        seen = state.entries.lastOrNull()?.id ?: 0L
        for ((request, send) in local.toMap()) {
            val listed = queue.find { it.requestId == request || it.id == send.submissionId }
            if (listed != null) local[request] = send.copy(submissionId = listed.id, listed = true)
            else if (state.entries.any { it.requestId == request || send.submissionId != null && it.submissionId == send.submissionId } ||
                send.listed && withdrawn.values.none { it.id == send.submissionId }) local.remove(request)
        }
        for (id in queue.mapNotNull { it.requestId } + state.entries.mapNotNull { it.requestId }) {
            if (id.startsWith("resend-")) admit(id)
        }
    }
    fun admit(id: String) {
        accepted[id] = true
        withdrawn[id]?.let { forget(it) }
    }
    fun forget(item: QueuedInput) {
        dismissed[item.id] = true
        withdrawn.remove("resend-queue-${item.id}")
        local.toMap().forEach { (key, send) -> if (send.submissionId == item.id || key == item.requestId) local.remove(key) }
    }
}
