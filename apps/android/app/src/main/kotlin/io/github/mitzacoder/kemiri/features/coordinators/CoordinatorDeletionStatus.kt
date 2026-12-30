package io.github.mitzacoder.kemiri.features.coordinators

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.BackendSession
import io.github.mitzacoder.kemiri.data.HarnessRepository
import io.github.mitzacoder.kemiri.features.projects.ProjectDeletionNotices
import io.github.mitzacoder.kemiri.protocol.ThreadsDeletionEvent
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import java.time.Instant
import kotlinx.coroutines.delay

internal fun deletionSeconds(event: ThreadsDeletionEvent, now: Long): Long =
    if (event.status == "pending") secondsUntil(event.deadline, now) else 0

/** Seconds left to undo, never more than the ten there are. */
internal fun secondsUntil(deadline: String, now: Long): Long {
    val end = runCatching { Instant.parse(deadline).toEpochMilli() }.getOrNull() ?: return 0
    return ((end - now + 999) / 1000).coerceIn(0, 10)
}

@Composable internal fun rememberDeletionSeconds(event: ThreadsDeletionEvent): Long =
    rememberSecondsUntil(event.deadline.takeIf { event.status == "pending" })

@Composable internal fun rememberSecondsUntil(deadline: String?): Long {
    fun left() = deadline?.let { secondsUntil(it, System.currentTimeMillis()) } ?: 0
    val seconds by produceState(left(), deadline) {
        do {
            value = left()
            if (value > 0) delay(200)
        } while (value > 0)
    }
    return seconds
}

/**
 * Coordinators and projects being deleted. Lives above navigation, not just in the chat or session that requested
 * deletion. A full-screen dialog has a window of its own and draws these again.
 */
@Composable internal fun DeletionNotices(repository: HarnessRepository, modifier: Modifier) {
    val sessions by repository.sessions.collectAsStateWithLifecycle()
    Column(modifier.navigationBarsPadding().imePadding().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (session in sessions) key(session) {
            val state by session.deletions.collectAsStateWithLifecycle()
            for (event in state.active.values) key(event.operationId) { Countdown(session, event) }
            ProjectDeletionNotices(session)
            state.notice?.let { notice ->
                Snackbar(action = { TextButton(onClick = session::dismissDeletionNotice) { Text("Dismiss") } }) { Text(notice) }
            }
        }
    }
}

@Composable private fun Countdown(session: BackendSession, event: ThreadsDeletionEvent) {
    val roster by session.threads(event.projectId).snapshot.collectAsStateWithLifecycle()
    val title = roster.value?.threads?.find { it.id == event.threadId }?.title ?: "Coordinator"
    val seconds = rememberDeletionSeconds(event)
    Surface(shape = MaterialTheme.shapes.large, color = Jarvis.colors.surface, shadowElevation = 8.dp) {
        Row(Modifier.widthIn(max = 460.dp).fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(if (seconds > 0) "$title is paused and will be deleted in $seconds s." else "$title is being deleted…",
                Modifier.weight(1f), color = Jarvis.colors.fg, style = MaterialTheme.typography.bodyMedium)
            if (seconds > 0) OutlinedButton(onClick = { session.undoDeletion(event) }) { Text("Undo") }
        }
    }
}

@Composable internal fun DeletedCoordinator(openGeneral: () -> Unit) {
    Surface(Modifier.fillMaxSize(), color = Jarvis.colors.bg, contentColor = Jarvis.colors.fg) {
        Column(Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically)) {
            Text("∅", style = MaterialTheme.typography.headlineLarge, color = Jarvis.colors.fgMuted)
            Text("This coordinator was deleted", style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
            Text("Its chat, tasks and files are gone from this device too.", style = MaterialTheme.typography.bodyMedium,
                color = Jarvis.colors.fgMuted, textAlign = TextAlign.Center)
            Button(onClick = openGeneral) { Text("Go to General") }
        }
    }
}
