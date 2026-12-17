package io.github.mitzacoder.kemiri.features.answers

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.ConnectionStatus
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.features.chat.RichMarkdown
import io.github.mitzacoder.kemiri.features.tasks.LocalTaskLinks
import io.github.mitzacoder.kemiri.features.tasks.rememberReducedMotion
import io.github.mitzacoder.kemiri.features.tasks.taskStateLabel
import io.github.mitzacoder.kemiri.features.tasks.taskStateTone
import io.github.mitzacoder.kemiri.navigation.ChatHighlight
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.components.LucideIcon
import io.github.mitzacoder.kemiri.ui.components.TaskStatusDot
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.JetBrainsMono
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

private val settle = CubicBezierEasing(.2f, .75f, .2f, 1f)

/**
 * What the answer page can do to one answer. The top bar (pin and menu) and the page share one, so a failed pin
 * or delete shows under the reply and one action runs at a time. It lives in the app's scope: Delete may invalidate
 * the catalogue before its response arrives, and the action must survive until the page leaves.
 */
@Stable
internal class AnswerActions(
    val context: ProjectScreenContext, val answerId: String, private val scope: CoroutineScope, private val leave: () -> Unit,
) {
    val client = context.backend.client
    val projectId = context.route.projectId
    val catalogue = context.backend.answers(projectId)
    var acting by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    /** Set while Mark as unread runs, so opening the page does not mark the answer read again. */
    var markingUnread by mutableStateOf(false)
        private set

    fun act(ready: Boolean, action: suspend () -> Unit) {
        if (!ready || acting) return
        acting = true
        error = null
        scope.launch {
            try { action() }
            catch (failure: CancellationException) { throw failure }
            catch (failure: Exception) { error = answerError(failure) }
            finally { acting = false }
        }
    }

    fun setPinned(ready: Boolean, pinned: Boolean) = act(ready) {
        client.request(AnswersUpdateRequest(projectId = projectId, answerId = answerId, pinned = pinned))
    }

    fun markUnread(ready: Boolean) = act(ready) {
        markingUnread = true
        try { catalogue.setOneRead(answerId, false); leave() }
        catch (failure: Exception) { markingUnread = false; throw failure }
    }

    fun delete(ready: Boolean) = act(ready) {
        client.request(AnswersDeleteRequest(projectId = projectId, answerId = answerId))
        leave()
    }

    fun showInChat(answer: Answer) {
        val entry = answer.entryId ?: return
        context.navigate(context.route.copy(threadId = answer.coordinatorId.takeUnless { it == MAIN_THREAD_ID },
            workerId = null, highlight = ChatHighlight.Entry(entry)))
    }
}

@Composable
internal fun rememberAnswerActions(context: ProjectScreenContext, answerId: String, leave: () -> Unit): AnswerActions {
    val scope = rememberCoroutineScope()
    val latestLeave by rememberUpdatedState(leave)
    return remember(context.backend, context.route.projectId, answerId) { AnswerActions(context, answerId, scope) { latestLeave() } }
}

