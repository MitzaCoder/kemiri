package io.github.mitzacoder.kemiri.features.notifications

import io.github.mitzacoder.kemiri.data.BackendConfig
import io.github.mitzacoder.kemiri.data.wireJson
import io.github.mitzacoder.kemiri.features.settings.*
import io.github.mitzacoder.kemiri.navigation.ChatHighlight
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.PanelTab
import io.github.mitzacoder.kemiri.protocol.MAIN_THREAD_ID
import io.github.mitzacoder.kemiri.protocol.NotificationPayload
import java.net.URI
import java.net.URLDecoder
import java.text.Normalizer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerialName

/** The web app's host: its project links open here when the user lets the app handle them. */
const val APP_LINK_HOST = io.github.mitzacoder.kemiri.BuildConfig.APP_LINK_HOST

/** Where a link or a notification tap lands once the backends are known. */
sealed interface AppLink {
    /** Open these in order: a chat, then (for a task, settings) what sits over it, so back returns to the chat. */
    data class Open(val destinations: List<Destination>) : AppLink
    /** The link names a backend this device does not have. */
    data class UnknownBackend(val backend: String) : AppLink
}

/** A link or tap waiting for the backends to load; survives the activity being recreated. */
// These serial names are persisted; a Kotlin namespace rename must not change them.
@Serializable
sealed interface PendingAppLink {
    @Serializable @SerialName("io.github.mitzacoder.aiki.features.notifications.PendingAppLink.Web") data class Web(val uri: String) : PendingAppLink
    @Serializable @SerialName("io.github.mitzacoder.aiki.features.notifications.PendingAppLink.Notification") data class Notification(val payload: String) : PendingAppLink
}

fun PendingAppLink.encode(): String = wireJson.encodeToString(PendingAppLink.serializer(), this)
fun decodePendingAppLink(value: String): PendingAppLink? = runCatching { wireJson.decodeFromString(PendingAppLink.serializer(), value) }.getOrNull()

fun PendingAppLink.resolve(backends: List<BackendConfig>): AppLink? = when (this) {
    is PendingAppLink.Web -> appLinkFromUri(uri, backends)
    is PendingAppLink.Notification -> parseNotificationPayload(payload)?.takeUnless { it.kind == "resolved" }?.let { notificationLink(it, backends) }
}

/** The base of web `backendIdFromName`: lower-case ASCII words joined by "-", at most 32 characters. */
fun backendSlug(name: String): String = Normalizer.normalize(name.lowercase(), Normalizer.Form.NFKD)
    .replace(Regex("[^a-z0-9]+"), "-").trim('-').take(32).ifEmpty { "backend" }

/**
 * The backend a link names. The web's IDs are per-browser slugs of the backend's name when it was added (a second
 * backend with the same name gets "-2"), so this device assigns them the same way in its own order; the published
 * backends' names are their hosts' first labels ("harness-pc" for harness-pc.example.test), which also matches
 * after a rename on either side. A notification names the backend by the key this device registered with, which
 * matches directly.
 */
fun resolveBackend(segment: String, backends: List<BackendConfig>): BackendConfig? {
    backends.firstOrNull { it.key == segment }?.let { return it }
    val taken = mutableSetOf<String>()
    val ids = backends.associateBy { config ->
        val base = backendSlug(config.name)
        var candidate = base
        var suffix = 2
        while (candidate in taken) candidate = "$base-${suffix++}"
        taken += candidate
        candidate
    }
    ids[segment]?.let { return it }
    return backends.filter { hostLabel(it.url) == segment }.singleOrNull()
}

/** The first label of a backend's host, lower case: "harness-pc" for https://harness-pc.example.test. */
private fun hostLabel(url: String): String? = runCatching { URI(url).host }.getOrNull()?.lowercase()?.substringBefore('.')

private fun decode(part: String): String? = runCatching { URLDecoder.decode(part.replace("+", "%2B"), "UTF-8") }.getOrNull()

/** Whether a VIEW intent's URI is a project link of the web app (connect links are handled elsewhere). */
fun isProjectLink(value: String): Boolean = runCatching {
    val uri = URI(value)
    uri.scheme.equals("https", ignoreCase = true) && uri.host.equals(APP_LINK_HOST, ignoreCase = true) && uri.rawUserInfo == null &&
        uri.rawPath.orEmpty().let { it.startsWith("/b/") || it == "/settings" || it.startsWith("/settings/") || it == "/notifications" }
}.getOrDefault(false)

/**
 * A web route as destinations: `/b/<backend>/projects/<id>` with `/settings`, `/threads/<t>`, `/threads/<t>/workers/<w>`
 * or `/workers/<w>`, `?task=<id>` (the task's sheet over that chat), and `#thread-<id>` / `#entry-<n>` (one-shot highlight).
 * Null when the URI is not such a route.
 */
