package io.github.mitzacoder.kemiri.features.tasks.page

import androidx.compose.animation.core.*
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.mitzacoder.kemiri.features.tasks.*
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.rememberAppTime
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import java.time.Instant

/** A worker's state as a dot: breathing while it works, amber when quiet, a ring while it waits. The words stand beside it. */
@Composable
internal fun WorkerDot(state: String, modifier: Modifier = Modifier) {
    val colors = Jarvis.colors
    val color = when (state) {
        "quiet" -> colors.warning
        "failed" -> colors.danger
        else -> colors.accent2
    }
    val breath = if (state == "working" && !rememberReducedMotion()) rememberInfiniteTransition(label = "worker")
        .animateFloat(0f, 1f, infiniteRepeatable(tween(1400), RepeatMode.Reverse), label = "breath") else null
    // Read only while drawing, so a breath recomposes nothing.
    val dot = modifier.size(9.dp).drawBehind { breath?.let { drawCircle(color.copy(alpha = .22f * it.value), size.minDimension / 2 + 4.dp.toPx() * it.value) } }
    Box(if (state == "waiting") dot.border(2.dp, color, CircleShape) else dot.background(color, CircleShape))
}

/** Something to tap that opens or shows more, as text in a line of others. */
@Composable
internal fun PageAction(text: String, modifier: Modifier = Modifier, expanded: Boolean? = null, onClick: () -> Unit) {
    Box(modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = onClick)
        .semantics { if (expanded != null) stateDescription = if (expanded) "Expanded" else "Collapsed" }, contentAlignment = Alignment.CenterStart) {
        Text(text, style = TaskPageType.reason, color = Jarvis.colors.link)
    }
}

/** The plan as a bar with one piece for each step, and how many are done. */
@Composable
internal fun PlanProgressBar(plan: List<BoardLivePlanStep>, quiet: Boolean, modifier: Modifier = Modifier, wide: Boolean = false) {
    val colors = Jarvis.colors
    val progress = "${plan.count { it.status == "done" }} of ${plan.size}"
    Row(modifier.clearAndSetSemantics { contentDescription = "$progress steps done" }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        val bar = if (wide) Modifier.weight(1f, fill = false).widthIn(max = 352.dp).fillMaxWidth().height(6.dp) else Modifier.width(104.dp).height(5.dp)
        Row(bar, horizontalArrangement = Arrangement.spacedBy(if (plan.size > 20) 1.dp else 3.dp)) {
            plan.forEach { step ->
                val color = when (step.status) {
                    "done" -> colors.success
                    "doing" -> if (quiet) colors.warning else colors.accent2
                    else -> colors.borderStrong
                }
                Box(Modifier.weight(1f).fillMaxHeight().background(color, RoundedCornerShape(2.dp)))
            }
        }
        Text(progress, style = TaskPageType.small, color = colors.fgMuted, maxLines = 1)
    }
}

@Composable
internal fun WorkerPlanSteps(plan: List<BoardLivePlanStep>, quiet: Boolean = false) {
    val colors = Jarvis.colors
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        plan.forEach { step ->
            val words = when (step.status) { "done" -> "Done"; "doing" -> "In progress"; else -> "To do" }
            Row(Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = "$words: ${step.text}" }, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                RowMark { when (step.status) {
                    "done" -> LucideGlyph(Lucide.Check, size = 15.dp, tint = colors.success)
                    "doing" -> Box(Modifier.size(9.dp).background(if (quiet) colors.warning else colors.accent2, CircleShape))
                    else -> Box(Modifier.size(9.dp).border(1.5.dp, colors.fgSubtle, CircleShape))
                } }
                Text(step.text, Modifier.weight(1f), style = if (step.status == "doing") TaskPageType.activeRow else TaskPageType.body.copy(lineHeight = 22.sp),
                    color = if (step.status == "doing") colors.fg else colors.fgMuted)
            }
        }
    }
}

internal val MARK_WIDTH: Dp = 18.dp

