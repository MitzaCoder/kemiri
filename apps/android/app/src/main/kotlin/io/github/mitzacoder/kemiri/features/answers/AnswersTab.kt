package io.github.mitzacoder.kemiri.features.answers

import android.content.Context
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.AnswersCatalogue
import io.github.mitzacoder.kemiri.data.ConnectionStatus
import io.github.mitzacoder.kemiri.data.HarnessFeature
import io.github.mitzacoder.kemiri.features.coordinators.*
import io.github.mitzacoder.kemiri.features.tasks.ListSearchBox
import io.github.mitzacoder.kemiri.features.tasks.SectionTitle
import io.github.mitzacoder.kemiri.features.tasks.TaskRowSkeleton
import io.github.mitzacoder.kemiri.navigation.NestedBackHandler
import io.github.mitzacoder.kemiri.protocol.AnswersSetReadRequest
import io.github.mitzacoder.kemiri.ui.components.TaskMascot
import io.github.mitzacoder.kemiri.ui.components.TaskMascotKind
import io.github.mitzacoder.kemiri.ui.theme.JetBrainsMono
import io.github.mitzacoder.kemiri.features.tasks.LocalTaskLinks
import io.github.mitzacoder.kemiri.features.tasks.taskStateLabel
import io.github.mitzacoder.kemiri.features.tasks.taskStateTone
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideIcon
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.components.TaskStatusDot
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

@Composable
internal fun AnswersProjectTabRow(
    tabs: List<AnswersProjectTab>, selected: AnswersProjectTab, unread: Boolean, taskAttention: Long, select: (AnswersProjectTab) -> Unit,
) {
    SecondaryTabRow(selectedTabIndex = tabs.indexOf(selected)) {
        tabs.forEach { tab ->
            val dot = tab == AnswersProjectTab.Answers && unread
            val count = taskAttention.takeIf { tab == AnswersProjectTab.Tasks && it > 0 }
            Tab(selected == tab, { select(tab) }, modifier = Modifier.semantics {
                if (dot) stateDescription = "Unread answers"
                if (count != null) stateDescription = "$count need attention"
            }, text = {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(tab.name)
                    if (count != null) Badge(containerColor = Jarvis.colors.warning, contentColor = Jarvis.colors.surface) {
                        Text(if (count > 99) "99+" else count.toString())
                    }
                    if (dot) Box(Modifier.size(7.dp).background(MaterialTheme.colorScheme.primary, CircleShape))
                }
            })
        }
    }
}

@Composable
internal fun AnswersTab(context: ProjectScreenContext, openAnswer: (String) -> Unit, modifier: Modifier = Modifier) {
    WithCoordinatorTaskScope(context) { scopeChip, _ ->
        AnswersList(context, openAnswer, modifier, scopeChip)
    }
}