fun appLinkFromUri(value: String, backends: List<BackendConfig>): AppLink? {
    if (!isProjectLink(value)) return null
    val uri = runCatching { URI(value) }.getOrNull() ?: return null
    val parts = uri.rawPath.split('/').filter { it.isNotEmpty() }.map { decode(it) ?: return null }
    if (parts.firstOrNull() == "settings") return generalSettingsLink(parts.drop(1), backends)
    // The web redirects /notifications to /settings/notifications.
    if (parts == listOf("notifications")) return generalSettingsLink(parts, backends)
    if (parts.size < 4 || parts[0] != "b" || parts[2] != "projects" || parts[3].isEmpty()) return null
    val backend = resolveBackend(parts[1], backends) ?: return AppLink.UnknownBackend(parts[1])
    val rest = parts.drop(4)
    var settings = false
    var settingsSection: ProjectSection? = null
    var unavailableSection: String? = null
    var threadId: String? = null
    var workerId: String? = null
    when {
        rest.isEmpty() -> Unit
        rest == listOf("settings") -> settings = true
        rest.size == 2 && rest[0] == "settings" -> { settings = true; settingsSection = projectSectionFor(rest[1]); if (settingsSection == null) unavailableSection = rest[1] }
        rest.size == 2 && rest[0] == "workers" -> workerId = rest[1]
        rest.size == 2 && rest[0] == "threads" -> threadId = rest[1]
        rest.size == 4 && rest[0] == "threads" && rest[2] == "workers" -> { threadId = rest[1]; workerId = rest[3] }
        else -> return null
    }
    val chat = Destination.Chat(backend.key, parts[3], threadId?.takeUnless { it == MAIN_THREAD_ID }, workerId)
    val query = uri.rawQuery.orEmpty().split('&').mapNotNull { pair ->
        val key = decode(pair.substringBefore('=')) ?: return@mapNotNull null
        val text = decode(pair.substringAfter('=', "")) ?: return@mapNotNull null
        key to text
    }.toMap()
    val fileQuery = uri.rawQuery.orEmpty().split('&').mapNotNull { pair ->
        val key = runCatching { URLDecoder.decode(pair.substringBefore('='), "UTF-8") }.getOrNull() ?: return@mapNotNull null
        val text = runCatching { URLDecoder.decode(pair.substringAfter('=', ""), "UTF-8") }.getOrNull() ?: return@mapNotNull null
        key to text
    }.asReversed().toMap()
    val task = query["task"]?.takeIf { it.isNotBlank() }
    val fragment = uri.rawFragment?.let(::decode).orEmpty()
    val highlight = when {
        fragment.startsWith("thread-") && fragment.length > 7 -> ChatHighlight.Thread(fragment.removePrefix("thread-"))
        fragment.startsWith("peer-") && fragment.length > 5 -> ChatHighlight.PeerMessage(fragment.removePrefix("peer-"))
        fragment.startsWith("entry-") -> fragment.removePrefix("entry-").toLongOrNull()?.let { ChatHighlight.Entry(it) }
        else -> null
    }
    // A project link can name the old storage section or use the web’s advanced#storage anchor.
    val section = rest.getOrNull(1)
    val advancedGroup = advancedGroupFor(if (section == "advanced") fragment else section)
    val scheduleId = fragment.removePrefix("schedule-").takeIf { fragment.startsWith("schedule-") && fragment.length > 9 }
    val files = if (!settings) io.github.mitzacoder.kemiri.features.files.filesFromQuery(chat, fileQuery, task) else null
    val diff = if (!settings) io.github.mitzacoder.kemiri.features.files.diffFromQuery(chat, fileQuery) else null
    return AppLink.Open(when {
        diff != null -> listOf(chat, diff)
        files != null -> listOf(chat, files)
        settings -> listOf(chat, Destination.ProjectSettings(chat, settingsSection ?: ProjectSection.Schedules.takeIf { scheduleId != null }, scheduleId, unavailableSection, advancedGroup))
        task != null && workerId == null -> listOf(chat, Destination.Task(chat, task))
        highlight != null -> listOf(chat.copy(highlight = highlight))
        else -> listOf(chat)
    })
}

/**
 * The web's General settings URLs after `/settings`: nothing is the list, then `appearance | notifications | archived |
 * backends`, and `backends/<id>` with `/accounts`. An unknown section opens an explanation; a backend this device does not have is
 * [AppLink.UnknownBackend].
 */
fun generalSettingsLink(parts: List<String>, backends: List<BackendConfig>): AppLink {
    val section = generalSectionFor(parts.firstOrNull())
    val backendSegment = parts.getOrNull(1)
    if (section == GeneralSection.Backends && backendSegment != null) {
        val backend = resolveBackend(backendSegment, backends) ?: return AppLink.UnknownBackend(backendSegment)
        val segment = parts.getOrNull(2)
        val computerSection = computerSectionFor(segment)
        return AppLink.Open(listOf(Destination.Settings(computerPage(backend.key, computerSection, segment?.takeIf { computerSection == null }))))
    }
    return AppLink.Open(listOf(Destination.Settings(GeneralPage(section, unavailableSection = parts.firstOrNull()?.takeIf { section == null }))))
}