/** The pin and the three-dot menu at the right of the top bar. */
@Composable
internal fun AnswerBarActions(actions: AnswerActions) {
    val full by actions.catalogue.catalogue.collectAsStateWithLifecycle()
    val connection by actions.client.state.collectAsStateWithLifecycle()
    val ready = connection.status == ConnectionStatus.Ready
    val answer = full.answers?.firstOrNull { it.id == actions.answerId } ?: return
    val enabled = ready && !actions.acting
    val colors = Jarvis.colors
    val reducedMotion = rememberReducedMotion()
    val pinProgress by animateFloatAsState(if (answer.pinned) 1f else 0f, if (reducedMotion) tween(0) else tween(450, easing = settle), label = "Pin tilt")
    IconButton(onClick = { actions.setPinned(ready, !answer.pinned) }, enabled = enabled, modifier = Modifier.semantics {
        stateDescription = if (answer.pinned) "Pinned" else "Not pinned"
    }) {
        LucideGlyph(Lucide.Pin, Modifier.graphicsLayer { rotationZ = -18f * pinProgress; scaleX = 1f + .06f * pinProgress; scaleY = 1f + .06f * pinProgress },
            size = 20.dp, tint = if (!enabled) colors.fgSubtle else if (answer.pinned) colors.accent2 else colors.fgMuted, filled = answer.pinned,
            contentDescription = if (answer.pinned) "Unpin" else "Pin")
    }
    var expanded by remember { mutableStateOf(false) }
    var confirming by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { expanded = true; confirming = false }) {
            LucideGlyph(Lucide.MoreHorizontal, size = 20.dp, tint = colors.fgMuted, contentDescription = "More actions")
        }
        DropdownMenu(expanded, onDismissRequest = { expanded = false; confirming = false }, shape = RoundedCornerShape(17.dp)) {
            if (confirming) Column(Modifier.widthIn(min = 236.dp, max = 280.dp).padding(horizontal = 14.dp, vertical = 10.dp)) {
                Text("Delete this answer?", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall, color = colors.fg)
                Text("Its earlier replies go too. The chat and linked tasks stay.", Modifier.padding(top = 2.dp),
                    style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Button(onClick = { expanded = false; confirming = false; actions.delete(ready) }, enabled = enabled,
                        colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error, contentColor = MaterialTheme.colorScheme.onError)) { Text("Delete answer") }
                    TextButton(onClick = { expanded = false; confirming = false }) { Text("Cancel", color = colors.fgMuted) }
                }
            } else {
                if (answer.working == null) AnswerMenuItem(Lucide.Mail, "Mark as unread", enabled = enabled) { expanded = false; actions.markUnread(ready) }
                if (answer.entryId != null) AnswerMenuItem(Lucide.MessageSquare, "Show in chat") { expanded = false; actions.showInChat(answer) }
                AnswerMenuItem(Lucide.Trash, "Delete", danger = true, enabled = enabled) { confirming = true }
            }
        }
    }
}

@Composable
private fun AnswerMenuItem(icon: LucideIcon, label: String, danger: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    val tint = if (danger) MaterialTheme.colorScheme.error else Jarvis.colors.fgMuted
    DropdownMenuItem(text = { Text(label, color = if (danger) MaterialTheme.colorScheme.error else Color.Unspecified) },
        leadingIcon = { LucideGlyph(icon, size = 18.dp, tint = tint) }, onClick = onClick, enabled = enabled)
}

@Composable
internal fun AnswerPage(actions: AnswerActions, modifier: Modifier = Modifier) {
    val context = actions.context
    val answerId = actions.answerId
    val client = actions.client
    val catalogue = actions.catalogue
    val full by catalogue.catalogue.collectAsStateWithLifecycle()
    val connection by client.state.collectAsStateWithLifecycle()
    val ready = connection.status == ConnectionStatus.Ready
    val answer = full.answers?.firstOrNull { it.id == answerId }
    Column(modifier.fillMaxSize().imePadding(), horizontalAlignment = Alignment.CenterHorizontally) {
        // Offline and missing states are one thin note under the top bar.
        if (!ready) AnswerNote("Offline · showing what was loaded last")
        full.error?.let {
            AnswerNote(it, isError = true)
            TextButton(onClick = catalogue::refresh, enabled = ready) { Text("Retry loading answer") }
        }
        if (answer == null) {
            when {
                full.answers != null -> AnswerNote("This answer is no longer available.")
                ready && full.error == null -> LinearProgressIndicator(Modifier.fillMaxWidth())
            }
        } else key(answer.id) { AnswerContent(actions, answer, ready) }
    }
}

