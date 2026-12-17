package io.github.mitzacoder.kemiri.features.answers

import io.github.mitzacoder.kemiri.data.AnswersCatalogue
import io.github.mitzacoder.kemiri.data.ConnectionState
import io.github.mitzacoder.kemiri.features.coordinators.CoordinatorTaskScope
import io.github.mitzacoder.kemiri.features.chat.markdownText
import io.github.mitzacoder.kemiri.protocol.AnswersSetReadRequest
import io.github.mitzacoder.kemiri.data.HarnessFeature
import io.github.mitzacoder.kemiri.data.localizedTimeFormatter
import io.github.mitzacoder.kemiri.protocol.Answer
import io.github.mitzacoder.kemiri.protocol.AnswerWork
import io.github.mitzacoder.kemiri.protocol.TaskAnswerQuestion
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

internal enum class AnswersProjectTab { Chat, Tasks, Answers }

internal fun answersProjectTabs(connection: ConnectionState, workerId: String?): List<AnswersProjectTab> =
    if (workerId == null && connection.supports(HarnessFeature.ANSWERS))
        AnswersProjectTab.entries.filter { it != AnswersProjectTab.Tasks || connection.supports("board") }
    else emptyList()

internal sealed interface AnswerListEntry {
    val key: String
    val at: String
    val pinned: Boolean
    val taskId: String?
    val unread: Boolean get() = false
    val working: Boolean get() = false

    data class SavedAnswer(val answer: Answer) : AnswerListEntry {
        override val key get() = answer.id
        override val at get() = answer.at
        override val pinned get() = answer.pinned
        override val taskId get() = answer.taskId ?: answer.related.firstOrNull()
        override val unread get() = answer.working == null && !answer.read
        override val working get() = answer.working != null
    }

    data class TaskQuestion(val question: TaskAnswerQuestion) : AnswerListEntry {
        override val key get() = "task-question:${question.taskId}:${question.feedbackId}"
        override val at get() = question.at
        override val pinned get() = false
        override val taskId get() = question.taskId
        val title get() = question.title ?: question.question.trim().lineSequence().first()
    }
}

internal enum class AnswerGrouping(val label: String) { Inbox("Inbox"), Day("By day"), Task("By task") }

internal data class AnswerGroup(val label: String, val entries: List<AnswerListEntry>, val byDay: Boolean = false)

internal fun groupAnswers(
    answers: List<Answer>, today: LocalDate, zone: ZoneId, taskQuestions: List<TaskAnswerQuestion> = emptyList(),
    grouping: AnswerGrouping = AnswerGrouping.Inbox,
): List<AnswerGroup> {
    val entries = (answers.map { AnswerListEntry.SavedAnswer(it) } + taskQuestions.map { AnswerListEntry.TaskQuestion(it) })
        .sortedWith(compareByDescending<AnswerListEntry> { Instant.parse(it.at) }
            .thenByDescending { (it as? AnswerListEntry.SavedAnswer)?.answer?.id?.removePrefix("A")?.toLongOrNull() })
    val pinned = entries.filter { it.pinned }
    val remaining = entries.filterNot { it.pinned }
    return buildList {
        if (pinned.isNotEmpty()) add(AnswerGroup("Pinned", pinned))
        if (grouping == AnswerGrouping.Task) {
            remaining.filter { it.taskId != null }.groupBy { requireNotNull(it.taskId) }.forEach { (id, rows) -> add(AnswerGroup(id, rows)) }
            remaining.filter { it.taskId == null }.takeIf { it.isNotEmpty() }?.let { add(AnswerGroup("No task", it)) }
        } else {
            if (grouping == AnswerGrouping.Inbox) {
                remaining.filter { it.working }.takeIf { it.isNotEmpty() }?.let { add(AnswerGroup("Working errands", it)) }
                remaining.filter { it.unread }.takeIf { it.isNotEmpty() }?.let { add(AnswerGroup("Unread", it)) }
            }
            remaining.filter { grouping == AnswerGrouping.Day || (!it.working && !it.unread) }
                .groupBy { answerDay(it.at, today, zone) }.forEach { (day, rows) -> add(AnswerGroup(day, rows, byDay = true)) }
        }
    }
}

internal fun scopedAnswers(catalogue: AnswersCatalogue, scope: CoordinatorTaskScope?, taskCoordinators: Map<String, String>, unreadOnly: Boolean): AnswersCatalogue =
    catalogue.copy(answers = catalogue.answers?.filter { (scope == null || scope.includes(it.coordinatorId)) &&
        (!unreadOnly || (it.working == null && !it.read)) }, taskQuestions = catalogue.taskQuestions.filter {
        !unreadOnly && (scope == null || taskCoordinators[it.taskId]?.let(scope::includes) == true || scope.coordinator == null && scope.hidden.isEmpty())
    })

