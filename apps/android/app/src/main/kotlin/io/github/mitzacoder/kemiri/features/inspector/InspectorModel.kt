package io.github.mitzacoder.kemiri.features.inspector

import io.github.mitzacoder.kemiri.protocol.InspectorResponseTimeline
import io.github.mitzacoder.kemiri.protocol.InspectorResponseTimelineRequestsItem
import io.github.mitzacoder.kemiri.protocol.InspectorResponseTimelineRequestsItemReplacedItem
import java.util.Locale

internal typealias Part = InspectorResponseTimelineRequestsItemReplacedItem
internal typealias Request = InspectorResponseTimelineRequestsItem
internal val categories = linkedMapOf(
    "rules" to "Kemiri rules", "files" to "Instruction files", "skills" to "Skills", "memory" to "Memory", "tools" to "Tool definitions",
    "summary" to "Summary", "owner" to "Owner messages", "harness" to "Harness messages", "reply" to "Replies", "thinking" to "Thinking",
    "calls" to "Tool calls", "results" to "Tool results",
)
internal val standing = setOf("rules", "files", "skills", "memory", "tools")
internal fun amount(n: Double): String = when {
    kotlin.math.abs(n) >= 1e6 -> String.format(Locale.US, "%.1fM", n / 1e6)
    kotlin.math.abs(n) >= 1000 -> String.format(Locale.US, "%.1fK", n / 1000)
    else -> kotlin.math.round(n).toLong().toString()
}
internal fun price(n: Double?) = n?.let { String.format(Locale.US, if (it < .1) "\$%.4f" else "\$%.2f", it) } ?: "unpriced"
internal fun percent(n: Double, total: Double) = "${amount(100 * n / total.coerceAtLeast(1.0))}%"
internal fun requestRange(first: Int, last: Int) = if (first == last) "#$first" else "#$first–$last"
internal val Part.first get() = from.toInt() + 1
internal val Part.last get() = until.toInt()
internal val Part.sent get() = last - first + 1
private val Part.signature get() = Triple(kind, label, contentId?.toString() ?: "$source:$entry:$index")
internal data class ColumnData(val request: Request, val scale: Double, val shares: Map<String, Double>) {
    val total = request.prompt.takeIf { it > 0 } ?: shares.values.sum()
    val fixed = standing.sumOf { shares[it] ?: 0.0 }
}
internal data class Item(val part: Part, val carried: Double, val cost: Double?, val copies: Int) {
    val size = carried / part.sent.coerceAtLeast(1)
}
internal enum class Sort { Carried, Size, Sent, Cost, First, Last, Repeats, Name, Kind }
internal fun sortItems(rows: List<Item>, sort: Sort, descending: Boolean): List<Item> {
    val order = when (sort) {
        Sort.Name -> compareBy<Item> { it.part.label }
        Sort.Kind -> compareBy { categories[it.part.kind] }
        Sort.Carried -> compareBy { it.carried }
        Sort.Size -> compareBy { it.size }
        Sort.Sent -> compareBy { it.part.sent }
        Sort.First -> compareBy { it.part.first }
        Sort.Last -> compareBy { it.part.last }
        Sort.Cost -> compareBy { it.cost }
        Sort.Repeats -> compareBy { it.copies }
    }
    return rows.sortedWith(compareBy<Item> { sort == Sort.Cost && it.cost == null }
        .then(if (descending) order.reversed() else order).thenByDescending { it.carried })
}
internal data class Finding(val title: String, val detail: String, val rows: List<Item>)
internal data class Edit(val before: Part, val after: Part, val retained: Boolean)
internal data class Comparison(val added: List<Part>, val removed: List<Part>, val edits: List<Edit>, val moved: List<Part>, val prefix: Int)

