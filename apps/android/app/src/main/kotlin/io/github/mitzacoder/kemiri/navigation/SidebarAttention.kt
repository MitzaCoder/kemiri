package io.github.mitzacoder.kemiri.navigation

import io.github.mitzacoder.kemiri.data.BoardView
import io.github.mitzacoder.kemiri.features.coordinators.coordinatorOfThread
import io.github.mitzacoder.kemiri.features.tasks.LaterTarget
import io.github.mitzacoder.kemiri.features.tasks.isWarning
import io.github.mitzacoder.kemiri.features.tasks.laterTarget
import io.github.mitzacoder.kemiri.features.tasks.taskMascotKind
import io.github.mitzacoder.kemiri.protocol.Board
import io.github.mitzacoder.kemiri.protocol.BoardQuestion
import io.github.mitzacoder.kemiri.protocol.ProjectSummary
import io.github.mitzacoder.kemiri.protocol.ThreadSummary
import io.github.mitzacoder.kemiri.ui.components.TaskMascotKind
import kotlin.math.roundToLong
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Same grouping/order as web sidebar-attention.ts. Older backends use activity only. */
enum class AttentionKind { Question, Warning, Coordinator, Worker, Thread, Steps, Review }
data class AttentionAction(val kind: AttentionKind, val count: Long, val label: String, val taskId: String? = null, val threadId: String? = null, val pullRef: String? = null)
data class BackendAttentionProjects(val key: String, val name: String, val projects: List<ProjectSummary>, val pullRequests: io.github.mitzacoder.kemiri.protocol.PullRequestCatalogue? = null)
data class ProjectAttentionLink(val backendKey: String, val backendName: String, val projectId: String, val projectName: String, val action: AttentionAction, val pull: io.github.mitzacoder.kemiri.protocol.PullRequestRow? = null, val account: String? = null)

private fun stepsAction(count: Long, taskId: String?) =
    AttentionAction(AttentionKind.Steps, count, "$count with your steps", taskId)

internal fun attentionGlyph(kind: AttentionKind): String = when (kind) {
    AttentionKind.Question -> "?"
    AttentionKind.Steps -> "☷"
    AttentionKind.Review -> "✓"
    else -> "!"
}

/** The lines are kinds, but the server puts each row of the list in one kind only, so the counts add up to its rows. */
fun projectAttentionActions(project: ProjectSummary): List<AttentionAction> = buildList {
    if (project.archived == true) return@buildList
    val summary = project.attention
    val questions = summary?.questions ?: project.activity?.openQuestions ?: 0
    if (questions > 0) add(AttentionAction(AttentionKind.Question, questions, "$questions to answer", summary?.questionTaskId))
    val warnings = summary?.warnings ?: 0
    if (warnings > 0) add(AttentionAction(AttentionKind.Warning, warnings, "$warnings warning${if (warnings == 1L) "" else "s"}", summary?.warningTaskId))
    if (project.state == "failed") add(AttentionAction(AttentionKind.Coordinator, 1, "Project failed"))
    val coordinators = summary?.failedCoordinators ?: if (project.state != "failed" && project.activity?.coordinator == "failed") 1 else 0
    if (coordinators > 0) add(AttentionAction(AttentionKind.Coordinator, coordinators,
        if (summary?.failedCoordinators == null) "Main chat failed" else if (coordinators == 1L) "Coordinator failed" else "$coordinators coordinators failed",
        threadId = summary?.failedCoordinatorId?.takeUnless { it == "main" }))
    val workers = summary?.failedWorkers ?: 0
    if (workers > 0) add(AttentionAction(AttentionKind.Worker, workers, "$workers failed", summary?.failedWorkerTaskId))
    val threads = summary?.failedThreads ?: 0
    if (threads > 0) add(AttentionAction(AttentionKind.Thread, threads, if (threads == 1L) "Background job failed" else "$threads background jobs failed", threadId = summary?.failedThreadId))
    val steps = summary?.stepsTasks ?: 0
    if (steps > 0) add(stepsAction(steps, summary?.stepsTaskId))
    val reviews = summary?.reviewTasks ?: 0
    if (reviews > 0) add(AttentionAction(AttentionKind.Review, reviews, "$reviews to review", summary?.reviewTaskId))
}

