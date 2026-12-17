package io.github.mitzacoder.kemiri.features.panels

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.components.LucideIcon
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.delay

/**
 * The pieces of the Info tab's "Glance" page, drawn as on the web: a calm page of headings, rows that open in place and a
 * context block with its bar. Pure presentation lives in `GlancePresentation.kt`.
 */

private val glanceEase = CubicBezierEasing(0.2f, 0.7f, 0.2f, 1f)

/** A section heading with an optional note at the right, as the web's `.h`. */
@Composable internal fun GlanceHeading(title: String, note: String? = null, modifier: Modifier = Modifier, trailing: @Composable () -> Unit = {}) {
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = Jarvis.colors.fgMuted, maxLines = 1)
        if (note != null) Text(note, Modifier.weight(1f), style = MaterialTheme.typography.labelMedium, color = Jarvis.colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = androidx.compose.ui.text.style.TextAlign.End)
        else Spacer(Modifier.weight(1f))
        trailing()
    }
}

/** Opens and closes in place: grows from nothing and fades, so what is below slides rather than jumps. */
@Composable internal fun GlanceFold(open: Boolean, content: @Composable ColumnScope.() -> Unit) {
    AnimatedVisibility(
        open,
        enter = expandVertically(tween(320, easing = glanceEase)) + fadeIn(tween(220)),
        exit = shrinkVertically(tween(280, easing = glanceEase)) + fadeOut(tween(160)),
    ) { Column(content = content) }
}

/**
 * A line of the page that opens in place: icon, label, value and chevron. [plain] titles it in the text colour with the
 * value at the right (the "What the model is given" rows); otherwise the label is muted and the value follows it.
 */
@Composable internal fun GlanceRow(
    icon: LucideIcon,
    label: String,
    value: String,
    stateKey: String,
    tone: GlanceTone = GlanceTone.Neutral,
    plain: Boolean = false,
    labelWidth: Dp? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    var open by rememberSaveable(stateKey) { mutableStateOf(false) }
    val colors = Jarvis.colors
    val iconTint = when (tone) { GlanceTone.Warn -> colors.warning; GlanceTone.Good -> colors.success; GlanceTone.Neutral -> colors.fgMuted }
    Column {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(10.dp))
                .clickable(onClickLabel = if (open) "Close $label" else "Open $label") { open = !open }
                .semantics(mergeDescendants = true) { contentDescription = "$label: $value" }
                .padding(horizontal = 6.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            LucideGlyph(icon, size = 18.dp, tint = iconTint)
            if (plain) {
                Text(label, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = colors.fg)
                Text(value, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = androidx.compose.ui.text.style.TextAlign.End)
            } else {
                Text(label, if (labelWidth != null) Modifier.width(labelWidth) else Modifier, style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                Text(value, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium)
            }
            val turn by animateFloatAsState(if (open) 90f else 0f, tween(250), label = "chevron")
            LucideGlyph(Lucide.ChevronRight, Modifier.rotate(turn), size = 16.dp, tint = colors.fgSubtle)
        }
        GlanceFold(open) { Column(Modifier.padding(start = 34.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp), content = content) }
    }
}

/** A smaller line inside an opened row (a file, a skill) that opens in place to show more. */
@Composable internal fun GlanceItem(stateKey: String, head: @Composable RowScope.() -> Unit, content: (@Composable ColumnScope.() -> Unit)? = null) {
    var open by rememberSaveable(stateKey) { mutableStateOf(false) }
    Column {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 40.dp).clip(RoundedCornerShape(8.dp))
                .then(if (content != null) Modifier.clickable(onClickLabel = if (open) "Close" else "Open") { open = !open } else Modifier),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (content != null) {
                val turn by animateFloatAsState(if (open) 90f else 0f, tween(250), label = "chevron")
                LucideGlyph(Lucide.ChevronRight, Modifier.rotate(turn), size = 14.dp, tint = Jarvis.colors.fgSubtle)
            } else Spacer(Modifier.width(14.dp))
            head()
        }
        if (content != null) GlanceFold(open) { Column(Modifier.padding(start = 22.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp), content = content) }
    }
}

