package io.github.mitzacoder.kemiri.features.chat

import io.github.mitzacoder.kemiri.features.admin.*
import io.github.mitzacoder.kemiri.features.coordinators.*

import androidx.compose.ui.focus.focusRequester

import io.github.mitzacoder.kemiri.features.notifications.RESOLVED_PUSH_FEATURE
import io.github.mitzacoder.kemiri.features.notifications.LocalNotificationCenter
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.clickable
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.animation.core.tween
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.border
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldBuffer
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.layout.layout
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.*
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.input.TextFieldValue
import io.github.mitzacoder.kemiri.features.tasks.*
import io.github.mitzacoder.kemiri.ui.components.AgentMotion
import io.github.mitzacoder.kemiri.navigation.ReadingBar
import io.github.mitzacoder.kemiri.navigation.ChatHighlight
import io.github.mitzacoder.kemiri.features.answers.answersByReply
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import io.github.mitzacoder.kemiri.ui.components.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.navigation.modelLabel
import io.github.mitzacoder.kemiri.features.status.BannerTone
import io.github.mitzacoder.kemiri.features.status.ToneBanner
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*

@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
internal fun ChatScreen(context: ProjectScreenContext, modifier: Modifier = Modifier, bar: ReadingBar? = null) = ChatConversation(context, modifier, bar = bar)

