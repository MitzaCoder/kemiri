package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.rememberScrollableState
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import kotlin.math.roundToInt

internal class CodeViewWrapChoice(val wraps: Boolean, private val choose: (Boolean) -> Unit) {
    fun toggle() = choose(!wraps)
}

internal val LocalCodeViewWrap = compositionLocalOf { CodeViewWrapChoice(true) {} }

/** One horizontal position for a lazy code list. Only composed rows contribute their measured overflow.
 * Keep the largest extent encountered so scrolling past a short row never snaps the position back. */
internal class CodeLineScroll(initialOffset: Int = 0) {
    var offset by mutableFloatStateOf(initialOffset.coerceAtLeast(0).toFloat())
        private set
    private var maxOffset = initialOffset.coerceAtLeast(0)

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

@Composable internal fun rememberCodeLineScroll(document: Any, path: String? = null): CodeLineScroll? {
    val wraps = LocalCodeViewWrap.current.wraps
    val width = LocalConfiguration.current.screenWidthDp
    val density = LocalDensity.current
    val resume = LocalCodeResume.current
    val scroll = remember(document,wraps,width,density,resume,path) { if(wraps) null else CodeLineScroll(resume?.state?.tabs?.active?.takeIf { it.path == path }?.horizontalOffset ?: 0) }
    if(scroll != null && path != null) LaunchedEffect(resume,scroll,path) { snapshotFlow { scroll.offset.roundToInt() }.collect { resume?.horizontal(path,it) } }
    return scroll
}

/** Scroll the list, not each row: one gesture moves all code but leaves gutters and cards in place. */
@Composable internal fun Modifier.codeListScroll(scroll: CodeLineScroll?): Modifier {
    if (scroll == null) return this
    val state = rememberScrollableState(scroll::scrollBy)
    return scrollable(state, Orientation.Horizontal)
}

internal fun Modifier.codeViewport(scroll: CodeLineScroll?): Modifier =
    if (scroll == null) this else with(scroll) { codeViewport() }
