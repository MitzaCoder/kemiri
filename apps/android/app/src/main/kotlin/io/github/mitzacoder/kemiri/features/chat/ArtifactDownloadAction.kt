package io.github.mitzacoder.kemiri.features.chat

import android.widget.Toast
import android.provider.DocumentsContract
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.*
import androidx.compose.foundation.layout.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.platform.LocalContext
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.protocol.ArtifactsUrlRequest
import kotlinx.coroutines.*
import okhttp3.OkHttpClient

private val downloadHttp = OkHttpClient.Builder().build()

/** SAF is an explicit user save: only file contents reach the selected document, never its signed URL. */
private val DownloadIcon = io.github.mitzacoder.kemiri.ui.components.LucideIcon("download", "M12 15V3", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "m7 10 5 5 5-5")

@Composable internal fun ArtifactDownloadAction(context: ProjectScreenContext, artifact: Artifact?, viewerArtifactId: String, canSave: Boolean, menuItem: Boolean = false, barIcon: Boolean = false,
    fileEntryLabel: String? = null, onFileUnavailable: () -> Unit = {},
) {
    val resolver = LocalContext.current.contentResolver
    val scope = rememberCoroutineScope()
    var targetBackend by rememberSaveable { mutableStateOf<String?>(null) }
    var targetProject by rememberSaveable { mutableStateOf<String?>(null) }
    var targetArtifact by rememberSaveable { mutableStateOf<String?>(null) }
    var selecting by rememberSaveable { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf<String?>(null) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { uri ->
        selecting = false
        val backend = targetBackend
        val project = targetProject
        val id = targetArtifact
        targetBackend = null; targetProject = null; targetArtifact = null
        if(uri != null) {
            saving = true
            scope.launch {
                var completed = false
                var unavailable = false
                try {
                    check(artifactSaveTargetMatches(backend, project, id, context.backend.config.key, context.route.projectId, viewerArtifactId, canSave))
                    checkNotNull(project)
                    checkNotNull(id)
                    // Mint only after destination confirmation: expiry during the picker cannot break the save.
                    val count = saveArtifactWithRemint(downloadHttp, mint = {
                        try {
                            context.backend.client.request(ArtifactsUrlRequest(projectId = project, artifactId = id, download = true)).url
                        } catch (e: CancellationException) { throw e }
                        catch (e: Exception) { unavailable = true; throw e }
                    }) {
                        checkNotNull(resolver.openOutputStream(uri,"wt")) { "Destination unavailable" }
                    }
                    completed = true
                    status = "Saved $count bytes."
                } catch(e: CancellationException) { throw e }
                catch(_: Exception) { status = "Save failed. Choose Save a copy to try again." }
                finally {
                    if(!completed) withContext(NonCancellable + Dispatchers.IO) {
                        // This document was just created by our picker; do not leave a corrupt partial file.
                        runCatching { DocumentsContract.deleteDocument(resolver,uri) }
                    }
                    saving = false
                    if (unavailable && fileEntryLabel != null) onFileUnavailable()
                }
            }
        }
    }
    val startSave: () -> Unit = {
        artifact?.let { item ->
            targetBackend = context.backend.config.key; targetProject = item.projectId; targetArtifact = item.id
            status = null; selecting = true
            launcher.launch(artifactDownloadName(item.name))
        }
    }
    val enabled = canSave && artifact != null && !saving && !selecting
    if (fileEntryLabel != null) OutlinedButton(enabled = enabled, onClick = startSave,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
        LucideGlyph(Lucide.ArrowDown)
        Spacer(Modifier.width(8.dp))
        Column(Modifier.weight(1f)) {
            Text(fileEntryLabel)
            Text(if (saving) "Saving…" else "HTML view", style = MaterialTheme.typography.bodySmall)
        }
    }
    else if (barIcon) {
        IconButton(enabled = enabled, onClick = startSave) { LucideGlyph(DownloadIcon, size = 20.dp, contentDescription = if (saving) "Saving" else "Save a copy") }
        // The bar has no room for words.
        val android = LocalContext.current
        LaunchedEffect(status) { status?.let { Toast.makeText(android, it, Toast.LENGTH_SHORT).show() } }
        return
    }
    else if (menuItem) DropdownMenuItem(text = { Text(if (saving) "Saving…" else "Save a copy…") }, enabled = enabled, onClick = startSave)
    else OutlinedButton(enabled = enabled, onClick = startSave) {
        LucideGlyph(Lucide.ArrowDown); Spacer(Modifier.width(6.dp)); Text(if(saving) "Saving…" else "Save a copy…")
    }
    status?.let { Text(it,style = MaterialTheme.typography.bodySmall) }
}
