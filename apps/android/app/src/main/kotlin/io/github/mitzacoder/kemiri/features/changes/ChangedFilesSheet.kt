package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import io.github.mitzacoder.kemiri.data.RememberedChangeTree
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.protocol.ChangedFile
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

internal class ChangedFilesSheetState(saved: RememberedChangeTree = RememberedChangeTree()) {
    var hideViewed by mutableStateOf(saved.hideViewed)
    var collapsed by mutableStateOf(saved.collapsed.toSet())
    var filter by mutableStateOf(saved.filter)
    var scrollIndex by mutableIntStateOf(saved.scrollIndex)
    var scrollOffset by mutableIntStateOf(saved.scrollOffset)
    fun snapshot(): RememberedChangeTree {
        var chars = 0
        val bounded = collapsed.toList().asReversed().take(100).takeWhile { (group,path) -> chars += group.length+path.length; chars <= 12_000 }
        return RememberedChangeTree(filter.take(512),hideViewed,bounded.asReversed(),scrollIndex,scrollOffset)
    }
}
@Composable internal fun rememberChangedFilesResumeState(): ChangedFilesSheetState {
    val resume = LocalCodeResume.current
    val state = remember(resume) { ChangedFilesSheetState(resume?.state?.changeTree ?: RememberedChangeTree()) }
    LaunchedEffect(resume,state) { snapshotFlow { state.snapshot() }.collect { saved -> resume?.update { it.copy(changeTree=saved) } } }
    return state
}

