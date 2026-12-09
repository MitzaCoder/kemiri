package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.protocol.ChangedFile
import io.github.mitzacoder.kemiri.ui.components.JarvisIconButton
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

@Composable internal fun CompactChangesHeader(title: String, subtitle: String, backLabel: String,
    back: () -> Unit, details: () -> Unit, files: () -> Unit, filesAvailable: Boolean,
    backEnabled: Boolean = true, actionsEnabled: Boolean = true, quickOpen: Boolean = false,
    menu: @Composable ColumnScope.(() -> Unit) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Column(Modifier.windowInsetsPadding(WindowInsets.statusBars)) {
        Row(Modifier.fillMaxWidth().height(56.dp), verticalAlignment = Alignment.CenterVertically) {
            JarvisIconButton(Lucide.ArrowLeft, backLabel, back, enabled = backEnabled)
            Column(Modifier.weight(1f).fillMaxHeight().clickable(enabled = actionsEnabled, role = Role.Button,
                onClickLabel = "Open change details", onClick = details).padding(horizontal = 4.dp), verticalArrangement = Arrangement.Center) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(title, Modifier.weight(1f, fill = false).semantics { heading() }, style = MaterialTheme.typography.titleMedium,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                    LucideGlyph(Lucide.ChevronDown, size = 14.dp, tint = Jarvis.colors.fgMuted)
                }
                Text(subtitle, style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            OpenCodeTabsButton(enabled = actionsEnabled)
            JarvisIconButton(Lucide.Search, if (quickOpen) "Go to file" else "Choose changed file", files, enabled = filesAvailable && actionsEnabled)
            Box {
                JarvisIconButton(Lucide.MoreHorizontal, "More change actions", { expanded = true }, enabled = actionsEnabled)
                DropdownMenu(expanded, { expanded = false }) { menu { expanded = false } }
            }
        }
        HorizontalDivider(color = Jarvis.colors.border)
    }
}

@Composable internal fun ChangeWrapMenuItem(close: () -> Unit) {
    val wrap = LocalCodeViewWrap.current
    DropdownMenuItem(text = { Text("Wrap lines") }, leadingIcon = { Checkbox(wrap.wraps, null) },
        modifier = Modifier.semantics { stateDescription = if (wrap.wraps) "On" else "Off" },
        onClick = { wrap.toggle(); close() })
}

@Composable internal fun ChangeFileNavigation(file: ChangedFile, index: Int, total: Int, previous: () -> Unit, next: () -> Unit,
    viewed: Boolean?, onViewed: (Boolean) -> Unit, enabled: Boolean = true, viewedEnabled: Boolean = enabled) {
    Row(Modifier.fillMaxWidth().height(48.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        JarvisIconButton(Lucide.ArrowLeft, "Previous file", previous, enabled = enabled && index > 0)
        Text("${index + 1}/$total · +${file.additions} −${file.deletions}", Modifier.weight(1f).padding(horizontal = 4.dp),
            color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (viewed != null) Row(Modifier.height(48.dp).toggleable(viewed, enabled = viewedEnabled, role = Role.Checkbox, onValueChange = onViewed)
            .padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Checkbox(viewed, null, enabled = viewedEnabled)
            Text("Viewed", Modifier.padding(start = 6.dp), style = MaterialTheme.typography.labelMedium)
        }
        JarvisIconButton(Lucide.ChevronRight, "Next file", next, enabled = enabled && index + 1 < total)
    }
    HorizontalDivider(color = Jarvis.colors.border)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun ChangeDetailsSheet(close: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
}

@Composable internal fun ChangeFileFacts(file: ChangedFile) {
    Text(file.path, style = MaterialTheme.typography.titleSmall)
    file.previousPath?.let { Text("Renamed from $it", style = MaterialTheme.typography.bodySmall) }
    Text("${file.status} · +${file.additions} −${file.deletions}", color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium)
}
