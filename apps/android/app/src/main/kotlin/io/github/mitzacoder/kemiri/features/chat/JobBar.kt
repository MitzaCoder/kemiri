package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.data.supports
import io.github.mitzacoder.kemiri.features.panels.panelRelativeTime
import io.github.mitzacoder.kemiri.features.tasks.QuestionCard
import io.github.mitzacoder.kemiri.navigation.*
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import java.time.Instant

/**
 * A job's or worker's chat uses the main chat's bar. This file holds what is specific to it: the one state line under the
 * title, the facts and notes in "This job", and the amber line for a waiting question (web `background-job-page.ts`,
 * `JobQuestionLine.svelte`).
 */
internal fun isBackgroundJobPage(route: Destination.Chat) = route.workerId == null && !sameThread(route.threadId, null)

internal fun openBackgroundJobLabel(route: Destination.Chat?, threads: List<ThreadSummary>): String? =
    route?.takeIf(::isBackgroundJobPage)?.threadId?.let { id -> "Open: ${threads.find { it.id == id }?.title?.takeIf(String::isNotBlank) ?: id}" }

internal fun backgroundJobQuestions(questions: List<BoardQuestion>, threadId: String) = questions.filter { it.status == "open" && it.postponed != true && it.threadId == threadId }

enum class JobTone { Working, Needs, Finished, Idle, Failed }

/** What the small line under a title says. [label] alone is the narrow form, without the parent's name. */
internal data class JobStateLine(val label: String, val line: String, val tone: JobTone)

internal fun jobStateLine(state: String, parent: String): JobStateLine {
    val label = threadStateLabel(state)
    val tone = when (state) { "needs_you" -> JobTone.Needs; "working" -> JobTone.Working; "finished" -> JobTone.Finished; "failed" -> JobTone.Failed; else -> JobTone.Idle }
    return JobStateLine(label, if (state == "finished") "Finished · report is in $parent" else "$label · for $parent", tone)
}

internal fun workerStateLine(status: String, parent: String): JobStateLine {
    val label = when (status) { "running" -> "Working"; "idle" -> "Idle"; "failed" -> "Failed"; "stopped" -> "Stopped"; "done" -> "Finished"; else -> status }
    val tone = when (status) { "running" -> JobTone.Working; "done" -> JobTone.Finished; "failed" -> JobTone.Failed; else -> JobTone.Idle }
    return JobStateLine(label, if (status == "done") "Finished · report is in $parent" else "$label · for $parent", tone)
}

/** Said under the message box while the owner types, and again under "This job". */
internal fun jobReportNote(parent: String, hasCoordinators: Boolean) =
    if (hasCoordinators) "$parent sees only this job’s report, not what you write here." else "The main chat does not see what you write here, only the job's report."

internal data class BackgroundJobFacts(val origin: String, val outcome: String?, val canStop: Boolean)

internal fun backgroundJobFacts(thread: ThreadSummary, now: Long, scheduleName: String? = null, parentTitle: String = "Main chat"): BackgroundJobFacts {
    val starter = when (thread.startedBy) {
        "schedule" -> scheduleName?.let { "schedule $it" } ?: "a schedule"
        "user" -> "you"
        else -> parentTitle
    }
    val instant = Instant.ofEpochMilli(now)
    val ended = panelRelativeTime(thread.finishedAt ?: thread.updatedAt, instant)
    val state = threadState(thread)
    val outcome = when (state) {
        "finished" -> "Finished $ended. Its report is in $parentTitle."
        "stopped" -> "Stopped $ended. $parentTitle keeps what it reported so far."
        "failed" -> "Failed $ended. Send a message to retry."
        else -> null
    }
    return BackgroundJobFacts("Started by $starter ${panelRelativeTime(thread.createdAt, instant)}", outcome, state !in setOf("finished", "stopped"))
}

@Composable
private fun jobToneColor(tone: JobTone): Color = when (tone) {
    JobTone.Working -> Jarvis.colors.accent2
    JobTone.Needs -> Jarvis.colors.warning
    JobTone.Finished -> Jarvis.colors.success
    JobTone.Failed -> Jarvis.colors.danger
    JobTone.Idle -> Jarvis.colors.fgSubtle
}

