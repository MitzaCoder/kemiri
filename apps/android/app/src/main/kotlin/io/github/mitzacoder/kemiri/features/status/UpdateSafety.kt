package io.github.mitzacoder.kemiri.features.status

import android.content.ClipData
import android.content.ClipboardManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.BackendSession
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.protocol.ReleaseUpdatesSetRequest
import kotlinx.coroutines.*

/**
 * The text of the card after a release was undone. The supervisor says what happened to the data, so its message is
 * shown as it is. Supervisors of pilot.10 and older wrote only the technical failure and never put data back, so their
 * card makes no claim about it.
 */
internal fun rolledBackCardText(message: String, fromVersion: String, toVersion: String): String =
    if (message.isNotEmpty() && !message.startsWith("Update failed, rolled back")) message
    else "$toVersion didn’t work. Kemiri returned to $fromVersion, the last working version."

@Composable
internal fun UpdateSafety(backend: BackendSession, about: Boolean = false) {
    val status by backend.serverStatus.status.collectAsStateWithLifecycle()
    val update = status?.selfUpdate
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val uri = LocalUriHandler.current
    var report by remember(backend) { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    fun request(tag: String? = null) {
        scope.launch {
            error = null
            try {
                val result = backend.client.request(ReleaseUpdatesSetRequest(allowVersion = tag, previewReport = tag == null))
                if (tag == null) report = requireNotNull(result.report) else backend.serverStatus.refresh()
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { error = "Update details unavailable. Check the connection and try again." }
        }
    }
    Column(Modifier.fillMaxWidth().padding(if (about) 12.dp else 0.dp)) {
        if (about) status?.updates?.failedVersions?.forEach { (tag, failure) ->
            Text("Skipped $tag · ${failure.code}", style = MaterialTheme.typography.bodySmall)
            TextButton(onClick = { request(tag) }) { Text("Allow $tag again") }
        } else if (update != null) {
            Text(rolledBackCardText(update.message, update.fromVersion, update.toVersion), style = MaterialTheme.typography.bodySmall)
        }
        TextButton(onClick = { request() }) { Text("Create bug report") }
        error?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
    }
    report?.let { body ->
        val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/markdown")) { file ->
            if (file != null) scope.launch {
                try { withContext(Dispatchers.IO) { requireNotNull(context.contentResolver.openOutputStream(file)).use { it.write(body.toByteArray()) } } }
                catch (e: CancellationException) { throw e }
                catch (_: Exception) { error = "Could not save report." }
            }
        }
        AlertDialog(onDismissRequest = { report = null }, title = { Text("Review bug report") }, text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text("Nothing sent. Opening an issue shares this text with GitHub.")
                Text(body, Modifier.padding(vertical = 12.dp), style = MaterialTheme.typography.bodySmall)
                TextButton(onClick = { context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Kemiri", body)) }) { Text("Copy") }
                TextButton(onClick = { save.launch("kemiri-report.md") }) { Text("Save") }
                TextButton(onClick = { runCatching { uri.openUri("https://github.com/MitzaCoder/kemiri/issues/new?title=Update%20failure&body=${Uri.encode(body)}") }.onFailure { error = "No browser available." } }) { Text("Open GitHub issue") }
                error?.let { Text(it) }
            }
        }, confirmButton = { TextButton(onClick = { report = null }) { Text("Close") } })
    }
}
