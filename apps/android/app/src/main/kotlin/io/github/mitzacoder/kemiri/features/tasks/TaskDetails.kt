package io.github.mitzacoder.kemiri.features.tasks

import io.github.mitzacoder.kemiri.protocol.BoardQuestion
import io.github.mitzacoder.kemiri.protocol.BoardQuestionChoice
import io.github.mitzacoder.kemiri.protocol.BoardReportCheck
import io.github.mitzacoder.kemiri.protocol.BoardTask
import io.github.mitzacoder.kemiri.protocol.BoardTaskActivity

// Presentation rules shared with the web's lib/task-details.ts.
internal data class TaskNeedsYou(
    val ownerQuestions: List<BoardQuestion>,
    val questionsForAgent: List<BoardQuestion>,
    val review: Boolean,
    val blocked: Boolean,
    val showSteps: Boolean = false,
    val working: Boolean = false,
) {
    val show: Boolean get() = ownerQuestions.isNotEmpty() || review || blocked || showSteps
}

internal fun taskNeedsYou(task: BoardTask, questions: List<BoardQuestion>, hasBlockers: Boolean, stepsSupported: Boolean, attentionQuestionId: String? = null, steps: ReportSectionContent? = null): TaskNeedsYou {
    val (warnings, ordinary) = questions.filter { it.status == "open" && it.postponed != true && it.taskId == task.id }.partition(::isWarning)
    val (ownerQuestions, questionsForAgent) = (warnings + ordinary).partition { it.waitingOn != "agent" }
    val working = task.state?.liveWorkSince != null
    val later = task.later != null || task.state?.group == "later"
    val stepsEnabled = !later && !working && stepsSupported && !isSettled(task.status)
    val showSteps = stepsEnabled && (steps ?: readReportSection(task.report, ReportSectionKind.Steps)).hasContent
    return TaskNeedsYou(ownerQuestions.sortedBy { it.id != attentionQuestionId }, questionsForAgent, !later && !working && task.status == "review",
        task.state?.group != "later" && task.status == "blocked" && (!task.blockedReason.isNullOrBlank() || hasBlockers), showSteps, working)
}

internal fun taskDetailState(status: String, needsYou: TaskNeedsYou, kind: String? = null): String = when {
    needsYou.working || kind == "working" -> "Working"
    kind == "paused" -> "Paused"
    kind == "clarifying" -> "Clarifying"
    kind == "blocked_by_task" -> "Blocked by another task"
    needsYou.showSteps && kind == "steps_needed" -> "Your steps to do"
    kind == "failed" && status != "blocked" -> "Failed"
    needsYou.ownerQuestions.any { !isWarning(it) } -> "Needs your answer"
    kind == "answer_needed" -> "Needs attention"
    needsYou.showSteps && kind == null && !needsYou.blocked -> "Your steps to do"
    status == "review" -> "Ready for you to check"
    else -> taskStatusWords(status)
}

internal fun taskPageStatusLabel(task: BoardTask, needsYou: TaskNeedsYou, statusDetails: Boolean): String =
    if (statusDetails && task.state != null) taskStateLabel(task) else taskDetailState(task.status, needsYou, task.state?.kind)

/** One word for the bar; the page itself says what the task waits for. */
internal fun shortStatusWords(task: BoardTask): String? = task.state?.takeIf { it.group != "later" }?.let {
    when (it.kind) {
        "waiting_outside" -> "Waiting"
        "blocked_by_task" -> "Blocked"
        else -> null
    }
}

internal fun showTaskNow(task: BoardTask, activity: BoardTaskActivity?): Boolean = (task.status == "in_progress" || task.state?.liveWorkSince != null) &&
    if (activity == null) task.report.now.isNotBlank() else activity.kind in setOf("working", "deploy", "idle", "unknown")

internal data class TaskDetailFields(
    val goal: String? = null,
    val showSummary: Boolean = false,
    val showNotDone: Boolean = false,
    val checks: List<BoardReportCheck> = emptyList(),
)

internal fun taskDetailFields(task: BoardTask, taskFieldsEnabled: Boolean, report: ParsedTaskReport? = null): TaskDetailFields {
    if (!taskFieldsEnabled) return TaskDetailFields()
    return TaskDetailFields(
        goal = task.goal?.trim()?.takeIf { it.isNotEmpty() },
        showSummary = (report?.summary ?: readReportSection(task.report, ReportSectionKind.Summary)).hasContent,
        showNotDone = (report?.notDone ?: readReportSection(task.report, ReportSectionKind.NotDone)).hasContent,
        checks = task.report.checks.orEmpty(),
    )
}

internal fun failedCheckLine(checks: List<BoardReportCheck>): String? {
    val failed = checks.filter { it.result == "failed" }.map { it.name }
    return when (failed.size) {
        0 -> null
        1 -> "One check failed: ${failed.single()}"
        else -> "${failed.size} checks failed: ${failed.joinToString(", ")}"
    }
}

internal sealed interface QuestionAnswers {
    data class Choices(val choices: List<BoardQuestionChoice>) : QuestionAnswers
    data class Options(val options: List<String>) : QuestionAnswers
}

internal fun questionAnswers(question: BoardQuestion, taskFieldsEnabled: Boolean): QuestionAnswers {
    if (isWarning(question)) return QuestionAnswers.Options(emptyList())
    if (taskFieldsEnabled) question.choices?.takeIf { it.isNotEmpty() }?.let { return QuestionAnswers.Choices(it) }
    return QuestionAnswers.Options(question.options)
}

/** The details rows of the task page. */
internal enum class DetailsTopic(val title: String) {
    Request("The request"), Checks("Checks"), Delivery("Code and delivery"), Decided("Decided"),
    Notes("Your notes"), Links("Linked tasks"), Activity("Activity"), Usage("Time and usage");

    /** Not the bare topic: the old page opened the request at first, so its saved choices do not fit rows that all start closed. */
    val storageKey: String get() = "details.${name.lowercase()}"
}

internal fun readDetailsFold(topic: DetailsTopic, saved: Map<String, Boolean>): Boolean = saved[topic.storageKey] == true

internal fun saveDetailsFold(topic: DetailsTopic, open: Boolean, saved: Map<String, Boolean>): Map<String, Boolean> =
    saved + (topic.storageKey to open)

private val markdownBlock = Regex("""\n[ \t]*\n|^(?:\s*(?:[-+*]|\d+[.)])\s|\s*(?:#{1,6}\s|>|```|~~~|\||<)| {4}|\t)""", RegexOption.MULTILINE)
private val acceptanceToken = Regex("""(`+)[^\n]*?\1|\[[^\]\n]*\]\([^\n)]*\)|https?://[^\s]+?(?=;\s|\s|$)|\\.|&(?:#\d+|#x[\da-f]+|[a-z]+);|[;\n]""", RegexOption.IGNORE_CASE)

/** Use a list for flat criteria separated by semicolons or newlines; preserve existing Markdown blocks. */
internal fun acceptanceMarkdown(acceptance: String): String {
    val text = acceptance.trim()
    if (markdownBlock.containsMatchIn(text)) return text
    var start = 0
    val criteria = buildList {
        for (token in acceptanceToken.findAll(text)) {
            if (token.value != ";" && token.value != "\n") continue
            text.substring(start, token.range.first).trim().takeIf { it.isNotEmpty() }?.let(::add)
            start = token.range.last + 1
        }
        text.substring(start).trim().takeIf { it.isNotEmpty() }?.let(::add)
    }
    return if (criteria.size > 1) criteria.joinToString("\n") { "- $it" } else text
}