@Composable
private fun ColumnScope.AnswerContent(actions: AnswerActions, answer: Answer, ready: Boolean) {
    val context = actions.context
    val answerId = answer.id
    val catalogue = actions.catalogue
    val client = actions.client
    val colors = Jarvis.colors
    val reducedMotion = rememberReducedMotion()
    var readError by remember { mutableStateOf<String?>(null) }
    var retryRead by remember { mutableIntStateOf(0) }
    val pending = answer.working != null
    LaunchedEffect(client, ready, answer.at, answer.entryId, answer.read, pending, retryRead, actions.markingUnread) {
        if (answer.read || pending) readError = null
        if (ready && !answer.read && !pending && !actions.markingUnread) {
            readError = null
            try { catalogue.setOneRead(answerId, true) }
            catch (error: CancellationException) { throw error }
            catch (error: Exception) { readError = answerError(error) }
        }
    }
    var question by rememberSaveable { mutableStateOf("") }
    var earlierOpen by rememberSaveable { mutableStateOf(false) }
    // The reply stamp when a question was sent. The "Sent to…" line stays until a newer reply arrives.
    var sentFor by rememberSaveable { mutableStateOf<String?>(null) }
    var lastAskId by rememberSaveable { mutableStateOf<String?>(null) }
    var lastAskQuestion by rememberSaveable { mutableStateOf<String?>(null) }
    val replyStamp = "${answer.at}:${answer.entryId ?: ""}"
    val firstStamp = remember { replyStamp }
    val awaitingReply = sentFor == replyStamp
    fun ask(text: String?) = actions.act(ready) {
        val requestId = lastAskId?.takeIf { lastAskQuestion == text } ?: UUID.randomUUID().toString()
        lastAskId = requestId
        lastAskQuestion = text
        client.request(AnswersAskRequest(projectId = actions.projectId, answerId = answerId, requestId = requestId, question = text))
        lastAskId = null
        question = ""
        sentFor = replyStamp
    }
    val enabled = ready && !actions.acting
    val (today, zone) = rememberAnswerDay()
    val whenAnswered = answerWhen(answer.at, today, zone)
    val taskIds = (answer.related + listOfNotNull(answer.taskId)).distinct()
    val scroll = rememberScrollState()
    // A new reply replaces the one being read. Bring its title back into view.
    LaunchedEffect(replyStamp) { if (replyStamp != firstStamp) { if (reducedMotion) scroll.scrollTo(0) else scroll.animateScrollTo(0) } }
    Column(Modifier.weight(1f).widthIn(max = 680.dp).fillMaxWidth().verticalScroll(scroll).padding(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 22.dp)) {
        Text(answer.title, Modifier.padding(top = 4.dp, bottom = 6.dp).semantics { heading() },
            style = MaterialTheme.typography.headlineSmall.copy(fontSize = 22.sp, lineHeight = 27.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-.5).sp))
        val work = answer.working?.let { rememberAnswerWorkStatus(it, answer.at) }
        if (work == null) {
            Text(buildAnnotatedString {
                append("${answer.coordinatorTitle} · $whenAnswered · ")
                withStyle(SpanStyle(fontFamily = JetBrainsMono, fontSize = 11.sp, color = colors.fgSubtle)) { append(answer.id) }
            }, Modifier.padding(bottom = 16.dp), style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
        } else Row(Modifier.padding(bottom = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            AnswerWorkGlyph(work.indicator)
            Text(work.label, style = MaterialTheme.typography.bodySmall, color = answerWorkColor(work.indicator))
        }
        if (pending) Text(answer.question, style = MaterialTheme.typography.bodyLarge)
        else key(replyStamp) {
            val reveal = remember { Animatable(if (replyStamp == firstStamp || reducedMotion) 1f else 0f) }
            LaunchedEffect(Unit) { if (reveal.value < 1f) reveal.animateTo(1f, tween(550, easing = settle)) }
            Column(Modifier.graphicsLayer { alpha = reveal.value; translationY = (1f - reveal.value) * 8.dp.toPx() }) {
                answerAskedQuestion(answer)?.let { asked ->
                    Text(asked, Modifier.padding(bottom = 14.dp).clip(RoundedCornerShape(14.dp)).background(colors.userBubble()).padding(horizontal = 13.dp, vertical = 7.dp),
                        style = MaterialTheme.typography.bodyMedium)
                }
                RichMarkdown(answer.answer, Modifier.fillMaxWidth())
            }
        }
        if (taskIds.isNotEmpty() || (answer.taskId == null && !pending)) Column(Modifier.padding(top = 16.dp).bleed(10.dp).semantics { contentDescription = "Related tasks" }) {
            taskIds.forEach { id -> AnswerTaskRow(id, answerTaskPrefix(answer, id)) { context.openTask(id) } }
            if (answer.taskId == null && !pending) Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(11.dp)).clickable(enabled = enabled, role = Role.Button) {
                actions.act(ready) {
                    val task = client.request(AnswersTurnIntoTaskRequest(projectId = actions.projectId, answerId = answerId))
                    context.openTask(task.taskId)
                }
            }.alpha(if (enabled) 1f else .4f).padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.width(18.dp), contentAlignment = Alignment.Center) { LucideGlyph(Lucide.Plus, size = 16.dp, tint = colors.accent2) }
                Text("Turn into a task", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = colors.accent2)
            }
        }
        if (!pending) Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Text("A snapshot. It does not update.", Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
            val canAskAgain = enabled && !awaitingReply
            Row(Modifier.offset(x = 10.dp).heightIn(min = 48.dp).clip(RoundedCornerShape(11.dp)).clickable(enabled = canAskAgain, role = Role.Button) { ask(null) }
                .alpha(if (canAskAgain) 1f else .4f).padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                LucideGlyph(Lucide.Refresh, size = 15.dp, tint = colors.accent2)
                Text("Ask again", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = colors.accent2)
            }
        }
        if (awaitingReply) Row(Modifier.padding(vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            AnswerWorkGlyph(AnswerWorkIndicator.Pulse)
            Text("Sent to ${answer.coordinatorTitle}. The new reply will appear here when it is ready.", style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
        }
        actions.error?.let { AnswerNote(it, isError = true) }
        readError?.let {
            AnswerNote(it, isError = true)
            TextButton(onClick = { retryRead++ }, enabled = ready) { Text("Retry marking read") }
        }
        if (answer.exchanges.isNotEmpty()) {
            val count = answer.exchanges.size
            val chevron by animateFloatAsState(if (earlierOpen) 90f else 0f, if (reducedMotion) tween(0) else tween(350, easing = settle), label = "Earlier replies chevron")
            Row(Modifier.offset(x = (-10).dp).heightIn(min = 48.dp).clip(RoundedCornerShape(11.dp)).clickable(role = Role.Button, onClickLabel = if (earlierOpen) "Hide earlier replies" else "Show earlier replies") { earlierOpen = !earlierOpen }
                .semantics { stateDescription = if (earlierOpen) "Open" else "Closed" }.padding(end = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.width(18.dp), contentAlignment = Alignment.Center) { LucideGlyph(Lucide.ChevronRight, Modifier.graphicsLayer { rotationZ = chevron }, size = 15.dp, tint = colors.fgMuted) }
                Text("$count earlier ${if (count == 1) "reply" else "replies"}", style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
            }
            AnimatedVisibility(earlierOpen,
                enter = if (reducedMotion) EnterTransition.None else expandVertically(tween(380, easing = settle)) + fadeIn(tween(300)),
                exit = if (reducedMotion) ExitTransition.None else shrinkVertically(tween(380, easing = settle)) + fadeOut(tween(300))) {
                Column {
                    answer.exchanges.forEach { exchange ->
                        Column(Modifier.padding(top = 8.dp, bottom = 10.dp)) {
                            Text(exchange.question, style = MaterialTheme.typography.titleSmall)
                            Text("${exchange.coordinatorTitle} · ${answerWhen(exchange.at, today, zone)}", Modifier.padding(top = 1.dp, bottom = 5.dp),
                                style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                            RichMarkdown(exchange.answer, Modifier.fillMaxWidth())
                        }
                    }
                }
            }
        }
    }
    if (!pending) FollowUpField(question, { question = it }, enabled, Modifier.widthIn(max = 680.dp).fillMaxWidth()) { ask(question.trim()) }
}

/** A soft pill docked at the bottom: type and send. No open button and no Cancel. */
@Composable
private fun FollowUpField(value: String, onValueChange: (String) -> Unit, enabled: Boolean, modifier: Modifier, send: () -> Unit) {
    val colors = Jarvis.colors
    val focus = remember { MutableInteractionSource() }
    val focused by focus.collectIsFocusedAsState()
    val canSend = enabled && value.isNotBlank()
    val focusManager = LocalFocusManager.current
    // Sending puts the keyboard away, so the "Sent to…" line and the new reply are in view.
    val sendAndRest = { focusManager.clearFocus(); send() }
    val fade = Brush.verticalGradient(listOf(Color.Transparent, colors.bg))
    Box(modifier.drawBehind { drawRect(fade, Offset(0f, -20.dp.toPx()), Size(size.width, 20.dp.toPx())) }.background(colors.bg).padding(start = 14.dp, end = 14.dp, top = 6.dp, bottom = 14.dp)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 46.dp).clip(RoundedCornerShape(23.dp)).background(if (focused) colors.surface2 else colors.surface)
            .padding(start = 17.dp, top = 5.dp, bottom = 5.dp, end = 5.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            BasicTextField(value, onValueChange, Modifier.weight(1f).semantics { contentDescription = "Follow-up question" }, enabled = enabled,
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.fg), cursorBrush = SolidColor(colors.accent2), maxLines = 5, interactionSource = focus,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { if (canSend) sendAndRest() }),
                decorationBox = { inner ->
                    Box(contentAlignment = Alignment.CenterStart) {
                        if (value.isEmpty()) Text("Ask a follow-up…", style = MaterialTheme.typography.bodyLarge, color = colors.fgMuted)
                        inner()
                    }
                })
            IconButton(onClick = sendAndRest, enabled = canSend, modifier = Modifier.size(48.dp)) {
                Box(Modifier.size(36.dp).alpha(if (canSend) 1f else .28f).background(MaterialTheme.colorScheme.primary, CircleShape), contentAlignment = Alignment.Center) {
                    LucideGlyph(Lucide.ArrowUp, size = 18.dp, tint = MaterialTheme.colorScheme.onPrimary, contentDescription = "Send follow-up")
                }
            }
        }
    }
}