/** A small copy button that shows a tick for a moment, like the web's. */
@Composable internal fun GlanceCopy(label: String, onCopy: () -> Unit) {
    var done by remember { mutableStateOf(false) }
    LaunchedEffect(done) { if (done) { delay(1300); done = false } }
    Box(
        Modifier.size(40.dp).clip(RoundedCornerShape(8.dp)).clickable(onClickLabel = label) { onCopy(); done = true }
            .semantics { contentDescription = if (done) "Copied" else label },
        contentAlignment = Alignment.Center,
    ) { LucideGlyph(if (done) Lucide.Check else Lucide.Copy, size = 16.dp, tint = if (done) Jarvis.colors.success else Jarvis.colors.fgMuted) }
}

/** The page's opening: a colour dot and the name with its kind, the area as a sentence, the model and where it works. */
@Composable internal fun GlanceHeader(
    name: String, color: Color, kind: String, area: String?, model: String?, thinking: String?,
    paths: List<Triple<String, String, String>>, onCopy: (String, String) -> Unit,
) {
    val colors = Jarvis.colors
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.size(10.dp).clip(CircleShape).background(color))
            Text(name, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Surface(shape = CircleShape, color = colors.surface) {
                Text(kind, Modifier.padding(horizontal = 8.dp, vertical = 2.dp), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Medium, color = colors.fgMuted)
            }
        }
        area?.let { Text(it.ifBlank { "No area set" }, style = MaterialTheme.typography.bodyMedium, color = colors.fgMuted) }
        model?.let { Text(it + (thinking?.let { t -> " · $t" } ?: ""), Modifier.padding(top = 5.dp), style = MaterialTheme.typography.bodySmall, color = colors.fgMuted) }
        paths.forEachIndexed { index, (label, short, full) ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (index > 0) Text("works in ", style = MaterialTheme.typography.bodySmall, color = colors.fgSubtle)
                Text(short, Modifier.weight(1f, fill = false), fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace, style = MaterialTheme.typography.bodySmall, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                GlanceCopy("Copy the ${label.lowercase()} path") { onCopy(label, full) }
            }
        }
    }
}

/** The bar: the filled part draws itself in on the first view, the soft and the firm limit are ticks. */
@Composable internal fun GlanceMeter(view: ContextBlockView) {
    val colors = Jarvis.colors
    var target by remember { mutableStateOf(0f) }
    LaunchedEffect(view.percent) { target = (view.percent / 100).toFloat() }
    val fill by animateFloatAsState(target, tween(1100, easing = glanceEase), label = "context-fill")
    Box(Modifier.fillMaxWidth().height(16.dp).semantics { contentDescription = "Context used: ${view.tokens} of ${view.window} tokens (${view.percentLabel})" }) {
        Canvas(Modifier.fillMaxSize()) {
            val barTop = (size.height - 10.dp.toPx()) / 2
            val barHeight = 10.dp.toPx()
            val radius = CornerRadius(barHeight / 2)
            drawRoundRect(colors.surface2, Offset(0f, barTop), androidx.compose.ui.geometry.Size(size.width, barHeight), radius)
            if (fill > 0f) drawRoundRect(
                Brush.horizontalGradient(listOf(colors.accent2, lerp(colors.accent2, colors.accent3, 0.55f)), endX = size.width * fill.coerceAtLeast(0.01f)),
                Offset(0f, barTop), androidx.compose.ui.geometry.Size(size.width * fill, barHeight), radius,
            )
            view.marks.forEach { mark ->
                val x = (mark.percent / 100).toFloat() * size.width
                drawRoundRect(
                    if (mark.hard) colors.fg.copy(alpha = .7f) else colors.fgSubtle,
                    Offset(x - 1.dp.toPx(), 1.dp.toPx()), androidx.compose.ui.geometry.Size(2.dp.toPx(), size.height - 2.dp.toPx()), CornerRadius(1.dp.toPx()),
                )
            }
        }
    }
}

/** The marks' names under the bar: the soft one ends before its tick, the firm one starts after its own. */
@Composable internal fun GlanceMarkLabels(marks: List<ContextMark>) {
    if (marks.isEmpty()) return
    Layout(
        content = { marks.forEach { Text(it.label, style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted, maxLines = 1, softWrap = false) } },
        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
    ) { measurables, constraints ->
        val placeables = measurables.map { it.measure(Constraints()) }
        val width = constraints.maxWidth
        val gap = 6.dp.roundToPx()
        layout(width, placeables.maxOfOrNull { it.height } ?: 0) {
            placeables.forEachIndexed { index, placeable ->
                val mark = marks[index]
                val tick = (mark.percent / 100 * width).toInt()
                val x = when {
                    mark.hard -> if (mark.percent > 78) width - placeable.width else tick + gap
                    mark.percent < 28 || index > 0 -> tick + gap
                    else -> tick - gap - placeable.width
                }
                placeable.place(x.coerceIn(0, (width - placeable.width).coerceAtLeast(0)), 0)
            }
        }
    }
}