/** The line under a job's or worker's title: a dot, then "Working · for General"; the parent drops on a narrow title. */
@Composable
internal fun JobStateText(state: JobStateLine, modifier: Modifier = Modifier) {
    val color = jobToneColor(state.tone)
    val pulse = rememberInfiniteTransition(label = "job-state")
    val ring by pulse.animateFloat(0f, 1f, infiniteRepeatable(tween(2600), RepeatMode.Restart), label = "ring")
    BoxWithConstraints(modifier.semantics { contentDescription = state.line }) {
        val narrow = maxWidth < NARROW_STATE_WIDTH
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            Box(Modifier.size(12.dp), contentAlignment = Alignment.Center) {
                if (state.tone == JobTone.Working) Box(Modifier.size((7 + 5 * ring).dp).alpha(.5f * (1f - ring)).background(color, CircleShape))
                Box(Modifier.size(7.dp).background(color, CircleShape))
            }
            Text(if (narrow) state.label else state.line, style = MaterialTheme.typography.labelSmall, fontSize = 11.5.sp, lineHeight = 14.sp,
                color = Jarvis.colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

private val NARROW_STATE_WIDTH: Dp = 150.dp

/**
 * A job's waiting question as one amber line above the message box. Tapping it opens the question in place; another
 * tap folds it away.
 */
@Composable
internal fun JobQuestionLine(context: ProjectScreenContext, thread: ThreadSummary) {
    val board by context.board.view.collectAsStateWithLifecycle()
    val waiting = backgroundJobQuestions(board.questions, thread.id)
    var chosen by rememberSaveable(thread.id) { mutableStateOf<String?>(null) }
    var open by rememberSaveable(thread.id) { mutableStateOf(false) }
    val linkedQuestion = context.highlight as? ChatHighlight.Question
    LaunchedEffect(linkedQuestion) { if (linkedQuestion != null) { chosen = linkedQuestion.questionId; open = true } }
    val question = waiting.find { it.id == chosen } ?: waiting.firstOrNull() ?: return
    val warning = Jarvis.colors.warning
    val title = if (question.waitingOn == "agent") "Waiting for the agent" else if (question.noReplyYet == true) "No reply yet" else "Waiting for your answer"
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp).padding(top = 6.dp).testTag("job-question")) {
        Row(Modifier.fillMaxWidth().heightIn(min = 40.dp).background(warning.copy(alpha = .11f), RoundedCornerShape(16.dp))
            .clickable(role = Role.Button, onClickLabel = if (open) "Fold the question away" else "Open the question") { open = !open }
            .semantics { stateDescription = if (open) "Open" else "Folded" }.padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.size(6.dp).background(warning, CircleShape))
            Text(androidx.compose.ui.text.buildAnnotatedString {
                pushStyle(androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.SemiBold)); append(title); pop()
                append(" · ${question.text}")
            }, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (waiting.size > 1) Text("+${waiting.size - 1} more", style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted)
            LucideGlyph(Lucide.ChevronRight, size = 14.dp, tint = Jarvis.colors.fgMuted)
        }
        AnimatedVisibility(open, enter = expandVertically(tween(300)) + fadeIn(tween(240)), exit = shrinkVertically(tween(200)) + fadeOut(tween(150))) {
            Column {
                if (waiting.size > 1) Text("Show another question", Modifier.heightIn(min = 48.dp).clickable { chosen = waiting[(waiting.indexOf(question) + 1) % waiting.size].id }
                    .padding(horizontal = 12.dp).wrapContentHeight(Alignment.CenterVertically).semantics { contentDescription = "Show another waiting question" },
                    style = MaterialTheme.typography.labelMedium, color = Jarvis.colors.link)
                key(question.id) { QuestionCard(context, question, compact = true, preview = true) }
            }
        }
    }
}

/** Where a job or worker page reports: its job's title, or the coordinator that started it (web `parentTitle`). */
internal fun chatParentTitle(route: Destination.Chat, threads: List<ThreadSummary>): String {
    val roster = io.github.mitzacoder.kemiri.features.coordinators.coordinatorRoster(threads)
    if (route.workerId != null && !sameThread(route.threadId, null))
        return threads.find { it.id == route.threadId }?.title?.takeIf(String::isNotBlank) ?: "its job"
    val parent = if (route.workerId != null) MAIN_THREAD_ID else io.github.mitzacoder.kemiri.features.coordinators.coordinatorOfThread(route.threadId, threads)
    return roster.find { it.id == parent }?.title?.takeIf(String::isNotBlank) ?: "Main chat"
}

/** The page "Open <parent>" and the back arrow lead to. */
internal fun chatParentRoute(route: Destination.Chat, threads: List<ThreadSummary>): Destination.Chat =
    if (route.workerId != null) route.copy(workerId = null, highlight = null)
    else route.copy(threadId = threads.find { it.id == route.threadId }?.parentThreadId?.takeUnless { it == MAIN_THREAD_ID }, workerId = null, highlight = null)

