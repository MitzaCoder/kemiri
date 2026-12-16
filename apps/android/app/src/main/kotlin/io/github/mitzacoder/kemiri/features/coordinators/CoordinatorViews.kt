package io.github.mitzacoder.kemiri.features.coordinators

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.unit.Dp
import io.github.mitzacoder.kemiri.features.tasks.rememberReducedMotion
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.font.FontWeight
import io.github.mitzacoder.kemiri.ui.theme.mix
import io.github.mitzacoder.kemiri.navigation.*
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.launch

internal val coordinatorColors = linkedMapOf("Slate" to "#7e8ca4", "Violet" to "#9873e1", "Blue" to "#5087dc", "Teal" to "#279c8e", "Amber" to "#ba8036", "Rose" to "#d2688c", "Green" to "#699747")
internal fun coordinatorColor(thread: ThreadSummary?) = Color(0xff000000 or (thread?.color?.takeIf { it in coordinatorColors.values } ?: "#7e8ca4").drop(1).toLong(16))

/**
 * A slow ring that orbits the avatar while its coordinator works, the web switcher's `working` ring. With animations
 * off it stays a still arc.
 */
@Composable internal fun Modifier.workingRing(color: Color, corner: Dp, inset: Dp = 3.dp): Modifier {
    val reducedMotion = rememberReducedMotion()
    val angle = if (reducedMotion) 0f else rememberInfiniteTransition(label = "Working ring").animateFloat(0f, 360f,
        infiniteRepeatable(tween(2800, easing = LinearEasing), RepeatMode.Restart), label = "Working ring angle").value
    return drawWithContent {
        drawContent()
        val edge = 1.5.dp.toPx()
        val out = inset.toPx()
        val radius = corner.toPx() + out
        val ring = Path().apply {
            fillType = PathFillType.EvenOdd
            addRoundRect(RoundRect(-out, -out, size.width + out, size.height + out, CornerRadius(radius)))
            addRoundRect(RoundRect(-out + edge, -out + edge, size.width + out - edge, size.height + out - edge, CornerRadius(radius - edge)))
        }
        val brush = Brush.sweepGradient(0f to Color.Transparent, .5f to Color.Transparent, 1f to color, center = center)
        clipPath(ring) { rotate(angle) { drawCircle(brush, radius = size.maxDimension) } }
    }
}

@Composable internal fun CoordinatorMark(thread: ThreadSummary?, title: String = thread?.title ?: "General", compact: Boolean = false, working: Boolean = false) {
    val tone = androidx.compose.animation.animateColorAsState(coordinatorColor(thread), androidx.compose.animation.core.tween(220)).value
    val label = title.trim().let { if (it.isEmpty()) "?" else String(Character.toChars(it.codePointAt(0))).uppercase() }
    if (compact) {
        Surface(shape = RoundedCornerShape(5.5.dp), color = tone.copy(alpha = .22f), contentColor = tone.mix(Jarvis.colors.fg, 62f)) {
            Box(Modifier.size(18.dp).clearAndSetSemantics { }, contentAlignment = Alignment.Center) {
                Text(label, style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, lineHeight = 10.sp, fontWeight = FontWeight.SemiBold))
            }
        }
        return
    }
    Surface(Modifier.then(if (working) Modifier.workingRing(tone, 12.dp, 2.5.dp) else Modifier), shape = CircleShape, color = tone.copy(alpha = .19f), contentColor = Jarvis.colors.fg, border = BorderStroke(1.dp, tone.copy(alpha = .65f))) {
        Box(Modifier.size(24.dp).clearAndSetSemantics { }, contentAlignment = Alignment.Center) {
            val density = androidx.compose.ui.platform.LocalDensity.current
            Text(label, style = MaterialTheme.typography.labelMedium, fontSize = with(density) { 12.dp.toSp() },
                lineHeight = with(density) { 14.dp.toSp() })
        }
    }
}