/** The inline question behind "Summarise now": what to keep, optional, then Cancel or Summarise. */
@Composable internal fun GlanceSummariseForm(open: Boolean, instructions: String, onInstructions: (String) -> Unit, busy: Boolean, onCancel: () -> Unit, onSubmit: () -> Unit) {
    GlanceFold(open) {
        Column(Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Earlier messages are replaced by a summary. What should it keep? (optional)", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
            OutlinedTextField(
                instructions, onInstructions, Modifier.fillMaxWidth().semantics { contentDescription = "What the summary should keep" },
                placeholder = { Text("Keep the deploy details and the open questions.") }, minLines = 2, maxLines = 6, shape = RoundedCornerShape(10.dp),
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClickLabel = "Cancel") { onCancel() }.heightIn(min = 40.dp).padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                    Text("Cancel", style = MaterialTheme.typography.labelLarge, color = Jarvis.colors.fgMuted)
                }
                Spacer(Modifier.width(8.dp))
                Surface(
                    onClick = onSubmit, enabled = !busy, shape = CircleShape, color = MaterialTheme.colorScheme.primary, contentColor = MaterialTheme.colorScheme.onPrimary,
                    modifier = Modifier.heightIn(min = 40.dp),
                ) { Box(Modifier.padding(horizontal = 18.dp), contentAlignment = Alignment.Center) { Text("Summarise", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold) } }
            }
        }
    }
}

