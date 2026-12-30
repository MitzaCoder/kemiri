package io.github.mitzacoder.kemiri.data

import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.features.tasks.taskWithSupportedState
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** The server's error code for a change made on a revision the row has moved past (packages/client `BOARD_CONFLICT_CODE`). */
const val BOARD_CONFLICT_CODE = "board_conflict"

fun boardConflict(error: Throwable): Boolean = (error as? ClientException)?.code == BOARD_CONFLICT_CODE

/** What one project's board holds right now. */
data class BoardView(
    /** Null until the first read or push. */
    val board: Board? = null,
    /** Archived tasks, read while [showArchived] is on. */
    val archived: List<BoardTask> = emptyList(),
    val showArchived: Boolean = false,
    /** The last failed read; cleared by the next good one. */
    val error: String? = null,
    /** Socket generation of the last completed authoritative board read. */
    val generation: Int = -1,
) {
    val loaded: Boolean get() = board != null
    /** Live tasks and, when asked for, the archived ones. */
    val tasks: List<BoardTask> = run {
        val live = board?.tasks.orEmpty()
        if (!showArchived) return@run live
        val ids = live.mapTo(HashSet()) { it.id }
        live + archived.filterNot { it.id in ids }
    }
    val questions: List<BoardQuestion> get() = board?.questions.orEmpty()
    val openQuestionCount: Int get() = questions.count { it.status == "open" && it.waitingOn != "agent" && it.postponed != true }
    private val tasksById by lazy { tasks.associateBy { it.id } }
    fun task(id: String): BoardTask? = tasksById[id]
    fun question(id: String): BoardQuestion? = questions.firstOrNull { it.id == id }
}

/** Full equality matters: live activity, digests and report metadata may change without a row revision. */
internal fun reuseBoardTasks(previous: List<BoardTask>, incoming: List<BoardTask>): List<BoardTask> {
    if (previous == incoming) return previous
    val byId = previous.associateBy { it.id }
    return incoming.map { task -> byId[task.id]?.takeIf { it == task } ?: task }
}

/** The answer to a save leaves the workers out; the next board update brings them. */
internal fun BoardTask.withWorkersOf(shown: BoardTask?): BoardTask =
    if (shown == null) this else copy(workers = workers ?: shown.workers, workerCounts = workerCounts ?: shown.workerCounts)

sealed interface SaveOutcome {
    data object Cancelled : SaveOutcome
    data class Saved(val task: BoardTask) : SaveOutcome
    /** The row moved on; [newer] is its current state, null when it is gone. */
    data class Conflict(val newer: BoardTask?) : SaveOutcome
    data class Failed(val message: String) : SaveOutcome
}

sealed interface AnswerOutcome {
    data class Answered(val question: BoardQuestion) : AnswerOutcome
    data class Conflict(val newer: BoardQuestion?) : AnswerOutcome
    data class Failed(val message: String) : AnswerOutcome
}

sealed interface ClarifyOutcome {
    data object Sent : ClarifyOutcome
    data class Conflict(val newer: BoardQuestion?) : ClarifyOutcome
    data class Failed(val message: String) : ClarifyOutcome
}

/**
 * One project's board, live, shared by every screen of a backend (tasks, chat links and pins, the board, header counts):
 * get it from [BackendSession.board] or [io.github.mitzacoder.kemiri.navigation.ProjectScreenContext.board], never read
 * `board.get` per screen. The transport reconstructs deltas as `board.state` events; `board.get` fills in the board on
 * connect and after a reconnect. A read that started before a push never overwrites it. Archived tasks are not pushed,
 * so they are read while shown. Saves and answers report a conflict as an outcome with the newer row read back. The web
 * twin is `apps/web/src/lib/board.svelte.ts`.
 */
class ProjectBoard(private val client: HarnessClient, val projectId: String, private val scope: CoroutineScope) {
    private val closePartsMutex = Mutex()
    private val mutableCloseParts = MutableStateFlow<CloseTaskParts?>(null)
    val closeParts: StateFlow<CloseTaskParts?> = mutableCloseParts.asStateFlow()

    private suspend fun askCloseParts(taskId: String, serverMessage: String? = null): String? = closePartsMutex.withLock {
        val prompt = CloseTaskParts(taskId, openDirectParts(view.value.tasks, taskId), serverMessage = serverMessage)
        mutableCloseParts.value = prompt
        try { prompt.reply.await() } finally { if (mutableCloseParts.value === prompt) mutableCloseParts.value = null }
    }

