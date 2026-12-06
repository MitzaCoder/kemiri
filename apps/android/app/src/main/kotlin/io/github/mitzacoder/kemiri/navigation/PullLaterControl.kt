package io.github.mitzacoder.kemiri.navigation

import androidx.compose.foundation.layout.Box
import androidx.compose.material3.*
import androidx.compose.runtime.*
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.data.BackendSession
import io.github.mitzacoder.kemiri.data.BoardView
import io.github.mitzacoder.kemiri.features.tasks.laterTarget
import io.github.mitzacoder.kemiri.protocol.BoardGetRequest
import io.github.mitzacoder.kemiri.features.tasks.LaterChoice
import io.github.mitzacoder.kemiri.features.tasks.LaterDatePicker
import io.github.mitzacoder.kemiri.features.tasks.laterChoices
import io.github.mitzacoder.kemiri.protocol.PullRequestsLaterRequest
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.launch

/** Same work-day choices as board attention, targeting the account's exact PR request instead of a task revision. */
@Composable
internal fun PullLaterControl(backend: BackendSession, link: ProjectAttentionLink, workDayStart: String) {
    val row = link.pull
    val taskId = link.action.taskId.takeIf { link.action.pullRef != null && row == null }
    if (row == null && taskId == null) return
    val account = link.account
    val key = row?.attentionKey
    if (taskId == null && (account == null || key == null)) return
    val scope = rememberCoroutineScope()
    var menu by remember { mutableStateOf(false) }
    var datePicker by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val zone = ZoneId.systemDefault()
    var now by remember { mutableStateOf(Instant.now()) }
    fun save(choice: LaterChoice?) {
        menu = false; busy = true
        scope.launch {
            try {
                if (row != null && account != null && key != null) backend.setPullRequestLater(PullRequestsLaterRequest(account = account, url = row.url, attentionKey = key,
                    expectedRevision = row.laterRevision ?: 0, until = choice?.until?.toString(), whenLast = true.takeIf { choice?.whenLast == true }))
                else if (taskId != null) {
                    val view = BoardView(board = backend.client.request(BoardGetRequest(projectId = link.projectId)).board)
                    val target = view.task(taskId)?.let { view.laterTarget(it) } ?: error("Task attention changed. Reload before using Later.")
                    backend.client.request(target.request(link.projectId, choice?.until?.toString(), choice?.whenLast == true, workDayStart, zone))
                }
            }
            catch (e: Exception) { error = e.message ?: "Could not change Later" }
            finally { busy = false }
        }
    }
    Box {
        TextButton(enabled = !busy, onClick = { if (row?.later != null) save(null) else { now = Instant.now(); menu = true } }) { Text(if (row?.later != null) "Bring back" else "Later", style = MaterialTheme.typography.labelSmall) }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            laterChoices(now, zone, workDayStart, urgent = false, question = false).forEach { choice ->
                DropdownMenuItem(text = { Text(choice.label) }, onClick = { if (choice.pickDate) { menu = false; datePicker = true } else save(choice) })
            }
        }
    }
    if (datePicker) LaterDatePicker(now, zone, workDayStart, { datePicker = false }) { date -> datePicker = false; save(LaterChoice("Pick a date", date)) }
    error?.let { AlertDialog(onDismissRequest = { error = null }, confirmButton = { TextButton(onClick = { error = null }) { Text("OK") } }, text = { Text(it) }) }
}
