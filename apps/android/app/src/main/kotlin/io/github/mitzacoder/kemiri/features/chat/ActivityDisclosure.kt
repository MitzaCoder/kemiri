package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.HarnessRepository
import io.github.mitzacoder.kemiri.data.collectSettings
import io.github.mitzacoder.kemiri.features.tasks.LocalTaskLinks
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.launch

@Composable internal fun ChatViewSwitch(repository: HarnessRepository, onPick: () -> Unit = {}) {
    val clean by repository.collectSettings { it.cleanChat }
    val scope = rememberCoroutineScope()
    SingleChoiceSegmentedButtonRow(Modifier.selectableGroup()) {
        listOf("Clean", "Advanced").forEachIndexed { index, label ->
            SegmentedButton(selected = clean == (index == 0), shape = SegmentedButtonDefaults.itemShape(index, 2),
                onClick = { scope.launch { repository.setCleanChat(index == 0); onPick() } },
                label = { Text(label) })
        }
    }
}

internal data class Disclosure(val key: String, val open: Boolean, val label: String, val fold: ActivityFold? = null, val progress: CleanRow.Working? = null)
internal fun stepsLabel(n: Int) = if (n == 1) "1 step" else "$n steps"

/** Keep children as separate lazy items so links scroll to the precise card, even in long check runs. */
internal class CleanTranscriptList(items: List<CleanRow>, expanded: Map<String, Boolean>, target: String?) {
    val rows = mutableListOf<ChatRow>()
    val headers = mutableMapOf<String, Disclosure>()
    val footers = mutableMapOf<String, Disclosure>()
    val depth = mutableMapOf<String, Int>()
    var working: CleanRow.Working? = null

    private fun append(row: ChatRow, level: Int) {
        rows += row
        depth[row.key] = level
    }
    private fun header(disclosure: Disclosure, level: Int = 0) {
        headers[disclosure.key] = disclosure
        append(ChatRow(disclosure.key, listOf(ChatPart(disclosure.key, "disclosure"))), level)
    }
    init {
        fun disclosure(key: String, children: List<ChatRow>, label: String, fold: ActivityFold? = null) =
            Disclosure(key, expanded[key] ?: (target != null && children.any { it.key == target }), label, fold)
        for (item in items) when (item) {
            is CleanRow.Original -> rows += item.row
            is CleanRow.Pages -> rows += pageCardRow(item.card)
            is CleanRow.Working -> if (item.rows.isEmpty()) working = item else {
                val details = disclosure("working:${item.rows.first().key}", item.rows, "").copy(progress = item)
                header(details)
                if (details.open) item.rows.forEach { append(it, 1) }
            }
            is ActivityFold -> {
                val fold = disclosure(item.key, item.groups.flatMap { it.rows }, "", item)
                header(fold)
                if (fold.open) for (group in item.groups) {
                    val merged = group.checks > 1
                    if (merged) {
                        val checks = disclosure("checks:${group.newest}", group.rows, "${group.checks} check-ins")
                        header(checks, 1)
                        if (!checks.open) continue
                    }
                    group.rows.forEach { append(it, if (merged) 2 else 1) }
                }
            }
            is CleanRow.Work, is CleanRow.Reply -> {
                val reply = item as? CleanRow.Reply
                val work = if (reply == null) (item as CleanRow.Work).rows else reply.before + reply.rows.filter { it.isWork() }.map { it.copy(turn = null) }
                val steps = stepCount(work)
                val key = reply?.rows?.first()?.key ?: work.last().key
                val details = disclosure("work:$key", work, if (steps == 0) "Details" else stepsLabel(steps))
                if (reply == null) header(details) else {
                    val visible = reply.rows.filterNot { it.isWork() }
                    rows += visible.dropLast(1)
                    val last = visible.last()
                    val meta = reply.rows.last().turn ?: TurnMeta(text = visible.flatMap { it.parts }.joinToString("\n\n") { it.text })
                    rows += last.copy(turn = meta.copy(cacheMisses = emptyList()))
                    if (work.isNotEmpty() || meta.hasDetails())
                        footers[last.key] = details
                }
                if (details.open) work.forEach { append(it, 1) }
            }
        }
    }
}

@Composable internal fun ActivityDisclosure(disclosure: Disclosure, scope: TranscriptScope, toggle: (Disclosure) -> Unit) {
    val keep = LocalKeepTranscriptPosition.current
    val colors = Jarvis.colors
    val fold = disclosure.fold
    val event = fold?.headline
    val part = event?.row?.parts?.first()
    val dot = when (event?.kind) {
        ActivityKind.Report -> colors.success
        ActivityKind.Check -> colors.fgSubtle
        else -> colors.accent2
    }
    val title = when (event?.kind) {
        ActivityKind.Check -> "Checked on the worker" + fold.groups.first().checks.let { if (it > 1) " · $it times" else "" }
        ActivityKind.Report -> {
            val id = (injectedInput(part!!) as InjectedInput.Report).notice.workerId
            val worker = scope.workers.find { it.id == id }
            val links = LocalTaskLinks.current
            val name = listOfNotNull(worker?.taskId, worker?.taskId?.let { links?.title(it) } ?: worker?.title).joinToString(" ")
            "Worker finished · ${name.ifBlank { id }}"
        }
        ActivityKind.Board -> if ((injectedInput(part!!) as? InjectedInput.Board)?.notice?.summary?.startsWith("You answered") == true) "You answered a question" else "Board updated"
        ActivityKind.Incoming -> {
            val peer = scope.peerMessages[part!!.peerMessageId]
            val from = peer?.from ?: (injectedInput(part) as? InjectedInput.Thread)?.notice?.threadId
            val name = scope.threads.find { it.id == from }?.title ?: from
            if (peer?.kind == "reply") "$name replied" else "From $name"
        }
        null -> disclosure.label
    }
    Row(Modifier.heightIn(min = 40.dp).semantics { stateDescription = if (disclosure.open) "Expanded" else "Collapsed" }
        .clickable(role = Role.Button) {
            // Live steps open below the last row. Pinning its position would hide them behind the composer.
            if (disclosure.progress == null) keep()
            toggle(disclosure)
        }, verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        val style = MaterialTheme.typography.bodySmall
        if (fold != null) Box(Modifier.size(6.dp).background(dot, CircleShape))
        if (disclosure.progress != null) WorkingRow(Modifier.weight(1f, fill = false), progress = disclosure.progress)
        else Text(title, Modifier.weight(1f, fill = false), style = style, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (fold != null) {
            if (fold.more > 0) Text("+${fold.more} more", style = style, color = colors.fgMuted)
            val times = listOfNotNull(fold.start, fold.end).map(::clockTime).distinct()
            if (times.isNotEmpty()) Text(times.joinToString("–"), style = style, color = colors.fgSubtle)
        }
        LucideGlyph(if (disclosure.open) Lucide.ChevronDown else Lucide.ChevronRight, size = 14.dp, tint = colors.fgMuted)
    }
}
