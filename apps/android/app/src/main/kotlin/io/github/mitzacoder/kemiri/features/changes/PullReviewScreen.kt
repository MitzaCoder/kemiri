package io.github.mitzacoder.kemiri.features.changes

import io.github.mitzacoder.kemiri.data.readRefDetails
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.ui.Alignment
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.text.font.FontWeight
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.codeFontFamily
import io.github.mitzacoder.kemiri.data.RememberedTabView
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** How long to wait before asking for the agent's notes again, or null when no read is running. */
internal fun pullNotesPollDelayMs(read: PullAgentRead?): Long? = if (read?.status == "running") 2_000 else null

private fun PullReviewFile.changedFile() = ChangedFile(path, previousPath, status, additions, deletions, binary, contentHash = contentHash)

@Composable internal fun PullReviewScreen(context: ProjectScreenContext, ref: String, modifier: Modifier, back: () -> Unit) {
    val client = context.backend.client
    val connection by client.state.collectAsStateWithLifecycle()
    val controls=LocalCodeChatControls.current
    val reader=LocalPullReaderChat.current
    val androidContext=LocalContext.current
    val chipSource=remember(ref){ CodeContextSourcePull(ref=ref) }
    val canDraft=connection.supports("pull-review-submit")
    val draftHandle=remember(ref){ PullDraftHandle() }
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
    var searchFocus by remember { mutableStateOf(false) }
    var tabsOpen by remember { mutableStateOf(false) }
    var barHidden by remember { mutableStateOf(false) }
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
    // Read the notes once when the review opens and each time the screen comes back. Ask again only while a pre-read is running.
    val notesSupported = connection.supports("pull-review-notes")
    val resumed = LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState().value == Lifecycle.State.RESUMED
    LaunchedEffect(current?.version, current?.account, notesSupported, resumed) {
        if (current != null && notesSupported && resumed) changeAgentNote("get")
    }
    val notesPollDelay = pullNotesPollDelayMs(agentRead?.read)
    LaunchedEffect(current?.version, current?.account, notesSupported, resumed, notesPollDelay) {
        if (current != null && notesSupported && resumed && notesPollDelay != null) while (true) {
            delay(notesPollDelay)
            changeAgentNote("get")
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
    fun select(path: String) { resume?.selectDiff(path,files.find { it.path == path }?.contentHash,mode,RememberedTabView(sinceReview = mode == "since")); chosen = path; reveal = false; filesOpen = false; searchFocus = false; barHidden = false }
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
    val chatOpen = controls != null && controls.height != CodeChatHeight.Peek
    var picked by remember(selected?.path, mode, current?.version) { mutableStateOf<ChangeLine?>(null) }
    LaunchedEffect(picked, selected?.path) { if (picked == null) selected?.path?.let { resume?.clearRange(it) } }
    val accessible = remember { androidContext.getSystemService(android.view.accessibility.AccessibilityManager::class.java)?.isEnabled == true }
    // Scrolling down in the code tucks the bar away and scrolling up brings it back; the dock never moves.
    val scrollWatch = remember(accessible) {
        object : NestedScrollConnection {
            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (!accessible && source == NestedScrollSource.UserInput && consumed.y != 0f) barHidden = consumed.y < 0f
                return Offset.Zero
            }
        }
    }
    // The bar reports its own height: the host screen has already consumed the status bar, so insets cannot be summed here.
    var barPx by remember { mutableIntStateOf(0) }
    val barHeight = if (barPx > 0) with(LocalDensity.current) { barPx.toDp() } else 48.dp
    val dockSpace = 84.dp
    val barSlide by animateFloatAsState(if (barHidden && !chatOpen) 1f else 0f, tween(340, easing = CubicBezierEasing(.2f, .8f, .2f, 1f)), label = "bar")
    val position = current?.let { "#${it.number} · ${if (index >= 0) "${index + 1} of ${files.size}" else "${files.size} files"}" } ?: ref
    val notices = buildList {
        (error ?: current?.error)?.let { add(it to true) }
        if (current?.truncated == true) add("Partial file list. Some changed files are not shown." to false)
        if (selected?.replayConflict == true) add("The earlier version conflicts with the new base. Showing old and new file." to false)
    }
    val agentCanStart = current != null && current.state in listOf("OPEN", "DRAFT") && current.error == null
    fun askChat() { if (reader == null && agentRead?.helpSupported == true) helpOpen = true else controls?.setHeight(CodeChatHeight.Half) }
    fun openRead() { askChat() }
    val top: @Composable () -> Unit = {
        Column {
            Spacer(Modifier.height(barHeight))
            notices.forEach { PullNoticeLine(it.first, it.second) }
            if (agentRead != null && current != null) PullAgentLine(agentRead!!, selected?.path, files.size, agentBusy, agentCanStart, { scope.launch { changeAgentNote("start") } }, ::openRead)
        }
    }
    Box(modifier.fillMaxSize().nestedScroll(scrollWatch)) {
        Column(Modifier.fillMaxSize()) {
            when {
                current == null && busy -> { Spacer(Modifier.height(barHeight)); ChangesLoading() }
                current == null -> { Spacer(Modifier.height(barHeight)); ChangesNotice(error ?: "Could not open pull request") { attempt++ } }
                selected == null -> { top(); ChangesNotice("No file changes in this comparison.") }
                fileRead is ChangesRead.Failed -> { top(); ChangesNotice((fileRead as ChangesRead.Failed).message) { attempt++ } }
                response == null -> { top(); ChangesLoading() }
                response.sensitive == true -> { top(); ChangesNotice("File hidden by default."); PullLink("Show", { reveal = true }, Modifier.padding(start = 12.dp)) }
                response.binary == true -> { top(); ChangesNotice("Binary file. No text diff is available.") }
                response.tooLarge == true -> { top(); PlainChangePatch(response.patch, response.patchTruncated == true, dockSpace) }
                diff != null -> {
                    val rows = response.threads
                    val placedDrafts=draftItems.filterIsInstance<PullDraftItemLine>().filter{mode=="all"&&it.anchor.path==selected.path}
                    val anchors = rows.mapNotNull { row -> row.line?.toInt()?.let { CodeAnchor(selected.path,row.thread.side,it,it,row.thread.quote) } } + inlineNotes.map { CodeAnchor(selected.path,it.side,it.line.toInt(),it.line.toInt(),it.quote) } + placedDrafts.map{CodeAnchor(it.anchor.path,it.anchor.side,it.anchor.endLine.toInt(),it.anchor.endLine.toInt(),it.anchor.quote)}
                    val pickedAnchor = picked?.let { line -> CodeAnchor(selected.path, line.side, line.number, line.number, line.text) }
                    UnifiedChangeDiff(diff!!,selected.path,selected.previousPath,emptyList(),CodeReviewSource("pull"),pickedAnchor,
                        onComment = { line,_ -> picked = if (picked?.let { it.side == line.side && it.number == line.number } == true) null else line },onPin = {},inlineAnchors = anchors,
                        readOnly = false, tapSelects = true,
                        trailing = { line ->
                            if(agentRead?.helpSupported == true && mode=="all" && !reveal && !hiddenCodePath(selected.path) && !line.unchanged) {
                                val position=diff!!.lines.indexOf(line)
                                if(position==0 || diff!!.lines[position-1].unchanged) ExplainPill {
                                    val hunk=diff!!.lines.drop(position).takeWhile{!it.unchanged}
                                    fun range(numbers:List<Int>)=if(numbers.isEmpty()) "none" else "${numbers.first()}–${numbers.last()}"
                                    if(chipEnabled) {
                                        val first=codeRangeChip(selected.path,chipSource,line.side,if(line.side=="before")diff!!.before else diff!!.after,line.number,line.number)
                                        controls?.ask?.invoke(hunkCodeChips(diff!!,selected.path,chipSource,first,response.before?.hash,response.after?.hash),"Explain this change.")
                                    } else {
                                        explainHunk=java.util.UUID.randomUUID().toString() to "Explain the change in ${selected.path}, before lines ${range(hunk.mapNotNull{it.before})}, after lines ${range(hunk.mapNotNull{it.after})}."
                                        askChat()
                                    }
                                }
                            }
                        },
                        inlineContent = { line ->
                            rows.filter { row -> row.line != null && row.line == (if (row.thread.side == "before") line.before else line.after)?.toLong() }.forEach { PullThread(it,if(canDraft&&draftHandle.available){{draftHandle.openReply(it.thread.id)}} else null) }
                            inlineNotes.filter { note -> note.line == (if (note.side == "before") line.before else line.after)?.toLong() }.forEach { note -> PullAgentNoteRail(note, agentBusy) { action -> scope.launch { changeAgentNote(action,note.id) } } }
                            placedDrafts.filter{it.anchor.endLine==(if(it.anchor.side=="before")line.before else line.after)?.toLong()}.forEach{draft->PullRail(MaterialTheme.colorScheme.primary){
                                Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(6.dp)){LucideGlyph(Lucide.Lock,size=11.dp,tint=MaterialTheme.colorScheme.primary);Text("Private draft",color=MaterialTheme.colorScheme.primary,style=MaterialTheme.typography.labelMedium,fontWeight=FontWeight.SemiBold);Text("not posted",color=Jarvis.colors.fgMuted,style=MaterialTheme.typography.labelMedium)}
                                Text(draft.body,Modifier.padding(top=3.dp),style=MaterialTheme.typography.bodySmall);draft.suggestion?.let{Text(it,Modifier.padding(top=3.dp),style=MaterialTheme.typography.bodySmall.copy(fontFamily=codeFontFamily))}
                            }}
                        },
                        header = { top() },
                        footer = {
                            val earlier = rows.filter { it.line == null }
                            if (earlier.isNotEmpty()) { Text("Earlier threads",Modifier.padding(start=14.dp,top=12.dp,bottom=4.dp),style=MaterialTheme.typography.labelLarge,color=Jarvis.colors.fgMuted); earlier.forEach { PullThread(it,inset=12.dp) } }
                            Spacer(Modifier.height(dockSpace))
                        })
                }
                else -> { top(); ChangesLoading() }
            }
        }
        PullReviewBar(selected?.path?.substringAfterLast('/') ?: "Pull request", position, selected?.additions?.toInt(), selected?.deletions?.toInt(), mode == "since", back,
            { filesOpen = true }, { searchFocus = true; filesOpen = true }, files.isNotEmpty(), openCodeTabCount(), { tabsOpen = true },
            Modifier.align(Alignment.TopStart).onSizeChanged { barPx = it.height }.graphicsLayer { translationY = -size.height * barSlide }) { close ->
            PullMenuItem("About this pull request", Lucide.Info, { close(); detailsOpen = true }, enabled = current != null)
            PullMenuItem("Since my review", Lucide.History, { close(); mode = if (mode == "since") "all" else "since"; chosen = null; reveal = false }, enabled = mode == "since" || current?.reviewed != null, checked = mode == "since")
            val wrap = LocalCodeViewWrap.current
            PullMenuItem("Wrap lines", Lucide.WrapText, { close(); wrap.toggle() }, checked = wrap.wraps)
            PullMenuItem("Refresh", Lucide.Refresh, { close(); attempt++ }, enabled = !busy)
            PullMenuItem("Open files", Lucide.Tabs, { close(); tabsOpen = true }, enabled = openCodeTabCount() > 0, detail = openCodeTabCount().takeIf { it > 0 }?.toString())
            PullMenuItem("Earlier threads", Lucide.History, { close(); earlierOpen = true }, enabled = current != null)
            PullMenuItem("Remember this version", Lucide.Bookmark, { close(); rememberVersion() }, enabled = !busy && current != null && current.error == null)
        }
        if (!chatOpen && current != null && selected != null) Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().navigationBarsPadding().padding(horizontal = 10.dp).padding(bottom = 10.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val line = picked
            val lineChip = line?.let { codeRangeChip(selected.path, chipSource, line.side, if (line.side == "before") diff?.before.orEmpty() else diff?.after.orEmpty(), line.number, line.number, if (line.side == "before") response?.before?.hash else response?.after?.hash) }
            PullLineBar(line != null, line?.number, canDraft && mode == "all" && draftHandle.canComment, chipEnabled,
                { line?.let { draftHandle.openComment(PullDraftAnchor(selected.path, it.side, it.number.toLong(), it.number.toLong(), it.text)); picked = null } },
                { lineChip?.let { controls?.ask?.invoke(listOf(it), null); picked = null } },
                { lineChip?.let { copyCodeRange(androidContext, it); picked = null } }, { picked = null })
            PullReviewDock(index, files.size, viewed(selected.path), !busy, { if (index > 0) select(files[index - 1].path) }, { if (index + 1 < files.size) select(files[index + 1].path) },
                { mark(selected.path, it) }, ::askChat, controls?.status != null && !chatOpen, draftHandle)
        }
    }
    if(canDraft&&current!=null)PullDraftControls(context,source,current,selected?.path,response,mode,draftHandle,{draftItems=it}){attempt++}
    if (current != null && agentRead?.helpSupported == true) PullReviewHelp(context,source,current,agentRead!!,canDraft,helpOpen,explainHunk,{helpOpen=false},{review=it},agentBusy,{ scope.launch { changeAgentNote("start") } },{ mode = "all"; select(it) })
    if (filesOpen) ChangeFilesSheet(files.map { it.changedFile() },selected?.path,::viewed,::mark,::select, fileSheetState, canMark = !busy, title = "Files", focusFilter = searchFocus,
        header = {
            PullSegmented(listOf("all" to "All changes", "since" to "Since my review"), mode, { choice -> mode = choice; chosen = null; reveal = false }, Modifier.fillMaxWidth(), fill = true,
                enabled = { it == "all" || current?.reviewed != null })
            Spacer(Modifier.height(8.dp))
        }) { filesOpen = false; searchFocus = false }
    if (tabsOpen) OpenCodeTabsSheet { tabsOpen = false }
    if (detailsOpen) ChangeDetailsSheet({ detailsOpen = false }) {
        current?.let { pr ->
            io.github.mitzacoder.kemiri.features.panels.PullOverview(pr.url, null, { client.readRefDetails(project, it) as? io.github.mitzacoder.kemiri.protocol.RefDetailsPull }, pr)
            pr.reviewed?.let { Text("Private review remembered ${it.at}") }
            Text("Nothing is posted to GitHub.")
            TextButton(onClick = ::rememberVersion, enabled = !busy && pr.error == null) { Text("Remember version privately") }
        }
    }
    if (earlierOpen) ChangeDetailsSheet({ earlierOpen = false }) {
        Text("Earlier threads", style = MaterialTheme.typography.titleLarge)
        current?.threads.orEmpty().forEach { PullThread(PullReviewThreadPlacement(it,it.line), inset = 0.dp) }
    }
}

