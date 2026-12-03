package io.github.mitzacoder.kemiri.features.changes

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.JarvisIconButton
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun TaskChangesReview(context: ProjectScreenContext, route: Destination.Changes, modifier: Modifier, back: () -> Unit) {
    val client = context.backend.client
    val project = context.route.projectId
    val board by context.board.view.collectAsStateWithLifecycle()
    val connection by client.state.collectAsStateWithLifecycle()
    val reviewScope = remember(route, board.tasks) { taskReviewScope(route.taskId, route.requestId, board.tasks) }
    val requestId = (reviewScope as? TaskCodeReviewScopePart)?.taskId ?: route.taskId
    val target = ChangeRequestSourceTask(taskId = route.taskId)
    val source = CodeReviewSource("task", taskId = route.taskId)
    val coroutine = rememberCoroutineScope()
    var attempt by remember { mutableIntStateOf(0) }
    var reviewRead by remember(reviewScope) { mutableStateOf<CodeReviewGetResponse?>(null) }
    var problem by remember(reviewScope) { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var pendingDraft by remember(reviewScope) { mutableStateOf<TaskCodeReviewDraft?>(null) }
    var editor by remember { mutableStateOf<TaskCodeReviewCommentDraft?>(null) }
    var editingIndex by remember { mutableStateOf<Int?>(null) }
    var tray by rememberSaveable { mutableStateOf(false) }
    var filesOpen by rememberSaveable { mutableStateOf(false) }
    var timeline by rememberSaveable { mutableStateOf(false) }
    var sinceReview by rememberSaveable { mutableStateOf(false) }
    var historyComparison by remember { mutableStateOf<ReviewComparison?>(null) }
    var selectedKey by rememberSaveable { mutableStateOf<String?>(null) }
    var wantedPath by rememberSaveable { mutableStateOf<String?>(null) }
    val listingRead by produceState<ChangesRead<ChangesListResponse>>(ChangesRead.Loading, project, target, attempt, connection.generation) {
        value = ChangesRead.Loading
        value = fetchChanges { client.request(ChangesListRequest(projectId = project, source = target, changeSet = true)) }
    }
    val listing = (listingRead as? ChangesRead.Ready)?.document
    val changes = listing?.changes.orEmpty()
    val versions = reviewedVersions(changes)
    val task = board.task(route.taskId)
    val request = board.task(requestId)
    val parts = request?.partsDigest?.parts.orEmpty()
    fun partTitle(id: String) = parts.find { it.id == id }?.title ?: board.task(id)?.title ?: id
    val boardFeedback = task?.timelineRevision
    LaunchedEffect(reviewScope, attempt, boardFeedback, busy, tray, editor, connection.generation) {
        // A restored tray still needs its initial snapshot. Once loaded, don't replace the
        // draft revision beneath an open editor or an unconfirmed local write.
        if (!busy && pendingDraft == null && (reviewRead == null || (!tray && editor == null))) when (val read = fetchChanges { client.request(CodeReviewGetRequest(projectId = project, scope = reviewScope)) }) {
            is ChangesRead.Ready -> { reviewRead = read.document; problem = null }
            is ChangesRead.Failed -> if (reviewRead == null) problem = read.message
            else -> Unit
        }
    }
    val review = reviewRead
    val lastReview = review?.reviews?.lastOrNull { it.codeReview != null }
    val previous = lastReview?.codeReview?.versions.orEmpty()
    val comparisons = when { historyComparison != null -> listOf(historyComparison!!); sinceReview -> comparisonsSinceReview(changes, previous); else -> emptyList() }
    val comparing = sinceReview || historyComparison != null
    val comparisonsRead by produceState<ChangesRead<List<TaskReviewFile>>>(ChangesRead.Loading, project, target, comparisons, comparing, attempt) {
        value = ChangesRead.Loading
        if (comparing) value = fetchChanges {
            comparisons.flatMap { comparison ->
                client.request(ChangesListRequest(projectId = project, source = target, changeSet = true, versions = comparison.pair, commitHash = comparison.commitHash))
                    .files.map { TaskReviewFile(it, comparison) }
            }
        }
    }
    val files = if (comparing) (comparisonsRead as? ChangesRead.Ready)?.document.orEmpty() else listing?.files.orEmpty().map { TaskReviewFile(it) }
    val selected = files.firstOrNull { it.key == selectedKey } ?: files.firstOrNull { it.file.path == wantedPath } ?: files.firstOrNull { !it.file.binary } ?: files.firstOrNull()
    val index = files.indexOf(selected)
    val relatedPartIds = selected?.file?.partIds.orEmpty().filter { it != route.taskId }.distinct()
    val relatedRevisions = relatedPartIds.map { board.task(it)?.timelineRevision }
    val relatedReviews by produceState(emptyList<BoardFeedback>(), reviewScope, relatedPartIds, relatedRevisions, attempt, connection.generation) {
        value = emptyList()
        if (reviewScope is TaskCodeReviewScopeTask) value = relatedPartIds.flatMap { partId ->
            (fetchChanges { client.request(CodeReviewGetRequest(projectId = project, scope = TaskCodeReviewScopePart(taskId = requestId, partId = partId))) } as? ChangesRead.Ready)?.document?.reviews.orEmpty()
        }
    }
    val timelineEntries by produceState(emptyList<BoardTimelineEntry>(), timeline, target, boardFeedback, connection.generation) {
        if (timeline) value = (fetchChanges { client.request(BoardTaskTimelineRequest(projectId = project, taskId = route.taskId, kinds = listOf("worker", "milestone"))) } as? ChangesRead.Ready)?.document?.entries.orEmpty()
    }
    val fileRead by key(selected?.key, attempt, connection.generation) { produceState<ChangesRead<ChangesFileResponse>>(ChangesRead.Loading, project, target) {
        value = ChangesRead.Loading
        if (selected != null) value = fetchChanges {
            client.request(ChangesFileRequest(projectId = project, source = target, changeSet = true, path = selected.file.path,
                versions = selected.comparison?.pair, commitHash = selected.file.commitHash ?: selected.comparison?.commitHash))
        }
    }
    }
    val response = (fileRead as? ChangesRead.Ready)?.document
    val diff by key(response) { produceState<ChangeDiff?>(null) {
        value = null
        if (response != null && response.binary != true && response.sensitive != true && response.tooLarge != true)
            value = withContext(Dispatchers.Default) { changeDiff(response.before?.text, response.after?.text) }
    }
    }
    val draft = pendingDraft ?: review?.draft ?: TaskCodeReviewDraft("comment", versions, emptyList(), "")
    val earlierDraft = !sameReviewedVersions(draft.versions, versions)
    val ready = review != null && listing != null && !busy && pendingDraft == null
    fun save(next: TaskCodeReviewDraft, after: () -> Unit = {}) {
        if (busy || reviewRead == null) return
        val revision = reviewRead!!.draftRevision
        busy = true; problem = null; pendingDraft = next
        coroutine.launch {
            when (val saved = fetchChanges { client.request(CodeReviewSaveDraftRequest(projectId = project, scope = reviewScope, expectedRevision = revision, draft = next)) }) {
                is ChangesRead.Ready -> {
                    reviewRead = reviewRead!!.copy(draftRevision = saved.document.draftRevision, draft = saved.document.draft)
                    pendingDraft = null; after()
                }
                is ChangesRead.Failed -> problem = saved.message
                else -> Unit
            }
            busy = false
        }
    }
    fun send() {
        val snapshot = reviewRead ?: return
        if (!ready || earlierDraft || snapshot.draft == null) return
        busy = true; problem = null
        // A retry after an unconfirmed response uses the same durable draft revision and request ID.
        val submitId = UUID.nameUUIDFromBytes("$project:$requestId:${route.taskId}:${snapshot.draftRevision}".toByteArray()).toString()
        coroutine.launch {
            when (val sent = fetchChanges { client.request(CodeReviewSubmitRequest(projectId = project, scope = reviewScope, draftRevision = snapshot.draftRevision, requestId = submitId)) }) {
                is ChangesRead.Ready -> {
                    reviewRead = snapshot.copy(draftRevision = sent.document.draftRevision, draft = sent.document.draft, reviews = snapshot.reviews.filterNot { it.id == sent.document.feedback.id } + sent.document.feedback)
                    wantedPath = selected?.file?.path
                    sinceReview = false; historyComparison = null; selectedKey = null
                    tray = false
                }
                is ChangesRead.Failed -> problem = sent.message
                else -> Unit
            }
            busy = false
        }
    }
    fun viewed(row: TaskReviewFile, checked: Boolean) {
        val mark = row.mark ?: return
        if (!ready) return
        busy = true; problem = null
        coroutine.launch {
            when (val saved = fetchChanges { client.request(CodeReviewSetViewedRequest(projectId = project, scope = reviewScope, mark = mark, viewed = checked)) }) {
                is ChangesRead.Ready -> reviewRead = reviewRead!!.copy(viewed = saved.document.viewed)
                is ChangesRead.Failed -> problem = saved.message
                else -> Unit
            }
            busy = false
        }
    }
    fun select(row: TaskReviewFile) { selectedKey = row.key; wantedPath = row.file.path; filesOpen = false }
    BackHandler(busy || pendingDraft != null) { /* Don't leave an unconfirmed draft write behind. */ }
    Scaffold(modifier, topBar = {
        Column {
            TopAppBar(title = { Text("${route.taskId} Changes") }, navigationIcon = { JarvisIconButton(Lucide.ArrowLeft, "Back to task", back, enabled = !busy && pendingDraft == null) },
                actions = { TextButton({ filesOpen = true }, enabled = files.isNotEmpty()) { Text("Files ${if (index < 0) 0 else index + 1}/${files.size}") } })
            Box(Modifier.fillMaxWidth().height(2.dp).background(Jarvis.colors.grad()))
        }
    }, bottomBar = {
        Surface(shadowElevation = 6.dp) {
            Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 12.dp, vertical = 4.dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    TextButton({ tray = true }, modifier = Modifier.weight(1f), enabled = review != null && !busy) { Text("${draft.comments.size} draft${if (draft.comments.size == 1) "" else "s"}") }
                    FilterChip(draft.verdict == "request-changes", { save(draft.copy(verdict = "request-changes")) { tray = true } }, { Text("Request changes") }, enabled = ready && versions.isNotEmpty())
                    FilterChip(draft.verdict == "approve", { save(draft.copy(verdict = "approve")) { tray = true } }, { Text("Approve") }, enabled = ready && versions.isNotEmpty())
                }
                Button({ tray = true }, Modifier.fillMaxWidth(), enabled = ready) { Text("Send review") }
            }
        }
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding)) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp)) {
                Text(route.title, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(changes.groupingBy { it.state }.eachCount().entries.joinToString(" · ", prefix = "${changes.size} ${if (changes.size == 1) "change" else "changes"}" + if (changes.isNotEmpty()) " · " else "") { "${it.value} ${changeStateLabel(it.key).lowercase()}" }, color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    FilterChip(sinceReview, { sinceReview = true; historyComparison = null; selectedKey = null; wantedPath = null }, { Text("Since my review") }, enabled = lastReview != null)
                    FilterChip(!comparing, { sinceReview = false; historyComparison = null; selectedKey = null; wantedPath = null }, { Text("All files") })
                    TextButton({ timeline = true }) { Text("Timeline") }
                }
                if (historyComparison != null) Text(historyComparison!!.title, style = MaterialTheme.typography.labelMedium)
                if (sinceReview && previous.any { old -> versions.none { it.changeKey == old.changeKey } }) Text("Some previously reviewed changes are no longer active.", color = Jarvis.colors.fgMuted)
                if (listing?.truncated == true) Text("Partial file list", color = Jarvis.colors.fgMuted)
                if (lastReview?.codeReview != null) {
                    val last = lastReview.codeReview
                    Text(if (last.verdict == "approve" && !sameReviewedVersions(last.versions, versions)) "Approved earlier" else verdictLabel(last.verdict), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
                }
                if (problem != null && (!tray || review == null) && editor == null) {
                    Text(problem!!, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                    Row {
                        if (pendingDraft != null) TextButton({ save(pendingDraft!!) }, enabled = !busy) { Text("Retry save") }
                        TextButton({ pendingDraft = null; problem = null; attempt++ }, enabled = !busy) { Text(if (pendingDraft != null) "Discard and reload" else "Reload") }
                    }
                }
            }
            HorizontalDivider()
            when {
                listingRead is ChangesRead.Failed -> ChangesNotice((listingRead as ChangesRead.Failed).message) { attempt++ }
                listing == null -> ChangesLoading()
                comparing && comparisonsRead is ChangesRead.Failed -> ChangesNotice((comparisonsRead as ChangesRead.Failed).message) { attempt++ }
                comparing && comparisonsRead is ChangesRead.Loading -> ChangesLoading()
                selected == null -> ChangesNotice(if (sinceReview) "No files changed since the last review." else "No changed files in this selection.")
                else -> {
                    Text(selected.file.partIds.orEmpty().joinToString(" · ", transform = ::partTitle).ifEmpty { "On the task itself" } +
                        if (selected.file.perCommit == true) " · Per commit" else "", Modifier.padding(horizontal = 16.dp, vertical = 4.dp), color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium)
                    ChangeFileBar(selected.file, index, files.size, { filesOpen = true }, { select(files[index - 1]) }, { select(files[index + 1]) })
                    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("Long-press a line to comment", style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted, modifier = Modifier.weight(1f))
                        val mark = selected.mark
                        if (mark != null) Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable(enabled = ready) { viewed(selected, mark !in review?.viewed.orEmpty()) }) {
                            Checkbox(mark in review?.viewed.orEmpty(), { viewed(selected, it) }, enabled = ready)
                            Text("Viewed", style = MaterialTheme.typography.labelMedium)
                        }
                    }
                    HorizontalDivider()
                    when {
                        fileRead is ChangesRead.Failed -> ChangesNotice((fileRead as ChangesRead.Failed).message) { attempt++ }
                        response == null -> ChangesLoading()
                        response.sensitive == true -> ChangesNotice("This file is hidden by the backend.")
                        response.binary == true -> ChangesNotice("Binary file. No text diff is available.")
                        response.tooLarge == true -> PlainChangePatch(response.patch, response.patchTruncated == true)
                        diff != null -> {
                            val path = selected.file.path
                            val previousPath = selected.file.previousPath
                            val threads = (review?.reviews.orEmpty() + relatedReviews).distinctBy { it.codeReview?.requestId }.flatMap { feedback -> feedback.codeReview?.comments.orEmpty().map { feedback.id to it } }.filter { (_, comment) -> comment.path == path || comment.path == previousPath }
                            val located = threads.map { (feedbackId, comment) -> Triple(feedbackId, comment, reviewAnchor(comment.asDraft(), path, response)) }
                            val draftLocated = draft.comments.withIndex().filter { it.value.path == path || it.value.path == previousPath }.map { it to reviewAnchor(it.value, path, response) }
                            key(selected.key) {
                                UnifiedChangeDiff(diff!!, path, previousPath, emptyList(), source, null,
                                    onComment = { line, _ ->
                                        if (ready && draft.comments.size < MAX_CODE_COMMENTS) {
                                            val document = if (line.side == "before") response.before else response.after
                                            if (document != null && line.text.length <= MAX_CODE_QUOTE) {
                                                editor = TaskCodeReviewCommentDraft(path, line.side, line.number.toLong(), line.number.toLong(), line.text, document.hash, note = "")
                                                editingIndex = null
                                            }
                                        }
                                    }, onPin = {}, wholeLineComment = true, inlineAnchors = located.mapNotNull { it.third } + draftLocated.mapNotNull { it.second },
                                    inlineContent = { line ->
                                        fun at(anchor: CodeAnchor?) = anchor != null && (if (anchor.side == "before") line.before else line.after) == anchor.startLine
                                        located.filter { at(it.third) }.forEach { (_, comment, _) -> SentCommentCard(comment) }
                                        draftLocated.filter { at(it.second) }.forEach { (entry, _) -> DraftCommentCard(entry.value) { editor = entry.value; editingIndex = entry.index } }
                                    }, header = {
                                        if (located.any { it.third == null }) {
                                            Text("Earlier comments", Modifier.padding(12.dp), style = MaterialTheme.typography.labelLarge)
                                            located.filter { it.third == null }.forEach { (_, comment, _) -> SentCommentCard(comment, earlier = true) }
                                        }
                                    })
                            }
                        }
                        else -> ChangesLoading()
                    }
                }
            }
        }
    }
    if (filesOpen) TaskReviewFilesSheet(files, review?.viewed.orEmpty(), changes, parts, ::partTitle, ready, ::viewed, ::select, { filesOpen = false })
    if (timeline) TaskReviewTimeline(changes, review?.reviews.orEmpty(), timelineEntries, { comparison -> historyComparison = comparison; sinceReview = false; selectedKey = null; wantedPath = null; timeline = false }, { timeline = false })
    editor?.let { comment ->
        TaskLineCommentSheet(comment, busy, problem, { if (!busy && pendingDraft == null) editor = null }, { next ->
            val comments = (reviewRead?.draft?.comments ?: emptyList()).toMutableList()
            editingIndex?.let { comments[it] = next } ?: comments.add(next)
            save(draft.copy(comments = comments)) { editor = null; editingIndex = null }
        }, discard = { pendingDraft = null; problem = null; editor = null; tray = false; attempt++ })
    }
    if (tray && editor == null && review != null && listing != null) TaskReviewSendSheet(draft, earlierDraft, busy, problem, pendingDraft != null, close = { if (!busy && pendingDraft == null) tray = false },
        save = { save(it) }, confirmVersions = { save(draft.copy(versions = versions)) }, send = { send() },
        discard = { pendingDraft = null; problem = null; tray = false; attempt++ }, edit = { i -> editor = draft.comments[i]; editingIndex = i }, remove = { i -> save(draft.copy(comments = draft.comments.filterIndexed { index, _ -> index != i })) })
}
