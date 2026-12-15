package io.github.mitzacoder.kemiri.navigation

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.BackendSession
import io.github.mitzacoder.kemiri.data.BoardView
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.features.tasks.LaterChoice
import io.github.mitzacoder.kemiri.features.tasks.LaterDatePicker
import io.github.mitzacoder.kemiri.features.tasks.LaterTarget
import io.github.mitzacoder.kemiri.features.tasks.formatWaitingTime
import io.github.mitzacoder.kemiri.features.tasks.laterChoices
import io.github.mitzacoder.kemiri.protocol.BoardGetRequest
import io.github.mitzacoder.kemiri.protocol.BoardLater
import io.github.mitzacoder.kemiri.protocol.PullRequestsLaterRequest
import io.github.mitzacoder.kemiri.protocol.ThreadSummary
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

internal data class SidebarLaterRequest(
    val backend: BackendSession,
    val projectId: String,
    val kind: AttentionKind? = null,
    val coordinatorId: String? = null,
    val threads: List<ThreadSummary> = emptyList(),
    val pull: ProjectAttentionLink? = null,
)

internal class SidebarLaterState {
    var pending by mutableStateOf<SidebarLaterRequest?>(null)
        private set

    fun open(request: SidebarLaterRequest) { pending = request }
    fun dismiss() { pending = null }
}

@Composable internal fun rememberSidebarLaterState(): SidebarLaterState = remember { SidebarLaterState() }

private sealed interface SidebarLaterSubject {
    val label: String
    val urgent: Boolean
    val question: Boolean
    val record: BoardLater?

    data class Board(val target: LaterTarget) : SidebarLaterSubject {
        override val label get() = target.title
        override val urgent get() = target.urgent
        override val question get() = target.question
        override val record get() = target.record
    }

    data class Pull(val link: ProjectAttentionLink) : SidebarLaterSubject {
        override val label get() = link.pull?.let { "#${it.number} ${it.title}" } ?: link.action.label
        override val urgent get() = false
        override val question get() = false
        override val record get() = link.pull?.later
    }
}

