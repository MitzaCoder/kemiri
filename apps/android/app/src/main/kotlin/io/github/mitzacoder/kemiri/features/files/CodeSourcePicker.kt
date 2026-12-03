package io.github.mitzacoder.kemiri.features.files

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.data.localizedTimeFormatter
import java.time.Instant
import java.time.ZoneId
import io.github.mitzacoder.kemiri.features.changes.*
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.launch

internal fun selectedCodeSource(root: CodeRoot, sources: List<CodeSource>): CodeSource? = sources.firstOrNull {
    it.root == root || (root is CodeRootWorker && it.workerId == root.workerId && it.root is CodeRootWorkspace)
}

internal fun sourceFacts(source: CodeSource, integration: CodeRoot?): String = listOfNotNull(
    source.taskId, source.step,
    if (source.root == integration) "Integration branch" else source.ahead?.let { "+$it ahead" },
    source.behind?.let { "$it behind" },
    source.uncommitted?.let { if (it == 0L) "Clean" else "$it uncommitted" },
    source.commit?.take(8),
    source.readAt?.let { runCatching { "As of " + localizedTimeFormatter().withZone(ZoneId.systemDefault()).format(Instant.parse(it)) }.getOrNull() },
).joinToString(" · ")

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun CodeSourcePicker(context: ProjectScreenContext, catalog: ChangesRead<CodeSourcesListResponse>, selected: CodeRoot,
                                         refresh: () -> Unit, close: () -> Unit, details: @Composable () -> Unit,
                                         selectedActions: @Composable () -> Unit, choose: (CodeRoot) -> Unit) {
    var revision by rememberSaveable { mutableStateOf("") }
    var resolving by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var leftovers by rememberSaveable { mutableStateOf(false) }
    var branches by rememberSaveable { mutableStateOf(false) }
    val coroutine = rememberCoroutineScope()
    val list = (catalog as? ChangesRead.Ready)?.document
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        LazyColumn(Modifier.fillMaxWidth().imePadding(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            item { details() }
            item {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                    Text("Looking at", style = MaterialTheme.typography.labelLarge, color = Jarvis.colors.fgMuted)
                    TextButton(refresh) { Text("Refresh") }
                }
                Text("Choose a checkout or a read-only revision.", color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
            }
            if (selectedCodeSource(selected, list?.sources.orEmpty()) == null) item {
                Text(selected.label(), style = MaterialTheme.typography.titleSmall)
                selectedActions()
                HorizontalDivider(color = Jarvis.colors.border)
            }
            when (catalog) {
                ChangesRead.Loading -> item { ChangesLoading() }
                is ChangesRead.Failed -> item { ChangesNotice(catalog.message, refresh) }
                is ChangesRead.Ready -> {
                    for ((group, title) in listOf("project" to "Project", "working" to "Working now", "finished" to "Finished work", "background" to "Background jobs", "branch" to "Branches", "leftover" to "Left over")) {
                        val sources = catalog.document.sources.filter { it.group == group }
                        if (sources.isEmpty()) continue
                        val containsSelected = sources.contains(selectedCodeSource(selected, list?.sources.orEmpty()))
                        val folded = !containsSelected && when (group) { "leftover" -> !leftovers; "branch" -> !branches; else -> false }
                        item {
                            if (!containsSelected && (group == "leftover" || group == "branch")) TextButton({ if (group == "leftover") leftovers = !leftovers else branches = !branches }) {
                                Text("$title (${sources.size}) · ${if (folded) "Show" else "Hide"}")
                            } else Text(title, style = MaterialTheme.typography.labelLarge, color = Jarvis.colors.fgMuted)
                        }
                        if (!folded) items(sources) { source ->
                            Row(Modifier.fillMaxWidth().clickable { choose(source.root) }.heightIn(min = 48.dp).padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Column(Modifier.weight(1f)) {
                                    Text(source.label, style = MaterialTheme.typography.titleSmall)
                                    Text(sourceFacts(source, list?.integration), color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
                                }
                                if (selectedCodeSource(selected, list?.sources.orEmpty()) == source) Text("Selected", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
                            }
                            if (selectedCodeSource(selected, list?.sources.orEmpty()) == source) selectedActions()
                            HorizontalDivider(color = Jarvis.colors.border)
                        }
                    }
                    if (catalog.document.truncated) item { Text("Some sources or facts were not available.", color = Jarvis.colors.fgMuted) }
                }
            }
            item {
                OutlinedTextField(revision, { revision = it.take(256); problem = null }, Modifier.fillMaxWidth(), label = { Text("Open a revision") }, placeholder = { Text("Branch, commit or change ID") }, singleLine = true)
                problem?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                Button(onClick = {
                    resolving = true
                    coroutine.launch {
                        when (val read = fetchChanges { context.backend.client.request(CodeSourcesResolveRequest(projectId = context.route.projectId, revision = revision.trim())) }) {
                            is ChangesRead.Ready -> choose(read.document.source.root)
                            is ChangesRead.Failed -> problem = read.message
                            else -> Unit
                        }
                        resolving = false
                    }
                }, enabled = revision.isNotBlank() && !resolving, modifier = Modifier.fillMaxWidth()) { Text("Open revision") }
            }
        }
    }
}
