package io.github.mitzacoder.kemiri.features.tasks

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

@Composable
internal fun ReopenPartDialog(saving: Boolean, problem: String?, onDismiss: () -> Unit, onReopen: (String) -> Unit) {
    var note by rememberSaveable { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = { if (!saving) onDismiss() }, title = { Text("Reopen with a note") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(note, { note = it.take(2000) }, label = { Text("What needs more work?") },
                    modifier = Modifier.fillMaxWidth(), enabled = !saving, minLines = 2)
                problem?.let { Text(it, color = Jarvis.colors.danger) }
            }
        },
        confirmButton = { TextButton(onClick = { onReopen(note.trim()) }, enabled = !saving && note.isNotBlank()) { Text("Reopen part") } },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !saving) { Text("Cancel") } },
    )
}