/** One Later sheet for the whole drawer: project rows, coordinator rows and Needs you rows share it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SidebarLaterHost(state: SidebarLaterState, workDayStart: String) {
    val request = state.pending
    var subjects by remember(request) { mutableStateOf<List<SidebarLaterSubject>>(emptyList()) }
    var picked by remember(request) { mutableStateOf<SidebarLaterSubject?>(null) }
    var notice by remember(request) { mutableStateOf<String?>(null) }
    var error by remember(request) { mutableStateOf<String?>(null) }
    var busy by remember(request) { mutableStateOf(false) }
    var datePickerOpen by remember(request) { mutableStateOf(false) }
    var now by remember(request) { mutableStateOf(Instant.now()) }
    val scope = rememberCoroutineScope()
    val zone = ZoneId.systemDefault()

    LaunchedEffect(request) {
        val active = request ?: return@LaunchedEffect
        val link = active.pull
        if (link != null) {
            if (link.pull?.attentionKey == null || link.account == null) {
                notice = "Later is not available for this item."
                return@LaunchedEffect
            }
            val subject = SidebarLaterSubject.Pull(link)
            subjects = listOf(subject)
            picked = subject
            return@LaunchedEffect
        }
        try {
            val view = BoardView(board = active.backend.client.request(BoardGetRequest(projectId = active.projectId)).board)
            val targets = drawerLaterTargets(view, active.kind, active.coordinatorId, active.threads)
            subjects = targets.map(SidebarLaterSubject::Board)
            when {
                subjects.isEmpty() -> notice = "Nothing here can go to Later."
                subjects.size == 1 -> picked = subjects.single()
            }
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (e: Exception) { notice = e.message ?: "Could not read what can go to Later." }
    }

    fun save(subject: SidebarLaterSubject, choice: LaterChoice?) {
        val active = request ?: return
        if (busy) return
        busy = true
        error = null
        scope.launch {
            try {
                when (subject) {
                    is SidebarLaterSubject.Board -> {
                        val until = choice?.until?.toString()
                        active.backend.client.request(
                            subject.target.request(active.projectId, until, choice?.whenLast == true, workDayStart, zone),
                            explicitNulls = if (until == null) setOf("until") else emptySet(),
                        )
                    }
                    is SidebarLaterSubject.Pull -> {
                        val row = subject.link.pull ?: error("Missing pull request")
                        val account = subject.link.account ?: error("Missing pull account")
                        val key = row.attentionKey ?: error("Missing attention key")
                        active.backend.setPullRequestLater(PullRequestsLaterRequest(
                            account = account, url = row.url, attentionKey = key, expectedRevision = row.laterRevision ?: 0,
                            until = choice?.until?.toString(), whenLast = true.takeIf { choice?.whenLast == true },
                        ))
                    }
                }
                active.backend.refreshProjects()
                picked = null
                subjects = emptyList()
                state.dismiss()
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (e: Exception) { error = e.message ?: "Could not change Later. Try again." }
            finally { busy = false }
        }
    }

    notice?.let { message ->
        AlertDialog(onDismissRequest = { notice = null; state.dismiss() },
            confirmButton = { TextButton(onClick = { notice = null; state.dismiss() }) { Text("OK") } },
            text = { Text(message) })
    }
    error?.let { message ->
        AlertDialog(onDismissRequest = { error = null },
            confirmButton = { TextButton(onClick = { error = null }) { Text("OK") } },
            text = { Text(message) })
    }

    val subject = picked
    if (request != null && subject != null) {
        key(subject) {
            SidebarLaterSheet(subject, workDayStart, busy, now,
                onDismiss = { if (!busy) { picked = null; subjects = emptyList(); state.dismiss() } },
                onPickDate = { now = Instant.now(); datePickerOpen = true },
                onPostpone = { save(subject, it) },
                onBringBack = { save(subject, null) })
        }
        if (datePickerOpen) LaterDatePicker(now, zone, workDayStart, onDismiss = { datePickerOpen = false }) { until ->
            datePickerOpen = false
            save(subject, LaterChoice("Pick a date", until))
        }
    } else if (request != null && subjects.size > 1) {
        SidebarLaterChooser(subjects, onDismiss = { picked = null; subjects = emptyList(); state.dismiss() }) { picked = it }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SidebarLaterChooser(subjects: List<SidebarLaterSubject>, onDismiss: () -> Unit, onPick: (SidebarLaterSubject) -> Unit) {
    val colors = Jarvis.colors
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.surface, contentColor = colors.fg) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 24.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                LucideGlyph(Lucide.Clock, size = 20.dp, tint = colors.fgMuted)
                Text("Later", style = MaterialTheme.typography.titleLarge)
            }
            Text("Choose what to put aside", Modifier.padding(top = 4.dp, bottom = 8.dp), style = MaterialTheme.typography.bodyMedium, color = colors.fgMuted)
            subjects.forEach { subject ->
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button) { onPick(subject) }.padding(vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(subject.label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    LucideGlyph(Lucide.ChevronRight, size = 16.dp, tint = colors.fgMuted)
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SidebarLaterSheet(
    subject: SidebarLaterSubject, workDayStart: String, busy: Boolean, now: Instant,
    onDismiss: () -> Unit, onPickDate: () -> Unit, onPostpone: (LaterChoice) -> Unit, onBringBack: () -> Unit,
) {
    val colors = Jarvis.colors
    val zone = ZoneId.systemDefault()
    val choices = laterChoices(now, zone, workDayStart, subject.urgent, subject.question)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.surface, contentColor = colors.fg) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 20.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                LucideGlyph(Lucide.Clock, size = 20.dp, tint = colors.fgMuted)
                Text("Later", style = MaterialTheme.typography.titleLarge)
            }
            Text(subject.label, Modifier.padding(top = 3.dp, bottom = 12.dp), style = MaterialTheme.typography.bodyMedium,
                color = colors.fgMuted, maxLines = 3, overflow = TextOverflow.Ellipsis)
            for (choice in choices) {
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(enabled = !busy, role = Role.Button) {
                    if (choice.pickDate) onPickDate() else onPostpone(choice)
                }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(choice.label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                    choice.until?.let { Text(formatWaitingTime(it.toString(), zone), style = MaterialTheme.typography.labelSmall, color = colors.fgMuted) }
                    if (choice.pickDate) LucideGlyph(Lucide.ChevronRight, size = 16.dp, tint = colors.fgMuted)
                }
            }
            if (subject.record != null) TextButton(onClick = onBringBack, enabled = !busy) { Text("Bring back now") }
            Text(if (subject.urgent) "Warnings and failures come back by the next work-day start." else "Agents will not ask again until then.",
                Modifier.padding(top = 8.dp), style = MaterialTheme.typography.labelSmall, color = colors.fgMuted)
        }
    }
}
