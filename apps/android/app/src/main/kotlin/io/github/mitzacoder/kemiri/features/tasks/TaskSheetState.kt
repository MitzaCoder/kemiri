package io.github.mitzacoder.kemiri.features.tasks

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.coordinators.coordinator
import io.github.mitzacoder.kemiri.features.panels.panelData
import io.github.mitzacoder.kemiri.features.tasks.media.ARTIFACT_TAGS_FEATURE
import io.github.mitzacoder.kemiri.features.tasks.media.TaskFilesState
import io.github.mitzacoder.kemiri.features.tasks.page.*
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** Data and actions for the open task. Nothing in it changes with the clock: what shows an age reads the time itself. */
internal data class TaskSheetState(
    val context: ProjectScreenContext, // Used by shared controls that handle their own navigation or requests.
    val task: BoardTask,
    val tasks: List<BoardTask>,
    val archivedLinks: List<BoardTaskBrief>,
    val previousTaskId: String?,
    val previousTaskTitle: String?,
    val bodyState: LazyListState,
    val workSection: WorkSectionState,
    val files: TaskFilesState,
    val onDismiss: () -> Unit,
    val threads: List<ThreadSummary>,
    val coordinatorTitle: String?,
    val coordinatorMessagesEnabled: Boolean,
    val workers: List<WorkerSummary>,
    val artifacts: List<Artifact>,
    val partProof: List<ArtifactsListResponsePartProofItem>,
    val requestDigest: Boolean,
    val partPage: RequestPartPage?,
    val raisedAttention: RequestAttention?,
    val sectionViewsSupported: Boolean,
    val artifactsProblem: String?,
    val onRetryArtifacts: () -> Unit,
    val onUpdateArtifactTags: (suspend (Artifact, List<String>) -> Artifact?)?,
    val owner: TaskOwner,
    val fields: TaskDetailFields,
    val report: ParsedTaskReport,
    val needsYou: TaskNeedsYou,
    val blockers: List<Blocker>,
    val questions: List<BoardQuestion>,
    /** Who works on the task and its parts. */
    val work: TaskWork,
    val stage: TaskPageStage,
    val activeWorkersOn: (BoardTask) -> Int,
    val liveEnabled: Boolean,
    val staleReport: Boolean,
    val nextPlacement: ReportNextPlacement?,
    val usage: UsageTaskResponse?,
    val record: TaskSheetRecordState,
    val status: TaskSheetStatus,
    val editing: Boolean,
    val onEditChange: (Boolean) -> Unit,
    val reply: TaskReplyState?,
    val onFocusReply: () -> Unit,
) {
    /** Parts that were dropped, as lines of Not done. */
    val derivedNotDone: List<BoardTaskDerivedNotDoneItem> get() = task.derivedNotDone.takeIf { requestDigest }.orEmpty()
}

internal data class TaskSheetStatus(
    val title: String,
    val detailsSupported: Boolean,
    val waitingEnabled: Boolean,
    val workDayStart: String,
    val saving: Boolean,
    val confirmDrop: Boolean,
    val waitingForm: Boolean,
    val problem: String?,
    val onChoose: (String) -> Unit,
    val reopenForm: Boolean,
    val onShowReopen: () -> Unit,
    val onCancelReopen: () -> Unit,
    val onReopen: (String) -> Unit,
    val onSet: (target: String, waitingFor: String?, waitUntil: String?) -> Unit,
    val onCancelDrop: () -> Unit,
    val onCancelWaiting: () -> Unit,
)

internal data class TaskSheetRecordState(
    val linksEnabled: Boolean,
    val timelineGroupsEnabled: Boolean,
    val delivery: BoardTaskTimelineResponseDelivery?,
    val decided: List<DecidedRow>,
    val now: ActivityNow?,
    val timeline: BoardTaskTimelineResponse?,
    val problem: String?,
    val feedbackBusy: Boolean,
    val onSetFeedback: (BoardFeedback, String) -> Unit,
    val onRetryTimeline: () -> Unit,
    val timelineNewestFirst: Boolean,
    val onToggleTimelineOrder: () -> Unit,
    val folds: Map<String, Boolean>,
    val onFoldChange: (DetailsTopic, Boolean) -> Unit,
    val writerName: (BoardWriter) -> String,
)

