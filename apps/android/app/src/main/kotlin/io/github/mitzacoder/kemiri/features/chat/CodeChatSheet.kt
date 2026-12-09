package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.features.coordinators.*
import io.github.mitzacoder.kemiri.features.changes.CodeResumeSession
import io.github.mitzacoder.kemiri.features.changes.LocalCodeResume
import io.github.mitzacoder.kemiri.features.changes.LocalCodeViewWrap
import io.github.mitzacoder.kemiri.features.changes.CodeViewWrapChoice
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.delay

internal enum class CodeChatHeight { Peek, Half, Full;
    fun raised() = when (this) { Peek -> Half; Half, Full -> Full }
    fun lowered() = when (this) { Full -> Half; Half, Peek -> Peek }
}

internal enum class CodeChatTone { NeedsYou, Error, Working, Unread }
internal data class CodeChatStatus(val tone: CodeChatTone, val text: String)

internal fun codeChatStatus(question: String?, error: String?, working: String?, unread: String?): CodeChatStatus? = when {
    question != null -> CodeChatStatus(CodeChatTone.NeedsYou, "Needs you · $question")
    error != null -> CodeChatStatus(CodeChatTone.Error, "Error · $error")
    working != null -> CodeChatStatus(CodeChatTone.Working, "Working · $working")
    unread != null -> CodeChatStatus(CodeChatTone.Unread, "New reply · $unread")
    else -> null
}

/** Task ownership wins over the chat (or worker checkout) that opened the code. */
internal fun codeChatRecipient(origin: Destination.Chat, task: BoardTask?, taskId: String?, root: CodeRoot?): Destination.Chat =
    if (taskId != null && task != null) coordinatorRoute(origin, task.coordinator)
    else origin.copy(threadId = (root as? CodeRootThread)?.threadId ?: origin.threadId, workerId = null, highlight = null)

/** A changing tool or streaming line never makes the peek chatter; priority transitions are immediate. */
@Composable
internal fun rememberCodeChatStatus(status: CodeChatStatus?): CodeChatStatus? {
    val latest by rememberUpdatedState(status)
    var displayed by remember(status?.tone) { mutableStateOf(status) }
    LaunchedEffect(status?.tone) {
        while (latest != null) {
            delay(1000)
            displayed = latest
        }
    }
    return displayed
}

internal class CodeChatControls(val recipient: String, val status: CodeChatStatus?, val height: CodeChatHeight, val chipsEnabled: Boolean = false, val openFile: (CodeContextAnchor?) -> Unit = {}, val ask: (List<CodeContextAnchor>, String?) -> Unit = { _, _ -> }, val setHeight: (CodeChatHeight) -> Unit)
internal val LocalCodeChatControls = compositionLocalOf<CodeChatControls?> { null }
internal class PullReaderChat {
    var coordinatorSelected by mutableStateOf(false)
    var question by mutableStateOf("")
    var anchors by mutableStateOf<List<CodeContextAnchor>>(emptyList())
    var automaticAnchor by mutableStateOf<CodeContextAnchor?>(null)
    var error by mutableStateOf<String?>(null)
    var body by mutableStateOf<(@Composable () -> Unit)?>(null)
    fun ask(chips: List<CodeContextAnchor>, preset: String?) {
        val added = chips.filterNot { it in anchors }
        if (anchors.size + added.size > 8) { error = "Remove a code chip before adding more."; return }
        error = null
        anchors = anchors + added
        if (preset != null && question.isBlank()) question = preset
    }
}
internal val LocalPullReaderChat = compositionLocalOf<PullReaderChat?> { null }
internal class CodeChatContent(val taskId: String?, val reviewFooter: Boolean, val reader: PullReaderChat? = null, val content: @Composable (Modifier) -> Unit)

/** A standalone commit route uses its hash as the legacy Changes identifier, not a board task. */
internal fun codeChatTaskId(destination: Destination): String? = when (destination) {
    is Destination.Files -> destination.taskId
    is Destination.Changes -> destination.taskId.takeUnless { destination.commitHash != null && it == destination.commitHash }
    is Destination.WorkingChanges -> destination.taskId
    else -> null
}

