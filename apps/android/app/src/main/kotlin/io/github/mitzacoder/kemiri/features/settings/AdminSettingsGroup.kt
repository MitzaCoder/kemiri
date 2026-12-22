package io.github.mitzacoder.kemiri.features.settings

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.admin.AdminCard
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

private val adminRoles = mapOf("coordinator" to "Coordinators", "workers" to "Workers", "background" to "Background jobs")

@Composable
internal fun AdminSettingsGroup(backend: BackendSession) {
    val state by backend.client.state.collectAsStateWithLifecycle()
    SettingsGroup(title = "Administrator commands") {
        if (!state.adminAvailable) GroupNote("Unavailable. Requires a supported backend with required device sign-in.")
        else key(backend, state.generation) { AdminControls(backend) }
    }
}

@Composable
private fun AdminControls(backend: BackendSession) {
    val scope = rememberCoroutineScope()
    val projects by backend.projects.collectAsStateWithLifecycle()
    val requests by backend.client.adminRequests.collectAsStateWithLifecycle()
    var settings by remember { mutableStateOf<AdminSettings?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf(false) }
    fun update(change: AdminSettingsSetRequest? = null) {
        if (busy) return
        busy = true
        error = false
        scope.launch {
            try {
                settings = if (change == null) backend.client.request(AdminSettingsGetRequest()).settings
                    else backend.client.request(change).settings
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { error = true }
            finally { busy = false }
        }
    }
    LaunchedEffect(Unit) { update() }
    if (error) TextButton(onClick = { update() }) { Text("Cannot read or save administrator settings. Retry") }
    val saved = settings ?: return
    val label = "Let agents ask to run commands as administrator"
    SettingsRow(label, hint = "Each command needs a password. Turning this off withdraws pending requests.") {
        SettingsSwitch(saved.enabled && saved.unavailable == null, { update(AdminSettingsSetRequest(enabled = it)) }, label, !busy && saved.unavailable == null)
    }
    saved.notice?.let { GroupNote(it) }
    GroupNote(saved.unavailable ?: "Ready · ${saved.sudo}")
    GroupNote("Root can change anything on ${backend.config.name}. Agents run as the same computer user as Kemiri. Read every command before approving.")
    if (saved.enabled && saved.unavailable == null) {
        GroupNote("Who may ask, per project")
        projects.filter { it.archived != true }.forEach { project -> key(project.id) {
            val selected = saved.projects.find { it.projectId == project.id }?.roles ?: adminRoles.keys.toList()
            var expanded by remember { mutableStateOf(false) }
            TextButton(onClick = { expanded = !expanded }) {
                Text("${project.name} · " + selected.joinToString { adminRoles[it] ?: it }.ifEmpty { "Nobody" })
            }
            if (expanded) adminRoles.forEach { (role, title) ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(role in selected, enabled = !busy, onCheckedChange = { on ->
                        val roles = if (on) selected + role else selected - role
                        update(AdminSettingsSetRequest(project = AdminSettingsProjectsItem(project.id, roles)))
                    })
                    Text(title)
                }
            }
        } }
    }
    var history by remember { mutableStateOf(false) }
    TextButton(onClick = { history = !history }) { Text("History · ${requests.size}") }
    if (history) requests.forEach { r -> AdminCard(backend, r, Modifier.padding(8.dp)) }
}
