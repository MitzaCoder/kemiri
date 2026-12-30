package io.github.mitzacoder.kemiri.data

import io.github.mitzacoder.kemiri.protocol.*

/**
 * Requests that only some backends answer, by the feature their hello lists (`packages/client` and the web app check
 * the same names). Each helper throws `unsupported_feature` before sending to a backend without it, so screens check
 * [ConnectionState.supports] to hide what the backend cannot do and never see that error in normal use.
 */
object HarnessFeature {
    const val COORDINATOR_OVERVIEW = "coordinator-overview"
    const val ATTENTION_LATER = "attention-later"
    const val REQUEST_ATTENTION = "request-attention"
    const val REQUEST_DIGEST = "request-digest"
    const val APPS = "apps"
    const val ANSWERS = "answers"
    const val ANSWERS_BULK_READ = "answers-bulk-read"
    const val ANSWERS_WORK_AND_TASKS = "answers-work-and-tasks"
    const val PROJECT_REPOSITORY = "project-repository"
    const val MEMORY_MAINTENANCE_ENABLED = "memory-maintenance-enabled"
    const val OUTSIDE_MODEL_LIMIT = "outside-model-limit"
    const val CHAT_WORK = "chat-work"
    const val CHAT_PAGES = "chat-pages"
    const val WORKER_PICKER_PROJECT_DEFAULT = "worker-picker-project-default"
    const val STORAGE = "storage"
    const val STORAGE_CLEANUP = "storage-cleanup"
    const val STORAGE_SUMMARY = "storage-summary"
    const val TASK_DELIVERY = "task-delivery"
    const val BOARD_DELTA = "board-delta"
    const val TASK_STATUS_DETAILS = "task-status-details"
    const val TASK_LIVE = "task-live"
    const val TASK_LIVE_WATCHER = "task-live-watcher"
    const val TASK_FIELDS = "task-fields"
    const val TASK_STEPS = "task-steps"
    const val TASK_USAGE = "task-usage"
    const val SUBSCRIPTION_VALUE = "subscription-value"
    const val USAGE_PAUSE = "usage-pause"
    const val TASK_REPORTS = "task-reports"
    const val TASK_LINKS = "task-links"
    const val TASK_TIMELINE_GROUPS = "task-timeline-groups"
    const val CACHE_STATS = "cache-stats"
    const val RECORDED_USAGE = "recorded-usage"
    const val CACHE_HEALTH = "cache-health"
    const val REF_STATUS = "ref-status"
    const val BOARD_MOVES = "board-moves"
    const val REF_DETAILS = "ref-details"
    const val TERMINAL = "terminal"
}

fun HarnessClient.supports(feature: String): Boolean = state.value.supports(feature)

private fun HarnessClient.requireFeature(feature: String) {
    if (!supports(feature)) throw ClientException("unsupported_feature", "This backend does not support $feature")
}

/**
 * The live state of a project's refs (pull requests, issues, Jira tickets) the backend can read; the rest are left out.
 * Asks once for each distinct ref, at most [MAX_REF_STATUS_REFS]. The backend caches, so asking every few minutes is
 * fine. Needs `ref-status`.
 */
suspend fun HarnessClient.readRefStatus(projectId: String, refs: Collection<String>): List<RefStatus> {
    requireFeature(HarnessFeature.REF_STATUS)
    val distinct = refs.distinct().take(MAX_REF_STATUS_REFS)
    if (distinct.isEmpty()) return emptyList()
    return request(RefsStatusRequest(projectId = projectId, refs = distinct)).statuses
}

/** What a ref's card shows; null when the backend cannot read it. The backend caches briefly. Needs `ref-details`. */
suspend fun HarnessClient.readRefDetails(projectId: String, ref: String): RefDetails? {
    requireFeature(HarnessFeature.REF_DETAILS)
    return request(RefsDetailsRequest(projectId = projectId, ref = ref)).details
}

/**
 * What the backend's model requests cost over the last [days] (server default 30) and how much re-billed a prompt the
 * provider should still have cached. [utcOffsetMinutes] buckets the days in the device's zone. Needs `cache-stats`.
 */
suspend fun HarnessClient.readCacheStats(days: Long? = null, projectId: String? = null, utcOffsetMinutes: Long? = null): CacheStats {
    requireFeature(HarnessFeature.CACHE_STATS)
    return request(CacheStatsRequest(days = days, projectId = projectId, utcOffsetMinutes = utcOffsetMinutes)).stats
}

/** What a project's worker and thread workspaces take on disk, largest first, measured a few minutes ago at most. Needs `storage`. */
suspend fun HarnessClient.readProjectStorage(projectId: String): ProjectsStorageResponse {
    requireFeature(HarnessFeature.STORAGE)
    return request(ProjectsStorageRequest(projectId = projectId))
}

/**
 * Removes finished workspaces: [itemIds], or every removable one when null. The server refuses running ones and says why
 * in `refused`; the project checkout itself is never touched. Needs `storage`.
 */
suspend fun HarnessClient.cleanProjectStorage(projectId: String, itemIds: List<String>? = null): ProjectsStorageCleanResponse {
    requireFeature(HarnessFeature.STORAGE)
    return request(ProjectsStorageCleanRequest(projectId = projectId, itemIds = itemIds))
}

/** A task's snapshots, oldest first: one per milestone a report write named and one per status change. Needs `task-reports`. */
suspend fun HarnessClient.readTaskHistory(projectId: String, taskId: String): List<BoardTaskSnapshot> {
    requireFeature(HarnessFeature.TASK_REPORTS)
    return request(BoardTaskHistoryRequest(projectId = projectId, taskId = taskId)).snapshots
}

