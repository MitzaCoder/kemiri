package io.github.mitzacoder.kemiri.features.refs

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.tasks.*
import io.github.mitzacoder.kemiri.protocol.BoardTask
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.theme.*

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BriefSheet(tone: TaskStatusTone?, dismiss: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val colors = Jarvis.colors
    val tint = tone?.let { colors.taskStatus(it).copy(alpha = .1f) } ?: Color.Transparent
    val fade = Brush.verticalGradient(listOf(tint, Color.Transparent), endY = with(LocalDensity.current) { 108.dp.toPx() })
    ModalBottomSheet(onDismissRequest = dismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.surface, dragHandle = null) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).background(fade).padding(horizontal = 20.dp).padding(bottom = 20.dp)) {
            BottomSheetDefaults.DragHandle(Modifier.align(Alignment.CenterHorizontally))
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
        }
    }
}

@Composable
internal fun BriefFooter(primary: String, onPrimary: () -> Unit, note: String?,
                         secondary: String? = null, onSecondary: () -> Unit = {}, external: Boolean = false) {
    val colors = Jarvis.colors
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        listOfNotNull(primary, secondary).forEachIndexed { index, label ->
            val main = index == 0
            val color = if (main) colors.accent2 else colors.fg
            OutlinedButton(if (main) onPrimary else onSecondary, Modifier.weight(1f).heightIn(min = 48.dp),
                shape = RoundedCornerShape(12.dp), contentPadding = PaddingValues(8.dp),
                border = BorderStroke(1.dp, if (main) color.copy(alpha = .3f) else colors.border),
                colors = ButtonDefaults.outlinedButtonColors(containerColor = if (main) color.copy(alpha = .12f) else colors.surface2, contentColor = color)) {
                Text(label, style = textStyle(.875f, 1.3f, weight = 600), modifier = Modifier.weight(1f, fill = false))
                if (external && (!main || secondary == null)) LucideGlyph(Lucide.ExternalLink, Modifier.padding(start = 6.dp), size = 14.dp)
                else if (main && !external) Text(" →")
            }
        }
    }
    note?.let { Text(it, Modifier.fillMaxWidth(), color = colors.fgMuted, style = TaskType.xs, textAlign = androidx.compose.ui.text.style.TextAlign.Center) }
}

@Composable
internal fun BriefTaskRow(id: String, task: BoardTask?, modifier: Modifier = Modifier) {
    val colors = Jarvis.colors
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        task?.let { TaskStatusDot(taskStateTone(it)) }
        Text(id, style = textStyle(.8125f, 1.4f, weight = 600, mono = true), color = colors.accent2)
        if (task != null) {
            Text(task.title, Modifier.weight(1f), style = TaskType.xsMedium, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(taskStateLabel(task), Modifier.widthIn(max = 132.dp), style = TaskType.xs, color = colors.taskStatus(taskStateTone(task)), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

internal fun quantity(n: Long, noun: String) = "$n $noun" + if (n == 1L) "" else "s"
