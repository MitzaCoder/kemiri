package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.RememberedCodeTab
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

private fun RememberedCodeTab.badge(): String? = when (val route = destination) {
    is Destination.Files -> if (route.tourId != null) "Tour" else route.commit?.take(7) ?: when (val root = route.root) {
        is CodeRootProject -> null
        is CodeRootRevision -> root.commit.take(7)
        is CodeRootWorker -> route.taskId ?: "Worker · ${root.workerId}"
        is CodeRootWorkspace -> route.taskId ?: "Workspace · ${root.workspaceId}"
        is CodeRootThread -> "Thread · ${root.threadId}"
        else -> "Checkout"
    }
    is Destination.Changes -> "Diff · ${route.commitHash?.take(7) ?: route.taskId}"
    is Destination.WorkingChanges -> "Diff · ${route.title}"
    is Destination.PullReview -> "Diff · ${route.ref}"
    else -> null
}

/** How many code tabs are open in this group; the pull request bar shows the badge only from two up. */
@Composable internal fun openCodeTabCount(): Int = LocalCodeResume.current?.state?.tabs?.group?.tabs?.size ?: 0

@Composable internal fun OpenCodeTabsButton(enabled: Boolean = true) {
    val resume = LocalCodeResume.current ?: return
    val group = resume.state.tabs.group
    var open by remember { mutableStateOf(false) }
    // A single preview can be kept here, and the empty list can reopen closed tabs.
    Box(Modifier.size(48.dp).clickable(enabled = enabled, role = Role.Button) { open = true }
        .semantics { contentDescription = "Open files, ${group.tabs.size} tabs" }, contentAlignment = Alignment.Center) {
        Box(Modifier.size(26.dp).border(1.5.dp, Jarvis.colors.fgMuted, RoundedCornerShape(6.dp)), contentAlignment = Alignment.Center) {
            Text(group.tabs.size.toString(), style = MaterialTheme.typography.labelMedium)
        }
    }
    if (open) OpenCodeTabsSheet { open = false }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun OpenCodeTabsSheet(dismiss: () -> Unit) {
    val resume = LocalCodeResume.current ?: return
    val group = resume.state.tabs.group
    ModalBottomSheet(onDismissRequest = { dismiss() }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Open files · ${group.tabs.size}", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            TextButton(onClick = { dismiss(); resume.close(group.tabs.map { it.id }) }, enabled = group.tabs.isNotEmpty()) { Text("Close all") }
        }
        LazyColumn(Modifier.fillMaxWidth().heightIn(max = 440.dp)) {
            items(group.recent().mapNotNull { id -> group.tabs.find { it.id == id } }, key = { it.id }) { tab ->
                val active = tab.id == group.activeTab
                Row(Modifier.fillMaxWidth().background(if (active) MaterialTheme.colorScheme.secondaryContainer else androidx.compose.ui.graphics.Color.Transparent)
                    .heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.weight(1f).clickable(role = Role.Button) { dismiss(); resume.activate(tab.id) }.padding(start = 16.dp, top = 6.dp, bottom = 6.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        LucideGlyph(if (tab.destination is Destination.Files) Lucide.FileText else Lucide.Code, size = 18.dp, tint = MaterialTheme.colorScheme.primary)
                        Column(Modifier.weight(1f)) {
                            val name = if ((tab.destination as? Destination.Files)?.tourId != null) "Code tour" else tab.path.substringAfterLast('/')
                            Text(name, fontStyle = if (tab.kept) FontStyle.Normal else FontStyle.Italic, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            val folder = tab.path.substringBeforeLast('/', "")
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                                tab.badge()?.let { badge ->
                                    Surface(shape = RoundedCornerShape(4.dp), color = Jarvis.colors.surface) {
                                        Text(badge, Modifier.padding(horizontal = 5.dp, vertical = 2.dp), style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                }
                                val detail = listOfNotNull(folder.takeIf { it.isNotEmpty() }, "Preview".takeUnless { tab.kept }).joinToString(" · ")
                                if (detail.isNotEmpty()) Text(detail, style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                    if (!tab.kept) TextButton(onClick = { resume.keep(tab.id) }) { Text("Keep") }
                    JarvisIconButton(Lucide.X, "Close ${tab.path.substringAfterLast('/')}", { if (active) dismiss(); resume.close(listOf(tab.id)) })
                }
                HorizontalDivider(color = Jarvis.colors.border)
            }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp).navigationBarsPadding(), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = { resume.close(group.tabs.filterNot { it.id == group.activeTab }.map { it.id }) }, enabled = group.tabs.size > 1) { Text("Close others") }
            TextButton(onClick = { dismiss(); resume.reopen() }, enabled = group.closed.isNotEmpty()) { Text("Reopen closed") }
        }
    }
}
