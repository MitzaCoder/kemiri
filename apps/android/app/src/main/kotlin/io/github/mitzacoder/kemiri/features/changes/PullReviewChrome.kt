package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import io.github.mitzacoder.kemiri.protocol.PullAgentNote
import io.github.mitzacoder.kemiri.protocol.PullDraftAnchor
import io.github.mitzacoder.kemiri.protocol.PullReviewNotesResponse
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.components.LucideIcon
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

/** The agent's own colour in the review: its line, its notes and its Explain pills. */
internal val agentTone: Color @Composable get() = Jarvis.colors.accent3

private val settle = CubicBezierEasing(.2f, .8f, .2f, 1f)

/** What the dock needs from the private draft, and how it reaches the sheets that the draft controls own. */
internal class PullDraftHandle {
    var available by mutableStateOf(false)
    var count by mutableIntStateOf(0)
    /** Null while the draft is still loading. */
    var posting by mutableStateOf<Boolean?>(null)
    /** Whole seconds left to undo; 0 when nothing is held. */
    var holdSeconds by mutableIntStateOf(0)
    /** True while the held review is being sent; there is no undo then. */
    var publishing by mutableStateOf(false)
    var posted by mutableStateOf(false)
    var canComment by mutableStateOf(false)
    var openReview: () -> Unit = {}
    var openComment: (PullDraftAnchor) -> Unit = {}
    var openReply: (String) -> Unit = {}
    var undo: () -> Unit = {}
}

