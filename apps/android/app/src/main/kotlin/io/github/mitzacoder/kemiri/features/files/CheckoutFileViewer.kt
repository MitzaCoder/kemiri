package io.github.mitzacoder.kemiri.features.files

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.changes.*
import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import java.util.UUID

@Composable internal fun CheckoutFileViewer(context: ProjectScreenContext, route: Destination.Files, path: String,
    read: ChangesRead<FilesReadResponse>, reveal: () -> Unit, retry: () -> Unit,
    sourceMode: Boolean, setSourceMode: (Boolean) -> Unit, tray: Boolean, setTray: (Boolean) -> Unit, sensitive: Boolean = false) {
    when (val response = read) {
        ChangesRead.Loading -> ChangesLoading()
        is ChangesRead.Failed -> ChangesNotice(response.message, retry)
        is ChangesRead.Ready -> {
            val file = checkoutFile(response.document)
            when (file) {
                CheckoutFile.Sensitive -> Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Hidden by default", style = MaterialTheme.typography.titleMedium)
                    Text("This filename may contain sensitive material.", color = Jarvis.colors.fgMuted)
                    OutlinedButton(reveal) { Text("Show") }
                }
                is CheckoutFile.Binary -> ChangesNotice("Binary file · ${file.mime}")
                is CheckoutFile.TooLarge -> ChangesNotice("Too large to preview · ${fileBytes(file.bytes)}")
                CheckoutFile.Unavailable -> ChangesNotice("No text preview is available.")
                is CheckoutFile.Text -> FileSourceReview(context, route, path, file, sourceMode, setSourceMode, tray, setTray, sensitive)
            }
        }
    }
}