// Match equal occurrences first. A summary keeps the newest copies. Recognise
// reorderings by an increasing subsequence, not by shifts after an insertion.
internal fun compareParts(before: List<Part>, after: List<Part>, summary: Boolean): Comparison {
    val positions = before.indices.groupBy { before[it].signature }.mapValues { ArrayDeque(it.value) }
    val used = BooleanArray(before.size)
    val matched = IntArray(after.size) { -1 }
    for (i in if (summary) after.indices.reversed() else after.indices) {
        val available = positions[after[i].signature] ?: continue
        val old = (if (summary) available.removeLastOrNull() else available.removeFirstOrNull()) ?: continue
        used[old] = true
        matched[i] = old
    }
    val tails = mutableListOf<Int>()
    val previous = IntArray(after.size) { -1 }
    for (i in matched.indices) if (matched[i] >= 0) {
        val rank = tails.binarySearchBy(matched[i]) { matched[it] }.inv()
        if (rank > 0) previous[i] = tails[rank - 1]
        if (rank == tails.size) tails.add(i) else tails[rank] = i
    }
    val stable = mutableSetOf<Int>()
    var cursor = tails.lastOrNull() ?: -1
    while (cursor >= 0) { stable.add(cursor); cursor = previous[cursor] }
    val moved = after.filterIndexed { i, _ -> matched[i] >= 0 && i !in stable }
    val added = mutableListOf<Part>()
    val edits = mutableListOf<Edit>()
    val latest = before.indices.associateBy { before[it].kind to before[it].label }
    fun slot(p: Part) = Triple(p.kind to p.label, p.position, p.recordingId != null)
    val slots = before.indices.filterNot { used[it] }.groupBy { slot(before[it]) }.mapValues { ArrayDeque(it.value) }
    after.forEachIndexed { i, p ->
        if (matched[i] >= 0) return@forEachIndexed
        val old = when {
            p.kind in standing -> latest[p.kind to p.label]
            summary -> null
            else -> slots[slot(p)]?.removeFirstOrNull()
        }
        if (old == null || before[old].signature == p.signature) added.add(p) else {
            edits.add(Edit(before[old], p, used[old]))
            used[old] = true
        }
    }
    var prefix = 0
    while (prefix < minOf(before.size, after.size) && before[prefix].signature == after[prefix].signature) prefix++
    return Comparison(added, before.filterIndexed { i, _ -> !used[i] }, edits, moved, prefix)
}

