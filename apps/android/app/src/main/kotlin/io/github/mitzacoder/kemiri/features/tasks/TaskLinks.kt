package io.github.mitzacoder.kemiri.features.tasks

import androidx.compose.runtime.*
import androidx.compose.material3.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.TaskStatusTone
import io.github.mitzacoder.kemiri.features.refs.BriefSheet
import io.github.mitzacoder.kemiri.features.refs.LocalRefLinks
import io.github.mitzacoder.kemiri.data.projectThreads
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.HarnessFeature
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.data.ProjectBoard
import io.github.mitzacoder.kemiri.protocol.BoardTask

/**
 * What the chat's components need to name a task: whether it is on the board, its title and status (so a chip wears its
 * row's colour), and how to open its sheet. The Android twin of the web's `lib/task-links.svelte.ts`.
 */
private data class TaskLinkLabel(val title: String, val status: String, val derivedTone: TaskStatusTone?)

@Stable
class TaskLinks internal constructor(
    private val board: ProjectBoard,
    private val previewer: (String) -> Unit,
    private val opener: (String) -> Unit,
) {
    private var labels by mutableStateOf<Map<String, TaskLinkLabel>>(emptyMap())
    internal var taskIds by mutableStateOf<Set<String>>(emptySet())
        private set

    internal suspend fun collectIndex(statusDetails: Boolean) {
        board.select { view -> view.tasks.associate { task ->
            val tone = if (statusDetails && task.state != null) taskStateTone(task) else null
            task.id to TaskLinkLabel(task.title, task.status, tone)
        } }.collect {
            labels = it
            taskIds = it.keys
        }
    }

    fun knows(taskId: String): Boolean = taskId in taskIds
    fun title(taskId: String): String? = labels[taskId]?.title
    fun status(taskId: String): String? = labels[taskId]?.status
    internal fun derivedTone(taskId: String): TaskStatusTone? = labels[taskId]?.derivedTone
    internal fun statusTone(taskId: String): TaskStatusTone? = labels[taskId]?.let { it.derivedTone ?: taskStatusTone(it.status) }
    @Composable fun task(taskId: String): BoardTask? = remember(board, taskId) { board.taskFlow(taskId) }
        .collectAsStateWithLifecycle(remember(board, taskId) { board.view.value.task(taskId) }).value
    fun open(taskId: String) = opener(taskId)
    fun preview(taskId: String) = previewer(taskId)
}

/**
 * Null outside a project chat, in a worker's transcript, on a backend without `task-reports` and before the board has
 * loaded; then the chat shows no task links and every line still reads on its own.
 */
val LocalTaskLinks = compositionLocalOf<TaskLinks?> { null }

/** Offers [TaskLinks] from the project's shared board to everything in [content]. */
@Composable
fun ProvideTaskLinks(context: ProjectScreenContext?, content: @Composable () -> Unit) {
    if (context == null || context.route.workerId != null) {
        CompositionLocalProvider(LocalTaskLinks provides null, content = content)
        return
    }
    var previewTaskId by remember(context.route.backendKey, context.route.projectId) { mutableStateOf<String?>(null) }
    val latest by rememberUpdatedState(context)
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    val board = context.board
    val supported = connection.supports(HarnessFeature.TASK_REPORTS)
    val loaded by remember(board) { board.select { it.loaded } }.collectAsStateWithLifecycle(remember(board) { board.view.value.loaded })
    val registry = remember(board) { TaskLinks(board, { previewTaskId = it }) { latest.openTask(it) } }
    val statusDetails = connection.supports(HarnessFeature.TASK_STATUS_DETAILS)
    LaunchedEffect(registry, supported, statusDetails) { if (supported) registry.collectIndex(statusDetails) }
    val links = registry.takeIf { supported && loaded }
    CompositionLocalProvider(LocalTaskLinks provides links, LocalPreviewTaskId provides previewTaskId, content = content)
    previewTaskId?.let { id ->
        val view by board.view.collectAsStateWithLifecycle()
        val task = view.task(id)?.let { if (statusDetails) it else it.copy(state = null) }
        val dismiss = { previewTaskId = null }
        if (task == null || links == null) {
            BriefSheet(null, dismiss) { Text("$id · Task not found.", color = Jarvis.colors.fg) }
        } else {
            val refs = LocalRefLinks.current
            val question = briefQuestion(task, view.questions)
            val askedBy = question?.let {
                val threads = projectThreads(context, connection.supports("threads") || connection.supports("coordinators"))
                questionAskedBy(it, threads?.value?.threads.orEmpty())
            }
            TaskBrief(task, view.tasks, question, askedBy, refs?.links, { refs?.status(it) },
                open = { questionId -> dismiss(); latest.openTask(id, questionId) }, dismiss = dismiss)
        }
    }
}
