package io.github.mitzacoder.kemiri.features.projects

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.protocol.ProjectsDeletePreviewResponse
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

/** A project can have dozens of workspaces. The worst come first and the rest are one tap away. */
private const val FIRST_WORKSPACES = 5

/** The open question of each computer. Above navigation, so it can be asked from project settings and from the archived list. */
@Composable internal fun ProjectDeleteSheets(repository: HarnessRepository) {
    val sessions by repository.sessions.collectAsStateWithLifecycle()
    for (session in sessions) key(session) {
        val question by session.projectDeletion.question.collectAsStateWithLifecycle()
        question?.let { ProjectDeleteSheet(it, session.config.name, session.projectDeletion) }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun ProjectDeleteSheet(question: ProjectDeleteQuestion, computer: String, store: ProjectDeletionStore) {
    val sending by rememberUpdatedState(question.sending)
    // A swipe must not hide a request that is on its way.
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { it != SheetValue.Hidden || !sending })
    ModalBottomSheet(onDismissRequest = { if (!question.sending) store.closeQuestion() }, sheetState = sheet, containerColor = Jarvis.colors.surface) {
        ProjectDeleteContent(question, computer, store::count, store::closeQuestion, store::confirm)
    }
}

@Composable private fun ProjectDeleteContent(question: ProjectDeleteQuestion, computer: String, retry: () -> Unit, cancel: () -> Unit, confirm: () -> Unit) {
    val preview = question.preview
    val blocked = preview?.blocked
    // With little room, such as a phone on its side or very large text, the buttons scroll with the rest.
    val pinned = LocalConfiguration.current.screenHeightDp / LocalDensity.current.fontScale >= 480
    val scroll = rememberScrollState()
    Column(Modifier.fillMaxWidth().then(if (pinned) Modifier else Modifier.verticalScroll(scroll)).padding(start = 18.dp, end = 18.dp, bottom = 16.dp)) {
        Column(if (pinned) Modifier.weight(1f, fill = false).verticalScroll(scroll) else Modifier) {
            Text(if (blocked == null) "Delete ${question.name} forever?" else "${question.name} cannot be deleted now",
                Modifier.semantics { heading() }, color = Jarvis.colors.fg, style = MaterialTheme.typography.titleLarge)
            Text(if (blocked != null) buildAnnotatedString { append(blocked) } else buildAnnotatedString {
                append("This removes the project from $computer and from your devices. ")
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("After 10 seconds it cannot be undone.") }
            }, Modifier.padding(top = 6.dp, bottom = 10.dp), style = MaterialTheme.typography.bodyMedium, color = if (blocked == null) Jarvis.colors.fgMuted else Jarvis.colors.fg)
            when {
                blocked != null -> Unit
                preview != null -> Preview(preview, computer)
                question.previewProblem != null -> Column {
                    Text(question.previewProblem, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = MaterialTheme.typography.bodyMedium, color = Jarvis.colors.danger)
                    TextButton(onClick = retry, modifier = Modifier.heightIn(min = 48.dp)) { Text("Try again") }
                }
                else -> Row(Modifier.fillMaxWidth().padding(vertical = 14.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    Text("Checking what would be deleted…", style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
        HorizontalDivider(color = Jarvis.colors.border)
        CodeFolder(preview?.kept?.codeFolder ?: question.path, exists = preview?.kept?.codeFolderExists != false)
        question.problem?.let {
            Text(it, Modifier.padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }, style = MaterialTheme.typography.bodyMedium, color = Jarvis.colors.danger)
        }
        Row(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End)) {
            OutlinedButton(onClick = cancel, enabled = !question.sending, modifier = Modifier.heightIn(min = 48.dp)) { Text(if (blocked == null) "Cancel" else "Close") }
            if (blocked == null) Button(onClick = confirm, enabled = !question.sending && preview != null, modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error, contentColor = MaterialTheme.colorScheme.onError)) {
                Text(if (preview != null && runningText(preview.running) != null) "Stop and delete" else "Delete forever")
            }
        }
    }
}

/** What the owner must know every time, so it never scrolls away. */
@Composable private fun CodeFolder(path: String, exists: Boolean) {
    val words = buildAnnotatedString {
        append(if (exists) "Your code in " else "The code folder ")
        withStyle(SpanStyle(fontFamily = FontFamily.Monospace)) { append(path) }
        append(if (exists) " stays as it is." else " is no longer there. Nothing else is touched.")
    }
    Text(words, Modifier.padding(top = 10.dp), color = Jarvis.colors.fg, style = MaterialTheme.typography.bodySmall, fontWeight = if (exists) FontWeight.Bold else null)
}

@Composable private fun Section(title: String?, color: Color = Jarvis.colors.fgMuted, content: @Composable ColumnScope.() -> Unit) {
    HorizontalDivider(color = Jarvis.colors.border)
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        title?.let { Text(it.uppercase(), Modifier.semantics { heading(); contentDescription = it }, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, color = color) }
        content()
    }
}

/** What deleting a project does: what goes, what the owner would regret, what is stopped, what stays. */
@Composable private fun Preview(preview: ProjectsDeletePreviewResponse, computer: String) {
    CompositionLocalProvider(LocalTextStyle provides MaterialTheme.typography.bodySmall, LocalContentColor provides Jarvis.colors.fg) {
        Section("Erased") {
            if (!preview.storeReadable) Text("Kemiri cannot open this project's history, so its chats and tasks could not be counted. You can still delete it.")
            erasedRows(preview).forEach { (label, what) ->
                Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(label, Modifier.width(88.dp), color = Jarvis.colors.fgMuted)
                    Text(what, Modifier.weight(1f))
                }
            }
        }
        val lost = lostWork(preview.workspaces)
        val saved = preview.erased.savedChanges
        if (lost.isNotEmpty() || saved > 0) Section("Would be lost" + if (lost.size > 1) " · ${lost.size} workspaces" else "", Jarvis.colors.warning) {
            var all by rememberSaveable { mutableStateOf(false) }
            // One hidden row would take the room of the button that hides it.
            val folds = lost.size > FIRST_WORKSPACES + 1
            if (folds) Text(lostSummary(lost))
            (if (folds && !all) lost.take(FIRST_WORKSPACES) else lost).forEach { workspace ->
                Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(workspace.label, Modifier.weight(2f), fontWeight = FontWeight.SemiBold)
                    Text(lostText(workspace), Modifier.weight(3f))
                }
            }
            if (folds) TextButton(onClick = { all = !all }, contentPadding = PaddingValues(0.dp),
                modifier = Modifier.heightIn(min = 48.dp).semantics { stateDescription = if (all) "Expanded" else "Collapsed" }) {
                Text(if (all) "Show fewer" else "Show all ${lost.size}")
            }
            if (saved > 0) Text("Changes saved from ${countOf(saved, "deleted coordinator")} are erased too.")
        }
        runningText(preview.running)?.let { running ->
            Section(null) { Text("● $running", Modifier.semantics { contentDescription = running }, fontWeight = FontWeight.SemiBold, color = Jarvis.colors.warning) }
        }
        Section("Stays") { keptRows(preview, computer).forEach { Text(it) } }
    }
}
