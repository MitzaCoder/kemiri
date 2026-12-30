package io.github.mitzacoder.kemiri.features.tasks

import android.content.Context
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.*
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.edit
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import io.github.mitzacoder.kemiri.features.tasks.page.TaskPageType
import io.github.mitzacoder.kemiri.protocol.BoardLiveLine
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

internal const val LIVE_SEEN_PREFERENCES = "aiki.task-live-seen.v1"

internal class PreferencesLiveSeenStore(context: Context) : LiveSeenStore {
    private val preferences = context.applicationContext.getSharedPreferences(LIVE_SEEN_PREFERENCES, Context.MODE_PRIVATE)
    override fun read(key: String): String? = preferences.getString(key, null)
    override fun write(key: String, value: String) { preferences.edit { putString(key, value) } }
}

/** True while the app is on screen: the checkpoint and the running time only advance while shown. */
@Composable
internal fun rememberShown(): Boolean {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var shown by remember(lifecycle) { mutableStateOf(lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, _ -> shown = lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    return shown
}

@Composable
internal fun LiveDivider() {
    val colors = Jarvis.colors
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp).semantics(mergeDescendants = true) { contentDescription = LIVE_DIVIDER_DESCRIPTION },
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        HorizontalDivider(Modifier.weight(1f), color = colors.border)
        Text(LIVE_DIVIDER_LABEL, style = TaskPageType.small, color = colors.fgMuted)
        HorizontalDivider(Modifier.weight(1f), color = colors.border)
    }
}

/** Lights a block up once, softly; not when the reader asked for less motion. */
@Composable
internal fun Modifier.highlightOnce(active: Boolean): Modifier {
    val reduced = rememberReducedMotion()
    val glow = remember { Animatable(0f) }
    LaunchedEffect(active) {
        if (!active || reduced) return@LaunchedEffect
        glow.snapTo(1f)
        glow.animateTo(0f, tween(1600))
    }
    val color = Jarvis.colors.surface2
    return drawBehind { if (glow.value > 0f) drawRect(color.copy(alpha = glow.value)) }
}

/** One line a worker wrote: when, then what. A line that just arrived lights up once. */
@Composable
internal fun LiveLineRow(line: BoardLiveLine, minute: Long, arrived: Boolean = false) {
    val colors = Jarvis.colors
    Column(Modifier.fillMaxWidth().highlightOnce(arrived).semantics(mergeDescendants = true) {}) {
        Text(relativeTime(line.at, minute), style = TaskPageType.small, color = colors.fgMuted)
        TaskDetailText(line.text, style = TaskPageType.note, color = if (line.kind == "result") colors.fg else colors.fgMuted)
    }
}