/** One soft pill: tinted, or solid for the one action that finishes the sheet. */
@Composable internal fun PullPill(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, solid: Boolean = false,
                                   enabled: Boolean = true, tint: Color = MaterialTheme.colorScheme.primary, icon: LucideIcon? = null) {
    val onTint = MaterialTheme.colorScheme.onPrimary
    val container = if (solid) tint else tint.copy(alpha = .15f)
    Row(modifier.heightIn(min = 40.dp).clip(RoundedCornerShape(50)).background(if (enabled) container else Jarvis.colors.surface2)
        .clickable(enabled = enabled, role = Role.Button, onClick = onClick).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally)) {
        val content = if (!enabled) Jarvis.colors.fgSubtle else if (solid) onTint else tint
        if (icon != null) LucideGlyph(icon, size = 14.dp, tint = content)
        Text(text, color = content, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

/** A quiet text link; `dim` is for the second choice next to it. */
@Composable internal fun PullLink(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, dim: Boolean = false, enabled: Boolean = true,
                                   tint: Color = MaterialTheme.colorScheme.primary) {
    val color = if (!enabled) Jarvis.colors.fgSubtle else if (dim) Jarvis.colors.fgMuted else tint
    Box(modifier.heightIn(min = 40.dp).clip(RoundedCornerShape(10.dp)).clickable(enabled = enabled, role = Role.Button, onClick = onClick)
        .padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
        Text(text, color = color, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

/** Two or three choices in one rounded track, the chosen one raised. */
@Composable internal fun PullSegmented(options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit,
                                       modifier: Modifier = Modifier, fill: Boolean = false, enabled: (String) -> Boolean = { true }) {
    val colors = Jarvis.colors
    Row(modifier.clip(RoundedCornerShape(50)).background(colors.surface2).padding(3.dp).selectableGroup(), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        for ((value, label) in options) {
            val on = value == selected
            val ok = enabled(value)
            val fillColor by animateColorAsState(if (on) colors.bg else Color.Transparent, tween(200))
            Box(Modifier.heightIn(min = 40.dp).weight(1f, fill = fill).clip(RoundedCornerShape(50)).background(fillColor)
                .selectable(on, enabled = ok, role = Role.RadioButton) { onSelect(value) }.padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
                Text(label, color = if (!ok) colors.fgSubtle else if (on) colors.fg else colors.fgMuted, style = if (fill) MaterialTheme.typography.labelMedium else MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold, maxLines = 1, softWrap = false)
            }
        }
    }
}

/** The one 48 dp bar: back, the file with its chevron, find a file, and More. */
@Composable internal fun PullReviewBar(title: String, position: String, added: Int?, removed: Int?, sinceReview: Boolean, back: () -> Unit,
                                       files: () -> Unit, search: () -> Unit, filesEnabled: Boolean, tabCount: Int, openTabs: () -> Unit,
                                       modifier: Modifier = Modifier, menu: @Composable ColumnScope.(() -> Unit) -> Unit) {
    val colors = Jarvis.colors
    var expanded by remember { mutableStateOf(false) }
    Column(modifier.fillMaxWidth().background(colors.bg.copy(alpha = .92f)).windowInsetsPadding(WindowInsets.statusBars)) {
        Row(Modifier.fillMaxWidth().height(48.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            PullBarButton(Lucide.ArrowLeft, "Back", back)
            Column(Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(12.dp)).clickable(enabled = filesEnabled, role = Role.Button, onClickLabel = "Choose a changed file", onClick = files)
                .padding(horizontal = 6.dp), verticalArrangement = Arrangement.Center) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(title, Modifier.weight(1f, fill = false).semantics { heading() }, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                    LucideGlyph(Lucide.ChevronDown, size = 14.dp, tint = colors.fgMuted)
                }
                Text(buildAnnotatedString {
                    append(position)
                    if (added != null && removed != null) {
                        append(" · ")
                        withStyle(SpanStyle(color = colors.success)) { append("+$added") }
                        append(" ")
                        withStyle(SpanStyle(color = colors.danger)) { append("−$removed") }
                    }
                    if (sinceReview) { append(" · "); withStyle(SpanStyle(color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold)) { append("since my review") } }
                }, style = MaterialTheme.typography.labelSmall, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (tabCount >= 2) Box(Modifier.size(40.dp).clip(RoundedCornerShape(14.dp)).clickable(role = Role.Button, onClick = openTabs)
                .semantics { contentDescription = "Open files, $tabCount tabs" }, contentAlignment = Alignment.Center) {
                Box(Modifier.size(24.dp).border(1.5.dp, colors.fgMuted, RoundedCornerShape(6.dp)), contentAlignment = Alignment.Center) {
                    Text(tabCount.toString(), style = MaterialTheme.typography.labelSmall)
                }
            }
            PullBarButton(Lucide.Search, "Find a file", search, enabled = filesEnabled)
            Box {
                PullBarButton(Lucide.MoreHorizontal, "More", { expanded = true })
                DropdownMenu(expanded, { expanded = false }) { menu { expanded = false } }
            }
        }
    }
}

@Composable private fun PullBarButton(icon: LucideIcon, label: String, onClick: () -> Unit, enabled: Boolean = true) {
    Box(Modifier.size(width = 40.dp, height = 48.dp).clip(RoundedCornerShape(14.dp)).clickable(enabled = enabled, role = Role.Button, onClick = onClick)
        .semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
        LucideGlyph(icon, size = 20.dp, tint = if (enabled) Jarvis.colors.fg else Jarvis.colors.fgSubtle)
    }
}

@Composable internal fun PullMenuItem(label: String, icon: LucideIcon, onClick: () -> Unit, enabled: Boolean = true, checked: Boolean? = null, detail: String? = null) {
    DropdownMenuItem(text = { Text(label) }, leadingIcon = { LucideGlyph(icon, size = 18.dp, tint = Jarvis.colors.fgMuted) }, enabled = enabled, onClick = onClick,
        trailingIcon = if (checked == true) { { LucideGlyph(Lucide.Check, size = 16.dp, tint = MaterialTheme.colorScheme.primary) } }
        else if (detail != null) { { Text(detail, color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium) } } else null,
        modifier = if (checked != null) Modifier.semantics { stateDescription = if (checked) "On" else "Off" } else Modifier)
}

/** The floating dock: file stepping and Viewed on the left, Ask and Review on the right. */
@Composable internal fun PullReviewDock(index: Int, total: Int, viewed: Boolean?, viewedEnabled: Boolean, previous: () -> Unit, next: () -> Unit,
                                        onViewed: (Boolean) -> Unit, ask: () -> Unit, askDot: Boolean, review: PullDraftHandle, modifier: Modifier = Modifier) {
    val colors = Jarvis.colors
    val shape = RoundedCornerShape(26.dp)
    Row(modifier.fillMaxWidth().height(52.dp).shadow(14.dp, shape, ambientColor = colors.shadow, spotColor = colors.shadow).clip(shape)
        .background(colors.bgElev).border(1.dp, colors.fg.copy(alpha = .07f), shape).padding(horizontal = 5.dp), verticalAlignment = Alignment.CenterVertically) {
        if (review.holdSeconds > 0 || review.publishing) {
            PullHold(review.holdSeconds, review.publishing, review.undo)
            return@Row
        }
        DockStep(Lucide.ChevronLeft, "Previous file", previous, index > 0)
        if (viewed != null) ViewedToggle(viewed, viewedEnabled, onViewed)
        DockStep(Lucide.ChevronRight, "Next file", next, index + 1 < total)
        Spacer(Modifier.weight(1f))
        Box(Modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(14.dp)).clickable(role = Role.Button, onClickLabel = "Ask the private reader", onClick = ask).padding(horizontal = 8.dp),
            contentAlignment = Alignment.Center) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Box { LucideGlyph(Lucide.MessageSquare, size = 17.dp, tint = colors.fg); if (askDot) Box(Modifier.align(Alignment.TopEnd).offset(3.dp, (-2).dp).size(7.dp).clip(CircleShape).background(agentTone)) }
                Text("Ask", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
            }
        }
        if (review.available) ReviewButton(review)
    }
}

@Composable private fun DockStep(icon: LucideIcon, label: String, onClick: () -> Unit, enabled: Boolean) {
    Box(Modifier.size(width = 40.dp, height = 48.dp).clip(RoundedCornerShape(14.dp)).clickable(enabled = enabled, role = Role.Button, onClick = onClick)
        .semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
        LucideGlyph(icon, size = 20.dp, tint = if (enabled) Jarvis.colors.fg else Jarvis.colors.fgSubtle.copy(alpha = .5f))
    }
}

/** Viewed never moves to the next file; the tick fills and settles. */
@Composable private fun ViewedToggle(viewed: Boolean, enabled: Boolean, onViewed: (Boolean) -> Unit) {
    val colors = Jarvis.colors
    val fill by animateColorAsState(if (viewed) colors.success else Color.Transparent, tween(280))
    val ring by animateColorAsState(if (viewed) colors.success else colors.fgSubtle, tween(280))
    val pop by animateFloatAsState(if (viewed) 1.06f else 1f, spring(dampingRatio = .45f, stiffness = Spring.StiffnessMedium))
    Row(Modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(14.dp)).toggleableViewed(viewed, enabled, onViewed).padding(start = 5.dp, end = 7.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(20.dp).scale(pop).clip(CircleShape).background(fill).border(1.6.dp, ring, CircleShape), contentAlignment = Alignment.Center) {
            if (viewed) LucideGlyph(Lucide.Check, size = 13.dp, tint = colors.bg, strokeWidth = 3f)
        }
        Text("Viewed", color = if (viewed) colors.fg else colors.fgMuted, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
    }
}

private fun Modifier.toggleableViewed(viewed: Boolean, enabled: Boolean, onViewed: (Boolean) -> Unit) =
    this.semantics { role = Role.Checkbox; stateDescription = if (viewed) "Viewed" else "Not viewed" }.clickable(enabled = enabled, role = Role.Checkbox, onClickLabel = if (viewed) "Mark as not viewed" else "Mark as viewed") { onViewed(!viewed) }

@Composable private fun ReviewButton(review: PullDraftHandle) {
    val primary = MaterialTheme.colorScheme.primary
    val count = review.count
    val bump = remember { androidx.compose.animation.core.Animatable(1f) }
    LaunchedEffect(count) { if (count > 0) { bump.snapTo(1.5f); bump.animateTo(1f, spring(dampingRatio = .4f, stiffness = Spring.StiffnessMedium)) } }
    val label = when { review.posted && count == 0 -> "Posted"; else -> "Review" }
    Row(Modifier.padding(start = 2.dp).height(40.dp).clip(RoundedCornerShape(20.dp)).background(primary.copy(alpha = .16f))
        .clickable(role = Role.Button, onClickLabel = "Open your review", onClick = review.openReview)
        .semantics { contentDescription = "Your review, $count draft comments, posting ${if (review.posting == true) "on" else "off"}" }.padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        if (review.posted && count == 0) LucideGlyph(Lucide.Check, size = 14.dp, tint = primary)
        else if (review.posting == false) LucideGlyph(Lucide.Lock, size = 13.dp, tint = primary.copy(alpha = .8f))
        Text(label, color = primary, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, maxLines = 1)
        if (count > 0) Box(Modifier.scale(bump.value).defaultMinSize(minWidth = 18.dp, minHeight = 18.dp).clip(RoundedCornerShape(9.dp)).background(primary).padding(horizontal = 5.dp), contentAlignment = Alignment.Center) {
            Text(count.toString(), color = MaterialTheme.colorScheme.onPrimary, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
        }
    }
}

/** "Posting in 8 s · Undo", with a ring that drains over the ten seconds. */
@Composable private fun PullHold(seconds: Int, publishing: Boolean, undo: () -> Unit) {
    val colors = Jarvis.colors
    val primary = MaterialTheme.colorScheme.primary
    val progress by animateFloatAsState(seconds / 10f, tween(1000, easing = LinearEasing))
    Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Canvas(Modifier.size(26.dp)) {
            val stroke = Stroke(3.dp.toPx(), cap = StrokeCap.Round)
            val inset = 1.5.dp.toPx()
            val arcSize = Size(size.width - inset * 2, size.height - inset * 2)
            drawArc(colors.surface2, 0f, 360f, false, Offset(inset, inset), arcSize, style = stroke)
            drawArc(primary, -90f, 360f * progress, false, Offset(inset, inset), arcSize, style = stroke)
        }
        Text(if (publishing || seconds <= 0) "Posting…" else "Posting in $seconds s", Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
            style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
        PullPill("Undo", undo, enabled = !publishing && seconds > 0)
    }
}

/** What a tapped line offers: Comment, Ask and Copy, right above the dock. */
@Composable internal fun PullLineBar(visible: Boolean, lineNumber: Int?, canComment: Boolean, canAsk: Boolean, comment: () -> Unit, ask: () -> Unit,
                                     copy: () -> Unit, close: () -> Unit, modifier: Modifier = Modifier) {
    val colors = Jarvis.colors
    val shape = RoundedCornerShape(21.dp)
    var shown by remember { mutableStateOf(lineNumber) }
    if (lineNumber != null) shown = lineNumber
    AnimatedVisibility(visible && lineNumber != null, modifier, enter = fadeIn(tween(220)) + slideInVertically(tween(300, easing = settle)) { it / 2 },
        exit = fadeOut(tween(150)) + slideOutVertically(tween(150)) { it / 2 }) {
        Row(Modifier.height(44.dp).shadow(12.dp, shape, ambientColor = colors.shadow, spotColor = colors.shadow).clip(shape).background(colors.bgElev)
            .border(1.dp, colors.fg.copy(alpha = .07f), shape).padding(start = 14.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Line ${lineNumber ?: shown}", color = colors.fgMuted, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(end = 4.dp))
            if (canComment) PullLink("Comment", comment)
            if (canAsk) PullLink("Ask", ask)
            PullLink("Copy", copy)
            Box(Modifier.size(40.dp).clip(CircleShape).clickable(role = Role.Button, onClick = close).semantics { contentDescription = "Clear the line" }, contentAlignment = Alignment.Center) {
                LucideGlyph(Lucide.X, size = 15.dp, tint = colors.fgMuted)
            }
        }
    }
}

/** A notice that belongs above the code: one line, no card. */
@Composable internal fun PullNoticeLine(text: String, error: Boolean = false, retry: (() -> Unit)? = null) {
    val tone = if (error) MaterialTheme.colorScheme.error else Jarvis.colors.fgMuted
    Row(Modifier.fillMaxWidth().heightIn(min = 36.dp).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LucideGlyph(if (error) Lucide.CircleAlert else Lucide.Info, size = 15.dp, tint = tone)
        Text(text, Modifier.weight(1f), color = tone, style = MaterialTheme.typography.bodySmall)
        if (retry != null) PullLink("Retry", retry)
    }
}

/** A slim rail beside the code: a coloured edge and a soft fill, never an outline. */
@Composable internal fun PullRail(color: Color, modifier: Modifier = Modifier, inset: Dp = 40.dp, content: @Composable ColumnScope.() -> Unit) {
    val density = androidx.compose.ui.platform.LocalDensity.current
    val edge = with(density) { 2.dp.toPx() }
    Column(modifier.fillMaxWidth().padding(start = inset, end = 10.dp, top = 4.dp, bottom = 6.dp)
        .clip(RoundedCornerShape(4.dp, 12.dp, 12.dp, 4.dp)).background(Jarvis.colors.surface)
        .drawBehind { drawRect(color, Offset.Zero, Size(edge, size.height)) }.padding(start = 11.dp, end = 11.dp, top = 7.dp, bottom = 6.dp), content = content)
}

@Composable internal fun PullAgentNoteRail(note: PullAgentNote, busy: Boolean, action: (String) -> Unit) {
    val tone = agentTone
    PullRail(tone) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            LucideGlyph(if (note.status == "accepted") Lucide.Check else Lucide.Sparkles, size = 12.dp, tint = tone)
            Text(if (note.status == "accepted") "Added to your private draft" else "Agent note", color = tone, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
            if (note.status != "accepted") Text("private", color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium)
        }
        if (note.status != "accepted") {
            Text(note.comment, Modifier.padding(top = 3.dp), style = MaterialTheme.typography.bodySmall)
            Row(Modifier.offset(x = (-8).dp)) {
                PullLink("Add to draft", { action("accept") }, enabled = !busy)
                PullLink("Dismiss", { action("dismiss") }, dim = true, enabled = !busy)
            }
        }
    }
}

/** The pill at the end of a hunk's first changed line. */
@Composable internal fun ExplainPill(onClick: () -> Unit) {
    val tone = agentTone
    Row(Modifier.padding(top = 1.dp, end = 8.dp).height(20.dp).clip(RoundedCornerShape(50)).background(tone.copy(alpha = .13f))
        .clickable(role = Role.Button, onClickLabel = "Explain this change", onClick = onClick).padding(start = 6.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        LucideGlyph(Lucide.Sparkles, size = 10.dp, tint = tone)
        Text("Explain", color = tone, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

/**
 * The agent pre-read as one line above the code. Closed it says what it is; opened it names where the code is sent;
 * once read it gives this file's place in the suggested order and why.
 */
@Composable internal fun PullAgentLine(response: PullReviewNotesResponse, path: String?, fileCount: Int, busy: Boolean, canStart: Boolean, start: () -> Unit, openRead: () -> Unit) {
    val tone = agentTone
    val read = response.read
    var open by remember { mutableStateOf(false) }
    val running = read?.status == "running"
    val pulse by rememberInfiniteTransition(label = "pre-read").animateFloat(1f, .35f,
        androidx.compose.animation.core.infiniteRepeatable(tween(700, easing = LinearEasing), androidx.compose.animation.core.RepeatMode.Reverse), label = "pulse")
    val ready = read?.status == "ready" && !response.stale
    Column(Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, bottom = 6.dp).clip(RoundedCornerShape(14.dp)).background(tone.copy(alpha = .08f))) {
        if (ready) {
            val rank = read!!.risks.indexOfFirst { it.path == path }
            Row(Modifier.fillMaxWidth().heightIn(min = 40.dp).clickable(role = Role.Button, onClickLabel = "Open the read order", onClick = openRead).padding(start = 11.dp, end = 10.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                LucideGlyph(Lucide.Sparkles, size = 15.dp, tint = tone)
                Text(if (rank >= 0) "Read this ${ordinal(rank + 1)}" else "Low risk", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, maxLines = 1)
                Text(if (rank >= 0) read.risks[rank].reason else "The agent left no notes here.", Modifier.weight(1f), color = Jarvis.colors.fgMuted,
                    style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                LucideGlyph(Lucide.ChevronRight, size = 15.dp, tint = Jarvis.colors.fgMuted)
            }
        } else if (running) {
            Row(Modifier.fillMaxWidth().heightIn(min = 40.dp).padding(start = 11.dp, end = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                LucideGlyph(Lucide.Sparkles, Modifier.scale(.86f + .14f * pulse), size = 15.dp, tint = tone.copy(alpha = pulse))
                Text("Reading $fileCount changed ${if (fileCount == 1) "file" else "files"}…", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
            }
            LinearProgressIndicator(Modifier.padding(start = 37.dp, end = 12.dp, bottom = 9.dp).fillMaxWidth().height(2.dp), color = tone, trackColor = Color.Transparent)
        } else {
            val failed = read?.status == "failed"
            val chevron by animateFloatAsState(if (open) 180f else 0f, tween(300))
            Row(Modifier.fillMaxWidth().heightIn(min = 40.dp).clickable(role = Role.Button, onClickLabel = if (open) "Close" else "Open") { open = !open }.padding(start = 11.dp, end = 10.dp)
                .semantics { stateDescription = if (open) "Open" else "Closed" }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                LucideGlyph(Lucide.Sparkles, size = 15.dp, tint = tone)
                Text(if (failed) "Pre-read did not finish" else if (response.stale && read != null) "Pre-read is out of date" else "Pre-read with agent", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, maxLines = 1)
                Text("private", Modifier.weight(1f), color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall, maxLines = 1)
                LucideGlyph(Lucide.ChevronDown, Modifier.rotate(chevron), size = 15.dp, tint = Jarvis.colors.fgMuted)
            }
            AnimatedVisibility(open, enter = expandVertically(tween(340, easing = settle)) + fadeIn(), exit = shrinkVertically(tween(240)) + fadeOut()) {
                Column(Modifier.padding(start = 37.dp, end = 12.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (failed) Text(read?.error.orEmpty(), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                    if (response.stale && read != null) Text("A newer version is available. Refresh, then read again.", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
                    Text(response.model?.let { "Changed code is sent to $it. Nothing runs and nothing is posted." } ?: "Configure a worker model first.", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
                    PullPill("Start pre-read", start, enabled = !busy && canStart && response.model != null, tint = tone, icon = Lucide.Sparkles)
                }
            }
        }
    }
}

internal fun ordinal(n: Int): String = n.toString() + when { n % 100 in 11..13 -> "th"; n % 10 == 1 -> "st"; n % 10 == 2 -> "nd"; n % 10 == 3 -> "rd"; else -> "th" }
