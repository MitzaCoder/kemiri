package io.github.mitzacoder.kemiri.features.skills

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.settings.ChipTone
import io.github.mitzacoder.kemiri.features.settings.GroupRow
import io.github.mitzacoder.kemiri.features.settings.SettingsGroup
import io.github.mitzacoder.kemiri.features.settings.SettingsSwitch
import io.github.mitzacoder.kemiri.features.settings.StatusChip
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.launch
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonObject

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun MarketplaceSources(backend: BackendSession, projectId: String, ready: Boolean) {
    var marketplaces by remember { mutableStateOf(emptyList<MarketplaceRegistration>()) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var adding by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<MarketplaceRegistration?>(null) }
    var reviewing by remember { mutableStateOf<MarketplaceRegistration?>(null) }
    var viewingHistory by remember { mutableStateOf<String?>(null) }
    var rollingBack by remember { mutableStateOf<Pair<MarketplaceRegistration, MarketplaceHistoryEntry>?>(null) }
    var repository by remember { mutableStateOf("") }
    var ref by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    suspend fun call(action: String, marketplaceId: String? = null, candidateId: String? = null, dailyCheck: Boolean? = null, snapshotId: String? = null) {
        if (busy) return
        busy = true; error = null
        try {
            val request = SkillsMarketplaceRequest(projectId = projectId, action = action, marketplaceId = marketplaceId,
                repository = if (action == "add") repository else null, ref = if (action == "add" || action == "ref") ref else null,
                candidateId = candidateId, dailyCheck = dailyCheck, snapshotId = snapshotId)
            val response = backend.client.exchange(request.id, wireJson.encodeToJsonElement(SkillsMarketplaceRequest.serializer(), request).jsonObject,
                SkillsMarketplaceResponse.serializer(), timeoutMs = 150_000)
            marketplaces = response.marketplaces
            if (action == "add") adding = false
            if (action == "ref") editing = null
            if (action == "rollback") { rollingBack = null; reviewing = null }
            if (action == "approve" || reviewing?.let { old -> marketplaces.find { it.id == old.id }?.candidateId != old.candidateId } == true) reviewing = null
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (failure: Exception) { error = failure.message ?: "Marketplace request failed" }
        finally { busy = false }
    }
    val connection by backend.client.state.collectAsStateWithLifecycle()
    LaunchedEffect(backend, projectId, ready, connection.generation) { if (ready) call("list") }
    LaunchedEffect(backend, projectId) {
        val refreshes = kotlinx.coroutines.channels.Channel<Unit>(kotlinx.coroutines.channels.Channel.CONFLATED)
        launch {
            for (ignored in refreshes) { if (!busy) call("list") }
        }
        backend.client.events.collect { event -> if (event is SkillsProjectChangedEvent && event.projectId == projectId) refreshes.trySend(Unit) }
    }
    SettingsGroup {
        GroupRow {
            Text("Shared on this backend. Attach to this project, review before anything is used.", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
            TextButton(enabled = ready && !busy, onClick = { repository = ""; ref = ""; adding = true }) { Text("Add from GitHub") }
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        }
        marketplaces.forEach { marketplace ->
            GroupRow {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(marketplace.name ?: marketplace.repository, style = MaterialTheme.typography.titleMedium)
                    StatusChip(if (marketplace.attached) "Attached" else "Not attached", ChipTone.Info, dot = false)
                    Text("github.com/${marketplace.repository} · ${marketplace.ref.ifBlank { "Default branch" }}", style = MaterialTheme.typography.bodySmall)
                    marketplace.owner?.let { Text("Declared owner: $it", style = MaterialTheme.typography.bodySmall) }
                    val commitLabel = if (marketplace.ref.matches(Regex("[a-fA-F0-9]{40}")) && marketplace.ref.equals(marketplace.approvedCommit, ignoreCase = true)) "Pinned commit" else "Commit in use"
                    SelectionContainer { Text("$commitLabel: ${marketplace.approvedCommit ?: "Not approved"}", style = MaterialTheme.typography.bodySmall) }
                    marketplace.checkedAt?.let { Text("Checked ${java.text.DateFormat.getDateTimeInstance().format(java.util.Date(it.toLong()))}", style = MaterialTheme.typography.labelSmall) }
                    marketplace.error?.let { Text("$it. Approved skills unchanged.", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        OutlinedButton(enabled = !busy && ready, onClick = { scope.launch { call(if (marketplace.attached) "detach" else "attach", marketplace.id) } }) { Text(if (marketplace.attached) "Detach" else "Attach") }
                        OutlinedButton(enabled = !busy && ready, onClick = { scope.launch { call("sync", marketplace.id) } }) { Text("Sync now") }
                        OutlinedButton(enabled = !busy && ready, onClick = { ref = marketplace.ref; editing = marketplace }) { Text("Change ref / pin") }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("Daily check", style = MaterialTheme.typography.titleSmall)
                            Text("Sync now works even when off.", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
                        }
                        SettingsSwitch(marketplace.dailyCheck, { dailyCheck -> scope.launch { call("daily-check", marketplace.id, dailyCheck = dailyCheck) } }, "Daily check for ${marketplace.name ?: marketplace.repository}", enabled = ready && !busy)
                    }
                    if (marketplace.approvedPlugins.isNotEmpty()) {
                        HorizontalDivider()
                        Text("Plugins in use", style = MaterialTheme.typography.titleSmall)
                        marketplace.approvedPlugins.forEach { PluginSource(it) }
                    }
                    marketplace.notices.forEach { Text(it, style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted) }
                    if (marketplace.history.isNotEmpty()) {
                        OutlinedButton(onClick = { viewingHistory = if (viewingHistory == marketplace.id) null else marketplace.id }) {
                            Text(if (viewingHistory == marketplace.id) "Hide approved history" else "Approved history · ${marketplace.history.size}")
                        }
                        if (viewingHistory == marketplace.id) {
                            Text("Restore an approved snapshot without fetching or reviewing again. Applies to all attached projects.", style = MaterialTheme.typography.bodySmall)
                            marketplace.history.forEach { snapshot ->
                                HorizontalDivider()
                                Text("Catalogue ${snapshot.commit.take(12)}", style = MaterialTheme.typography.bodySmall)
                                snapshot.plugins.filter { it.remote }.forEach { plugin -> Text("${plugin.plugin} · ${plugin.repository} · ${plugin.commit.take(12)}", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted) }
                                TextButton(enabled = !busy && ready, onClick = { rollingBack = marketplace to snapshot }) { Text("Rollback") }
                            }
                        }
                    }
                    if (marketplace.candidateId != null) {
                        Text("${if (marketplace.approvedCommit == null) "Initial review" else "Update pending"} · ${marketplace.changes.size} ${if (marketplace.changes.size == 1) "file" else "files"}", style = MaterialTheme.typography.titleSmall)
                        Text("Candidate ${marketplace.candidateCommit}. Current skills unchanged.", style = MaterialTheme.typography.bodySmall)
                        OutlinedButton(onClick = { reviewing = marketplace }) { Text("Review changes") }
                    }
                }
            }
        }
    }
    if (adding || editing != null) {
        AlertDialog(onDismissRequest = { if (!busy) { adding = false; editing = null } },
            title = { Text(if (adding) "Add marketplace" else "Change ref / pin") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (adding) OutlinedTextField(repository, { repository = it }, label = { Text("GitHub URL or owner/repo") }, singleLine = true)
                OutlinedTextField(ref, { ref = it }, label = { Text("Branch, tag or commit") }, placeholder = { Text("Default branch") }, singleLine = true)
                Text(if (adding) "Attach to this project. Fetch skills using the backend GitHub login. No plugin components are installed." else "A full commit freezes the catalogue. Changed skills require review.")
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            } },
            confirmButton = { Button(enabled = !busy && (!adding || repository.isNotBlank()), onClick = { scope.launch { call(if (adding) "add" else "ref", editing?.id) } }) { Text(if (busy) "Fetching…" else if (adding) "Fetch & review" else "Fetch ref") } },
            dismissButton = { TextButton(enabled = !busy, onClick = { adding = false; editing = null }) { Text("Cancel") } })
    }
    rollingBack?.let { (marketplace, snapshot) ->
        AlertDialog(onDismissRequest = { if (!busy) rollingBack = null }, title = { Text("Rollback marketplace?") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Restore this previously approved snapshot to ${marketplace.projects.size} attached project(s). Pending changes will be cleared.")
                Text("Catalogue ${snapshot.commit.take(12)}")
                snapshot.plugins.filter { it.remote }.forEach { plugin -> Text("${plugin.plugin} · ${plugin.repository} · ${plugin.commit.take(12)}", style = MaterialTheme.typography.bodySmall) }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            } },
            confirmButton = { Button(enabled = !busy && ready, onClick = { scope.launch { call("rollback", marketplace.id, snapshotId = snapshot.snapshotId) } }) { Text("Confirm rollback") } },
            dismissButton = { TextButton(enabled = !busy, onClick = { rollingBack = null }) { Text("Cancel") } })
    }
    reviewing?.let { candidate ->
        AlertDialog(onDismissRequest = { reviewing = null }, title = { Text("Review changes") },
            text = { SelectionContainer { Column(Modifier.heightIn(max = 480.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Approval applies this exact snapshot to ${candidate.projects.size} attached project(s). Review all files; skills can ask agents to run code.")
                Text("${candidate.approvedCommit ?: "First review"} → ${candidate.candidateCommit}", style = MaterialTheme.typography.bodySmall)
                if (candidate.candidatePlugins.isNotEmpty()) {
                    Text("Candidate plugin sources", style = MaterialTheme.typography.titleSmall)
                    candidate.candidatePlugins.forEach { PluginSource(it) }
                }
                candidate.changes.forEach { change ->
                    HorizontalDivider()
                    Text("${if (change.before == null) "Added" else if (change.after == null) "Removed" else "Changed"} · ${change.path}", style = MaterialTheme.typography.titleSmall)
                    change.before?.let { Text("− Before", style = MaterialTheme.typography.labelLarge); Text(it, style = MaterialTheme.typography.bodySmall) }
                    change.after?.let { Text("+ After", style = MaterialTheme.typography.labelLarge); Text(it, style = MaterialTheme.typography.bodySmall) }
                }
            } } },
            confirmButton = { Button(enabled = !busy && ready, onClick = { scope.launch { call("approve", candidate.id, candidate.candidateId) } }) { Text("Approve snapshot") } },
            dismissButton = { TextButton(onClick = { reviewing = null }) { Text("Keep current") } })
    }
}

@Composable
private fun PluginSource(plugin: MarketplacePluginSource) {
    Text(plugin.plugin, style = MaterialTheme.typography.labelLarge)
    Text("github.com/${plugin.repository}${if (plugin.path.isNotBlank()) " · ${plugin.path}" else ""}", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
    Text(plugin.commit, style = MaterialTheme.typography.bodySmall)
}
