package io.github.mitzacoder.kemiri.navigation

import io.github.mitzacoder.kemiri.data.BoardView
import io.github.mitzacoder.kemiri.features.coordinators.coordinatorOfThread
import io.github.mitzacoder.kemiri.features.tasks.LaterTarget
import io.github.mitzacoder.kemiri.features.tasks.laterTarget
import io.github.mitzacoder.kemiri.features.tasks.looseWaiting
import io.github.mitzacoder.kemiri.features.tasks.taskMascotKind
import io.github.mitzacoder.kemiri.protocol.Board
import io.github.mitzacoder.kemiri.protocol.ProjectSummary
import io.github.mitzacoder.kemiri.protocol.ThreadSummary
import io.github.mitzacoder.kemiri.ui.components.TaskMascotKind
import kotlin.math.roundToLong
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Same grouping/order as web sidebar-attention.ts. Older backends use activity only. */
enum class AttentionKind { Question, Warning, Coordinator, Worker, Thread, Steps, Review, Task }
data class AttentionAction(val kind: AttentionKind, val count: Long, val label: String, val taskId: String? = null, val threadId: String? = null, val pullRef: String? = null)
data class BackendAttentionProjects(val key: String, val name: String, val projects: List<ProjectSummary>, val boards: Map<String, Board> = emptyMap(), val pullRequests: io.github.mitzacoder.kemiri.protocol.PullRequestCatalogue? = null)
data class ProjectAttentionLink(val backendKey: String, val backendName: String, val projectId: String, val projectName: String, val action: AttentionAction, val pull: io.github.mitzacoder.kemiri.protocol.PullRequestRow? = null, val account: String? = null)

private fun stepsAction(count: Long, taskId: String?) =
    AttentionAction(AttentionKind.Steps, count, "$count with your steps", taskId)

internal fun attentionGlyph(kind: AttentionKind): String = when (kind) {
    AttentionKind.Question -> "?"
    AttentionKind.Steps -> "☷"
    AttentionKind.Review -> "✓"
    else -> "!"
}

fun projectAttentionActions(project: ProjectSummary, board: Board? = null): List<AttentionAction> = buildList {
    if (project.archived == true) return@buildList
    val summary = project.attention
    val coveredFailedTasks = summary?.failedTaskIds.orEmpty().toSet()
    val derived = board?.tasks?.any { it.state != null } == true
    if (derived) {
        val tasks = board.tasks.filter { !it.archived && it.state?.group == "needs_you" &&
            (it.state.kind != "failed" || (it.state.fromPartId ?: it.id) !in coveredFailedTasks) }
        val (steps, otherTasks) = tasks.partition { it.state?.kind == "steps_needed" }
        if (otherTasks.isNotEmpty()) add(AttentionAction(AttentionKind.Task, otherTasks.size.toLong(), "${otherTasks.size} need you", otherTasks.first().id))
        val loose = looseWaiting(board)
        if (loose.isNotEmpty()) add(AttentionAction(AttentionKind.Question, loose.size.toLong(), "${loose.size} question${if (loose.size == 1) "" else "s"}"))
        if (steps.isNotEmpty()) add(stepsAction(steps.size.toLong(), steps.first().id))
    } else {
        val questions = summary?.questions ?: project.activity?.openQuestions ?: 0
        if (questions > 0) add(AttentionAction(AttentionKind.Question, questions, "$questions question${if (questions == 1L) "" else "s"}", summary?.questionTaskId))
        val warnings = summary?.warnings ?: 0
        if (warnings > 0) add(AttentionAction(AttentionKind.Warning, warnings, "$warnings warning${if (warnings == 1L) "" else "s"}", summary?.warningTaskId))
    }
    if (project.state == "failed") add(AttentionAction(AttentionKind.Coordinator, 1, "Project failed"))
    val coordinators = summary?.failedCoordinators ?: if (project.state != "failed" && project.activity?.coordinator == "failed") 1 else 0
    if (coordinators > 0) add(AttentionAction(AttentionKind.Coordinator, coordinators,
        if (summary?.failedCoordinators == null) "Main chat failed" else if (coordinators == 1L) "Coordinator failed" else "$coordinators coordinators failed",
        threadId = summary?.failedCoordinatorId?.takeUnless { it == "main" }))
    if (derived && summary?.failedCoordinators == null) return@buildList // Older backends do not deduplicate failed task rows.
    val workers = summary?.failedWorkers ?: 0
    if (workers > 0) add(AttentionAction(AttentionKind.Worker, workers, if (workers == 1L) "Worker failed" else "$workers workers failed", summary?.failedWorkerTaskId))
    val threads = summary?.failedThreads ?: 0
    if (threads > 0) add(AttentionAction(AttentionKind.Thread, threads, if (threads == 1L) "Background job failed" else "$threads background jobs failed", threadId = summary?.failedThreadId))
    if (derived) return@buildList
    val steps = summary?.stepsTasks ?: 0
    if (steps > 0) add(stepsAction(steps, summary?.stepsTaskId))
    val reviews = summary?.reviewTasks ?: 0
    if (reviews > 0) add(AttentionAction(AttentionKind.Review, reviews, "$reviews to review", summary?.reviewTaskId))
}

