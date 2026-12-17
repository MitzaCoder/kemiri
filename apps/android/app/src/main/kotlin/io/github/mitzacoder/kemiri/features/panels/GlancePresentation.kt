package io.github.mitzacoder.kemiri.features.panels

import io.github.mitzacoder.kemiri.features.status.exactTime
import io.github.mitzacoder.kemiri.features.status.relativeTime
import io.github.mitzacoder.kemiri.features.status.toFixed
import io.github.mitzacoder.kemiri.features.usage.formatTokenCount
import io.github.mitzacoder.kemiri.features.usage.usageMoney
import io.github.mitzacoder.kemiri.protocol.CacheMissTotals
import io.github.mitzacoder.kemiri.protocol.ContextActivity
import io.github.mitzacoder.kemiri.protocol.ContextStats
import io.github.mitzacoder.kemiri.protocol.ContextUsage
import io.github.mitzacoder.kemiri.protocol.ConversationContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.time.temporal.ChronoUnit
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.roundToLong

/**
 * How the Info tab's "Glance" page words a conversation: the context block with its labelled marks, the summaries
 * row, the "worth a look" row for prompt cache misses, the numbers from the conversation's own spend ledger, one-line
 * facts, and the make-up of the system prompt. Port of the web's `lib/glance.ts`; money is at API prices, as on the
 * Usage page: a catalogue estimate, never a bill.
 */

/** A token count as it reads in the context block: 840, 12.3k, 500k, 1M, 1.5M. */
fun compactTokens(tokens: Long): String =
    if (tokens >= 1_000_000) "${toFixed(tokens / 1_000_000.0, 1).removeSuffix(".0")}M" else formatTokenCount(tokens)

/** A large count as it reads in the numbers: 6,240, 1.9M, 4.1B. */
fun bigCount(value: Double): String = when {
    value >= 1_000_000_000 -> "${toFixed(value / 1_000_000_000, 1).removeSuffix(".0")}B"
    value >= 1_000_000 -> "${toFixed(value / 1_000_000, 1).removeSuffix(".0")}M"
    value >= 100_000 -> "${(value / 1000).roundToLong()}k"
    else -> java.text.NumberFormat.getIntegerInstance(java.util.Locale.US).format(value.roundToLong())
}

/** One mark on the context bar: where it sits (0–100) and what it says; the firm limit is [hard]. */
data class ContextMark(val percent: Double, val label: String, val hard: Boolean)

data class ContextBlockView(
    val measured: Boolean,
    val percent: Double,
    val percentLabel: String,
    val tokens: String,
    val window: String,
    val marks: List<ContextMark>,
    val note: String,
)

/** The context block's numbers: a large percent, the bar's marks and how far the next summary is. */
fun contextBlockView(usage: ContextUsage): ContextBlockView {
    val window = usage.contextWindow ?: return ContextBlockView(false, 0.0, "", "—", "—", emptyList(), "")
    val tokens = usage.contextTokens ?: 0L
    val percent = (Math.round(tokens.toDouble() / window * 1000) / 10.0).coerceIn(0.0, 100.0)
    fun at(value: Long) = (value.toDouble() / window * 100).coerceIn(0.0, 100.0)
    val marks = buildList {
        usage.backgroundAt?.let { add(ContextMark(at(it), "summary starts · ${compactTokens(it)}", false)) }
        usage.blockingAt?.let { add(ContextMark(at(it), "waits · ${compactTokens(it)}", true)) }
    }
    val background = usage.backgroundAt
    val blocking = usage.blockingAt
    val note = when {
        usage.contextTokens == null -> "Nothing sent yet."
        blocking != null && tokens >= blocking -> "The next message waits for a summary."
        background != null && tokens >= background -> "A summary is due. The next message waits at ${compactTokens(blocking ?: window)}."
        background != null -> "${compactTokens(background - tokens)} to go before the next summary starts."
        else -> ""
    }
    return ContextBlockView(true, percent, "${Math.round(percent)}%", usage.contextTokens?.let(::compactTokens) ?: "—", compactTokens(window), marks, note)
}

enum class GlanceTone { Neutral, Good, Warn }

