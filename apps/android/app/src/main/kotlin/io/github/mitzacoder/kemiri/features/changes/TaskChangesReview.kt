package io.github.mitzacoder.kemiri.features.changes

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import io.github.mitzacoder.kemiri.data.RememberedTabView
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.data.wireJson
import kotlinx.serialization.Serializable
import io.github.mitzacoder.kemiri.features.files.*
import io.github.mitzacoder.kemiri.features.chat.*
import androidx.compose.ui.platform.LocalContext
import io.github.mitzacoder.kemiri.features.chat.CodeChatReviewStatus
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID

@Serializable private data class OpenTaskReviewEditor(val comment: TaskCodeReviewCommentDraft,val index: Int? = null)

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
    var selectedCode by remember { mutableStateOf<TaskCodeReviewCommentDraft?>(null) }
    var extending by remember { mutableStateOf<CodeAnchor?>(null) }
    val editorStorage = LocalContext.current.let { android -> remember(android) { PreferenceReviewStorage(android.applicationContext,"kemiri-code-reviews") } }
    val editorKey = remember(context.backend.config.key,project,reviewScope) { "task-editor:" + wireJson.encodeToString(listOf(context.backend.config.key,project,wireJson.encodeToString(TaskCodeReviewScope.serializer(),reviewScope))) }
    val savedEditor = remember(editorKey) { runCatching { editorStorage.get(editorKey)?.let { wireJson.decodeFromString(OpenTaskReviewEditor.serializer(),it) } }.getOrNull() }
    var editor by remember(editorKey) { mutableStateOf(savedEditor?.comment) }
    var editingIndex by remember(editorKey) { mutableStateOf(savedEditor?.index) }
    LaunchedEffect(editor == null) { if(editor == null) runCatching { editorStorage.remove(editorKey) } }
    var tray by rememberSaveable { mutableStateOf(false) }
    var detailsOpen by rememberSaveable { mutableStateOf(false) }
    var filesOpen by rememberSaveable { mutableStateOf(false) }
    val resume = LocalCodeResume.current
    val fileSheetState = rememberChangedFilesResumeState()
    var searching by rememberSaveable { mutableStateOf(false) }
    var timeline by rememberSaveable { mutableStateOf(false) }
    var sinceReview by rememberSaveable(route.diff) { mutableStateOf(resume?.state?.sinceReview ?: false) }
    var historyComparison by remember(route.diff) { mutableStateOf(route.diff?.let { pin ->
        if (pin.versions != null || pin.commitHash != null) ReviewComparison(pin.versions, pin.commitHash, "Cited version") else null
    } ?: resume?.state?.let { saved -> if(saved.comparisonVersions != null || saved.comparisonCommit != null) ReviewComparison(saved.comparisonVersions,saved.comparisonCommit,saved.comparisonSubject ?: "Compared versions") else null }) }
    var selectedKey by rememberSaveable(route.diff) { mutableStateOf(resume?.state?.reviewSelection) }
    var wantedPath by rememberSaveable(route.diff) { mutableStateOf(route.diff?.path ?: resume?.screenTab?.path) }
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
    val listedFiles = if (comparing) (comparisonsRead as? ChangesRead.Ready)?.document.orEmpty() else listing?.files.orEmpty().map { TaskReviewFile(it) }
    val files = remember(listedFiles, parts) { taskReviewTreeOrder(listedFiles, parts.map { it.id }) }
    val selected = files.firstOrNull { it.key == selectedKey } ?: files.firstOrNull { it.file.path == wantedPath } ?: files.firstOrNull { !it.file.binary } ?: files.firstOrNull()
    fun rememberReviewSelection(row: TaskReviewFile) {
        resume?.selectDiff(row.file.path, row.file.contentHash, row.key, RememberedTabView(sinceReview = sinceReview,
            reviewSelection = row.key, comparisonVersions = historyComparison?.pair, comparisonCommit = historyComparison?.commitHash,
            comparisonSubject = historyComparison?.title))
    }
    LaunchedEffect(resume,selected?.key,selected?.file?.contentHash, sinceReview, historyComparison) { selected?.let(::rememberReviewSelection) }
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
            val explicitCommit = selected.comparison?.commitHash
            if (explicitCommit != null) client.request(ChangesFileRequest(projectId = project, source = ChangeRequestSourceCommit(hash = explicitCommit), path = selected.file.path))
            else client.request(ChangesFileRequest(projectId = project, source = target, changeSet = true, path = selected.file.path,
                versions = selected.comparison?.pair, commitHash = selected.file.commitHash))
        }
    }
    }
    val response = (fileRead as? ChangesRead.Ready)?.document
    val controls = LocalCodeChatControls.current
    val android = LocalContext.current
    val pinPair = selected?.comparison?.pair
    val pinCommit = if (pinPair == null) selected?.comparison?.commitHash ?: selected?.file?.commitHash ?: listing?.commits?.singleOrNull()?.hash?.takeIf { !comparing && listing.diffMode == "range" } else null
    val chipSource = CodeContextSourcePart(taskId = requestId, partId = route.taskId, versions = pinPair, commitHash = pinCommit)
    OpenCodeFileChip(selected?.file?.path?.takeIf { response != null && response.sensitive != true && !hiddenCodePath(it) }?.let { CodeContextAnchor(it,chipSource) })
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
    fun select(row: TaskReviewFile) { rememberReviewSelection(row); selectedKey = row.key; wantedPath = row.file.path; filesOpen = false }
    BackHandler(busy || pendingDraft != null) { /* Don't leave an unconfirmed draft write behind. */ }
    val lastVerdict = lastReview?.codeReview?.let { last ->
        if (last.verdict == "approve" && !sameReviewedVersions(last.versions, versions)) "Approved earlier" else verdictLabel(last.verdict)
    }
    val comparisonLabel = historyComparison?.title ?: if (sinceReview) "Since my review" else "All files"
    val hasDraft = draft.comments.isNotEmpty() || draft.overall.isNotBlank() || draft.verdict != "comment"
    val draftCount = "${draft.comments.size} draft${if (draft.comments.size == 1) "" else "s"}"
    val canQuickOpen = connection.supports(PROJECT_FILES)
    if (searching && canQuickOpen) {
        // A multi-change review has no single revision. Use the project folder unless
        // the selected diff belongs to an explicit commit.
        val root = (selected?.file?.commitHash ?: selected?.comparison?.commitHash)?.let { CodeRootRevision(commit = it) } ?: CodeRootProject()
        QuickOpenScreen(context, Destination.Files(context.route, root = root, taskId = route.taskId), root.label(), modifier, close = { searching = false })
        return
    }
    Scaffold(modifier, topBar = {
        CompactChangesHeader(selected?.file?.path?.substringAfterLast('/') ?: "${route.taskId} Changes",
            listOfNotNull(comparisonLabel, route.taskId, if (selected?.file?.perCommit == true) "Per commit" else null, lastVerdict).joinToString(" · "), "Back to task", back,
            { detailsOpen = true }, { if (canQuickOpen) searching = true else filesOpen = true }, canQuickOpen || files.isNotEmpty(), backEnabled = !busy && pendingDraft == null, actionsEnabled = !busy && pendingDraft == null, quickOpen = canQuickOpen) { close ->
            ChangeWrapMenuItem(close)
            if (controls?.chipsEnabled == true) DropdownMenuItem(text = { Text("Explain hunk") }, enabled = diff != null && selected?.file?.path?.let { !hiddenCodePath(it) } == true, onClick = {
                close(); val path = selected?.file?.path; val document = diff
                if(path != null && document != null) controls.ask(hunkCodeChips(document,path,chipSource,beforeHash=response?.before?.hash,afterHash=response?.after?.hash),"Explain this change.")
            })
            if (canQuickOpen) DropdownMenuItem(text = { Text("Changed files") }, enabled = files.isNotEmpty(), onClick = { close(); filesOpen = true })
            DropdownMenuItem(text = { Text(if (hasDraft) "Review comments · $draftCount" else "Review comments") },
                enabled = review != null && listing != null && !busy, onClick = { close(); tray = true })
            DropdownMenuItem(text = { Text("Timeline") }, onClick = { close(); timeline = true })
            DropdownMenuItem(text = { Text("Change details") }, onClick = { close(); detailsOpen = true })
        }
    }, bottomBar = {
        Surface(shadowElevation = 4.dp) {
            Column {
            CodeChatReviewStatus()
            Row(Modifier.fillMaxWidth().navigationBarsPadding().height(48.dp).padding(horizontal = 4.dp),
                horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.CenterVertically) {
                FilterChip(draft.verdict == "request-changes", { save(draft.copy(verdict = "request-changes")) { tray = true } },
                    { Text("Request changes", maxLines = 1) }, enabled = ready && versions.isNotEmpty(), modifier = Modifier.heightIn(min = 48.dp))
                FilterChip(draft.verdict == "approve", { save(draft.copy(verdict = "approve")) { tray = true } },
                    { Text("Approve", maxLines = 1) }, enabled = ready && versions.isNotEmpty(), modifier = Modifier.heightIn(min = 48.dp))
                CodeChatReviewButton()
                if (hasDraft) TextButton({ tray = true }, enabled = ready, modifier = Modifier.heightIn(min = 48.dp),
                    contentPadding = PaddingValues(horizontal = 4.dp)) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("Send review", maxLines = 1)
                        if (draft.comments.isNotEmpty()) Text(draftCount, style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
            }
        }
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding)) {
            if (sinceReview && previous.any { old -> versions.none { it.changeKey == old.changeKey } })
                Text("Some previously reviewed changes are no longer active.", Modifier.padding(horizontal = 12.dp, vertical = 4.dp), color = Jarvis.colors.fgMuted)
            if (listing?.truncated == true) Text("Partial file list", Modifier.padding(horizontal = 12.dp), color = Jarvis.colors.fgMuted)
            if (problem != null && (!tray || review == null) && editor == null) {
                Text(problem!!, Modifier.padding(horizontal = 12.dp), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                Row {
                    if (pendingDraft != null) TextButton({ save(pendingDraft!!) }, enabled = !busy) { Text("Retry save") }
                    TextButton({ pendingDraft = null; problem = null; attempt++ }, enabled = !busy) { Text(if (pendingDraft != null) "Discard and reload" else "Reload") }
                }
            }
            when {
                listingRead is ChangesRead.Failed -> ChangesNotice((listingRead as ChangesRead.Failed).message) { attempt++ }
                listing == null -> ChangesLoading()
                comparing && comparisonsRead is ChangesRead.Failed -> ChangesNotice((comparisonsRead as ChangesRead.Failed).message) { attempt++ }
                comparing && comparisonsRead is ChangesRead.Loading -> ChangesLoading()
                selected == null -> ChangesNotice(if (sinceReview) "No files changed since the last review." else "No changed files in this selection.")
                else -> {
                    ChangeFileNavigation(selected.file, index, files.size, { select(files[index - 1]) }, { select(files[index + 1]) },
                        selected.mark?.let { it in review?.viewed.orEmpty() }, { viewed(selected, it) }, enabled = !busy && pendingDraft == null, viewedEnabled = ready)
                    if(extending != null) Row(Modifier.fillMaxWidth().padding(horizontal=12.dp),verticalAlignment=Alignment.CenterVertically) { Text("Tap the last line of the range", Modifier.weight(1f)); TextButton({extending=null}) { Text("Cancel") } }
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
                                UnifiedChangeDiff(diff!!, path, previousPath, emptyList(), source, extending,
                                    onComment = { line, range ->
                                        if (ready && (draft.comments.size < MAX_CODE_COMMENTS || controls?.chipsEnabled == true)) {
                                            val previous = extending?.takeIf { it.path == path }
                                            val side = previous?.side ?: line.side
                                            val document = if(side == "before") response.before else response.after
                                            val number = if(side == "before") line.before else line.after
                                            if(document != null && number != null) {
                                                val first = previous?.startLine ?: number
                                                val anchor = anchorCodeLines(codeLines(document.text),path,side,minOf(first,number),maxOf(first,number))
                                                if(anchor != null) {
                                                    resume?.keep()
                                                    resume?.selectRange(path,anchor.startLine,anchor.endLine,side)
                                                    if(range && previous == null && controls?.chipsEnabled == true) extending = anchor
                                                    else {
                                                        extending = null
                                                        val chosen = TaskCodeReviewCommentDraft(path,side,anchor.startLine.toLong(),anchor.endLine.toLong(),anchor.quotedText,document.hash,note="")
                                                        if(controls?.chipsEnabled == true) selectedCode = chosen else editor = chosen
                                                        editingIndex = null
                                                    }
                                                }
                                            }
                                        }
                                    }, onPin = {}, linked = route.diff?.takeIf { it.path == path }, wholeLineComment = controls?.chipsEnabled != true, inlineAnchors = located.mapNotNull { it.third } + draftLocated.mapNotNull { it.second },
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
    selectedCode?.let { chosen ->
        val chip = CodeContextAnchor(chosen.path,chipSource,chosen.side,chosen.startLine,chosen.endLine,chosen.quotedText,chosen.contentHash.takeIf { it.length in setOf(40,64) })
        CodeSelectionMenu(chip,{selectedCode=null},ask={selectedCode=null;controls?.ask?.invoke(listOf(chip),null)},comment={selectedCode=null;editor=chosen},copy={copyCodeRange(android,chip);selectedCode=null},explain={selectedCode=null;diff?.let{controls?.ask?.invoke(hunkCodeChips(it,chip.path,chipSource,chip,response?.before?.hash,response?.after?.hash),"Explain this change.")}})
    }
    if (detailsOpen) ChangeDetailsSheet({ detailsOpen = false }) {
        Text("${route.taskId} · ${route.title}", style = MaterialTheme.typography.titleMedium)
        Text(changes.groupingBy { it.state }.eachCount().entries.joinToString(" · ", prefix = "${changes.size} ${if (changes.size == 1) "change" else "changes"}" + if (changes.isNotEmpty()) " · " else "") { "${it.value} ${changeStateLabel(it.key).lowercase()}" }, color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
        lastVerdict?.let { Text(it, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge) }
        Text("Looking at", style = MaterialTheme.typography.labelLarge, color = Jarvis.colors.fgMuted)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            FilterChip(sinceReview, { sinceReview = true; historyComparison = null; selectedKey = null; wantedPath = null; detailsOpen = false },
                { Text("Since my review") }, enabled = lastReview != null, modifier = Modifier.heightIn(min = 48.dp))
            FilterChip(!comparing, { sinceReview = false; historyComparison = null; selectedKey = null; wantedPath = null; detailsOpen = false },
                { Text("All files") }, modifier = Modifier.heightIn(min = 48.dp))
        }
        historyComparison?.let { Text(it.title, style = MaterialTheme.typography.labelMedium) }
        TextButton({ detailsOpen = false; timeline = true }) { Text("Timeline") }
        selected?.let { row ->
            HorizontalDivider()
            ChangeFileFacts(row.file)
            Text(row.file.partIds.orEmpty().joinToString(" · ", transform = ::partTitle).ifEmpty { "On the task itself" } +
                if (row.file.perCommit == true) " · Per commit" else "", color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium)
        }
        Text("Long-press a line to comment", color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
    }
    if (filesOpen) TaskReviewFilesSheet(files, review?.viewed.orEmpty(), changes, parts, ::partTitle, ready, ::viewed, ::select, selected, fileSheetState, { filesOpen = false })
    if (timeline) TaskReviewTimeline(changes, review?.reviews.orEmpty(), timelineEntries, { comparison -> historyComparison = comparison; sinceReview = false; selectedKey = null; wantedPath = null; timeline = false }, { timeline = false })
    editor?.let { comment ->
        TaskLineCommentSheet(comment, busy, problem, { if (!busy && pendingDraft == null) editor = null }, { next ->
            val comments = (reviewRead?.draft?.comments ?: emptyList()).toMutableList()
            val index = editingIndex?.takeIf { i -> comments.getOrNull(i)?.let { it.path == comment.path && it.side == comment.side && it.startLine == comment.startLine } == true }
            if (index != null) comments[index] = next else comments.add(next)
            save(draft.copy(comments = comments)) { editor = null; editingIndex = null }
        }, discard = { pendingDraft = null; problem = null; editor = null; tray = false; attempt++ }, onDraftChange = { next -> runCatching { editorStorage.set(editorKey,wireJson.encodeToString(OpenTaskReviewEditor.serializer(),OpenTaskReviewEditor(next,editingIndex))) } })
    }
    if (tray && editor == null && review != null && listing != null) TaskReviewSendSheet(draft, earlierDraft, busy, problem, pendingDraft != null, close = { if (!busy && pendingDraft == null) tray = false },
        save = { save(it) }, confirmVersions = { save(draft.copy(versions = versions)) }, send = { send() },
        discard = { pendingDraft = null; problem = null; tray = false; attempt++ }, edit = { i -> editor = draft.comments[i]; editingIndex = i }, remove = { i -> save(draft.copy(comments = draft.comments.filterIndexed { index, _ -> index != i })) })
}
