package io.github.mitzacoder.kemiri.features.tasks.media

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.chat.ChatArtifactMetadata
import io.github.mitzacoder.kemiri.features.tasks.page.PageFact
import io.github.mitzacoder.kemiri.features.tasks.page.TaskPageType
import io.github.mitzacoder.kemiri.features.tasks.page.pageHeading
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

/** The viewer over the page. [ids] holds both halves of a pair, so the one that stays after a delete is still there. */
internal data class OpenedViewer(val ids: List<String>, val currentId: String)

/** What is open over the page, and what is known about the files before the backend's next list. Kept above the page's list. */
@Stable
internal class TaskFilesState(allOpen: Boolean, kind: TaskFileKind?, viewer: OpenedViewer?, allScroll: LazyGridState) {
    var allOpen by mutableStateOf(allOpen)
    /** The filter chosen in See all. */
    var kind by mutableStateOf(kind)
    var viewer by mutableStateOf(viewer)
    val allScroll = allScroll
    private val missing = mutableStateMapOf<String, Unit>()
    /** Tags changed here, shown at once and until the list has them. */
    val editedTags = mutableStateMapOf<String, List<String>>()
    val deletedIds = mutableStateMapOf<String, Unit>()
    val pageRects = PictureRects()
    val allRects = PictureRects()

    val missingKeys: Set<String> get() = missing.keys.toSet()
    fun isMissing(file: TaskFile) = versionKey(file.artifact) in missing
    fun markMissing(artifact: Artifact) { missing[versionKey(artifact)] = Unit }

    /** The list as it is after what was changed here. */
    fun current(artifacts: List<Artifact>): List<Artifact> =
        artifacts.mapNotNull { artifact -> if (artifact.id in deletedIds) null else editedTags[artifact.id]?.let { artifact.copy(tags = it) } ?: artifact }

    /** Opens a picture, recording or pair in the viewer, among those shown around it, and anything else on its own page. */
    fun open(context: ProjectScreenContext, file: TaskFile, among: List<TaskFile>) {
        if (file.opensInViewer) viewer = OpenedViewer(among.filter { it.opensInViewer && !isMissing(it) }.flatMap { listOfNotNull(it.id, it.before?.id) }, file.id)
        else {
            ChatArtifactMetadata.keep(context.backend.config.key, file.artifact)
            context.navigate(Destination.Artifact(context.route, file.id))
        }
    }

    companion object {
        val Saver = listSaver<TaskFilesState, Any?>(
            save = { listOf(it.allOpen, it.kind?.name, it.viewer?.let { open -> ArrayList(open.ids) }, it.viewer?.currentId, it.allScroll.firstVisibleItemIndex, it.allScroll.firstVisibleItemScrollOffset) },
            restore = {
                @Suppress("UNCHECKED_CAST") val ids = it[2] as List<String>?
                TaskFilesState(it[0] as Boolean, (it[1] as String?)?.let(TaskFileKind::valueOf), ids?.let { all -> OpenedViewer(all, it[3] as String) }, LazyGridState(it[4] as Int, it[5] as Int))
            },
        )
    }
}

@Composable
internal fun rememberTaskFilesState(taskId: String): TaskFilesState =
    rememberSaveable(taskId, saver = TaskFilesState.Saver) { TaskFilesState(false, null, null, LazyGridState()) }

/**
 * The task's files on its page: one large picture, up to three small ones, a few documents by name, and See all for the
 * rest. [orderTaskFiles] decides the order. While the section is on screen its pictures keep their places; the page's list
 * drops it once it is out of view, and it then chooses again. It also does when the task has [finished].
 */
@Composable
internal fun TaskFiles(context: ProjectScreenContext, files: List<TaskFile>, state: TaskFilesState, finished: Boolean) {
    val shownIds = remember(finished) { arrayOf(emptyList<String>()) }
    val front = frontRow(files, shownIds[0], state::isMissing)
    SideEffect { shownIds[0] = front.map { it.id } }
    val documents = files.filter { it.isDocument }
    val shownDocuments = if (documents.size <= DOCUMENTS_SHOWN + 1) documents else documents.take(DOCUMENTS_SHOWN)
    val hidden = files.size - front.size - shownDocuments.size
    // The front row's own order first, so the next picture in the viewer is the one beside it.
    fun open(file: TaskFile) = state.open(context, file, (front + files).distinctBy { it.id })

    Column(Modifier.fillMaxWidth()) {
        // As tall with a count as with See all, so a file that arrives does not move the pictures.
        Row(Modifier.fillMaxWidth().padding(bottom = 8.dp).heightIn(min = 28.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Files", Modifier.weight(1f).pageHeading(), style = TaskPageType.section, color = Jarvis.colors.fg)
            if (hidden > 0) Box(Modifier.tallerThanItsRow(10.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) { state.allOpen = true }.heightIn(min = 48.dp), contentAlignment = Alignment.CenterEnd) {
                Text("See all ${files.size}", style = TaskPageType.reason, color = Jarvis.colors.link)
            } else if (files.size > 1) PageFact(files.size.toString())
        }
        BoxWithConstraints {
            val width = maxWidth
            val narrow = width <= 480.dp
            Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
                front.firstOrNull()?.let { lead -> key(lead.id) { LeadTaskFile(context, lead, state, width, narrow) { open(lead) } } }
                val small = front.drop(1)
                val columns = if (narrow || front.size < FRONT_FILES) 2 else 3
                // The fourth place, which would stay empty beside three small pictures.
                val cells: List<TaskFile?> = if (narrow && front.size == FRONT_FILES && hidden > 0) small + null else small
                cells.chunked(columns).forEach { row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        row.forEach { file ->
                            if (file == null) MoreFiles(hidden, Modifier.weight(1f)) { state.allOpen = true }
                            else key(file.id) { TaskFileTile(context, file, state.isMissing(file), state.pageRects, state::markMissing, Modifier.weight(1f)) { open(file) } }
                        }
                        repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                    }
                }
                if (shownDocuments.isNotEmpty()) TaskDocumentList(shownDocuments, onOpen = ::open)
            }
        }
    }
}