/** One of the status rows under the context bar. [more] is what opens under it. */
data class StatusRow(val key: String, val label: String, val value: String, val more: String, val tone: GlanceTone, val usageLink: Boolean = false)

/** "12 so far · last 3 h ago", or "None yet"; with [stats], what has happened since and when the latest ones were. */
fun summariesRow(usage: ContextUsage, now: Long, stats: ContextStats? = null): StatusRow {
    val count = usage.compactions
    val last = usage.lastCompactionAt?.takeIf { count > 0 }?.let { " · last ${relativeTime(it, now)}" } ?: ""
    val whenText = usage.backgroundAt?.let { "When the context passes ${compactTokens(it)} tokens" } ?: "When the context grows large"
    val parts = mutableListOf("$whenText, earlier messages are replaced by a summary. The full transcript stays and can still be searched.")
    if (stats != null) {
        fun plural(n: Long, word: String) = "${java.text.NumberFormat.getIntegerInstance(java.util.Locale.US).format(n)} $word${if (n == 1L) "" else "s"}"
        parts += "${if (count == 0L) "So far" else "Since the last one"}: ${plural(stats.messagesSinceSummary, "message")} and ${plural(stats.toolCallsSinceSummary, "tool call")}."
        if (stats.summaryTimes.size > 1) parts += "The latest were ${stats.summaryTimes.takeLast(3).reversed().joinToString(", ") { relativeTime(it, now) }}."
    }
    return StatusRow("summaries", "Summaries", if (count == 0L) "None yet" else "$count so far$last", parts.joinToString(" "), GlanceTone.Neutral)
}

private fun aboutMoney(cost: Double) = if (cost >= 0.01) " · about ${usageMoney(cost)}" else ""

/**
 * The "worth a look" row: amber only when some misses have no clear cause. Without a cache miss count (an older backend)
 * or without misses there is nothing to say, so no row.
 */
fun worthALookRow(totals: CacheMissTotals?): StatusRow? {
    if (totals == null || totals.misses == 0L) return null
    fun plural(count: Long) = "$count cache miss${if (count == 1L) "" else "es"}"
    if (totals.unexplained == 0L) return StatusRow(
        "worth-a-look", "Cache misses", "${plural(totals.misses)}, each after idle time or a change",
        "${formatTokenCount(totals.missedTokens)} tokens were billed again at the full price after the conversation sat idle, the model was switched or the instructions changed. That is expected." +
            (if (totals.missedCost >= 0.01) " About ${usageMoney(totals.missedCost)} at API prices." else ""),
        GlanceTone.Neutral,
    )
    val last = totals.lastUnexplainedAt?.let { " Last one: ${exactTime(it)}." } ?: ""
    return StatusRow(
        "worth-a-look", "Worth a look", "${plural(totals.unexplained)} with no clear cause${aboutMoney(totals.unexplainedCost)}",
        "${formatTokenCount(totals.unexplainedTokens)} tokens were billed again at the full price with no idle gap, model switch or change of instructions: the start of the prompt changed between two requests, which shouldn't happen.$last Cost is at API prices, an estimate and not a bill.",
        GlanceTone.Warn, usageLink = true,
    )
}

/** What a conversation's own spend ledger (`pi.usage`) adds up to. */
data class SpendTotals(val read: Double, val written: Double, val cacheRead: Double, val cost: Double)

private fun JsonElement?.count(): Double = (this as? JsonPrimitive)?.doubleOrNull?.takeIf { it.isFinite() && it > 0 } ?: 0.0

/**
 * Add up the `pi.usage` document of a conversation view: every model's usage and the tools' own. The document is
 * pi-durable's `UsageState`, left untyped by the protocol; anything that does not look like it counts as nothing.
 * Null when the ledger is absent or still empty.
 */
fun spendTotals(doc: JsonElement?): SpendTotals? {
    val root = doc as? JsonObject ?: return null
    var read = 0.0; var written = 0.0; var cacheRead = 0.0; var cost = 0.0
    for (bucket in listOf("models", "tools")) {
        val entries = root[bucket] as? JsonObject ?: continue
        for (usage in entries.values) {
            val fields = usage as? JsonObject ?: continue
            read += fields["input"].count() + fields["cacheRead"].count() + fields["cacheWrite"].count()
            written += fields["output"].count()
            cacheRead += fields["cacheRead"].count()
            cost += (fields["cost"] as? JsonObject)?.get("total").count()
        }
    }
    return if (read == 0.0 && written == 0.0) null else SpendTotals(read, written, cacheRead, cost)
}

