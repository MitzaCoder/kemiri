package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

@Composable private fun ReviewCommentCard(title: String, quote: String?, note: String, reply: String?, earlier: Boolean, extra: @Composable () -> Unit = {}) {
    Surface(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp), shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceContainerHigh) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            if (earlier && quote != null) Text(quote, style = changeCodeStyle)
            if (note.isNotBlank()) Text(note, style = MaterialTheme.typography.bodyMedium)
            if (reply != null) {
                HorizontalDivider(color = Jarvis.colors.border)
                Text("Agent reply", style = MaterialTheme.typography.labelMedium, color = Jarvis.colors.fgMuted)
                Text(reply, style = MaterialTheme.typography.bodyMedium)
            }
            extra()
        }
    }
}

@Composable internal fun SentCommentCard(comment: TaskCodeReviewComment, earlier: Boolean = false) = ReviewCommentCard(
    "Comment ${comment.number} · ${if (comment.state == "resolved") "Addressed" else "Open"}", comment.quotedText,
    listOfNotNull(comment.intent, comment.note.takeIf(String::isNotBlank), comment.replacement?.let { "Suggested edit:\n$it" }).joinToString("\n"), comment.reply, earlier)

@Composable internal fun DraftCommentCard(comment: TaskCodeReviewCommentDraft, edit: () -> Unit) = ReviewCommentCard(
    "Draft comment", comment.quotedText, comment.note, null, false) { TextButton(edit) { Text("Edit comment") } }

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun TaskLineCommentSheet(comment: TaskCodeReviewCommentDraft, busy: Boolean, problem: String?, close: () -> Unit,
                                              save: (TaskCodeReviewCommentDraft) -> Unit, discard: () -> Unit) {
    var note by rememberSaveable(comment) { mutableStateOf(comment.note) }
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { !busy || it != SheetValue.Hidden })) {
        Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Comment on code", style = MaterialTheme.typography.titleLarge)
            Text("${comment.path} · ${comment.side} line ${comment.startLine}", style = MaterialTheme.typography.labelMedium)
            Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh, shape = MaterialTheme.shapes.medium) {
                Text(comment.quotedText, Modifier.fillMaxWidth().padding(10.dp), style = changeCodeStyle)
            }
            OutlinedTextField(note, { note = it.take(4000) }, Modifier.fillMaxWidth(), label = { Text("Comment") }, enabled = !busy, minLines = 2, maxLines = 5)
            comment.intent?.let { Text("Intent: $it", style = MaterialTheme.typography.labelMedium) }
            comment.replacement?.let { Text("Suggested edit from another device:\n$it", style = changeCodeStyle) }
            problem?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                if (problem != null) TextButton(discard, enabled = !busy) { Text("Discard and reload") }
                else TextButton(close, enabled = !busy) { Text("Cancel") }
                Button({ save(comment.copy(note = note.trim())) }, enabled = !busy && (note.isNotBlank() || comment.intent != null || comment.replacement != null)) { Text(if (busy) "Saving…" else "Save comment") }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable internal fun TaskReviewSendSheet(draft: TaskCodeReviewDraft, earlierDraft: Boolean, busy: Boolean, problem: String?, pending: Boolean,
                                             close: () -> Unit, save: (TaskCodeReviewDraft) -> Unit, confirmVersions: () -> Unit, send: () -> Unit,
                                             discard: () -> Unit, edit: (Int) -> Unit, remove: (Int) -> Unit) {
    var overall by rememberSaveable(draft.overall) { mutableStateOf(draft.overall) }
    val noteChanged = overall != draft.overall
    ModalBottomSheet(onDismissRequest = { if (!noteChanged) close() }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true,
        confirmValueChange = { it != SheetValue.Hidden || (!busy && !pending && !noteChanged) })) {
        Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Send review", style = MaterialTheme.typography.titleLarge)
            Text("Saved drafts, Viewed marks and sent reviews are shared with the web. Sending leaves task status unchanged.", color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                for ((verdict, label) in listOf("comment" to "Comment", "request-changes" to "Request changes", "approve" to "Approve"))
                    FilterChip(draft.verdict == verdict, { save(draft.copy(verdict = verdict, overall = overall)) }, { Text(label) }, enabled = !busy && !pending)
            }
            draft.comments.forEachIndexed { index, comment ->
                Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh, shape = MaterialTheme.shapes.medium) {
                    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("Draft ${index + 1} · ${comment.path}:${comment.startLine}", style = MaterialTheme.typography.labelLarge)
                        Text(comment.quotedText, style = changeCodeStyle, maxLines = 3)
                        Text(comment.note)
                        Row {
                            TextButton({ edit(index) }, enabled = !busy && !pending && !noteChanged) { Text("Edit") }
                            TextButton({ remove(index) }, enabled = !busy && !pending && !noteChanged) { Text("Remove") }
                        }
                    }
                }
            }
            OutlinedTextField(overall, { overall = it.take(4000) }, Modifier.fillMaxWidth(), label = { Text("Overall note (optional)") }, enabled = !busy, minLines = 2, maxLines = 4)
            if (earlierDraft) {
                Text("This draft refers to earlier versions. Check the current changes before confirming the versions.", color = Jarvis.colors.warning)
                OutlinedButton(confirmVersions, enabled = !busy && !pending && !noteChanged) { Text("Confirm current versions") }
            }
            problem?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            if (noteChanged || pending) Button({ save(draft.copy(overall = overall)) }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("Save draft") }
            Button(send, enabled = !busy && !pending && !noteChanged && !earlierDraft && (draft.verdict != "comment" || draft.comments.isNotEmpty() || draft.overall.isNotBlank()), modifier = Modifier.fillMaxWidth()) { Text(if (busy) "Working…" else "Send review") }
            if (pending || problem != null) TextButton(discard, enabled = !busy) { Text("Discard local changes and reload") }
            else TextButton({ overall = draft.overall; close() }, enabled = !busy && !pending) { Text(if (noteChanged) "Discard unsaved note" else "Close") }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun TaskReviewFilesSheet(files: List<TaskReviewFile>, marks: List<TaskCodeViewedMark>, changes: List<ChangesListResponseChangesItem>,
                                              parts: List<PartsDigestPartsItem>, partTitle: (String) -> String, enabled: Boolean,
                                              viewed: (TaskReviewFile, Boolean) -> Unit, open: (TaskReviewFile) -> Unit, close: () -> Unit) {
    val groups = files.groupBy { it.file.partIds.orEmpty().sorted() }
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            item {
                Text("Changed files", style = MaterialTheme.typography.titleLarge)
                Text("${files.count { it.mark in marks }} of ${files.size} viewed", color = Jarvis.colors.fgMuted)
            }
            for ((ids, rows) in groups) {
                item {
                    Text(ids.joinToString(" · ", transform = partTitle).ifEmpty { "On the task itself" }, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 12.dp))
                    val states = changes.filter { if (ids.isEmpty()) it.partIds.isEmpty() else it.partIds.any { id -> id in ids } }
                    Text(states.map { changeStateLabel(it.state) }.distinct().joinToString(" · "), color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium)
                    for (id in ids) parts.find { it.id == id }?.codeReview?.let { review ->
                        val current = reviewedVersions(changes.filter { id in it.partIds })
                        Text(if (review.verdict == "approve" && !sameReviewedVersions(current, review.versions)) "Approved earlier" else verdictLabel(review.verdict), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                    }
                }
                items(rows) { row ->
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f).clickable { open(row) }.padding(vertical = 10.dp)) {
                            Text(row.file.path, style = MaterialTheme.typography.titleSmall)
                            Text("${row.file.status} · +${row.file.additions} −${row.file.deletions}" + if (row.file.perCommit == true) " · Per commit ${row.file.commitHash?.take(8).orEmpty()}" else "", color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
                        }
                        Checkbox(row.mark in marks, { viewed(row, it) }, enabled = enabled && row.mark != null)
                    }
                    HorizontalDivider(color = Jarvis.colors.border)
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun TaskReviewTimeline(changes: List<ChangesListResponseChangesItem>, reviews: List<BoardFeedback>, entries: List<BoardTimelineEntry>, compare: (ReviewComparison) -> Unit, close: () -> Unit) {
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item { Text("Timeline", style = MaterialTheme.typography.titleLarge) }
            items(changes) { change ->
                Text(change.subject, style = MaterialTheme.typography.titleMedium)
                Text(changeStateLabel(change.state), color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium)
                change.versions.forEach { version ->
                    Text(listOfNotNull(version.hash.take(8), version.firstSeen, version.workspace, version.runId, if (version.hash == change.selectedHash) "Current version" else null).joinToString(" · "), style = MaterialTheme.typography.bodySmall)
                    val current = change.selectedHash
                    if (current != null && current != version.hash && version.available != false) TextButton({ compare(ReviewComparison(pair = ChangesListRequestVersions(version.hash, current), title = change.subject)) }) { Text("Compare with current") }
                }
            }
            items(entries) { entry ->
                Text(entry.label, style = MaterialTheme.typography.titleSmall)
                Text(listOfNotNull(entry.at, entry.detail).joinToString(" · "), color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
            }
            items(reviews) { feedback ->
                feedback.codeReview?.let { review ->
                    Text("${verdictLabel(review.verdict)} · ${feedback.at}", style = MaterialTheme.typography.titleSmall)
                    if (review.overall.isNotBlank()) Text(review.overall)
                    review.comments.forEach { SentCommentCard(it, earlier = true) }
                }
            }
        }
    }
}
