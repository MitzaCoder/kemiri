package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.protocol.PullAgentNote
import io.github.mitzacoder.kemiri.protocol.PullReviewNotesResponse

@Composable internal fun PullAgentReadCard(response: PullReviewNotesResponse, busy: Boolean, canStart: Boolean, start: () -> Unit, onFile: (String) -> Unit) {
    val read = response.read
    var expanded by remember { mutableStateOf(true) }
    Card(Modifier.fillMaxWidth().padding(8.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.tertiaryContainer)) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            TextButton(onClick = { expanded = !expanded }) { Text("Agent pre-read · private${if (read?.status == "ready") " · ${read.notes.count { it.status == "open" }} open notes" else ""}") }
            if (expanded) {
                if (response.stale) Text("Stale · a newer version is available. Refresh and read again.")
                when (read?.status) {
                    "running" -> Text("Agent is reading changed files…")
                    "ready" -> {
                        Text(read.summary)
                        if (read.risks.isNotEmpty()) Text("Risk map · read in this order", style = MaterialTheme.typography.titleSmall)
                        read.risks.forEachIndexed { index, risk ->
                            TextButton(onClick = { onFile(risk.path) }) { Text("${index + 1}. ${risk.path}") }
                            Text(risk.reason, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    "failed" -> Text(read.error.orEmpty())
                }
                Text("${read?.let { "${it.model} · ${it.version.head.take(8)} · " }.orEmpty()}Tests not run. No code execution or posting.", style = MaterialTheme.typography.bodySmall)
                if (read == null || read.status == "failed" || response.stale) {
                    OutlinedButton(onClick = start, enabled = !busy && canStart && response.model != null && read?.status != "running") { Text("Pre-read with agent") }
                    Text(response.model?.let { "Changed code is sent to $it." } ?: "Configure a worker model first.", style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}

@Composable internal fun PullAgentNoteCard(note: PullAgentNote, busy: Boolean, action: (String) -> Unit) {
    Card(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.tertiaryContainer)) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(if (note.status == "accepted") "Draft candidate · not posted" else "Agent note · private", style = MaterialTheme.typography.titleSmall)
            Text(note.comment)
            if (note.status == "open") Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { action("accept") }, enabled = !busy) { Text("Accept") }
                TextButton(onClick = { action("dismiss") }, enabled = !busy) { Text("Dismiss") }
            }
        }
    }
}
