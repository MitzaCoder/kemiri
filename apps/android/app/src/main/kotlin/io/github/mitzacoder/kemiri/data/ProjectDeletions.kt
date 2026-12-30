package io.github.mitzacoder.kemiri.data

import io.github.mitzacoder.kemiri.protocol.*
import java.util.UUID
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.jsonObject

/** Deleting a whole project (`packages/protocol/src/project-deletion.ts`). */
internal const val PROJECT_DELETE_FEATURE = "project-delete"
/** Checking many workspaces can take the server about 30 seconds, the usual limit of a request. */
private const val PREVIEW_TIMEOUT_MS = 60_000L

/** Where the project deletions of one computer stand. Nothing here is saved on the device. */
internal data class ProjectDeletions(
    /** The newest event of each project. An end (kept, failed, deleted) stays until it is dismissed. */
    val shown: Map<String, ProjectsDeletionEvent> = emptyMap(),
    /** Projects that are gone for good. Their IDs are never used again. */
    val removed: Set<String> = emptySet(),
    /** The deletions this device asked for, by operation ID. */
    val startedHere: Set<String> = emptySet(),
    /** Operation IDs the reader dismissed, with the problem shown then. */
    private val dismissed: Map<String, String?> = emptyMap(),
) {
    fun apply(event: ProjectsDeletionEvent): ProjectDeletions {
        val project = event.projectId
        if (event.status != "deleted") return if (project in removed) this else copy(shown = shown + (project to event), dismissed = dismissed - event.operationId)
        val quiet = event.operationId in dismissed && (event.problem == null || event.problem == dismissed[event.operationId])
        return copy(removed = removed + project, shown = if (quiet) shown - project else shown + (project to event))
    }

    fun dismiss(event: ProjectsDeletionEvent) =
        copy(shown = shown.filterValues { it.operationId != event.operationId }, dismissed = dismissed + (event.operationId to event.problem))

    /** What is under way is sent again after a reconnect. A restart cancels an open Undo and says nothing. */
    fun disconnected() = copy(shown = shown.filterValues { it.status == "cancelled" || it.status == "failed" || it.status == "deleted" && it.erasing != true })

    fun startedHere(projectId: String) = shown[projectId]?.operationId in startedHere
}

/** The open question "Delete this project?". It lives with the connection, so turning the phone does not count everything again. */
internal data class ProjectDeleteQuestion(
    val projectId: String,
    val name: String,
    /** The code folder, which the sheet speaks of before the preview has arrived. */
    val path: String,
    /** One per attempt. Repeating a request whose answer was lost is safe with the same ID. */
    val operationId: String = UUID.randomUUID().toString(),
    val preview: ProjectsDeletePreviewResponse? = null,
    /** Why there is no preview. */
    val previewProblem: String? = null,
    val sending: Boolean = false,
    /** Why the deletion did not start. */
    val problem: String? = null,
)

internal class ProjectDeletionStore(private val client: HarnessClient, private val scope: CoroutineScope, private val refreshProjects: suspend () -> Unit) {
    private val mutableDeletions = MutableStateFlow(ProjectDeletions())
    val deletions = mutableDeletions.asStateFlow()
    private val mutableQuestion = MutableStateFlow<ProjectDeleteQuestion?>(null)
    val question = mutableQuestion.asStateFlow()
    private var counting: Job? = null

    fun accept(event: ProjectsDeletionEvent) {
        mutableDeletions.update { it.apply(event) }
        // It started, here or on another device, so there is nothing left to ask.
        if (event.status != "cancelled" && event.status != "failed") mutableQuestion.update { it?.takeIf { open -> open.projectId != event.projectId } }
    }

    fun disconnected() = mutableDeletions.update { it.disconnected() }
    fun markRemoved(projectIds: Set<String>) {
        mutableDeletions.update { it.copy(removed = it.removed + projectIds) }
        mutableQuestion.update { it?.takeIf { open -> open.projectId !in projectIds } }
    }
    fun markListed(projectIds: Set<String>) = mutableDeletions.update { it.copy(removed = it.removed - projectIds) }
    fun dismiss(event: ProjectsDeletionEvent) = mutableDeletions.update { it.dismiss(event) }

    fun ask(project: ProjectSummary) {
        mutableQuestion.value = ProjectDeleteQuestion(project.id, project.name, project.path)
        count()
    }

    fun closeQuestion() {
        counting?.cancel()
        mutableQuestion.value = null
    }

    fun count() {
        val asked = mutableQuestion.value ?: return
        fun answer(change: (ProjectDeleteQuestion) -> ProjectDeleteQuestion) = mutableQuestion.update { if (it?.operationId == asked.operationId) change(it) else it }
        answer { it.copy(preview = null, previewProblem = null) }
        counting?.cancel()
        counting = scope.launch {
            try {
                val request = ProjectsDeletePreviewRequest(projectId = asked.projectId)
                val preview = client.exchange(request.id, wireJson.encodeToJsonElement(ProjectsDeletePreviewRequest.serializer(), request).jsonObject,
                    ProjectsDeletePreviewResponse.serializer(), timeoutMs = PREVIEW_TIMEOUT_MS)
                answer { it.copy(preview = preview) }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                answer { it.copy(previewProblem = projectDeletionProblem(e)) }
                noticeUnknownProject(e)
            }
        }
    }

    fun confirm() {
        val asked = mutableQuestion.value?.takeIf { !it.sending } ?: return
        mutableQuestion.value = asked.copy(sending = true, problem = null)
        mutableDeletions.update { it.copy(startedHere = it.startedHere + asked.operationId) }
        scope.launch {
            try {
                client.request(ProjectsDeleteRequest(projectId = asked.projectId, operationId = asked.operationId))
                mutableQuestion.update { it?.takeIf { open -> open.operationId != asked.operationId } }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                mutableQuestion.update { if (it?.operationId == asked.operationId) it.copy(sending = false, problem = projectDeletionProblem(e)) else it }
                noticeUnknownProject(e)
            }
        }
    }

    fun undo(event: ProjectsDeletionEvent) {
        scope.launch {
            try { client.request(ProjectsUndoDeleteRequest(projectId = event.projectId, operationId = event.operationId)) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                // The event decides what is shown. Only a countdown that is still there says why Undo did not work.
                mutableDeletions.update { now ->
                    if (now.shown[event.projectId]?.let { it.operationId == event.operationId && it.status == "pending" } == true)
                        now.copy(shown = now.shown + (event.projectId to event.copy(problem = projectDeletionProblem(e))))
                    else now
                }
            }
        }
    }

    /** Another device deleted it while this one was looking elsewhere. */
    private suspend fun noticeUnknownProject(error: Exception) {
        if ((error as? ClientException)?.code == "unknown_project") try { refreshProjects() } catch (e: CancellationException) { throw e } catch (_: Exception) {}
    }
}

internal fun projectDeletionProblem(error: Exception): String = when ((error as? ClientException)?.code) {
    "unknown_request" -> "This computer needs a newer Kemiri."
    "not_ready", "disconnected", "closed" -> "This computer is not connected. Try again when it is back."
    "timeout" -> "This computer took too long to answer. Try again."
    else -> error.message ?: "Something went wrong. Try again."
}
