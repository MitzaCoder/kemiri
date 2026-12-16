package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.runtime.mutableStateMapOf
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

/** A successful assistant reply supersedes intermediate errors, including automatic retries. */
internal fun failedReplies(entries: List<EntryRecord>, live: JsonObject?): Map<Long, Resend> {
    val failed = mutableMapOf<Long, Resend>()
    var question: EntryRecord? = null
    var modelError = false
    fun finish() {
        val entry = question ?: return
        if (modelError && entry.resend != null) failed[entry.id] = Resend("resend-entry-${entry.id}", entry.resend)
    }
    for (entry in entries) when (entry.kind) {
        "pi.user", "pi.reset" -> {
            finish()
            question = entry.takeIf { it.resend != null }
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
    val withdrawn = mutableStateMapOf<String, QueuedInput>()
    val sending = mutableStateMapOf<String, Boolean>()
    val accepted = mutableStateMapOf<String, Boolean>()
    fun observe(state: WatchState) {
        if (state.status != WatchStatus.Live || state.view == null) {
            previous = emptyList()
            return
        }
        val queue = state.view.queued.orEmpty()
        for (item in previous) {
            if (queue.any { it.id == item.id } || item.resend == null) continue
            if (state.entries.any { it.submissionId == item.id || item.requestId != null && it.requestId == item.requestId }) continue
            withdrawn["resend-queue-${item.id}"] = item
        }
        previous = queue
        for (id in queue.mapNotNull { it.requestId } + state.entries.mapNotNull { it.requestId }) {
            if (id.startsWith("resend-")) admit(id)
        }
    }
    fun admit(id: String) {
        accepted[id] = true
        withdrawn.remove(id)
    }
}
