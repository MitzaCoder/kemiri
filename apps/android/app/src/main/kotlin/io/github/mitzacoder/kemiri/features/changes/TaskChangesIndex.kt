package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.JarvisIconButton
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun TaskChangesIndex(context: ProjectScreenContext, modifier: Modifier, back: () -> Unit) {
    val client = context.backend.client
    val project = context.route.projectId
    val connection by client.state.collectAsStateWithLifecycle()
    val supported = connection.supportsTaskReview()
    var attempt by remember { mutableIntStateOf(0) }
    val read by produceState<ChangesRead<List<BoardTask>>>(ChangesRead.Loading, client, project, attempt, connection.generation, supported) {
        if (supported) value = fetchChanges {
            val ids = client.request(ChangesTasksRequest(projectId = project)).taskIds.toSet()
            val tasks = client.request(BoardGetRequest(projectId = project, includeArchived = true)).board.tasks
            val rootIds = tasks.filter { it.id in ids }.map { task -> taskReviewScope(task.id, task.requestId, tasks).let { (it as? TaskCodeReviewScopePart)?.taskId ?: task.id } }.toSet()
            tasks.filter { task -> task.id in rootIds || task.id in ids }.sortedWith(compareBy<BoardTask> { it.status != "review" }.thenByDescending { it.updatedAt })
        }
    }
    Scaffold(modifier, topBar = {
        TopAppBar(title = { Text("Changes") }, navigationIcon = { JarvisIconButton(Lucide.ArrowLeft, "Back", back) }, actions = {
            if (supported) TextButton({ attempt++ }) { Text("Refresh") }
        })
    }) { padding ->
        LazyColumn(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item {
                OutlinedButton({ context.navigate(Destination.WorkingChanges(context.route, CodeRootProject(), "Project folder")) }, Modifier.fillMaxWidth(), enabled = connection.supports("project-changes-working")) { Text("Uncommitted changes") }
            }
            if (!supported) item { ChangesNotice(if (connection.hello == null) "Waiting for this backend…" else "Task reviews are not available on this backend. Open a task's Delivery to review its commits.") }
            else when (val listing = read) {
                ChangesRead.Loading -> item { ChangesLoading() }
                is ChangesRead.Failed -> item { ChangesNotice(listing.message) { attempt++ } }
                is ChangesRead.Ready -> {
                    if (listing.document.isEmpty()) item { ChangesNotice("No attributed task changes yet.") }
                    val knownIds = listing.document.map { it.id }.toSet()
                    val groupByRequest = listing.document.groupBy { task ->
                        (taskReviewScope(task.id, task.requestId, listing.document) as? TaskCodeReviewScopePart)?.taskId?.takeIf { it in knownIds } ?: task.id
                    }
                    val roots = listing.document.filter { it.id in groupByRequest }
                    for (task in roots) {
                        item { TaskChangesIndexRow(task, false) { context.navigate(Destination.Changes(context.route, task.id, task.title, requestId = task.requestId)) } }
                        items(groupByRequest[task.id].orEmpty().filter { it.id != task.id }) { part ->
                            TaskChangesIndexRow(part, true) { context.navigate(Destination.Changes(context.route, part.id, part.title, requestId = task.id)) }
                        }
                    }
                }
            }
        }
    }
}

@Composable private fun TaskChangesIndexRow(task: BoardTask, part: Boolean, open: () -> Unit) {
    Column(Modifier.fillMaxWidth().clickable(onClick = open).padding(start = if (part) 20.dp else 0.dp, top = 8.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(task.id, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
        Text(task.title, style = MaterialTheme.typography.titleMedium)
        Text(task.codeReview?.let { "${verdictLabel(it.verdict)} · ${it.versionCount} versions reviewed" } ?: "Not reviewed", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
    }
    HorizontalDivider(color = Jarvis.colors.border)
}