@Composable
private fun AnswersList(context: ProjectScreenContext, openAnswer: (String) -> Unit, modifier: Modifier,
    scopeChip: (@Composable (Modifier) -> Unit)?,
) {
    val projectId = context.route.projectId
    val catalogue = context.backend.answers(projectId)
    val full by catalogue.catalogue.collectAsStateWithLifecycle()
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    val coordinatorScope = LocalCoordinatorTaskScope.current
    val taskCoordinators = LocalCoordinatorBoardTasks.current.associate { it.id to it.coordinator }
    val showAll = LocalShowAllCoordinators.current
    val preferences = LocalContext.current.getSharedPreferences("answers-list", Context.MODE_PRIVATE)
    var grouping by remember { mutableStateOf(AnswerGrouping.entries.find { it.name == preferences.getString("grouping", null) } ?: AnswerGrouping.Inbox) }
    var unreadOnly by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    var searchOpen by rememberSaveable { mutableStateOf(false) }
    var focusSearch by remember { mutableStateOf(false) }
    fun closeSearch() { searchOpen = false; query = ""; focusSearch = false }
    val searching = searchOpen || query.isNotBlank()
    NestedBackHandler(enabled = searching, depth = 60, onBack = ::closeSearch)
    val term = query.trim()
    var matches by remember(term, connection.generation) { mutableStateOf<AnswersCatalogue?>(null) }
    var searchError by remember(term) { mutableStateOf<String?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    val ready = connection.status == ConnectionStatus.Ready
    val bulkSupported = connection.supports(HarnessFeature.ANSWERS_BULK_READ)
    LaunchedEffect(catalogue, term, full.answers, full.taskQuestions, ready, connection.generation, retry) {
        if (term.isEmpty() || !ready) return@LaunchedEffect
        searchError = null
        delay(250)
        try { matches = catalogue.search(term) }
        catch (error: CancellationException) { throw error }
        catch (error: Exception) { searchError = answerError(error) }
    }
    // Search defines membership, while the subscribed catalogue supplies current read flags and work state.
    val fullById = full.answers?.associateBy { it.id }
    val searchResults = matches?.let { result -> result.copy(answers = result.answers?.mapNotNull { answer ->
        if (fullById == null) answer else fullById[answer.id]
    }) }
    val shown = if (term.isEmpty()) full else searchResults
    val scoped = scopedAnswers(shown ?: AnswersCatalogue(), coordinatorScope, taskCoordinators, false)
    val filtered = scopedAnswers(scoped, null, emptyMap(), unreadOnly)
    val error = if (term.isEmpty()) full.error else searchError
    val (today, zone) = rememberAnswerDay()
    val groups = groupAnswers(filtered.answers.orEmpty(), today, zone, filtered.taskQuestions, grouping)
    val unreadIds = unreadAnswerIds(groups)
    val unreadCount = scoped.answers.orEmpty().count { it.working == null && !it.read }
    val unreadOutside = full.answers.orEmpty().count { it.working == null && !it.read && coordinatorScope?.includes(it.coordinatorId) == false }
    val canWrite = ready && error == null
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    var acting by remember { mutableStateOf(false) }
    var actionError by remember { mutableStateOf<String?>(null) }
    fun act(action: suspend () -> Unit) {
        if (!canWrite || acting) return
        acting = true; actionError = null
        scope.launch {
            try { action() }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (failure: Exception) { actionError = answerError(failure) }
            finally { acting = false }
        }
    }
    val markEnabled = canWrite && !acting && unreadIds.isNotEmpty()
    fun markAll() {
        if (!markEnabled) return
        val snapshot = unreadIds.toList()
        act {
            val applied = catalogue.setRead(AnswersSetReadRequest(projectId = projectId, answerIds = snapshot, read = true))
            if (applied.isNotEmpty()) {
                val result = withTimeoutOrNull(6_000) {
                    snackbar.showSnackbar("Marked ${applied.size} ${if (applied.size == 1) "answer" else "answers"} as read", "Undo", duration = SnackbarDuration.Indefinite)
                }
                if (result == SnackbarResult.ActionPerformed) catalogue.setRead(undoReadRequest(projectId, applied))
            }
        }
    }
    fun toggleRead(answerId: String, read: Boolean) = act { catalogue.setOneRead(answerId, read) }
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.widthIn(max = 680.dp).fillMaxWidth().padding(horizontal = 12.dp)) {
            if (searching) ListSearchBox(query, { query = it }, "Search answers", "Close answer search", focusSearch,
                onFocused = { focusSearch = false }, onClose = ::closeSearch)
            else AnswersToolbar(scopeChip, unreadCount, scoped.answers?.size?.plus(scoped.taskQuestions.size), unreadOnly,
                { unreadOnly = !unreadOnly }, grouping, { grouping = it; preferences.edit().putString("grouping", it.name).apply() },
                { searchOpen = true; focusSearch = true }, bulkSupported, markEnabled, unreadIds.size, ::markAll)
        }
        HorizontalDivider(color = Jarvis.colors.border)
        if (unreadOutside > 0 && showAll != null) TextButton(onClick = showAll, modifier = Modifier.heightIn(min = 48.dp)) {
            Text("$unreadOutside unread outside this scope · Show all", style = MaterialTheme.typography.bodySmall)
        }
        if (searching && bulkSupported) TextButton(onClick = ::markAll, enabled = markEnabled, modifier = Modifier.heightIn(min = 48.dp)) {
            Text("Mark ${unreadIds.size} matching as read")
        }
        if (!ready) AnswerHint("Offline · showing last loaded data")
        if (error != null) {
            AnswerHint(error, isError = true)
            TextButton(onClick = { if (term.isEmpty()) catalogue.refresh() else retry++ }, enabled = ready) { Text("Retry") }
        }
        actionError?.let { AnswerHint(it, isError = true) }
        Box(Modifier.widthIn(max = 680.dp).fillMaxWidth().weight(1f)) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 80.dp)) {
                if (shown?.answers == null && ready && error == null) items(5) { index ->
                    TaskRowSkeleton(if (index % 2 == 0) .78f else .64f, .9f)
                    HorizontalDivider(color = Jarvis.colors.border)
                }
                if (shown?.answers != null && groups.isEmpty()) item {
                    AnswerHint(when { term.isNotEmpty() -> "No matching answers."; unreadOnly -> "No unread answers."; else -> "No answers yet." })
                }
                groups.forEach { group ->
                    val unreadGroup = group.label == "Unread"
                    item(key = "group:${group.label}") {
                        Row(Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 2.dp).heightIn(min = 32.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.weight(1f)) {
                                if (grouping == AnswerGrouping.Task && group.label.startsWith("T")) {
                                    val task = LocalTaskLinks.current?.task(group.label)
                                    SectionTitle(listOfNotNull(group.label, task?.title, task?.let { taskStateLabel(it) }).joinToString(" · "), group.entries.size)
                                } else SectionTitle(group.label, group.entries.size, accent = unreadGroup)
                            }
                            if (unreadGroup && bulkSupported && !searching) TextButton(onClick = ::markAll, enabled = markEnabled,
                                modifier = Modifier.heightIn(min = 48.dp)) { Text("Mark all read") }
                        }
                    }
                    items(group.entries, key = { it.key }) { entry ->
                        AnswerRow(entry, today, zone, group.byDay, unreadGroup, term, canWrite && !acting,
                            openAnswer, context::openTask, ::toggleRead)
                        HorizontalDivider(Modifier.padding(start = 36.dp), color = Jarvis.colors.border)
                    }
                }
            }
            SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).padding(8.dp))
        }
    }
}

