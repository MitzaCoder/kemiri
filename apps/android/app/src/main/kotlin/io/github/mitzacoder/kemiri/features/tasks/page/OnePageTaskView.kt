package io.github.mitzacoder.kemiri.features.tasks.page

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.features.admin.AdminCard
import io.github.mitzacoder.kemiri.features.answers.CopyToAnswers
import io.github.mitzacoder.kemiri.features.answers.rememberCopyToAnswers
import io.github.mitzacoder.kemiri.features.apps.LocalProjectApps
import io.github.mitzacoder.kemiri.features.apps.TaskApps
import io.github.mitzacoder.kemiri.features.apps.visibleApps
import io.github.mitzacoder.kemiri.features.changes.supportsTaskReview
import io.github.mitzacoder.kemiri.features.chat.LocalMarkdownHeadingSize
import io.github.mitzacoder.kemiri.features.chat.RichMarkdown
import io.github.mitzacoder.kemiri.features.chat.clockTime
import io.github.mitzacoder.kemiri.features.coordinators.*
import io.github.mitzacoder.kemiri.features.tasks.*
import io.github.mitzacoder.kemiri.features.tasks.media.TaskFiles
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.PanelTab
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

/** The page is one column at every width, as the web's: 52rem, and prose at most 42rem. */
private val COLUMN_WIDTH = 832.dp
internal val PROSE_WIDTH = 672.dp

/** One item of the page's list: a section, or a row that must be able to move on its own. [gap] is the space above it in dp. */
internal class PageItem(val key: String, val gap: Int = 0, val content: @Composable () -> Unit)

/**
 * The task page in one column. What moves comes first: the work while it runs, the answer and the files once it ended.
 * [taskPageSections] has the order of each stage.
 */