@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
internal fun ChatConversation(context: ProjectScreenContext, modifier: Modifier, code: CodeChatContent? = null, bar: ReadingBar? = null) {
    val codeResume = io.github.mitzacoder.kemiri.features.changes.LocalCodeResume.current
    var sheetHeight by remember(context.target,codeResume) { mutableStateOf(codeResume?.state?.dockHeight?.let { runCatching { CodeChatHeight.valueOf(it) }.getOrNull() } ?: CodeChatHeight.Peek) }
    LaunchedEffect(codeResume,sheetHeight) { if(code != null) codeResume?.update { it.copy(dockHeight=sheetHeight.name) } }
    val readerSelected = code?.reader?.coordinatorSelected == false
    val chatVisible = code == null || (sheetHeight != CodeChatHeight.Peek && !readerSelected)
    val artifacts = rememberTranscriptArtifacts(context)
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    val projectId = context.route.projectId
    val requests by context.backend.client.adminRequests.collectAsStateWithLifecycle()
    val conversationRequests = requests.filter { request ->
        request.projectId == projectId && when {
            context.route.workerId != null -> request.workerId == context.route.workerId
            sameThread(context.route.threadId, null) -> true // Generic administrator alerts open Main chat.
            else -> sameThread(context.route.threadId, request.threadId)
        }
    }.asReversed()
    val threads = rememberCoordinatorThreads(context, connection.supports("threads"))
    val coordinator = if (connection.supports("coordinators")) coordinatorForChat(context.route, threads) else null
    val messages = rememberCoordinatorMessages(context, connection.supports("coordinator-messages"), loadHistory = true).messages
    val (chat, transcriptRows) = rememberCoordinatorChat(context, coordinator != null && !coordinator.archived, messages, connection.supports("memory-notes"))
    val watch = chat.watch
    val state by chat.watchState
    val resends = chat.resends
    val failedReplies = remember(state.entries, state.view?.docs?.get("pi.live")) {
        failedReplies(state.entries, state.view?.docs?.get("pi.live").obj())
    }
    val firstPageLoaded = state.view != null
    // `commands` stay below the last row; every other administrator card is one of the rows.
    val (originalRows, commands) = remember(transcriptRows, conversationRequests, context.route, firstPageLoaded, messages) {
        val (atCalls, remaining) = placeAdminRequests(transcriptRows, conversationRequests) { request ->
            request.workerId == context.route.workerId && (request.workerId != null || sameThread(request.threadId, context.route.threadId))
        }
        placeByFinishTime(atCalls, remaining, firstPageLoaded, messages)
    }
    val queueSupported = connection.supports("queued-inputs") && context.route.workerId == null
    val scope = chat.scope
    val android = LocalContext.current
    val chatDraft = chat.draft
    var composerFocused by remember(context.target) { mutableStateOf(false) }
    val focusManager = LocalFocusManager.current
    // The target changes at the start of the IME animation, not at its last inset frame.
    val imeTargetVisible = WindowInsets.imeAnimationTarget.getBottom(LocalDensity.current) > 0
    var composerImeWasVisible by remember(context.target) { mutableStateOf(false) }
    LaunchedEffect(context.target, imeTargetVisible) {
        if (composerImeWasVisible && !imeTargetVisible && composerFocused && chatDraft.textState.text.isEmpty()) focusManager.clearFocus()
        composerImeWasVisible = imeTargetVisible
    }
    val reviewFocus = remember { androidx.compose.ui.focus.FocusRequester() }
    LaunchedEffect(chatDraft, chatDraft.reviewFocus, chatVisible) {
        if (chatVisible && chatDraft.reviewFocus) { reviewFocus.requestFocus(); chatDraft.reviewFocus = false }
    }
    // Typing on the soft keyboard never reaches the activity's key dispatch; the field says it instead.
    val notificationCenter = LocalNotificationCenter.current
    var draftValue by chatDraft::value
    val discussion = chatDraft.discussion
    val draft = chatDraft.wireText
    fun setDraft(text: String) { chatDraft.setWireText(text) }
    // A message can be about one board task (main's chat only) and carry quotes from the transcript.
    var taskId by chatDraft::taskId
    var attachedCodeTask by remember(code?.taskId, context.target) { mutableStateOf(false) }
    LaunchedEffect(chatVisible, chatDraft.loaded, code?.taskId, chat.pending) {
        if (chatVisible && chatDraft.loaded && !attachedCodeTask && code?.taskId != null && chat.pending == null) {
            taskId = code.taskId
            chatDraft.onContent(chatDraft.content())
            attachedCodeTask = true
        }
    }
    var quotes by chatDraft::quotes
    var codeAnchors by chatDraft::codeAnchors
    var automaticAnchor by remember(context.target) { mutableStateOf<CodeContextAnchor?>(null) }
    var openCodeAnchor by remember(context.target) { mutableStateOf<CodeContextAnchor?>(null) }
    LaunchedEffect(chatDraft.loaded, openCodeAnchor, connection.supports("code-chips")) {
        if (!chatDraft.loaded || !connection.supports("code-chips") || openCodeAnchor == automaticAnchor) return@LaunchedEffect
        codeAnchors = codeAnchors.filterNot { it == automaticAnchor }
        automaticAnchor = openCodeAnchor
        openCodeAnchor?.let { if (it !in codeAnchors && codeAnchors.size < 8) codeAnchors = codeAnchors + it }
    }
    var expandedCodeAnchor by remember { mutableStateOf<Int?>(null) }

    var pickerListOpen by remember(context.route) { mutableStateOf(false) }
    // Skills the owner names for the next message: picked from the list, typed as /name, or sent over from a skill's page.
    val skillConnection by context.backend.client.state.collectAsStateWithLifecycle()
    val skillsOffered = skillConnection.supports(io.github.mitzacoder.kemiri.features.skills.SKILL_MODES_FEATURE) && context.route.threadId == null && context.route.workerId == null
    val skillChoices = remember(context.backend, context.route.projectId) { context.backend.projectSkills(context.route.projectId) }
    val skillCatalogue by skillChoices.state.collectAsStateWithLifecycle()
    val skillPickKey = io.github.mitzacoder.kemiri.features.skills.skillPickKey(context.route.projectId, context.route.threadId)
    val pickedSkills by context.backend.skillPicks.of(skillPickKey).collectAsStateWithLifecycle()
    var skillListOpen by remember(context.route) { mutableStateOf(false) }
    var slash by remember(context.route) { mutableStateOf<io.github.mitzacoder.kemiri.features.skills.SlashTrigger?>(null) }
    var slashDismissed by remember(context.route) { mutableStateOf(false) }
    var trigger by remember(context.route) { mutableStateOf<HashTrigger?>(null) }
    val skillsNeeded = skillListOpen || slash != null || pickedSkills.isNotEmpty()
    LaunchedEffect(skillsOffered, skillConnection.status, skillsNeeded) { if (skillsOffered && skillConnection.status == ConnectionStatus.Ready && skillsNeeded && !skillCatalogue.loaded) skillChoices.refresh() }
    var dismissedAt by remember(context.route) { mutableStateOf<Int?>(null) }
    val admissionScope = "${context.backend.config.key}|${context.route.projectId}|${context.route.threadId ?: "main"}"
    val images = chatDraft.images
    var submitting by chat.submitting
    var attaching by chat.attaching
    var error by chat.error
    // Persist identity before sending. An ambiguous response never authorizes a new UUID.
    var pendingSaved by chat::pending
    val pending = remember(pendingSaved) { PendingAdmission.restore(pendingSaved) }
    var discardPending by remember(context.target) { mutableStateOf(false) }
    var savedFiles by chat::files
    val files = remember(savedFiles) { runCatching { wireJson.decodeFromString(kotlinx.serialization.builtins.ListSerializer(ChatFile.serializer()), savedFiles) }.getOrDefault(emptyList()) }
    fun setFiles(next: List<ChatFile>) { savedFiles = wireJson.encodeToString(kotlinx.serialization.builtins.ListSerializer(ChatFile.serializer()), next) }
    val fileIds = files.map { it.id }
    val retryImageDigestState by produceState<Pair<List<DraftImage>, String?>?>(
        initialValue = if (pending == null || images.isEmpty()) images to null else null,
        key1 = pending != null,
        key2 = images,
    ) {
        value = if (pending == null || images.isEmpty()) images to null
        else {
            val digest = withContext(Dispatchers.Default) { PendingAdmission.digestOfDraftImages(images) }
            images to digest
        }
    }
    val retryMatches = remember(pendingSaved, pending, draft, images, retryImageDigestState, admissionScope, taskId, quotes, fileIds, codeAnchors) {
        if (pendingSaved == null) true
        else {
            val resolved = retryImageDigestState
            resolved != null && resolved.first === images &&
                pending?.canRetryWithDigest(admissionScope, draft, resolved.second, taskId, quotes, fileIds, codeAnchors) == true
        }
    }
    var workerDefaults by remember(context.route) { mutableStateOf(WorkerDefaults(null,null)) }
    // Pictures come from the attach button's picker, a paste (long press or keyboard) and the keyboard's own images.
    val intake = rememberImageIntake { files ->
        attaching = true
        try {
            val cache = io.github.mitzacoder.kemiri.data.DraftCache.of(android)
            val problem = attachFiles(files) { image -> chatDraft.attach(cache,image.bytes,image.mimeType,image.name) }
            error = problem
        } finally { attaching = false }
    }
    suspend fun attachUris(uris: List<android.net.Uri>) {
        attaching = true
        try {
            val added = files.toMutableList()
            for (uri in uris) {
                if (added.size + chatDraft.images.size >= 8) { error = "A message holds at most 8 attachments"; break }
                try {
                    val type = android.contentResolver.getType(uri)
                    if (type in INPUT_IMAGE_MIME_TYPES) {
                        val raw = withContext(Dispatchers.IO) { readRawImage(android.contentResolver, uri) }
                        error = attachFiles(listOf(raw to null)) { image -> chatDraft.attach(DraftCache.of(android), image.bytes, image.mimeType, image.name) }
                    } else added += uploadChatFile(context.backend.client, android.contentResolver, context.route.projectId, context.route.threadId, uri)
                    setFiles(added.toList())
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) { error = e.message ?: "Attachment failed" }
            }
        } finally { attaching = false }
    }
    val filePicker = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) scope.launch { attachUris(uris) }
    }
    val shared = LocalSharedFiles.current
    LaunchedEffect(shared?.target, shared?.uris) {
        if (shared != null && shared.target == context.route.copy(highlight = null) && shared.uris.isNotEmpty()) {
            val uris = shared.uris; shared.clear()
            // Consuming the shared state changes this effect's keys. The screen owns the upload job,
            // otherwise the next recomposition cancels it before the first HTTP response arrives.
            scope.launch { attachUris(uris) }
        }
    }
    LaunchedEffect(watch, state.entries.lastOrNull()?.id, chatVisible, imeTargetVisible) {
        if (chatVisible && (code == null || !imeTargetVisible)) state.entries.lastOrNull { it.kind == "pi.assistant" }?.let { context.repository.markSeen(context.backend.config.key, context.route.projectId, it.id) }
    }
    val pushPresence = notificationCenter?.presence?.collectAsStateWithLifecycle()?.value
    val coordinatorId = context.route.threadId ?: MAIN_THREAD_ID
    val readThrough = remember(state.entries) { state.entries.lastOrNull { it.kind == "pi.assistant" }?.id }
    val readingChat = pushPresence?.let { it.visible && it.backendKey == context.backend.config.key && it.projectId == projectId &&
        (if (code != null) chatVisible && !imeTargetVisible else it.coordinatorId == coordinatorId && it.taskId == null) } == true && context.route.workerId == null
    LaunchedEffect(readThrough, readingChat, connection.generation, connection.status) {
        if (readThrough == null || !readingChat || connection.status != ConnectionStatus.Ready ||
            !connection.supports(RESOLVED_PUSH_FEATURE)) return@LaunchedEffect
        try {
            context.backend.client.request(NotificationsInteractionRequest(deviceId = context.repository.settings.value.deviceId,
                readChat = NotificationsInteractionRequestReadChat(projectId, coordinatorId, readThrough)))
        } catch (error: CancellationException) { throw error }
        catch (_: Exception) { /* Opening the chat still clears locally. */ }
    }
    val workerList = projectWorkers(context, connection.supports("workers"))?.value
    val workers = workerList?.workers.orEmpty()
    val workersLoaded = workerList != null
    var scheduleTitles by remember(context.backend.client, projectId) { mutableStateOf<Map<String,String>>(emptyMap()) }
    LaunchedEffect(connection.status, connection.generation, projectId, (workers.any { it.scheduleId != null } || threads.any { it.scheduleId != null })) {
        // Scheduled jobs and workers share the catalog of display names.
        if(connection.status == ConnectionStatus.Ready && connection.supports("schedules") && (workers.any { it.scheduleId != null } || threads.any { it.scheduleId != null }))
            runCatching { context.backend.client.request(SchedulesListRequest(projectId = context.route.projectId)).schedules }.onSuccess { list -> scheduleTitles = list.associate { it.id to it.title } }
    }
    val roster = coordinatorRoster(threads.takeIf { connection.supports("coordinators") }.orEmpty())
    rememberCoordinatorVisit(context, coordinator, context.activePanel == null && chatVisible && (code == null || !imeTargetVisible))
    val taskLinks = LocalTaskLinks.current
    val board = context.board
    val initialQuestions = remember(board) { board.view.value.questions }
    val codeTaskTitle by remember(board, code?.taskId) { board.select { view -> code?.taskId?.let(view::task)?.title } }.collectAsStateWithLifecycle(null)
    val questions by remember(board) { board.select { it.questions } }.collectAsStateWithLifecycle(initialQuestions)
    // Explicit links to questions without a task still need an answer surface. Jobs have their own band.
    val linkedQuestion = context.highlight as? ChatHighlight.Question
    if (linkedQuestion != null && (coordinator != null || !isBackgroundJobPage(context.route))) {
        var dismissed by rememberSaveable(linkedQuestion.openedAt) { mutableStateOf(false) }
        val question = questions.find { it.id == linkedQuestion.questionId && it.status == "open" && it.postponed != true }
        if (!dismissed && question != null) {
            LaunchedEffect(notificationCenter, linkedQuestion) {
                notificationCenter?.questionOpened(context.route.backendKey, projectId, question.id)
            }
            AlertDialog(
                onDismissRequest = { dismissed = true },
                text = { QuestionCard(context, question, Modifier.verticalScroll(rememberScrollState()), plain = true) },
                confirmButton = { TextButton(onClick = { dismissed = true }) { Text("Close") } },
            )
        }
    }
    val onMain = context.route.workerId == null && sameThread(context.route.threadId,null)
    /** What the `#` picker offers; null hides it (a thread's chat, no board, a server without task reports). */
    val taskChoicesSource = if (onMain && taskLinks != null) {
        remember(board) { board.select { taskOptions(it.tasks) } }.collectAsStateWithLifecycle(emptyList()).value
    } else null
    LaunchedEffect(context.route) {
        ComposerQuotes.collect(context.route) { quote -> quotes = quotes + storeQuote(quote, "") }
    }
    val busy = state.view?.docs?.get("pi.live").obj()?.get("run") != null
    val waitingForUser = agentWaitingForUser(questions,context.route.threadId,workers.find { it.id == context.route.workerId }?.taskId,context.route.workerId != null)
    val transcriptHighlight = context.highlight.takeUnless { it is ChatHighlight.Question }
    val savedAnswers = if (context.route.workerId == null && connection.supports(HarnessFeature.ANSWERS))
        context.backend.answers(context.route.projectId).catalogue.collectAsStateWithLifecycle().value.answers.orEmpty()
        else emptyList()
    val savedReplies = remember(savedAnswers, coordinatorId) { answersByReply(savedAnswers, coordinatorId) }
    val cleanPreference by context.repository.collectSettings { it.cleanChat }
    val clean = cleanPreference
    val expanded = remember(watch, transcriptHighlight) { mutableStateMapOf<String, Boolean>() }
    val toggle: (Disclosure) -> Unit = { expanded[it.key] = !it.open }
    val failedSend = remember(pending, submitting, files, images, retryMatches, resends.lastAttempt.value) {
        pending?.takeUnless { submitting }?.let { admission ->
            resends.lastAttempt.value?.takeIf { it.admission.requestId == admission.requestId }
                ?: LocalSend(admission, files.filter { it.id in admission.fileIds }, if (retryMatches) images else emptyList(), emptyList())
        }
    }
    val waiting = if (!queueSupported) emptyList() else remember(chat, state.view?.queued, state.entries, failedSend,
        resends.local.toMap(), resends.withdrawn.toMap(), resends.dismissed.toMap()) {
        waitingMessages(state.view?.queued, state.entries, resends.local.values.toList(),
            resends.withdrawn.values.toList(), failedSend, resends.dismissed.keys)
    }
    // Cards of pages made for the owner. The list is asked for only once the transcript is on screen, and stays with the backend.
    val pageChat = if (context.route.workerId == null && connection.supports(HarnessFeature.CHAT_PAGES)) context.backend.chatPages.chat(projectId, coordinatorId) else null
    val rowTimes = remember(originalRows, messages, pageChat != null) { if (pageChat == null) emptyMap() else rowTimesByKey(originalRows, messages) }
    val oldestRow = rowTimes.values.firstOrNull()
    LaunchedEffect(pageChat, oldestRow, firstPageLoaded, connection.status, connection.generation) {
        if (pageChat == null || !firstPageLoaded || connection.status != ConnectionStatus.Ready) return@LaunchedEffect
        withFrameNanos { }
        var retryIn = 5_000L
        while (true) {
            try { pageChat.load(oldestRow, connection.generation); break }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { delay(retryIn); retryIn = (retryIn * 2).coerceAtMost(60_000) }
        }
    }
    val loadedPages = pageChat?.pages?.collectAsStateWithLifecycle()?.value.orEmpty()
    val pagesKnown = pageChat?.loaded?.collectAsStateWithLifecycle()?.value != false
    val pages = remember(loadedPages, oldestRow, clean) { pagesWithCards(loadedPages, oldestRow, clean) }
    // A message that waits on this device stands after every page known when it was sent, whatever this device's clock says.
    val waitingSince = remember(chat) { mutableMapOf<String, Long>() }
    val cleanItems = if (!clean && pages.isEmpty()) emptyList() else remember(originalRows, messages, coordinatorId, busy, savedReplies) {
        cleanTranscript(originalRows, messages, coordinatorId, busy, savedReplies.keys)
    }
    val pageMessages = if (pages.isEmpty()) emptyList() else chatPageMessages(cleanItems, rowTimes) +
        waiting.filter { it.delivery == Delivery.Sending || it.delivery == Delivery.Waiting }
            .map { ChatPageMessage(waitingSince.getOrPut(it.key) { isoMs(pages.last().at) + 1 }, owner = true) }
    val pageCards = remember(pages, pageMessages) { chatPageCards(pages, pageMessages) }
    val projection = if (clean) {
        val target = remember(originalRows, transcriptHighlight) {
            transcriptHighlight?.let { originalRows.getOrNull(highlightIndex(originalRows, it))?.key }
        }
        val items = remember(cleanItems, pageCards, rowTimes) { withPageCards(cleanItems, pageCards, rowTimes) }
        remember(items, expanded.toMap(), target) { CleanTranscriptList(items, expanded, target) }
    } else null
    val cardArtifacts = remember(pageCards, pagesKnown) { if (!pagesKnown) null else pageCards.flatMapTo(HashSet()) { card -> card.pages.map { it.artifactId } } }
    val rows = projection?.rows ?: remember(originalRows, savedReplies, pageCards, rowTimes) {
        withPageCardRows(advancedTranscript(originalRows, savedReplies.keys), pageCards, rowTimes)
    }
    val realRows = remember(rows) { rows.filter { it.parts.firstOrNull()?.kind != "cacheWarm" } }
    val titlesBefore = remember(originalRows,workers) { workerTitlesBeforeSend(originalRows,workers) }
    val lineRows = remember(rows) { rows.map(::isTaskLineRow) }
    val rowAnchors = remember(rows) { replyCodeAnchors(rows) }
    // Only change LazyColumn identity, not entry anchors, disclosure keys or unread accounting.
    val messageKeys = remember(chat, state.entries) {
        state.entries.filter { it.kind == "pi.user" }.associate { it.id to resends.entryKey(it) }
    }
    fun lazyKey(row: ChatRow): String {
        val first = row.parts.firstOrNull()
        val entry = first?.sourceEntryId ?: return row.key
        return if (first.key == "entry-$entry-0" || first.key == "entry-$entry-0-image-0") messageKeys[entry] ?: row.key else row.key
    }
    val rowKeys = remember(rows, messageKeys) { rows.map(::lazyKey) }
    // The run is on but no reply streams yet: the transcript ends in "Working…".
    val working = isWorking(state.view?.docs?.get("pi.live"),worker = context.route.workerId != null)
    val wideReplies = showsTurnOrbs()
    val orbs = if(wideReplies) remember(rows) { turnOrbs(rows) } else null
    val lastAvatar = remember(orbs) { orbs?.indexOfLast { it?.first == true } ?: -1 }
    val hasLiveAgentReply = remember(rows) { rows.any { it.turn?.streaming == true } } || state.view?.docs?.get("pi.live").obj()?.get("tools").objects().isNotEmpty()
    val runFailed = rows.lastOrNull { it.pages == null }?.parts?.any { it.kind == "error" || it.status == "error" || it.text == "Stopped." } == true || state.view?.docs?.get("pi.live").obj()?.get("runFailure") != null
    var previouslyRunning by remember(context.route) { mutableStateOf(busy) }
    var completed by remember(context.route) { mutableStateOf(false) }
    LaunchedEffect(watch,busy,waitingForUser,state.status,runFailed) {
        val finished = agentFinished(previouslyRunning,busy,waitingForUser,state.status == WatchStatus.Live,runFailed)
        previouslyRunning = busy && state.status == WatchStatus.Live
        if(finished) { completed = true; delay(1300); completed = false }
        else completed = false
    }
    // Rows that arrive while the chat is open rise in, as on the web; never with animations off.
    val reducedMotion = rememberReducedMotion()
    val live = state.status == WatchStatus.Live
    val shown = chat.shownRows
    val arrived = remember(shown,rows,rowKeys,live) { if(live) arrivedRows(shown.keys,realRows.map(::lazyKey)) else emptySet() }
    SideEffect { if(live && chatVisible && (code == null || !imeTargetVisible)) shown.keys = rowKeys + waiting.map { it.key } }
    val projects by context.backend.projects.collectAsStateWithLifecycle()
    val list = chat.list
    val viewportAnchor = remember(list) { TranscriptViewportAnchor() }
    val scroll = chat.scroll
    var follow by scroll::following
    var disclosureTopInset by remember(list) { mutableIntStateOf(0) }
    LaunchedEffect(follow) { if (follow) disclosureTopInset = 0 }
    val keepDisclosurePosition: () -> Unit = {
        // If the whole transcript fitted, Bottom arrangement had blank space above it. Keep that space when a
        // disclosure makes it scrollable, otherwise LazyColumn would move the first item up to fill the gap.
        list.layoutInfo.visibleItemsInfo.firstOrNull()?.takeIf { it.index == 0 && it.offset > 0 }?.let {
            disclosureTopInset += it.offset
        }
        follow = false
    }
    // Task lines that follow each other sit close together; everything else keeps the chat's rhythm.
    fun gapAbove(index: Int) = when {
        index <= 0 -> 0.dp
        lineRows[index] && lineRows[index - 1] -> 6.dp
        projection != null && (rows[index].key in projection.headers || (projection.depth[rows[index].key] ?: 0) > 0 || rows[index - 1].key in projection.headers) -> 8.dp
        else -> 16.dp
    }
    // While the reader is up in the chat, a card that arrives, joins or folds must not move what he reads.
    val heldRows = remember(list) { HeldRows() }
    val density = LocalDensity.current
    SideEffect {
        val folded = pageCards.filter { it.folded }.mapTo(HashSet()) { it.key }
        val before = heldRows.keys
        val refolded = if (folded == heldRows.folded) emptySet() else folded - heldRows.folded + (heldRows.folded - folded)
        heldRows.keys = rowKeys
        heldRows.folded = folded
        val gapBefore = heldRows.gapAbove
        heldRows.gapAbove = { key -> gapAbove(rowKeys.indexOf(key)) }
        if (before == null || pageCards.isEmpty() || follow || list.isScrollInProgress || (before == rowKeys && refolded.isEmpty())) return@SideEffect
        val prefix = "${context.route.threadId}:${context.route.workerId}:"
        val screen = list.layoutInfo.visibleItemsInfo.filter { it.index >= list.firstVisibleItemIndex && (it.key as? String)?.startsWith(prefix) == true }
        val held = rowToHold(screen.map { RowOnScreen((it.key as String).removePrefix(prefix), it.offset) },
            anchored = screen.firstOrNull()?.index == list.firstVisibleItemIndex, before, rowKeys, refolded) ?: return@SideEffect
        // The space above a row belongs to its item, and changes with the row before it.
        val moved = with(density) { (gapBefore(held.key) - heldRows.gapAbove(held.key)).roundToPx() }
        list.requestScrollToItem(rowKeys.indexOf(held.key) + (if (state.canLoadEarlier || state.loadingEarlier || state.earlierError != null) 1 else 0), -held.offset - moved)
    }
    // A link to a spot (`#entry-N`, a thread's newest card) scrolls there once and flashes the row.
    var highlightDone by remember(watch, transcriptHighlight) { mutableStateOf(false) }
    var flashKey by remember(watch) { mutableStateOf<String?>(null) }
    val earlierRow = state.canLoadEarlier || state.loadingEarlier || state.earlierError != null
    LaunchedEffect(watch,transcriptHighlight,rows,state.canLoadEarlier,state.loadingEarlier,state.earlierError) {
        val target = transcriptHighlight ?: return@LaunchedEffect
        if(highlightDone || rows.isEmpty()) return@LaunchedEffect
        val index = highlightIndex(rows,target)
        if(index < 0) {
            if((target is ChatHighlight.Entry || target is ChatHighlight.PeerMessage) && state.canLoadEarlier && !state.loadingEarlier && state.earlierError == null) {
                follow = false
                // Do not cancel the page when its own loading state restarts this highlight effect.
                scope.launch { watch.loadEarlier() }
            }
            return@LaunchedEffect
        }
        highlightDone = true
        follow = false
        list.scrollToItem(index + if(earlierRow) 1 else 0)
        flashKey = rows[index].key
        delay(1600)
        flashKey = null
    }
    val showWorkingRow = if (clean) projection?.working != null else showsAgentActivityRow(waitingForUser,working,completed) &&
        ((working && (!wideReplies || !hasLiveAgentReply)) || (completed && lastAvatar < 0))
    val highlighting by rememberUpdatedState(transcriptHighlight != null && !highlightDone)
    LaunchedEffect(watch,firstPageLoaded,realRows,waiting,commands,showWorkingRow,chatVisible,imeTargetVisible,sheetHeight) {
        if (!chatVisible || (code != null && imeTargetVisible) || highlighting || state.loadingEarlier || (rows.isEmpty() && waiting.isEmpty())) return@LaunchedEffect
        if (code != null) withFrameNanos { }
        val lastIndex = rows.lastIndex + waiting.size + commands.size + (if (earlierRow) 1 else 0) + (if (showWorkingRow) 1 else 0)
        scroll.latestAnchorIndex(firstPageLoaded, lastIndex)?.let { list.scrollToEnd(it) }
    }
    LaunchedEffect(list, bar) {
        if (bar == null) return@LaunchedEffect
        snapshotFlow { list.canScrollBackward to list.canScrollForward }.collect { (above, below) ->
            bar.scrolled = above
            if (!below) bar.hidden = false
        }
    }
    val transcriptScroll = remember(watch, list, scroll, bar) {
        object : NestedScrollConnection {
            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (bar?.enabled == true && source == NestedScrollSource.UserInput && consumed.y != 0f) {
                    bar.hidden = consumed.y > 0 && list.canScrollForward
                }
                if (list.layoutInfo.visibleItemsInfo.isNotEmpty() && scroll.onScroll(
                        source == NestedScrollSource.UserInput, consumed.y + available.y, consumed.y,
                        list.firstVisibleItemIndex, list.canScrollForward, watch.state.value, highlighting,
                    )
                ) scope.launch { watch.loadEarlier() }
                return Offset.Zero
            }

            override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
                scroll.endGesture()
                return Velocity.Zero
            }
        }
    }
    DisposableEffect(transcriptScroll) { onDispose { scroll.endGesture() } }
    val cacheWarmAtTail by rememberUpdatedState(rows.lastOrNull()?.parts?.firstOrNull()?.kind == "cacheWarm")
    // A row that grows at the end (a reply arriving, a compaction's saved memories) keeps the end in view while following.
    LaunchedEffect(watch,list) {
        snapshotFlow { list.canScrollForward }.collect { more ->
            if(more && !cacheWarmAtTail && !highlighting && !list.isScrollInProgress) {
                scroll.latestAnchorIndex(watch.state.value.view != null, list.layoutInfo.totalItemsCount - 1)?.let { list.scrollToEnd(it) }
            }
        }
    }
    @Composable fun ColumnScope.ChatContents(typing: Boolean = false) {
        val activeThread = threads.find { it.id == context.route.threadId }
        val activeWorker = workers.find { it.id == context.route.workerId && sameThread(it.threadId,context.route.threadId) }
        val catalog by context.backend.modelCatalog.collectAsStateWithLifecycle()
        val models by context.backend.models.collectAsStateWithLifecycle()
        val thread = !sameThread(context.route.threadId,null)
        val project = projects.firstOrNull { it.id == context.route.projectId }
        val chatModel = if (thread) activeThread?.model else project?.coordinator?.model
        val unavailableModel = chatModel?.takeIf { choice ->
            catalog?.models?.none { it.provider == choice.provider && it.modelId == choice.modelId } == true
        }
        val chatAllowed = canChat(project,thread) && coordinator?.archived != true
        val ready = connection.status == ConnectionStatus.Ready
        /** The banners: the missing model, the transcript's state, a worker gone or failed, errors (web order). */
        @Composable fun ChatBanners() = Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp),verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if(context.route.workerId == null && !thread && project != null && project.coordinator.model == null && connection.supports("models"))
                NoCoordinatorBanner { context.navigate(Destination.ProjectSettings(context.route, io.github.mitzacoder.kemiri.features.settings.ProjectSection.Coordinator)) }
            if (context.route.workerId == null && unavailableModel != null) ToneBanner(BannerTone.Warning) {
                Text("Model no longer available: ${unavailableModel.modelId}. Choose another model before sending.", style = MaterialTheme.typography.bodySmall)
            }
            transcriptBanner(state.status,state.error,worker = context.route.workerId != null)?.let { text ->
                ToneBanner(BannerTone.Warning) { Text(text,style = MaterialTheme.typography.bodySmall) }
            }
            if(context.route.workerId != null && workersLoaded && activeWorker == null) ToneBanner(BannerTone.Warning) {
                Text("Worker \"${context.route.workerId}\" is not in this project's list any more; its transcript is only history.",style = MaterialTheme.typography.bodySmall)
            }
            if(activeWorker?.status == "failed") activeWorker.failure?.let { failure -> ToneBanner(BannerTone.Error) { Text(failure,style = MaterialTheme.typography.bodySmall) } }
            error?.let { ToneBanner(BannerTone.Error) { Text(it,style = MaterialTheme.typography.bodySmall) } }
        }
        fun resend(retry: Resend) {
            if (retry.id !in resends.sending && retry.id !in resends.accepted) {
                resends.sending[retry.id] = true
                error = null
                scope.launch {
                    try {
                        context.backend.client.request(retry.request(projectId, context.route.threadId))
                        resends.admit(retry.id)
                        follow = true
                    } catch (e: CancellationException) { throw e }
                    catch (e: Exception) { error = e.message ?: "Could not resend message" }
                    finally { resends.sending.remove(retry.id) }
                }
            }
        }
        fun takeBack(message: WaitingMessage, previews: List<TranscriptImage>, edit: Boolean) {
            val input = message.input ?: return
            if (input.id in resends.withdrawing) return
            val originalFiles = savedFiles
            resends.withdrawing[input.id] = true
            scope.launch {
                try {
                    error = null
                    val restored = if (edit) {
                        message.restoreProblem(chat, files)?.let { error = it; return@launch }
                        message.editImages(context, DraftCache.of(android), previews)
                    } else emptyList()
                    if (message.delivery == Delivery.Waiting) {
                        val response = context.backend.client.request(ConversationWithdrawRequest(projectId = projectId,
                            threadId = context.route.threadId, submissionId = input.id))
                        if (response.outcome != "withdrawn") {
                            error = if (response.outcome == "already_placed") "The agent already took this message." else "This message is no longer waiting."
                            return@launch
                        }
                    }
                    if (edit) {
                        val problem = message.restoreProblem(chat, files)
                        if (problem != null || savedFiles != originalFiles) {
                            resends.withdrawn[message.retryId] = input
                            error = problem ?: "The draft changed. Try Edit again."
                            return@launch
                        }
                        setDraft(message.restoredText(chatDraft.wireText))
                        taskId = message.task ?: taskId
                        chatDraft.images = (restored + chatDraft.images).distinctBy { it.ref.id }
                        codeAnchors = (message.anchors + codeAnchors).distinct()
                        setFiles((message.files + files).distinctBy { it.id })
                        chatDraft.onContent(chatDraft.content())
                        chatDraft.sync?.flush()
                        chatDraft.reviewFocus = true
                    }
                    resends.forget(input)
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) { error = e.message ?: "Could not take back message" }
                finally { resends.withdrawing.remove(input.id) }
            }
        }
        @Composable fun ColumnScope.ChatTranscript() {
        // A worker's banners under the header; its facts are in More actions (web `WorkerTranscript`).
        if(context.route.workerId != null) ChatBanners()
        if (context.route.workerId == null && coordinator == null) {
            val outsideWorkerCount = countWorkersOutsideModels(workers.filter { sameThread(it.threadId, context.route.threadId) }, project?.workerModels)
            if (outsideWorkerCount > 0) Text("$outsideWorkerCount on other models", Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        val transcriptScope = TranscriptScope(context, workers, artifacts, threads, titlesBefore, scheduleTitles, messages, project?.workerModels, savedReplies,
            cardArtifacts)
        val latestQuote by rememberUpdatedState<(String) -> Unit>({ quote -> quotes = quotes + storeQuote(quote, "") })
        val receiveQuote: (String) -> Unit = remember { { quote -> latestQuote(quote) } }
        val onQuote = receiveQuote.takeIf { context.route.workerId == null }
        // Only the transcript owns the overlay: banners and composer stay outside it.
        Box(Modifier.weight(1f).fillMaxWidth()) {
        CompositionLocalProvider(LocalQuoteHandler provides onQuote, LocalKeepTranscriptPosition provides keepDisclosurePosition) {
        if(commands.isEmpty() && !showWorkingRow && waiting.isEmpty() && rows.isEmpty() && state.status == WatchStatus.Live && !state.canLoadEarlier && context.route.workerId == null) {
            if (code != null) Box(Modifier.fillMaxSize().padding(16.dp), contentAlignment = Alignment.Center) {
                Text("No messages yet", color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodyMedium)
            } else {
                val (title, description) = emptyChatText(project?.name, context.route.threadId, coordinator, threads, connection.supports("coordinators"))
                ChatEmptyState(title, description, Modifier.fillMaxSize().padding(16.dp))
            }
        } else LazyColumn(
            Modifier.fillMaxSize().layout { measurable, constraints ->
                // A shrinking viewport (keyboard or composer) otherwise leaves the last row offscreen
                // until the next scroll coroutine. Anchor before this frame's lazy measurement instead.
                if (code == null && viewportAnchor.resized(constraints.maxHeight) && follow && !highlighting && !list.isScrollInProgress) {
                    val last = list.layoutInfo.totalItemsCount - 1
                    list.layoutInfo.visibleItemsInfo.lastOrNull { it.index == last }?.let { tail ->
                        list.requestScrollToItem(last, tail.size)
                    }
                }
                val placeable = measurable.measure(constraints)
                layout(placeable.width, placeable.height) { placeable.placeRelative(0, 0) }
            }.nestedScroll(transcriptScroll),
            state = list,
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 16.dp,
                top = (if (!earlierRow && context.route.workerId == null) 72.dp else 16.dp) + with(LocalDensity.current) { (if (follow) 0 else disclosureTopInset).toDp() }),
            verticalArrangement = if (rows.isEmpty()) Arrangement.Top else Arrangement.Bottom,
        ) {
            // Stable row keys retain the visible row and its offset when older history is prepended.
            if (earlierRow) item(key = "earlier") {
                Box(Modifier.fillMaxWidth().heightIn(min = 32.dp),contentAlignment = Alignment.Center) {
                    if(state.loadingEarlier) CircularProgressIndicator(Modifier.size(16.dp),strokeWidth = 2.dp)
                    else if(state.earlierError != null) TextButton(onClick = { scope.launch { watch.loadEarlier() } }) {
                        Text("Couldn't load earlier messages · Retry",style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            if (commands.isEmpty() && !showWorkingRow && waiting.isEmpty() && rows.isEmpty()) item { Text(if (state.status == WatchStatus.Live) "Nothing here yet." else "Connecting…",color = Jarvis.colors.fgMuted) }
            itemsIndexed(rows, key = { i,_ -> "${context.route.threadId}:${context.route.workerId}:${rowKeys[i]}" },
                contentType = { _,row -> if (row.pages != null) CHAT_PAGES else null }) { index,row ->
                val header = projection?.headers?.get(row.key)
                val footer = projection?.footers?.get(row.key)
                val depth = projection?.depth?.get(row.key) ?: 0
                val gap = gapAbove(index)
                val flash by animateColorAsState(if(flashKey == row.key) Jarvis.colors.accent2.copy(alpha = .14f) else Color.Transparent,tween(if(reducedMotion) 0 else 400),label = "highlight")
                // Decided when the row first shows, so it rises once and not again when scrolled back into view.
                // An administrator card that moves up from below the last row was already on screen.
                val rises = remember(rowKeys[index]) { rowKeys[index] in arrived && row.parts.first().kind != ADMIN_BY_TIME }
                val border = Jarvis.colors.border
                val indent = if (depth == 0) Modifier else Modifier.drawBehind {
                    repeat(depth) {
                        val x = (it * 12 + 1).dp.toPx()
                        drawLine(border, Offset(x, 0f), Offset(x, size.height), 1.dp.toPx())
                    }
                }.padding(start = (depth * 12).dp)
                Column(Modifier.riseIn(rises && !reducedMotion).then(indent).padding(top = gap).then(if (row.key == flashKey) Modifier.border(2.dp, Jarvis.colors.accent2, RoundedCornerShape(12.dp)) else Modifier).clip(RoundedCornerShape(12.dp)).background(flash)) {
                    io.github.mitzacoder.kemiri.features.files.ProvideReplyCodeLinks(context, rowAnchors[index]) {
                        if (row.pages != null) Box(if (wideReplies) Modifier.padding(start = 54.dp) else Modifier) {
                            ChatPageCardView(context, row.pages, discussIn = context.route.copy(threadId = if (coordinator != null) context.route.threadId else null), animateChanges = { scroll.following })
                        } else if (header != null) ActivityDisclosure(header, transcriptScope, toggle)
                        else TranscriptRow(row, transcriptScope, detailsOpen = footer?.open,
                            details = if (footer == null) null else ({ ActivityDisclosure(footer, transcriptScope, toggle) }),
                            streaming = busy && index == rows.lastIndex, orb = orbs?.get(index), motion = when {
                                index == lastAvatar && busy && hasLiveAgentReply -> if(waitingForUser) AgentMotion.Waiting else AgentMotion.Working
                                completed && index == lastAvatar -> AgentMotion.Done
                                else -> AgentMotion.Idle
                            })
                    }
                    val part = row.parts.firstOrNull()
                    val retry = part?.sourceEntryId?.takeIf { part.kind == "user" || part.kind == "image" }?.let(failedReplies::get)
                    if (retry != null && retry.id !in resends.accepted && context.route.workerId == null) {
                        val sending = retry.id in resends.sending
                        TextButton(modifier = Modifier.align(Alignment.End), enabled = ready && chatAllowed && !sending, onClick = { resend(retry) }) {
                            Text(if (sending) "Resending…" else "Resend")
                        }
                    }
                }
            }
            // The same key and gap as a row, so a card keeps its place when it becomes one.
            itemsIndexed(commands, key = { _, request -> "${context.route.threadId}:${context.route.workerId}:admin:${request.requestId}" }) { _, request ->
                AdminCard(context.backend, request, Modifier.padding(top = 16.dp))
            }
            if(showWorkingRow) item(key = "working") { WorkingRow(Modifier.padding(top = if(rows.isEmpty()) 0.dp else 16.dp),progress = projection?.working,motion = if(completed) AgentMotion.Done else AgentMotion.Working) }
            itemsIndexed(waiting, key = { _, message -> "${context.route.threadId}:${context.route.workerId}:${message.key}" }) { _, message ->
                val previews = message.previews(projectId, state.view?.conversation?.id)
                WaitingBubble(message, transcriptScope, previews, ready && chatAllowed && live,
                    message.input?.id in resends.withdrawing || message.retryId in resends.sending,
                    takeBack = { edit -> takeBack(message, previews, edit) },
                    resend = { message.input?.resend?.let { resend(Resend(message.retryId, it)) } })
            }
        }
        }
        if (context.route.workerId == null) ChapterNavigation(
            watch, state, list, rows, earlierRow, !follow && list.canScrollForward,
            connection.supports("chat-chapters"), context.chapterSheet,
            pause = { follow = false; disclosureTopInset = 0 }, flash = { flashKey = it },
        )
        androidx.compose.animation.AnimatedVisibility(
            visible = !follow && (rows.isNotEmpty() || waiting.isNotEmpty()) && list.canScrollForward,
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 8.dp),
            enter = if(reducedMotion) EnterTransition.None else fadeIn(tween(140)) + scaleIn(tween(140),initialScale = .85f),
            exit = if(reducedMotion) ExitTransition.None else fadeOut(tween(120)) + scaleOut(tween(120),targetScale = .85f),
        ) {
            // 40dp visible circle inside an explicit 48dp touch target. No opaque elevation tint or background blur.
            IconButton(
                onClick = { follow = true; scope.launch { list.scrollToEnd(list.layoutInfo.totalItemsCount - 1) } },
                modifier = Modifier.size(48.dp),
            ) {
                Surface(
                    modifier = Modifier.size(40.dp),
                    shape = CircleShape,
                    color = Jarvis.colors.surface.copy(alpha = .65f),
                    contentColor = Jarvis.colors.fg,
                    border = BorderStroke(1.dp,Jarvis.colors.border),
                    shadowElevation = 4.dp,
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        LucideGlyph(Lucide.ArrowDown,contentDescription = "Jump to latest")
                    }
                }
            }
        }
        }
        }
        if (!typing) ChatTranscript()
        @Composable fun ChatComposer() {
        // Banners above the composer, in the web's order: the server's, the missing model, the transcript's state, errors.
        if(context.route.workerId == null) {
            if (!typing) {
                io.github.mitzacoder.kemiri.features.status.ChatServerBanners(context)
                ChatBanners()
            } else error?.let { ToneBanner(BannerTone.Error) { Text(it, style = MaterialTheme.typography.bodySmall) } }
        }
        if (context.route.workerId == null) {
            if (coordinator == null && isBackgroundJobPage(context.route)) activeThread?.let { job ->
                JobQuestionLine(context, job)
                // The report note shows only while the owner types, so the message box stays calm.
                AnimatedVisibility(composerFocused, enter = expandVertically(tween(300)) + fadeIn(tween(240)), exit = shrinkVertically(tween(200)) + fadeOut(tween(150))) {
                    Text(jobReportNote(chatParentTitle(context.route, threads), connection.supports("coordinators")), Modifier.fillMaxWidth().padding(start = 18.dp, end = 16.dp, top = 6.dp),
                        style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
                }
            }
            val pickerOpen = discussion == null && taskChoicesSource != null && (pickerListOpen || trigger != null)
            fun closePicker() { trigger?.let { dismissedAt = it.start }; trigger = null; pickerListOpen = false }
            fun syncTrigger(value: TextFieldValue) {
                val found = if(taskChoicesSource == null || discussion != null) null else hashTrigger(value.text,value.selection.start)
                if(found == null) dismissedAt = null
                trigger = found?.takeIf { it.start != dismissedAt }
                val typed = if(!skillsOffered || discussion != null) null else io.github.mitzacoder.kemiri.features.skills.slashTrigger(value.text,value.selection.start)
                if(typed == null) slashDismissed = false
                slash = typed?.takeIf { !slashDismissed }
            }
            fun pick(option: TaskOption) {
                taskId = option.id
                // Read the field as it is now: the `#query` it holds, wherever the caret left it.
                val current = draftValue
                val found = hashTrigger(current.text,current.selection.start) ?: trigger?.takeIf { it.start + 1 + it.query.length <= current.text.length }
                found?.let { val rest = withoutTrigger(current.text,it); draftValue = TextFieldValue(rest.text,TextRange(rest.caret)) }
                trigger = null; dismissedAt = null; pickerListOpen = false
            }
            BackHandler(enabled = pickerOpen) { closePicker() }
            val skillPickerOpen = skillsOffered && discussion == null && (skillListOpen || slash != null)
            fun closeSkillPicker() { if (slash != null) slashDismissed = true; slash = null; skillListOpen = false }
            fun pickSkill(skill: ProjectSkill) {
                // The `/query` that was typed gives way to the chip.
                if (slash != null) setDraft("")
                slash = null; slashDismissed = false; skillListOpen = false
                context.backend.skillPicks.add(skillPickKey, skill.name)
            }
            BackHandler(enabled = skillPickerOpen) { closeSkillPicker() }
            if (skillPickerOpen) SkillPicker(io.github.mitzacoder.kemiri.features.skills.pickableSkills(skillCatalogue.skills, slash?.query.orEmpty()).filter { it.name !in pickedSkills },
                searching = !slash?.query.isNullOrEmpty(), onPick = ::pickSkill, modifier = Modifier.padding(horizontal = 12.dp).padding(top = 4.dp))
            if(pickerOpen) TaskPicker(pickerChoices(taskChoicesSource.orEmpty(),trigger?.query.orEmpty()),searching = !trigger?.query.isNullOrEmpty(),onPick = ::pick,modifier = Modifier.padding(horizontal = 12.dp).padding(top = 4.dp))
            val attached = taskId
            // What the user types, or moves the caret in: the message limit, "interacted", and the `#` task picker.
            val onUserEdit by rememberUpdatedState { buffer: TextFieldBuffer ->
                val value = TextFieldValue(buffer.asCharSequence().toString(),buffer.selection)
                if(value.text.length + (discussion?.header?.length?.plus(2) ?: 0) > 64000) { buffer.revertAllChanges(); error = "Message limit is 64,000 characters." }
                else { if(value.text != chatDraft.textState.text.toString()) notificationCenter?.interacted(); syncTrigger(value) }
            }
            val userEdits = remember { InputTransformation { onUserEdit(this) } }
            val hasMessageContent = draft.isNotBlank() || images.isNotEmpty() || quotes.isNotEmpty() || files.isNotEmpty()
            val composerSettings = rememberComposerSettings(context, coordinator, activeThread?.model?.let { "Runs on ${modelLabel(it, models)}" }) { workerDefaults = it }
            var workerPicker by rememberSaveable(context.target.toString()) { mutableStateOf<Boolean?>(null) }
            workerPicker?.let { ComposerModelPicker(context, composerSettings, it) { workerPicker = null } }
            MessageComposer(
                speechDraft = "chat:${context.target}",
                client = context.backend.client,
                textState = chatDraft.textState,
                hint = if (coordinator != null && ready && chatAllowed) "${if (busy) "Steer" else "Message"} ${coordinator.title}…"
                    else composerHint(chatAllowed, ready, thread, busy),
                images = images,
                onRemoveImage = chatDraft::removeImage,
                attaching = attaching,
                attachEnabled = !attaching && !submitting && images.size + files.size < INPUT_MAX_IMAGES,
                attachLabel = if (connection.supports("chat-files-v1")) "Attach files" else "Attach images",
                onAttach = if (connection.supports("chat-files-v1")) ({ filePicker.launch(arrayOf("*/*")) }) else intake.pick,
                sendLabel = if(submitting) "Sending" else if(pending != null) "Resend" else if(busy) "Steer" else "Send",
                sendEnabled = quotes.all { readQuote(it).quote.isNotBlank() } && (connection.supports("code-chips") || codeAnchors.isEmpty()) && (code?.taskId == null || attachedCodeTask || pendingSaved != null) && hasMessageContent && !submitting && !attaching && !chatDraft.imageLoading && retryMatches && ready && chatAllowed && unavailableModel == null,
                showSend = showChatSend(busy, hasMessageContent, submitting || pending != null),
                onStop = if (busy) ({ scope.launch {
                    try { context.backend.client.request(ConversationAbortRequest(projectId = context.route.projectId, threadId = context.route.threadId)) }
                    catch (e: CancellationException) { throw e }
                    catch (failure: Exception) { error = failure.message }
                } }) else null,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp).glassComposerFrame(focused = composerFocused, reducedMotion = reducedMotion).padding(horizontal = 4.dp),
                inputTransformation = userEdits,
                fieldModifier = Modifier.focusRequester(reviewFocus).contentReceiver(intake.receiver).onFocusChanged { focus ->
                    composerFocused = focus.isFocused
                    chatDraft.focused = focus.isFocused
                    if (!focus.isFocused) chatDraft.sync?.flush()
                }.onPreviewKeyEvent { event ->
                    // Backspace on an empty message takes off the task, then the last quote.
                    if(event.type != KeyEventType.KeyDown || event.key != Key.Backspace || draft.isNotEmpty()) false
                    else if(taskId != null) { taskId = null; true }
                    else if(pickedSkills.isNotEmpty() && quotes.isEmpty()) { context.backend.skillPicks.remove(skillPickKey, pickedSkills.last()); true }
                    else if(quotes.isNotEmpty() && readQuote(quotes.last()).comment.isEmpty()) { quotes = quotes.dropLast(1); true }
                    else false
                },
                beforeInput = {
                    if(files.isNotEmpty()) FileChips(files, onRemove = { id -> setFiles(files.filter { it.id != id }) })
                    if(pickedSkills.isNotEmpty() && skillsOffered) Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp),verticalAlignment = Alignment.CenterVertically,horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Using",style = MaterialTheme.typography.labelSmall,color = Jarvis.colors.fgSubtle)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            pickedSkills.forEach { name ->
                                SkillPickChip(name, skillCatalogue.skills.firstOrNull { it.name == name }?.let { io.github.mitzacoder.kemiri.features.skills.skillMode(it) } ?: io.github.mitzacoder.kemiri.features.skills.SkillMode.Command,
                                    onRemove = { context.backend.skillPicks.remove(skillPickKey, name) })
                            }
                        }
                    }
                    if(pendingSaved != null && pending == null) {
                        Text("Previous admission could not be restored. Check the transcript before starting another.",modifier = Modifier.padding(horizontal = 16.dp))
                        TextButton(onClick = { discardPending = true }) { Text("Start a new admission…") }
                    }
                    if(pending != null && !submitting) {
                        Text("Previous submission may already be accepted. Resend uses the same admission ID.",style = MaterialTheme.typography.bodySmall,modifier = Modifier.padding(horizontal = 16.dp))
                        if(!retryMatches) Text("Restore the previous text, quotes, task and original images before retrying.",style = MaterialTheme.typography.bodySmall,modifier = Modifier.padding(horizontal = 16.dp))
                        Row {
                            if(draft != pending.text || taskId != pending.taskId || quotes != pending.quotes || codeAnchors != pending.codeAnchors) TextButton(onClick = { setDraft(pending.text); taskId = pending.taskId; quotes = pending.quotes; codeAnchors = pending.codeAnchors }) { Text("Restore previous message") }
                            TextButton(onClick = { discardPending = true }) { Text("Start a new admission…") }
                        }
                    }
                    if (discussion != null) DiscussionComposerAttachment(context, discussion, attached,
                        onRemove = chatDraft::removeDiscussion, onTask = { taskId = it })
                    if(attached != null && discussion == null) Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp),verticalAlignment = Alignment.CenterVertically,horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("About",style = MaterialTheme.typography.labelSmall,color = Jarvis.colors.fgSubtle)
                        TaskPill(attached,Modifier.weight(1f,fill = false),title = taskChoicesSource?.firstOrNull { it.id == attached }?.title ?: codeTaskTitle.takeIf { attached == code?.taskId },onRemove = { taskId = null })
                    }
                    if(codeAnchors.isNotEmpty()) Column(Modifier.fillMaxWidth().padding(horizontal = 4.dp)) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            codeAnchors.forEachIndexed { index, anchor ->
                                val label = codeChipLabel(anchor)
                                QuoteChip(label, expandedCodeAnchor == index, onToggle = { expandedCodeAnchor = if(expandedCodeAnchor == index) null else index }, onRemove = { codeAnchors = codeAnchors.filterIndexed { at,_ -> index != at }; expandedCodeAnchor = null })
                            }
                        }
                        expandedCodeAnchor?.let { codeAnchors.getOrNull(it) }?.let { OpenQuote(codeChipSourceLabel(it.source) + (it.quotedText?.let { quote -> "\n$quote" } ?: " · Reference only — no text")) }
                    }
                    if (quotes.isNotEmpty()) {
                        val scroll = rememberScrollState()
                        LaunchedEffect(quotes.size) { scroll.scrollTo(scroll.maxValue) }
                        Column(Modifier.fillMaxWidth().heightIn(max = 160.dp).verticalScroll(scroll).padding(horizontal = 8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            quotes.forEachIndexed { index, value ->
                                QuoteEditor(value, index,
                                    onChange = { next -> quotes = quotes.toMutableList().apply { set(index, next) } },
                                    onFocus = { focused -> chatDraft.focused = focused; if (!focused) chatDraft.sync?.flush() },
                                    onRemove = { quotes = quotes.filterIndexed { at, _ -> at != index } })
                            }
                        }
                    }
                },
                afterInput = {
                    chatDraft.origin?.let { DraftOriginHint(it) }
                    ComposerSettingsProblems(composerSettings)
                },
                modelControls = { ComposerSettingsRow(composerSettings, { workerPicker = it }) },
                taskButton = if (taskChoicesSource != null && discussion == null) ({
                    TaskPickerButton(active = attached != null || pickerOpen) { if (pickerOpen) closePicker() else pickerListOpen = true }
                }) else null,
                skillButton = if (skillsOffered && discussion == null) ({
                    SkillPickerButton(active = pickedSkills.isNotEmpty() || skillPickerOpen) { if (skillPickerOpen) closeSkillPicker() else { closePicker(); skillListOpen = true } }
                }) else null,
                onSend = send@{
                    if (submitting) return@send
                    val message = draft
                    val sentImages = images
                    val sentTask = taskId
                    val sentQuotes = quotes
                    val sentCodeAnchors = codeAnchors
                    val sentFileIds = fileIds
                    val sentPending = pending
                    val sentWorkerDefaults = workerDefaults
                    val sentSkills = pickedSkills.takeIf { skillsOffered }.orEmpty()
                    submitting = true; error = null
                    closePicker(); closeSkillPicker()
                    scope.launch {
                        try {
                            val prepared = withContext(Dispatchers.Default) {
                                val blocks = sentImages.mapNotNull { image -> image.bytes?.let { imageBlock(image.ref.mimeType, it) } }
                                val admission = sentPending ?: PendingAdmission.create(admissionScope,message,blocks,sentWorkerDefaults,taskId = sentTask,quotes = sentQuotes,fileIds = sentFileIds,codeAnchors = sentCodeAnchors)
                                val content = admission.content(blocks)
                                if(content == null || !admission.canRetry(admissionScope,message,blocks,sentTask,sentQuotes,sentFileIds,sentCodeAnchors)) null
                                else admission to content
                            } ?: return@launch
                            val (admission, content) = prepared
                            pendingSaved = admission.save()
                            val requestId = admission.requestId
                            val attempt = if (queueSupported) LocalSend(admission, files, sentImages, contentImages(content)) else null
                            resends.lastAttempt.value = attempt
                            if (attempt != null && busy) {
                                resends.local[requestId] = attempt
                                follow = true
                            }
                            val reply = context.backend.client.request(ConversationSubmitRequest(projectId = context.route.projectId, threadId = context.route.threadId,
                                requestId = requestId, content = content, whenBusy = "steer",workerModel = admission.workerDefaults.model,workerThinkingLevel = admission.workerDefaults.thinkingLevel,taskId = admission.taskId,fileIds = admission.fileIds,codeAnchors = admission.codeAnchors.takeIf { it.isNotEmpty() },skills = sentSkills.takeIf { it.isNotEmpty() }))
                            resends.lastAttempt.value = null
                            if (attempt != null && reply.status == "queued") {
                                val held = resends.local[requestId] ?: attempt
                                resends.local[requestId] = held.copy(submissionId = reply.submissionId)
                                scope.launch {
                                    delay(4000)
                                    if (resends.local[requestId]?.listed == false) resends.local.remove(requestId)
                                }
                            } else resends.local.remove(requestId)
                            if (chatDraft.wireText == message) setDraft("")
                            setFiles(files.filter { it.id !in admission.fileIds })
                            if(chatDraft.images === sentImages) chatDraft.clearImages()
                            if(taskId == sentTask) taskId = code?.taskId?.takeIf { it == sentTask }
                            if(sentSkills.isNotEmpty() && context.backend.skillPicks.of(skillPickKey).value == sentSkills) context.backend.skillPicks.set(skillPickKey, emptyList())
                            if(codeAnchors == sentCodeAnchors) codeAnchors = emptyList()
                            if(quotes == sentQuotes) { quotes = emptyList() }
                            if(PendingAdmission.restore(pendingSaved)?.requestId == requestId) pendingSaved = null
                            chatDraft.sent()
                            follow = true
                        } catch(e: CancellationException) { throw e }
                        catch (failure: Exception) {
                            PendingAdmission.restore(pendingSaved)?.let { resends.local.remove(it.requestId) }
                            error = "${failure.message}\nSend again to retry this admission safely."
                        }
                        finally { submitting = false }
                    }
                },
            )
        } else {
            val parent = chatParentTitle(context.route, threads)
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 16.dp,vertical = 4.dp),verticalAlignment = Alignment.CenterVertically,horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(androidx.compose.ui.text.buildAnnotatedString {
                    activeWorker?.modelNote?.let { append(it); append("\n") }
                    append("Read-only. Steer it from ")
                    pushStyle(androidx.compose.ui.text.SpanStyle(color = Jarvis.colors.link)); append(parent); pop()
                    append(".")
                },Modifier.weight(1f).clickable(role = Role.Button,onClickLabel = "Open $parent") { context.navigate(chatParentRoute(context.route,threads)) },
                    style = MaterialTheme.typography.bodySmall,color = Jarvis.colors.fgMuted)
                activeWorker?.let { Text(modelLabel(it.model,models),style = MaterialTheme.typography.labelSmall,color = Jarvis.colors.fgMuted,maxLines = 1,overflow = TextOverflow.Ellipsis) }
            }
        }
        }
        ChatComposer()
    }
    if (code == null) ChatBackdrop(modifier) {
        Column(Modifier.widthIn(max = 960.dp).fillMaxSize().align(Alignment.TopCenter).imePadding()) { ChatContents() }
    } else {
        val activeThread = threads.find { it.id == (context.route.threadId ?: MAIN_THREAD_ID) }
        val recipient = activeThread?.title ?: if (context.route.threadId == null) "Main chat" else context.route.threadId
        val seenReplies by context.repository.collectSettings { it.seenReplies }
        val threadSeen = coordinatorSeen(context.route, context.route.threadId ?: MAIN_THREAD_ID)
        var readInSheet by remember(context.target) { mutableLongStateOf(0L) }
        LaunchedEffect(chatVisible, imeTargetVisible, readThrough) {
            if (chatVisible && !imeTargetVisible && readThrough != null) readInSheet = maxOf(readInSheet, readThrough)
        }
        val seen = maxOf(readInSheet, threadSeen, if (coordinator == null && context.route.threadId == null) seenReplies[context.backend.config.key]?.get(projectId) ?: 0L else 0L)
        val question = questions.firstOrNull { q -> q.status == "open" && q.postponed != true && q.waitingOn != "agent" &&
            (if (coordinator != null) coordinatorOfThread(q.threadId, threads) == coordinator.id else sameThread(q.threadId, context.route.threadId)) }
        val lastReply = originalRows.asReversed().firstNotNullOfOrNull { row -> row.parts.lastOrNull { it.kind == "text" && it.text.isNotBlank() }?.text }
        val activity = originalRows.asReversed().firstNotNullOfOrNull { row -> row.parts.lastOrNull { it.kind == "tool" && it.status in setOf("running", "preparing", "pending") }?.name }
            ?: activeThread?.current?.takeIf { it.isNotBlank() } ?: "Agent is working"
        val status = rememberCodeChatStatus(codeChatStatus(question?.text, error ?: state.error ?: activeThread?.failure ?: "Run failed".takeIf { runFailed || activeThread?.status == "failed" },
            activity.takeIf { busy || activeThread?.status == "running" },
            (lastReply ?: "Open chat").takeIf { (readThrough ?: 0L) > seen || (activeThread?.lastReplyEntryId ?: 0L) > seen }))
        val keyboard = androidx.compose.ui.platform.LocalSoftwareKeyboardController.current
        fun dismissKeyboard() { focusManager.clearFocus(); keyboard?.hide() }
        val controls = CodeChatControls(if (readerSelected) "Private reader" else recipient, if (readerSelected) null else status, sheetHeight, chipsEnabled = connection.supports("code-chips"), openFile = {
            code.reader?.automaticAnchor = it
            openCodeAnchor = if (readerSelected) null else it
        }, ask = { anchors, preset ->
            if (readerSelected) code.reader?.ask(anchors, preset) else {
                val additions = anchors.filterNot { it in codeAnchors }
                if (codeAnchors.size + additions.size > 8) error = "Remove a code chip before adding more."
                else if (pendingSaved == null) {
                    codeAnchors = codeAnchors + additions
                    if (preset != null && draft.isBlank()) setDraft(preset)
                    chatDraft.onContent(chatDraft.content())
                    chatDraft.reviewFocus = true
                }
            }
            sheetHeight = CodeChatHeight.Half
        }) { next ->
            if (next == CodeChatHeight.Peek) dismissKeyboard()
            sheetHeight = next
        }
        BackHandler(enabled = sheetHeight != CodeChatHeight.Peek && !imeTargetVisible) { controls.setHeight(CodeChatHeight.Peek) }
        CodeChatLayout(modifier, code, controls, imeTargetVisible && (composerFocused || readerSelected), ::dismissKeyboard) { typing ->
            code.reader?.let { reader ->
                io.github.mitzacoder.kemiri.features.changes.PullSegmented(listOf("reader" to "Private reader", "coordinator" to "Coordinator"), if (reader.coordinatorSelected) "coordinator" else "reader",
                    { choice -> dismissKeyboard(); reader.coordinatorSelected = choice == "coordinator"; openCodeAnchor = if (reader.coordinatorSelected) reader.automaticAnchor else null }, Modifier.padding(horizontal = 12.dp, vertical = 4.dp))
                if (reader.coordinatorSelected) Text("Sending to $recipient shares the pull request's quoted code with its model.", Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.warning)
            }
            if (readerSelected) {
                Box(Modifier.weight(1f).fillMaxWidth()) { code.reader?.body?.invoke() ?: Text("Reading pull request…", Modifier.padding(12.dp)) }
            } else ChatContents(typing)
        }
    }
    if(discardPending) AlertDialog(onDismissRequest = { discardPending = false },title = { Text("Start a new admission?") },text = {
        Text("The previous message may already have been accepted. Sending again with a new ID can duplicate it. Check the transcript first.")
    },confirmButton = { TextButton(onClick = { pendingSaved = null; resends.lastAttempt.value = null; discardPending = false }) { Text("Use a new ID") } },dismissButton = {
        TextButton(onClick = { discardPending = false }) { Text("Keep safe retry") }
    })
}

