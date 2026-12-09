package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.layout.*
import io.github.mitzacoder.kemiri.data.RememberedTabView
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private fun PullReviewFile.changedFile() = ChangedFile(path, previousPath, status, additions, deletions, binary, contentHash = contentHash)

@Composable internal fun PullReviewScreen(context: ProjectScreenContext, ref: String, modifier: Modifier, back: () -> Unit) {
    val client = context.backend.client
    val connection by client.state.collectAsStateWithLifecycle()
    val controls=LocalCodeChatControls.current
    val reader=LocalPullReaderChat.current
    val androidContext=LocalContext.current
    var selectedCode by remember(ref) { mutableStateOf<CodeContextAnchor?>(null) }
    val chipSource=remember(ref){ CodeContextSourcePull(ref=ref) }
    val canDraft=connection.supports("pull-review-submit")
    var draftAnchor by remember { mutableStateOf<PullDraftAnchor?>(null) }
    var draftThread by remember { mutableStateOf<String?>(null) }
    var draftItems by remember { mutableStateOf<List<PullDraftItem>>(emptyList()) }
    val project = context.route.projectId
    val source = remember(ref) { PullReviewSource(ref = ref) }
    val scope = rememberCoroutineScope()
    var review by remember(ref) { mutableStateOf<PullReviewSnapshot?>(null) }
    var error by remember(ref) { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    val resume = LocalCodeResume.current
    var mode by remember { mutableStateOf(if(resume?.state?.sinceReview == true) "since" else "all") }
    var chosen by remember { mutableStateOf(resume?.screenTab?.path) }
    var reveal by remember { mutableStateOf(false) }
    var filesOpen by remember { mutableStateOf(false) }
    val fileSheetState = rememberChangedFilesResumeState()
    var detailsOpen by remember { mutableStateOf(false) }
    var earlierOpen by remember { mutableStateOf(false) }
    LaunchedEffect(client, project, source, attempt) {
        busy = true; error = null
        when (val read = fetchChanges { client.request(PullReviewGetRequest(projectId = project, source = source)).review }) {
            is ChangesRead.Ready -> review = read.document
            is ChangesRead.Failed -> error = read.message
            else -> Unit
        }
        busy = false
    }
    var agentRead by remember(ref) { mutableStateOf<PullReviewNotesResponse?>(null) }
    var agentBusy by remember { mutableStateOf(false) }
    var helpOpen by remember(ref) { mutableStateOf(false) }
    var explainHunk by remember(ref) { mutableStateOf<Pair<String,String>?>(null) }
    val current = review
    suspend fun changeAgentNote(action: String, noteId: String? = null) {
        if (current == null || agentBusy) return
        agentBusy = true
        try {
            when (val read = fetchChanges { client.request(PullReviewNotesRequest(projectId = project, source = source, account = current.account, version = current.version, action = action, noteId = noteId)) }) {
                is ChangesRead.Ready -> agentRead = read.document
                is ChangesRead.Failed -> error = read.message
                else -> Unit
            }
        } finally { agentBusy = false }
    }
    LaunchedEffect(current?.version, current?.account, connection.supports("pull-review-notes")) {
        if (current != null && connection.supports("pull-review-notes")) while (true) {
            changeAgentNote("get")
            delay(2000)
        }
    }
    val listedFiles = if (mode == "since") current?.sinceFiles.orEmpty() else current?.files.orEmpty()
    val files = remember(listedFiles) { changedTreeOrder(listedFiles) { it.path } }
    val selected = files.find { it.path == chosen } ?: files.firstOrNull { !it.binary } ?: files.firstOrNull()
    LaunchedEffect(resume,selected?.path,selected?.contentHash,mode) { selected?.let { resume?.selectDiff(it.path,it.contentHash,mode,RememberedTabView(sinceReview = mode == "since")) } }
    val index = files.indexOf(selected)
    val fileRead by produceState<ChangesRead<PullReviewReadFileResponse>>(ChangesRead.Loading, current?.version, selected?.path, mode, reveal, attempt, current?.reviewed) {
        value = ChangesRead.Loading
        if (current != null && selected != null) value = fetchChanges { client.request(PullReviewReadFileRequest(projectId = project, source = source, account = current.account, version = current.version, path = selected.path, mode = mode, reveal = reveal)) }
    }
    val response = (fileRead as? ChangesRead.Ready)?.document
    val diff by produceState<ChangeDiff?>(null, response) {
        value = null
        if (response != null && response.binary != true && response.tooLarge != true && response.sensitive != true) value = withContext(Dispatchers.Default) { changeDiff(response.before?.text, response.after?.text) }
    }
    fun select(path: String) { resume?.selectDiff(path,files.find { it.path == path }?.contentHash,mode,RememberedTabView(sinceReview = mode == "since")); chosen = path; reveal = false; filesOpen = false }
    val inlineNotes = if (agentRead?.stale == false) agentRead?.read?.notes.orEmpty().filter { it.status == "open" && it.path == selected?.path && (mode == "all" || it.side == "after") } else emptyList()
    fun viewed(path: String) = files.find { it.path == path }?.let { file -> current?.viewed?.any { it.path == path && it.contentHash == file.contentHash } } == true
    fun mark(path: String, check: Boolean) {
        val hash = files.find { it.path == path }?.contentHash ?: return
        if (current == null || busy) return
        busy = true
        scope.launch {
            when (val read = fetchChanges { client.request(PullReviewSetViewedRequest(projectId = project, source = source, account = current.account, version = current.version, path = path, contentHash = hash, viewed = check)) }) {
                is ChangesRead.Ready -> review = current.copy(viewed = read.document.viewed)
                is ChangesRead.Failed -> error = read.message
                else -> Unit
            }
            busy = false
        }
    }
    fun rememberVersion() {
        if (current == null || busy) return
        busy = true
        scope.launch {
            when (val read = fetchChanges { client.request(PullReviewRememberRequest(projectId = project, source = source, account = current.account, version = current.version)) }) {
                is ChangesRead.Ready -> review = read.document.review
                is ChangesRead.Failed -> error = read.message
                else -> Unit
            }
            busy = false
        }
    }
    val chipEnabled = reader!=null && controls?.chipsEnabled==true && agentRead?.helpSupported==true && mode=="all" && selected!=null && !reveal && response?.sensitive!=true && response?.binary!=true && !hiddenCodePath(selected.path)
    OpenCodeFileChip(if(chipEnabled && response!=null) CodeContextAnchor(path=selected!!.path,source=chipSource) else null)
    Scaffold(modifier = modifier, topBar = {
        CompactChangesHeader(selected?.path?.substringAfterLast('/') ?: "Pull request", current?.let { "#${it.number} · ${it.title}" } ?: ref, "Back", back, { detailsOpen = true }, { filesOpen = true }, files.isNotEmpty()) { close ->
            ChangeWrapMenuItem(close)
            DropdownMenuItem(text = { Text("Refresh") }, enabled = !busy, onClick = { close(); attempt++ })
            DropdownMenuItem(text = { Text("Remember version privately") }, enabled = !busy && current != null && current.error == null, onClick = { close(); rememberVersion() })
            DropdownMenuItem(text = { Text("Earlier threads") }, onClick = { close(); earlierOpen = true })
        }
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding)) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(mode == "all", { mode = "all"; chosen = null; reveal = false }, { Text("All changes") })
                FilterChip(mode == "since", { mode = "since"; chosen = null; reveal = false }, { Text("Since my review") }, enabled = current?.reviewed != null)
            }
            if(agentRead?.helpSupported == true && current != null) TextButton(onClick={if(reader!=null)controls?.setHeight?.invoke(CodeChatHeight.Half) else helpOpen=true}) { Text("Ask about pull request") }
            if(canDraft&&current!=null)PullDraftControls(context,source,current,selected?.path,response,mode,draftAnchor,draftThread,{draftItems=it}){attempt++}
            (error ?: current?.error)?.let { Text(it, Modifier.padding(8.dp), color = MaterialTheme.colorScheme.error) }
            if (agentRead != null && current != null && diff == null) PullAgentReadCard(agentRead!!, agentBusy, current.state in listOf("OPEN", "DRAFT") && current.error == null, { scope.launch { changeAgentNote("start") } }, { mode = "all"; select(it) })
            if (current?.truncated == true) Text("Partial file list", Modifier.padding(8.dp))
            when {
                current == null && busy -> ChangesLoading()
                current == null -> ChangesNotice("Could not open pull request") { attempt++ }
                selected == null -> ChangesNotice("No file changes in this comparison.")
                else -> {
                    ChangeFileNavigation(selected.changedFile(), index, files.size, { select(files[index - 1].path) }, { select(files[index + 1].path) }, viewed(selected.path), { mark(selected.path,it) }, viewedEnabled = !busy)
                    if (selected.replayConflict == true) Text("The earlier version conflicts with the new base. Showing old and new file.", Modifier.padding(8.dp))
                    when {
                        fileRead is ChangesRead.Failed -> ChangesNotice((fileRead as ChangesRead.Failed).message) { attempt++ }
                        response == null -> ChangesLoading()
                        response.sensitive == true -> { ChangesNotice("File hidden by default."); TextButton(onClick = { reveal = true }) { Text("Show") } }
                        response.binary == true -> ChangesNotice("Binary file. No text diff is available.")
                        response.tooLarge == true -> PlainChangePatch(response.patch, response.patchTruncated == true)
                        diff != null -> {
                            val rows = response.threads
                            val placedDrafts=draftItems.filterIsInstance<PullDraftItemLine>().filter{mode=="all"&&it.anchor.path==selected.path}
                            val anchors = rows.mapNotNull { row -> row.line?.toInt()?.let { CodeAnchor(selected.path,row.thread.side,it,it,row.thread.quote) } } + inlineNotes.map { CodeAnchor(selected.path,it.side,it.line.toInt(),it.line.toInt(),it.quote) } + placedDrafts.map{CodeAnchor(it.anchor.path,it.anchor.side,it.anchor.endLine.toInt(),it.anchor.endLine.toInt(),it.anchor.quote)}
                            UnifiedChangeDiff(diff!!,selected.path,selected.previousPath,emptyList(),CodeReviewSource("pull"),null,onComment = { line,_ -> if(chipEnabled)selectedCode=codeRangeChip(selected.path,chipSource,line.side,if(line.side=="before")diff!!.before else diff!!.after,line.number,line.number,if(line.side=="before")response.before?.hash else response.after?.hash) else if(canDraft&&mode=="all")draftAnchor=PullDraftAnchor(selected.path,line.side,line.number.toLong(),line.number.toLong(),line.text) },onPin = {},inlineAnchors = anchors,readOnly = (!canDraft||mode!="all")&&!chipEnabled,wholeLineComment=chipEnabled,
                                inlineContent = { line -> 
                                    if(agentRead?.helpSupported == true && mode=="all" && !reveal && !hiddenCodePath(selected.path) && !line.unchanged) {
                                        val position=diff!!.lines.indexOf(line)
                                        if(position==0 || diff!!.lines[position-1].unchanged) {
                                            TextButton(onClick={
                                                val hunk=diff!!.lines.drop(position).takeWhile{!it.unchanged}
                                                fun range(numbers:List<Int>)=if(numbers.isEmpty()) "none" else "${numbers.first()}–${numbers.last()}"
                                                if(chipEnabled) {
                                                    val first=codeRangeChip(selected.path,chipSource,line.side,if(line.side=="before")diff!!.before else diff!!.after,line.number,line.number)
                                                    controls?.ask?.invoke(hunkCodeChips(diff!!,selected.path,chipSource,first,response.before?.hash,response.after?.hash),"Explain this change.")
                                                } else {
                                                explainHunk=java.util.UUID.randomUUID().toString() to "Explain the change in ${selected.path}, before lines ${range(hunk.mapNotNull{it.before})}, after lines ${range(hunk.mapNotNull{it.after})}."
                                                if(reader!=null)controls?.setHeight?.invoke(CodeChatHeight.Half) else helpOpen=true
                                                }
                                            }){Text("Explain hunk")}
                                        }
                                    }
                                    rows.filter { row -> row.line != null && row.line == (if (row.thread.side == "before") line.before else line.after)?.toLong() }.forEach { PullThread(it,if(canDraft){{draftThread=it.thread.id}} else null) }; inlineNotes.filter { note -> note.line == (if (note.side == "before") line.before else line.after)?.toLong() }.forEach { note -> PullAgentNoteCard(note, agentBusy) { action -> scope.launch { changeAgentNote(action,note.id) } } }; placedDrafts.filter{it.anchor.endLine==(if(it.anchor.side=="before")line.before else line.after)?.toLong()}.forEach{draft->OutlinedCard(Modifier.fillMaxWidth().padding(8.dp)){Column(Modifier.padding(8.dp)){Text("Private draft · not posted",color=MaterialTheme.colorScheme.primary);Text(draft.body);draft.suggestion?.let{Text(it)}}}} },
                                header = { agentRead?.let { PullAgentReadCard(it, agentBusy, current.state in listOf("OPEN", "DRAFT") && current.error == null, { scope.launch { changeAgentNote("start") } }, { mode = "all"; select(it) }) } },
                                footer = { val earlier = rows.filter { it.line == null }; if (earlier.isNotEmpty()) { Text("Earlier threads",Modifier.padding(8.dp),style=MaterialTheme.typography.titleSmall); earlier.forEach { PullThread(it) } } })
                        }
                        else -> ChangesLoading()
                    }
                }
            }
        }
    }
    selectedCode?.let { chip -> CodeSelectionMenu(chip,{selectedCode=null},ask={selectedCode=null;controls?.ask?.invoke(listOf(chip),null)},comment={selectedCode=null;if(canDraft)draftAnchor=PullDraftAnchor(chip.path,chip.side?:"after",chip.startLine!!,chip.endLine!!,chip.quotedText.orEmpty())},copy={selectedCode=null;copyCodeRange(androidContext,chip)}) }
    if (current != null && agentRead?.helpSupported == true) PullReviewHelp(context,source,current,agentRead!!,canDraft,helpOpen,explainHunk,{helpOpen=false},{review=it})
    if (filesOpen) ChangeFilesSheet(files.map { it.changedFile() },selected?.path,::viewed,::mark,::select, fileSheetState, canMark = !busy) { filesOpen = false }
    if (detailsOpen) ChangeDetailsSheet({ detailsOpen = false }) {
        current?.let { pr ->
            Text("#${pr.number} ${pr.title}",style=MaterialTheme.typography.titleLarge)
            Text("${pr.repo} · ${pr.author ?: "Unknown"} · ${pr.headBranch} → ${pr.baseBranch}")
            Text("${pr.state} · ${pr.reviewDecision.orEmpty()} · ${pr.mergeable.orEmpty()}")
            Text(pr.body.ifBlank { "No description" })
            Text("Checks",style=MaterialTheme.typography.titleSmall)
            pr.checks.forEach { Text("${it.name} · ${it.state}") }
            Text("Commits",style=MaterialTheme.typography.titleSmall)
            pr.commits.forEach { Text("${it.hash.take(8)} · ${it.subject}") }
            Text("${pr.threads.count { !it.resolved }} unresolved threads · ${pr.threads.count { it.resolved }} resolved")
            if (pr.threadsTruncated) Text("More threads on GitHub")
            pr.reviewed?.let { Text("Private review remembered ${it.at}") }
            Text("Nothing is posted to GitHub.")
            TextButton(onClick = ::rememberVersion, enabled = !busy && pr.error == null) { Text("Remember version privately") }
            val activityContext = LocalContext.current
            TextButton(onClick = { runCatching { activityContext.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW,android.net.Uri.parse(pr.url))) } }) { Text("Open on GitHub") }
        }
    }
    if (earlierOpen) ChangeDetailsSheet({ earlierOpen = false }) {
        Text("Review threads", style = MaterialTheme.typography.titleLarge)
        current?.threads.orEmpty().forEach { PullThread(PullReviewThreadPlacement(it,it.line)) }
    }
}

@Composable private fun PullThread(row: PullReviewThreadPlacement, reply: (() -> Unit)? = null) {
    val thread = row.thread
    var expanded by remember(thread.id) { mutableStateOf(!thread.resolved) }
    OutlinedCard(Modifier.fillMaxWidth().padding(horizontal = 8.dp,vertical = 4.dp)) {
        TextButton(onClick = { expanded = !expanded }) { Text("${if (thread.resolved) "Resolved" else "Unresolved"} · ${thread.side} ${row.line ?: thread.originalLine ?: "?"}${if (thread.outdated) " · Outdated" else ""}") }
        if (expanded) Column(Modifier.padding(12.dp),verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (row.line == null) Text(thread.quote,style=MaterialTheme.typography.bodySmall)
            thread.comments.forEach { comment -> Text("${comment.author ?: "Unknown"} · ${comment.at}",style=MaterialTheme.typography.labelSmall); Text(comment.body) }
            if (thread.truncated) Text("More replies on GitHub")
            if(reply!=null)TextButton(onClick=reply){Text("Draft reply")}
        }
    }
}