@Composable
internal fun OnePageTaskView(sheet: TaskSheetState) {
    val colors = Jarvis.colors
    val context = sheet.context
    val task = sheet.task
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    val bodyState = sheet.bodyState
    val status = sheet.status
    val actions = taskPageActions(task, sheet.partPage)

    val roster = coordinatorRoster(sheet.threads)
    var movingTask by rememberSaveable { mutableStateOf(false) }
    val moveTask: (() -> Unit)? = if (sheet.coordinatorTitle != null && roster.size > 1 && !task.archived) { { movingTask = true } } else null
    if (movingTask && moveTask != null) {
        val board by context.board.view.collectAsStateWithLifecycle()
        TaskCoordinatorMoveDialog(context, task, board.tasks, roster) { movingTask = false }
    }
    val copyToAnswers = rememberCopyToAnswers(context, task)
    val groups = remember(task, sheet.tasks, sheet.archivedLinks) { linkGroups(task, sheet.tasks, sheet.archivedLinks) }
    val showLinked: (() -> Unit)? = if (groups.isEmpty()) null else { {
        context.board.showWithLinked(task.id)
        context.navigate(Destination.Panel(context.route, PanelTab.Board))
    } }
    val reviewCode: (() -> Unit)? = if (connection.supportsTaskReview() && sheet.record.delivery != null) {
        { context.navigate(Destination.Changes(context.route, task.id, task.title, requestId = sheet.partPage?.requestId ?: task.requestId)) }
    } else null

    var titleBottom by remember { mutableIntStateOf(0) }
    val titleInBar by remember(bodyState) { derivedStateOf {
        if (bodyState.firstVisibleItemIndex > 0) true
        else bodyState.layoutInfo.let { layout ->
            val header = layout.visibleItemsInfo.firstOrNull { it.key == "introduction" }
            header != null && titleBottom > 0 && header.offset + titleBottom <= 0
        }
    } }
    LaunchedEffect(status.waitingForm, status.confirmDrop, status.problem, copyToAnswers?.error) {
        // The prompt stands under the title, also when the action was taken far down the page.
        if (status.waitingForm || status.confirmDrop || status.problem != null || copyToAnswers?.error != null) bodyState.scrollToItem(0)
    }

    val work = sheet.workSection
    SideEffect { work.update(sheet.work.parts) }
    val folds = rememberDetailsFolds(sheet)
    val messages = rememberCoordinatorMessages(context, sheet.coordinatorMessagesEnabled, task.id).takeIf { sheet.coordinatorMessagesEnabled }
    val requests by context.backend.client.adminRequests.collectAsStateWithLifecycle()
    val hasApps = visibleApps(LocalProjectApps.current?.list?.apps.orEmpty(), task.id).isNotEmpty()
    val waiting = if (task.status == "waiting" && task.waiting != null) waitingSummary(task, rememberTaskMinuteNow()) else null

    BoxWithConstraints(Modifier.fillMaxSize()) {
        val side = maxOf((maxWidth * .04f).coerceIn(16.dp, 40.dp), (maxWidth - COLUMN_WIDTH) / 2)
        val wide = maxWidth > 640.dp && androidx.compose.ui.platform.LocalDensity.current.fontScale < 1.5f
        // Bound a growing reply by the inset-adjusted viewport, including in landscape.
        val replyInputMaxHeight = (maxHeight * .30f).coerceIn(40.dp, 136.dp)
        val section = if (wide) 36 else 32

        val items = buildList {
            this += PageItem("introduction") { Introduction(sheet, copyToAnswers) { titleBottom = it } }
            // Close to the sentence under the title, whatever comes first.
            fun gap() = if (size == 1) section - 8 else section
            requests.filter { it.projectId == context.route.projectId && it.taskId == task.id }.forEach { request ->
                this += PageItem("admin:${request.requestId}", gap()) { AdminCard(context.backend, request) }
            }
            val attention = taskAttention(sheet, waiting)
            addAttention(sheet, attention, ::gap)
            val nextLine = if (sheet.nextPlacement == ReportNextPlacement.Next && sheet.stage == TaskPageStage.UnderWay && sheet.work.parts.isNotEmpty()) nextAsOneLine(sheet.report.next) else null
            for (part in taskPageSections(sheet.stage)) when (part) {
                TaskPageSection.Request -> this += PageItem("request", gap()) { Request(sheet, idle = attention.waitsForTasks.isEmpty() && !attention.cannotContinue && sheet.work.parts.isEmpty()) }
                TaskPageSection.Work -> if (sheet.work.parts.isNotEmpty() || sheet.work.counts.active > 0 || (sheet.stage == TaskPageStage.UnderWay && task.status == "in_progress")) {
                    addWork(sheet, work, gap(), wide, nextLine)
                }
                TaskPageSection.Apps -> if (hasApps) this += PageItem("apps", gap()) { TaskApps(task.id) }
                TaskPageSection.Files -> if (sheet.artifacts.isNotEmpty()) this += PageItem("files", gap()) { Files(sheet) }
                TaskPageSection.Report -> if (showsReport(sheet)) this += PageItem("report", gap()) { Report(sheet) }
                TaskPageSection.NotDone -> if (sheet.fields.showNotDone || sheet.derivedNotDone.isNotEmpty()) this += PageItem("not-done", gap()) { NotDone(sheet) }
                TaskPageSection.Next -> if (sheet.nextPlacement == ReportNextPlacement.Next && nextLine == null) this += PageItem("next", gap()) {
                    PageSection("Next") { ReportSection(task, ReportSectionKind.Next, content = sheet.report.next) }
                }
                TaskPageSection.Details -> addDetails(sheet, folds, linkGroupsNotShownElsewhere(groups, parts = sheet.work.parts.isNotEmpty(), request = sheet.partPage != null,
                    blockers = sheet.blockers.mapTo(mutableSetOf()) { it.id }), messages, reviewCode, gap())
            }
        }
        KeepReadingPlace(bodyState, items.map { it.key }, sheet.work.parts.associate { "row:${it.id}" to it.standing } + workStanding(sheet), work.lastToggled?.let { "row:$it" })

        Column(Modifier.fillMaxSize()) {
            TaskSheetBar(sheet, titleInBar, moveTask, showLinked, copyToAnswers, reviewCode.takeIf { task.status == "review" })
            HorizontalDivider(color = colors.border)
            Box(Modifier.weight(1f).fillMaxWidth()) {
                if (sheet.editing) LazyColumn(state = rememberLazyListState(), modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(horizontal = side, vertical = 12.dp)) {
                    item(key = "editor") {
                        val board by context.board.view.collectAsStateWithLifecycle()
                        TaskEditor(context, task, board.tasks, onBack = { sheet.onEditChange(false) }, scrolls = false, editStatus = actions.canClose)
                    }
                } else CompositionLocalProvider(LocalMarkdownHeadingSize provides TaskPageType.reportHeading.fontSize) {
                    LazyColumn(state = bodyState, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(start = side, end = side, top = 14.dp, bottom = 32.dp)) {
                        items(items, key = { it.key }, contentType = { it.key.substringBefore(':') }) { item ->
                            Box(Modifier.fillMaxWidth().padding(top = item.gap.dp)) { item.content() }
                        }
                    }
                }
                FinishedNews(sheet.work.parts, work.justFinished)
            }
            if (status.reopenForm && actions.reopenWithNote) ReopenPartDialog(status.saving, status.problem, status.onCancelReopen, status.onReopen)
            sheet.reply?.let { reply ->
                HorizontalDivider(color = colors.border)
                Column(Modifier.widthIn(max = COLUMN_WIDTH + 16.dp).fillMaxWidth().align(Alignment.CenterHorizontally)) {
                    if (actions.comment) Row(Modifier.padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        if (actions.reopenWithNote) TextButton(onClick = status.onShowReopen) { Text("Reopen with a note…", style = TaskType.xs) }
                        TextButton(onClick = sheet.onFocusReply) { Text("Comment", style = TaskType.xs) }
                    }
                    TaskReplyBox(reply, sheet.onDismiss, replyInputMaxHeight)
                }
            }
        }
    }
}

