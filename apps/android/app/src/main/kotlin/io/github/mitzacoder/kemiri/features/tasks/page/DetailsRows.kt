package io.github.mitzacoder.kemiri.features.tasks.page

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.coordinators.CoordinatorMessageList
import io.github.mitzacoder.kemiri.features.coordinators.CoordinatorMessages
import io.github.mitzacoder.kemiri.features.status.exactTime
import io.github.mitzacoder.kemiri.features.tasks.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

/** Which details rows are open. The saved choice opens a row on the next task; notes that wait for an answer open by themselves. */
@Stable
internal class DetailsFolds(private val saved: State<Map<String, Boolean>>, notesWait: Boolean, private val save: State<(DetailsTopic, Boolean) -> Unit>) {
    private val here = mutableStateMapOf<DetailsTopic, Boolean>().apply { if (notesWait) put(DetailsTopic.Notes, true) }
    fun isOpen(topic: DetailsTopic) = here[topic] ?: readDetailsFold(topic, saved.value)
    fun toggle(topic: DetailsTopic) {
        val open = !isOpen(topic)
        here[topic] = open
        save.value(topic, open)
    }
}

@Composable
internal fun rememberDetailsFolds(sheet: TaskSheetState): DetailsFolds {
    val saved = rememberUpdatedState(sheet.record.folds)
    val save = rememberUpdatedState(sheet.record.onFoldChange)
    return remember(sheet.task.id) { DetailsFolds(saved, openFeedbackCount(sheet.task) > 0, save) }
}

/** One topic of the task as a row with its main fact in sight. It opens in place. */
@Composable
private fun DetailsRow(topic: DetailsTopic, folds: DetailsFolds, first: Boolean, attention: Boolean, fact: @Composable () -> String, content: @Composable ColumnScope.() -> Unit) {
    val colors = Jarvis.colors
    val open = folds.isOpen(topic)
    Column(Modifier.fillMaxWidth()) {
        if (first) HorizontalDivider(color = colors.border)
        Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = if (open) "Close" else "Open") { folds.toggle(topic) }
            .semantics { heading(); stateDescription = if (open) "Expanded" else "Collapsed" }.heightIn(min = 48.dp).padding(vertical = 5.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(topic.title, style = TaskPageType.topic, color = colors.fg)
            Text(fact(), Modifier.weight(1f), style = TaskPageType.note, color = if (attention) colors.danger else colors.fgMuted, textAlign = TextAlign.End)
            Chevron(open)
        }
        if (open) Column(Modifier.widthIn(max = PROSE_WIDTH).fillMaxWidth().padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
        HorizontalDivider(color = colors.border)
    }
}

