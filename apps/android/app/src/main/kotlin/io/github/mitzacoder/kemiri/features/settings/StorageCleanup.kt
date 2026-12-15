package io.github.mitzacoder.kemiri.features.settings

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.HarnessClient
import io.github.mitzacoder.kemiri.data.wireJson
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.jsonObject

/** The server can spend a minute per workspace. The default socket timeout is only 30 seconds. */
private const val REVIEW_TIMEOUT_MS = 300_000L

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun StorageCleanup(client: HarnessClient, projectId: String?, ready: Boolean, onRemoved: () -> Unit) {
    val scope = rememberCoroutineScope()
    var review by remember { mutableStateOf<CleanupReviewResponse?>(null) }
    var chosen by remember { mutableStateOf(emptySet<String>()) }
    var busy by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }
    fun run(action: suspend () -> Unit) {
        busy = true
        notice = null
        scope.launch {
            try { action() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { notice = e.message ?: "Review cleanup again."; review = null }
            finally { busy = false }
        }
    }
    SettingsGroup(title = "Free up space", description = "Review build folders, upgrade backups and temporary copies.") {
        GroupRow {
            OutlinedButton(enabled = ready && !busy, onClick = {
                run {
                    val request = CleanupReviewRequest(projectId = projectId)
                    val result = client.exchange(request.id, wireJson.encodeToJsonElement(CleanupReviewRequest.serializer(), request).jsonObject,
                        CleanupReviewResponse.serializer(), timeoutMs = REVIEW_TIMEOUT_MS)
                    chosen = result.entries.map { it.id }.toSet()
                    review = result
                }
            }) { Text(if (busy) "Checking…" else "Review and free up") }
        }
        notice?.let { GroupNote(it) }
    }
    review?.let { current ->
        val selected = current.entries.filter { it.id in chosen }
        ModalBottomSheet(onDismissRequest = { if (!busy) review = null }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Review cleanup", style = MaterialTheme.typography.titleLarge)
                Text(if (current.entries.isEmpty()) "Nothing qualifies for cleanup." else "Untick anything to keep. Check ignored folders for local data. Saved artifacts and conversations stay.", style = MaterialTheme.typography.bodyMedium)
                LazyColumn(Modifier.weight(1f, fill = false)) {
                    items(current.entries, key = { it.id }) { entry ->
                        HorizontalDivider()
                        Row(Modifier.fillMaxWidth().toggleable(value = entry.id in chosen, enabled = !busy, role = Role.Checkbox) {
                            chosen = if (it) chosen + entry.id else chosen - entry.id
                        }.padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Checkbox(checked = entry.id in chosen, onCheckedChange = null)
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(entry.label, style = MaterialTheme.typography.titleSmall)
                                Text("${entry.project} · ${entry.reason}", style = MaterialTheme.typography.bodySmall)
                                Text(entry.path, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Text(diskSize(entry.bytes), style = MaterialTheme.typography.labelMedium)
                        }
                    }
                }
                Row(Modifier.fillMaxWidth().padding(bottom = 16.dp), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = { review = null }, enabled = !busy) { Text("Cancel") }
                    Button(enabled = ready && !busy && selected.isNotEmpty(), onClick = {
                        run {
                            val request = CleanupApplyRequest(reviewId = current.reviewId, itemIds = selected.map { it.id })
                            val result = client.exchange(request.id, wireJson.encodeToJsonElement(CleanupApplyRequest.serializer(), request).jsonObject,
                                CleanupApplyResponse.serializer(), timeoutMs = REVIEW_TIMEOUT_MS)
                            review = null
                            notice = "Removed ${result.removed.size}. Freed ${diskSize(result.freedBytes)}." + result.refused.joinToString("") { item ->
                                " Kept ${selected.find { it.id == item.id }?.label}: ${item.reason}"
                            }
                            if (result.removed.isNotEmpty()) onRemoved()
                        }
                    }) { Text(if (busy) "Checking…" else "Free up ${diskSize(selected.sumOf { it.bytes })}") }
                }
            }
        }
    }
}