    private val mutableView = MutableStateFlow(BoardView())
    val view: StateFlow<BoardView> = mutableView.asStateFlow()
    fun <T> select(projection: (BoardView) -> T): Flow<T> =
        view.map(projection).distinctUntilChanged().flowOn(Dispatchers.Default)
    fun taskFlow(id: String): Flow<BoardTask?> = select { it.task(id) }
    private val mutableLinkedTask = MutableStateFlow<String?>(null)
    val linkedTask = mutableLinkedTask.asStateFlow()
    fun showWithLinked(taskId: String?) { mutableLinkedTask.value = taskId }
    /** Bumped by every push, so a read that raced one is dropped. */
    @Volatile private var pushes = 0L

    init {
        // Collect pushes before the first read asks for a snapshot.
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            client.events.collect { event ->
                if (event !is BoardStateEvent || event.projectId != projectId) return@collect
                pushes++
                val incoming = supportedBoard(event.board)
                mutableView.update { it.copy(board = incoming.copy(tasks = reuseBoardTasks(it.board?.tasks.orEmpty(), incoming.tasks)), error = null) }
                if (view.value.showArchived && event.liveOnly != true) launch { readArchived() }
            }
        }
        // A reconnect loses the pushes sent while away, so read the board again.
        scope.launch {
            // Generation is part of the key: a fast reconnect can conflate away the intervening non-ready state.
            client.state.map { (it.status == ConnectionStatus.Ready && it.supports("board")) to it.generation }.distinctUntilChanged().collect { (ready, _) ->
                if (ready) load()
            }
        }
    }

    suspend fun load(): Unit = withContext(Dispatchers.Default) {
        if (!client.supports("board") || client.state.value.status != ConnectionStatus.Ready) return@withContext
        val before = pushes
        val generation = client.state.value.generation
        try {
            if (client.supports(HarnessFeature.BOARD_DELTA)) {
                // The receiver emits the full snapshot in the same order as deltas.
                client.refreshLiveBoard(projectId)
                mutableView.update { it.copy(generation = generation) }
                return@withContext
            }
            val board = client.request(BoardGetRequest(projectId = projectId, includeArchived = view.value.showArchived.takeIf { it })).board.let(::supportedBoard)
            mutableView.update { current ->
                val archived = if (current.showArchived) reuseBoardTasks(current.archived, board.tasks.filter { it.archived }) else current.archived
                if (before != pushes) current.copy(archived = archived, generation = generation)
                else current.copy(board = board.copy(tasks = reuseBoardTasks(current.board?.tasks.orEmpty(), board.tasks.filterNot { it.archived })), archived = archived, error = null, generation = generation)
            }
        } catch (error: CancellationException) { throw error }
        catch (error: Exception) { mutableView.update { it.copy(error = error.message ?: "Could not read the board") } }
    }

    suspend fun setShowArchived(show: Boolean) {
        mutableView.update { it.copy(showArchived = show, archived = if (show) it.archived else emptyList()) }
        if (show) readArchived()
    }

    /** An archived task (settled for more than a week), which the live board leaves out; null when it is gone. */
    suspend fun findArchived(id: String): BoardTask? =
        client.request(BoardGetRequest(projectId = projectId, includeArchived = true)).board.let(::supportedBoard).tasks.firstOrNull { it.id == id }

    /** A task's snapshots, oldest first. Needs `task-reports`. */
    suspend fun history(taskId: String): List<BoardTaskSnapshot> = client.readTaskHistory(projectId, taskId)

    /**
     * Creates (no [taskId]) or changes a task read at [expectedRevision]. Leave `input.refs` null unless the user edited
     * them: null keeps the task's refs, a list replaces them. A [note] needs `board-moves` (see [HarnessClient.saveBoardTask]).
     */
    suspend fun saveTask(input: BoardTaskInput, taskId: String? = null, expectedRevision: Long? = null, note: String? = null, coordinator: String? = null): SaveOutcome {
        var openParts: String? = null
        if (needsClosePartsChoice(input.status, taskId, view.value.tasks, client.supports("task-state"), client.supports(HarnessFeature.REQUEST_DIGEST))) {
            openParts = askCloseParts(taskId!!) ?: return SaveOutcome.Cancelled
        }
        return try {
            val saved = try {
                client.saveBoardTask(projectId, input, taskId, expectedRevision, note, openParts, coordinator)
            } catch (error: Exception) {
                if (!isOpenPartsError(error) || taskId == null) throw error
                // A direct part may have arrived after the local preflight. Re-read before asking.
                load()
                openParts = askCloseParts(taskId, error.message) ?: return SaveOutcome.Cancelled
                // Keep the revision the owner edited; fetching parts must not rebase stale prose.
                client.saveBoardTask(projectId, input, taskId, expectedRevision, note, openParts, coordinator)
            }
            val task = taskWithSupportedState(saved, client.supports("task-state"), client.supports("task-part-states"))
            upsertTask(task)
            SaveOutcome.Saved(task)
        } catch (error: CancellationException) { throw error }
        catch (error: Exception) {
            if (boardConflict(error)) { load(); SaveOutcome.Conflict(taskId?.let { view.value.task(it) }) }
            else SaveOutcome.Failed(error.message ?: "Could not save the task")
        }
    }

    /** Puts the tasks in this order; the list moves at once and a refusal reads the board again. Returns the error, if any. */
    suspend fun reorder(taskIds: List<String>): String? {
        val position = taskIds.withIndex().associate { (index, id) -> id to index.toDouble() }
        mutableView.update { current ->
            val board = current.board ?: return@update current
            val ordered = board.tasks.map { task ->
                val order = position[task.id] ?: (task.order + taskIds.size)
                if (task.order == order) task else task.copy(order = order)
            }.sortedBy { it.order }
            current.copy(board = board.copy(tasks = ordered))
        }
        return try {
            client.request(BoardTasksReorderRequest(projectId = projectId, taskIds = taskIds))
            null
        } catch (error: CancellationException) { throw error }
        catch (error: Exception) { load(); error.message ?: "Could not reorder" }
    }

    suspend fun answer(questionId: String, expectedRevision: Long, answer: String): AnswerOutcome = try {
        val question = client.request(BoardQuestionAnswerRequest(projectId = projectId, questionId = questionId, expectedRevision = expectedRevision, answer = answer)).question
        mutableView.update { current ->
            val board = current.board ?: return@update current
            current.copy(board = board.copy(questions = board.questions.map { if (it.id == question.id) question else it }))
        }
        AnswerOutcome.Answered(question)
    } catch (error: CancellationException) { throw error }
    catch (error: Exception) {
        if (boardConflict(error)) { load(); AnswerOutcome.Conflict(view.value.question(questionId)) }
        else AnswerOutcome.Failed(error.message ?: "Could not answer")
    }

    suspend fun clarify(questionId: String, expectedRevision: Long, text: String): ClarifyOutcome {
        if (!client.supports("question-clarify")) return ClarifyOutcome.Failed("This backend does not support Ask back.")
        return try {
            val question = client.request(BoardQuestionClarifyRequest(projectId = projectId, questionId = questionId, expectedRevision = expectedRevision, text = text)).question
            mutableView.update { current ->
                val board = current.board ?: return@update current
                current.copy(board = board.copy(questions = board.questions.map { if (it.id == question.id && it.revision <= question.revision) question else it }))
            }
            ClarifyOutcome.Sent
        } catch (error: CancellationException) { throw error }
        catch (error: Exception) {
            if (boardConflict(error)) { load(); ClarifyOutcome.Conflict(view.value.question(questionId)) }
            else ClarifyOutcome.Failed(error.message ?: "Could not ask back")
        }
    }

    private suspend fun readArchived(): Unit = withContext(Dispatchers.Default) {
        try {
            val board = client.request(BoardGetRequest(projectId = projectId, includeArchived = true)).board.let(::supportedBoard)
            mutableView.update { if (!it.showArchived) it else it.copy(archived = reuseBoardTasks(it.archived, board.tasks.filter { task -> task.archived })) }
        } catch (error: CancellationException) { throw error }
        catch (error: Exception) { mutableView.update { it.copy(error = error.message ?: "Could not read archived tasks") } }
    }

    private fun supportedBoard(board: Board) = board.copy(tasks = board.tasks.map { taskWithSupportedState(it, client.supports("task-state"), client.supports("task-part-states")) })

    private fun upsertTask(saved: BoardTask) = mutableView.update { current ->
        val board = current.board ?: return@update current
        val task = saved.withWorkersOf(current.task(saved.id))
        val tasks = if (board.tasks.any { it.id == task.id }) board.tasks.map { if (it.id == task.id && it != task) task else it } else board.tasks + task
        current.copy(board = board.copy(tasks = tasks.sortedBy { it.order }))
    }
}
