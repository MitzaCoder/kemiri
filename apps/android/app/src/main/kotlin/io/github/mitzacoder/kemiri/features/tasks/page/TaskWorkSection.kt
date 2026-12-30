package io.github.mitzacoder.kemiri.features.tasks.page

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.chat.ArtifactThumb
import io.github.mitzacoder.kemiri.features.chat.ChatArtifactMetadata
import io.github.mitzacoder.kemiri.features.chat.MarkdownContent
import io.github.mitzacoder.kemiri.features.chat.artifactTitle
import io.github.mitzacoder.kemiri.features.tasks.*
import io.github.mitzacoder.kemiri.features.tasks.media.splitMedia
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.protocol.BoardTaskWorker
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideIcon
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

/** Which rows of the work are open. Kept above the list, so a row that scrolls away and back stays as it was. */
@Stable
internal class WorkSectionState(open: List<String>, showAllDone: Boolean, showReported: Boolean) {
    private val openRows = mutableStateListOf<String>().apply { addAll(open) }
    /** The row the reader opened or closed last: the one to hold on to when others move. */
    var lastToggled by mutableStateOf<String?>(null)
        private set
    var showAllDone by mutableStateOf(showAllDone)
    var showReported by mutableStateOf(showReported)
    /** Parts that finished while the page was open; they light up once in their new place. */
    var justFinished by mutableStateOf(emptySet<String>())
        private set
    private var standings: Map<String, PartStanding>? = null

    fun isOpen(key: String) = key in openRows
    fun toggle(key: String) {
        if (!openRows.remove(key)) openRows += key
        lastToggled = key
    }

    fun update(parts: List<PartRow>) {
        val before = standings
        standings = parts.associate { it.id to it.standing }
        if (before == null) return
        val finished = parts.filter { it.standing == PartStanding.Done && before[it.id].let { was -> was != null && was != PartStanding.Done } }.mapTo(mutableSetOf()) { it.id }
        if (finished.isNotEmpty()) justFinished = finished
    }

    companion object {
        val Saver = listSaver<WorkSectionState, Any>(
            save = { listOf(ArrayList(it.openRows), it.showAllDone, it.showReported) },
            restore = { @Suppress("UNCHECKED_CAST") WorkSectionState(it[0] as List<String>, it[1] as Boolean, it[2] as Boolean) },
        )
    }
}

@Composable
internal fun rememberWorkSectionState(taskId: String): WorkSectionState =
    rememberSaveable(taskId, saver = WorkSectionState.Saver) { WorkSectionState(emptyList(), showAllDone = false, showReported = false) }

private val partIcons = mapOf(
    PartStanding.Failed to LucideIcon("triangle-alert", "M21.73 18l-8-14a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z", "M12 9v4", "M12 17h.01"),
    PartStanding.NeedsYou to LucideIcon("circle-help", "M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0", "M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3", "M12 17h.01"),
    PartStanding.Idle to LucideIcon("circle-dashed", "M10.1 2.18a9.93 9.93 0 0 1 3.8 0", "M17.6 3.71a9.95 9.95 0 0 1 2.69 2.7", "M21.82 10.1a9.93 9.93 0 0 1 0 3.8", "M20.29 17.6a9.95 9.95 0 0 1-2.7 2.69", "M13.9 21.82a9.94 9.94 0 0 1-3.8 0", "M6.4 20.29a9.95 9.95 0 0 1-2.69-2.7", "M2.18 13.9a9.93 9.93 0 0 1 0-3.8", "M3.71 6.4a9.95 9.95 0 0 1 2.7-2.69"),
    PartStanding.Done to Lucide.Check,
    PartStanding.Dropped to LucideIcon("ban", "M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0", "m4.9 4.9 14.2 14.2"),
)
private val plainCircle = LucideIcon("circle", "M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0")

private fun partIcon(row: PartRow): LucideIcon? = when (row.standing) {
    PartStanding.Active -> null
    PartStanding.Waiting -> when (row.state) { "blocked_by_task" -> Lucide.Lock; "waiting_outside" -> Lucide.Clock; else -> plainCircle }
    else -> partIcons[row.standing]
}

private fun stateWords(row: PartRow): String =
    if (row.activeWorkers.isNotEmpty() && row.activeWorkers.all { it.state == "quiet" }) "Quiet" else row.standing.words

/**
 * Who works on the task and on what. A request lists its parts with their workers in one list; a task without parts shows
 * its one worker with the plan open, or a row for each of several workers. Every row is an item of the page's list.
 */
