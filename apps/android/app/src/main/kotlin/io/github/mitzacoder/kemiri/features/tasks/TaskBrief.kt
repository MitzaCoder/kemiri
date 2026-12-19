package io.github.mitzacoder.kemiri.features.tasks

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.refs.*
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.theme.*

internal fun briefQuestion(task: BoardTask, questions: List<BoardQuestion>): BoardQuestion? {
    if (task.later != null || task.state?.group == "later" || isSettled(task.status)) return null
    return taskNeedsYou(task, questions, hasBlockers = false, stepsSupported = false,
        attentionQuestionId = task.state?.refs?.firstOrNull()).ownerQuestions.firstOrNull()
}

private fun taskTiming(task: BoardTask, question: BoardQuestion?, now: Long): String {
    val state = task.state
    val since = state?.since ?: task.settledAt ?: task.updatedAt
    val age = relativeTimeWords(since, now)
    val worked = task.inProgressMinutes?.takeIf { it > 0 }?.let { "worked ${formatMinutes(it.toDouble())}" }
    return listOfNotNull(when {
        question != null -> "Waiting ${activityDuration(question.askedAt, now)}"
        state?.kind == "working" -> "Started $age"
        state?.kind == "blocked_by_task" -> "Waiting ${activityDuration(since, now)}"
        state?.kind == "review" -> "Ready $age"
        task.status == "done" -> "Done $age"
        else -> "Updated ${relativeTimeWords(task.updatedAt, now)}"
    }, when {
        state.additionalRunningWork() != null -> "also working"
        question?.blocksWork == true -> "work is paused on this"
        state?.kind == "working" -> "asked ${relativeTimeWords(task.createdAt, now)}"
        state?.kind == "blocked_by_task" && task.status == "todo" && (task.inProgressMinutes ?: 0L) == 0L -> "not started"
        task.partsDigest != null -> "request"
        else -> null
    }, worked.takeIf { question == null && state?.kind != "working" }).joinToString(" · ")
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TaskBrief(task: BoardTask, tasks: List<BoardTask>, question: BoardQuestion?, askedBy: String?,
                      links: ProjectLinks?, status: (String) -> RefStatus?, open: (String?) -> Unit, dismiss: () -> Unit) {
    val colors = Jarvis.colors
    val now = rememberTaskMinuteNow()
    val tone = if (question != null) TaskStatusTone.Review else taskStateTone(task)
    val label = if (question != null) "Needs your answer" else taskStateLabel(task)
    val working = task.state?.kind == "working" || (task.state == null && task.status == "in_progress")
    val blocked = task.state?.kind == "blocked_by_task" || (task.state == null && task.status == "blocked")
    BriefSheet(tone, dismiss) {
        Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                Text(task.id, style = textStyle(.875f, 1.4f, weight = 600, mono = true), color = colors.accent2)
                val parent = task.parent
                Text(if (parent == null) "" else "part of $parent ${tasks.find { it.id == parent }?.title.orEmpty()}",
                    Modifier.weight(1f), color = colors.fgMuted, style = TaskType.xs, maxLines = 1, overflow = TextOverflow.Ellipsis)
                StateBadge(label, tone, Modifier.widthIn(max = 190.dp))
            }
            Text(task.title, Modifier.semantics { heading() }, style = textStyle(1.125f, 1.3f, weight = 600), color = colors.fg)
            Text(taskTiming(task, question, now), style = TaskType.xs, color = colors.fgMuted)
        }
        when {
            question != null -> BriefQuestion(question, askedBy)
            working -> BriefWork(task, now)
            blocked -> {
                val ids = task.state?.refs?.takeIf { it.isNotEmpty() } ?: task.blockedBy
                if (ids.isNotEmpty()) Text("Waits for", color = colors.fgMuted, style = TaskType.xs)
                ids.forEach { id -> BriefTaskRow(id, tasks.find { it.id == id }) }
                task.blockedReason?.takeIf { it.isNotBlank() }?.let { Text(it, color = colors.fg) }
            }
            else -> BriefReport(task)
        }
        if (task.refs.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            task.refs.forEach { ref ->
                val known = status(ref)
                Surface(shape = RoundedCornerShape(6.dp), color = colors.surface2, border = BorderStroke(1.dp, colors.border)) {
                    Row(Modifier.padding(7.dp, 4.dp), horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
                        known?.let(::refStatusTone)?.let { TaskStatusDot(it) }
                        Text(refLabel(ref, links), style = TaskType.xsSemibold, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        known?.let { Text(refStatusWords(it), style = TaskType.xs, color = colors.fgMuted) }
                    }
                }
            }
        }
        if (question != null) BriefFooter("Answer", { open(question.id) }, null, "Open task", { open(null) })
        else BriefFooter(if (task.state?.kind == "review") "Review" else "Open task", { open(null) }, when {
            working && task.live != null -> "Live"
            blocked || working -> null
            else -> task.report.updatedAt?.let { "Report written ${relativeTimeWords(it, now)}" }
        })
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BriefQuestion(question: BoardQuestion, askedBy: String?) {
    val colors = Jarvis.colors
    val tone = colors.taskStatus(TaskStatusTone.Review)
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp), color = tone.copy(alpha = .09f), border = BorderStroke(1.dp, tone.copy(alpha = .34f))) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                LucideGlyph(TaskIcons.CircleHelp, size = 14.dp, tint = tone)
                Text(question.id, style = TaskType.xsSemibold, color = colors.fg)
                askedBy?.let { Text("asked by $it", style = TaskType.xs, color = colors.fgMuted) }
            }
            Text(question.text, style = textStyle(.9375f, 1.4f, weight = 500), color = colors.fg, maxLines = 6, overflow = TextOverflow.Ellipsis)
            val choices = when (val answers = questionAnswers(question, taskFieldsEnabled = true)) {
                is QuestionAnswers.Choices -> answers.choices
                is QuestionAnswers.Options -> answers.options.map { BoardQuestionChoice(it) }
            }
            if (choices.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                choices.forEach { choice ->
                    Surface(shape = RoundedCornerShape(50), color = colors.surface,
                        border = BorderStroke(1.dp, if (choice.recommended == true) tone else colors.borderStrong)) {
                        Text(choice.label, Modifier.padding(10.dp, 3.dp), style = TaskType.xsMedium, color = colors.fg)
                    }
                }
            }
        }
    }
}

