package io.github.mitzacoder.kemiri.features.tasks

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.features.answers.CopyToAnswers
import io.github.mitzacoder.kemiri.features.refs.refLinkedText
import io.github.mitzacoder.kemiri.features.tasks.page.TaskPageType
import io.github.mitzacoder.kemiri.ui.components.LocalTaskMascots
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.components.TaskStatusBadge
import io.github.mitzacoder.kemiri.ui.theme.TaskStatusTone
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.JetBrainsMono
import io.github.mitzacoder.kemiri.ui.theme.Text as TextStyles

/** The slim bar: where the task stands and what can be done with it. The title comes in once it scrolled off the page. */
@Composable
internal fun TaskSheetBar(sheet: TaskSheetState, titleInBar: Boolean, onMoveToCoordinator: (() -> Unit)?, onShowLinked: (() -> Unit)?, copyToAnswers: CopyToAnswers?, onReviewCode: (() -> Unit)?) {
    val colors = Jarvis.colors
    val status = sheet.status
    val laterActions = LocalLaterActions.current
    var showActions by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().height(48.dp).padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        val partPage = sheet.partPage
        if (partPage == null) Text(sheet.task.id, style = TaskType.xs.copy(fontFamily = JetBrainsMono), color = colors.fgSubtle)
        else Text(partPage.position, style = TaskType.xs, color = colors.fgMuted)
        Spacer(Modifier.width(8.dp))
        val tone = if (!status.detailsSupported && sheet.task.state?.liveWorkSince != null) TaskStatusTone.Working else taskStateTone(sheet.task)
        val titleShown = titleInBar || sheet.editing
        BoxWithConstraints(Modifier.weight(1f)) {
            // The status keeps its whole word and the title takes what is left. Large text leaves no room for a title.
            val fontScale = LocalDensity.current.fontScale
            val chipWidth = maxWidth.coerceAtMost(220.dp * fontScale.coerceAtLeast(1f))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val kind = taskMascotKind(sheet.task).takeIf { LocalTaskMascots.current }
                if (partPage == null) TaskStatusMenu(status.title, tone, status.waitingEnabled, !status.saving && !sheet.editing, status.onChoose, maxWidth = chipWidth,
                    mascot = kind?.let { { TaskStateMascot(sheet.task, it) } })
                else TaskStatusBadge(status.title, tone, Modifier.widthIn(max = chipWidth))
                if (titleShown && fontScale <= 1.3f) TaskBarTitle(sheet.task.title, Modifier.weight(1f))
            }
        }
        if (onReviewCode != null) IconButton(onClick = onReviewCode) { LucideGlyph(Lucide.Code, size = 18.dp, contentDescription = "Review code changes") }
        if (!sheet.editing) Box {
            IconButton(onClick = { showActions = true }) { LucideGlyph(Lucide.MoreHorizontal, size = 18.dp, contentDescription = "Task actions") }
            DropdownMenu(expanded = showActions, onDismissRequest = { showActions = false }, containerColor = colors.surface) {
                laterActions?.let { controller ->
                    val board = sheet.context.board
                    val task = sheet.task
                    val laterTarget by remember(board, task) { board.select { it.laterTarget(task) } }
                        .collectAsStateWithLifecycle(initialValue = null)
                    val target = laterTarget
                    if (target != null) DropdownMenuItem(text = { Text(if (target.record == null) "Later" else "Change Later") },
                        leadingIcon = { LucideGlyph(Lucide.Clock, size = 16.dp) }, onClick = { showActions = false; controller.open(target) })
                }
                DropdownMenuItem(text = { Text("Edit") }, onClick = { showActions = false; sheet.onEditChange(true) })
                if (onMoveToCoordinator != null) DropdownMenuItem(text = { Text("Move to coordinator") }, onClick = { showActions = false; onMoveToCoordinator() })
                if (onShowLinked != null) DropdownMenuItem(text = { Text("Show with linked tasks") }, onClick = { showActions = false; onShowLinked() })
                if (copyToAnswers != null) DropdownMenuItem(text = { Text("Copy to Answers") }, enabled = copyToAnswers.ready, onClick = { showActions = false; copyToAnswers.start() })
            }
        }
        IconButton(onClick = sheet.onDismiss) {
            LucideGlyph(Lucide.X, size = 18.dp, contentDescription = sheet.previousTaskId?.let { "Back to $it" } ?: "Close the task")
        }
    }
}

@Composable
private fun TaskBarTitle(title: String, modifier: Modifier = Modifier) {
    Text(title, modifier.clearAndSetSemantics {}, color = Jarvis.colors.fg,
        style = TextStyles.sm.copy(fontWeight = FontWeight.SemiBold, lineHeight = 20.sp),
        maxLines = 1, overflow = TextOverflow.Ellipsis)
}

@Composable
internal fun TaskSheetTitle(title: String, modifier: Modifier = Modifier) {
    TaskDetailText(refLinkedText(title), modifier.semantics { heading() },
        style = TaskPageType.title, color = Jarvis.colors.fg)
}
