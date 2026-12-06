package io.github.mitzacoder.kemiri.features.notifications

import android.content.Context
import io.github.mitzacoder.kemiri.data.wireJson
import io.github.mitzacoder.kemiri.navigation.attentionCount
import io.github.mitzacoder.kemiri.protocol.NotificationPayload
import io.github.mitzacoder.kemiri.protocol.ProjectSummary
import kotlinx.serialization.Serializable

/** The drawer and web badge count project attention, never the number of notifications posted. */
internal fun backendNeedsYouTotal(projects: List<ProjectSummary>, pulls: io.github.mitzacoder.kemiri.protocol.PullRequestCatalogue? = null): Long = io.github.mitzacoder.kemiri.navigation.needsYouLinks(listOf(io.github.mitzacoder.kemiri.navigation.BackendAttentionProjects("", "", projects, pullRequests = pulls))).sumOf { it.action.count }

@Serializable
internal data class NeedsYouCountSnapshot(val count: Long, val serverAt: Long? = null)

internal fun acceptNeedsYouCount(previous: NeedsYouCountSnapshot?, count: Long?, at: Long?): NeedsYouCountSnapshot? {
    if (count == null || count < 0 || at == null || (previous?.serverAt != null && at < previous.serverAt)) return previous
    return NeedsYouCountSnapshot(count, at)
}

internal fun needsYouNotificationTotal(counts: Map<String, NeedsYouCountSnapshot>, configured: Set<String>): Int? {
    val known = counts.filterKeys { it in configured }.values
    if (known.isEmpty()) return null
    return known.fold(0L) { total, snapshot -> (total + snapshot.count.coerceIn(0L, Int.MAX_VALUE.toLong())).coerceAtMost(Int.MAX_VALUE.toLong()) }.toInt()
}

internal fun NotificationAttention.hasNeedsYouNumber() = this == NotificationAttention.NeedsYou || this == NotificationAttention.Problems

/** These cards represent counted board attention. Login, test, disk and other independent notices are not board rows. */
internal fun NotificationPayload.clearedByZeroNeedsYou(backendKey: String, count: Long): Boolean =
    this.backendKey == backendKey && count == 0L && kind in setOf("board_question", "task_review", "task_steps", "pull_review_requested", "worker_failed", "thread_failed", "coordinator_failed")

internal fun needsYouSubtext(original: String?, number: Int?): String? =
    listOfNotNull(number?.takeIf { it > 0 }?.let { "$it need you" }, original?.takeIf { it.isNotBlank() }).joinToString(" · ").ifBlank { null }

/** Last known per-backend counts, kept for a data push received with no activity or sockets running. */
internal class NeedsYouBadgeStore(context: Context) {
    private val preferences = context.getSharedPreferences("needs-you-counts", Context.MODE_PRIVATE)
    fun read(key: String): NeedsYouCountSnapshot? = preferences.getString(key, null)?.let { raw ->
        runCatching { wireJson.decodeFromString(NeedsYouCountSnapshot.serializer(), raw) }.getOrNull()
    }
    fun updateFromPush(payload: NotificationPayload): NeedsYouCountSnapshot? {
        val previous = read(payload.backendKey)
        val next = acceptNeedsYouCount(previous, payload.needsYouTotal, payload.needsYouAt?.let(::notificationTime)?.toEpochMilli())
        if (next != null && next != previous) save(payload.backendKey, next)
        return next
    }
    fun updateFromProjects(key: String, count: Long) {
        val previous = read(key)
        if (previous?.count != count) save(key, NeedsYouCountSnapshot(count, previous?.serverAt))
    }
    fun remove(key: String) { preferences.edit().remove(key).apply() }
    fun total(configured: Set<String>): Int? = needsYouNotificationTotal(configured.mapNotNull { key -> read(key)?.let { key to it } }.toMap(), configured)
    private fun save(key: String, count: NeedsYouCountSnapshot) {
        preferences.edit().putString(key, wireJson.encodeToString(NeedsYouCountSnapshot.serializer(), count)).apply()
    }
}