/** The work moves as a whole when the stage puts it elsewhere; none of its rows is then what the reader keeps reading. */
private fun workStanding(sheet: TaskSheetState): Map<String, Any> {
    val place = taskPageSections(sheet.stage).indexOf(TaskPageSection.Work)
    return listOf("work", "work:rule", "work:solo", "work:last", "work:more", "work:next").associateWith { place }
}

/** Read out when a part finishes, wherever the reader is on the page. */
@Composable
private fun FinishedNews(parts: List<PartRow>, justFinished: Set<String>) {
    val news = parts.filter { it.id in justFinished }.joinToString(" ") { "Done: ${it.title}." }
    Box(Modifier.size(1.dp).semantics { liveRegion = LiveRegionMode.Polite; if (news.isNotEmpty()) contentDescription = news })
}

internal fun Modifier.pageHeading(): Modifier = semantics { heading() }

/** A section's heading, with its main fact on the right. */
@Composable
internal fun PageHeading(title: String, fact: @Composable () -> Unit = {}) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, Modifier.weight(1f).pageHeading(), style = TaskPageType.section, color = Jarvis.colors.fg)
        fact()
    }
}

@Composable
internal fun PageFact(text: String) = Text(text, style = TaskPageType.note, color = Jarvis.colors.fgMuted, maxLines = 1)

@Composable
private fun PageSection(title: String?, fact: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (title != null) PageHeading(title) { if (fact != null) PageFact(fact) }
        content()
    }
}

@Composable
internal fun PageMarkdown(source: String) = ProvideTextStyle(TaskPageType.body) { RichMarkdown(source, Modifier.widthIn(max = PROSE_WIDTH)) }

@Composable
private fun Introduction(sheet: TaskSheetState, copyToAnswers: CopyToAnswers?, onTitleBottom: (Int) -> Unit) {
    val colors = Jarvis.colors
    val context = sheet.context
    val task = sheet.task
    val status = sheet.status
    val partPage = sheet.partPage
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val back = partPage?.requestId ?: sheet.previousTaskId
        if (back != null) {
            val title = if (partPage != null) sheet.tasks.find { it.id == back }?.title ?: sheet.archivedLinks.find { it.id == back }?.title else sheet.previousTaskTitle
            PageAction("‹ ${title ?: back}", Modifier.padding(vertical = 0.dp)) { if (back == sheet.previousTaskId) sheet.onDismiss() else context.openTask(back) }
        }
        val laterActions = LocalLaterActions.current
        val laterTarget by remember(context.board, task) { context.board.select { it.laterTarget(task) } }.collectAsStateWithLifecycle(initialValue = null)
        val target = laterTarget
        val postpone: (() -> Unit)? = if (target == null || laterActions == null || target.record != null) null else { { laterActions.open(target) } }
        Box(Modifier.onPlaced { onTitleBottom((it.positionInParent().y + it.size.height).toInt()) }) {
            LaterSwipe(postpone) {
                TaskSheetTitle(task.title, if (postpone == null) Modifier else Modifier.pointerInput(postpone) { detectTapGestures(onLongPress = { postpone() }) })
            }
        }
        partPage?.closure?.let { closure ->
            val clock = isoMillis(partPage.closedAt).takeIf { it > 0 && closure == "Checked by the coordinator" }?.let(::clockTime)
            Text(listOfNotNull(closure, clock).joinToString(" · "), style = TaskPageType.small, color = colors.success)
        }
        val finished = sheet.stage == TaskPageStage.Finished
        sheet.fields.goal?.takeUnless { finished && sheet.fields.showSummary }?.let {
            TaskDetailText(it, Modifier.widthIn(max = PROSE_WIDTH), style = TaskPageType.body.copy(lineHeight = TaskPageType.row.lineHeight), color = colors.fgMuted)
        }
        if (sheet.fields.showSummary) ReportSection(task, ReportSectionKind.Summary, content = sheet.report.summary)
        TaskSheetRefs(task.refs)
        copyToAnswers?.let { if (it.copying) Text("Copying to Answers…", style = TaskPageType.note, color = colors.fgMuted) else it.error?.let { error -> Text(error, style = TaskPageType.note, color = colors.danger) } }
        if (status.waitingForm) TaskWaitingForm(task.waiting, status.saving, status.workDayStart, { note, until -> status.onSet("waiting", note, until) }, status.onCancelWaiting)
        else if (status.confirmDrop) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            TaskDetailText("Drop ${task.id}? It will not be done.", style = TaskPageType.note, color = colors.fgMuted)
            Button(onClick = { status.onSet("dropped", null, null) }, enabled = !status.saving, colors = ButtonDefaults.buttonColors(containerColor = colors.danger, contentColor = colors.bg)) { Text("Drop it") }
            TextButton(onClick = status.onCancelDrop) { Text("Keep") }
        }
        status.problem?.let { TaskDetailText(it, style = TaskPageType.note, color = colors.danger) }
    }
}