fun attentionCount(project: ProjectSummary, board: Board? = null): Long = projectAttentionActions(project, board).sumOf { it.count }
fun needsYouLinks(backends: List<BackendAttentionProjects>): List<ProjectAttentionLink> {
    val links = backends.flatMap { backend ->
    backend.projects.flatMap { project -> projectAttentionActions(project, backend.boards[project.id]).map { action -> ProjectAttentionLink(backend.key, backend.name, project.id, project.name, action) } }
}.sortedBy { it.action.kind.ordinal }.toMutableList()
    val seen = mutableSetOf<String>()
    for (backend in backends) for (row in backend.pullRequests?.rows.orEmpty()) {
        if ((!row.waiting && !(row.own && row.review == "CHANGES_REQUESTED")) || row.later != null) continue
        val covered = row.taskLinks.orEmpty().firstOrNull { it.covered }
        if (covered != null) {
            val existing = links.indexOfFirst { it.backendKey == backend.key && it.projectId == covered.projectId && it.action.taskId == covered.taskId && it.action.count == 1L && (it.action.kind == AttentionKind.Review || it.action.kind == AttentionKind.Task) }
            if (existing >= 0 && covered.later == null) links[existing] = links[existing].let { it.copy(action = it.action.copy(label = "Review #${row.number} ${row.title} · ${covered.taskId}", pullRef = row.url)) }
            seen.add("${backend.pullRequests?.account}/${row.url}".lowercase()); continue
        }
        val project = backend.projects.firstOrNull { it.id in row.projectIds && it.archived != true } ?: continue
        if (!seen.add("${backend.pullRequests?.account}/${row.url}".lowercase())) continue
        links.add(ProjectAttentionLink(backend.key, backend.name, project.id, project.name, AttentionAction(AttentionKind.Review, 1, "${if (row.waiting) "Review" else "Changes requested on"} #${row.number} ${row.title}" + (row.taskLinks.orEmpty().firstOrNull { it.projectId == project.id }?.let { " · ${it.taskId}" } ?: ""), pullRef = row.url), row, backend.pullRequests?.account))
    }
    val coveredKeys = backends.flatMap { backend -> backend.pullRequests?.rows.orEmpty().filter { row -> row.taskLinks.orEmpty().any { it.covered } }.map { "${backend.pullRequests?.account}/${it.url}".lowercase() } }.toSet()
    return links.filter { it.pull == null || "${it.account}/${it.pull.url}".lowercase() !in coveredKeys }
}

