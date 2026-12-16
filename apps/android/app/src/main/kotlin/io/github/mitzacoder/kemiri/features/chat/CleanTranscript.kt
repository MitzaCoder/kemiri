package io.github.mitzacoder.kemiri.features.chat

import io.github.mitzacoder.kemiri.protocol.ThreadsMessagesResponseMessagesItem
import java.time.Instant

internal sealed interface CleanRow {
    data class Original(val row: ChatRow) : CleanRow
    data class Reply(val rows: List<ChatRow>, val before: List<ChatRow>) : CleanRow
    data class Work(val rows: List<ChatRow>) : CleanRow
    data class Working(val steps: Int) : CleanRow
}

internal enum class ActivityKind { Check, Board, Incoming, Report }
internal data class ActivityEvent(val row: ChatRow, val kind: ActivityKind, val time: Long?)
internal class ActivityGroup(var newest: String) {
    val rows = mutableListOf<ChatRow>()
    var checks = 0
}
internal class ActivityFold(var headline: ActivityEvent) : CleanRow {
    val groups = mutableListOf<ActivityGroup>()
    var more = 0
    var start: Long? = null
    var end: Long? = null
    val key get() = "fold:${groups.last().newest}"

    fun add(event: ActivityEvent) {
        if (groups.isNotEmpty() && event.kind != ActivityKind.Check && headline.kind != ActivityKind.Check) more++
        if (event.kind >= headline.kind) headline = event
        event.time?.let { if (start == null) start = it; end = it }
        val checking = event.kind == ActivityKind.Check
        val group = groups.lastOrNull()?.takeIf { checking && it.checks > 0 }
            ?: ActivityGroup(event.row.key).also(groups::add)
        group.newest = event.row.key
        group.rows += event.row
        if (checking) group.checks++
    }
}

internal fun stepCount(rows: List<ChatRow>) = rows.sumOf { row -> row.parts.count { it.kind == "tool" || it.kind == "peerMessage" } }
private val needsAttention = Regex("""[?？\n]|[.!。！]\s*\S|\b(failed|failure|stopped|blocked|error|please|confirm|choose|approve|need(?:s)? (?:you|help))\b""", RegexOption.IGNORE_CASE)
private val quietTools = setOf("worker_peek", "worker_list", "read")
private enum class QuietPrompt { LegacyCheck, Exact }
private fun quietAnswer(rows: List<ChatRow>, saved: Set<Long>, prompt: QuietPrompt): Boolean {
    val parts = rows.flatMap { it.parts }
    val text = parts.filter { it.kind == "text" }.joinToString("\n\n") { it.text }.trim()
    val exact = isQuietReply(text)
    if (!exact && (prompt != QuietPrompt.LegacyCheck || text.length > 80 || needsAttention.containsMatchIn(text))) return false
    return parts.all {
        when (it.kind) {
            "thinking" -> true
            "text" -> it.sourceEntryId !in saved
            "tool" -> (exact || it.name in quietTools) && it.status !in setOf("error", "exited")
            else -> false
        }
    }
}

private fun activityKind(part: ChatPart): ActivityKind? {
    if (part.kind == "peerMessage") return ActivityKind.Incoming
    if (part.kind != "notice") return null
    return when (val input = injectedInput(part)) {
        is InjectedInput.CheckIn -> ActivityKind.Check
        is InjectedInput.Report -> ActivityKind.Report.takeIf { input.notice.kind == "report" }
        is InjectedInput.Thread -> ActivityKind.Incoming.takeIf { input.notice.kind == "message" }
        is InjectedInput.Board, is InjectedInput.Reports -> ActivityKind.Board
        null -> null
    }
}

/** Android splits each turn across lazy rows. Reassemble up to its footer or the next peer card. */
internal fun cleanTranscript(
    rows: List<ChatRow>, messages: Map<String, ThreadsMessagesResponseMessagesItem> = emptyMap(),
    viewing: String = "main", running: Boolean = false, saved: Set<Long> = emptySet(), target: String? = null,
): List<CleanRow> = buildList {
    var fold: ActivityFold? = null
    val before = mutableListOf<ChatRow>()
    var after: QuietPrompt? = null
    var activeSteps = 0
    fun flushWork() {
        if (before.isNotEmpty()) add(CleanRow.Work(before.toList()))
        before.clear()
    }
    var index = 0
    while (index < rows.size) {
        val row = rows[index++]
        val part = row.parts.first()
        if (part.kind == "cacheWarm" || part.kind == "coordinatorNote") continue
        val prompt = after
        val kind = activityKind(part)
        after = when (kind) {
            ActivityKind.Check -> if (part.harnessInput == null) QuietPrompt.LegacyCheck else QuietPrompt.Exact
            ActivityKind.Report -> QuietPrompt.Exact
            else -> null
        }
        val peer = messages[part.peerMessageId]
        if (peer?.from == viewing) {
            before += row
            activeSteps++
        } else if (isReplyRow(row)) {
            val start = index - 1
            while (index < rows.size && rows[index - 1].turn == null && isReplyRow(rows[index])) index++
            val turn = rows.subList(start, index)
            if (running) activeSteps = stepCount(before) + stepCount(turn)
            val checks = fold?.groups?.lastOrNull()
            if (prompt != null && before.isEmpty() && checks != null && quietAnswer(turn, saved, prompt)) {
                checks.rows += turn
            } else if (turn.all { it.isWork() }) {
                before += turn
            } else {
                fold = null
                add(CleanRow.Reply(turn, before.toList()))
                before.clear()
            }
        } else {
            activeSteps = 0
            if (kind != null) {
                val time = peer?.let { runCatching { Instant.parse(it.at).toEpochMilli() }.getOrNull() } ?: part.timestamp
                val event = ActivityEvent(row, kind, time)
                if (fold == null) fold = ActivityFold(event).also { add(it) }
                fold.add(event)
            } else {
                fold = null
                flushWork()
                add(CleanRow.Original(row))
            }
        }
    }
    if (!running || before.any { it.key == target }) flushWork()
    if (running) add(CleanRow.Working(activeSteps))
}

internal fun ChatRow.isWork() = parts.all { it.kind == "tool" || it.kind == "thinking" }