internal data class ChangedFilesGroup<T>(val id: String, val files: List<T>)

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun <T> ChangedFilesTreeSheet(
    groups: List<ChangedFilesGroup<T>>, file: (T) -> ChangedFile, selected: T?, viewed: (T) -> Boolean,
    canMark: (T) -> Boolean, onViewed: (T, Boolean) -> Unit, open: (T) -> Unit,
    state: ChangedFilesSheetState, close: () -> Unit, title: String = "Changed files", focusFilter: Boolean = false,
    header: @Composable ColumnScope.() -> Unit = {}, groupHeading: @Composable (String) -> Unit = {},
) {
    val trees = remember(groups) { groups.map { group -> group.id to changedFilesTree(group.files) { file(it).path } } }
    val ordered = remember(trees) { trees.flatMap { (_, nodes) -> nodes.flatMap { it.descendantFiles() } } }
    val filter = state.filter
    var pathDetails by remember { mutableStateOf<ChangedFile?>(null) }
    val colors = Jarvis.colors
    val viewedCount = ordered.count(viewed)
    val next = nextUnviewedFile(ordered, selected, viewed)
    val shown = visibleChangedFiles(ordered, file, selected, viewed, state.hideViewed, filter)
    val visibleGroups = trees.map { (id, nodes) ->
        id to visibleChangedTreeRows(nodes, shown, state.collapsed.filter { it.first == id }.map { it.second }.toSet(), filter.isNotBlank())
    }.filter { it.second.isNotEmpty() }
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(.94f).imePadding().padding(horizontal = 16.dp)) {
            Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            Text("$viewedCount of ${ordered.size} viewed", color = colors.fgMuted, style = MaterialTheme.typography.bodyMedium)
            LinearProgressIndicator(progress = { if (ordered.isEmpty()) 0f else viewedCount.toFloat() / ordered.size },
                modifier = Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 10.dp))
            header()
            val filterFocus = remember { androidx.compose.ui.focus.FocusRequester() }
            LaunchedEffect(focusFilter) { if (focusFilter) runCatching { filterFocus.requestFocus() } }
            OutlinedTextField(filter, { state.filter = it },  Modifier.fillMaxWidth().focusRequester(filterFocus), singleLine = true, placeholder = { Text("Filter files") },
                trailingIcon = if (filter.isNotEmpty()) { { TextButton({ state.filter = "" }) { Text("Clear") } } } else null)
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                Row(Modifier.heightIn(min = 48.dp).toggleable(state.hideViewed, role = Role.Switch, onValueChange = { state.hideViewed = it }),
                    verticalAlignment = Alignment.CenterVertically) {
                    Switch(state.hideViewed, onCheckedChange = null)
                    Text("Hide viewed", Modifier.padding(start = 8.dp), style = MaterialTheme.typography.labelLarge)
                }
                TextButton({ next?.let(open) }, enabled = next != null) { Text(if (next == null) "All viewed" else "Next unviewed") }
            }
            HorizontalDivider(color = colors.border)
            val listState = rememberLazyListState(state.scrollIndex.coerceIn(0,(visibleGroups.sumOf { it.second.size + 1 }-1).coerceAtLeast(0)),state.scrollOffset.coerceAtLeast(0))
            LaunchedEffect(listState) { snapshotFlow { listState.firstVisibleItemIndex to listState.firstVisibleItemScrollOffset }.collect { (index,offset) -> state.scrollIndex=index; state.scrollOffset=offset } }
            LazyColumn(Modifier.fillMaxWidth().weight(1f), state=listState, contentPadding = PaddingValues(bottom = 16.dp)) {
                if (visibleGroups.isEmpty()) item { Text("No matching files", Modifier.padding(vertical = 16.dp), color = colors.fgMuted) }
                for ((id, visibleRows) in visibleGroups) {
                    item { groupHeading(id) }
                    items(visibleRows) { row ->
                        when (val node = row.node) {
                            is ChangedTreeNode.Folder -> {
                                val entries = node.descendantFiles()
                                val expanded = filter.isNotBlank() || (id to node.path) !in state.collapsed
                                ChangedFolderRow(node, row.depth, entries.count(viewed), entries.map(file), expanded, filter.isBlank()) {
                                    val key = id to node.path
                                    state.collapsed = if (key in state.collapsed) state.collapsed - key else state.collapsed + key
                                }
                            }
                            is ChangedTreeNode.File -> ChangedFileRow(file(node.entry), row.depth, node.entry == selected, viewed(node.entry), canMark(node.entry),
                                { onViewed(node.entry, it) }, { open(node.entry) }, { pathDetails = file(node.entry) })
                        }
                    }
                }
            }
        }
        pathDetails?.let { details ->
            AlertDialog(onDismissRequest = { pathDetails = null }, title = { Text("File path") }, text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(details.path)
                details.previousPath?.let { Text("Renamed from $it") }
                Text("${details.status} · +${details.additions} −${details.deletions}")
            } }, confirmButton = { TextButton({ pathDetails = null }) { Text("Close") } })
        }
    }
}

@Composable private fun <T> ChangedFolderRow(folder: ChangedTreeNode.Folder<T>, depth: Int, viewed: Int, files: List<ChangedFile>,
                                             expanded: Boolean, canCollapse: Boolean, toggle: () -> Unit) {
    val colors = Jarvis.colors
    val additions = files.sumOf { it.additions }
    val deletions = files.sumOf { it.deletions }
    val done = viewed == files.size
    Row(Modifier.fillMaxWidth().combinedClickable(enabled = canCollapse, role = Role.Button, onClick = toggle)
        .heightIn(min = 48.dp).padding(start = (depth.coerceAtMost(3) * 10).dp, end = 4.dp, top = 4.dp, bottom = 4.dp)
        .semantics(mergeDescendants = true) {
            contentDescription = "${folder.path}, $viewed of ${files.size} viewed, $additions added, $deletions removed"
            stateDescription = if (expanded) "Expanded" else "Collapsed"
        }, verticalAlignment = Alignment.CenterVertically) {
        LucideGlyph(if (expanded) Lucide.ChevronDown else Lucide.ChevronRight, tint = colors.fgMuted)
        Spacer(Modifier.width(4.dp))
        LucideGlyph(Lucide.Folder, tint = colors.fgMuted)
        Column(Modifier.weight(1f).padding(start = 6.dp).clearAndSetSemantics {}) {
            MiddleCutText(folder.name, MaterialTheme.typography.labelLarge)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(if (done) "✓ $viewed/${files.size} viewed" else "$viewed/${files.size} viewed", color = if (done) colors.success else colors.fgMuted, style = MaterialTheme.typography.labelSmall)
                Text("+$additions", color = colors.success, style = MaterialTheme.typography.labelSmall)
                Text("−$deletions", color = colors.danger, style = MaterialTheme.typography.labelSmall)
            }
        }
    }
}

