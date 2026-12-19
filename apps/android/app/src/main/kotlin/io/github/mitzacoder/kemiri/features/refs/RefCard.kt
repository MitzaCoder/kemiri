package io.github.mitzacoder.kemiri.features.refs

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.features.tasks.TaskType
import io.github.mitzacoder.kemiri.features.tasks.rememberTaskMinuteNow
import io.github.mitzacoder.kemiri.protocol.BoardTask
import io.github.mitzacoder.kemiri.protocol.ProjectLinks
import io.github.mitzacoder.kemiri.protocol.RefDetails
import io.github.mitzacoder.kemiri.protocol.RefDetailsIssue
import io.github.mitzacoder.kemiri.protocol.RefDetailsJira
import io.github.mitzacoder.kemiri.protocol.RefDetailsJiraUnavailable
import io.github.mitzacoder.kemiri.protocol.RefDetailsPull
import io.github.mitzacoder.kemiri.protocol.RefStatus
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.components.TaskStatusDot
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.TaskStatusTone
import io.github.mitzacoder.kemiri.ui.theme.textStyle

/**
 * A ticket or pull request's card as a bottom sheet (web `RefCard.svelte`, opened by a tap as on the web's touch
 * screens): what it is and where it stands, then the details the backend read (a pull request's branches, checks,
 * reviews and size; an issue's people and labels; a ticket's people, parent and sprint), the tasks that name it and the
 * way out to GitHub or Jira. Without details (no `ref-details`, no tool or login) it says what is known: the label, the
 * link and the state last read for the board, never an error.
 */