/** A GitHub thread as a slim amber rail: who, how many replies, and whether it is still open. */
@Composable private fun PullThread(row: PullReviewThreadPlacement, reply: (() -> Unit)? = null, inset: androidx.compose.ui.unit.Dp = 40.dp) {
    val thread = row.thread
    var expanded by remember(thread.id) { mutableStateOf(!thread.resolved) }
    val tone = Jarvis.colors.warning
    val first = thread.comments.firstOrNull()
    PullRail(tone, inset = inset) {
        Row(Modifier.fillMaxWidth().clickable(role = androidx.compose.ui.semantics.Role.Button, onClickLabel = if (expanded) "Collapse thread" else "Expand thread") { expanded = !expanded }.padding(vertical = 2.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(first?.author ?: "Unknown", color = tone, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, maxLines = 1)
            val replies = (thread.comments.size - 1).coerceAtLeast(0)
            Text(listOfNotNull(if (replies > 0) "$replies ${if (replies == 1) "reply" else "replies"}" else null, if (thread.resolved) "resolved" else "open", if (thread.outdated) "outdated" else null).joinToString(" · ").let { "· $it" },
                color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium, maxLines = 1)
        }
        if (expanded) {
            if (row.line == null) Text(thread.quote, Modifier.padding(top = 3.dp), style = MaterialTheme.typography.bodySmall.copy(fontFamily = codeFontFamily), color = Jarvis.colors.fgMuted)
            thread.comments.forEachIndexed { at, comment ->
                if (at > 0) Text("${comment.author ?: "Unknown"} · ${comment.at}", Modifier.padding(top = 4.dp), style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted)
                Text(comment.body, Modifier.padding(top = 3.dp), style = MaterialTheme.typography.bodySmall)
            }
            if (thread.truncated) Text("More replies on GitHub", Modifier.padding(top = 3.dp), style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
            if (reply != null) Row(Modifier.offset(x = (-8).dp)) { PullLink("Draft reply", reply) }
        }
    }
}