/**
 * The top of More actions on a job or worker page: its state, its facts, the way to its parent and, for a job, "Keep as
 * coordinator" and "Stop job" (in red). The note about the report is repeated here (web "This job").
 */
@Composable
internal fun ColumnScope.ThisChatMenuGroup(
    context: ProjectScreenContext, threads: List<ThreadSummary>, worker: WorkerSummary?, models: List<ModelInfo>,
    close: () -> Unit, askPromote: () -> Unit, askStop: () -> Unit,
) {
    val route = context.route
    val onWorker = route.workerId != null
    val thread = if (onWorker) null else threads.find { it.id == route.threadId }
    if (!onWorker && thread == null) return
    if (onWorker && worker == null) return
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    val now = io.github.mitzacoder.kemiri.ui.rememberAppTime(15_000)
    val parent = chatParentTitle(route, threads)
    val state = if (worker != null) workerStateLine(worker.status, parent) else jobStateLine(threadState(thread!!), parent)
    var schedules by remember(thread?.scheduleId) { mutableStateOf<Map<String, String>>(emptyMap()) }
    LaunchedEffect(thread?.scheduleId, connection.status) {
        if (thread?.scheduleId != null && connection.status == io.github.mitzacoder.kemiri.data.ConnectionStatus.Ready && connection.supports("schedules"))
            runCatching { context.backend.client.request(SchedulesListRequest(projectId = route.projectId)).schedules }.onSuccess { list -> schedules = list.associate { it.id to it.title } }
    }
    val colors = Jarvis.colors
    val facts = thread?.let { backgroundJobFacts(it, now, it.scheduleId?.let(schedules::get), parent) }
    val hasCoordinators = connection.supports("coordinators")
    Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp).testTag("this-chat-group"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(if (onWorker) "This worker" else "This job", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
            Text(" · ${state.label}", style = MaterialTheme.typography.labelLarge, color = colors.fgMuted)
        }
        if (worker != null) {
            worker.modelNote?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = colors.fgMuted) }
            val updated = remember(worker.updatedAt) { runCatching { fullTime(Instant.parse(worker.updatedAt).toEpochMilli()) }.getOrDefault(worker.updatedAt) }
            Text(listOfNotNull(worker.status, io.github.mitzacoder.kemiri.navigation.modelLabel(worker.model, models), worker.thinkingLevel?.let { "thinking $it" },
                if (worker.isolation == "workspace") "own workspace" else "shared checkout",
                if (worker.isolation == "workspace") worker.workspacePath ?: "workspace removed" else null, "updated $updated").joinToString(" · "),
                style = MaterialTheme.typography.labelSmall, color = colors.fgMuted)
        } else if (thread != null) {
            Text(facts!!.origin + (thread.model?.let { " · " + io.github.mitzacoder.kemiri.navigation.modelLabel(it, models) } ?: ""), style = MaterialTheme.typography.labelSmall, color = colors.fgMuted)
            facts.outcome?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = colors.fgMuted) }
        }
    }
    androidx.compose.material3.DropdownMenuItem(text = { Text("Open $parent") }, leadingIcon = { LucideGlyph(Lucide.ArrowLeft, size = 18.dp) },
        onClick = { close(); context.navigate(chatParentRoute(route, threads)) }, modifier = Modifier.padding(horizontal = 8.dp))
    if (thread != null && !thread.archived && connection.supports("coordinator-schedules")) androidx.compose.material3.DropdownMenuItem(
        text = { Text("Keep as coordinator") }, leadingIcon = { LucideGlyph(Lucide.Pin, size = 18.dp) },
        onClick = { close(); askPromote() }, modifier = Modifier.padding(horizontal = 8.dp))
    if (facts?.canStop == true) androidx.compose.material3.DropdownMenuItem(
        text = { Text("Stop job", color = colors.danger) }, leadingIcon = { LucideGlyph(Lucide.Square, size = 18.dp, tint = colors.danger) },
        onClick = { close(); askStop() }, modifier = Modifier.padding(horizontal = 8.dp).semantics { contentDescription = "Stop ${thread?.title}" })
    Text(if (onWorker) "It reports to $parent. You steer it from there." else jobReportNote(parent, hasCoordinators),
        Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.labelSmall, color = colors.fgMuted)
    androidx.compose.material3.HorizontalDivider(Modifier.padding(vertical = 4.dp))
}