/** Now for a converted answer, From for a copied report. Only the task the answer was turned into gets one. */
internal fun answerTaskPrefix(answer: Answer?, taskId: String): String = when {
    answer?.taskId != taskId -> ""
    answer.filedBy == "harness" && answer.questionEntryId == null && answer.question == answer.title -> "From "
    else -> "Now "
}

/** The asked question, when it says more than the title does. A title taken from the question hides it. */
internal fun answerAskedQuestion(answer: Answer): String? {
    fun words(text: String) = text.trim().replace(Regex("\\s+"), " ")
    val question = answer.question.trim()
    return question.takeIf { it.isNotEmpty() && words(it) != words(answer.title) }
}

internal fun unreadAnswerIds(groups: List<AnswerGroup>): List<String> = groups.flatMap { it.entries }.filter { it.unread }.map { it.key }

/** Undo must use the applied IDs returned by the backend, never the refreshed list. */
internal fun undoReadRequest(projectId: String, appliedIds: List<String>) =
    AnswersSetReadRequest(projectId = projectId, answerIds = appliedIds, read = false)

internal fun answerPreview(reply: String, query: String): String {
    val prose = reply.replace(Regex("(?ms)^\\s*(```|~~~).*?^\\s*\\1[^\\n]*"), "")
        .lineSequence().filterNot { it.trimStart().startsWith("#") || it.trimStart().startsWith("|") }
        .map { markdownText(it) }.filter { it.isNotBlank() }.toList()
    val words = query.split(Regex("\\s+")).filter { it.isNotBlank() }
    val match = if (words.isEmpty()) -1 else prose.indexOfFirst { line -> words.any { line.contains(it, ignoreCase = true) } }
    return prose.drop(match.coerceAtLeast(0)).joinToString(" ")
}

internal fun answerShortDay(at: String, today: LocalDate, zone: ZoneId): String {
    val day = Instant.parse(at).atZone(zone).toLocalDate()
    return if (day == today) "Today" else if (day == today.minusDays(1)) "Yesterday" else day.format(DateTimeFormatter.ofPattern("MMM d"))
}

internal enum class AnswerWorkIndicator { Pulse, Waiting, Problem }

internal data class AnswerWorkStatus(val label: String, val indicator: AnswerWorkIndicator)

internal fun answerWorkStatus(work: AnswerWork, at: String, now: Instant): AnswerWorkStatus {
    val (state, indicator) = when (work.status) {
        "failed" -> "Worker failed" to AnswerWorkIndicator.Problem
        "stopped" -> "Worker stopped" to AnswerWorkIndicator.Problem
        "unavailable" -> "Worker unavailable" to AnswerWorkIndicator.Problem
        "awaiting_reply" -> "Awaiting reply" to AnswerWorkIndicator.Waiting
        else -> "Working" to AnswerWorkIndicator.Pulse
    }
    val elapsed = if (indicator == AnswerWorkIndicator.Pulse) {
        "${maxOf(work.elapsedMinutes ?: 0L, Duration.between(Instant.parse(at), now).toMinutes())} min"
    } else null
    return AnswerWorkStatus(listOfNotNull(state, work.workerId?.takeIf { it.isNotBlank() }, elapsed).joinToString(" · "), indicator)
}

internal fun canCopyToAnswers(supported: Boolean, parent: String?, status: String) =
    supported && parent == null && (status == "done" || status == "dropped")

private fun answerDay(at: String, today: LocalDate, zone: ZoneId): String =
    when (val day = Instant.parse(at).atZone(zone).toLocalDate()) {
        today -> "Today"
        today.minusDays(1) -> "Yesterday"
        else -> day.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM))
    }

internal fun answerTime(at: String, zone: ZoneId): String = localizedTimeFormatter().format(Instant.parse(at).atZone(zone))

internal fun answerWhen(at: String, today: LocalDate, zone: ZoneId): String {
    val day = answerDay(at, today, zone)
    return "${if (day == "Today" || day == "Yesterday") day.lowercase() else day} ${answerTime(at, zone)}"
}

internal fun hasUnreadAnswers(answers: List<Answer>) = answers.any { it.working == null && !it.read }

/** Transcript entry IDs are matched only within the coordinator that wrote the reply. */
internal fun answersByReply(answers: List<Answer>, coordinatorId: String): Map<Long, String> = buildMap {
    for (answer in answers) {
        if (answer.coordinatorId == coordinatorId) answer.entryId?.let { put(it, answer.id) }
        for (exchange in answer.exchanges) {
            if (exchange.coordinatorId == coordinatorId) exchange.entryId?.let { put(it, answer.id) }
        }
    }
}