/** Everything else about the task: one closed row for each topic that has something in it. */
internal fun MutableList<PageItem>.addDetails(sheet: TaskSheetState, folds: DetailsFolds, linkGroups: List<TaskLinkGroup>, messages: CoordinatorMessages?, reviewCode: (() -> Unit)?, gap: Int) {
    val task = sheet.task
    val record = sheet.record
    var first = true
    fun row(topic: DetailsTopic, attention: Boolean = false, fact: @Composable () -> String, content: @Composable ColumnScope.() -> Unit) {
        val isFirst = first
        first = false
        this += PageItem("details:${topic.name}", if (isFirst) gap else 0) { DetailsRow(topic, folds, isFirst, attention, fact, content) }
    }
    if (sheet.stage != TaskPageStage.NotStarted && (task.description.isNotBlank() || !task.acceptance.isNullOrBlank())) {
        row(DetailsTopic.Request, fact = { "From ${if (task.createdBy == "user") "you" else "the coordinator"}, ${relativeTime(task.createdAt, rememberTaskMinuteNow())}" }) {
            RequestText(sheet)
            DoneWhen(sheet, asSection = false)
        }
    }
    if (sheet.fields.checks.isNotEmpty()) {
        val fact = checksFact(sheet.fields.checks)
        row(DetailsTopic.Checks, fact.failed, { fact.text }) { sheet.fields.checks.forEach { TaskCheck(it) } }
    }
    val delivery = record.delivery
    if (delivery != null || task.codeReview != null) row(DetailsTopic.Delivery, fact = { deliveryFact(delivery, task.codeReview?.verdict) }) {
        task.codeReview?.let { review ->
            val approved = review.verdict == "approve"
            Text(if (approved) "Code approved at reviewed versions" else "Code changes requested", style = TaskPageType.body, color = if (approved) Jarvis.colors.success else Jarvis.colors.fgMuted)
        }
        if (delivery != null) TaskDelivery(sheet.context, task, delivery)
        if (reviewCode != null) OutlinedButton(onClick = reviewCode, modifier = Modifier.heightIn(min = 48.dp)) { Text("Review code") }
    }
    if (record.decided.isNotEmpty()) row(DetailsTopic.Decided, fact = { countOf(record.decided.size, "decision") }) {
        Column { record.decided.forEach { decided -> key(decided.id) { DecidedDisclosure(decided) { threadName(it, sheet.threads) } } } }
    }
    val notes = record.timeline?.feedback.orEmpty()
    if (record.linksEnabled && (notes.isNotEmpty() || openFeedbackCount(task) > 0 || record.problem != null)) {
        row(DetailsTopic.Notes, fact = { if (record.problem != null) "Could not be read" else notesFact(task.feedback, notes.size) }) {
            record.problem?.let {
                Text(it, style = TaskPageType.note, color = Jarvis.colors.danger)
                TextButton(onClick = record.onRetryTimeline, modifier = Modifier.heightIn(min = 48.dp)) { Text("Retry") }
            }
            if (record.timeline != null) TaskFeedback(notes, record.feedbackBusy, { id -> threadName(id, sheet.threads) }, record.onSetFeedback)
            else if (record.problem == null) Text("Loading notes…", style = TaskPageType.note, color = Jarvis.colors.fgMuted)
        }
    }
    if (linkGroups.isNotEmpty()) row(DetailsTopic.Links, fact = { linkedTasksFact(linkGroups) }) {
        TaskRelations(task, linkGroups, sheet.tasks, sheet.status.detailsSupported, sheet.context::openTask)
    }
    val messageCount = messages?.messages?.size ?: 0
    if (record.linksEnabled || task.snapshots > 0 || task.workerIds.isNotEmpty() || record.now != null || messageCount > 0) {
        row(DetailsTopic.Activity, fact = { activityFact(task.updatedAt, rememberTaskMinuteNow(), messageCount) }) {
            val workersById = remember(sheet.workers) { sheet.workers.associateBy { it.id } }
            val sources = ActivitySources(entries = record.timeline?.entries.orEmpty(), groups = record.timeline?.groups.takeIf { record.timelineGroupsEnabled },
                questions = sheet.questions, decisions = record.decided, feedback = notes, workers = task.workerIds.associateWith { workersById[it] },
                now = record.now, deliveryShown = record.delivery != null, taskLiveEnabled = sheet.liveEnabled)
            TaskRecordActivity(sheet.context, task, sources, workersById, record.linksEnabled && record.timeline == null && record.problem == null,
                record.problem, record.timelineNewestFirst, record.onToggleTimelineOrder, record.writerName)
            if (messages != null && messageCount > 0) {
                TaskHeading("Coordinator messages")
                CoordinatorMessageList(sheet.context, sheet.threads, messages, task.id)
            }
        }
    }
    row(DetailsTopic.Usage, fact = { timeFact(task.inProgressMinutes, sheet.work.counts.total, sheet.stage != TaskPageStage.NotStarted) }) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            val coordinator = sheet.coordinatorTitle
            if (coordinator != null) TaskFact("Coordinator", coordinator)
            if (sheet.owner.label != coordinator) TaskFact("Owner thread", sheet.owner.label, sheet.owner.threadId?.let { id -> { sheet.context.openTaskThread(id) } })
            if (task.archived) TaskFact("Status", "Archived")
            task.inProgressMinutes?.takeIf { it > 0 }?.let { TaskFact("Time in progress", minutesWords(it)) }
            TaskFact("Created", exactTime(task.createdAt))
            TaskFact("Updated", exactTime(task.updatedAt))
            task.settledAt?.let { TaskFact("Closed", exactTime(it)) }
            task.workerIds.forEach { id -> key(id) {
                val worker = sheet.workers.find { it.id == id }
                TaskFact("Worker", if (worker == null) "No longer on record" else "${worker.modelNote ?: worker.model.modelId}, read its chat", worker?.let { { sheet.context.openTaskWorkerTranscript(it) } })
            } }
        }
        TaskUsageDisclosure(sheet.usage, task.id)
    }
}

@Composable
private fun TaskFact(name: String, value: String, onOpen: (() -> Unit)? = null) {
    val colors = Jarvis.colors
    FlowRow((if (onOpen == null) Modifier else Modifier.clickable(role = Role.Button, onClickLabel = "Open", onClick = onOpen).heightIn(min = 48.dp)).fillMaxWidth().semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically) {
        Text(name, Modifier.padding(end = 12.dp), style = TaskPageType.small.copy(fontWeight = TaskPageType.activeRow.fontWeight), color = colors.fgMuted)
        Text(value, style = TaskPageType.body, color = if (onOpen == null) colors.fg else colors.link)
    }
}