/**
 * Where a notification opens (client `notificationUrl`): the task's sheet over its coordinator, a worker's transcript, main with a
 * background job's card highlighted, a specific question, a scheduled run, or the named computer’s settings or Usage.
 */
fun notificationLink(payload: NotificationPayload, backends: List<BackendConfig>): AppLink {
    val backend = resolveBackend(payload.backendKey, backends) ?: return AppLink.UnknownBackend(payload.backendKey)
    val projectId = payload.projectId
    when {
        payload.kind in NotificationAttention.SubscriptionLimits.legacyKinds ->
            return AppLink.Open(listOf(Destination.ComputerUsage(backend.key)))
        payload.kind == "login_prompt" -> return settingsAlert(backend, ComputerSection.Accounts, "Sign-in needs an answer. Check the provider prompt.")
        payload.kind == "disk_low" -> return settingsAlert(backend, ComputerSection.Storage, "Low disk space. Review what takes up space before freeing any.")
        payload.kind == "maintenance_failed" -> return settingsAlert(backend, ComputerSection.You, "Memory cleanup failed. Check Automatic memory cleanup.")
        payload.kind == "compaction_failed" -> return settingsAlert(backend, ComputerSection.Advanced, "Conversation summary failed. Check the summary settings.")
        projectId == null && payload.kind == "deploy_problem" -> return settingsAlert(backend, ComputerSection.Overview, "Deployment problem. Check the latest release status.")
        projectId == null -> return AppLink.Open(listOf(Destination.Home))
    }
    val main = Destination.Chat(backend.key, projectId)
    val thread = payload.threadId?.takeUnless { it == MAIN_THREAD_ID }
    // Older steps and deploy events put the coordinator in threadId. On reviews that
    // field may name a job instead, so let the board resolve a missing coordinator.
    val origin = payload.coordinatorId ?: payload.threadId?.takeIf {
        payload.kind in setOf("task_steps", "deploy_problem", "reply")
    }
    val coordinator = origin?.let { id ->
        main.copy(threadId = id.takeUnless { it == MAIN_THREAD_ID }, highlight = payload.entryId?.let { ChatHighlight.Entry(it) })
    }
    val questionId = notificationQuestionId(payload)
    val parent = coordinator ?: main
    val questionChat = coordinator ?: main.copy(threadId = thread)
    return AppLink.Open(when {
        payload.kind == "pull_review_requested" && payload.pullRef != null -> listOf(main, Destination.Panel(main, PanelTab.PullRequests, pullRef = payload.pullRef))
        payload.kind == "later_back" -> listOf(main, Destination.Panel(main, PanelTab.Board))
        payload.kind == "reply" && !payload.answerId.isNullOrBlank() ->
            listOf(parent, Destination.Answers(parent, payload.answerId, resolveNotificationOwner = origin == null))
        payload.taskId != null && (questionId != null || payload.entryId == null || coordinator == null) ->
            listOf(parent, Destination.Task(parent, payload.taskId, attentionQuestionId = questionId, resolveNotificationOwner = origin == null))
        questionId != null -> listOf(questionChat.copy(highlight = ChatHighlight.Question(questionId, System.currentTimeMillis())))
        payload.scheduleId != null && payload.workerId == null && thread == null && payload.taskId == null ->
            listOf(main, Destination.ProjectSettings(main, ProjectSection.Schedules, payload.scheduleId))
        payload.workerId != null && payload.taskId == null -> listOf(main.copy(threadId = thread, workerId = payload.workerId))
        coordinator != null -> listOf(coordinator)
        // A thread's news opens main, where its card is: the user talks to Main chat, not to the thread.
        thread != null -> listOf(main.copy(highlight = ChatHighlight.Thread(thread)))
        else -> listOf(main)
    })
}

private fun settingsAlert(backend: BackendConfig, section: ComputerSection, reason: String) =
    AppLink.Open(listOf(Destination.Settings(computerPage(backend.key, section).copy(alertReason = reason))))

/** A push payload, or null when it is not one this app can draw (client `parseNotificationPayload`). */
fun parseNotificationPayload(raw: String?): NotificationPayload? {
    if (raw == null) return null
    val payload = runCatching { wireJson.decodeFromString(NotificationPayload.serializer(), raw) }.getOrNull() ?: return null
    if (payload.kind == "resolved") return payload.takeIf { it.backendKey.isNotBlank() && validResolvedTargets(it) != null }
    if (payload.kind != "test" && payload.kind !in NOTIFICATION_KINDS) return null
    if (payload.title.isEmpty() || payload.backendKey.isEmpty() || payload.tag.isEmpty()) return null
    return payload
}
