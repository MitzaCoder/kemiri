package io.github.mitzacoder.kemiri.features.tasks.page

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.features.tasks.*
import io.github.mitzacoder.kemiri.ui.components.TaskStatusDot
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.mix

/** What the reader must act on, and what the task waits for. Only the first is tinted. */
internal data class TaskAttention(
    /** The task failed, or is blocked with a reason the owner has to read. */
    val cannotContinue: Boolean,
    val showNeedsYou: Boolean,
    val waitsForTasks: List<Blocker>,
    val waitsForOutside: String?,
)

internal fun taskAttention(sheet: TaskSheetState, waiting: String?): TaskAttention {
    val task = sheet.task
    val needsYou = sheet.needsYou
    val cannotContinue = (task.state?.kind == "failed" && sheet.raisedAttention == null) || (needsYou.blocked && !task.blockedReason.isNullOrBlank())
    val canClose = taskPageActions(task, sheet.partPage).canClose
    return TaskAttention(
        cannotContinue,
        showNeedsYou = needsYou.ownerQuestions.isNotEmpty() || needsYou.showSteps || (needsYou.review && canClose) || cannotContinue,
        waitsForTasks = if (cannotContinue || isSettled(task.status)) emptyList() else sheet.blockers,
        waitsForOutside = waiting ?: task.state?.takeIf { it.kind == "waiting_outside" }?.sentence?.text,
    )
}

internal fun MutableList<PageItem>.addAttention(sheet: TaskSheetState, attention: TaskAttention, gap: () -> Int) {
    val task = sheet.task
    val later = task.state?.group == "later"
    sheet.raisedAttention?.takeIf { !later }?.let { raised ->
        this += PageItem("raised", gap()) { NeedsYouPanel {
            TaskHeading("Needs you")
            // A failed part says why itself; the request only knows that it failed.
            val text = sheet.work.parts.takeIf { task.state?.kind == "failed" }?.find { it.id == raised.taskId }?.note ?: raised.ask
            Column(Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "Open the part") { sheet.context.openTask(raised.taskId, raised.questionId) }.heightIn(min = 48.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)) {
                TaskDetailText(text, style = TaskPageType.body.copy(textDecoration = TextDecoration.Underline), color = Jarvis.colors.fg)
                raised.partTitle?.let { Text("From the part “$it”", style = TaskPageType.note, color = Jarvis.colors.fgMuted) }
            }
        } }
    }
    if (task.later != null || task.state?.later != null) this += PageItem("later", gap()) { TaskLaterPanel(sheet.context, task) }
    if (attention.showNeedsYou) this += PageItem("needs-you", gap()) { NeedsYou(sheet, attention, postponed = later) }
    if (attention.waitsForTasks.isNotEmpty()) this += PageItem("waits-for", gap()) { WaitsFor {
        val count = attention.waitsForTasks.size
        Text("Waits for ${if (count == 1) "another task" else "$count other tasks"}", style = TaskPageType.note, color = Jarvis.colors.fgMuted)
        attention.waitsForTasks.forEach { key(it.id) { BlockerRow(sheet, it) } }
    } } else attention.waitsForOutside?.let { text ->
        this += PageItem("waits-for", gap()) { WaitsFor { TaskDetailText(text, style = TaskPageType.body, color = Jarvis.colors.fg) } }
    }
    val questions = sheet.needsYou.questionsForAgent
    if (questions.isNotEmpty()) this += PageItem("agent-questions", gap()) { QuietPanel {
        TaskHeading(if (questions.any { questionCheckingFeedbackId(it) != null }) QUESTION_BEING_CHECKED else "Waiting for an agent reply")
        questions.forEach { question -> key(question.id) {
            QuestionCard(sheet.context, question, askedBy = questionAskedBy(question, sheet.threads), compact = true, plain = true)
        } }
    } }
}

@Composable
private fun NeedsYouPanel(content: @Composable ColumnScope.() -> Unit) {
    val colors = Jarvis.colors
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), color = colors.accent2.mix(colors.bg, 7f), contentColor = colors.fg,
        border = BorderStroke(1.dp, colors.accent2.mix(colors.border, 36f))) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
    }
}

@Composable
private fun QuietPanel(content: @Composable ColumnScope.() -> Unit) {
    val colors = Jarvis.colors
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp), color = colors.bg, contentColor = colors.fg, border = BorderStroke(1.dp, colors.border)) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
    }
}