/** A full touch target that takes [edge] less room above and below, so the heading beside it keeps its place. */
private fun Modifier.tallerThanItsRow(edge: Dp) = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    layout(placeable.width, placeable.height - 2 * edge.roundToPx()) { placeable.place(0, -edge.roundToPx()) }
}

@Composable
private fun MoreFiles(count: Int, modifier: Modifier, onOpen: () -> Unit) {
    Box(modifier.aspectRatio(1.6f).clip(RoundedCornerShape(12.dp)).background(Jarvis.colors.surface2).clickable(role = Role.Button, onClickLabel = "See all files", onClick = onOpen), contentAlignment = Alignment.Center) {
        Text("$count more", style = TaskPageType.activeRow, color = Jarvis.colors.link)
    }
}

private const val WIDE = 16f / 9
private const val PHONE = 0.46f

/**
 * The large picture. Its height is reserved before the picture arrives: a file tagged `phone` is expected upright, the rest
 * wide. The frame then takes the picture's own shape inside that height, so nothing empty stands around it. An upright one
 * leaves room beside it, where its name stands.
 */
@Composable
private fun LeadTaskFile(context: ProjectScreenContext, file: TaskFile, state: TaskFilesState, width: Dp, narrow: Boolean, onOpen: () -> Unit) {
    val colors = Jarvis.colors
    val missing = state.isMissing(file)
    var measured by remember(versionKey(file.artifact)) { mutableStateOf(PictureShapes.get(file.artifact)) }
    val natural = if (missing || file.kind == TaskFileKind.Page) WIDE else measured ?: if ("phone" in file.artifact.tagList()) PHONE else WIDE
    val upright = natural < 1f
    // Nearly wide pictures fill the column, and a very long page shows its top.
    val shape = if (natural > 1.4f && natural < 2.1f) WIDE else maxOf(PHONE, natural)
    val onRatio: (Float) -> Unit = { ratio -> PictureShapes.put(file.artifact, ratio); measured = ratio }

    val picture: @Composable (Modifier) -> Unit = { size ->
        Box(size.pictureOf(file.id, state.pageRects).pictureFrame(14.dp, colors.border)) {
            val before = file.before
            if (before != null && !missing) key(before.id) {
                CompareSlider(context, before, file.artifact, reducedMotion = true, cover = true, onOpen = onOpen, onRatio = onRatio, onMissing = state::markMissing)
            } else FileFrame(context, file, missing, state::markMissing, Modifier.fillMaxSize().clickable(enabled = !missing, role = Role.Button, onClickLabel = if (file.kind == TaskFileKind.Recording) "Play" else "Open", onClick = onOpen)
                .semantics { contentDescription = file.title }, large = true, onRatio = onRatio)
        }
    }
    val caption: @Composable () -> Unit = {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(file.title, Modifier.clip(RoundedCornerShape(4.dp)).clickable(enabled = !missing, role = Role.Button, onClickLabel = "Open", onClick = onOpen).semantics { contentDescription = "${fileKindWords(file)}: ${file.title}" },
                style = TaskPageType.activeRow, color = if (missing) colors.fgMuted else colors.fg)
            noteOf(file.artifact)?.let { NoteLines(it) }
        }
    }
    if (upright) {
        val height = if (narrow) 352.dp else 448.dp
        val room = if (narrow) (width - 16.dp) / 2 else width * .6f
        Row(horizontalArrangement = Arrangement.spacedBy(if (narrow) 16.dp else 20.dp), verticalAlignment = Alignment.CenterVertically) {
            picture(Modifier.size(minOf(room, height * shape), height))
            Box(Modifier.weight(1f)) { caption() }
        }
    } else Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        val reserved = width / WIDE
        val shown = minOf(width, reserved * shape)
        Box(Modifier.height(reserved), contentAlignment = Alignment.CenterStart) { picture(Modifier.size(shown, shown / shape)) }
        caption()
    }
}
