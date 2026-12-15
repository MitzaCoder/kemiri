package io.github.mitzacoder.kemiri.navigation

import androidx.compose.ui.draw.clip
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import io.github.mitzacoder.kemiri.features.tasks.laterReturnLabel
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.mix

/** The warm one-line Needs you panel, shared by the drawer and the expanded tablet sidebar. */
@Composable
internal fun NeedsYou(
    links: List<ProjectAttentionLink>,
    navigate: (Destination) -> Unit,
    later: Boolean = false,
    onLater: ((ProjectAttentionLink) -> Unit)? = null,
    canLater: (ProjectAttentionLink) -> Boolean = { true },
) {
    if (links.isEmpty()) return
    val colors = Jarvis.colors
    var expanded by remember { mutableStateOf(false) }
    val total = links.sumOf { it.action.count }
    val small = MaterialTheme.typography.labelSmall.copy(fontSize = 12.5.sp, lineHeight = 16.sp)
    Surface(
        Modifier.fillMaxWidth().padding(top = 2.dp, bottom = 6.dp),
        shape = RoundedCornerShape(10.dp),
        color = colors.warning.mix(colors.surface, 8f),
    ) {
        Column(Modifier.padding(2.dp)) {
            Row(Modifier.fillMaxWidth().height(28.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (later) "Later" else "Needs you",
                    Modifier.weight(1f),
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 12.sp, lineHeight = 16.sp,
                        fontWeight = FontWeight(650), letterSpacing = if (later) .04.em else 0.em),
                    color = if (later) colors.fgMuted else colors.warning.mix(colors.fg, 62f),
                )
                AttentionCountPill(total, if (later) AttentionNumberTone.Calm else AttentionNumberTone.Warn)
            }
            (if (expanded) links else links.take(3)).forEach { link ->
                NeedsYouRow(link, navigate, onLater, canLater(link))
            }
            if (links.size > 3) {
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 44.dp).clip(RoundedCornerShape(8.dp))
                        .clickable(role = Role.Button, onClickLabel = if (expanded) "Show fewer" else "Show more") { expanded = !expanded }
                        .padding(horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Box(Modifier.size(14.dp).graphicsLayer { rotationZ = if (expanded) 90f else 0f }, contentAlignment = Alignment.Center) {
                        LucideGlyph(Lucide.ChevronRight, size = 14.dp, tint = colors.fgSubtle)
                    }
                    Text(if (expanded) "Show less" else "${links.size - 3} more", style = small, color = colors.fgMuted)
                }
            }
        }
    }
}

@Composable
private fun NeedsYouRow(link: ProjectAttentionLink, navigate: (Destination) -> Unit, onLater: ((ProjectAttentionLink) -> Unit)?, laterAllowed: Boolean) {
    val colors = Jarvis.colors
    val kind = link.action.kind
    val review = kind == AttentionKind.Review
    val handleLater = if (onLater != null && laterAllowed && attentionCanLater(link)) onLater else null
    val canLater = handleLater != null
    val open = {
        val chat = Destination.Chat(link.backendKey, link.projectId, threadId = link.action.threadId)
        navigate(link.action.pullRef?.let { Destination.Panel(chat, PanelTab.PullRequests, pullRef = it) }
            ?: link.action.taskId?.let { Destination.Task(chat, it) } ?: chat)
    }
    val returnLabel = link.pull?.later?.let(::laterReturnLabel)
    val label = buildAnnotatedString {
        withStyle(SpanStyle(color = if (review) colors.fgMuted else colors.fg, fontWeight = if (review) FontWeight.Medium else FontWeight.SemiBold, fontSize = 13.5.sp)) {
            append(if (returnLabel == null) link.action.label else "#${link.pull.number}")
        }
        append("  ")
        withStyle(SpanStyle(color = colors.fgMuted, fontWeight = FontWeight.Normal, fontSize = 12.5.sp)) {
            append(returnLabel ?: link.projectName)
        }
    }
    val description = listOfNotNull(link.action.label, returnLabel, link.projectName, link.backendName).joinToString(", ")
    val interaction = if (canLater) Modifier.combinedClickable(
        role = Role.Button, onClickLabel = "Open ${link.action.label}", onLongClickLabel = "Later",
        onLongClick = { handleLater(link) }, onClick = open,
    ) else Modifier.clickable(role = Role.Button, onClickLabel = "Open ${link.action.label}", onClick = open)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).heightIn(min = 44.dp).clip(RoundedCornerShape(8.dp)).then(interaction)
                .semantics { contentDescription = description }
                .padding(start = 8.dp, end = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(Modifier.size(15.dp), contentAlignment = Alignment.Center) {
                LucideGlyph(attentionIcon(kind), size = 15.dp, tint = if (review) colors.fgMuted else colors.warning.mix(colors.fg, 62f))
            }
            Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium.copy(lineHeight = 18.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (canLater) {
            Box(
                Modifier.size(44.dp).clip(RoundedCornerShape(6.dp))
                    .clickable(role = Role.Button, onClickLabel = "Later for ${link.action.label}") { handleLater(link) }
                    .semantics { contentDescription = "Later: ${link.action.label} in ${link.projectName}" },
                contentAlignment = Alignment.Center,
            ) { LucideGlyph(Lucide.Clock, size = 14.dp, tint = colors.fgSubtle) }
        }
    }
}