@Composable internal fun CoordinatorBadgeMarks(badges: CoordinatorBadges) {
    Row(Modifier.clearAndSetSemantics { }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        if (badges.working) CircularProgressIndicator(Modifier.size(12.dp), strokeWidth = 1.5.dp)
        if (badges.needsYou > 0) Surface(shape = CircleShape, color = Jarvis.colors.warning.copy(alpha = .16f)) {
            Text(badges.needsYou.toString(), Modifier.padding(horizontal = 6.dp, vertical = 2.dp), color = Jarvis.colors.warning, style = MaterialTheme.typography.labelMedium)
        }
        if (badges.unread) Surface(Modifier.size(7.dp), shape = CircleShape, color = Jarvis.colors.accent2) { }
        if (badges.paused) Text("Ⅱ", color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium)
    }
}

@Composable internal fun CoordinatorMessageCard(context: ProjectScreenContext, row: ThreadsMessagesResponseMessagesItem, threads: List<ThreadSummary>, viewing: String? = null) {
    fun thread(id: String) = threads.find { it.id == id }
    fun title(id: String) = thread(id)?.title ?: if (id == MAIN_THREAD_ID) "General" else id
    val outgoing = viewing == row.from
    val peer = if (viewing == row.from) row.to else row.from
    val heading = when {
        viewing == null -> "${title(row.from)} → ${title(row.to)}"
        !outgoing -> "From ${title(peer)}"
        row.kind == "request" -> "You asked ${title(peer)}"
        row.kind == "reply" -> "You replied to ${title(peer)}"
        else -> "You left a note for ${title(peer)}"
    }
    val status = if (row.kind == "request" && row.awaitReply == true && (outgoing || viewing == null)) {
        if (row.replied == true) "Answered" else "Awaiting reply"
    } else null
    Surface(color = Jarvis.colors.surface, shape = RoundedCornerShape(12.dp), border = BorderStroke(1.dp, coordinatorColor(thread(peer)).copy(alpha = .65f))) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 4.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                CoordinatorMark(thread(peer), title(peer))
                TextButton(onClick = { context.navigate(coordinatorRoute(context.route, peer, ChatHighlight.PeerMessage(row.id))) },
                    modifier = Modifier.weight(1f, fill = false).heightIn(min = 48.dp), contentPadding = PaddingValues(horizontal = 4.dp)) {
                    Text(listOfNotNull(heading, status).joinToString(" · "), style = MaterialTheme.typography.labelLarge)
                }
                row.taskId?.let { id -> TextButton(onClick = { context.openTask(id) }, modifier = Modifier.heightIn(min = 48.dp), contentPadding = PaddingValues(horizontal = 6.dp)) { Text(id) } }
            }
            Text(row.text, Modifier.padding(start = 4.dp, end = 4.dp, bottom = 8.dp), style = MaterialTheme.typography.bodyMedium, color = Jarvis.colors.fg)
        }
    }
}

@Composable internal fun CoordinatorMessageFeed(context: ProjectScreenContext, threads: List<ThreadSummary>) {
    val feed = rememberCoordinatorMessages(context, true)
    var expanded by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        TextButton(onClick = { expanded = !expanded }, modifier = Modifier.heightIn(min = 48.dp).semantics { stateDescription = if (expanded) "Expanded" else "Collapsed" }) {
            Text("Between coordinators")
        }
        if (expanded) CoordinatorMessageList(context, threads, feed)
    }
}

@Composable
internal fun CoordinatorMessageList(context: ProjectScreenContext, threads: List<ThreadSummary>, feed: CoordinatorMessages, taskId: String? = null) {
    val scope = rememberCoroutineScope()
    feed.messages.values.sortedWith(compareByDescending<ThreadsMessagesResponseMessagesItem> { it.at }.thenByDescending { it.id }).forEach { row ->
        key(row.id) { CoordinatorMessageCard(context, row, threads) }
    }
    if (feed.loading) Text("Loading messages…", style = MaterialTheme.typography.bodySmall)
    else if (feed.error != null) {
        Text(feed.error.orEmpty(), color = MaterialTheme.colorScheme.error)
        TextButton(onClick = { scope.launch { feed.read(context.backend.client, context.route.projectId, taskId, feed.before) } }) { Text("Retry") }
    } else if (feed.messages.isEmpty()) Text("No coordinator messages yet.", style = MaterialTheme.typography.bodySmall)
    if (!feed.loading && feed.error == null && feed.before != null) TextButton(onClick = {
        scope.launch { feed.read(context.backend.client, context.route.projectId, taskId, feed.before) }
    }) { Text("Earlier messages") }
}
