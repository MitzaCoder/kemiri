package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.rememberScrollableState
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

internal class CodeViewWrapChoice(val wraps: Boolean, private val choose: (Boolean) -> Unit) {
    fun toggle() = choose(!wraps)
}

internal val LocalCodeViewWrap = compositionLocalOf { CodeViewWrapChoice(true) {} }

@Composable internal fun CodeViewWrapToggle(enabled: Boolean = true) {
    val choice = LocalCodeViewWrap.current
    FilterChip(choice.wraps, choice::toggle, label = { Text("Wrap") }, enabled = enabled,
        modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp))
}

/** One horizontal position for a lazy code list. Only composed rows contribute their measured overflow.
 * Keep the largest extent encountered so scrolling past a short row never snaps the position back. */
internal class CodeLineScroll {
    private var offset by mutableFloatStateOf(0f)
    private var maxOffset = 0

    fun scrollBy(delta: Float): Float {
        val next = (offset - delta).coerceIn(0f, maxOffset.toFloat())
        val consumed = offset - next
        offset = next
        return consumed
    }

    fun Modifier.codeViewport() = clipToBounds().layout { measurable, constraints ->
        val line = measurable.measure(constraints.copy(minWidth = 0, maxWidth = Constraints.Infinity))
        val width = constraints.maxWidth
        maxOffset = maxOf(maxOffset, line.width - width)
        layout(width, line.height) { line.place(-offset.roundToInt(), 0) }
    }
}

@Composable internal fun rememberCodeLineScroll(document: Any): CodeLineScroll? {
    val wraps = LocalCodeViewWrap.current.wraps
    val width = LocalConfiguration.current.screenWidthDp
    val density = LocalDensity.current
    return remember(document, wraps, width, density) { if (wraps) null else CodeLineScroll() }
}

/** Scroll the list, not each row: one gesture moves all code but leaves gutters and cards in place. */
@Composable internal fun Modifier.codeListScroll(scroll: CodeLineScroll?): Modifier {
    if (scroll == null) return this
    val state = rememberScrollableState(scroll::scrollBy)
    return scrollable(state, Orientation.Horizontal)
}

internal fun Modifier.codeViewport(scroll: CodeLineScroll?): Modifier =
    if (scroll == null) this else with(scroll) { codeViewport() }