/** One number in "By the numbers". */
data class GlanceNumber(val value: String, val label: String)

/** The numbers the ledger gives: tokens read and written, how much came from the cache, and the value at API prices. */
fun spendNumbers(spend: SpendTotals?): List<GlanceNumber> {
    if (spend == null) return emptyList()
    return buildList {
        add(GlanceNumber(bigCount(spend.read), "tokens read"))
        add(GlanceNumber(bigCount(spend.written), "tokens written"))
        if (spend.read > 0 && spend.cacheRead > 0) add(GlanceNumber("${Math.round(spend.cacheRead / spend.read * 100)}%", "read from the cache"))
        if (spend.cost > 0) add(GlanceNumber(usageMoney(spend.cost), "of work at API prices"))
    }
}

private const val WORDS_PER_TOKEN = 0.75
private const val WORDS_PER_NOVEL = 100_000.0

private fun wordsLabel(words: Double): String {
    if (words >= 1_000_000) return "${toFixed(words / 1_000_000, 1).removeSuffix(".0")} million words"
    val digits = max(0, floor(log10(max(1.0, words))).toInt() - 1)
    val step = Math.pow(10.0, digits.toDouble())
    val rounded = (Math.round(words / step) * step).roundToLong()
    return "${java.text.NumberFormat.getIntegerInstance(java.util.Locale.US).format(rounded)} words"
}

private fun novelsLabel(words: Double): String? {
    val novels = words / WORDS_PER_NOVEL
    if (novels < 1) return null
    val rounded = if (novels >= 10) Math.round(novels / 10) * 10 else Math.round(novels)
    return "roughly $rounded novel${if (rounded == 1L) "" else "s"}"
}

