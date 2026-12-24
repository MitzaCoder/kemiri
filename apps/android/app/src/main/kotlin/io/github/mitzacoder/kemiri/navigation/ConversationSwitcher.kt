package io.github.mitzacoder.kemiri.navigation

import io.github.mitzacoder.kemiri.features.coordinators.*

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.features.tasks.rememberReducedMotion
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.components.LucideIcon
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.mix
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

internal const val MAIN_CHAT_DESCRIPTION = "You talk here. It hands big jobs to the background and reports back."

internal data class ConversationChoice(val id: String, val title: String, val current: Boolean, val thread: ThreadSummary? = null, val folded: Boolean = false)

/** Selection changes only the marker, never the membership or ordering of the list. */
internal fun conversationChoices(threads: List<ThreadSummary>, currentThreadId: String?, now: Long): List<ConversationChoice> =
    listOf(ConversationChoice(MAIN_THREAD_ID, "Main chat", currentThreadId == null || currentThreadId == MAIN_THREAD_ID)) +
        orderedBackgroundJobs(threads.filterNot { it.archived }).map {
            ConversationChoice(it.id, it.title, it.id == currentThreadId, it, foldFinishedJob(it, now))
        }

/** Null means dismiss only. The caller uses the normal push navigation, not replace or Up. */
internal fun conversationChoiceDestination(route: Destination.Chat, id: String): Destination.Chat? {
    if ((route.threadId ?: MAIN_THREAD_ID) == id) return null
    return route.copy(threadId = id.takeUnless { it == MAIN_THREAD_ID }, workerId = null, highlight = null)
}