private val answerListIcon = LucideIcon("list", "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01")
private val markReadIcon = LucideIcon("check-check", "m2 12 5 5L17 7M12 17 22 7")
private val taskQuestionIcon = LucideIcon("message-circle", "M7.9 20A9 9 0 1 0 4 16.1L3 21Z")

@Composable
private fun AnswersToolbar(scopeChip: (@Composable (Modifier) -> Unit)?, unread: Int, count: Int?, unreadOnly: Boolean,
    toggleUnread: () -> Unit, grouping: AnswerGrouping, selectGrouping: (AnswerGrouping) -> Unit, onSearch: () -> Unit,
    bulkSupported: Boolean, markEnabled: Boolean, markCount: Int, markAll: () -> Unit,
) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        scopeChip?.invoke(Modifier.weight(1f, fill = false))
        if (scopeChip == null) Spacer(Modifier.weight(1f))
        val label = if (unread > 0 || unreadOnly) "$unread unread" else "${count ?: 0} answers"
        Text(label, Modifier.clip(RoundedCornerShape(8.dp)).toggleable(unreadOnly, role = Role.Switch) { toggleUnread() }
            .heightIn(min = 48.dp).widthIn(min = 48.dp, max = 92.dp).wrapContentHeight().padding(horizontal = 4.dp),
            color = if (unreadOnly) Jarvis.colors.accent2 else Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
        IconButton(onClick = onSearch, modifier = Modifier.size(48.dp)) { LucideGlyph(Lucide.Search, contentDescription = "Search answers") }
        if (bulkSupported) IconButton(onClick = markAll, enabled = markEnabled, modifier = Modifier.size(48.dp)) {
            LucideGlyph(markReadIcon, contentDescription = "Mark all $markCount as read", tint = if (markEnabled) Jarvis.colors.accent2 else Jarvis.colors.fgSubtle)
        }
        var expanded by remember { mutableStateOf(false) }
        Box {
            IconButton(onClick = { expanded = true }, modifier = Modifier.size(48.dp)) { LucideGlyph(answerListIcon, contentDescription = "Answer grouping: ${grouping.label}") }
            DropdownMenu(expanded, onDismissRequest = { expanded = false }) {
                AnswerGrouping.entries.forEach { option ->
                    DropdownMenuItem(text = { Text(option.label) }, trailingIcon = if (grouping == option) ({ LucideGlyph(Lucide.Check) }) else null,
                        modifier = Modifier.semantics { selected = grouping == option }, onClick = { expanded = false; selectGrouping(option) })
                }
                HorizontalDivider()
                DropdownMenuItem(text = { Text("Unread only") }, leadingIcon = { Checkbox(unreadOnly, onCheckedChange = null) },
                    onClick = { expanded = false; toggleUnread() })
                if (bulkSupported) DropdownMenuItem(text = { Text("Mark all $markCount as read") }, enabled = markEnabled,
                    onClick = { expanded = false; markAll() })
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AnswerRow(entry: AnswerListEntry, today: LocalDate, zone: ZoneId, byDay: Boolean, unreadGroup: Boolean,
    query: String, canWrite: Boolean, openAnswer: (String) -> Unit, openTask: (String) -> Unit, setRead: (String, Boolean) -> Unit,
) {
    val answer = (entry as? AnswerListEntry.SavedAnswer)?.answer
    val question = entry as? AnswerListEntry.TaskQuestion
    val work = answer?.working?.let { rememberAnswerWorkStatus(it, entry.at) }
    val title = answer?.title ?: question?.title.orEmpty()
    val reply = answer?.answer ?: question?.question?.note ?: "Question on a task"
    val preview = work?.label ?: remember(reply, query) { answerPreview(reply, query) }
    val unread = entry.unread
    val canToggle = answer != null && work == null && canWrite
    val readLabel = if (unread) "Mark as read" else "Mark as unread"
    val toggle: () -> Unit = { if (answer != null) setRead(answer.id, unread) }
    val latestToggle by rememberUpdatedState(toggle)
    val latestCanToggle by rememberUpdatedState(canToggle)
    val swipe = rememberSwipeToDismissBoxState(confirmValueChange = {
        if (it != SwipeToDismissBoxValue.Settled && latestCanToggle) latestToggle()
        false
    })
    SwipeToDismissBox(swipe, enableDismissFromStartToEnd = canToggle, enableDismissFromEndToStart = canToggle,
        backgroundContent = {
            Box(Modifier.fillMaxSize().background(Jarvis.colors.surface2).padding(horizontal = 16.dp),
                contentAlignment = if (swipe.dismissDirection == SwipeToDismissBoxValue.StartToEnd) Alignment.CenterStart else Alignment.CenterEnd) {
                Text(readLabel, color = Jarvis.colors.accent2, style = MaterialTheme.typography.labelMedium)
            }
        }) {
        Row(Modifier.fillMaxWidth().background(if (unreadGroup) Jarvis.colors.accent2.copy(alpha = .07f).compositeOver(Jarvis.colors.bg) else Jarvis.colors.bg)
            .clickable(role = Role.Button) { when (entry) {
                is AnswerListEntry.SavedAnswer -> openAnswer(entry.answer.id)
                is AnswerListEntry.TaskQuestion -> openTask(entry.question.taskId)
            } }.semantics {
                if (unread) stateDescription = "Unread"
                if (canToggle) customActions = listOf(CustomAccessibilityAction(readLabel) { toggle(); true })
            }.padding(start = 8.dp, end = 4.dp, top = 10.dp, bottom = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
            Box(Modifier.size(24.dp), contentAlignment = Alignment.Center) {
                when {
                    work?.indicator == AnswerWorkIndicator.Pulse -> TaskMascot(TaskMascotKind.Working, entry.key, entry.at, size = 24.dp, decorative = true)
                    work != null -> AnswerWorkGlyph(work.indicator)
                    unread -> Box(Modifier.size(8.dp).background(Jarvis.colors.accent2, CircleShape))
                    entry.pinned -> LucideGlyph(Lucide.Pin, size = 14.dp, tint = Jarvis.colors.fgSubtle)
                    question != null -> LucideGlyph(taskQuestionIcon, size = 16.dp, tint = Jarvis.colors.fgMuted)
                }
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(title, style = MaterialTheme.typography.bodyMedium,
                    fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(preview, style = MaterialTheme.typography.bodySmall, color = answerWorkColor(work?.indicator),
                    maxLines = 2, overflow = TextOverflow.Ellipsis)
                val coordinatorScope = LocalCoordinatorTaskScope.current
                val coordinatorTitle = if (coordinatorScope != null && coordinatorScope.coordinator == null) {
                    answer?.coordinatorTitle ?: question?.question?.taskId?.let { id ->
                        val owner = LocalCoordinatorBoardTasks.current.find { it.id == id }?.coordinator
                        coordinatorScope.threads.find { it.id == owner }?.title
                    }
                } else null
                val followUps = answer?.exchanges?.size ?: 0
                if (entry.taskId != null || followUps > 0 || coordinatorTitle != null) FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically,
                ) {
                    entry.taskId?.let { AnswerTaskChip(it, false, prefix = answerTaskPrefix(answer, it)) { openTask(it) } }
                    if (followUps > 0) Text("↪ $followUps ${if (followUps == 1) "follow-up" else "follow-ups"}", style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted)
                    coordinatorTitle?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted) }
                }
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(if (byDay) answerTime(entry.at, zone) else answerShortDay(entry.at, today, zone),
                    style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgSubtle, fontWeight = FontWeight.Normal)
                if (answer != null && work == null) {
                    var expanded by remember { mutableStateOf(false) }
                    Box {
                        IconButton(onClick = { expanded = true }, enabled = canToggle, modifier = Modifier.size(48.dp)) {
                            LucideGlyph(Lucide.MoreHorizontal, contentDescription = "Actions for $title", tint = Jarvis.colors.fgMuted)
                        }
                        DropdownMenu(expanded, onDismissRequest = { expanded = false }) {
                            DropdownMenuItem(text = { Text(readLabel) }, onClick = { expanded = false; toggle() })
                        }
                    }
                }
            }
        }
    }
}

/** A long title shortens with an ellipsis. The state stays whole at the end, on one line. */
@Composable
internal fun AnswerTaskChip(taskId: String, withTitle: Boolean, prefix: String = "", open: () -> Unit) {
    val task = LocalTaskLinks.current?.task(taskId)
    val title = if (task != null && withTitle) "$taskId ${task.title}" else taskId
    Box(Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = open), contentAlignment = Alignment.CenterStart) {
        Row(Modifier.background(Jarvis.colors.surface2, RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            if (task != null) TaskStatusDot(taskStateTone(task))
            Text(prefix + title, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.labelSmall, fontFamily = JetBrainsMono, color = Jarvis.colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            task?.let { Text("· ${taskStateLabel(it)}", Modifier.widthIn(max = 120.dp), style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted, maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis) }
        }
    }
}

@Composable
internal fun rememberAnswerDay(): Pair<LocalDate, ZoneId> {
    fun currentDay() = ZoneId.systemDefault().let { LocalDate.now(it) to it }
    var clock by remember { mutableStateOf(currentDay()) }
    LaunchedEffect(Unit) { while (true) { delay(30_000); clock = currentDay() } }
    return clock
}

@Composable
internal fun AnswerHint(message: String, isError: Boolean = false) {
    Text(message, Modifier.padding(vertical = 4.dp, horizontal = 16.dp), style = MaterialTheme.typography.bodySmall,
        color = if (isError) MaterialTheme.colorScheme.error else Jarvis.colors.fgMuted)
}

internal fun answerError(error: Exception) = error.message ?: "The backend could not complete the answer request."