/** A mark centred on the first line of the text beside it, also with large text. */
@Composable
internal fun RowMark(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val line = with(androidx.compose.ui.platform.LocalDensity.current) { TaskPageType.row.lineHeight.toDp() }
    Box(modifier.size(width = MARK_WIDTH, height = line), contentAlignment = Alignment.Center) { content() }
}

/** What a worker runs this moment. Its own composable, so the seconds redraw nothing else. */
@Composable
private fun RunningCommand(pulse: BoardTaskLivePulse) {
    val now = rememberAppTime(1000, active = rememberShown())
    val elapsed = pulseElapsed(pulse.since, Instant.ofEpochMilli(now))
    Text(pulse.label + elapsed?.let { ", $it" }.orEmpty(), Modifier.clearAndSetSemantics { contentDescription = pulse.label }, style = TaskPageType.note, color = Jarvis.colors.fgMuted)
}

private const val RESULTS_SHOWN = 3

/** What one worker reported so far, newest first, with a mark where the reader last looked. */
@Composable
private fun WorkerResults(lines: List<BoardLiveLine>, conversationId: Long, backendKey: String, projectId: String, taskId: String) {
    val context = LocalContext.current
    val shown = rememberShown()
    val reported = remember(lines, conversationId) { reportedLiveLines(lines, conversationId) }
    val visit = remember(backendKey, projectId, taskId, conversationId, shown) {
        if (shown) LiveTrailVisit(PreferencesLiveSeenStore(context), liveSeenKey(backendKey, projectId, taskId, conversationId)) else null
    }
    val seen = remember(visit, reported) { visit?.update(reported) ?: LiveVisitState(emptySet(), emptySet()) }
    if (reported.isEmpty()) return
    var showEarlier by rememberSaveable { mutableStateOf(false) }
    val minute = rememberTaskMinuteNow()
    val newestFirst = reported.asReversed()
    val unseen = newestFirst.takeWhile { it.id in seen.unseenIds }.size
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        newestFirst.take(if (showEarlier) newestFirst.size else RESULTS_SHOWN).forEachIndexed { index, line -> key(line.id) {
            if (index > 0 && index == unseen) LiveDivider()
            LiveLineRow(line, minute, arrived = line.id in seen.arrived)
        } }
        if (newestFirst.size > RESULTS_SHOWN && !showEarlier) PageAction("${newestFirst.size - RESULTS_SHOWN} earlier") { showEarlier = true }
    }
}

/** An opened worker: what it runs, its plan, what it reported, its model and the way to its chat. */
@Composable
internal fun WorkerDetails(
    context: ProjectScreenContext, worker: BoardTaskWorker, task: BoardTask?, transcript: WorkerSummary?,
    showPlan: Boolean = true, showReported: Boolean = true,
    beforeActions: (@Composable () -> Unit)? = null, moreActions: (@Composable () -> Unit)? = null,
) {
    if (worker.active) {
        if (showReported) worker.pulse?.let { RunningCommand(it) }
        if (showPlan) worker.plan?.let { WorkerPlanSteps(it, quiet = worker.state == "quiet") }
        if (showReported && task?.live != null) WorkerResults(task.live.lines, worker.conversationId, context.backend.config.key, context.route.projectId, task.id)
    }
    beforeActions?.invoke()
    if (worker.model == null && transcript == null && moreActions == null) return
    ActionsLine {
        worker.model?.let { model ->
            val ran = worker.runStartedAt?.let { start -> worker.endedAt?.let { durationWords(start, isoMillis(it)) } }
            Text(listOfNotNull(transcript?.modelNote ?: model.modelId, ran).joinToString(", "), style = TaskPageType.note, color = Jarvis.colors.fgMuted)
        }
        transcript?.let { PageAction("Read its chat") { context.openTaskWorkerTranscript(it) } }
        moreActions?.invoke()
    }
}

@Composable
internal fun ActionsLine(content: @Composable FlowRowScope.() -> Unit) =
    FlowRow(horizontalArrangement = Arrangement.spacedBy(20.dp), itemVerticalAlignment = Alignment.CenterVertically, content = content)