/** Task feedback and timeline share one read. Needs task-links. */
internal fun taskTimelineRequest(projectId: String, taskId: String, kinds: List<String>?, grouped: Boolean, delivery: Boolean) =
    BoardTaskTimelineRequest(projectId = projectId, taskId = taskId, kinds = kinds,
        grouped = true.takeIf { grouped }, delivery = true.takeIf { delivery })

suspend fun HarnessClient.readTaskTimeline(projectId: String, taskId: String, kinds: List<String>? = null, grouped: Boolean = false, delivery: Boolean = false): BoardTaskTimelineResponse {
    requireFeature(HarnessFeature.TASK_LINKS)
    return request(taskTimelineRequest(projectId, taskId, kinds,
        grouped = grouped && supports(HarnessFeature.TASK_TIMELINE_GROUPS),
        delivery = delivery && supports(HarnessFeature.TASK_DELIVERY)))
}
suspend fun HarnessClient.setFeedbackState(projectId: String, taskId: String, feedbackId: String, state: String): BoardFeedback {
    requireFeature(HarnessFeature.TASK_LINKS)
    return request(BoardFeedbackSetRequest(projectId = projectId, taskId = taskId, feedbackId = feedbackId, state = state)).feedback
}

/**
 * Creates a task (no [taskId]) or changes one read at [expectedRevision]; `board_conflict` when the row moved on. A
 * [note] (why the user moved it) reaches the coordinator with the change and needs `board-moves`: check it first, and
 * without it send the reason as a `[task T1] ...` message the way the web app does. The answer is the task as stored.
 */
suspend fun HarnessClient.saveBoardTask(
    projectId: String,
    task: BoardTaskInput,
    taskId: String? = null,
    expectedRevision: Long? = null,
    note: String? = null,
    openParts: String? = null,
    coordinator: String? = null,
): BoardTask {
    if (note != null) requireFeature(HarnessFeature.BOARD_MOVES)
    if (coordinator != null) requireFeature("task-coordinator")
    val request = BoardTaskSaveRequest(projectId = projectId, taskId = taskId, expectedRevision = expectedRevision, task = task, note = note,
        openParts = openParts, ownerThreadId = coordinator?.takeUnless { it == MAIN_THREAD_ID })
    return request(request, explicitNulls = if (coordinator == MAIN_THREAD_ID) setOf("ownerThreadId") else emptySet()).task
}

/**
 * One project setting to change, as `projects.configure` takes it. The prompt cache and link settings exist only on
 * backends whose [ProjectSummary] has `longPromptCache` / `links`; offer them only then, as the web app does.
 */
sealed interface ProjectSetting {
    /** "coordinators", "all" or "off"; null restores the server's default. */
    data class LongPromptCache(val value: String?) : ProjectSetting
    data class OutsideModelRunLimit(val value: Long?) : ProjectSetting
    data class KeepPromptCacheWarm(val value: Boolean?) : ProjectSetting
    data class PromptCacheWarmHours(val value: Long?) : ProjectSetting
    /** "off", "screenshots" or "screenshots-and-videos" (Show UI changes); null restores the server's default. */
    data class UiProof(val value: String?) : ProjectSetting
    /** Where bare ticket keys and PR numbers point; null lets the server fill them in again. */
    data class Links(val value: ProjectLinks?) : ProjectSetting
}

suspend fun HarnessClient.configureProject(projectId: String, setting: ProjectSetting): ProjectSummary {
    if (setting is ProjectSetting.OutsideModelRunLimit) requireFeature(HarnessFeature.OUTSIDE_MODEL_LIMIT)
    val (request, cleared) = when (setting) {
        is ProjectSetting.LongPromptCache -> ProjectsConfigureRequest(projectId = projectId, longPromptCache = setting.value) to "longPromptCache".takeIf { setting.value == null }
        is ProjectSetting.OutsideModelRunLimit -> ProjectsConfigureRequest(projectId = projectId, outsideModelRunLimit = setting.value) to "outsideModelRunLimit".takeIf { setting.value == null }
        is ProjectSetting.KeepPromptCacheWarm -> ProjectsConfigureRequest(projectId = projectId, keepPromptCacheWarm = setting.value) to "keepPromptCacheWarm".takeIf { setting.value == null }
        is ProjectSetting.PromptCacheWarmHours -> ProjectsConfigureRequest(projectId = projectId, promptCacheWarmHours = setting.value) to "promptCacheWarmHours".takeIf { setting.value == null }
        is ProjectSetting.UiProof -> ProjectsConfigureRequest(projectId = projectId, uiProof = setting.value) to "uiProof".takeIf { setting.value == null }
        is ProjectSetting.Links -> ProjectsConfigureRequest(projectId = projectId, links = setting.value) to "links".takeIf { setting.value == null }
    }
    return request(request, explicitNulls = setOfNotNull(cleared)).project
}

/** Mark a watcher line wrong without changing the task's report. The board push supplies the stored mark. */
suspend fun HarnessClient.markLiveLineWrong(projectId: String, taskId: String, lineId: String) {
    requireFeature(HarnessFeature.TASK_LIVE)
    requireFeature(HarnessFeature.TASK_LIVE_WATCHER)
    request(BoardLiveMarkWrongRequest(projectId = projectId, taskId = taskId, lineId = lineId))
}