/** The numbers, two to a row, each rising in a moment after the one before. */
@Composable internal fun GlanceNumbers(numbers: List<GlanceNumber>, since: String?, facts: List<String>, activity: ActivityView? = null, tools: List<ToolBar> = emptyList()) {
    var fact by rememberSaveable(facts.size) { mutableStateOf(0) }
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        GlanceHeading("By the numbers", since)
        numbers.chunked(2).forEachIndexed { row, pair ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                pair.forEachIndexed { column, number ->
                    var shown by remember { mutableStateOf(false) }
                    LaunchedEffect(Unit) { delay(((row * 2 + column) * 45).toLong()); shown = true }
                    val alpha by animateFloatAsState(if (shown) 1f else 0f, tween(600, easing = glanceEase), label = "number")
                    Column(Modifier.weight(1f).graphicsLayer { this.alpha = alpha; translationY = (1f - alpha) * 6.dp.toPx() }) {
                        Text(number.value, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, maxLines = 1)
                        Text(number.label, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
                    }
                }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
        if (activity != null || tools.isNotEmpty()) GlanceDuo(activity, tools)
        if (facts.isNotEmpty()) {
            val current = facts[fact % facts.size]
            Surface(
                onClick = { if (facts.size > 1) fact = (fact + 1) % facts.size }, shape = RoundedCornerShape(12.dp), color = Jarvis.colors.surface,
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Another fact. $current" },
            ) {
                Row(Modifier.padding(horizontal = 10.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    LucideGlyph(Lucide.Sparkles, Modifier.padding(top = 2.dp), size = 16.dp, tint = MaterialTheme.colorScheme.primary)
                    AnimatedContent(current, transitionSpec = { fadeIn(tween(250)) togetherWith fadeOut(tween(200)) }, label = "fact") {
                        Text(it, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
                    }
                }
            }
        }
    }
}

/** The thin bar of what the system prompt is made of, with its legend. */
@OptIn(ExperimentalLayoutApi::class)
@Composable internal fun GlancePromptBar(makeup: PromptMakeup) {
    val colors = Jarvis.colors
    fun color(key: PromptPartKey) = when (key) {
        PromptPartKey.Own -> colors.accent2
        PromptPartKey.Instructions -> colors.accent4
        PromptPartKey.Skills -> colors.accent1
        PromptPartKey.Model -> colors.accent3
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth().height(6.dp).clip(CircleShape), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            makeup.parts.forEach { part -> Box(Modifier.weight(part.tokens.toFloat()).fillMaxSize().background(color(part.key))) }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            makeup.parts.forEach { part ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(Modifier.size(8.dp).clip(RoundedCornerShape(3.dp)).background(color(part.key)))
                    Text("${part.label} ${io.github.mitzacoder.kemiri.features.status.toFixed(part.tokens / 1000.0, 1)}k", style = MaterialTheme.typography.labelSmall, color = colors.fgMuted)
                }
            }
        }
    }
}

/** The spinner and words of a summary under way. */
@Composable internal fun GlanceBusyNote(text: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
        Text(text, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
    }
}

/** Requests a day as bars, and the most used tools as bars: each grows in from its base. */
@Composable internal fun GlanceDuo(activity: ActivityView?, tools: List<ToolBar>) {
    val colors = Jarvis.colors
    val primary = MaterialTheme.colorScheme.primary
    Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
        if (activity != null) Column(Modifier.semantics { contentDescription = activity.peak }) {
            Text("Requests a day · last 30 days", style = MaterialTheme.typography.labelMedium, color = colors.fgMuted, modifier = Modifier.padding(bottom = 8.dp))
            val grow by animateFloatAsState(1f, tween(700, easing = glanceEase), label = "activity")
            Canvas(Modifier.fillMaxWidth().height(40.dp)) {
                val gap = 2.dp.toPx()
                val width = (size.width - gap * (activity.bars.size - 1)) / activity.bars.size
                activity.bars.forEachIndexed { index, bar ->
                    val height = size.height * bar.height * grow
                    drawRoundRect(primary.copy(alpha = if (bar.peak) 1f else .3f), Offset(index * (width + gap), size.height - height), androidx.compose.ui.geometry.Size(width, height), CornerRadius(2.dp.toPx()))
                }
            }
            Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(activity.from, style = MaterialTheme.typography.labelSmall, color = colors.fgMuted)
                Text(activity.peak, Modifier.weight(1f), style = MaterialTheme.typography.labelSmall, color = colors.fgMuted, textAlign = androidx.compose.ui.text.style.TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(activity.to, style = MaterialTheme.typography.labelSmall, color = colors.fgMuted)
            }
        }
        if (tools.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Most used tools", style = MaterialTheme.typography.labelMedium, color = colors.fgMuted)
            val grow by animateFloatAsState(1f, tween(800, easing = glanceEase), label = "tools")
            tools.forEach { tool ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(tool.name, Modifier.width(112.dp), fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Box(Modifier.weight(1f).height(4.dp)) { Box(Modifier.fillMaxWidth(tool.share * grow).fillMaxSize().clip(CircleShape).background(primary.copy(alpha = .55f))) }
                    Text(tool.count, style = MaterialTheme.typography.labelMedium, color = colors.fgMuted)
                }
            }
        }
    }
}

/** The week's context size as a line that climbs and drops at each summary, with the soft limit dashed. */
@Composable internal fun GlanceSaw(view: SawView) {
    val colors = Jarvis.colors
    Box(Modifier.fillMaxWidth().height(52.dp).padding(top = 6.dp).semantics { contentDescription = "How full the context was over the last week: it climbs, then drops at each summary." }) {
        Canvas(Modifier.fillMaxSize()) {
            val path = androidx.compose.ui.graphics.Path()
            view.points.forEachIndexed { i, (x, y) -> if (i == 0) path.moveTo(x * size.width, y * size.height) else path.lineTo(x * size.width, y * size.height) }
            val fill = androidx.compose.ui.graphics.Path().apply { addPath(path); lineTo(size.width, size.height); lineTo(0f, size.height); close() }
            drawPath(fill, Brush.verticalGradient(listOf(colors.accent2.copy(alpha = .32f), Color.Transparent)))
            view.guide?.let { g ->
                drawLine(colors.fgSubtle.copy(alpha = .7f), Offset(0f, g * size.height), Offset(size.width, g * size.height), 1.dp.toPx(), pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(2.dp.toPx(), 4.dp.toPx())))
            }
            drawPath(path, colors.accent2, style = androidx.compose.ui.graphics.drawscope.Stroke(1.5.dp.toPx(), join = androidx.compose.ui.graphics.StrokeJoin.Round))
        }
        Text(view.label, Modifier.align(Alignment.TopEnd), style = MaterialTheme.typography.labelSmall, color = colors.fgMuted)
    }
}
