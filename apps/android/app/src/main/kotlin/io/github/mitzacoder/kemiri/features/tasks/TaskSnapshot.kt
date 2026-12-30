package io.github.mitzacoder.kemiri.features.tasks

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.chat.RichMarkdown
import io.github.mitzacoder.kemiri.features.refs.refLinkedText
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.BoardTask
import io.github.mitzacoder.kemiri.protocol.BoardTaskSnapshot
import io.github.mitzacoder.kemiri.protocol.BoardWriter
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.components.TaskStatusBadge
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.TaskStatusTone
import io.github.mitzacoder.kemiri.ui.theme.Text as TextStyles
import kotlinx.coroutines.CancellationException

/** One snapshot of a task (web `TaskSnapshotDetail.svelte`): what changed in it, or the task as it was. */
@Composable
internal fun TaskSnapshotDetail(task: BoardTask, snapshot: BoardTaskSnapshot, before: BoardTaskSnapshot?) {
    val colors = Jarvis.colors
    var againstNow by rememberSaveable(snapshot.seq) { mutableStateOf(false) }
    var asItWas by rememberSaveable(snapshot.seq) { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            // What to show: a small two-way switch, like the web's.
            Row(Modifier.border(1.dp, colors.border, RoundedCornerShape(10.dp)).padding(2.dp).selectableGroup()) {
                listOf(false to "What changed", true to "As it was").forEach { (value, name) ->
                    val selected = asItWas == value
                    Text(
                        name,
                        Modifier.clip(RoundedCornerShape(8.dp)).background(if (selected) colors.surface2 else colors.surface2.copy(alpha = 0f))
                            .selectable(selected, role = Role.Tab) { asItWas = value }
                            .heightIn(min = 36.dp).wrapContentHeight().padding(horizontal = 10.dp),
                        style = if (selected) TaskType.xsMedium else TaskType.xs,
                        color = if (selected) colors.fg else colors.fgSubtle,
                    )
                }
            }
            if (!asItWas) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Compared with", style = TaskType.xs, color = colors.fgSubtle)
                var menu by remember { mutableStateOf(false) }
                Box {
                    OutlinedButton(onClick = { menu = true }, contentPadding = PaddingValues(horizontal = 10.dp), modifier = Modifier.heightIn(min = 36.dp)) {
                        Text(if (againstNow) "the task now" else if (before == null) "nothing before it" else "the snapshot before", style = TaskType.xs)
                        Spacer(Modifier.width(4.dp))
                        LucideGlyph(Lucide.ChevronDown, size = 14.dp)
                    }
                    DropdownMenu(menu, { menu = false }) {
                        DropdownMenuItem(text = { Text(if (before == null) "nothing before it" else "the snapshot before") }, onClick = { againstNow = false; menu = false })
                        DropdownMenuItem(text = { Text("the task now") }, onClick = { againstNow = true; menu = false })
                    }
                }
            }
        }
        if (asItWas) AsItWas(snapshot)
        else {
            val changes = if (againstNow) taskChanges(snapshot.state(), task.state()) else taskChanges(before?.state(), snapshot.state())
            if (!changes.any) Text(
                if (againstNow) "The task says the same as it did then." else "Nothing differs from the snapshot before.",
                style = TaskType.xs, color = colors.fgSubtle,
            )
            else Changes(changes)
        }
    }
}

@Composable
private fun Changes(changes: TaskChanges) {
    val colors = Jarvis.colors
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        changes.title?.let { title ->
            TaskDetailText(buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = colors.fg)) { append("Title ") }
                withStyle(SpanStyle(color = colors.fgSubtle, textDecoration = TextDecoration.LineThrough)) { append(refLinkedText(title.from)) }
                append(" → "); append(refLinkedText(title.to))
            }, style = TaskType.xs, color = colors.fgMuted)
        }
        changes.status?.let { status ->
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                Text("Status", style = TaskType.xsSemibold, color = colors.fg)
                TaskStatusBadge(status.from)
                Text("→", style = TaskType.xs, color = colors.fgMuted)
                TaskStatusBadge(status.to)
            }
        }
        changes.sections.forEach { section ->
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(section.label, style = TaskType.xsSemibold, color = colors.fg)
                val shape = RoundedCornerShape(8.dp)
                Column(Modifier.fillMaxWidth().clip(shape).border(1.dp, colors.border, shape)) {
                    section.lines.forEach { line ->
                        when (line) {
                            is UnchangedLines -> Text(
                                "${line.count} unchanged ${if (line.count == 1) "line" else "lines"}",
                                Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp),
                                style = TaskType.xs.copy(fontStyle = FontStyle.Italic, lineHeight = TextStyles.sm.lineHeight), color = colors.fgSubtle,
                            )
                            is DiffLine -> {
                                val added = line.kind == DiffLine.Kind.Added
                                Row(
                                    Modifier.fillMaxWidth()
                                        .background(if (added) colors.success.copy(alpha = .12f) else colors.danger.copy(alpha = .10f))
                                        .padding(horizontal = 8.dp, vertical = 2.dp)
                                        .semantics(mergeDescendants = true) { contentDescription = "${if (added) "Added" else "Removed"}: ${line.text}" },
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Text(if (added) "+" else "−", Modifier.width(12.dp), style = TaskType.xs, color = if (added) colors.fg else colors.fgMuted, textAlign = TextAlign.Center)
                                    TaskDetailText(line.text, Modifier.weight(1f), style = TaskType.xs.copy(lineHeight = TextStyles.sm.lineHeight), color = if (added) colors.fg else colors.fgMuted)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AsItWas(snapshot: BoardTaskSnapshot) {
    val colors = Jarvis.colors
    Column(
        Modifier.fillMaxWidth().border(1.dp, colors.border, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            TaskDetailText(refLinkedText(snapshot.title), style = TaskType.rowTitle.copy(fontSize = TaskType.sectionTitle.fontSize), color = colors.fg)
            val state = snapshot.state
            if (state == null) TaskStatusBadge(snapshot.status)
            else {
                TaskStatusBadge(taskStateLabel(snapshot.status, state), taskKindTone(state.kind))
                if (state.additionalRunningWork() != null) TaskStatusBadge("Working", TaskStatusTone.Working)
            }
        }
        ReportSection.entries.forEach { section ->
            val text = snapshot.report.section(section)
            if (text.isNotBlank()) Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(section.label, style = TaskType.xsSemibold, color = colors.fgMuted)
                ReportMarkdown(text)
            }
        }
    }
}

/** Report text: Markdown at the task size. */
@Composable
internal fun ReportMarkdown(text: String) {
    ProvideTextStyle(TextStyles.task) { RichMarkdown(text) }
}