@Composable
internal fun CodeChatScreen(context: ProjectScreenContext, destination: Destination, modifier: Modifier, reviewFooter: Boolean = false, content: @Composable (Modifier) -> Unit) {
    val resume = remember(context.route,destination) { CodeResumeSession(context,destination) }
    SideEffect { resume.record() }
    CompositionLocalProvider(LocalCodeResume provides resume, LocalCodeViewWrap provides CodeViewWrapChoice(resume.state.wrap) { choice -> resume.update { it.copy(wrap=choice) } }) {
    val taskId = codeChatTaskId(destination)
    val root = when (destination) {
        is Destination.WorkingChanges -> destination.root
        else -> null
    }
    val board by context.board.view.collectAsStateWithLifecycle()
    val task = taskId?.let(board::task)
    // Don't mount a draft for a guessed recipient while the task catalogue is loading.
    if (taskId != null && !board.loaded) {
        content(modifier)
        return@CompositionLocalProvider
    }
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    val threads = rememberCoordinatorThreads(context, connection.supports("threads"))
    val route = if (destination is Destination.PullReview) coordinatorRoute(context.route, coordinatorOfThread(context.route.threadId, threads))
        else codeChatRecipient(context.route, task, taskId, root)
    val reader = remember(destination) { if (destination is Destination.PullReview) PullReaderChat() else null }
    ChatConversation(context.copy(route = route, highlight = null, activePanel = null), modifier,
        CodeChatContent(taskId, reviewFooter, reader?.takeIf { connection.supports("pull-review-notes") }, content))
    }
}

@Composable
private fun Modifier.codeChatSwipe(onUp: () -> Unit, onDown: () -> Unit): Modifier {
    val raise by rememberUpdatedState(onUp)
    val lower by rememberUpdatedState(onDown)
    val threshold = with(LocalDensity.current) { 28.dp.toPx() }
    return pointerInput(threshold) {
        var distance = 0f
        detectVerticalDragGestures(onDragStart = { distance = 0f }, onVerticalDrag = { change, delta ->
            change.consume(); distance += delta
        }, onDragEnd = {
            if (distance < -threshold) raise() else if (distance > threshold) lower()
        })
    }
}

@Composable
internal fun CodeChatPeek(controls: CodeChatControls, slim: Boolean = false) {
    val status = controls.status
    val color = when (status?.tone) {
        CodeChatTone.NeedsYou -> Jarvis.colors.warning
        CodeChatTone.Error -> MaterialTheme.colorScheme.error
        CodeChatTone.Working, CodeChatTone.Unread -> Jarvis.colors.accent2
        null -> Jarvis.colors.fgMuted
    }
    Surface(color = Jarvis.colors.surface, tonalElevation = 1.dp) {
        Column {
            HorizontalDivider(color = Jarvis.colors.border)
            Row(Modifier.fillMaxWidth().heightIn(min = if (slim) 36.dp else 48.dp)
                .codeChatSwipe({ controls.setHeight(CodeChatHeight.Half) }, {})
                .clickable(role = Role.Button, onClickLabel = "Open chat") { controls.setHeight(CodeChatHeight.Half) }
                .padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                LucideGlyph(Lucide.MessageSquare, size = 18.dp, tint = color)
                Text(if (status == null) "Chat · ${controls.recipient}" else "${controls.recipient} · ${status.text}",
                    Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis, color = color, style = MaterialTheme.typography.bodySmall)
                LucideGlyph(Lucide.ArrowUp, size = 16.dp, tint = color)
            }
        }
    }
}

@Composable
internal fun CodeChatReviewStatus() {
    LocalCodeChatControls.current?.let { if (it.height == CodeChatHeight.Peek && it.status != null) CodeChatPeek(it, slim = true) }
}

@Composable
internal fun CodeChatReviewButton() {
    LocalCodeChatControls.current?.let { controls ->
        JarvisIconButton(Lucide.MessageSquare, if (controls.height == CodeChatHeight.Peek) "Open chat" else "Close chat",
            onClick = { controls.setHeight(if (controls.height == CodeChatHeight.Peek) CodeChatHeight.Half else CodeChatHeight.Peek) },
            modifier = Modifier.codeChatSwipe({ controls.setHeight(controls.height.raised()) }, { controls.setHeight(CodeChatHeight.Peek) }))
    }
}

