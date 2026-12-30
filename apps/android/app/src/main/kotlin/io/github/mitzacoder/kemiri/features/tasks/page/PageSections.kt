package io.github.mitzacoder.kemiri.features.tasks.page

import io.github.mitzacoder.kemiri.features.tasks.*
import io.github.mitzacoder.kemiri.protocol.*
import java.text.NumberFormat
import org.commonmark.node.Heading

/*
 * Which sections the task page shows and in which order, and the fact on each details row, as the web's
 * lib/task-view/page-sections.ts. fixtures/task-page.json pins both.
 */

internal enum class TaskPageStage { NotStarted, UnderWay, Blocked, Finished }

internal enum class TaskPageSection { Request, Work, Apps, Files, Report, NotDone, Next, Details }

internal fun taskPageStage(task: BoardTask, hasParts: Boolean, activeWorkers: Int, hasReport: Boolean = hasWrittenReport(task.report)): TaskPageStage {
    if (isSettled(task.status)) return TaskPageStage.Finished
    if (activeWorkers > 0 || task.state?.liveWorkSince != null) return TaskPageStage.UnderWay
    if (task.status == "review" || task.status == "waiting") return TaskPageStage.Finished
    val blocked = task.status == "blocked" || task.state?.kind == "blocked_by_task" || task.state?.kind == "failed"
    if (blocked && !hasParts && hasReport) return TaskPageStage.Blocked
    if (task.status == "todo" || (blocked && !hasParts)) return if (hasReport) TaskPageStage.UnderWay else TaskPageStage.NotStarted
    return TaskPageStage.UnderWay
}

private fun hasWrittenReport(report: BoardTaskReport): Boolean =
    listOf(ReportSectionKind.Summary, ReportSectionKind.Results, ReportSectionKind.NotDone).any { readReportSection(report, it).hasContent }

/** Only the work moves: first while it runs, last when it ended. */
internal fun taskPageSections(stage: TaskPageStage): List<TaskPageSection> = with(TaskPageSection.entries) {
    when (stage) {
        TaskPageStage.NotStarted -> this
        TaskPageStage.UnderWay -> this - TaskPageSection.Request
        TaskPageStage.Blocked, TaskPageStage.Finished -> this - TaskPageSection.Request - TaskPageSection.Work - TaskPageSection.Details + TaskPageSection.Work + TaskPageSection.Details
    }
}

/** A report with headings of its own needs none from the page. */
internal fun hasOwnHeadings(results: ReportSectionContent): Boolean {
    val sources = when (results) {
        is ReportSectionContent.Mirror -> listOf(results.markdown)
        is ReportSectionContent.Blocks -> {
            if (results.blocks.any { it is ReportBlock.Heading }) return true
            results.blocks.filterIsInstance<ReportBlock.Markdown>().map { it.text }
        }
    }
    return sources.any { source -> generateSequence(reportMarkdownParser.parse(source).firstChild) { it.next }.any { it is Heading } }
}

internal fun reportHeading(results: ReportSectionContent, stage: TaskPageStage): String? = when {
    hasOwnHeadings(results) -> null
    stage == TaskPageStage.Finished -> "Result"
    else -> "So far"
}

private val blockMark = Regex("""^\s*(?:[-+*]|\d+[.)]|#{1,6}|>|\||`{3})\s""")

/** Next as one line under the parts, when it is short enough for that; a longer plan keeps its own section. */
internal fun nextAsOneLine(next: ReportSectionContent): String? {
    val lines = when (next) {
        is ReportSectionContent.Blocks -> next.blocks.filterIsInstance<ReportBlock.NextAction>().map { it.text }
        is ReportSectionContent.Mirror -> next.markdown.split("\n").filter { it.isNotBlank() }
    }
    return lines.singleOrNull()?.takeUnless { blockMark.containsMatchIn(it) }
}

// --- the visible fact on each details row -----------------------------------------------------------------------

private fun number(count: Long) = NumberFormat.getIntegerInstance().format(count)
private fun some(count: Long, one: String) = "${number(count)} ${if (count == 1L) one else "${one}s"}"
private fun String.capitalized() = replaceFirstChar { it.uppercase() }

internal data class ChecksFact(val text: String, val failed: Boolean)

/** A check that covers several cases counts each of them. */
internal fun checksFact(checks: List<BoardReportCheck>): ChecksFact {
    val failed = checks.count { it.result == "failed" }
    val passed = checks.filter { it.result == "passed" }.sumOf { maxOf(1, it.count ?: 1) }
    return ChecksFact(listOfNotNull("$failed failed".takeIf { failed > 0 }, "${number(passed)} passed".takeIf { passed > 0 }).joinToString(", "), failed > 0)
}

internal fun deliveryFact(delivery: BoardTaskTimelineResponseDelivery?, verdict: String?): String {
    val count = delivery?.commits?.size?.toLong() ?: 0
    val landed = delivery?.integration?.landed ?: 0
    val place = when {
        delivery == null -> null
        delivery.deployment == "live" -> "Live"
        delivery.deployment == "pending" -> "Not fully live"
        delivery.deployment == "failed" -> "Deploy failed"
        delivery.integration == null -> some(count, "commit")
        landed == count -> "Merged"
        landed > 0 -> "$landed of $count commits merged"
        else -> "${some(count, "commit")}, not merged"
    }
    val review = verdict?.let { if (it == "approve") "code approved" else "code changes requested" }
    return listOfNotNull(place, review).joinToString(", ").capitalized()
}

internal fun notesFact(counts: BoardFeedbackCounts?, entries: Int): String {
    val waiting = (counts?.open ?: 0) + (counts?.handling ?: 0)
    if (waiting > 0) return "${some(waiting, "note")} waiting for an answer"
    return counts?.addressed?.takeIf { it > 0 }?.let { "$it answered" } ?: some(entries.toLong(), "note")
}

/** The two links that matter most; what the task waits for comes first. */
internal fun linkedTasksFact(groups: List<TaskLinkGroup>): String = listOf("blockedBy", "blocks", "ledTo", "foundWhile", "related", "parent", "subtasks").mapNotNull { kind ->
    val count = groups.find { it.kind == kind }?.items?.size?.takeIf { it > 0 } ?: return@mapNotNull null
    when (kind) {
        "blockedBy" -> "waits for $count"
        "blocks" -> "blocks $count"
        "ledTo" -> "$count found on the way"
        "foundWhile" -> "found during another task"
        "related" -> "$count related"
        "parent" -> "part of a request"
        else -> some(count.toLong(), "part")
    }
}.take(2).joinToString(", ").capitalized()

internal fun activityFact(updatedAt: String, now: Long, messages: Int): String =
    "Last change ${relativeTime(updatedAt, now)}" + if (messages > 0) ", ${some(messages.toLong(), "message")}" else ""

internal fun timeFact(minutes: Long?, workers: Long, started: Boolean): String = listOfNotNull(
    minutes?.takeIf { it > 0 }?.let(::minutesWords), workers.takeIf { it > 0 }?.let { some(it, "worker") },
).joinToString(", ").ifEmpty { if (started) "No time recorded" else "Nothing used yet" }

/** The groups the page still has to show: parts, the request and open blockers may already stand elsewhere on it. */
internal fun linkGroupsNotShownElsewhere(groups: List<TaskLinkGroup>, parts: Boolean, request: Boolean, blockers: Set<String>): List<TaskLinkGroup> = groups
    .map { group -> if (group.kind == "blockedBy") group.copy(items = group.items.filterNot { it.id in blockers }) else group }
    .filterNot { it.items.isEmpty() || (parts && it.kind == "subtasks") || (request && it.kind == "parent") }