/** Under the message box: the draft on screen came from another device (web `Composer`'s hint). */
@Composable private fun DraftOriginHint(origin: DraftOrigin) {
    val images = origin.attachments
    Text(
        "Draft from ${origin.name}" + if(images > 0) (if(images == 1) " · with its image" else " · with its $images images") else "",
        style = MaterialTheme.typography.labelSmall,color = Jarvis.colors.fgSubtle,modifier = Modifier.padding(horizontal = 8.dp),
    )
}

/** The row a one-shot highlight points at: a transcript entry, or a thread's newest card (its notice or the call on it); -1 when not loaded. */
internal fun highlightIndex(rows: List<ChatRow>, target: ChatHighlight): Int = when(target) {
    is ChatHighlight.Question -> -1
    is ChatHighlight.PeerMessage -> rows.indexOfFirst { row -> row.parts.any { it.peerMessageId == target.messageId } }
    is ChatHighlight.Entry -> rows.indexOfFirst { row -> row.parts.any { it.key == "entry-${target.entryId}" || it.key.startsWith("entry-${target.entryId}-") || it.sourceEntryId == target.entryId } }
    is ChatHighlight.Thread -> rows.indexOfLast { row -> row.parts.any { part ->
        (part.kind == "notice" && (injectedInput(part) as? InjectedInput.Thread)?.notice?.threadId == target.threadId) || (part.kind == "tool" && threadCallId(part) == target.threadId)
    } }
}