internal fun MutableList<PageItem>.addWork(sheet: TaskSheetState, state: WorkSectionState, gap: Int, wide: Boolean, nextLine: String?) {
    val work = sheet.work
    val finished = sheet.stage == TaskPageStage.Finished && work.counts.active == 0L
    this += PageItem("work", gap) { WorkHeading(work, finished) }
    val active = work.activeOwnWorkers
    val solo = work.soloWorker
    val latestEnded = latestEndedWorker(work.ownWorkers)
    if (solo != null) this += PageItem("work:solo") { SoloWorker(sheet, solo, state) }
    else if (work.parts.isNotEmpty() || active.isNotEmpty()) {
        this += PageItem("work:rule") { HorizontalDivider(color = Jarvis.colors.border) }
        for (worker in active) {
            val key = "worker:${worker.id}"
            this += PageItem("row:$key") { WorkerRow(sheet, worker, state.isOpen(key), wide) { state.toggle(key) } }
        }
        val done = work.parts.filter { it.standing == PartStanding.Done }
        val folded = if (state.showAllDone || done.size <= DONE_PARTS_SHOWN + 1) emptySet() else done.drop(DONE_PARTS_SHOWN).mapTo(mutableSetOf()) { it.id }
        for (part in work.parts) if (part.id !in folded) {
            this += PageItem("row:${part.id}") { PartWorkRow(sheet, part, state.isOpen(part.id), part.id in state.justFinished, wide) { state.toggle(part.id) } }
        }
        if (folded.isNotEmpty()) this += PageItem("work:more") {
            PageAction("Show ${folded.size} more finished ${if (folded.size == 1) "part" else "parts"}") { state.showAllDone = true }
        }
    } else if (latestEnded != null) this += PageItem("work:last") { LastWorker(sheet, latestEnded) }
    if (nextLine != null) this += PageItem("work:next", 13) {
        CompositionLocalMuted { MarkdownContent("**Next**\u2002$nextLine", inlineOnly = true) }
    }
}

@Composable
private fun CompositionLocalMuted(content: @Composable () -> Unit) =
    CompositionLocalProvider(androidx.compose.material3.LocalContentColor provides Jarvis.colors.fgMuted) { androidx.compose.material3.ProvideTextStyle(TaskPageType.body, content) }

