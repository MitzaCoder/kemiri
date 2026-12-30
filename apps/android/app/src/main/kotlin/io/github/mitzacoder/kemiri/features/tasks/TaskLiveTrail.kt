package io.github.mitzacoder.kemiri.features.tasks

import io.github.mitzacoder.kemiri.protocol.BoardLiveLine
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// The rules mirror the web's lib/task-live.ts. Keep the two in step.

/** The divider reads "↑ New since you looked" (the arrow is decoration); TalkBack says where the new lines are. */
internal const val LIVE_DIVIDER_LABEL = "↑ New since you looked"
internal const val LIVE_DIVIDER_DESCRIPTION = "New since you looked: lines above"

/** The kinds a task shows. The automatic lines of the task watcher stay out, and so do kinds this app does not know. */
internal fun visibleLiveLines(lines: List<BoardLiveLine>): List<BoardLiveLine> =
    lines.filter { it.kind == "phase" || it.kind == "result" || it.kind == "fact" }

/** What one worker reported itself, oldest first. */
internal fun reportedLiveLines(lines: List<BoardLiveLine>, conversationId: Long): List<BoardLiveLine> =
    visibleLiveLines(lines).filter { it.kind != "phase" && it.actor.conversationId == conversationId }

/** A line the reader reached: the checkpoint kept per device, backend, project, task and worker. */
internal data class LiveCheckpoint(val id: String, val at: String)

internal fun liveSeenKey(backendKey: String, projectId: String, taskId: String, conversationId: Long): String =
    JsonArray(listOf(JsonPrimitive(backendKey), JsonPrimitive(projectId), JsonPrimitive(taskId), JsonPrimitive(conversationId))).toString()

/** Where a device keeps its checkpoints; SharedPreferences in the app. */
internal interface LiveSeenStore {
    fun read(key: String): String?
    fun write(key: String, value: String)
}

internal data class LiveVisitState(val unseenIds: Set<String>, val arrived: Set<String>)

/**
 * One visible visit to a worker's results. The checkpoint moves to the newest line as lines are shown, but the divider keeps
 * the position the visit started at, so it stays put while the lines above it arrive. Make a new visit when they
 * are shown again.
 */
internal class LiveTrailVisit(private val store: LiveSeenStore, private val key: String) {
    private var checkpoint: LiveCheckpoint? = readCheckpoint()
    private var previous: Set<String>? = null
    private var previousNewest: String? = null

    private fun readCheckpoint(): LiveCheckpoint? = runCatching {
        val saved = Json.parseToJsonElement(store.read(key) ?: return null).jsonObject
        val id = saved["id"]?.jsonPrimitive?.contentOrNull
        val at = saved["at"]?.jsonPrimitive?.contentOrNull
        if (id != null && at != null) LiveCheckpoint(id, at) else null
    }.getOrNull()

    /** [chronological] holds only the lines the block shows, oldest first. */
    fun update(chronological: List<BoardLiveLine>): LiveVisitState {
        val newest = chronological.lastOrNull()
        val before = previous
        val arrived = if (before == null) emptySet() else chronological.filter { it.id !in before }.mapTo(linkedSetOf()) { it.id }
        if (newest != null && newest.id != previousNewest) {
            runCatching { store.write(key, JsonObject(mapOf("id" to JsonPrimitive(newest.id), "at" to JsonPrimitive(newest.at))).toString()) }
        }
        if (before == null && checkpoint == null) checkpoint = newest?.let { LiveCheckpoint(it.id, it.at) }
        previous = chronological.mapTo(hashSetOf()) { it.id }
        previousNewest = newest?.id
        val saved = checkpoint
        val seenIndex = if (saved == null) -1 else chronological.indexOfLast { it.id == saved.id }
        // If the checkpoint was evicted or its source ended, older lines of a different run can still be retained.
        val unseen = if (seenIndex >= 0) chronological.drop(seenIndex + 1) else chronological.filter { saved == null || it.at > saved.at }
        return LiveVisitState(unseen.mapTo(hashSetOf()) { it.id }, arrived)
    }
}