/** Main has no coordinator model yet (web `ProjectChat`'s banner): pick one in the composer or in settings. */
@Composable private fun NoCoordinatorBanner(openSettings: () -> Unit) {
    val link = Jarvis.colors.link
    val text = remember(link) {
        androidx.compose.ui.text.buildAnnotatedString {
            append("This project has no Main chat model. Pick one in the composer, or ")
            withLink(androidx.compose.ui.text.LinkAnnotation.Clickable("settings",androidx.compose.ui.text.TextLinkStyles(androidx.compose.ui.text.SpanStyle(color = link,textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline))) { openSettings() }) {
                append("choose one in settings")
            }
            append(", before sending a message.")
        }
    }
    ToneBanner(BannerTone.Warning) { Text(text,style = MaterialTheme.typography.bodySmall) }
}

/** Scrolls to the very end of item [last], its bottom too when it is taller than the screen (web: stick to the bottom). */
private suspend fun LazyListState.scrollToEnd(last: Int) {
    scrollToItem(last.coerceAtLeast(0))
    scrollBy(100_000f)
}

internal fun emptyChatText(
    project: String?, threadId: String?, coordinator: ThreadSummary?, threads: List<ThreadSummary>, supportsCoordinators: Boolean,
): Pair<String, String> {
    if (coordinator != null) return coordinator.title to
        if (coordinator.archived) "This coordinator is archived." else "Send a message to start this chat."
    if (sameThread(threadId, null)) return (project ?: "Ready") to
        "Send a message to start the coordinator. It plans, delegates and reviews."
    val job = threads.find { it.id == threadId }
    val parent = threads.find { it.id == (job?.parentThreadId ?: MAIN_THREAD_ID) }?.title ?: "General"
    return (job?.title?.takeIf(String::isNotEmpty) ?: "Background job") to if (supportsCoordinators)
        "A background job. It reports to $parent when it finishes."
    else "A background job. It reports to Main chat when it finishes; type here to steer it directly."
}