fun attentionCount(project: ProjectSummary): Long = projectAttentionActions(project).sumOf { it.count }
fun needsYouLinks(backends: List<BackendAttentionProjects>): List<ProjectAttentionLink> {
    val links = backends.flatMap { backend ->
    backend.projects.flatMap { project -> projectAttentionActions(project).map { action -> ProjectAttentionLink(backend.key, backend.name, project.id, project.name, action) } }
}.sortedBy { it.action.kind.ordinal }.toMutableList()
    val seen = mutableSetOf<String>()
    for (backend in backends) for (row in backend.pullRequests?.rows.orEmpty()) {
        if ((!row.waiting && !(row.own && row.review == "CHANGES_REQUESTED")) || row.later != null) continue
        val covered = row.taskLinks.orEmpty().firstOrNull { it.covered }
        if (covered != null) {
            val existing = links.indexOfFirst { it.backendKey == backend.key && it.projectId == covered.projectId && it.action.taskId == covered.taskId && it.action.count == 1L && it.action.kind == AttentionKind.Review }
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
fun sidebarStatus(project: ProjectSummary, row: ProjectStatus): SidebarStatus {
    val action = projectAttentionActions(project).firstOrNull()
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
    val action = projectAttentionActions(project).firstOrNull()
    if (action != null) return when (action.kind) {
        AttentionKind.Question -> TaskMascotKind.AnswerNeeded
        AttentionKind.Steps -> TaskMascotKind.StepsNeeded
        AttentionKind.Review -> TaskMascotKind.Review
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

fun projectAttentionTone(project: ProjectSummary): AttentionNumberTone {
    val kinds = projectAttentionActions(project).map { it.kind }
    return when {
        kinds.any { it == AttentionKind.Coordinator || it == AttentionKind.Worker || it == AttentionKind.Thread } -> AttentionNumberTone.Bad
        kinds.isNotEmpty() && kinds.all { it == AttentionKind.Review } -> AttentionNumberTone.Calm
        else -> AttentionNumberTone.Warn
    }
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
        AttentionKind.Question, AttentionKind.Warning, AttentionKind.Steps, AttentionKind.Review -> true
        AttentionKind.Worker -> link.action.taskId != null
        else -> false
    }
}

/** Later choices for the rows a project, coordinator or summary line stands for (web `attentionLaterTargets`). */
internal fun drawerLaterTargets(
    view: BoardView,
    kind: AttentionKind? = null,
    coordinatorId: String? = null,
    threads: List<ThreadSummary> = emptyList(),
): List<LaterTarget> {
    fun kindOf(questions: List<BoardQuestion>) = if (questions.isNotEmpty() && questions.all(::isWarning)) AttentionKind.Warning else AttentionKind.Question
    val loose = view.questions.filter { question ->
        question.taskId == null && question.postponed != true && (kind == null || kind == kindOf(listOf(question))) &&
            (coordinatorId == null || coordinatorOfThread(question.threadId, threads) == coordinatorId)
    }.mapNotNull(view::laterTarget)
    val requests = view.tasks.filter { task ->
        val state = task.state
        task.parent == null && !task.archived && state?.group == "needs_you" && (coordinatorId == null || (task.coordinatorId ?: "main") == coordinatorId) &&
            (kind == null || kind == when (state.kind) {
                "failed" -> AttentionKind.Worker
                "steps_needed" -> AttentionKind.Steps
                "review" -> AttentionKind.Review
                else -> kindOf(view.questions.filter { it.id in state.refs })
            })
    }.mapNotNull(view::laterTarget)
    return (requests + loose).filter { it.record == null }
}