@Composable
internal fun RequestText(sheet: TaskSheetState) {
    if (sheet.task.description.isNotBlank()) PageMarkdown(sheet.task.description)
    else if (sheet.task.acceptance.isNullOrBlank()) Text("No request was written.", style = TaskPageType.body, color = Jarvis.colors.fgMuted)
}

@Composable
internal fun DoneWhen(sheet: TaskSheetState, asSection: Boolean) {
    val acceptance = sheet.task.acceptance?.takeIf { it.isNotBlank() } ?: return
    Text("Done when", Modifier.pageHeading(), style = if (asSection) TaskPageType.section else TaskPageType.activeRow, color = Jarvis.colors.fg)
    PageMarkdown(remember(acceptance) { acceptanceMarkdown(acceptance) })
}

@Composable
private fun Request(sheet: TaskSheetState, idle: Boolean) = PageSection(null) {
    RequestText(sheet)
    DoneWhen(sheet, asSection = true)
    if (idle) Text("Nobody works on this yet.", style = TaskPageType.body, color = Jarvis.colors.fgMuted)
}

@Composable
private fun Files(sheet: TaskSheetState) = PageSection("Files", sheet.artifacts.size.toString()) {
    val parts = sheet.task.partsDigest?.parts.takeIf { sheet.requestDigest }
    val origins = remember(parts, sheet.artifacts) {
        if (parts == null) emptyMap() else sheet.artifacts.mapNotNull { artifact -> proofPartOrigin(artifact, parts)?.let { artifact.id to it } }.toMap()
    }
    TaskFiles(sheet.context, sheet.artifacts, onUpdateTags = sheet.onUpdateArtifactTags, proofPartOrigins = origins)
}

private fun resultMissing(sheet: TaskSheetState) =
    emptyFinishedResults(sheet.task.status, sheet.task.report.results) && !sheet.fields.showSummary && !sheet.report.results.hasContent

private fun showsReport(sheet: TaskSheetState) =
    sheet.report.results.hasContent || sheet.staleReport || failedCheckLine(sheet.fields.checks) != null || resultMissing(sheet)

@Composable
private fun Report(sheet: TaskSheetState) {
    val results = sheet.report.results
    val heading = remember(results, sheet.stage) { reportHeading(results, sheet.stage) }
    PageSection(heading) {
        if (sheet.staleReport) StaleTaskReport(sheet.context, sheet.task.id)
        failedCheckLine(sheet.fields.checks)?.let { Text(it, style = TaskPageType.body, color = Jarvis.colors.danger) }
        if (results.hasContent) ReportSection(sheet.task, ReportSectionKind.Results, sheet.context, sheet.artifacts, sheet.sectionViewsSupported, content = results)
        else if (resultMissing(sheet)) Text("The work is finished, but no result was written.", style = TaskPageType.body, color = Jarvis.colors.fgMuted)
    }
}

@Composable
private fun NotDone(sheet: TaskSheetState) = PageSection("Not done") {
    if (sheet.fields.showNotDone) ReportSection(sheet.task, ReportSectionKind.NotDone, sheet.context, sheet.artifacts, sheet.sectionViewsSupported, content = sheet.report.notDone)
    sheet.derivedNotDone.forEach { line -> key(line.partId) { PageAction("From part · ${line.text}") { sheet.context.openTask(line.partId) } } }
}

internal fun ProjectScreenContext.openTaskThread(threadId: String) = navigate(route.copy(threadId = threadId.takeUnless(::isMainThread), workerId = null))