// Integrate lifetimes once, off the UI thread. Never materialise the requests × parts matrix.
internal class InspectorModel(val timeline: InspectorResponseTimeline) {
    val columns: List<ColumnData>
    val items: List<Item>
    val hints: List<Finding>
    val peak: Double
    val input: Double
    val cached: Double
    val cost: Double?
    private val byPart: Map<Part, Item>
    fun item(p: Part) = byPart[p]
    init {
        val count = timeline.requests.size
        val changes = Array(count + 1) { mutableMapOf<String, Double>() }
        for (p in timeline.parts) {
            changes[p.first-1].merge(p.kind, p.bytes, Double::plus)
            changes[p.last].merge(p.kind, -p.bytes, Double::plus)
        }
        val sizes = mutableMapOf<String, Double>()
        val scales = DoubleArray(count + 1)
        val costs = DoubleArray(count + 1)
        val unknown = IntArray(count + 1)
        columns = timeline.requests.mapIndexed { i, q ->
            changes[i].forEach { (kind, delta) -> sizes.merge(kind, delta, Double::plus) }
            val scale = if (q.prompt > 0) q.prompt / sizes.values.sum().coerceAtLeast(1.0) else .25
            val column = ColumnData(q, scale, sizes.mapValues { it.value * scale })
            scales[i+1] = scales[i] + scale
            costs[i+1] = costs[i] + (q.newCost + q.readCost) * scale / column.total.coerceAtLeast(1.0)
            unknown[i+1] = unknown[i] + if (q.cost == null) 1 else 0
            column
        }
        input = columns.sumOf { it.total }
        cached = columns.sumOf { it.request.read }
        cost = if (unknown.last() > 0) null else columns.sumOf { it.request.cost ?: 0.0 }
        peak = columns.maxOfOrNull { it.total }?.coerceAtLeast(1.0) ?: 1.0
        val copies = timeline.parts.groupBy { it.signature }.mapValues { (_, parts) ->
            if (parts.size == 1) 1 else {
                val events = sortedMapOf<Int, Int>()
                for (p in parts) { events.merge(p.first, 1, Int::plus); events.merge(p.last+1, -1, Int::plus) }
                var active = 0
                events.values.maxOf { active += it; active }
            }
        }
        items = timeline.parts.map { p ->
            val from = p.first-1
            Item(p, p.bytes * (scales[p.last] - scales[from]),
                if (unknown[p.last] == unknown[from]) p.bytes * (costs[p.last] - costs[from]) else null, copies.getValue(p.signature))
        }
        byPart = items.associateBy { it.part }
        hints = findings()
    }
    fun stack(index: Int): List<Part> {
        val parts = timeline.parts.filter { index+1 in it.first..it.last }
        val base = parts.firstOrNull { it.source == "pi.system" }?.entry
        return parts.sortedBy { when { it.entry == base -> -2.0; it.source == "pi.compaction" -> -1.0; else -> it.position } }
    }
    private fun findings(): List<Finding> = buildList {
        val latest = columns.lastOrNull() ?: return@buildList
        val live = items.filter { it.part.last == columns.size }
        fun tokens(rows: List<Item>) = rows.sumOf { it.part.bytes } * latest.scale
        val tools = live.filter { it.part.kind == "tools" && it.part.label != "Remove tool" }
        val calls = items.filter { it.part.kind in listOf("calls", "results") }.map { it.part.label }.toSet()
        val repeated = items.filter { it.part.kind == "results" && it.copies > 1 && it.part.label !in listOf("Image", "Attachment") }
        repeated.maxByOrNull { it.size * it.copies }?.let { top ->
            val rows = repeated.filter { it.part.signature == top.part.signature }
            add(Finding("The same ${top.part.label} result appeared up to ${top.copies} times in one request.",
                "≈ ${amount(rows.sumOf { it.carried })} tokens carried across matching results.", rows))
        }
        val fixed = items.filter { it.part.kind in standing && it.part.label != "Remove tool" }
        for ((_, group) in fixed.groupBy { it.part.kind to it.part.label }) {
            val rows = group.sortedWith(compareBy({ it.part.first }, { it.part.position }))
            var old = rows.first().part
            for ((p) in rows.drop(1)) {
                if (old.last >= p.first && old.contentId != p.contentId) {
                    val end = minOf(old.last, p.last)
                    val state = when { end == columns.size -> "Both are still present."; columns[end].request.summary -> "A summary followed at #${end+1}."; else -> "Check whether both were needed." }
                    add(Finding("Two versions of ${p.label} appeared together in ${requestRange(p.first, end)}.", "The earlier copy added ≈ ${amount(old.bytes * columns[p.first-1].scale)} tokens in #${p.first}. $state", rows))
                    break
                }
                if (p.last >= old.last) old = p
            }
        }
        val unused = tools.filterNot { it.part.label in calls }
        val unusedNames = unused.distinctBy { it.part.label }.size
        if (unused.isNotEmpty()) add(Finding("No matching call or result for $unusedNames listed ${if (unusedNames == 1) "tool" else "tools"}.", "≈ ${amount(tokens(unused))} tokens in #${columns.size}. Indirect use may not appear here.", unused))
        tools.maxByOrNull { it.part.bytes }?.let { big ->
            val size = big.part.bytes * latest.scale
            add(Finding("${big.part.label} is the largest tool definition in #${columns.size}.", "≈ ${amount(size)} tokens, ${percent(size, tokens(tools))} of the space for tools.", listOf(big)))
        }
        val skills = live.filter { it.part.kind == "skills" }
        if (skills.isNotEmpty() && "read" !in calls) add(Finding("Skills are listed but no read call is visible.", "≈ ${amount(tokens(skills))} tokens. Other ways of opening a skill may not be visible.", skills))
        val baseline = live.filter { it.part.kind in standing }
        if (baseline.isNotEmpty()) add(Finding("The standing prompt takes ${percent(latest.fixed, latest.total)} of request #${columns.size}.", "≈ ${amount(latest.fixed)} of ${amount(latest.total)} input tokens.", baseline))
    }
}
