package io.github.mitzacoder.kemiri.features.projects

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.coordinators.rememberSecondsUntil
import io.github.mitzacoder.kemiri.protocol.ProjectSummary
import io.github.mitzacoder.kemiri.protocol.ProjectsDeletionEvent
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.delay

/** The words for where a deletion stands. [detail] is a second, quieter line. A [passing] notice goes by itself, so it never stays over the message box. */
internal data class ProjectDeletionWords(val title: String, val detail: String? = null, val passing: Boolean = false)

internal fun projectDeletionWords(event: ProjectsDeletionEvent): ProjectDeletionWords = when (event.status) {
    "pending" -> ProjectDeletionWords("Deleting ${event.name}", event.problem)
    "deleting" -> ProjectDeletionWords("Deleting ${event.name}…")
    "cancelled" -> ProjectDeletionWords("${event.name} was kept.", passing = true)
    "failed" -> ProjectDeletionWords("${event.name} was not deleted.", event.problem ?: "Nothing was erased and the project works as before.")
    else -> when {
        event.erasing != true -> ProjectDeletionWords("${event.name} was deleted.", passing = true)
        event.problem != null -> ProjectDeletionWords("${event.name} was deleted.", event.problem)
        else -> ProjectDeletionWords("${event.name} was deleted.", "Kemiri is still freeing space.", passing = true)
    }
}

@Composable internal fun ProjectDeletionNotices(session: BackendSession) {
    val deletions by session.projectDeletion.deletions.collectAsStateWithLifecycle()
    for (event in deletions.shown.values) key(event.operationId) { DeletionNotice(session.projectDeletion, event) }
}

@Composable private fun DeletionNotice(store: ProjectDeletionStore, event: ProjectsDeletionEvent) {
    val words = projectDeletionWords(event)
    val pending = event.status == "pending"
    val seconds = rememberSecondsUntil(event.deadline.takeIf { pending })
    if (words.passing) LaunchedEffect(event) { delay(6_000); store.dismiss(event) }
    val detail = words.detail ?: if (pending && seconds > 0) "$seconds s left to undo" else null
    Surface(shape = MaterialTheme.shapes.large, color = Jarvis.colors.surface, shadowElevation = 8.dp) {
        Row(Modifier.widthIn(max = 460.dp).fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 6.dp, bottom = 6.dp).heightIn(min = 48.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            // Read once. Without its own words, TalkBack would read every second of the countdown.
            Column(Modifier.weight(1f).semantics(mergeDescendants = true) {
                liveRegion = LiveRegionMode.Polite
                if (pending) contentDescription = listOfNotNull(words.title, words.detail ?: "You can undo this for a few seconds.").joinToString(". ")
            }) {
                Text(words.title, color = Jarvis.colors.fg, style = MaterialTheme.typography.bodyMedium)
                detail?.let { Text(it, color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall) }
            }
            // The computer decides when Undo is over, not this phone's clock.
            if (pending) OutlinedButton(onClick = { store.undo(event) }, modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = "Undo deleting ${event.name}" }) { Text("Undo") }
            else if (event.status != "deleting") IconButton(onClick = { store.dismiss(event) }) { LucideGlyph(Lucide.X, size = 16.dp, contentDescription = "Dismiss") }
        }
    }
}

@Composable internal fun DeletedProject(openProjects: () -> Unit) {
    Surface(Modifier.fillMaxSize(), color = Jarvis.colors.bg, contentColor = Jarvis.colors.fg) {
        Column(Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically)) {
            Text("This project was deleted", Modifier.semantics { heading(); liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
            Text("Its chats, tasks and files are gone from this device too. Its code folder stays as it was.",
                style = MaterialTheme.typography.bodyMedium, color = Jarvis.colors.fgMuted, textAlign = TextAlign.Center)
            Button(onClick = openProjects, modifier = Modifier.heightIn(min = 48.dp)) { Text("Go to projects") }
        }
    }
}

/** Opens the sheet that says what would be erased. Only offer it where [PROJECT_DELETE_FEATURE] is supported. */
@Composable internal fun DeleteProjectButton(backend: BackendSession, project: ProjectSummary) {
    val connection by backend.client.state.collectAsStateWithLifecycle()
    val deletions by backend.projectDeletion.deletions.collectAsStateWithLifecycle()
    val underWay = deletions.shown[project.id]?.status.let { it == "pending" || it == "deleting" }
    OutlinedButton(
        enabled = connection.status == ConnectionStatus.Ready && !underWay,
        onClick = { backend.projectDeletion.ask(project) },
        modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = "Delete ${project.name}" },
        colors = ButtonDefaults.outlinedButtonColors(contentColor = Jarvis.colors.danger),
    ) { Text("Delete…", fontWeight = FontWeight.Medium) }
}