@Composable
internal fun rememberTaskSheetState(
    context: ProjectScreenContext,
    task: BoardTask,
    view: TaskSheetBoard,
    deviceSettings: TaskSheetPreferences,
    previousTaskId: String?,
    bodyState: LazyListState,
    workSection: WorkSectionState,
    files: TaskFilesState,
    onDismiss: () -> Unit,
    onTaskSaved: (BoardTask) -> Unit,
): TaskSheetState {
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    val project = context.route.projectId
    val taskId = task.id
    val board = context.board
    val digestSupported = connection.supports(HarnessFeature.REQUEST_DIGEST)
    val attentionSupported = connection.supports(HarnessFeature.REQUEST_ATTENTION)
    val partPage = requestPartPage(task, view.relatedTasks, digestSupported)
    val actions = taskPageActions(task, partPage)
    val partIds = task.partsDigest?.parts.takeIf { digestSupported }.orEmpty().map { it.id }.toSet()
    val threads = projectThreads(context, connection.supports("threads") || connection.supports("coordinators"))?.value?.threads.orEmpty()
    val workers = projectWorkers(context, connection.supports("workers"))?.value?.workers.orEmpty()
    val artifactFeed = if (connection.supports("artifacts")) panelData(context, "sheet-artifacts-$taskId/$digestSupported/${partIds.joinToString()}", {
        it is ArtifactsChangedEvent && it.projectId == project &&
            (it.artifact.taskId == taskId || it.artifact.taskId in partIds || it.artifact.laterTaskIds.orEmpty().any { id -> id == taskId || id in partIds })
    }) {
        context.backend.client.request(ArtifactsListRequest(projectId = project, taskId = taskId))
    } else null

    var editing by rememberSaveable { mutableStateOf(false) }
    var confirmDrop by remember { mutableStateOf(false) }
    var waitingForm by remember(taskId) { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var closing by remember { mutableStateOf(false) }
    var reopenForm by rememberSaveable { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val linksEnabled = connection.supports(HarnessFeature.TASK_LINKS)
    val timelineGroupsEnabled = connection.supports(HarnessFeature.TASK_TIMELINE_GROUPS)
    val deliveryEnabled = connection.supports(HarnessFeature.TASK_DELIVERY)
    val activity = taskActivity(task, connection.supports("task-activity"))
    val statusDetails = connection.supports(HarnessFeature.TASK_STATUS_DETAILS)
    val liveEnabled = connection.supports(HarnessFeature.TASK_LIVE)
    var timeline by remember(taskId) { mutableStateOf<BoardTaskTimelineResponse?>(null) }
    var timelineProblem by remember(taskId) { mutableStateOf<String?>(null) }
    var feedbackBusy by remember(taskId) { mutableStateOf(false) }
    var timelineRefresh by remember(taskId) { mutableIntStateOf(0) }
    LaunchedEffect(linksEnabled, timelineGroupsEnabled, connection.status, connection.generation, task.timelineRevision, task.feedback,
        task.status, task.report.revision, timelineRefresh, deliveryEnabled, digestSupported, task.partsDigest, activity?.kind.takeIf { deliveryEnabled }) {
        if (!linksEnabled) return@LaunchedEffect
        try {
            timeline = context.backend.client.readTaskTimeline(project, taskId, null, grouped = timelineGroupsEnabled, delivery = deliveryEnabled)
            timelineProblem = null
        } catch (cause: CancellationException) { throw cause }
        catch (cause: Exception) { timelineProblem = cause.message ?: "Could not read timeline" }
    }
    fun setFeedback(entry: BoardFeedback, state: String) {
        if (feedbackBusy) return
        feedbackBusy = true
        scope.launch {
            try {
                val updated = context.backend.client.setFeedbackState(project, taskId, entry.id, state)
                timeline = timeline?.let { it.copy(feedback = it.feedback.map { old -> if (old.id == updated.id) updated else old }) }
                timelineRefresh++
            } catch (cause: CancellationException) { throw cause }
            catch (cause: Exception) { timelineProblem = cause.message ?: "Could not change feedback" }
            finally { feedbackBusy = false }
        }
    }
    val blockers = blockersOf(task, view.relatedTasks).filterNot { it.settled }
    val report = rememberParsedTaskReport(task.report)
    val needsYou = taskNeedsYou(task, view.questions, blockers.isNotEmpty(), connection.supports(HarnessFeature.TASK_STEPS),
        attentionQuestionId = context.attentionQuestionId, steps = report.steps)
        .let { if (actions.canClose) it else it.copy(review = false) }
    val delivery = timeline?.delivery?.takeIf { deliveryEnabled && it.commits.isNotEmpty() }
    val taskQuestions = view.questions.filter { it.taskId == task.id }
    val decided = remember(task.id, view.decisions, taskQuestions) { taskDecided(task.id, view.decisions, taskQuestions) }
    val partProof = artifactFeed?.value?.partProof.orEmpty()
    val serverSendsWorkers = connection.supports(HarnessFeature.TASK_WORKERS)
    val work = remember(task, view.relatedTasks, partProof, workers, serverSendsWorkers, digestSupported) {
        workOnTask(task, task.partsDigest.takeIf { digestSupported }, view.relatedTasks, partProof, workers, serverSendsWorkers)
    }
    val stage = taskPageStage(task, work.parts.isNotEmpty(), work.counts.active.toInt(), report.summary.hasContent || report.results.hasContent || report.notDone.hasContent)
    val recordNow = if (work.counts.active == 0L) taskRecordNow(task, activity, taskQuestions, delivery != null) else null
    val nextPlacement = reportNextPlacement(task.report, needsYou.review, report.next)
    val fields = taskDetailFields(task, connection.supports(HarnessFeature.TASK_FIELDS), report)

    val staleReport = taskReportIsStale(connection.supports("task-freshness"), task.report)
    val owner = taskOwner(task, threads)
    val replyFocus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    fun writerName(writer: BoardWriter) = shortWriterLabel(writer, threads)

    fun setStatus(target: String, waitingFor: String? = null, waitUntil: String? = null, note: String? = null) {
        if (closing || (!actions.canClose && isSettled(target))) return
        closing = true
        problem = null
        confirmDrop = false
        scope.launch {
            // No refs: a status change keeps the task's own.
            val input = task.editorDraft().toInput(baseRefs = task.refs).copy(status = target, waitingFor = waitingFor, waitUntil = waitUntil)
            when (val outcome = board.saveTask(input, task.id, task.revision, note = note)) {
                SaveOutcome.Cancelled -> Unit
                is SaveOutcome.Saved -> { waitingForm = false; reopenForm = false; onTaskSaved(outcome.task) }
                is SaveOutcome.Conflict -> problem = "${task.id} changed while you were looking. Check it and try again."
                is SaveOutcome.Failed -> problem = outcome.message
            }
            closing = false
        }
    }

    val taskUsage = rememberTaskUsage(context, taskId, enabled = readDetailsFold(DetailsTopic.Usage, deviceSettings.taskRecordFolds))

    val assigned = task.coordinator.takeIf { connection.supports("task-coordinator") }
    val coordinatorTitle = assigned?.let { id -> threads.find { it.id == id }?.title ?: if (id == MAIN_THREAD_ID) "General" else id }
    val reply = if (editing) null else rememberTaskReply(context, task, assigned?.takeUnless { it == MAIN_THREAD_ID }, coordinatorTitle ?: "General", replyFocus)
    return TaskSheetState(
        context = context, task = task, tasks = view.relatedTasks, archivedLinks = view.archivedLinks,
        previousTaskId = previousTaskId, previousTaskTitle = view.previousTaskTitle,
        bodyState = bodyState, workSection = workSection, files = files, onDismiss = onDismiss,
        threads = threads, coordinatorTitle = coordinatorTitle, coordinatorMessagesEnabled = connection.supports("coordinator-messages"),
        workers = workers, artifacts = artifactFeed?.value?.artifacts.orEmpty(),
        requestDigest = digestSupported, partPage = partPage, partProof = partProof,
        raisedAttention = if (attentionSupported && task.state?.fromPartId != null) requestAttention(task, view.questions) else null,
        sectionViewsSupported = connection.supports("task-report-section-views"),
        artifactsProblem = artifactFeed?.error, onRetryArtifacts = { artifactFeed?.refresh?.trySend(Unit) },
        onUpdateArtifactTags = if (connection.supports(ARTIFACT_TAGS_FEATURE)) { artifact, tags ->
            context.backend.client.request(ArtifactsUpdateRequest(projectId = project, artifactId = artifact.id, tags = tags)).artifact
        } else null,
        owner = owner, fields = fields, report = report, needsYou = needsYou, blockers = blockers,
        questions = taskQuestions, work = work, stage = stage,
        activeWorkersOn = { row -> workersOnTask(row, workers, serverSendsWorkers).count { it.active } }, liveEnabled = liveEnabled,
        staleReport = staleReport, nextPlacement = nextPlacement, usage = taskUsage,
        record = TaskSheetRecordState(
            linksEnabled, timelineGroupsEnabled, delivery, decided, recordNow, timeline, timelineProblem,
            feedbackBusy, ::setFeedback, { timelineRefresh++ }, deviceSettings.timelineNewestFirst,
            { scope.launch { context.repository.setTimelineNewestFirst(!deviceSettings.timelineNewestFirst) } },
            deviceSettings.taskRecordFolds, { topic, open -> scope.launch { context.repository.setDetailsFold(topic, open) } },
            ::writerName,
        ),
        status = TaskSheetStatus(
            title = shortStatusWords(task) ?: taskPageStatusLabel(task, needsYou, statusDetails), detailsSupported = statusDetails,
            waitingEnabled = connection.supports("task-waiting"),
            workDayStart = deviceSettings.workDayStart, saving = closing, confirmDrop = confirmDrop, waitingForm = waitingForm,
            problem = problem,
            onChoose = { status ->
                confirmDrop = status == "dropped"
                waitingForm = status == "waiting"
                if (!confirmDrop && !waitingForm) setStatus(status)
            },
            onSet = { target, note, until -> setStatus(target, note, until) },
            reopenForm = reopenForm, onShowReopen = { problem = null; reopenForm = true },
            onCancelReopen = { problem = null; reopenForm = false },
            onReopen = { note -> if (actions.reopenWithNote && note.isNotBlank()) setStatus("in_progress", note = note) },
            onCancelDrop = { confirmDrop = false }, onCancelWaiting = { waitingForm = false },
        ),
        editing = editing, onEditChange = { editing = it }, reply = reply,
        onFocusReply = { if (replyFocus.requestFocus()) keyboard?.show() },
    )
}
