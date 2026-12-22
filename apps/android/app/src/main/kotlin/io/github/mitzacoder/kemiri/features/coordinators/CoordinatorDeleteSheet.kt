package io.github.mitzacoder.kemiri.features.coordinators

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.protocol.ThreadSummary
import io.github.mitzacoder.kemiri.protocol.ThreadsDeletePreviewResponse
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

private fun count(n: Long, singular: String) = "$n $singular" + if (n == 1L) "" else "s"

@Composable private fun GroupLabel(title: String) {
    HorizontalDivider(Modifier.padding(vertical = 8.dp))
    Text(title, style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted)
}

@Composable private fun InventoryRow(label: String, description: String, color: Color = Color.Unspecified, option: @Composable () -> Unit = {}) {
    Row(Modifier.fillMaxWidth().padding(top = 5.dp)) {
        Text(label, Modifier.width(94.dp), style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
        Column(Modifier.weight(1f)) {
            Text(description, style = MaterialTheme.typography.bodySmall, color = color)
            option()
        }
    }
}

@Composable private fun DeleteOption(text: String, checked: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(value = checked, enabled = enabled, role = Role.Checkbox, onValueChange = change),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Checkbox(checked, onCheckedChange = null, enabled = enabled)
        Text(text, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun CoordinatorDeleteSheet(
    thread: ThreadSummary, preview: ThreadsDeletePreviewResponse, busy: Boolean, error: String?,
    cancel: () -> Unit, confirm: (Boolean, Boolean) -> Unit,
) {
    val erased = preview.erased
    val chats = erased.chats
    val changed = preview.changed
    val kept = preview.kept
    val running = chats.runningWorkers + chats.runningJobs + (if (chats.runningTurn) 1 else 0)
    var keepTasks by remember(preview.id) { mutableStateOf(false) }
    var removeNotes by remember(preview.id) { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = { if (!busy) cancel() }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = Jarvis.colors.surface) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 18.dp, end = 18.dp, bottom = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                CoordinatorMark(thread)
                Text("Delete ${thread.title} forever?", style = MaterialTheme.typography.titleLarge)
            }
            Text("This removes ${thread.title} from this backend and from your devices. After 10 seconds it cannot be undone.",
                Modifier.padding(top = 6.dp), style = MaterialTheme.typography.bodyMedium, color = Jarvis.colors.fgMuted)
            GroupLabel("ERASED")
            InventoryRow("Chats", "${thread.title}, ${count(chats.jobs, "job")} and ${count(chats.workers, "worker")} · ${count(chats.messageCount, "message")}")
            InventoryRow("Tasks", "${erased.requests.count + erased.parts.count}, with reports and history · ${erased.openTasks.count} open") {
                if (erased.openTasks.count > 0) DeleteOption("Keep the ${count(erased.openTasks.count, "open task")} in General", keepTasks, !busy) { keepTasks = it }
            }
            InventoryRow("Decisions", "${erased.questions.count + erased.decisions.count} questions and decisions")
            InventoryRow("Answers", erased.answers.count.toString())
            InventoryRow("Artifacts", "${count(erased.artifacts.count, "file")} in ${count(erased.artifactVersions.count, "version")}")
            InventoryRow("Schedules", erased.schedules.count.toString())
            InventoryRow("Workspaces", erased.workspaces.count.toString())
            if (erased.ignoredFiles == true) InventoryRow("Files", "Ignored files in its folders, such as .env, are erased too.", Jarvis.colors.warning)
            GroupLabel("CHANGED")
            val notes = kept.memoryNotes.count
            InventoryRow("Memory", "${count(notes, "note")} ${if (notes == 1L) "stays" else "stay"} by default. Writer details are removed.") {
                if (kept.soleWriterNotes.count > 0) DeleteOption("Remove notes only it wrote (${kept.soleWriterNotes.count})", removeNotes, !busy) { removeNotes = it }
            }
            InventoryRow("Other tasks", "${count(changed.handBack.count, "part")} returned to request owners. ${count(changed.blockers.count, "blocker")} and ${count(changed.links.count, "link")} removed.")
            GroupLabel("STAYS")
            if (kept.handedAway.count > 0) InventoryRow("Tasks", "${kept.handedAway.count} handed to other coordinators")
            InventoryRow("Code", "Commits in the repository and on GitHub, including changes not on main.")
            if (running > 0) Text("${count(running, "turn")} running. Work stops before deletion.", Modifier.padding(top = 8.dp), color = MaterialTheme.colorScheme.error)
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            Row(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(onClick = cancel, enabled = !busy) { Text("Cancel") }
                Button(onClick = { confirm(keepTasks, removeNotes) }, enabled = !busy, modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error, contentColor = MaterialTheme.colorScheme.onError)) {
                    Text(if (running > 0) "Stop and delete" else "Delete forever")
                }
            }
        }
    }
}