@Composable
private fun WaitsFor(content: @Composable ColumnScope.() -> Unit) {
    val rail = Jarvis.colors.borderStrong
    Column(Modifier.fillMaxWidth().drawBehind {
        val width = 3.dp.toPx()
        drawRect(rail, Offset(if (layoutDirection == LayoutDirection.Ltr) 0f else size.width - width, 0f), Size(width, size.height))
    }.padding(start = 16.dp), verticalArrangement = Arrangement.spacedBy(2.dp), content = content)
}

@Composable
private fun BlockerRow(sheet: TaskSheetState, blocker: Blocker) {
    val colors = Jarvis.colors
    val row = sheet.tasks.find { it.id == blocker.id }
    FlowRow(Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "Open the task") { sheet.context.openTask(blocker.id) }.heightIn(min = 48.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        TaskDetailText(blocker.title.ifBlank { blocker.id }, style = TaskPageType.activeRow, color = colors.link)
        if (row != null) Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            TaskStatusDot(taskStateTone(row))
            val workers = sheet.activeWorkersOn(row)
            Text(taskStateLabel(row) { id -> sheet.tasks.find { it.id == id }?.title } + if (workers > 0) ", ${countOf(workers, "worker")}" else "", style = TaskPageType.note, color = colors.fgMuted)
        }
    }
}

@Composable
private fun NeedsYou(sheet: TaskSheetState, attention: TaskAttention, postponed: Boolean) {
    val task = sheet.task
    val needsYou = sheet.needsYou
    val content: @Composable ColumnScope.() -> Unit = {
        val laterActions = LocalLaterActions.current
        val laterTarget by remember(sheet.context.board, task) { sheet.context.board.select { it.laterTarget(task) } }.collectAsStateWithLifecycle(initialValue = null)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            TaskHeading(if (postponed) "Postponed actions" else "Needs you")
            val target = laterTarget
            if (laterActions != null && target != null && !postponed) TextButton(onClick = { laterActions.open(target) }) { Text("Later") }
        }
        var shown = 0
        @Composable fun Rule() { if (shown++ > 0) HorizontalDivider(color = Jarvis.colors.borderStrong) }
        needsYou.ownerQuestions.forEach { question -> key(question.id) {
            Rule()
            QuestionCard(sheet.context, question, askedBy = questionAskedBy(question, sheet.threads), compact = true, plain = true)
        } }
        if (needsYou.showSteps) {
            Rule()
            PanelHeading("Your steps")
            ReportSection(task, ReportSectionKind.Steps, content = sheet.report.steps)
        }
        if (needsYou.review && taskPageActions(task, sheet.partPage).canClose) {
            Rule()
            PanelHeading("Check the work")
            if (sheet.nextPlacement == ReportNextPlacement.Review) ReportSection(task, ReportSectionKind.Next, content = sheet.report.next)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Button(onClick = { sheet.status.onSet("done", null, null) }, enabled = !sheet.status.saving, modifier = Modifier.heightIn(min = 48.dp)) { Text("It works: close the task") }
                OutlinedButton(onClick = sheet.onFocusReply, modifier = Modifier.heightIn(min = 48.dp)) { Text("Something is off…") }
            }
        }
        if (attention.cannotContinue) {
            Rule()
            val reason = task.blockedReason?.takeIf { it.isNotBlank() }
            // Names the cause, not the worker it happened to.
            val failure = latestEndedWorker(sheet.work.ownWorkers)?.takeIf { it.state == "failed" }?.let { workerReason(it) } ?: task.state?.sentence?.text
            if (reason != null) PageMarkdown(reason) else if (failure != null) TaskDetailText(failure, style = TaskPageType.body, color = Jarvis.colors.fg)
            if (sheet.blockers.isNotEmpty()) {
                PanelHeading("Also waits for")
                Column { sheet.blockers.forEach { key(it.id) { BlockerRow(sheet, it) } } }
            }
        }
    }
    if (postponed) QuietPanel(content) else NeedsYouPanel(content)
}

@Composable
private fun PanelHeading(text: String) = Text(text, Modifier.pageHeading(), style = TaskPageType.body.copy(fontWeight = FontWeight.SemiBold), color = Jarvis.colors.fg)