@Composable
internal fun RefCardSheet(
    card: ShownCard,
    links: ProjectLinks?,
    tasks: List<BoardTask>,
    statuses: (String) -> RefStatus?,
    details: RefDetailsCache,
    detailsSupported: Boolean,
    canOpenTasks: Boolean,
    openTask: (String) -> Unit,
    openAddress: (String) -> Unit,
    reviewPull: ((String) -> Unit)? = null,
    onDismiss: () -> Unit,
) {
    val identity = refIdentity(card.ref)
    LaunchedEffect(identity, detailsSupported) { if (detailsSupported) details.load(identity, card.href) }
    val known by details.known.collectAsStateWithLifecycle()
    val loading by details.loading.collectAsStateWithLifecycle()
    val read = known[identity]?.details
    val status = remember(card.ref, tasks, links) {
        boardRefFor(card.ref, tasks.flatMap { it.refs }, links)
    }?.let(statuses)
    val naming = remember(card.ref, tasks, links) { tasksNaming(card.ref, tasks, links) }
    val href = when (read) { is RefDetailsPull -> read.url; is RefDetailsIssue -> read.url; is RefDetailsJira -> read.url; else -> null }
        ?: status?.url ?: card.href
    RefCardContent(card.ref, read, status, loading = read == null && identity in loading, naming, canOpenTasks,
        href, openTask, openAddress, reviewPull, onDismiss)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RefCardContent(
    ref: ResolvedRef,
    details: RefDetails?,
    status: RefStatus?,
    loading: Boolean,
    tasks: List<BoardTask>,
    canOpenTasks: Boolean,
    href: String,
    openTask: (String) -> Unit,
    openAddress: (String) -> Unit,
    reviewPull: ((String) -> Unit)?,
    dismiss: () -> Unit,
) {
    val colors = Jarvis.colors
    val now = rememberTaskMinuteNow()
    val state = cardState(details, status)
    val pullState = cardPullState(details, status)
    val title = when (details) { is RefDetailsPull -> details.title; is RefDetailsIssue -> details.title; is RefDetailsJira -> details.title; else -> null }
        ?.takeIf { it.isNotEmpty() } ?: status?.title.orEmpty()
    val small = textStyle(0.8125f, 1.25f / 0.8125f)
    BriefSheet(state?.second, dismiss) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                val icon = when {
                    ref is ResolvedRef.Jira -> RefIcons.Ticket
                    pullState == "merged" -> RefIcons.GitMerge
                    pullState == "closed" -> RefIcons.GitPullRequestClosed
                    pullState == "draft" -> RefIcons.GitPullRequestDraft
                    pullState == "open" || (ref as? ResolvedRef.Github)?.kind == "pull" -> RefIcons.GitPullRequest
                    else -> RefIcons.CircleDot
                }
                LucideGlyph(icon, size = 16.dp, tint = state?.let { colors.taskStatus(it.second) } ?: colors.fgMuted)
                val mono = textStyle(0.8125f, 1.25f / 0.8125f, mono = true)
                if (ref is ResolvedRef.Github) Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                    Text(ref.repo, Modifier.weight(1f, fill = false), style = mono, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(" #${ref.number}", style = mono, color = colors.fg, maxLines = 1)
                } else Text(cardRefLabel(ref), Modifier.weight(1f), style = mono, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                state?.let { (words, tone) -> StateBadge(words, tone, Modifier.widthIn(max = 180.dp)) }
            }
            if (title.isNotEmpty()) Text(title, Modifier.semantics { heading() }, style = textStyle(1.125f, 1.3f, weight = 600), color = colors.fg, maxLines = 3, overflow = TextOverflow.Ellipsis)
            val author = when (details) { is RefDetailsPull -> details.author; is RefDetailsIssue -> details.author; else -> null }
            val updated = when (details) { is RefDetailsPull -> details.updatedAt; is RefDetailsIssue -> details.updatedAt; is RefDetailsJira -> details.updatedAt; else -> null }
            val opened = (details as? RefDetailsPull)?.overview?.createdAt.takeUnless { pullState == "merged" }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (author != null) {
                    Initials(author)
                    Text(if (pullState == "merged") "Author: $author" else author, Modifier.widthIn(max = 125.dp), style = TaskType.xsSemibold, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                val byline = listOfNotNull(
                    cardKindWords(ref, details, status).takeIf { author == null },
                    opened?.let { "opened ${relativeTimeWords(it, now)}" },
                    (details as? RefDetailsPull)?.takeIf { it.state == "merged" }?.let { "merged into ${it.baseBranch}" },
                    updated?.let { "updated ${relativeTimeWords(it, now)}" },
                ).joinToString(" · ")
                if (byline.isNotEmpty()) Text(byline, style = TaskType.xs, color = colors.fgMuted)
            }
            if (details is RefDetailsJiraUnavailable) Text(details.message, style = small, color = colors.fgMuted)
        }

        when {
            details == null && loading -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(.75f, .5f, .66f).forEach { Box(Modifier.fillMaxWidth(it).height(12.dp).clip(RoundedCornerShape(4.dp)).background(colors.surface2)) }
            }
            details is RefDetailsPull -> PullBrief(details, openAddress)
            details is RefDetailsIssue -> BriefFacts {
                FactRow("Assignees") {
                    Text(details.assignees.ifEmpty { null }?.joinToString(", ") ?: "Nobody", style = small,
                        color = if (details.assignees.isEmpty()) colors.fgSubtle else colors.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                if (details.labels.isNotEmpty()) FactRow("Labels") {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        details.labels.forEach { label ->
                            Text(label, Modifier.widthIn(max = 160.dp).clip(RoundedCornerShape(5.dp)).background(colors.surface2.copy(alpha = .6f))
                                .border(BorderStroke(1.dp, colors.borderStrong.copy(alpha = .65f)), RoundedCornerShape(5.dp)).padding(horizontal = 5.dp, vertical = 1.dp),
                                style = textStyle(0.6875f, 1.4f), color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
                FactRow("Comments") { Text("${details.comments}", style = small, color = colors.fg) }
                Excerpt(details.excerpt, title)
            }
            details is RefDetailsJira -> BriefFacts {
                details.priority?.let { FactRow("Priority") { Text(it, style = small, color = colors.fg) } }
                FactRow("Assignee") { Text(details.assignee ?: "Unassigned", style = small, color = if (details.assignee == null) colors.fgSubtle else colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                details.reporter?.let { FactRow("Reporter") { Text(it, style = small, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis) } }
                details.parent?.let { parent ->
                    FactRow(parent.type ?: "Parent") {
                        Row(Modifier.clip(RoundedCornerShape(4.dp)).clickable(role = Role.Button) { openAddress(parent.url) }, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(parent.key, style = textStyle(0.75f, 1.4f, mono = true), color = colors.fg)
                            Text(parent.title, style = small.copy(textDecoration = TextDecoration.Underline), color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
                details.sprint?.let { FactRow("Sprint") { Text(it, style = small, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis) } }
                Excerpt(details.excerpt, title)
            }
        }

        if (tasks.isNotEmpty()) Column {
            HorizontalDivider(color = colors.border)
            tasks.forEach { task ->
                BriefTaskRow(task.id, task, Modifier.heightIn(min = 48.dp)
                    .then(if (canOpenTasks) Modifier.clickable(role = Role.Button) { openTask(task.id) } else Modifier))
            }
        }
        val checked = when (details) {
            is RefDetailsPull -> details.checkedAt to details.stale
            is RefDetailsIssue -> details.checkedAt to null
            is RefDetailsJira -> details.checkedAt to null
            else -> null
        }
        val note = checked?.let { (at, stale) -> (if (stale == true) "Last known · " else "") + "Read ${relativeTimeWords(at, now)}" }
        val reviewable = details is RefDetailsPull || pullState != null || (ref is ResolvedRef.Github && ref.kind == "pull")
        if (reviewPull != null && reviewable) {
            BriefFooter("Review in Kemiri", { reviewPull(href) }, note, "GitHub", { openAddress(href) }, external = true)
        } else BriefFooter(openWords(ref), { openAddress(href) }, note, external = true)
    }
}

@Composable
internal fun BriefFacts(content: @Composable ColumnScope.() -> Unit) {
    val colors = Jarvis.colors
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp), color = colors.bg.copy(alpha = .62f), border = BorderStroke(1.dp, colors.border)) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(9.dp), content = content)
    }
}

/** A state as a pill in its tone (web `.task-status-badge`). */
@Composable
internal fun StateBadge(words: String, tone: TaskStatusTone, modifier: Modifier = Modifier) {
    val color = Jarvis.colors.taskStatus(tone)
    Surface(modifier, shape = RoundedCornerShape(50), color = color.copy(alpha = .12f), contentColor = color, border = BorderStroke(1.dp, color.copy(alpha = .40f))) {
        Row(Modifier.padding(horizontal = 8.dp).heightIn(min = 20.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            TaskStatusDot(tone)
            Text(words, style = textStyle(0.6875f, 1.25f / 0.6875f, weight = 500), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** One fact: its name in a narrow column, then what it says. */
@Composable
private fun FactRow(term: String, content: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(term, Modifier.width(84.dp), style = textStyle(0.8125f, 1.25f / 0.8125f), color = Jarvis.colors.fgSubtle, fontWeight = FontWeight.Normal)
        Box(Modifier.weight(1f)) { content() }
    }
}

/** The start of a description, unless it only repeats the title (a link to a spec named like the ticket). */
@Composable
private fun Excerpt(text: String?, title: String) {
    if (text.isNullOrBlank() || text.trim() == title.trim()) return
    val colors = Jarvis.colors
    Text(text, Modifier.drawBehind { drawLine(colors.border, androidx.compose.ui.geometry.Offset(0f, 0f), androidx.compose.ui.geometry.Offset(0f, size.height), 2.dp.toPx()) }
        .padding(start = 10.dp), style = textStyle(0.8125f, 1.5f), color = colors.fgMuted, maxLines = 3, overflow = TextOverflow.Ellipsis)
}
