package io.github.mitzacoder.kemiri.features.tasks.page

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.tasks.*
import io.github.mitzacoder.kemiri.protocol.BoardTaskWorker
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.components.LucideIcon
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

/**
 * One row of the work on a task: a part with its workers, or one of several workers on the same task. The whole row
 * opens in place; links live inside, so a tap never leaves the page by accident.
 */
@Composable
internal fun WorkRow(
    title: String,
    /** Read out before the title; the picture says the same to the eye. */
    stateWords: String,
    workers: List<BoardTaskWorker>,
    open: Boolean,
    onToggle: () -> Unit,
    wide: Boolean,
    /** Shown when no worker is active; an active worker shows its dot. */
    icon: LucideIcon? = null,
    iconTint: Color = Jarvis.colors.fgSubtle,
    note: String? = null,
    noteColor: Color = Jarvis.colors.fgMuted,
    context: String? = null,
    justFinished: Boolean = false,
    content: @Composable () -> Unit,
) {
    val colors = Jarvis.colors
    val onlyWorker = workers.singleOrNull()
    val active = workers.isNotEmpty() || icon == null
    Column(Modifier.fillMaxWidth().highlightOnce(justFinished)) {
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = if (open) "Close" else "Open", onClick = onToggle)
                .semantics { heading(); stateDescription = if (open) "Expanded" else "Collapsed" }.heightIn(min = 48.dp).padding(vertical = 13.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            RowMark(Modifier.semantics { contentDescription = "$stateWords:" }) {
                if (active) WorkerDot(if (workers.isNotEmpty() && workers.all { it.state != "working" }) workers.first().state else "working")
                else if (icon != null) LucideGlyph(icon, size = 15.dp, tint = iconTint)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, style = if (active) TaskPageType.activeRow else TaskPageType.row, color = colors.fg)
                if (context != null) Text(context, style = TaskPageType.note, color = colors.fgMuted)
                if (onlyWorker != null) WorkerLines(onlyWorker, title, open, wide)
                else workers.forEach { worker ->
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        RowMark { WorkerDot(worker.state) }
                        Column(Modifier.weight(1f)) { WorkerLines(worker, title, open, wide = false) }
                        worker.runStartedAt?.let { RunningTime(it) }
                    }
                }
                if (note != null) Text(note, style = TaskPageType.note, color = noteColor)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                onlyWorker?.runStartedAt?.let { RunningTime(it) }
                Chevron(open)
            }
        }
        if (open) Column(Modifier.fillMaxWidth().padding(start = MARK_WIDTH + 12.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { content() }
        HorizontalDivider(color = colors.border)
    }
}

@Composable
internal fun Chevron(open: Boolean) {
    val turn by animateFloatAsState(if (open) 90f else 0f, label = "chevron")
    RowMark { LucideGlyph(Lucide.ChevronRight, Modifier.rotate(turn), size = 15.dp, tint = Jarvis.colors.fgSubtle) }
}

/** How long something runs. It reads the clock itself, so a new minute redraws this text and nothing around it. */
@Composable
internal fun RunningTime(since: String) {
    val words = durationWords(since, rememberTaskMinuteNow()) ?: return
    Text(words, Modifier.semantics { contentDescription = "for $words" }, style = TaskPageType.note, color = Jarvis.colors.fgMuted, maxLines = 1)
}

@Composable
private fun WorkerLines(worker: BoardTaskWorker, title: String, open: Boolean, wide: Boolean) {
    val colors = Jarvis.colors
    val quiet = worker.state == "quiet"
    workerReason(worker)?.let { Text(it, style = TaskPageType.reason, color = if (quiet) colors.quietText else colors.fg) }
    val work = currentWork(worker)?.takeIf { it != title && !(open && worker.plan != null) }
    val plan = worker.plan
    if (wide && work != null && plan != null) Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(work, Modifier.weight(1f), style = TaskPageType.note, color = colors.fgMuted)
        PlanProgressBar(plan, quiet)
    } else {
        if (work != null) Text(work, style = TaskPageType.note, color = colors.fgMuted)
        if (plan != null) PlanProgressBar(plan, quiet, Modifier.padding(top = 3.dp))
    }
}