/** One bottom action: an icon over its label, no border. */
private data class SheetAction(val icon: LucideIcon, val label: String, val strong: Boolean = false, val run: () -> Unit)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ConversationSwitcher(context: ProjectScreenContext, threads: List<ThreadSummary>, now: Long, onCoordinatorPage: (String) -> Unit, dismiss: () -> Unit) {
    val board by context.board.view.collectAsStateWithLifecycle()
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    if (connection.supports("coordinators")) {
        CoordinatorSwitcher(context, threads, now, onCoordinatorPage, dismiss)
        return
    }
    val choices = conversationChoices(threads, context.route.threadId, now)
    val jobs = choices.drop(1).map { choice -> choice to switcherJob(choice.thread!!, board.questions, now) }
    val (done, live) = jobs.partition { it.second.settled }
    val main = choices.first()
    val expandedFinished = rememberSaveable { mutableStateOf(emptyList<String>()) }
    val seen = remember { mutableSetOf<String>() }
    fun choose(id: String) {
        dismiss()
        conversationChoiceDestination(context.route, id)?.let(context.navigate)
    }
    SwitcherSheet("Conversations", dismiss, listOf(SheetAction(Lucide.Layers, "All jobs") {
        dismiss(); context.navigate(Destination.Panel(context.route, PanelTab.Threads))
    })) {
        item(key = "main") {
            Rise("main", 0, seen) {
                Column {
                    CalmCard(Jarvis.colors.accent2, main.current) {
                        CalmCoordinatorRow(Jarvis.colors.accent2, main.current, "Main chat", MAIN_CHAT_DESCRIPTION, { choose(main.id) },
                            avatar = { SwitcherAvatar("M", Jarvis.colors.accent2, working = false, icon = Lucide.MessageSquare) }, tokens = {})
                    }
                    live.forEach { (choice, job) -> CalmJobRow(choice.title, job, choice.current) { choose(choice.id) } }
                    FinishedFold(done.map { (choice, job) -> Triple(choice.id, choice.title, job) }, "main-chat", expandedFinished, openId = context.route.threadId) { choose(it) }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CoordinatorSwitcher(context: ProjectScreenContext, threads: List<ThreadSummary>, now: Long, openPage: (String) -> Unit, dismiss: () -> Unit) {
    val roster = coordinatorRoster(threads)
    val board by context.board.view.collectAsStateWithLifecycle()
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    val overview = rememberProjectOverview(context, connection.supports(HarnessFeature.COORDINATOR_OVERVIEW), null, OverviewReader.Roster).value
    val overviewCounts = remember(overview) { overview?.coordinators.orEmpty().associate { it.coordinatorId to it.counts } }
    val projects by context.backend.projects.collectAsStateWithLifecycle()
    val models by context.backend.models.collectAsStateWithLifecycle()
    val defaultWorker = projects.find { it.id == context.route.projectId }?.workerModels?.firstOrNull()
    val settings = LocalContext.current
    val openId = context.route.threadId ?: MAIN_THREAD_ID
    val expandedFinished = rememberSaveable { mutableStateOf(emptyList<String>()) }
    var editingArea by rememberSaveable { mutableStateOf(false) }
    var areaError by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val operations = remember { CoordinatorOperations() }
    val seen = remember { mutableSetOf<String>() }
    val client = context.backend.client
    val jobsByCoordinator = remember(threads, board.questions, now) {
        orderedBackgroundJobs(threads.filter { it.kind != "coordinator" && !it.archived })
            .groupBy { it.parentThreadId ?: MAIN_THREAD_ID }
            .mapValues { (_, rows) -> rows.map { switcherJob(it, board.questions, now) } }
    }
    fun choose(id: String) {
        dismiss()
        conversationChoiceDestination(context.route, id)?.let(context.navigate)
    }
    fun saveArea(coordinator: ThreadSummary, text: String) {
        val area = text.trim()
        editingArea = false
        if (area.isEmpty() || area == coordinator.area.orEmpty().trim()) return
        areaError = null
        scope.launch {
            try {
                val request = ThreadsUpdateRequest(id = "", projectId = context.route.projectId, threadId = coordinator.id, area = area)
                operations.run(request) { client.request(request.copy(id = UUID.randomUUID().toString(), operationId = it)) }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { areaError = "Could not save the description." }
        }
    }
    val title = "Coordinators" + (projects.find { it.id == context.route.projectId }?.let { " · ${it.name}" } ?: "")
    val actions = listOf(
        SheetAction(Lucide.Plus, "New", strong = true) { dismiss(); openPage("new") },
        SheetAction(Lucide.ListChecks, "All tasks") {
            setAllCoordinators(settings, context.route, true)
            dismiss(); context.navigate(Destination.Panel(context.route, PanelTab.Board))
        },
        SheetAction(Lucide.Layers, "All jobs") { dismiss(); context.navigate(Destination.Panel(context.route, PanelTab.Threads, allJobs = true)) },
        SheetAction(Lucide.SlidersHorizontal, "Manage") { dismiss(); openPage("manage") },
    )
    val deletions by context.backend.deletions.collectAsStateWithLifecycle()
    val deletion = deletions.active[context.route.projectId]
    SwitcherSheet(title, dismiss, actions) {
        roster.forEachIndexed { index, coordinator ->
            val isOpen = coordinator.id == openId
            item(key = coordinator.id) {
                val badges = coordinatorBadges(coordinator, if (isOpen) Long.MAX_VALUE else coordinatorSeen(context.route, coordinator.id))
                val color = coordinatorColor(coordinator)
                val (finished, live) = jobsByCoordinator[coordinator.id].orEmpty().partition { it.settled }
                Rise(coordinator.id, index, seen) {
                    Column {
                        CalmCard(color, isOpen) {
                            val event = deletion?.takeIf { it.threadId == coordinator.id }
                            val seconds = event?.let { rememberDeletionSeconds(it) }
                            val quiet = when {
                                seconds == null -> coordinatorQuietLine(coordinator, overviewCounts[coordinator.id]?.open,
                                    if (connection.supports(HarnessFeature.CHAT_WORK)) builderLabel(coordinator, defaultWorker, models) else null)
                                seconds > 0 -> "Paused · deleting in $seconds s"
                                else -> "Deleting…"
                            }
                            CalmCoordinatorRow(color, isOpen, coordinator.title, quiet,
                                { choose(coordinator.id) }, stateText = badges.description(),
                                avatar = { SwitcherAvatar(coordinator.title.trim().let { if (it.isEmpty()) "?" else String(Character.toChars(it.codePointAt(0))).uppercase() }, color,
                                    working = badges.working && !badges.paused && !coordinator.archived) },
                                unread = badges.unread,
                                tokens = {
                                    if (event != null) {
                                        if ((seconds ?: 0) > 0) TextButton(onClick = { context.backend.undoDeletion(event) }) { Text("Undo") }
                                    } else {
                                        if (badges.paused) LucideGlyph(Lucide.Pause, size = 14.dp, tint = Jarvis.colors.fgMuted)
                                        if (badges.needsYou > 0) AmberCount(badges.needsYou)
                                    }
                                })
                            if (isOpen) AreaLine(coordinator, editingArea, areaError, startEditing = { areaError = null; editingArea = true },
                                save = { saveArea(coordinator, it) }, cancel = { editingArea = false })
                        }
                        live.forEach { job -> CalmJobRow(job.thread.title, job, job.thread.id == openId) { choose(job.thread.id) } }
                        FinishedFold(finished.map { Triple(it.thread.id, it.thread.title, it) }, coordinator.id, expandedFinished, openId) { choose(it) }
                    }
                }
            }
        }
    }
}

/** The sheet's frame: a calm title, the scrolling list and the four borderless actions. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SwitcherSheet(title: String, dismiss: () -> Unit, actions: List<SheetAction>, content: androidx.compose.foundation.lazy.LazyListScope.() -> Unit) {
    val colors = Jarvis.colors
    ModalBottomSheet(onDismissRequest = dismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.surface, shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)) {
        Column(Modifier.fillMaxWidth()) {
            Text(title, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelLarge, color = colors.fgMuted,
                modifier = Modifier.padding(start = 22.dp, end = 22.dp, bottom = 8.dp).semantics { heading() })
            LazyColumn(Modifier.fillMaxWidth().weight(1f, fill = false), state = rememberLazyListState(),
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 0.dp), verticalArrangement = Arrangement.spacedBy(2.dp), content = content)
            HorizontalDivider(Modifier.padding(top = 6.dp), color = colors.border)
            Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 4.dp)) {
                actions.forEach { action ->
                    Column(Modifier.weight(1f).heightIn(min = 54.dp).clip(RoundedCornerShape(14.dp))
                        .clickable(role = Role.Button, onClick = action.run).padding(vertical = 6.dp),
                        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                        LucideGlyph(action.icon, size = 20.dp, tint = if (action.strong) colors.fg else colors.fgMuted)
                        Spacer(Modifier.height(4.dp))
                        Text(action.label, fontSize = 11.5.sp, fontWeight = FontWeight.Medium, color = if (action.strong) colors.fg else colors.fgMuted, maxLines = 1)
                    }
                }
            }
        }
    }
}

/** A group enters a little after the one above it, as the web's `rise`; it plays once per opening, not on every scroll. */
@Composable
private fun Rise(id: String, index: Int, seen: MutableSet<String>, content: @Composable () -> Unit) {
    val reducedMotion = rememberReducedMotion()
    val risen = remember { Animatable(if (reducedMotion || id in seen) 1f else 0f) }
    LaunchedEffect(id) {
        seen += id
        if (risen.value < 1f) { delay(index.coerceAtMost(8) * 30L + 40L); risen.animateTo(1f, tween(340)) }
    }
    Box(Modifier.graphicsLayer { alpha = risen.value; translationY = (1f - risen.value) * 6.dp.toPx() }) { content() }
}

/** The open coordinator sits on a soft wash of its own colour. */
@Composable
private fun CalmCard(color: Color, isOpen: Boolean, content: @Composable ColumnScope.() -> Unit) {
    val wash = if (isOpen) Brush.linearGradient(listOf(color.copy(alpha = .20f), color.copy(alpha = .09f))) else SolidColor(Color.Transparent)
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(wash), content = content)
}

@Composable
private fun CalmCoordinatorRow(color: Color, isOpen: Boolean, title: String, quiet: String, choose: () -> Unit, avatar: @Composable () -> Unit,
    tokens: @Composable RowScope.() -> Unit, unread: Boolean = false, stateText: String? = null) {
    val colors = Jarvis.colors
    Row(Modifier.fillMaxWidth().heightIn(min = 62.dp).clickable(role = Role.Button, onClickLabel = "Open coordinator", onClick = choose)
        .semantics(mergeDescendants = true) { selected = isOpen; if (stateText != null) stateDescription = stateText }.padding(10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        avatar()
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                Text(title, fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (unread) Box(Modifier.size(6.dp).background(colors.accent2, CircleShape).semantics { contentDescription = "Unread reply" })
            }
            if (quiet.isNotEmpty()) Text(quiet, fontSize = 13.sp, lineHeight = 18.sp, color = colors.fgMuted)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), content = tokens)
    }
}

/** The one amber number: how many things wait on the owner. */
@Composable
private fun AmberCount(count: Long) {
    val colors = Jarvis.colors
    Box(Modifier.heightIn(min = 22.dp).widthIn(min = 22.dp).background(colors.warning.copy(alpha = .20f), RoundedCornerShape(11.dp)).padding(horizontal = 6.dp)
        .semantics { contentDescription = "$count wait on you" }, contentAlignment = Alignment.Center) {
        Text(count.toString(), fontSize = 12.5.sp, fontWeight = FontWeight.Bold, color = colors.warning.mix(colors.fg, 78f), maxLines = 1)
    }
}

/** A 36 dp avatar in the coordinator's colour. A slow ring turns around it while the coordinator works. */
@Composable
private fun SwitcherAvatar(label: String, color: Color, working: Boolean, icon: LucideIcon? = null) {
    val colors = Jarvis.colors
    val pop = colors.surface
    Box(Modifier.size(36.dp).then(if (working) Modifier.workingRing(color.mix(colors.fg, 85f), 12.dp) else Modifier)
        .clip(RoundedCornerShape(12.dp)).background(Brush.linearGradient(listOf(color.mix(pop, 36f), color.mix(pop, 16f))))
        .clearAndSetSemantics { }, contentAlignment = Alignment.Center) {
        val tint = color.mix(colors.fg, 58f)
        if (icon != null) LucideGlyph(icon, size = 18.dp, tint = tint) else Text(label, fontSize = 15.sp, fontWeight = FontWeight.Bold, color = tint)
    }
}

/** The open coordinator's description. One tap on the pencil edits it in place; Done or leaving the field saves it. */
@Composable
private fun AreaLine(coordinator: ThreadSummary, editing: Boolean, error: String?, startEditing: () -> Unit, save: (String) -> Unit, cancel: () -> Unit) {
    val colors = Jarvis.colors
    Row(Modifier.fillMaxWidth().padding(start = 58.dp, end = 2.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        if (editing) {
            var field by remember(coordinator.id) { mutableStateOf(TextFieldValue(coordinator.area.orEmpty(), TextRange(0, coordinator.area.orEmpty().length))) }
            val focus = remember { FocusRequester() }
            var focused by remember { mutableStateOf(false) }
            BasicTextField(field, { if ('\n' in it.text) save(it.text.replace('\n', ' ')) else field = it }, Modifier.weight(1f).focusRequester(focus)
                .onFocusChanged { if (focused && !it.isFocused) save(field.text); focused = it.isFocused }
                .border(2.dp, colors.ring, RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 5.dp)
                .semantics { contentDescription = "Description" },
                textStyle = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.5.sp, color = colors.fg), cursorBrush = SolidColor(colors.ring),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { save(field.text) }))
            LaunchedEffect(Unit) { focus.requestFocus() }
        } else {
            Text(coordinator.area?.takeIf(String::isNotBlank) ?: "No description yet", Modifier.weight(1f), fontSize = 13.5.sp, lineHeight = 19.sp, color = colors.fgMuted)
            if (!coordinator.archived) IconButton(onClick = startEditing, Modifier.size(44.dp)) {
                LucideGlyph(Lucide.Pencil, size = 14.dp, tint = colors.fgMuted, contentDescription = "Edit description")
            }
        }
    }
    if (error != null) Text(error, Modifier.padding(start = 58.dp, bottom = 8.dp), fontSize = 12.sp, color = colors.danger)
}

/** Glyph, title and age on one line. Only Failed and Needs you add their coloured word and a plain second line. */
@Composable
private fun CalmJobRow(title: String, job: SwitcherJob, isOpen: Boolean, choose: () -> Unit) {
    val colors = Jarvis.colors
    val wordColor = if (job.glyph == JobGlyph.Failed) colors.danger else colors.warning.mix(colors.fg, 78f)
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(if (isOpen) colors.accent2.copy(alpha = .13f) else Color.Transparent)
        .clickable(role = Role.Button, onClickLabel = "Open background job", onClick = choose)
        .semantics(mergeDescendants = true) { selected = isOpen }.heightIn(min = 44.dp).padding(horizontal = 10.dp, vertical = 11.dp),
        verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.width(36.dp).height(22.dp), contentAlignment = Alignment.Center) { JobGlyphMark(job.glyph) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, fontSize = 14.5.sp, lineHeight = 22.sp, fontWeight = if (job.settled) FontWeight.Normal else FontWeight.Medium,
                color = if (job.settled) colors.fgMuted else colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            job.line?.let { Text(it, fontSize = 13.sp, lineHeight = 18.sp, color = colors.fgMuted, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
        Row(Modifier.height(22.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            job.word?.let { Text(it, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = wordColor, maxLines = 1) }
            if (job.age.isNotEmpty()) Text(job.age, fontSize = 12.5.sp, color = colors.fgMuted, maxLines = 1)
        }
    }
}

@Composable
private fun JobGlyphMark(glyph: JobGlyph) {
    val colors = Jarvis.colors
    when (glyph) {
        JobGlyph.Working -> {
            val reducedMotion = rememberReducedMotion()
            if (reducedMotion) CircularProgressIndicator(progress = { .3f }, Modifier.size(12.dp), strokeWidth = 1.6.dp, color = colors.accent2, trackColor = colors.accent2.copy(alpha = .24f))
            else CircularProgressIndicator(Modifier.size(12.dp), strokeWidth = 1.6.dp, color = colors.accent2, trackColor = colors.accent2.copy(alpha = .24f))
        }
        JobGlyph.Failed -> Dot(colors.danger, halo = true)
        JobGlyph.NeedsYou -> Dot(colors.warning, halo = true)
        JobGlyph.Finished -> LucideGlyph(Lucide.Check, size = 14.dp, tint = colors.success)
        JobGlyph.Quiet -> Dot(colors.fgMuted, halo = false)
    }
}

@Composable
private fun Dot(color: Color, halo: Boolean) {
    Box(Modifier.size(15.dp).then(if (halo) Modifier.background(color.copy(alpha = .16f), CircleShape) else Modifier), contentAlignment = Alignment.Center) {
        Box(Modifier.size(7.dp).background(color, CircleShape))
    }
}

/** "N finished" under a coordinator. It opens by itself when the page you are on is inside it. */
@Composable
private fun FinishedFold(finished: List<Triple<String, String, SwitcherJob>>, ownerId: String, expandedState: MutableState<List<String>>, openId: String?, choose: (String) -> Unit) {
    if (finished.isEmpty()) return
    val colors = Jarvis.colors
    val reducedMotion = rememberReducedMotion()
    val toggled = ownerId in expandedState.value
    val expanded = toggled || finished.any { it.first == openId }
    val turn by animateFloatAsState(if (expanded) 90f else 0f, tween(if (reducedMotion) 0 else 220), label = "Finished chevron")
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).heightIn(min = 44.dp)
        .clickable(role = Role.Button) { expandedState.value = if (toggled) expandedState.value - ownerId else expandedState.value + ownerId }
        .semantics(mergeDescendants = true) { stateDescription = if (expanded) "Expanded" else "Collapsed" }.padding(horizontal = 10.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.width(36.dp), contentAlignment = Alignment.Center) { LucideGlyph(Lucide.ChevronRight, Modifier.rotate(turn), size = 14.dp, tint = colors.fgMuted) }
        Text("${finished.size} finished", fontSize = 14.5.sp, fontWeight = FontWeight.Medium, color = colors.fgMuted)
    }
    AnimatedVisibility(expanded, enter = if (reducedMotion) EnterTransition.None else expandVertically(tween(280)) + fadeIn(tween(280)),
        exit = if (reducedMotion) ExitTransition.None else shrinkVertically(tween(280)) + fadeOut(tween(200))) {
        Column {
            finished.forEach { (id, title, job) -> CalmJobRow(title, job, id == openId) { choose(id) } }
        }
    }
}