@Composable private fun FileSourceReview(context: ProjectScreenContext, route: Destination.Files, path: String, file: CheckoutFile.Text, sourceMode: Boolean, setSourceMode: (Boolean) -> Unit, tray: Boolean, setTray: (Boolean) -> Unit, sensitive: Boolean) {
    val android = LocalContext.current
    val scope = rememberCoroutineScope()
    val storage = remember(android) { PreferenceReviewStorage(android.applicationContext, "kemiri-code-reviews") }
    val root = route.root.rootKey()
    val reviewKey = remember(context.backend.config.key, route.chat.projectId, root, path) {
        "file-review.v1:" + Json.encodeToString(listOf(context.backend.config.key, route.chat.projectId, root, path))
    }
    val source = remember(root, path, file.hash) { CodeReviewSource("file", root = root, path = path, hash = file.hash) }
    val lines by produceState(emptyList<String>(), file.hash) { value = withContext(Dispatchers.Default) { codeLines(file.text) } }
    var review by remember(reviewKey) { mutableStateOf(loadCodeReview(storage, reviewKey)) }
    val controls = LocalCodeChatControls.current
    val resume = LocalCodeResume.current
    val rememberedSelection = resume?.screenTab?.takeIf { it.path==path }?.selection
    val linkedRange = resume?.screenTab?.takeIf { it.path == path }?.linkedRange ?: route.line?.let { io.github.mitzacoder.kemiri.data.CodeResumeRange(it,route.endLine) }
    var selectedCode by remember { mutableStateOf<CodeComment?>(null) }
    val editorKey = "$reviewKey:editor"
    var editor by remember(editorKey) { mutableStateOf(loadCodeReview(storage,editorKey).comments.firstOrNull()) }
    LaunchedEffect(editor == null) { if(editor == null) storage.remove(editorKey) }
    var extending by remember { mutableStateOf<CodeComment?>(null) }
    var sending by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf<String?>(null) }
    fun update(next: CodeReview) {
        review = next
        if (!saveCodeReview(storage, reviewKey, next)) status = "Could not save on this device. Keep this screen open until sending."
    }
    LaunchedEffect(lines, source) {
        if (lines.isEmpty() || review.attempt != null) return@LaunchedEffect
        val reconciled = reconcileFileComments(review.comments, source, lines)
        if (reconciled != review.comments) update(review.copy(comments = reconciled))
    }
    fun comment(number: Int, range: Boolean) {
        if (sending) return
        val previous = extending
        if (previous == null && review.comments.size >= MAX_CODE_COMMENTS) { status = "This review holds 40 comments."; setTray(true); return }
        val start = previous?.anchor?.startLine ?: number
        val anchor = anchorCodeLines(lines, path, "file", minOf(start, number), maxOf(start, number))
        if (anchor != null) { resume?.keep(); resume?.selectRange(path,anchor.startLine,anchor.endLine,"file") }
        if (anchor == null) { status = "Select up to 100 lines and 4,000 characters."; return }
        val draft = previous?.copy(anchor = anchor, replacement = extendReplacement(lines, anchor, previous))
            ?: CodeComment(UUID.randomUUID().toString(), source, anchor)
        if ((draft.replacement?.length ?: 0) > MAX_CODE_QUOTE) { status = "The replacement would be too long for this range."; return }
        status = null
        if (previous == null && range) extending = draft else { extending = null; if (controls?.chipsEnabled == true) selectedCode = draft else editor = draft }
    }
    fun transfer(toDraft: Boolean) {
        if (sending || review.comments.isEmpty()) return
        sending = true; status = null
        val recipient = route.chat.copy(threadId = reviewThreadId(route.taskId, (route.root as? CodeRootThread)?.threadId ?: route.chat.threadId),
            workerId = null, highlight = null)
        scope.launch {
            try {
                val message = formatCodeReview(source, review)
                if (toDraft) appendArtifactReviewDraft(android, context, recipient, message, route.taskId)
                else {
                    val attempt = codeReviewAttempt(review.attempt, message)
                    update(review.copy(attempt = attempt))
                    submitReview(context, recipient, message, route.taskId, attempt.requestId)
                }
                update(CodeReview()); setTray(false)
                if (toDraft) context.navigate(recipient)
                else status = if (route.taskId == null) "Review sent to chat." else "Review sent to ${route.taskId}."
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { status = "The review was not transferred. The comments are still here." }
            finally { sending = false }
        }
    }
    Column(Modifier.fillMaxSize()) {
        LaunchedEffect(sourceMode) { if (!sourceMode) extending = null }
        if (extending != null) Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Tap the last line of the range", Modifier.weight(1f))
            TextButton({ extending = null }) { Text("Cancel") }
        }
        status?.takeIf { !tray && editor == null }?.let { Text(it, Modifier.padding(12.dp)) }
        if (lines.isNotEmpty() && route.line != null && (route.endLine ?: route.line) > lines.size) {
            ChangesNotice("Linked lines ${route.line}${route.endLine?.let { "–$it" }.orEmpty()} extend past the end of this file (${lines.size} lines).")
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (!sourceMode) {
                val initial = remember(resume,path) { resume?.screenTab?.takeIf { it.path==path }?.pixelOffset ?: 0 }
                val markdownScroll = rememberScrollState(initial.coerceAtLeast(0))
                LaunchedEffect(resume,path,markdownScroll) { snapshotFlow { markdownScroll.value }.collect { offset -> resume?.place(path,0,offset,hash=file.hash) } }
                HarnessMarkdown(file.text, Modifier.fillMaxWidth().verticalScroll(markdownScroll).padding(16.dp))
            }
            else if (lines.isEmpty()) ChangesLoading()
            else {
                val highlighted = highlightedChangeLines(lines, path)
                val pins = remember(review.comments, source) {
                    review.comments.withIndex().filter { it.value.source == source && !it.value.outdated }.groupBy { it.value.anchor.startLine }
                }
                val focus = linkedRange?.line?.coerceIn(1, lines.size)
                val scroll = rememberResumedCodeList(path,((focus ?: 1)-3).coerceAtLeast(0),lines.size,file.hash)
                val codeScroll = rememberCodeLineScroll(source,path)
                LazyColumn(Modifier.codeListScroll(codeScroll), state = scroll, contentPadding = PaddingValues(vertical = 8.dp)) {
                    itemsIndexed(lines, key = { index, _ -> index }) { index, text ->
                        val number = index + 1
                        ReviewCodeLine(number, text, "Line $number", highlighted.getOrNull(index), pins = pins[number].orEmpty().map { it.index + 1 },
                            selected = extending?.let { number == it.anchor.startLine } ?: rememberedSelection?.let { number in it.line..(it.endLine ?: it.line) } ?: (linkedRange?.let { number in it.line..(it.endLine ?: it.line) } == true), onComment = { comment(number, it) }, onPin = { setTray(true) }, codeScroll = codeScroll)
                    }
                }
            }
        }
        if (review.comments.isNotEmpty()) Surface(shadowElevation = 4.dp) {
            Row(Modifier.fillMaxWidth().height(48.dp).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                TextButton({ setTray(true) }, enabled = !sending) { Text(reviewCommentCount(review.comments.size)) }
                Button({ setTray(true) }, enabled = !sending && review.comments.isNotEmpty()) { Text("Send") }
            }
        }
    }
    selectedCode?.let { chosen ->
        val anchor = codeRangeChip(path, route.root.codeChipSource(), "file", lines, chosen.anchor.startLine, chosen.anchor.endLine, file.hash)
        CodeSelectionMenu(anchor, { selectedCode = null }, ask = { selectedCode = null; controls?.ask?.invoke(listOf(anchor), null) },
            comment = { selectedCode = null; editor = chosen }, copy = { copyFileLink(android, route, path, chosen.anchor.startLine, chosen.anchor.endLine); selectedCode = null }, sensitive = sensitive)
    }
    val comment = editor
    if (comment != null) CodeCommentSheet(comment, review.comments.any { it.id == comment.id }, status, { editor = null; status = null },
        canExtend = !comment.outdated && comment.anchor.startLine == comment.anchor.endLine,
        copyLink = { copyFileLink(android, route, path, comment.anchor.startLine, comment.anchor.endLine) },
        onDraftChange = { saveCodeReview(storage,editorKey,CodeReview(comments=listOf(it))) },
        extend = { extending = it; setTray(false); editor = null; setSourceMode(true) }, save = { saved ->
            val existing = review.comments
            val next = review.copy(comments = if (existing.any { it.id == saved.id }) existing.map { if (it.id == saved.id) saved else it } else existing + saved)
            if (codeReviewFits(next)) { status = null; update(next); editor = null } else status = "This review is full. Send or remove a saved comment first."
        })
    else if (tray) CodeReviewSheet(route.taskId, review, sending, status, { if (!sending) setTray(false) },
        overall = { update(review.copy(overall = it)) }, edit = { editor = it; status = null },
        remove = { update(review.copy(comments = review.comments.filterNot { row -> row.id == it.id })) },
        send = { transfer(false) }, draft = { transfer(true) })
}

internal fun reconcileFileComments(comments: List<CodeComment>, source: CodeReviewSource, lines: List<String>): List<CodeComment> = comments.map { comment ->
    if (comment.anchor.side != "file" || comment.source.root != source.root || comment.source.path != source.path) comment
    else reanchorCodeLines(lines, comment.anchor)?.let { comment.copy(source = source, anchor = it, outdated = false) }
        ?: comment.copy(outdated = true)
}
