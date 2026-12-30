package io.github.mitzacoder.kemiri.features.tasks.media

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import io.github.mitzacoder.kemiri.features.tasks.page.PageFact
import io.github.mitzacoder.kemiri.features.tasks.page.TaskPageType
import io.github.mitzacoder.kemiri.features.tasks.page.pageHeading
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.launch

/** Every file of the task over the page, which keeps its place behind. Pictures load as they come into view. */
@Composable
internal fun AllTaskFiles(context: ProjectScreenContext, files: List<TaskFile>, state: TaskFilesState) {
    Dialog(onDismissRequest = { state.allOpen = false }, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val view = LocalView.current
        val dark = Jarvis.colors.dark
        SideEffect {
            (view.parent as? DialogWindowProvider)?.window?.let { window ->
                WindowCompat.getInsetsController(window, view).apply { isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark }
            }
        }
        Surface(Modifier.fillMaxSize(), color = Jarvis.colors.bg) {
            BoxWithConstraints(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
                val side = maxOf(16.dp, (maxWidth - 1216.dp) / 2)
                val columns = if (maxWidth >= 960.dp) 4 else if (maxWidth >= 640.dp) 3 else 2
                val filters = kindFilters(files)
                val kind = state.kind.takeIf { chosen -> filters.any { it.kind == chosen } }
                val shown = if (kind == null) files else files.filter { it.kind == kind }
                val documents = shown.filter { it.isDocument }
                val scope = rememberCoroutineScope()
                fun choose(next: TaskFileKind?) { state.kind = next; scope.launch { state.allScroll.scrollToItem(0) } }
                Column(Modifier.fillMaxSize()) {
                    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = side, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("All files", Modifier.pageHeading(), style = TaskPageType.section, color = Jarvis.colors.fg)
                        Spacer(Modifier.width(8.dp))
                        PageFact(files.size.toString())
                        Spacer(Modifier.weight(1f))
                        IconButton(onClick = { state.allOpen = false }) { LucideGlyph(Lucide.X, size = 18.dp, contentDescription = "Close all files") }
                    }
                    LazyVerticalGrid(
                        GridCells.Fixed(columns), Modifier.fillMaxSize(), state = state.allScroll,
                        contentPadding = PaddingValues(start = side, end = side, top = 4.dp, bottom = 32.dp + WindowInsets.safeDrawing.asPaddingValues().calculateBottomPadding()),
                        horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(18.dp),
                    ) {
                        if (filters.isNotEmpty()) item("filters", span = { GridItemSpan(maxLineSpan) }) {
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                                KindChoice("Everything", files.size, kind == null) { choose(null) }
                                filters.forEach { KindChoice(it.kind.filterLabel, it.count, kind == it.kind) { choose(it.kind) } }
                            }
                        }
                        items(shown.filterNot { it.isDocument }, key = { it.id }, contentType = { "picture" }) { file ->
                            TaskFileTile(context, file, state.isMissing(file), state.allRects, state::markMissing) { state.open(context, file, shown) }
                        }
                        if (documents.isNotEmpty()) item("documents", span = { GridItemSpan(maxLineSpan) }) {
                            TaskDocumentList(documents) { state.open(context, it, shown) }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun KindChoice(label: String, count: Int, chosen: Boolean, onChoose: () -> Unit) {
    val colors = Jarvis.colors
    Row(Modifier.selectable(chosen, role = Role.Tab, onClick = onChoose).heightIn(min = 48.dp)
        .drawBehind { if (chosen) drawRect(colors.accent2, Offset(0f, size.height - 2.dp.toPx()), Size(size.width, 2.dp.toPx())) },
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = TaskPageType.row.copy(fontWeight = if (chosen) FontWeight.Bold else FontWeight.Medium), color = if (chosen) colors.fg else colors.fgMuted)
        Text(count.toString(), style = TaskPageType.small, color = if (chosen) colors.fg else colors.fgMuted)
    }
}