@Composable
private fun WorkHeading(work: TaskWork, finished: Boolean) {
    val colors = Jarvis.colors
    val solo = work.soloWorker
    Column(Modifier.fillMaxWidth().padding(bottom = 11.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        PageHeading(if (finished) finishedPartsHeading(work.doneParts, work.countedParts, work.droppedParts) else workersHeading(work.counts.active.toInt(), work.countedParts)) {
            when {
                finished -> if (work.counts.total > 0) PageFact(countOf(work.counts.total.toInt(), "worker"))
                work.parts.isNotEmpty() -> if (work.doneParts > 0) PageFact("${work.doneParts} done")
                else -> solo?.runStartedAt?.let { RunningTime(it) }
            }
        }
        if (!finished && (solo == null || workerReason(solo) != null)) WorkerCounts(work)
    }
}

@Composable
private fun WorkerCounts(work: TaskWork) {
    val colors = Jarvis.colors
    val quietSince = (work.activeOwnWorkers + work.partWorkers).firstOrNull { it.state == "quiet" }?.quiet?.since
    val words = workerCountWords(work.counts, quietSince, rememberTaskMinuteNow())
    if (words.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(18.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
        words.forEach { count -> key(count.state) {
            Row(Modifier.semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                WorkerDot(count.state)
                Text(count.text, style = TaskPageType.body.copy(lineHeight = TaskPageType.row.lineHeight),
                    color = when (count.state) { "quiet" -> colors.quietText; "failed" -> colors.danger; else -> colors.fg })
            }
        } }
    }
}

@Composable
private fun SoloWorker(sheet: TaskSheetState, worker: BoardTaskWorker, state: WorkSectionState) {
    val colors = Jarvis.colors
    val quiet = worker.state == "quiet"
    val plan = worker.plan
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(11.dp)) {
        workerReason(worker)?.let { Text(it, style = TaskPageType.body.copy(fontWeight = TaskPageType.reason.fontWeight), color = if (quiet) colors.quietText else colors.fg) }
        if (plan != null) {
            PlanProgressBar(plan, quiet, Modifier.fillMaxWidth(), wide = true)
            WorkerPlanSteps(plan, quiet)
        } else if (worker.pulse == null) Text("It has not written a plan yet.", style = TaskPageType.body, color = colors.fgMuted)
        val reported = sheet.task.live?.lines?.let { reportedLiveLines(it, worker.conversationId) }.orEmpty().isNotEmpty()
        WorkerDetails(sheet.context, worker, sheet.task, workerTranscript(worker, sheet.workers), showPlan = false, showReported = state.showReported || plan == null,
            moreActions = if (plan != null && (reported || worker.pulse != null)) { {
                PageAction(if (state.showReported) "Hide what it did" else "What it did so far", expanded = state.showReported) { state.showReported = !state.showReported }
            } } else null)
    }
}

/** One worker among several on a task is named by what it does, never by its internal name. */
@Composable
private fun WorkerRow(sheet: TaskSheetState, worker: BoardTaskWorker, open: Boolean, wide: Boolean, onToggle: () -> Unit) {
    val title = when {
        sheet.work.parts.isNotEmpty() -> "The request as a whole"
        worker.title.isNotEmpty() && worker.title != sheet.task.title -> worker.title
        else -> currentWork(worker) ?: "Working"
    }
    WorkRow(title, when (worker.state) { "quiet" -> "Quiet"; "waiting" -> "Waiting"; else -> "Working" }, listOf(worker), open, onToggle, wide) {
        WorkerDetails(sheet.context, worker, sheet.task, workerTranscript(worker, sheet.workers))
    }
}

@Composable
private fun PartWorkRow(sheet: TaskSheetState, row: PartRow, open: Boolean, justFinished: Boolean, wide: Boolean, onToggle: () -> Unit) {
    val colors = Jarvis.colors
    WorkRow(
        title = row.title, stateWords = stateWords(row), workers = row.activeWorkers, open = open, onToggle = onToggle, wide = wide, icon = partIcon(row),
        iconTint = when (row.standing) { PartStanding.Done -> colors.success; PartStanding.Failed -> colors.danger; PartStanding.NeedsYou -> colors.quietText; else -> colors.fgSubtle },
        note = row.note, noteColor = when (row.standing) { PartStanding.Failed -> colors.danger; PartStanding.NeedsYou -> colors.quietText; else -> colors.fgMuted },
        context = row.parentTitle?.let { "Part of “$it”" }, justFinished = justFinished,
    ) {
        val openPart: @Composable () -> Unit = { PageAction("Open the part") { sheet.context.openTask(row.id) } }
        val detailed = row.activeWorkers.ifEmpty { listOfNotNull(row.latestEndedWorker) }
        detailed.forEachIndexed { index, worker -> key(worker.id) {
            val last = index == detailed.lastIndex
            WorkerDetails(sheet.context, worker, row.task, workerTranscript(worker, sheet.workers),
                beforeActions = if (last) { { PartProof(sheet.context, row, sheet.artifacts) } } else null, moreActions = openPart.takeIf { last })
        } }
        if (detailed.isEmpty()) {
            PartProof(sheet.context, row, sheet.artifacts)
            openPart()
        }
    }
}

@Composable
private fun PartProof(context: ProjectScreenContext, row: PartRow, artifacts: List<Artifact>) {
    val colors = Jarvis.colors
    if (row.facts.isNotEmpty() || row.failedChecks > 0) Text(buildAnnotatedString {
        if (row.failedChecks > 0) {
            withStyle(SpanStyle(color = colors.danger)) { append("${countOf(row.failedChecks, "check")} failed") }
            if (row.facts.isNotEmpty()) append(", ")
        }
        append(row.facts.joinToString(", "))
    }, style = TaskPageType.note, color = colors.fgMuted)
    val pictures = remember(artifacts, row.id) { splitMedia(artifacts.filter { it.partIds?.contains(row.id) ?: (it.taskId == row.id) }).media.take(3) }
    if (pictures.isNotEmpty()) Row(Modifier.widthIn(max = 460.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        val shape = RoundedCornerShape(10.dp)
        pictures.forEach { picture -> key(picture.id) {
            Box(Modifier.weight(1f).heightIn(min = 48.dp).aspectRatio(16f / 9f).clip(shape).border(1.dp, colors.border, shape)
                .clickable(role = Role.Button, onClickLabel = "Open") {
                    ChatArtifactMetadata.keep(context.backend.config.key, picture)
                    context.navigate(Destination.Artifact(context.route, picture.id))
                }.semantics { contentDescription = artifactTitle(picture) }) { ArtifactThumb(context, picture, Modifier.fillMaxSize()) }
        } }
        repeat(3 - pictures.size) { Spacer(Modifier.weight(1f)) }
    }
}

@Composable
private fun LastWorker(sheet: TaskSheetState, worker: BoardTaskWorker) {
    val colors = Jarvis.colors
    val ended = worker.endedAt?.let { " ${relativeTime(it, rememberTaskMinuteNow())}" }.orEmpty()
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(workerReason(worker) ?: "The last one ${if (worker.state == "stopped") "was stopped" else "finished"}$ended.",
            style = TaskPageType.body, color = if (worker.state == "failed") colors.danger else colors.fgMuted)
        WorkerDetails(sheet.context, worker, null, workerTranscript(worker, sheet.workers))
    }
}
