package io.github.mitzacoder.kemiri.features.chat

import android.animation.ValueAnimator
import android.os.SystemClock
import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlin.math.*

private fun clock(seconds: Int) = "${seconds / 60}:${(seconds % 60).toString().padStart(2, '0')}"

@Composable
private fun LanguagePicker(state: Dictation) {
    var open by remember { mutableStateOf(false) }
    Box {
        Row(Modifier.height(40.dp).widthIn(max = 70.dp).clickable(role = Role.Button) { open = true },
            verticalAlignment = Alignment.CenterVertically) {
            Text(speechLanguageLabel(state.language), Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(" ▾")
        }
        DropdownMenu(open, onDismissRequest = { open = false }) {
            state.languages.forEach { code ->
                DropdownMenuItem(text = { Text(speechLanguageLabel(code)) }, onClick = { state.language = code; open = false })
            }
        }
    }
}

@Composable
private fun SpeechAction(label: String, enabled: Boolean = true, compact: Boolean = false, onClick: () -> Unit) {
    val colors = Jarvis.colors
    val stop = label == "Stop"
    Row(Modifier.height(40.dp).widthIn(min = 40.dp).clip(CircleShape).background(colors.fg)
        .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
        .padding(horizontal = if (compact) 0.dp else 14.dp),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
        if (stop) LucideGlyph(Lucide.Square, size = 12.dp, filled = true, tint = colors.bg, contentDescription = if (compact) label else null)
        if (!compact) Text(label, Modifier.padding(start = if (stop) 6.dp else 0.dp), color = colors.bg, maxLines = 1)
    }
}

@Composable
internal fun SpeechBar(state: Dictation) {
    val colors = Jarvis.colors
    val warn = lerp(colors.warning, colors.fg, .32f)
    val motion = ValueAnimator.areAnimatorsEnabled()
    val phase = state.phase
    val live = phase == SpeechPhase.Recording
    val busy = phase == SpeechPhase.Transcribing || phase == SpeechPhase.Tidying
    val discarded = phase == SpeechPhase.Discarded
    val drain = remember(phase) { Animatable(((state.undoUntil - SystemClock.elapsedRealtime()) / 10000f).coerceIn(0f, 1f)) }
    LaunchedEffect(phase) {
        if (discarded && motion) drain.animateTo(0f, tween((10000 * drain.value).toInt(), easing = LinearEasing))
    }
    BoxWithConstraints(Modifier.fillMaxWidth().padding(4.dp).background(colors.surface2, RoundedCornerShape(24.dp))
        .drawBehind {
            if (discarded && motion) {
                val inset = 18.dp.toPx()
                val y = size.height - 3.dp.toPx()
                drawLine(colors.fg.copy(alpha = .28f), Offset(inset, y), Offset(inset + (size.width - 2 * inset) * drain.value, y), 2.dp.toPx())
            }
        }.padding(4.dp)) {
        val compact = maxWidth <= 400.dp
        ProvideTextStyle(MaterialTheme.typography.labelMedium.copy(fontSize = 13.sp, color = colors.fgMuted)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (!discarded && phase != SpeechPhase.Notice) {
                    Box(Modifier.size(40.dp).clip(CircleShape).clickable(role = Role.Button) { state.discard() }, contentAlignment = Alignment.Center) {
                        LucideGlyph(if (state.hasTranscript) Lucide.X else Lucide.Trash, size = 17.dp, tint = colors.fgMuted, contentDescription = "Discard")
                    }
                }
                if (live || busy) SpeechLevels(state.levels, live, busy, motion, Modifier.weight(1f))
                else if (!compact && (phase == SpeechPhase.Kept || phase == SpeechPhase.Failed)) SpeechLevels(state.levels, false, false, false, Modifier.width(72.dp))
                when (phase) {
                    SpeechPhase.Recording -> {
                        if (state.silent) Text("Can't hear you", color = warn, modifier = Modifier.widthIn(max = 96.dp))
                        if (state.languages.size > 1) LanguagePicker(state)
                        val left = state.limit - state.elapsed
                        val pulse = if (motion) rememberInfiniteTransition(label = "Recording").animateFloat(1f, .4f,
                            infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "Pulse") else null
                        Canvas(Modifier.size(7.dp)) { drawCircle(colors.danger, alpha = pulse?.value ?: 1f) }
                        Text(if (left <= 15) "${clock(left)} left" else clock(state.elapsed), color = if (left <= 15) warn else colors.fg,
                            style = LocalTextStyle.current.copy(fontFeatureSettings = "tnum"), maxLines = 1)
                        SpeechAction("Stop", compact = compact, onClick = state::finish)
                    }
                    SpeechPhase.Transcribing, SpeechPhase.Tidying -> {
                        Text(if (phase == SpeechPhase.Tidying) "Tidying…" else "Transcribing…")
                        Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) {
                            if (motion) CircularProgressIndicator(Modifier.size(18.dp), color = colors.accent2, strokeWidth = 2.dp)
                            else CircularProgressIndicator({ .75f }, Modifier.size(18.dp), color = colors.accent2, strokeWidth = 2.dp)
                        }
                    }
                    else -> {
                        val message = when (phase) {
                            SpeechPhase.Changed -> "Draft changed. Insert at cursor?"
                            SpeechPhase.Kept -> "Recording kept. ${clock(state.elapsed)}"
                            SpeechPhase.Discarded -> if (state.hasTranscript) "Transcript discarded." else "Recording discarded."
                            SpeechPhase.Failed -> "Could not transcribe. Recording kept."
                            else -> state.notice
                        }
                        Text(message, Modifier.weight(1f).padding(start = if (discarded || phase == SpeechPhase.Notice) 14.dp else 0.dp), color = colors.fg)
                        when (phase) {
                            SpeechPhase.Changed -> SpeechAction("Insert") { state.insert() }
                            SpeechPhase.Kept -> SpeechAction("Transcribe", enabled = state.readyToUpload, onClick = state::upload)
                            SpeechPhase.Failed -> SpeechAction("Retry", onClick = state::upload)
                            SpeechPhase.Discarded -> SpeechAction("Undo", onClick = state::undo)
                            else -> SpeechAction("OK", onClick = state::discard)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SpeechLevels(levels: List<Float>, live: Boolean, busy: Boolean, motion: Boolean, modifier: Modifier) {
    val colors = Jarvis.colors
    val brush = Brush.horizontalGradient(listOf(colors.accent1, colors.accent2, colors.accent3))
    val progress = if (motion) rememberInfiniteTransition(label = "Sound level").animateFloat(0f, 1f,
        infiniteRepeatable(tween(if (live) 120 else 2200, easing = LinearEasing)), label = "Trace") else null
    Canvas(modifier.height(28.dp)) {
        val step = 4.dp.toPx()
        val count = (size.width / step).toInt()
        val fraction = progress?.value ?: 0f
        val band = size.width * (fraction * 1.6f - .3f)
        for (i in 0 until count) {
            val x = size.width - (count - i - .5f + if (live) fraction else 0f) * step
            val level = if (live) levels.getOrNull(levels.size - count + i) ?: continue else {
                val stride = levels.size.toFloat() / count
                var peak = 0f
                for (j in (i * stride).toInt() until min(levels.size, ceil((i + 1) * stride).toInt())) peak = max(peak, levels[j])
                peak
            }
            val radius = max(.1f, level * 12.dp.toPx())
            val from = Offset(x, center.y - radius)
            val to = Offset(x, center.y + radius)
            val alpha = when {
                live -> (x / (size.width * .3f)).coerceIn(0f, 1f)
                !busy -> 0f
                !motion -> .7f
                else -> exp(-((x - band) / (size.width * .2f + 24.dp.toPx())).pow(2))
            }
            if (!live) drawLine(colors.fgMuted, from, to, 2.5.dp.toPx(), StrokeCap.Round, alpha = .5f * (1 - alpha))
            drawLine(brush, from, to, 2.5.dp.toPx(), StrokeCap.Round, alpha = alpha)
        }
    }
}