private val tens = listOf("None", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten")

/** Short, true lines about the conversation, for the fun line that changes on a tap; each needs its own data. */
fun funFacts(spend: SpendTotals?, usage: ContextUsage?, extra: List<String> = emptyList()): List<String> = buildList {
    if (spend != null && spend.written >= 2000) {
        val words = spend.written * WORDS_PER_TOKEN
        add("It has written about ${wordsLabel(words)}${novelsLabel(words)?.let { ": $it" } ?: ""}.")
    }
    if (spend != null && spend.read > 0 && spend.cacheRead / spend.read >= 0.5) {
        val tenths = Math.round(spend.cacheRead / spend.read * 10).toInt()
        add("${tens.getOrNull(tenths) ?: tenths.toString()} of every ten tokens it read came from the cache.")
    }
    val tokens = usage?.contextTokens
    if (tokens != null && tokens >= 10_000) {
        val words = tokens * WORDS_PER_TOKEN
        add("Right now it holds about ${wordsLabel(words)} in mind${novelsLabel(words)?.let { ": $it" } ?: ""}.")
    }
    if (usage != null && usage.compactions >= 2) add("It has summarised its own history ${usage.compactions} times.")
    addAll(extra)
}

enum class PromptPartKey { Own, Instructions, Skills, Model }

data class PromptPart(val key: PromptPartKey, val label: String, val tokens: Long)

data class PromptMakeup(val tokens: Long, val parts: List<PromptPart>, val tokensLabel: String, val shareLabel: String)

/**
 * What the system prompt is made of, by an estimate of four characters a token: the instruction files, the model notes,
 * the skills list (measured from the prompt's own block when it is there) and the harness's own sections, the rest.
 */
fun promptMakeup(context: ConversationContext, window: Long?): PromptMakeup {
    val prompt = context.systemPrompt
    val total = estimateTokens(prompt)
    var instructionChars = 0L
    var modelChars = 0L
    for (file in context.contextFiles) if (file.kind == "model") modelChars += file.content.length else instructionChars += file.content.length
    val open = prompt.indexOf("<available_skills>")
    val close = prompt.indexOf("</available_skills>")
    val skillChars = if (open >= 0 && close > open) (close - open + "</available_skills>".length).toLong()
    else context.skills.sumOf { (it.name.length + it.description.length + it.path.length + 70).toLong() }
    fun tokensOf(chars: Long) = ceil(chars / 4.0).toLong()
    val instructions = tokensOf(instructionChars)
    val model = tokensOf(modelChars)
    val skills = tokensOf(skillChars)
    val own = max(0L, total - instructions - model - skills)
    val parts = listOf(
        PromptPart(PromptPartKey.Own, "Kemiri's own sections", own),
        PromptPart(PromptPartKey.Instructions, "Instruction files", instructions),
        PromptPart(PromptPartKey.Skills, "Skills list", skills),
        PromptPart(PromptPartKey.Model, "Model notes", model),
    ).filter { it.tokens > 0 }
    val share = if (window != null && window > 0) {
        val fraction = total.toDouble() / window
        "${if (fraction < 0.01) "<1" else Math.round(fraction * 100).toString()}% of the window"
    } else ""
    return PromptMakeup(total, parts, "about ${compactTokens(total)} tokens", share)
}

/** The "Instructions" row's meta: "3 files · 4.8 KB". */
fun instructionsMeta(fileCount: Int, bytes: String): String =
    if (fileCount == 0) "none" else "$fileCount file${if (fileCount == 1) "" else "s"} · $bytes"

/** The "Skills" row's meta: "31 offered · 2 read · 4 held back". */
fun skillsMeta(offered: Int, read: Int, heldBack: Long): String =
    listOfNotNull("$offered offered", "$read read", "$heldBack held back".takeIf { heldBack > 0 }).joinToString(" · ")

/** The "Tools" row's meta: "24 in 6 groups". */
fun toolsMeta(tools: Int, groups: Int): String = if (tools == 0) "none" else "$tools in $groups group${if (groups == 1) "" else "s"}"

/** When a conversation began, as a short phrase: "Started today at 14:02", "Started yesterday", "Started 14 September". */
fun startedLabel(at: String, now: Long, zone: ZoneId = ZoneId.systemDefault()): String? {
    val started = try { Instant.parse(at) } catch (_: java.time.DateTimeException) { return null }
    val day = started.atZone(zone).toLocalDate()
    val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    return when (ChronoUnit.DAYS.between(day, today)) {
        0L -> "Started today at ${DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withZone(zone).format(started)}"
        1L -> "Started yesterday"
        else -> {
            val pattern = if (day.year == today.year) "d MMMM" else "d MMMM yyyy"
            "Started ${day.format(DateTimeFormatter.ofPattern(pattern, java.util.Locale.UK))}"
        }
    }
}

private const val DAY_MS = 86_400_000L

private fun grouped(n: Long) = java.text.NumberFormat.getIntegerInstance(java.util.Locale.US).format(n)

/** "97 days old", "3 hours old", "12 min old" for a conversation that began at [startedAt]. */
fun ageNumber(startedAt: String?, now: Long): GlanceNumber? {
    val started = startedAt?.let { try { Instant.parse(it).toEpochMilli() } catch (_: java.time.DateTimeException) { null } } ?: return null
    val elapsed = max(0L, now - started)
    if (elapsed >= DAY_MS) { val days = elapsed / DAY_MS; return GlanceNumber("${grouped(days)} day${if (days == 1L) "" else "s"}", "old") }
    val hours = elapsed / 3_600_000
    if (hours >= 1) return GlanceNumber("$hours hour${if (hours == 1L) "" else "s"}", "old")
    return GlanceNumber("${max(1L, Math.round(elapsed / 60_000.0))} min", "old")
}

/** "Since 14 September" for a start that is not today, "Since today" otherwise; null when unknown. */
fun sinceLabel(startedAt: String?, now: Long, zone: ZoneId = ZoneId.systemDefault()): String? =
    startedAt?.let { startedLabel(it, now, zone) }?.let { if (it.startsWith("Started today at ")) "Since today" else "Since" + it.removePrefix("Started") }

/** The page's figures in the design's order: age, requests, tokens, cache share, value, savings, workers and tool calls. */
fun glanceNumbers(spend: SpendTotals?, stats: ContextStats?, now: Long): List<GlanceNumber> {
    val ledger = spendNumbers(spend).associateBy { it.label }
    return listOfNotNull(
        stats?.let { ageNumber(it.startedAt, now) },
        stats?.takeIf { it.requests > 0 }?.let { GlanceNumber(grouped(it.requests), "requests") },
        ledger["tokens read"], ledger["tokens written"], ledger["read from the cache"], ledger["of work at API prices"],
        stats?.savedByCache?.takeIf { it >= 0.01 }?.let { GlanceNumber(usageMoney(it), "saved by the cache") },
        stats?.takeIf { it.workersStarted > 0 }?.let { GlanceNumber(grouped(it.workersStarted), "workers started") },
        stats?.takeIf { it.toolCalls > 0 }?.let { GlanceNumber(grouped(it.toolCalls), "tool calls") },
    )
}

/** A day ("2026-12-03") as "3 Dec". */
fun dayLabel(day: String): String = try {
    LocalDate.parse(day).format(DateTimeFormatter.ofPattern("d MMM", java.util.Locale.UK))
} catch (_: java.time.DateTimeException) { day }

data class ActivityBar(val height: Float, val title: String, val peak: Boolean)

/** Requests a day as bars with the span and the busiest day; [bars] heights are 0–1. */
data class ActivityView(val bars: List<ActivityBar>, val from: String, val to: String, val peak: String)

fun activityView(activity: ContextActivity?): ActivityView? {
    if (activity == null || activity.days.isEmpty()) return null
    val peak = activity.days.maxOf { it.requests }
    if (peak == 0L) return null
    val peakIndex = activity.days.indexOfFirst { it.requests == peak }
    return ActivityView(
        activity.days.mapIndexed { index, day ->
            ActivityBar(max(0.06f, day.requests.toFloat() / peak), "${dayLabel(day.day)}: ${grouped(day.requests)} request${if (day.requests == 1L) "" else "s"}", index == peakIndex)
        },
        dayLabel(activity.days.first().day), "today",
        "Busiest: ${dayLabel(activity.days[peakIndex].day)}, ${grouped(peak)} request${if (peak == 1L) "" else "s"}",
    )
}

data class ToolBar(val name: String, val count: String, val share: Float)

/** The most used tools as bars against the most used one. */
fun toolBars(stats: ContextStats?): List<ToolBar> {
    val top = stats?.topTools?.firstOrNull()?.count ?: return emptyList()
    return stats.topTools.map { ToolBar(it.name, grouped(it.count), it.count.toFloat() / top) }
}

/** "19 hours", "3 days": a quiet stretch as it reads. */
fun quietLabel(ms: Long): String {
    val hours = ms / 3_600_000.0
    return when {
        hours < 1 -> "${max(1L, Math.round(ms / 60_000.0))} minutes"
        hours < 48 -> "${Math.round(hours)} hours"
        else -> "${Math.round(hours / 24)} days"
    }
}

/** Facts only the log can tell: the busiest day and the longest quiet stretch. */
fun activityFacts(activity: ContextActivity?): List<String> = buildList {
    if (activity == null) return@buildList
    activity.busiest?.takeIf { it.requests >= 5 }?.let { add("Its busiest day was ${dayLabel(it.day)}, with ${grouped(it.requests)} requests.") }
    activity.longestQuietMs?.takeIf { it >= 3_600_000 }?.let { add("Its longest quiet stretch was ${quietLabel(it)}.") }
}

/** The sawtooth: the context's size over the last week as 0–1 points in a box, with where the soft limit sits (0–1 from the top). */
data class SawView(val points: List<Pair<Float, Float>>, val guide: Float?, val label: String)

fun sawView(points: List<io.github.mitzacoder.kemiri.protocol.ContextActivityContextOverTimeItem>?, usage: ContextUsage): SawView? {
    if (points == null || points.size < 3 || usage.contextWindow == null) return null
    val top = max(usage.backgroundAt ?: 0L, points.maxOf { it.tokens }) * 1.22
    if (top <= 0) return null
    val first = points.first().at
    val span = max(1L, points.last().at - first)
    fun y(tokens: Long) = (1.0 - tokens / top).toFloat()
    return SawView(points.map { ((it.at - first).toFloat() / span) to y(it.tokens) }, usage.backgroundAt?.let(::y), if (span >= 6 * DAY_MS) "Last 7 days" else "Since it started")
}