fun pullLaterLinks(backends: List<BackendAttentionProjects>): List<ProjectAttentionLink> {
    val seen = mutableSetOf<String>()
    return backends.flatMap { backend -> backend.pullRequests?.rows.orEmpty().mapNotNull { row ->
        val project = backend.projects.firstOrNull { it.id in row.projectIds && it.archived != true } ?: return@mapNotNull null
        if (row.later == null || row.taskLinks.orEmpty().any { it.covered } || !seen.add("${backend.pullRequests?.account}/${row.url}".lowercase())) return@mapNotNull null
        ProjectAttentionLink(backend.key, backend.name, project.id, project.name, AttentionAction(AttentionKind.Review, 1, "${if (row.waiting) "Review" else "Changes requested on"} #${row.number} ${row.title}", pullRef = row.url), row, backend.pullRequests?.account)
    } }
}

data class SidebarStatus(val label: String, val glyph: String, val urgent: Boolean = false, val working: Boolean = false)
fun sidebarStatus(project: ProjectSummary, row: ProjectStatus, board: Board? = null): SidebarStatus {
    val action = projectAttentionActions(project, board).firstOrNull()
    val running = project.attention?.runningWorkers ?: project.activity?.runningWorkers ?: 0
    val working = project.activity?.coordinator == "working" || running > 0
    if (action != null) return SidebarStatus(action.label, attentionGlyph(action.kind), action.kind != AttentionKind.Review, working)
    if (working) return SidebarStatus(if (running > 0) "Working · $running worker${if (running == 1L) "" else "s"}" else "Working", "◌", working = true)
    val returning = project.attention?.nextReturnAt?.let { try { Instant.parse(it).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("MMM d", Locale.getDefault())) } catch (_: java.time.DateTimeException) { null } }
    if (returning != null) return SidebarStatus("Returns $returning", "◷")
    val waiting = project.attention?.waitingTasks ?: 0
    if (waiting > 0) return SidebarStatus("$waiting waiting", "◷")
    return SidebarStatus(listOfNotNull(row.label, row.detail).joinToString(" · "), "·", row.tone == ProjectStatusTone.Warn || row.tone == ProjectStatusTone.Error)
}

/** Use the same attention precedence as the drawer's text, not a second urgency ordering. */
internal fun projectMascotKind(project: ProjectSummary, board: Board?): TaskMascotKind? {
    if (project.archived == true) return null
    val action = projectAttentionActions(project, board).firstOrNull()
    if (action != null) return when (action.kind) {
        AttentionKind.Question -> TaskMascotKind.AnswerNeeded
        AttentionKind.Steps -> TaskMascotKind.StepsNeeded
        AttentionKind.Review -> TaskMascotKind.Review
        AttentionKind.Task -> {
            // One aggregate action can cover several different states. Show the most urgent picture.
            val kinds = board?.tasks?.filter { it.state?.group == "needs_you" }?.mapNotNull(::taskMascotKind).orEmpty()
            listOf(TaskMascotKind.Failed, TaskMascotKind.AnswerNeeded, TaskMascotKind.StepsNeeded, TaskMascotKind.Review)
                .firstOrNull { it in kinds }
        }
        else -> TaskMascotKind.Failed
    }
    val live = board?.tasks?.mapNotNull(::taskMascotKind).orEmpty()
    if (TaskMascotKind.Working in live) return TaskMascotKind.Working
    if (TaskMascotKind.Clarifying in live) return TaskMascotKind.Clarifying
    return TaskMascotKind.Working.takeIf {
        project.activity?.coordinator == "working" || (project.attention?.runningWorkers ?: project.activity?.runningWorkers ?: 0) > 0
    }
}


/** Which tint a project or coordinator count pill takes: failure red, review-only grey, anything else amber. */
enum class AttentionNumberTone { Warn, Calm, Bad }

fun projectAttentionTone(project: ProjectSummary, board: Board? = null): AttentionNumberTone {
    val actions = projectAttentionActions(project, board)
    if (actions.any { it.kind == AttentionKind.Coordinator || it.kind == AttentionKind.Worker || it.kind == AttentionKind.Thread }) return AttentionNumberTone.Bad
    val aggregate = if (actions.any { it.kind == AttentionKind.Task }) projectMascotKind(project, board) else null
    if (aggregate == TaskMascotKind.Failed) return AttentionNumberTone.Bad
    val reviewOnly = actions.isNotEmpty() && actions.all {
        it.kind == AttentionKind.Review || (it.kind == AttentionKind.Task && aggregate == TaskMascotKind.Review)
    }
    return if (reviewOnly) AttentionNumberTone.Calm else AttentionNumberTone.Warn
}