@Composable
internal fun CodeChatSheetHeader(controls: CodeChatControls, typing: Boolean, dismissKeyboard: () -> Unit) {
    val raise = { dismissKeyboard(); controls.setHeight(controls.height.raised()) }
    val lower = { dismissKeyboard(); controls.setHeight(controls.height.lowered()) }
    Column(Modifier.fillMaxWidth().codeChatSwipe(raise, lower)) {
        HorizontalDivider(color = Jarvis.colors.border)
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).clickable(role = Role.Button, onClickLabel = if (controls.height == CodeChatHeight.Full) "Lower chat" else "Expand chat") {
                if (controls.height == CodeChatHeight.Full) lower() else raise()
            }) {
                Text(controls.recipient, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (typing && controls.status != null) Text(controls.status.text, style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            JarvisIconButton(if (controls.height == CodeChatHeight.Full) Lucide.ArrowDown else Lucide.Maximize,
                if (controls.height == CodeChatHeight.Full) "Half chat" else "Full chat", { if (controls.height == CodeChatHeight.Full) lower() else raise() })
            JarvisIconButton(Lucide.X, "Close chat", { dismissKeyboard(); controls.setHeight(CodeChatHeight.Peek) })
        }
    }
}

/**
 * Measure the sheet first. In half and typing modes the code gets exactly the remaining height;
 * full mode leaves the code measured (keeping its scroll/layout state) but does not place it.
 * The composer has one composition identity at every raised height.
 */
@Composable
internal fun CodeChatLayout(modifier: Modifier, code: CodeChatContent, controls: CodeChatControls,
                            imeVisible: Boolean, dismissKeyboard: () -> Unit, chat: @Composable ColumnScope.(Boolean) -> Unit) {
    val visible = controls.height != CodeChatHeight.Peek
    val typing = visible && imeVisible
    val full = controls.height == CodeChatHeight.Full && !typing
    BoxWithConstraints(modifier.imePadding()) {
        val sheetMaxHeight = maxHeight
        val docked = visible && maxWidth >= 840.dp
        // Repaint the resized code and transcript together. Otherwise cached text layers can
        // retain the clipping from their previous viewport until the next scroll.
        Layout(modifier = Modifier.graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }, content = {
            CompositionLocalProvider(LocalCodeChatControls provides controls, LocalPullReaderChat provides code.reader) {
                Box(Modifier.fillMaxSize()) { code.content(Modifier.fillMaxSize()) }
            }
            Box(Modifier.fillMaxWidth()) {
                if (!visible && !code.reviewFooter) CodeChatPeek(controls)
                if (visible) ChatBackdrop(when {
                    docked -> Modifier.fillMaxSize()
                    typing -> Modifier.fillMaxWidth().heightIn(max = sheetMaxHeight)
                    full -> Modifier.fillMaxWidth().height(sheetMaxHeight)
                    else -> Modifier.fillMaxWidth().height(sheetMaxHeight * .55f)
                }) {
                    Column(Modifier.fillMaxWidth()) {
                        CodeChatSheetHeader(controls, typing, dismissKeyboard)
                        chat(typing)
                    }
                }
            }
        }) { measurables, constraints ->
            if (docked) {
                val width = (constraints.maxWidth * .38f).toInt()
                val sheet = measurables[1].measure(constraints.copy(minWidth = width, maxWidth = width))
                val codeWidth = constraints.maxWidth - width
                val codeView = measurables[0].measure(constraints.copy(minWidth = codeWidth, maxWidth = codeWidth))
                layout(constraints.maxWidth, constraints.maxHeight) {
                    codeView.placeRelative(0, 0); sheet.placeRelative(codeWidth, 0)
                }
            } else {
                val sheet = measurables[1].measure(constraints.copy(minHeight = 0))
                val codeHeight = if (full) constraints.maxHeight else (constraints.maxHeight - sheet.height).coerceAtLeast(0)
                val codeView = measurables[0].measure(constraints.copy(minHeight = codeHeight, maxHeight = codeHeight))
                layout(constraints.maxWidth, constraints.maxHeight) {
                    if (!full) codeView.placeRelative(0, 0)
                    sheet.placeRelative(0, constraints.maxHeight - sheet.height)
                }
            }
        }
    }
}
