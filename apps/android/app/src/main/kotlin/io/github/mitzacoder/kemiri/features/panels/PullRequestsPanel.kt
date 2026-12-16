package io.github.mitzacoder.kemiri.features.panels

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.readRefDetails
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.launch

@Composable
internal fun PullRequestsPanel(context: ProjectScreenContext, pullRef: String?) {
    val backend = context.backend
    val catalogue by backend.pullRequests.collectAsStateWithLifecycle()
    val connection by backend.client.state.collectAsStateWithLifecycle()
    val project = context.route.projectId
    val scope = rememberCoroutineScope()
    PullList(catalogue, project, backend.config.name, pullRef,
        refresh = { scope.launch { runCatching { backend.refreshPullRequests() } } },
        load = { backend.client.readRefDetails(project, it) as? RefDetailsPull },
        review = if (connection.supports("pull-diffs")) ({ ref -> context.navigate(Destination.PullReview(context.route, ref)) }) else null)
}

@Composable
internal fun PullList(catalogue: PullRequestCatalogue?, project: String, backendName: String, pullRef: String?,
    refresh: () -> Unit, load: suspend (String) -> RefDetailsPull?, review: ((String) -> Unit)?) {
    var query by rememberSaveable { mutableStateOf("") }
    var selected by rememberSaveable(pullRef) { mutableStateOf(pullRef) }
    val rows = catalogue?.rows.orEmpty().filter { project in it.projectIds }
    val listState = androidx.compose.foundation.lazy.rememberLazyListState()
    selected?.let { ref ->
        val row = rows.singleOrNull { it.url.equals(ref,true) || "#${it.number}" == ref || "${it.repo.substringAfter('/')}#${it.number}" == ref }
        BackHandler { selected = null }
        Column(Modifier.fillMaxSize()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton({ selected = null }) { Text("‹ Pull requests") }
                row?.let { Text("#${it.number} · ${it.repo}", style = MaterialTheme.typography.labelSmall) }
            }
            Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                PullOverview(row?.url ?: ref, row, load)
            }
            if (review != null) Button({ review(row?.url ?: ref) }, Modifier.fillMaxWidth().padding(vertical = 6.dp)) { Text("Review changes") }
        }
        return
    }
    val term = query.trim()
    fun matches(row: PullRequestRow) = listOf(row.title,row.repo,row.url,"#${row.number}",row.authorName,row.author,row.headBranch,row.description).any { it?.contains(term,true) == true }
    val visible = rows.filter(::matches)
    val groups = listOf("Waiting for your review" to visible.filter { it.waiting }, "Yours" to visible.filter { it.own && !it.waiting }, "Other open" to visible.filter { !it.own && !it.waiting })
    val others = catalogue?.rows.orEmpty().filter { it.projectIds.isEmpty() && matches(it) }
    val address = term.matches(Regex("(?i)(https://github.com/[^/]+/[^/]+/pull/\\d+.*|[\\w.-]*#\\d+)"))
    fun open() { if (address) selected = term else visible.singleOrNull()?.let { selected = it.url } }
    LazyColumn(state = listState, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("${rows.size} open · ${catalogue?.account ?: "Not connected"} on $backendName", Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
                catalogue?.checkedAt?.let { Text(panelRelativeTime(it), style = MaterialTheme.typography.labelSmall) }
                TextButton(refresh) { Text("Refresh") }
            }
            OutlinedTextField(query, { query = it }, Modifier.fillMaxWidth(), singleLine = true, placeholder = { Text("Find, or paste a link or #123", style = MaterialTheme.typography.bodySmall) },
                trailingIcon = { if (address) TextButton(::open) { Text("Open") } else if (term.isNotBlank()) TextButton({ query = "" }) { Text("Clear") } },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go), keyboardActions = KeyboardActions(onGo = { open() }))
            catalogue?.error?.let { Text("$it Last results are shown.", color = MaterialTheme.colorScheme.error) }
            if (catalogue?.truncated == true) Text("Showing the most recently updated requests. More are on GitHub.")
            if (visible.isEmpty() && others.isEmpty()) Text(if (term.isEmpty()) "No open pull requests" else "No matches")
        }
        for ((name, group) in groups) if (group.isNotEmpty()) {
            item { Text("$name · ${group.size}", Modifier.padding(top = 8.dp), style = MaterialTheme.typography.titleSmall) }
            items(group, key = { it.url }) { row ->
                OutlinedCard(onClick = { selected = row.url }, modifier = Modifier.fillMaxWidth()) {
                    Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        val author = row.authorName ?: row.author ?: "Unknown"
                        PullAvatar(author, row.avatarUrl)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(row.title, style = MaterialTheme.typography.titleSmall)
                            Text("$author · ${panelRelativeTime(row.updatedAt)}", style = MaterialTheme.typography.labelMedium)
                            Text(row.description.replace(Regex("\\s+"), " ").ifBlank { "No description" }, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            val checks = when (row.checks) { "SUCCESS" -> "Checks passed"; "FAILURE", "ERROR" -> "Checks failing"; null -> "No checks"; else -> "Checks pending" }
                            Text(listOfNotNull(if(row.draft) "Draft" else null, if(row.waiting) "Waiting on you" else reviewWords(row.review), checks).joinToString(" · "), style = MaterialTheme.typography.labelMedium, color = if(checks == "Checks failing") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
                            Text(listOfNotNull("+${row.additions} −${row.deletions}", row.commentCount?.takeIf { it > 0 }?.let { "$it comments" }, if(row.later != null) "Later" else null, row.taskLinks?.find { it.projectId == project }?.taskId, "#${row.number}").joinToString(" · "), style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
            }
        }
        if (others.isNotEmpty()) item { Text("Other repositories · ${others.size}", style = MaterialTheme.typography.titleSmall) }
        items(others) { row -> GitHubLink("${row.repo} #${row.number} · ${row.title} ↗", row.url) }
    }
}
