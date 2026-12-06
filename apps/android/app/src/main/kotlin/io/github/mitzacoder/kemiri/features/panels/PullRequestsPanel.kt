package io.github.mitzacoder.kemiri.features.panels

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.readRefDetails
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.PullRequestRow
import io.github.mitzacoder.kemiri.protocol.RefDetailsPull
import io.github.mitzacoder.kemiri.ui.components.TaskMascot
import io.github.mitzacoder.kemiri.ui.components.TaskMascotKind
import kotlinx.coroutines.launch

private fun checks(row: PullRequestRow) = when (row.checks) {
    "SUCCESS" -> "Checks pass"
    "FAILURE", "ERROR" -> "Checks failing"
    null -> "No checks"
    else -> "Checks pending"
}

@Composable
internal fun PullRequestsPanel(context: ProjectScreenContext, pullRef: String?) {
    val backend = context.backend
    val catalogue by backend.pullRequests.collectAsStateWithLifecycle()
    val connection by backend.client.state.collectAsStateWithLifecycle()
    val rows = catalogue?.rows.orEmpty().filter { context.route.projectId in it.projectIds }
    val groups = listOf("Waiting for your review" to rows.filter { it.waiting }, "Yours" to rows.filter { it.own && !it.waiting }, "All open" to rows.filter { !it.own && !it.waiting })
    val others = catalogue?.rows.orEmpty().filter { it.projectIds.isEmpty() }
    val scope = rememberCoroutineScope()
    val activityContext = LocalContext.current
    fun openAddress(url: String) { runCatching { activityContext.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url))) } }
    var query by remember { mutableStateOf("") }
    var selected by remember { mutableStateOf<PullRequestRow?>(null) }
    var details by remember { mutableStateOf<RefDetailsPull?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    suspend fun open(ref: String) {
        if (connection.supports("pull-diffs")) { context.navigate(Destination.PullReview(context.route, ref)); return }
        error = null; selected = null; details = null
        selected = rows.singleOrNull { it.url.equals(ref, true) || "#${it.number}" == ref || "${it.repo.substringAfter('/')}#${it.number}" == ref }
        if (selected == null) {
            details = runCatching { backend.client.readRefDetails(context.route.projectId, ref) as? RefDetailsPull }.getOrNull()
            if (details == null) error = "No pull request found. Try its GitHub URL."
        }
    }
    LaunchedEffect(pullRef, catalogue?.checkedAt) { if (pullRef != null && catalogue != null) { if (connection.supports("pull-diffs")) selected = rows.singleOrNull { it.url.equals(pullRef, true) } else open(pullRef) } }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth()) {
            Column(Modifier.weight(1f)) {
                Text("GitHub · ${catalogue?.account ?: "Not connected"} · ${backend.config.name}", style = MaterialTheme.typography.labelMedium)
                catalogue?.checkedAt?.let { Text("Checked ${panelRelativeTime(it)}", style = MaterialTheme.typography.labelSmall) }
            }
            TextButton(onClick = { scope.launch { runCatching { backend.refreshPullRequests() } } }) { Text("Refresh") }
        }
        Row(Modifier.fillMaxWidth()) {
            OutlinedTextField(query, { query = it }, Modifier.weight(1f), singleLine = true, label = { Text("PR link or #123") })
            TextButton(onClick = { scope.launch { open(query.trim()) } }) { Text("Open") }
        }
        catalogue?.error?.let { Text("$it Last results are shown.", color = MaterialTheme.colorScheme.error) }
        if (catalogue?.truncated == true) Text("Showing the most recently updated requests. More are on GitHub.")
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        selected?.let { row ->
            PanelCard("#${row.number} ${row.title}", "${row.repo} · ${row.author ?: "Unknown"}", header = { TextButton(onClick = { selected = null }) { Text("Close") } }) {
                Text("${row.headBranch} → ${row.baseBranch}")
                Text("${checks(row)} · +${row.additions} −${row.deletions} · ${row.changedFiles} files")
                Text(row.description.ifBlank { "No description" })
                if (connection.supports("pull-diffs")) TextButton(onClick = { context.navigate(Destination.PullReview(context.route,row.url)) }) { Text("Review changes") }
                TextButton(onClick = { openAddress(row.url) }) { Text("Open on GitHub") }
            }
        }
        details?.let { pr ->
            PanelCard("#${pr.number} ${pr.title}", "${pr.repo} · ${pr.author ?: "Unknown"}", header = { TextButton(onClick = { details = null }) { Text("Close") } }) {
                Text("${pr.headBranch} → ${pr.baseBranch}")
                pr.checks?.let { Text("${it.passed} passed · ${it.failing} failing · ${it.running} running") }
                TextButton(onClick = { openAddress(pr.url) }) { Text("Open on GitHub") }
            }
        }
        for ((name, group) in groups) {
            Text("$name · ${group.size}", style = MaterialTheme.typography.titleSmall)
            if (group.isEmpty()) Text("None", style = MaterialTheme.typography.bodySmall)
            for (row in group) OutlinedCard(onClick = { scope.launch { open(row.url) } }, modifier = Modifier.fillMaxWidth()) {
                Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (row.waiting || row.checks == "FAILURE") TaskMascot(if (row.waiting) TaskMascotKind.Review else TaskMascotKind.Failed, row.url, row.updatedAt, decorative = true)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("#${row.number} ${row.title}", style = MaterialTheme.typography.titleSmall)
                        Text("${row.author ?: "Unknown"} · ${row.headBranch} · ${panelRelativeTime(row.updatedAt)}", style = MaterialTheme.typography.labelSmall)
                        Text(checks(row) + (row.review?.let { " · ${it.lowercase().replace('_', ' ')}" } ?: "") + (if (row.later != null) " · Later" else "") + (row.taskLinks.orEmpty().firstOrNull { it.projectId == context.route.projectId }?.let { " · ${it.taskId}" } ?: ""), style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
        if (others.isNotEmpty()) {
            Text("Other repositories · ${others.size}", style = MaterialTheme.typography.titleSmall)
            for (row in others) OutlinedCard(onClick = { openAddress(row.url) }, modifier = Modifier.fillMaxWidth()) { Text("${row.repo} #${row.number} · ${row.title} ↗", Modifier.padding(12.dp)) }
        }
    }
}
