package io.github.mitzacoder.kemiri.features.chat

import io.github.mitzacoder.kemiri.protocol.ThreadsMessagesResponseMessagesItem
import java.time.Instant

internal sealed interface CleanRow {
    data class Original(val row: ChatRow) : CleanRow
    data class Reply(val rows: List<ChatRow>, val before: List<ChatRow>) : CleanRow
    data class Work(val rows: List<ChatRow>) : CleanRow
    data class Working(val steps: Int, val status: String, val rows: List<ChatRow>) : CleanRow
    data class Pages(val card: ChatPageCard) : CleanRow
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
internal val needsAttention = Regex("""[?？\n]|[.!。！]\s*\S|\b(failed|failure|stopped|blocked|error|please|confirm|choose|approve|warn(?:ing|ed)?|need(?:s)? (?:you|help))\b""", RegexOption.IGNORE_CASE)
private val quietTools = setOf("worker_peek", "worker_list", "read")
private fun quietAnswer(rows: List<ChatRow>, saved: Set<Long>, legacyCheck: Boolean = false): List<ChatRow>? {
    val parts = rows.flatMap { it.parts }
    val text = parts.filter { it.kind == "text" }.joinToString("\n\n") { it.text }.trim()
    val exact = isQuietReply(text)
    if (!exact && (!legacyCheck || text.length > 80 || needsAttention.containsMatchIn(text))) return null
    val safe = parts.all {
        when (it.kind) {
            "thinking" -> true
            "text" -> it.sourceEntryId !in saved
            "tool" -> (exact || it.name in quietTools) && it.status !in setOf("error", "exited") &&
                runApprovalQuestionId(it) == null && !(it.name == "board" && it.arguments.record()?.s("action") in setOf("ask", "answer"))
            else -> false
        }
    }
    if (!safe) return null
    return if (exact) mutedReply(rows) else rows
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

private fun toolActivity(name: String) = when (name) {
    "read" -> "Reading files…"
    "write" -> "Writing files…"
    "edit" -> "Editing files…"
    "bash" -> "Running a command…"
    "worker_spawn" -> "Starting a worker…"
    "worker_list", "worker_peek" -> "Checking on workers…"
    "thread_start" -> "Starting a job…"
    "thread_send", "worker_send" -> "Sending a message…"
    "artifact_save" -> "Saving files…"
    "codemode" -> "Running a script…"
    "board" -> "Checking the board…"
    else -> "Working…"
}

private fun liveActivity(row: ChatRow?): String? {
    val last = row?.parts?.lastOrNull()
    if (last?.kind == "text" || (last?.kind == "notice" && activityKind(last) == null)) return null
    val tool = row?.parts?.lastOrNull { it.kind == "tool" && (it.status == "running" || it.status == "preparing") }
        ?: return "Thinking…"
    val nested = tool.nested.lastOrNull { it.s("status") != "done" }
    return toolActivity(nested?.s("name") ?: tool.name)
}

/** Android splits each turn across lazy rows. Reassemble up to its footer or the next peer card. */
private fun replyEnd(rows: List<ChatRow>, start: Int): Int {
    var end = start + 1
    while (end < rows.size && rows[end - 1].turn == null && isReplyRow(rows[end])) end++
    return end
}

/** A reply that is not quiet never shows the marker, not even its first letters while it streams. */
internal fun unmarkedReply(turn: List<ChatRow>): List<ChatRow> {
    val first = turn.indexOfFirst { row -> row.parts.any { it.kind == "text" } }
    if (first < 0) return turn
    return turn.mapIndexed { index, row ->
        if (index != first) return@mapIndexed row
        var done = false
        row.copy(parts = row.parts.map {
            if (done || it.kind != "text") it else { done = true; it.copy(text = stripQuietMarker(it.text)) }
        })
    }
}

internal fun visibleReplyText(turn: List<ChatRow>) =
    unmarkedReply(turn).flatMap { it.parts }.filter { it.kind == "text" }.joinToString("\n\n") { it.text }

/** Retain the steps and entry keys, but not the marker's reply footer or avatar. */
private fun mutedReply(turn: List<ChatRow>) = turn.map { row ->
    row.copy(turn = null, parts = row.parts.map {
        if (it.kind == "text") it.copy(kind = "quiet", text = "No reply needed") else it
    })
}

internal fun advancedTranscript(rows: List<ChatRow>, saved: Set<Long>): List<ChatRow> = buildList {
    var index = 0
    while (index < rows.size) {
        if (!isReplyRow(rows[index])) {
            add(rows[index++])
            continue
        }
        val end = replyEnd(rows, index)
        val turn = rows.subList(index, end)
        addAll(quietAnswer(turn, saved) ?: unmarkedReply(turn))
        index = end
    }
}

internal fun cleanTranscript(
    rows: List<ChatRow>, messages: Map<String, ThreadsMessagesResponseMessagesItem> = emptyMap(),
    viewing: String = "main", running: Boolean = false, saved: Set<Long> = emptySet(),
): List<CleanRow> = buildList {
    var fold: ActivityFold? = null
    val before = mutableListOf<ChatRow>()
    var afterLegacyCheck = false
    var activeSteps = 0
    var current: ChatRow? = null
    fun flushWork() {
        if (before.isNotEmpty()) add(CleanRow.Work(before.toList()))
        before.clear()
    }
    var index = 0
    while (index < rows.size) {
        val row = rows[index++]
        val part = row.parts.first()
        if (part.kind == "cacheWarm" || part.kind == "coordinatorNote") continue
        // The card stands between the rows of its time. It is not something the chat's own agent did.
        if (part.kind == ADMIN_BY_TIME) {
            fold = null
            flushWork()
            add(CleanRow.Original(row))
            continue
        }
        current = row
        val legacyCheck = afterLegacyCheck
        val kind = activityKind(part)
        afterLegacyCheck = kind == ActivityKind.Check && part.harnessInput == null
        val peer = messages[part.peerMessageId]
        if (peer?.from == viewing) {
            before += row
            activeSteps++
        } else if (isReplyRow(row)) {
            val start = index - 1
            index = replyEnd(rows, start)
            val turn = rows.subList(start, index)
            current = turn.lastOrNull { it.adminRequest == null }
            if (running) activeSteps = stepCount(before) + stepCount(turn)
            val group = fold?.groups?.lastOrNull()
            val details = quietAnswer(turn, saved, legacyCheck && before.isEmpty())
            if (details != null) {
                if (group != null) {
                    group.rows += before
                    group.rows += details
                    before.clear()
                } else if (turn.any { it.isWork() }) before += details
            } else if (turn.all { it.isWork() }) {
                before += turn
            } else {
                fold = null
                add(CleanRow.Reply(unmarkedReply(turn), before.toList()))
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
    val status = if (running) liveActivity(current) else null
    if (status == null) flushWork() else add(CleanRow.Working(activeSteps, status, before.toList()))
}

internal fun ChatRow.isWork() = parts.all { it.kind == "tool" || it.kind == "thinking" }
