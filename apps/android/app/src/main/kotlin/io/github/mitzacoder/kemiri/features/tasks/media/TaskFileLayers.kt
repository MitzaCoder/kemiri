package io.github.mitzacoder.kemiri.features.tasks.media

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import io.github.mitzacoder.kemiri.data.ClientException
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.features.chat.ChatArtifactMetadata
import io.github.mitzacoder.kemiri.features.chat.appendArtifactReviewDraft
import io.github.mitzacoder.kemiri.features.chat.discussHeader
import io.github.mitzacoder.kemiri.features.tasks.TaskSheetState
import io.github.mitzacoder.kemiri.features.tasks.proofPartOrigin
import io.github.mitzacoder.kemiri.features.tasks.rememberReducedMotion
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.protocol.ArtifactsDeleteRequest
import io.github.mitzacoder.kemiri.protocol.ArtifactsListRequest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** See all and the viewer over the task page, and what the viewer can change. It stands outside the page's list, so scrolling keeps it. */
@Composable
internal fun TaskFileLayers(context: ProjectScreenContext, files: List<TaskFile>, sheet: TaskSheetState) {
    val state = sheet.files
    val scope = rememberCoroutineScope()
    val android = LocalContext.current
    val oneChange = remember { Mutex() }
    var changes by remember { mutableIntStateOf(0) }
    var problem by remember { mutableStateOf<String?>(null) }

    // The list has what was changed here: from now on it is the one to show.
    LaunchedEffect(sheet.artifacts, changes) {
        if (changes == 0) for (artifact in sheet.artifacts) if (state.editedTags[artifact.id] == artifact.tagList()) state.editedTags.remove(artifact.id)
    }
    fun change(failure: String, action: suspend () -> Unit) {
        changes++
        problem = null
        scope.launch {
            try { oneChange.withLock { action() } }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (cause: Exception) { problem = cause.message ?: failure }
            finally { changes-- }
        }
    }
    val updateTags = sheet.onUpdateArtifactTags
    val editTags: (TaskFile, Artifact, List<String>) -> Unit = { file, half, next ->
        val other = file.before?.let { if (half.id == it.id) file.artifact else it }
        val edits = listOfNotNull(half to next, other?.let { it to tagsOfOtherHalf(it.tagList(), half.tagList(), next) }?.takeIf { (artifact, tags) -> tags != artifact.tagList() })
        // Both halves change at once here, so the pair stays one while the backend takes them one by one.
        edits.forEach { (artifact, tags) -> state.editedTags[artifact.id] = tags }
        change("Could not change the tags") {
            val waiting = edits.toMutableList()
            try {
                while (waiting.isNotEmpty()) {
                    val (artifact, tags) = waiting.first()
                    val stored = updateTags?.invoke(artifact, tags)
                    // A later change may already show.
                    if (stored != null && state.editedTags[artifact.id] == tags) state.editedTags[artifact.id] = stored.tagList()
                    waiting.removeAt(0)
                }
            } finally { waiting.forEach { (artifact, _) -> state.editedTags.remove(artifact.id) } }
        }
    }
    val delete: (Artifact) -> Unit = { artifact -> change("Could not delete the file") {
        try { context.backend.client.request(ArtifactsDeleteRequest(projectId = artifact.projectId, artifactId = artifact.id)) }
        catch (gone: ClientException) { if (gone.code != "unknown_artifact") throw gone }
        ChatArtifactMetadata.remove(context.backend.config.key, artifact.projectId, artifact.id)
        state.deletedIds[artifact.id] = Unit
    } }
    val discuss: (Artifact) -> Unit = { artifact -> change("Could not attach the file. Try again.") {
        val chat = Destination.Chat(context.backend.config.key, artifact.projectId)
        appendArtifactReviewDraft(android, context, chat, discussHeader(artifact), artifact.taskId, discussion = true)
        state.viewer = null
        state.allOpen = false
        context.navigate(chat)
    } }

    if (state.allOpen && files.isNotEmpty()) AllTaskFiles(context, files, state)

    val viewer = state.viewer ?: return
    val viewed = viewer.ids.mapNotNull { id -> files.find { it.shows(id) } }.distinctBy { it.id }
    if (viewed.isEmpty()) {
        // Its last file is gone. Before the first list there is only nothing to show yet.
        if (sheet.artifacts.isNotEmpty()) SideEffect { state.viewer = null }
        return
    }
    var projectTagsWanted by remember { mutableStateOf(false) }
    var projectTagNames by remember { mutableStateOf<List<String>>(emptyList()) }
    LaunchedEffect(projectTagsWanted) {
        if (!projectTagsWanted) return@LaunchedEffect
        try { projectTagNames = projectTags(context.backend.client.request(ArtifactsListRequest(projectId = context.route.projectId, limit = 100)).artifacts) }
        catch (cancelled: CancellationException) { throw cancelled } catch (_: Exception) { /* The task's own tags are still offered. */ }
    }
    val parts = sheet.task.partsDigest?.parts.takeIf { sheet.requestDigest }.orEmpty()
    MediaViewer(
        context, viewed, viewer.currentId, partName = { proofPartOrigin(it, parts)?.title },
        actions = FileActions(projectTags(viewed.flatMap { listOfNotNull(it.artifact, it.before) }), projectTagNames, changes > 0, problem,
            editTags.takeIf { updateTags != null }, { projectTagsWanted = true }, delete, discuss),
        reducedMotion = rememberReducedMotion(), rects = if (state.allOpen) state.allRects else state.pageRects, onMissing = state::markMissing,
        onCurrent = { id -> state.viewer = state.viewer?.copy(currentId = id) }, onClose = { problem = null; state.viewer = null },
    )
}