@Composable private fun ChangedFileRow(file: ChangedFile, depth: Int, selected: Boolean, viewed: Boolean, canMark: Boolean,
                                        onViewed: (Boolean) -> Unit, open: () -> Unit, showPath: () -> Unit) {
    val colors = Jarvis.colors
    val name = file.path.substringAfterLast('/')
    val accent = when (file.status) { "added" -> colors.success; "deleted" -> colors.danger; "modified" -> colors.warning; else -> MaterialTheme.colorScheme.primary }
    Row(Modifier.fillMaxWidth().background(if (selected) MaterialTheme.colorScheme.primary.copy(alpha = .10f) else androidx.compose.ui.graphics.Color.Transparent, RoundedCornerShape(6.dp))
        .padding(start = (depth.coerceAtMost(4) * 10).dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).combinedClickable(role = Role.Button, onClick = open, onLongClickLabel = "Show full path", onLongClick = showPath)
            .heightIn(min = 48.dp).padding(vertical = 4.dp).semantics {
                contentDescription = "${file.path}, ${file.status}, ${file.additions} added, ${file.deletions} removed" + (file.previousPath?.let { ", renamed from $it" } ?: "")
                if (selected) stateDescription = "Open file"
            }, verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(23.dp).background(accent.copy(alpha = .12f), RoundedCornerShape(5.dp)), contentAlignment = Alignment.Center) {
                Text(file.status.firstOrNull()?.uppercase().orEmpty(), Modifier.clearAndSetSemantics {}, color = accent, style = MaterialTheme.typography.labelMedium)
            }
            BoxWithConstraints(Modifier.weight(1f).padding(start = 6.dp).clearAndSetSemantics {}) {
                val showCounts = maxWidth >= 280.dp
                Column {
                    MiddleCutText(name, MaterialTheme.typography.bodyMedium)
                    if (showCounts || file.perCommit == true) Text(listOfNotNull(
                        if (showCounts) "+${file.additions} −${file.deletions}" else null,
                        if (file.perCommit == true) "Per commit ${file.commitHash?.take(8).orEmpty()}" else null,
                    ).joinToString(" · "), color = colors.fgMuted, style = MaterialTheme.typography.labelSmall)
                }
            }
        }
        Checkbox(viewed, onViewed, Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).semantics { contentDescription = "Viewed: ${file.path}" }, enabled = canMark)
    }
}

@Composable private fun MiddleCutText(name: String, style: TextStyle) {
    val measurer = rememberTextMeasurer()
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val width = constraints.maxWidth
        val display = remember(name, width, style, measurer) { middleCutName(name) { measurer.measure(it, style = style, maxLines = 1, softWrap = false).size.width <= width } }
        Text(display, style = style, maxLines = 1, overflow = TextOverflow.Clip)
    }
}

@Composable internal fun ChangeFilesSheet(files: List<ChangedFile>, selectedPath: String?, viewed: (String) -> Boolean,
                                         onViewed: (String, Boolean) -> Unit, open: (String) -> Unit,
                                         state: ChangedFilesSheetState, canMark: Boolean = true, title: String = "Changed files", focusFilter: Boolean = false,
                                         header: @Composable ColumnScope.() -> Unit = {}, close: () -> Unit) {
    ChangedFilesTreeSheet(listOf(ChangedFilesGroup("", files)), { it }, files.find { it.path == selectedPath }, { viewed(it.path) }, { canMark },
        { file, check -> onViewed(file.path, check) }, { open(it.path) }, state, close, title = title, focusFilter = focusFilter, header = header)
}