@Composable
private fun BriefWork(task: BoardTask, now: Long) {
    val colors = Jarvis.colors
    val live = task.live
    val pulse = live?.pulse
    val activity = task.state?.sentence ?: task.activity
    val text = if (pulse == null) activity?.text ?: task.report.now
        else listOfNotNull(activity?.actor?.name, pulse.label).joinToString(" · ")
    if (text.isNotBlank()) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        TaskStatusDot(TaskStatusTone.Working)
        Text(text, Modifier.weight(1f), color = colors.fg, style = TaskType.rowTitle, maxLines = 3, overflow = TextOverflow.Ellipsis)
        (pulse?.since ?: activity?.since)?.let { Text(activityDuration(it, now), color = colors.fgMuted, style = TaskType.xs) }
    }
    taskRowProgress(task)?.let { progress ->
        val step = live?.plan?.find { it.status == "doing" }
        val plan = live?.planProgress
        val label = if (plan != null && step != null && taskPlanProgress(task) != null)
            "${plan.done + 1} of ${plan.total} · ${step.text}" else progress.text
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            TaskPartsBar(progress)
            Text(label, color = colors.fgMuted, style = TaskType.xsMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
    val counters = liveCounterLabels(live?.counters)
    if (counters.isNotEmpty()) Text(counters.joinToString(" · "), color = colors.fgMuted, style = TaskType.xs)
}


@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BriefReport(task: BoardTask) {
    val colors = Jarvis.colors
    val report = task.report
    val parsed = rememberParsedTaskReport(report)
    val results = (parsed.results as? ReportSectionContent.Blocks)?.blocks.orEmpty()
    val summary = listOfNotNull(report.summary, results.filterIsInstance<ReportBlock.Outcome>().firstOrNull()?.text,
        report.results, task.goal, task.description).firstOrNull { it.isNotBlank() && it.trim() != task.title }
    summary?.let { Text(it.trim(), style = textStyle(.9375f, 1.45f), color = colors.fg, maxLines = 4, overflow = TextOverflow.Ellipsis) }
    val parts = taskPartProgress(task)
    val partLabel = parts?.text ?: task.partsDigest?.let { "${it.done} of ${it.total} parts done" }
        ?: task.subtaskCount?.let { "${it.done} of ${it.total} parts done" }
    if (partLabel != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        parts?.let { TaskPartsBar(it) }
        Text(partLabel, color = colors.fgMuted, style = TaskType.xs)
    }
    val passed = report.checks.orEmpty().count { it.result == "passed" }.toLong()
    val failed = report.checks.orEmpty().count { it.result == "failed" }.toLong()
    val proofs = results.count { it is ReportBlock.Proof }.toLong()
    val notDone = task.derivedNotDone.orEmpty().size + when (val section = parsed.notDone) {
        is ReportSectionContent.Blocks -> section.blocks.size
        is ReportSectionContent.Mirror -> section.markdown.lines().count { it.isNotBlank() }
    }
    if (passed + failed + proofs + notDone > 0) FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        if (passed > 0) BriefFact(Lucide.Check, colors.success, "${quantity(passed, "check")} passed")
        if (failed > 0) BriefFact(Lucide.X, colors.danger, "${quantity(failed, "check")} failed")
        if (proofs > 0) BriefFact(Lucide.Image, colors.fgMuted, quantity(proofs, "proof"))
        if (notDone > 0) BriefFact(TaskIcons.TriangleAlert, colors.warning, "$notDone not done")
    }
}

@Composable
private fun BriefFact(icon: LucideIcon, color: androidx.compose.ui.graphics.Color, text: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        LucideGlyph(icon, size = 14.dp, tint = color)
        Text(text, style = TaskType.xsMedium, color = Jarvis.colors.fgMuted)
    }
}