fun coordinatorAttentionTone(thread: ThreadSummary): AttentionNumberTone {
    val attention = thread.attention
    if (thread.status == "failed" || (attention?.failed ?: 0) > 0) return AttentionNumberTone.Bad
    val asks = (attention?.questions ?: 0) + (attention?.warnings ?: 0) + (attention?.steps ?: 0)
    return if (asks == 0L && (attention?.review ?: 0) > 0) AttentionNumberTone.Calm else AttentionNumberTone.Warn
}

fun projectRunningWorkers(project: ProjectSummary): Long =
    project.attention?.runningWorkers ?: project.activity?.runningWorkers ?: 0

/** A quiet project's compact age where the count sits: now, 4m, 3h, 38d. */
fun compactAgo(iso: String?, now: Long): String {
    val at = iso?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() } ?: return ""
    val seconds = ((now - at) / 1000.0).roundToLong().coerceAtLeast(0)
    if (seconds < 45) return "now"
    val minutes = (seconds / 60.0).roundToLong()
    if (minutes < 60) return "${minutes}m"
    val hours = (minutes / 60.0).roundToLong()
    if (hours < 24) return "${hours}h"
    return "${(hours / 24.0).roundToLong()}d"
}

/** Whether a Needs you summary row can offer Later (same rows as the web's summary control). */
fun attentionCanLater(link: ProjectAttentionLink): Boolean {
    if (link.pull != null) return true
    return when (link.action.kind) {
        AttentionKind.Question, AttentionKind.Warning, AttentionKind.Steps, AttentionKind.Review, AttentionKind.Task -> true
        AttentionKind.Worker -> link.action.taskId != null
        else -> false
    }
}

/** Later choices for a project or coordinator row (web `attentionLaterTargets`). */
internal fun drawerLaterTargets(
    view: BoardView,
    kind: AttentionKind? = null,
    coordinatorId: String? = null,
    threads: List<ThreadSummary> = emptyList(),
): List<LaterTarget> {
    val targets = LinkedHashMap<String, LaterTarget>()
    fun add(target: LaterTarget?) {
        if (target == null || target.record != null) return
        targets.putIfAbsent((if (target.question) "q:" else "t:") + target.id, target)
    }
    if (kind == null || kind == AttentionKind.Question || kind == AttentionKind.Warning) {
        for (question in view.questions) {
            if (question.status != "open" || question.waitingOn == "agent" || question.postponed == true ||
                question.mcpApproval == true || question.outsideModelApproval == true || question.usageDrainIncident != null) continue
            val warning = question.kind == "warning"
            if (kind == AttentionKind.Question && warning) continue
            if (kind == AttentionKind.Warning && !warning) continue
            if (coordinatorId != null && coordinatorOfThread(question.threadId, threads) != coordinatorId) continue
            add(view.laterTarget(question))
        }
        if (kind == AttentionKind.Question || kind == AttentionKind.Warning) return targets.values.toList()
    }
    val need = when (kind) {
        AttentionKind.Worker, AttentionKind.Coordinator, AttentionKind.Thread -> "failed"
        AttentionKind.Steps -> "steps_needed"
        AttentionKind.Review -> "review"
        else -> null
    }
    for (task in view.tasks) {
        val state = task.state ?: continue
        if (task.archived || state.group != "needs_you") continue
        // The loaded board groups tasks with questions under Task, but lists steps separately.
        if (kind == AttentionKind.Task && state.kind == "steps_needed") continue
        if (kind != AttentionKind.Task && state.kind == "answer_needed") continue
        if (need != null && state.kind != need) continue
        if (coordinatorId != null && (task.coordinatorId ?: "main") != coordinatorId) continue
        add(view.laterTarget(task))
    }
    return targets.values.toList()
}
