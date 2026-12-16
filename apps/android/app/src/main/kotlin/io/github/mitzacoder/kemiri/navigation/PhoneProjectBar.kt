package io.github.mitzacoder.kemiri.navigation

import android.view.accessibility.AccessibilityManager
import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalDensity
import io.github.mitzacoder.kemiri.features.answers.AnswersProjectTab
import io.github.mitzacoder.kemiri.features.status.StatusGlyphs
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

/** Only transcript drags request hiding. Never let a fling, prepend or IME resize hide navigation. */
internal class ReadingBar(val enabled: Boolean) {
    var hidden by mutableStateOf(false)
    var scrolled by mutableStateOf(false)
}

@Composable
internal fun rememberReadingBar(route: Destination, canHide: Boolean): ReadingBar {
    val manager = LocalContext.current.getSystemService(AccessibilityManager::class.java)
    var accessible by remember { mutableStateOf(manager.isEnabled) }
    DisposableEffect(manager) {
        val listener = AccessibilityManager.AccessibilityStateChangeListener { accessible = it }
        manager.addAccessibilityStateChangeListener(listener)
        onDispose { manager.removeAccessibilityStateChangeListener(listener) }
    }
    return remember(route, canHide, accessible) { ReadingBar(canHide && !accessible) }
}

internal fun Modifier.revealBarOnTap(bar: ReadingBar) = pointerInput(bar) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        if (bar.hidden && down.position.y <= 48.dp.toPx() && waitForUpOrCancellation(PointerEventPass.Initial) != null) {
            bar.hidden = false
        }
    }
}

@Composable
internal fun PhoneProjectBar(bar: ReadingBar, content: @Composable RowScope.() -> Unit) {
    val line = Jarvis.colors.fgMuted
    val opacity by animateFloatAsState(if (bar.scrolled) .24f else 0f, tween(200))
    Box(Modifier.windowInsetsPadding(TopAppBarDefaults.windowInsets)) {
        AnimatedVisibility(!bar.hidden, enter = expandVertically(tween(200), expandFrom = Alignment.Bottom),
            exit = shrinkVertically(tween(200), shrinkTowards = Alignment.Bottom)) {
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).drawBehind {
                drawLine(line, Offset(0f, size.height - .5f), Offset(size.width, size.height - .5f), alpha = opacity)
            }, verticalAlignment = Alignment.CenterVertically, content = content)
        }
    }
}

private val bookmark = LucideIcon("bookmark", "m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PhoneProjectTabs(
    tabs: List<AnswersProjectTab>, selected: AnswersProjectTab, unread: Boolean, attention: Long, select: (AnswersProjectTab) -> Unit,
) {
    val colors = Jarvis.colors
    val palette = headerPanelPalette(colors.dark, colors.neutral)
    val x by animateDpAsState(48.dp * tabs.indexOf(selected), spring(dampingRatio = .78f, stiffness = 300f))
    Box(Modifier.width(48.dp * tabs.size).height(48.dp), contentAlignment = Alignment.CenterStart) {
        Box(Modifier.fillMaxWidth().height(36.dp).background(colors.surface, RoundedCornerShape(12.dp)))
        Box(Modifier.offset(x + 3.dp).size(42.dp, 30.dp).background(palette.background, RoundedCornerShape(9.dp)))
        Row(Modifier.selectableGroup()) {
            for (tab in tabs) {
                val dot = tab == AnswersProjectTab.Answers && unread
                val count = tab == AnswersProjectTab.Tasks && attention > 0
                val tint by animateColorAsState(if (selected == tab) palette.foreground else colors.fgMuted, tween(150))
                val icon = when (tab) {
                    AnswersProjectTab.Chat -> Lucide.MessageSquare
                    AnswersProjectTab.Tasks -> StatusGlyphs.ClipboardList
                    AnswersProjectTab.Answers -> bookmark
                }
                TooltipBox(positionProvider = TooltipDefaults.rememberTooltipPositionProvider(TooltipAnchorPosition.Below),
                    tooltip = { PlainTooltip { Text(tab.name) } }, state = rememberTooltipState()) {
                    Box(Modifier.size(48.dp).selectable(selected == tab, role = Role.Tab) { select(tab) }.semantics {
                        contentDescription = tab.name
                        if (dot) stateDescription = "Unread answers"
                        if (count) stateDescription = "$attention need attention"
                    }, contentAlignment = Alignment.Center) {
                        LucideGlyph(icon, size = 20.dp, tint = tint)
                        if (dot) Box(Modifier.align(Alignment.TopEnd).offset((-8).dp, 10.dp).size(7.dp).background(palette.foreground, CircleShape))
                        AnimatedContent(if (count) questionBadgeText(attention) else null, Modifier.align(Alignment.TopEnd).padding(top = 3.dp),
                            transitionSpec = { (scaleIn(initialScale = .85f) + fadeIn()) togetherWith fadeOut() }) { value ->
                            if (value != null) Badge(Modifier.clearAndSetSemantics {}, containerColor = colors.warning, contentColor = colors.surface) {
                                val density = LocalDensity.current
                                Text(value, fontSize = with(density) { 10.dp.toSp() }, lineHeight = with(density) { 12.dp.toSp() })
                            }
                        }
                    }
                }
            }
        }
    }
}
