package io.github.mitzacoder.kemiri.features.refs

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.tasks.TaskType
import io.github.mitzacoder.kemiri.protocol.RefDetailsPull
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.TaskStatusTone
import io.github.mitzacoder.kemiri.ui.theme.textStyle
import java.util.Locale
import kotlin.math.roundToInt

@Composable
internal fun Initials(name: String) {
    val colors = Jarvis.colors
    val parts = name.split('-', '.', '_', ' ').filter { it.isNotBlank() }
    val initials = if (parts.size > 1) "${parts.first().first()}${parts.last().first()}" else name.take(2)
    Box(Modifier.size(21.dp).background(colors.accent2.copy(alpha = .14f), CircleShape), contentAlignment = Alignment.Center) {
        Text(initials.uppercase(), style = textStyle(.625f, 1.2f, weight = 600), color = colors.accent2)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PullBrief(pull: RefDetailsPull, openAddress: (String) -> Unit) {
    val colors = Jarvis.colors
    val overview = pull.overview
    if (pull.state == "open" || pull.state == "draft") {
        Row(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) {
            listOf(pull.headBranch, pull.baseBranch).forEachIndexed { index, branch ->
                if (index == 1) Text("→", color = colors.fgMuted)
                Text(branch, Modifier.weight(if (index == 0) 2f else 1f, fill = false)
                    .background(colors.surface2, RoundedCornerShape(5.dp)).padding(6.dp, 3.dp),
                    style = textStyle(.75f, 1.3f, mono = true), color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        BriefFacts {
            val checks = pull.checks
            PullFact("Checks", checks?.let(::checksTone) ?: TaskStatusTone.Todo,
                checks?.let(::checksWords)?.ifBlank { null } ?: "None", checks?.let { failingChecksWords(it) }) {
                if (checks != null) Row(Modifier.width(44.dp).height(5.dp).clip(CircleShape)) {
                    listOf(checks.passed to colors.success, checks.failing to colors.danger, checks.running to colors.accent2).forEach { (count, color) ->
                        if (count > 0) Box(Modifier.weight(count.toFloat()).fillMaxHeight().background(color))
                    }
                }
            }
            val reviews = reviewLines(pull.reviews)
            val tone = reviews.firstOrNull { it.tone != TaskStatusTone.Done }?.tone ?: TaskStatusTone.Done
            PullFact("Review", tone, reviews.joinToString(" · ") { it.text }) {
                Row(horizontalArrangement = Arrangement.spacedBy((-3).dp)) {
                    with(pull.reviews) { (changesRequestedBy + approvedBy + waitingOn).distinct().take(3).forEach { Initials(it) } }
                }
            }
            val conflicts = pull.conflicts
            val merge = when (conflicts) {
                true -> "Conflicts with ${pull.baseBranch}"
                false -> if (overview?.mergeState == "CLEAN" && pull.state == "open") "Ready, no conflicts" else "No conflicts with ${pull.baseBranch}"
                null -> "Conflict status unknown"
            }
            PullFact("Merge", when (conflicts) { true -> TaskStatusTone.Blocked; false -> TaskStatusTone.Done; null -> TaskStatusTone.Todo }, merge)
        }
    }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        val mono = textStyle(.75f, 1.4f, weight = 600, mono = true)
        Text(String.format(Locale.US, "+%,d", pull.additions), style = mono, color = colors.success)
        Text(String.format(Locale.US, "−%,d", pull.deletions), style = mono, color = colors.danger)
        val total = pull.additions + pull.deletions
        if (total > 0) Row(Modifier.height(16.dp), horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.CenterVertically) {
            val green = when {
                pull.additions == 0L -> 0
                pull.deletions == 0L -> 5
                else -> (5f * pull.additions / total).roundToInt().coerceIn(1, 4)
            }
            repeat(5) { Box(Modifier.size(6.dp).background(if (it < green) colors.success else colors.danger, RoundedCornerShape(1.dp))) }
        }
        Text(quantity(pull.changedFiles, "file"), color = colors.fgMuted, style = TaskType.xs)
        overview?.let {
            Text(quantity(it.commitCount, "commit"), color = colors.fgMuted, style = TaskType.xs)
            if (it.openThreads > 0) Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                LucideGlyph(Lucide.MessageSquare, size = 13.dp, tint = colors.fgMuted)
                Text("${it.openThreads}${if (it.moreThreads) "+" else ""} open", color = colors.fgMuted, style = TaskType.xs)
            }
        }
    }
    overview?.issues?.forEach { issue ->
        Row(Modifier.fillMaxWidth().clickable(role = Role.Button) { openAddress(issue.url) }.heightIn(min = 40.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            LucideGlyph(RefIcons.CircleDot, size = 14.dp, tint = colors.fgMuted)
            Text("Closes #${issue.number}", style = TaskType.xsSemibold, color = colors.fg)
            Text(issue.title, style = TaskType.xs, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun PullFact(label: String, tone: TaskStatusTone, value: String, failure: String? = null, trailing: @Composable () -> Unit = {}) {
    val colors = Jarvis.colors
    val color = colors.taskStatus(tone)
    val icon = when (tone) {
        TaskStatusTone.Done -> Lucide.Check
        TaskStatusTone.Blocked -> Lucide.X
        else -> Lucide.Clock
    }
    Row(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) {
        LucideGlyph(icon, Modifier.background(color.copy(alpha = .15f), CircleShape).padding(3.dp), size = 12.dp, tint = color)
        Text(label, Modifier.width(54.dp), color = colors.fg, style = TaskType.xsSemibold)
        Column(Modifier.weight(1f)) {
            Text(value, color = colors.fgMuted, style = TaskType.xs)
            failure?.let { Text(it, color = colors.danger, style = textStyle(.75f, 1.4f, mono = true)) }
        }
        trailing()
    }
}
