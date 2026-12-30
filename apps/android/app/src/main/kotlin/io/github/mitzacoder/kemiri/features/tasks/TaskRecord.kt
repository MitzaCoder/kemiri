package io.github.mitzacoder.kemiri.features.tasks

import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.status.exactTime
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import java.text.NumberFormat

@Composable
internal fun DecidedDisclosure(row: DecidedRow, threadLabel: (String?) -> String) {
    val colors = Jarvis.colors
    var expanded by rememberSaveable { mutableStateOf(false) }
    val label = row.decision?.text ?: row.question?.answer?.takeIf { it.isNotBlank() } ?: "Question answered"
    TaskFold(expanded, { expanded = !expanded }, heading = {
        TaskDetailText(label, Modifier.weight(1f), style = TaskType.sectionTitle, color = colors.fg)
    }) {
        Column(Modifier.padding(start = 24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (row.question != null) {
                TaskReadingSection("Question") { ReportMarkdown(row.question.text) }
                row.question.answer?.takeIf { row.decision != null && it.isNotBlank() }?.let { answer ->
                    TaskReadingSection("Answer") { ReportMarkdown(answer) }
                }
                val attribution = listOfNotNull(shortWriterLabel(BoardWriter("user", null, null)), row.question.answeredAt?.let(::exactTime))
                Text(attribution.joinToString(" · "), style = TaskType.xs, color = colors.fgMuted)
            } else Text("${threadLabel(row.decision?.threadId)} · ${exactTime(row.at)}", style = TaskType.xs, color = colors.fgMuted)
            row.why?.takeIf { it.isNotBlank() }?.let { ReportMarkdown(it) }
        }
    }
}

@Composable
internal fun TaskCheck(check: BoardReportCheck) {
    val colors = Jarvis.colors
    val passed = check.result == "passed"
    val result = if (passed) "Passed" else "Failed"
    Row(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = result },
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        LucideGlyph(if (passed) Lucide.Check else Lucide.X, Modifier.padding(top = 2.dp), size = 16.dp,
            tint = if (passed) colors.success else colors.danger)
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            val count = check.count?.let { " · ${NumberFormat.getIntegerInstance().format(it)}" }.orEmpty()
            Text(check.name + count, style = TaskType.sectionTitle, color = colors.fg)
            check.note?.trim()?.takeIf { it.isNotEmpty() }?.let { Text(it, style = TaskType.xs, color = colors.fgMuted) }
        }
    }
}

internal fun ProjectScreenContext.openTaskWorkerTranscript(worker: WorkerSummary) {
    navigate(route.copy(threadId = worker.threadId?.takeUnless { it == "main" }, workerId = worker.id, highlight = null))
}