/** Lets full-width rows reach [by] past the text column on both sides, so their content lines up with the text. */
private fun Modifier.bleed(by: Dp) = layout { measurable, constraints ->
    val extra = by.roundToPx() * 2
    val placeable = measurable.measure(constraints.copy(minWidth = 0, maxWidth = if (constraints.hasBoundedWidth) constraints.maxWidth + extra else constraints.maxWidth))
    layout((placeable.width - extra).coerceAtLeast(0), placeable.height) { placeable.place(-by.roundToPx(), 0) }
}

/** One line per related task: a dot, the title in normal type, and "<Now/From> T41 · Done" at the end. */
@Composable
private fun AnswerTaskRow(taskId: String, prefix: String, open: () -> Unit) {
    val task = LocalTaskLinks.current?.task(taskId)
    val colors = Jarvis.colors
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(11.dp)).clickable(role = Role.Button, onClick = open).padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.width(18.dp), contentAlignment = Alignment.Center) { if (task != null) TaskStatusDot(taskStateTone(task)) }
        Text(task?.title ?: taskId, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(buildAnnotatedString {
            append(prefix)
            withStyle(SpanStyle(fontFamily = JetBrainsMono)) { append(taskId) }
            if (task != null) append(" · ${taskStateLabel(task)}")
        }, Modifier.widthIn(max = 160.dp), style = MaterialTheme.typography.bodySmall, color = colors.fgMuted, maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun AnswerNote(message: String, isError: Boolean = false) {
    Text(message, Modifier.fillMaxWidth().padding(vertical = 4.dp, horizontal = 16.dp), style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center,
        color = if (isError) MaterialTheme.colorScheme.error else Jarvis.colors.fgMuted)
}
